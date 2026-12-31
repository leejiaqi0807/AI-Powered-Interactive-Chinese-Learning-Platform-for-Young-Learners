/**
 * Access tokens stay in memory. A protected request can retry once with a fresh token.
 * Rejected credentials end the session. Service failures leave it available for retry.
 * Browser tabs share the refresh cookie and use Web Locks, when available, to take turns rotating it.
 */
import axios, {
  AxiosHeaders,
  CanceledError,
  type AxiosError,
  type AxiosRequestConfig,
  type AxiosResponse,
  type GenericAbortSignal,
  type InternalAxiosRequestConfig,
} from 'axios'
import { requestVerification } from './adminSecurity'

import { apiClientMessage } from '@/plugins/apiClientMessages'
import { ApiEnvelopeError, apiErrorStatus } from '@/utils/apiError'
import { beginRequest, clearDiagnostics, invalidEnvelope } from '@/utils/diagnostics'
import { isRecord } from '@/utils/isRecord'
import { safeSetItem, sessionOwner, storageKeys, watchSignIns } from '@/utils/storage'
import type { ApiResponse, AuthResponse } from '@/types/api'

/** Build-time `VITE_API_BASE_URL` (`.env`); the API is same-origin unless set otherwise. */
const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export const AUTH_INVALIDATED_EVENT = 'mandarin-spark:auth-invalidated'
/**
 * The API answered 503 (or a proxy 502/504). The UI then asks the health endpoint and opens the maintenance page only
 * when that fails too (router/redirects.ts): a 503 about one feature leaves the user on their page.
 */
export const SERVICE_UNAVAILABLE_EVENT = 'mandarin-spark:service-unavailable'

export const AUTHORIZATION_HEADER = 'Authorization'
const REFRESH_ENDPOINT = '/auth/refresh'
/**
 * Their 401 is the answer itself (wrong password, rejected sign-in hydration, expired refresh cookie,
 * already-signed-out logout), not a reason to refresh or invalidate a concurrent sign-in.
 */
const AUTH_SESSION_ENDPOINTS = new Set(['/auth/login', '/auth/logout', '/auth/me', REFRESH_ENDPOINT])
const REQUEST_ID = 'X-Request-Id'
const attempts = new WeakMap<InternalAxiosRequestConfig, ReturnType<typeof beginRequest>>()
/** The check behind the maintenance page: its own 503 is never reported, so the check cannot start itself again. */
const HEALTH_ENDPOINT = '/health'
/**
 * Public endpoints that do not require an authenticated session and must not send a bearer token or have their
 * already-committed 2xx responses canceled if another tab signs in or out while the request is in flight.
 */
const PUBLIC_UNAUTHENTICATED_ENDPOINTS = new Set([
  '/auth/register/student',
  '/auth/admin-recovery',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/reset-password/check',
  '/auth/confirm-email',
  '/auth/confirm-signup-email',
  '/auth/admin-invite/check',
  '/auth/admin-invite/accept',
])
const REFRESH_LOCK_NAME = 'mandarin-spark.auth-refresh'
/** A 401 this soon after another tab started a refresh may come from that tab rotating the shared cookie. */
const RECENT_OTHER_TAB_REFRESH_MS = 10_000
/** Time for the other tab's response to store the new refresh cookie before the one retry. */
const OTHER_TAB_COOKIE_SETTLE_MS = 300

export const http = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20_000,
  withCredentials: true,
  // Redact serialization even while a 401 retry still needs the original request.
  redact: ['headers', 'auth', 'data', 'params', 'url'],
})

let accessToken: string | null = null
let sessionIdentity: TokenIdentity | null = null
let refreshPromise: Promise<string | null> | null = null
// Explicit sign-in, sign-out and password-token replacement end ownership of older requests.
// A routine refresh rotates the token within the same session and does not advance this version.
let authSessionVersion = 0
/** When another tab last started a refresh, learnt from the marker it writes to localStorage (see postRefresh). */
let otherTabRefreshAt = Number.NEGATIVE_INFINITY

type RetriableRequestConfig = InternalAxiosRequestConfig & {
  _stepRetried?: boolean
  _refreshRetried?: boolean
  _authSessionVersion?: number
}

export function setAccessToken(token: string | null): void {
  clearDiagnostics()
  authSessionVersion += 1
  refreshPromise = null
  otherTabRefreshAt = Number.NEGATIVE_INFINITY
  accessToken = token
  sessionIdentity = tokenIdentity(token)
}

export function getAuthSessionVersion(): number {
  return authSessionVersion
}

export function getAccessToken(): string | null {
  return accessToken
}

export function bearer(token: string): string {
  return `Bearer ${token}`
}

/** Whether a trusted API path is a public unauthenticated endpoint (no bearer header or session-version cancellation). */
function isPublicUnauthenticatedPath(path: string): boolean {
  return path === HEALTH_ENDPOINT || PUBLIC_UNAUTHENTICATED_ENDPOINTS.has(path) || path.startsWith('/public/')
}

interface TokenIdentity {
  email: string
  uid: string
}

/** Compare refreshes against the account the tab displays. Only the server authenticates a JWT. */
function tokenIdentity(token: string | null): TokenIdentity | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isRecord(claims)) return null
    const { sub, uid } = claims
    if (typeof sub !== 'string' || !sub.trim() || typeof uid !== 'string') return null
    return { email: sub.trim().toLowerCase(), uid }
  } catch {
    return null
  }
}

/** The resolved path within this API, or null when the request goes elsewhere. */
function trustedApiPath(config: InternalAxiosRequestConfig | string): string | null {
  try {
    const trustedApiBase = new URL(API_BASE_URL, window.location.origin)
    // The URL axios sends the request to (its baseURL and url, either of which a request may override).
    const target = new URL(typeof config === 'string' ? config : http.getUri(config), window.location.origin)
    const basePath = trustedApiBase.pathname.replace(/\/+$/, '')
    if (target.origin !== trustedApiBase.origin) return null
    if (target.pathname === basePath) return '/'
    return target.pathname.startsWith(`${basePath}/`) ? target.pathname.slice(basePath.length) : null
  } catch {
    return null
  }
}

function responseId(response: AxiosResponse | undefined): unknown {
  if (!response) return
  const xhr: unknown = response.request
  if (
    isRecord(xhr) &&
    typeof xhr.responseURL === 'string' &&
    xhr.responseURL &&
    trustedApiPath(xhr.responseURL) === null
  ) {
    return
  }
  const headers = response.headers
  return headers instanceof AxiosHeaders ? headers.get(REQUEST_ID) : headers?.['x-request-id']
}

export function requireCurrentSession(version: number): void {
  if (version !== authSessionVersion) throw new CanceledError('The request session has ended.')
}

function tokenRotatedSince(authorization?: string | null): boolean {
  return authorization !== undefined && !!accessToken && authorization !== bearer(accessToken)
}

export function invalidateAuthSession(expectedVersion: number, rejectedAuthorization?: string | null): void {
  if (expectedVersion !== authSessionVersion) return
  // Even a retried request can return after another refresh in the same session.
  if (tokenRotatedSince(rejectedAuthorization) && sessionOwner() !== null) return
  setAccessToken(null)
  window.dispatchEvent(new CustomEvent(AUTH_INVALIDATED_EVENT))
}

// A storage event reaches every tab except the one that wrote the marker.
window.addEventListener('storage', (event) => {
  if (event.key === storageKeys.refreshMarker && event.newValue) otherTabRefreshAt = Date.now()
})

async function postRefresh(): Promise<string | null> {
  // A sign-out ends local access even if its request could not clear the HttpOnly cookie.
  if (sessionOwner() === null) return null
  safeSetItem(storageKeys.refreshMarker, `${Date.now()}-${Math.random()}`)
  const response = await http.post<ApiResponse<AuthResponse>>(REFRESH_ENDPOINT)
  const { data } = response
  const token = data?.data?.token
  if (data?.success !== true || typeof token !== 'string' || !token.trim()) {
    invalidEnvelope(response)
    throw new ApiEnvelopeError(apiClientMessage('unexpectedFormat'))
  }
  return token
}

/**
 * Another tab may have replaced the shared refresh cookie while this request was on its way, by signing in again: the
 * server refuses the ended session's cookie, and the browser holds the new one once that tab's response has arrived.
 * Only then is the refresh sent once more.
 */
async function refreshOnce(version: number): Promise<string | null> {
  // A refresh can spend time waiting for another tab's Web Lock.
  if (version !== authSessionVersion) return null
  try {
    return await postRefresh()
  } catch (error) {
    if (version !== authSessionVersion) return null
    const otherTabRefreshedRecently = Date.now() - otherTabRefreshAt <= RECENT_OTHER_TAB_REFRESH_MS
    if (apiErrorStatus(error) !== 401 || !otherTabRefreshedRecently) throw error
    await new Promise<void>((resolve) => {
      setTimeout(resolve, OTHER_TAB_COOKIE_SETTLE_MS)
    })
    return version === authSessionVersion ? postRefresh() : null
  }
}

/**
 * Requests whose answer sets or clears the refresh cookie the tabs share (refresh, sign-in, sign-out) take turns, so a
 * late answer to one never replaces the cookie of the one after it. `task` must not refresh the session itself.
 */
export async function withSessionCookie<T>(task: () => Promise<T>): Promise<T> {
  // Web Locks exist only in a secure context (HTTPS or localhost), and browsers with restricted site-storage
  // permissions can throw or reject with SecurityError or NotSupportedError; the request then goes out at once.
  let locks: LockManager | undefined
  try {
    locks = navigator.locks as LockManager | undefined
  } catch {
    return task()
  }
  if (!locks?.request) return task()
  let invoked = false
  const run = () => {
    invoked = true
    return task()
  }
  try {
    return await locks.request(REFRESH_LOCK_NAME, run)
  } catch (error: unknown) {
    const name = isRecord(error) ? error.name : undefined
    if (!invoked && (name === 'SecurityError' || name === 'NotSupportedError')) {
      return task()
    }
    throw error
  }
}

/**
 * Password changes and account deletions also set or clear the cookie. Lock only the network attempt so a
 * 401 releases the lock before the interceptor acquires it for refresh. The retry keeps the original guard.
 */
export function sessionCookieWrite(): AxiosRequestConfig {
  const version = authSessionVersion
  const superseded = watchSignIns()
  return {
    adapter: (config) =>
      withSessionCookie(() => {
        requireCurrentSession(version)
        const owner = sessionOwner()
        if (
          superseded() ||
          owner === null ||
          (owner !== undefined && sessionIdentity && sessionIdentity.uid !== String(owner))
        ) {
          throw new CanceledError('The browser session has changed.')
        }
        return axios.getAdapter(http.defaults.adapter)(config)
      }),
  }
}

/**
 * Trades the refresh cookie for a new access token. A 401 caller supplies the Authorization it sent so a late
 * rejection can reuse a token already rotated in this session. Calls in one tab share a request, and tabs take turns
 * (Web Locks), so the next tab presents the cookie the previous one has just received. An ended session returns null.
 * A transport or service failure rejects, leaving the session available for retry.
 */
export async function refreshAccessToken(
  rejectedAuthorization?: string | null,
  options?: { fresh?: boolean },
): Promise<string | null> {
  const version = authSessionVersion
  if (options?.fresh && refreshPromise) {
    await refreshPromise.catch(() => null)
    if (version !== authSessionVersion) return null
  }
  if (refreshPromise) {
    return refreshPromise
  }
  if (!options?.fresh && tokenRotatedSince(rejectedAuthorization)) {
    return sessionOwner() === null ? null : accessToken
  }
  const pending = renewAccessToken(version).finally(() => {
    if (refreshPromise === pending) refreshPromise = null
  })
  refreshPromise = pending
  return pending
}

/** A cancelled API call or chat stream can stop waiting without cancelling the refresh shared by other requests. */
export function refreshForRetry(authorization: string | null, signal?: GenericAbortSignal): Promise<string | null> {
  if (signal?.aborted) return Promise.reject(new CanceledError())
  if (!signal?.addEventListener || !signal.removeEventListener) return refreshAccessToken(authorization)

  return new Promise((resolve, reject) => {
    const cancel = () => reject(new CanceledError())
    signal.addEventListener?.('abort', cancel, { once: true })
    void refreshAccessToken(authorization)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener?.('abort', cancel))
  })
}

async function renewAccessToken(version: number): Promise<string | null> {
  const token = await withSessionCookie(() => refreshOnce(version)).catch((error: unknown) => {
    if (version !== authSessionVersion || apiErrorStatus(error) === 401) return null
    throw error
  })
  if (version !== authSessionVersion) return null

  // A delayed storage event may leave this tab using another account's refresh cookie.
  const identity = tokenIdentity(token)
  // A released address can be registered again, so the same address alone is not the same account.
  const changedAccount =
    sessionIdentity && (identity?.email !== sessionIdentity.email || identity.uid !== sessionIdentity.uid)
  if (sessionOwner() === null || changedAccount) {
    accessToken = null
    return null
  }
  sessionIdentity = identity
  accessToken = token
  return token
}

http.interceptors.request.use(
  (config: RetriableRequestConfig) => {
    const path = trustedApiPath(config)
    if (path !== null) {
      // Operation IDs in business payloads are independent. Only the API assigns the correlation header.
      config.headers.delete(REQUEST_ID)
      attempts.set(config, beginRequest('api'))
    }
    // External origins and public unauthenticated endpoints (including health probes and single-use email/reset links)
    // must not carry bearer credentials or have already-committed responses canceled by cross-tab session changes.
    if (path === null || isPublicUnauthenticatedPath(path)) {
      config.withCredentials = false
      config.headers.delete(AUTHORIZATION_HEADER)
    } else {
      config._authSessionVersion ??= authSessionVersion
      requireCurrentSession(config._authSessionVersion)
      // Refresh authenticates via the HttpOnly cookie; skip sending an expired or stale bearer header.
      if (path === REFRESH_ENDPOINT) {
        config.headers.delete(AUTHORIZATION_HEADER)
      } else if (accessToken) {
        config.headers.set(AUTHORIZATION_HEADER, bearer(accessToken))
      }
    }
    return config
  },
  undefined,
  // Capture the session when the caller starts the request, before any subsequent sign-in.
  { synchronous: true },
)

/**
 * Answers that can mean the whole service is down: 503 from the backend, and 502/504 from a proxy in front of a backend
 * that is not answering. They only start the health check; the maintenance page opens when that check fails too.
 */
const SERVICE_DOWN_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])

/** Public requests are unversioned. A former session must not redirect the current user to maintenance. */
export function reportServiceDown(status: number, version: number | undefined): void {
  if ((version === undefined || version === authSessionVersion) && SERVICE_DOWN_STATUSES.has(status)) {
    window.dispatchEvent(new CustomEvent(SERVICE_UNAVAILABLE_EVENT))
  }
}

http.interceptors.response.use(
  (response) => {
    const { _authSessionVersion: version } = response.config as RetriableRequestConfig
    if (version !== undefined) requireCurrentSession(version)
    attempts.get(response.config)?.('ok', response.status, responseId(response), response)
    return response
  },
  async (error: AxiosError) => {
    const request = error.config as RetriableRequestConfig | undefined
    const status = error.response?.status
    if (request && !axios.isCancel(error) && error.code !== 'ERR_CANCELED' && !request.signal?.aborted) {
      const timeout = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
      attempts.get(request)?.(
        status !== undefined ? 'http' : timeout ? 'timeout' : 'network',
        status,
        responseId(error.response),
      )
    }
    // Only answers from this app's API are handled here; anything else is passed on untouched.
    if (status === undefined || !request) throw error
    const path = trustedApiPath(request)
    if (path === null || path === HEALTH_ENDPOINT) throw error
    const version = request._authSessionVersion
    reportServiceDown(status, version)
    // A 428 comes from the pre-handler before the write. Never repeat an uncertain write or a different login.
    if (
      status === 428 &&
      !request._stepRetried &&
      version === authSessionVersion &&
      (path.startsWith('/admin/') || path.startsWith('/users/me/')) &&
      path !== '/admin/security/verify'
    ) {
      requireCurrentSession(version)
      if (await requestVerification()) {
        requireCurrentSession(version)
        request._stepRetried = true
        return http(request)
      }
      throw error
    }
    if (status !== 401 || AUTH_SESSION_ENDPOINTS.has(path) || isPublicUnauthenticatedPath(path)) throw error
    if (version !== authSessionVersion) throw error

    const authorization = request.headers.get(AUTHORIZATION_HEADER)?.toString() ?? null
    if (!request._refreshRetried) {
      const refreshedToken = await refreshForRetry(authorization, request.signal)
      if (version !== authSessionVersion) throw error
      if (refreshedToken) {
        request._refreshRetried = true
        return http(request)
      }
    }

    invalidateAuthSession(version, authorization)
    throw error
  },
)

// Only after the last retry. Views keep failures for translation, but the config and XHR callbacks
// can retain credentials, form contents or an entire uploaded video for the life of the view.
http.interceptors.response.use(undefined, (error: unknown) => {
  if (axios.isAxiosError(error)) {
    delete error.config
    delete error.request
    delete error.event
    if (error.response) {
      delete error.response.request
      error.response.config = { headers: new AxiosHeaders() }
    }
  }
  throw error
})
