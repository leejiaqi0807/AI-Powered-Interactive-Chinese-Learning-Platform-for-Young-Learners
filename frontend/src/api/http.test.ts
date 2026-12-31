import { AxiosError, type AxiosAdapter, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios'
import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  AUTH_INVALIDATED_EVENT,
  SERVICE_UNAVAILABLE_EVENT,
  getAccessToken,
  http,
  refreshAccessToken,
  setAccessToken,
} from './http'
import { verification } from './adminSecurity'
import { accountOpsApi } from './ops'
import { axiosHttpError, axiosResponse, restoreAxiosAdapterAfterEach } from '@/test/axiosCapture'
import { useAuthStore } from '@/stores/auth'
import { accountOf, deferred } from '@/test/helpers'
import { isNetworkError, retryAfterSeconds } from '@/utils/apiError'
import { storageKeys } from '@/utils/storage'

const APP_SESSION_TOKEN = 'app-session-token'
const BUSINESS_LOGIN_HISTORY_URL = '/students/auth/login-history'
const HOME_URL = '/students/home'
const EXTERNAL_PROTECTED_URL = 'https://example.invalid/protected'
const EXTERNAL_URL = 'https://example.invalid/external'
const FRESH_TOKEN = 'fresh-token'
const REFRESH_URL = '/auth/refresh'
const ROTATED_TOKEN = 'rotated-token'
const SECRET_TOKEN = 'secret-token'
const STALE_TOKEN = 'stale-token'

const originalNavigatorLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')

restoreAxiosAdapterAfterEach()

afterEach(() => {
  setAccessToken(null)
  if (originalNavigatorLocks) {
    Object.defineProperty(navigator, 'locks', originalNavigatorLocks)
  } else {
    Reflect.deleteProperty(navigator, 'locks')
  }
})

function mockNavigatorLocks(request: (name: string, task: () => Promise<unknown>) => Promise<unknown>): void {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request },
  })
}

function installGatedRefreshAdapter() {
  const firstGate = deferred<void>()
  const secondGate = deferred<void>()
  let calls = 0
  http.defaults.adapter = (async (config) => {
    if (config.url !== REFRESH_URL) throw new Error(`Unexpected request ${config.url}`)
    const callNumber = ++calls
    await (callNumber === 1 ? firstGate : secondGate).promise
    return tokenResponse(config, callNumber === 1 ? FRESH_TOKEN : ROTATED_TOKEN)
  }) satisfies AxiosAdapter
  return { firstGate, secondGate, calls: () => calls }
}

const bearer = (token: string) => `Bearer ${token}`

function authExpired(config: InternalAxiosRequestConfig, message = 'expired'): never {
  throw axiosHttpError(config, 401, { success: false, message })
}

function authorization(config: InternalAxiosRequestConfig): string | null {
  return config.headers.get('Authorization')?.toString() ?? null
}

function ok<T>(config: InternalAxiosRequestConfig, data: T) {
  return axiosResponse(config, 200, data)
}

function tokenResponse(config: InternalAxiosRequestConfig, token: string) {
  return ok(config, { success: true, data: { token } })
}

function fakeJwt(sub: string, uid?: string): string {
  const encode = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, uid })}.sig`
}

function otherTabStartsRefresh(): void {
  window.dispatchEvent(new StorageEvent('storage', { key: storageKeys.refreshMarker, newValue: `${Date.now()}-other` }))
}

describe('account requests that replace or clear the shared refresh cookie', () => {
  const changePassword = () =>
    accountOpsApi.changePassword({ currentPassword: 'old', newPassword: 'new', confirmPassword: 'new' })

  it.each([
    ['password change', changePassword],
    ['account deletion', () => accountOpsApi.deleteAccount('mei@example.com')],
  ] as const)('does not send a queued %s after another tab signs in', async (_, write) => {
    const gate = deferred<void>()
    mockNavigatorLocks(async (_name, task) => {
      await gate.promise
      return task()
    })
    setAccessToken(APP_SESSION_TOKEN)
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ok(config, { success: true, data: null }))
    http.defaults.adapter = adapter
    const result = write()
    // The other tab has received its cookie but has not finished loading its profile yet.
    localStorage.setItem(storageKeys.signInMarker, 'another sign-in')
    gate.resolve()
    await expect(result).rejects.toMatchObject({ code: 'ERR_CANCELED' })
    expect(adapter).not.toHaveBeenCalled()
  })

  it.each([null, 43])('respects the new cookie owner %s even before the storage event arrives', async (userId) => {
    setAccessToken(fakeJwt('mei@example.com', '42'))
    localStorage.setItem(storageKeys.sessionOwner, JSON.stringify({ userId }))
    const adapter = vi.fn()
    http.defaults.adapter = adapter
    await expect(changePassword()).rejects.toMatchObject({ code: 'ERR_CANCELED' })
    expect(adapter).not.toHaveBeenCalled()
  })

  it('releases the lock before refreshing an expired token and reacquires it for the retry', async () => {
    let locked = false
    mockNavigatorLocks(async (name, task) => {
      expect(name).toBe('mandarin-spark.auth-refresh')
      expect(locked).toBe(false)
      locked = true
      try {
        return await task()
      } finally {
        locked = false
      }
    })
    const sent: (string | null)[] = []
    http.defaults.adapter = async (config) => {
      expect(locked).toBe(true)
      sent.push(authorization(config))
      if (config.url === REFRESH_URL) return tokenResponse(config, FRESH_TOKEN)
      if (sent.length === 1) return authExpired(config)
      return tokenResponse(config, ROTATED_TOKEN)
    }
    setAccessToken(STALE_TOKEN)
    await expect(changePassword()).resolves.toEqual({ token: ROTATED_TOKEN })
    expect(sent).toEqual([bearer(STALE_TOKEN), null, bearer(FRESH_TOKEN)])
    expect(locked).toBe(false)
  })
})

describe('http auth refresh interceptor', () => {
  it('stops waiting for a shared refresh as soon as an individual request is cancelled', async () => {
    const gate = deferred<void>()
    const controller = new AbortController()
    const sent = vi.fn()
    setAccessToken(STALE_TOKEN)
    http.defaults.adapter = async (config) => {
      sent(config.url)
      if (config.url !== REFRESH_URL) return authExpired(config)
      await gate.promise
      return tokenResponse(config, FRESH_TOKEN)
    }
    const cancelled = vi.fn()
    const request = http.get(HOME_URL, { signal: controller.signal }).catch(cancelled)
    await flushPromises()
    const shared = refreshAccessToken()
    controller.abort()
    await flushPromises()
    const stoppedWhileRefreshing = cancelled.mock.calls.length
    gate.resolve()
    await request
    await expect(shared).resolves.toBe(FRESH_TOKEN)
    expect(stoppedWhileRefreshing).toBe(1)
    expect(cancelled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'ERR_CANCELED' }))
    expect(sent.mock.calls).toEqual([[HOME_URL], [REFRESH_URL]])
    expect(getAccessToken()).toBe(FRESH_TOKEN)
  })

  it('keeps credentials, request bodies and query values out of serialized errors after a retry', async () => {
    setAccessToken(STALE_TOKEN)
    const payload = { currentPassword: 'test-password', newEmail: 'private@example.invalid' }
    const search = 'private-query'
    const sent: (string | null)[] = []
    http.defaults.adapter = async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, FRESH_TOKEN)
      sent.push(authorization(config))
      expect(JSON.parse(config.data)).toEqual(payload)
      expect(config.params).toEqual({ search })
      if (sent.length === 1) return authExpired(config)
      throw axiosHttpError(config, 400, { fieldErrors: { newEmail: ['Email is already registered.'] } })
    }

    const error = await http
      .post('/users/me/email-change', payload, { params: { search } })
      .catch((reason: unknown) => reason)
    expect(sent).toEqual([bearer(STALE_TOKEN), bearer(FRESH_TOKEN)])
    expect(error).toMatchObject({
      response: { status: 400, data: { fieldErrors: { newEmail: ['Email is already registered.'] } } },
    })
    expect(error).not.toHaveProperty('config.data')
    expect(error).not.toHaveProperty('response.config.data')
    expect(error).not.toHaveProperty('response.config.params')
    expect(error).not.toHaveProperty('response.config.headers.Authorization')
    const serialized = JSON.stringify(error)
    expect(serialized).toContain('400')
    for (const value of [STALE_TOKEN, FRESH_TOKEN, search, ...Object.values(payload)]) {
      expect(serialized).not.toContain(value)
    }
  })

  it('drops failed upload bodies while retaining network and rate limit details', async () => {
    const form = new FormData()
    form.append('video', new Blob(['content']), 'lesson.webm')
    http.defaults.adapter = async (config) => {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config, {})
    }
    const offline = await http.post('/lessons', form).catch((reason: unknown) => reason)
    expect(isNetworkError(offline)).toBe(true)
    expect(offline).not.toHaveProperty('config.data')
    expect(offline).not.toHaveProperty('request')

    http.defaults.adapter = async (config) => {
      const failure = axiosHttpError(config, 429, { message: 'Slow down' })
      failure.response!.headers['retry-after'] = '120'
      throw failure
    }
    const limited = await http.post('/lessons', form).catch((reason: unknown) => reason)
    expect(retryAfterSeconds(limited)).toBe(120)
    expect(limited).not.toHaveProperty('response.config.data')
  })

  it('coalesces concurrent 401 refreshes and retries with the rotated access token', async () => {
    const protectedAuthorizations: Array<string | null> = []
    let refreshCalls = 0

    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) {
        refreshCalls += 1
        return tokenResponse(config, FRESH_TOKEN)
      }

      if (config.url === HOME_URL) {
        protectedAuthorizations.push(authorization(config))
        if (protectedAuthorizations.length <= 2) {
          return authExpired(config)
        }
        return ok(config, { success: true, data: { ok: true } })
      }

      throw new Error(`Unexpected request ${config.url}`)
    }) satisfies AxiosAdapter

    setAccessToken(STALE_TOKEN)

    await Promise.all([http.get(HOME_URL), http.get(HOME_URL)])

    expect(refreshCalls).toBe(1)
    expect(getAccessToken()).toBe(FRESH_TOKEN)
    expect(protectedAuthorizations).toEqual([
      bearer(STALE_TOKEN),
      bearer(STALE_TOKEN),
      bearer(FRESH_TOKEN),
      bearer(FRESH_TOKEN),
    ])
  })

  it('does not mistake business URLs containing auth-login-like text for auth session endpoints', async () => {
    let refreshCalls = 0
    let businessCalls = 0

    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) {
        refreshCalls += 1
        return tokenResponse(config, ROTATED_TOKEN)
      }

      if (config.url === BUSINESS_LOGIN_HISTORY_URL) {
        businessCalls += 1
        return businessCalls === 1 ? authExpired(config) : ok(config, { success: true, data: { ok: true } })
      }

      throw new Error(`Unexpected request ${config.url}`)
    }) satisfies AxiosAdapter

    setAccessToken(STALE_TOKEN)

    await expect(http.get(BUSINESS_LOGIN_HISTORY_URL)).resolves.toMatchObject({ status: 200 })

    expect(refreshCalls).toBe(1)
    expect(businessCalls).toBe(2)
    expect(getAccessToken()).toBe(ROTATED_TOKEN)
  })

  it.each<[string, AxiosRequestConfig]>([
    ['an absolute URL outside the configured API', { url: EXTERNAL_URL }],
    ['a protocol-relative external URL', { url: '//example.invalid/external' }],
    ['a relative URL with an external baseURL', { url: '/external', baseURL: 'https://example.invalid/api' }],
  ])('sends no credentials to %s', async (_, request) => {
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ok(config, { ok: true }))
    http.defaults.adapter = adapter
    setAccessToken(SECRET_TOKEN)

    await http.request(request)

    const [sent] = adapter.mock.lastCall!
    expect(authorization(sent)).toBeNull()
    expect(sent.withCredentials).toBe(false)
  })

  it.each([
    { url: EXTERNAL_PROTECTED_URL, token: APP_SESSION_TOKEN, message: 'external unauthorized' },
    { url: '/auth/login', token: null, message: 'Invalid email or password.' },
    { url: '/auth/me', token: FRESH_TOKEN, message: 'Please sign in to continue.' },
  ])('passes a 401 from $url back without refreshing or invalidating the session', async ({ url, token, message }) => {
    setAccessToken(token)
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => authExpired(config, message))
    http.defaults.adapter = adapter

    const response = url === '/auth/login' ? http.post(url, {}) : http.get(url)
    await expect(response).rejects.toMatchObject({ response: { status: 401 } })

    expect(adapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url }))
    expect(getAccessToken()).toBe(token)
    expect(dispatchEvent).not.toHaveBeenCalled()
  })

  it('dispatches a single auth-invalidated browser event when refresh fails for a protected endpoint', async () => {
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')

    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) {
        return authExpired(config, 'refresh expired')
      }

      if (config.url === HOME_URL) {
        return authExpired(config)
      }

      throw new Error(`Unexpected request ${config.url}`)
    }) satisfies AxiosAdapter

    setAccessToken(STALE_TOKEN)

    await expect(http.get(HOME_URL)).rejects.toMatchObject({ response: { status: 401 } })

    expect(getAccessToken()).toBeNull()
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    expect(dispatchEvent.mock.calls[0]?.[0]).toMatchObject({ type: AUTH_INVALIDATED_EVENT })
  })

  it('gives up after one retry: a request that still gets a 401 invalidates the session', async () => {
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    let refreshCalls = 0
    let protectedCalls = 0

    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) {
        refreshCalls += 1
        return tokenResponse(config, FRESH_TOKEN)
      }

      protectedCalls += 1
      return authExpired(config)
    }) satisfies AxiosAdapter

    setAccessToken(STALE_TOKEN)

    await expect(http.get(HOME_URL)).rejects.toMatchObject({ response: { status: 401 } })

    expect(refreshCalls).toBe(1)
    expect(protectedCalls).toBe(2)
    expect(getAccessToken()).toBeNull()
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
  })
})

describe('http 503 answers (maintenance)', () => {
  /** Answers every request with `status` and returns the names of the browser events dispatched meanwhile. */
  function answerWith(status: number): string[] {
    const events: string[] = []
    vi.spyOn(window, 'dispatchEvent').mockImplementation((event) => {
      events.push(event.type)
      return true
    })
    http.defaults.adapter = (async (config) => {
      throw axiosHttpError(config, status, { success: false, message: 'unavailable' })
    }) satisfies AxiosAdapter
    return events
  }

  // For a gateway timeout or a service unavailable response, the health check decides whether to show maintenance.
  it.each([502, 503, 504])('reports a %s once, keeps the session and still rejects the request', async (status) => {
    const events = answerWith(status)
    setAccessToken(APP_SESSION_TOKEN)

    await expect(http.get(HOME_URL)).rejects.toMatchObject({ response: { status } })

    expect(events).toEqual([SERVICE_UNAVAILABLE_EVENT])
    expect(getAccessToken()).toBe(APP_SESSION_TOKEN)
  })

  it('reports it for a visitor’s request and for the session refresh too', async () => {
    const events = answerWith(503)

    await expect(http.post('/public/support', {})).rejects.toMatchObject({ response: { status: 503 } })
    setAccessToken(APP_SESSION_TOKEN)
    await expect(refreshAccessToken()).rejects.toMatchObject({ response: { status: 503 } })
    expect(getAccessToken()).toBe(APP_SESSION_TOKEN)

    expect(events).toEqual([SERVICE_UNAVAILABLE_EVENT, SERVICE_UNAVAILABLE_EVENT])
  })

  it('does not report the health check itself, so checking cannot start another check', async () => {
    const events = answerWith(503)

    await expect(http.get('/health')).rejects.toMatchObject({ response: { status: 503 } })
    await expect(http.get('/health?probe=1')).rejects.toMatchObject({ response: { status: 503 } })
    await expect(http.get(new URL('/api/v1/health?probe=1', window.location.origin).href)).rejects.toMatchObject({
      response: { status: 503 },
    })

    expect(events).toEqual([])
  })

  it('does not report another origin’s 503', async () => {
    const events = answerWith(503)

    await expect(http.get(EXTERNAL_URL)).rejects.toMatchObject({ response: { status: 503 } })

    expect(events).toEqual([])
  })

  it('does not report a 500, an error of one request', async () => {
    const events = answerWith(500)

    await expect(http.get(HOME_URL)).rejects.toMatchObject({ response: { status: 500 } })

    expect(events).toEqual([])
  })
})

describe('refreshAccessToken across tabs (shared refresh cookie)', () => {
  /** Answers /auth/refresh with the given statuses in order (200 carries FRESH_TOKEN) and counts the calls. */
  function answerRefresh(...statuses: number[]): { calls: number } {
    const counter = { calls: 0 }
    http.defaults.adapter = (async (config) => {
      if (config.url !== REFRESH_URL) throw new Error(`Unexpected request ${config.url}`)
      // The refresh cookie is only ever presented with POST (the backend route is POST /auth/refresh).
      if (config.method !== 'post') throw new Error(`Unexpected ${config.method} ${config.url}`)
      const status = statuses[counter.calls] ?? 401
      counter.calls += 1
      return status === 200 ? tokenResponse(config, FRESH_TOKEN) : authExpired(config, 'refresh rejected')
    }) satisfies AxiosAdapter
    return counter
  }

  it('keeps the session retryable when a successful response has no usable access token', async () => {
    setAccessToken(STALE_TOKEN)
    http.defaults.adapter = async (config) => tokenResponse(config, '   ')

    await expect(refreshAccessToken()).rejects.toMatchObject({ name: 'ApiEnvelopeError' })
    expect(getAccessToken()).toBe(STALE_TOKEN)
    const retry = answerRefresh(200)
    await expect(refreshAccessToken()).resolves.toBe(FRESH_TOKEN)
    expect(retry.calls).toBe(1)
  })

  it('refreshes directly when the browser refuses access to the locks property', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      get() {
        throw new DOMException('Access denied', 'SecurityError')
      },
    })
    const refresh = answerRefresh(200)
    await expect(refreshAccessToken()).resolves.toBe(FRESH_TOKEN)
    expect(refresh.calls).toBe(1)
  })

  it('does not repeat a request that failed inside an acquired lock', async () => {
    mockNavigatorLocks((_name, task) => task())
    const request = vi.fn(() => Promise.reject(new DOMException('Access denied', 'SecurityError')))
    http.defaults.adapter = request
    await expect(refreshAccessToken()).rejects.toMatchObject({ name: 'SecurityError' })
    expect(request).toHaveBeenCalledOnce()
  })

  it('takes the refresh lock so tabs refresh one after another', async () => {
    const lockNames: string[] = []
    mockNavigatorLocks((name, task) => {
      lockNames.push(name)
      return task()
    })
    const refresh = answerRefresh(200)

    await expect(refreshAccessToken()).resolves.toBe(FRESH_TOKEN)

    expect(lockNames).toEqual(['mandarin-spark.auth-refresh'])
    expect(refresh.calls).toBe(1)
    expect(getAccessToken()).toBe(FRESH_TOKEN)
  })

  it('shares one request between calls in the same tab when Web Locks are unavailable', async () => {
    const refresh = answerRefresh(200)

    const tokens = await Promise.all([refreshAccessToken(), refreshAccessToken()])

    expect(tokens).toEqual([FRESH_TOKEN, FRESH_TOKEN])
    expect(refresh.calls).toBe(1)
    // Other tabs learn from the marker that the refresh cookie is about to rotate.
    expect(window.localStorage.getItem(storageKeys.refreshMarker)).not.toBeNull()
  })

  it('does not repeat a rejected refresh when no other tab is refreshing', async () => {
    const refresh = answerRefresh(401)

    await expect(refreshAccessToken()).resolves.toBeNull()

    expect(refresh.calls).toBe(1)
    expect(getAccessToken()).toBeNull()
  })

  it('honours a saved sign-out even when the browser still has its refresh cookie', async () => {
    const refresh = answerRefresh(200)
    window.localStorage.setItem(storageKeys.sessionOwner, JSON.stringify({ userId: null, at: Date.now() }))

    await expect(refreshAccessToken()).resolves.toBeNull()
    expect(refresh.calls).toBe(0)

    window.localStorage.setItem(storageKeys.sessionOwner, JSON.stringify({ userId: 7, at: Date.now() }))
    await expect(refreshAccessToken()).resolves.toBe(FRESH_TOKEN)
    expect(refresh.calls).toBe(1)
  })

  it('retries once when the 401 follows a refresh started in another tab', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const refresh = answerRefresh(401, 200)
    otherTabStartsRefresh()

    const pending = refreshAccessToken()
    await vi.advanceTimersByTimeAsync(300)
    await expect(pending).resolves.toBe(FRESH_TOKEN)

    expect(refresh.calls).toBe(2)
    expect(getAccessToken()).toBe(FRESH_TOKEN)
  })

  it('retries only once', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const refresh = answerRefresh(401, 401, 200)
    otherTabStartsRefresh()

    const pending = refreshAccessToken()
    await vi.advanceTimersByTimeAsync(300)
    await expect(pending).resolves.toBeNull()

    expect(refresh.calls).toBe(2)
  })
})

describe('requests that outlive their access-token session', () => {
  it('never retries a visitor request with an account adopted while its response was pending', async () => {
    const auth = useAuthStore(createPinia())
    const gate = deferred<void>()
    const next = accountOf('Lin')
    const sent: (string | null)[] = []
    http.defaults.adapter = async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, FRESH_TOKEN)
      if (config.url === '/auth/me') return ok(config, { success: true, data: next })
      sent.push(authorization(config))
      await gate.promise
      return authExpired(config)
    }
    const pending = http.put('/users/me/profile', { fullName: 'Previous name' })
    await auth.bootstrap()
    expect(auth.currentUser).toEqual(next)
    gate.resolve()
    await expect(pending).rejects.toMatchObject({ response: { status: 401 } })
    expect(sent).toEqual([null])
    expect(getAccessToken()).toBe(FRESH_TOKEN)
  })

  it('keeps the caller’s credentials and discards a successful response after an account change', async () => {
    const release = deferred<void>()
    const credentials: Array<string | null> = []
    http.defaults.adapter = async (config) => {
      credentials.push(authorization(config))
      await release.promise
      return ok(config, { success: true, data: { name: 'First account' } })
    }
    setAccessToken(STALE_TOKEN)
    const firstAccount = http.get(HOME_URL)
    setAccessToken(FRESH_TOKEN)
    release.resolve()

    await expect(firstAccount).rejects.toMatchObject({ code: 'ERR_CANCELED' })
    expect(credentials).toEqual([bearer(STALE_TOKEN)])
  })

  it.each([
    [null, true],
    [null, false],
    [FRESH_TOKEN, true],
    [FRESH_TOKEN, false],
  ] as const)('ignores a pending refresh after token becomes %s (success=%s)', async (nextToken, succeeds) => {
    const gate = deferred<void>()
    http.defaults.adapter = (async (config) => {
      await gate.promise
      return succeeds ? tokenResponse(config, ROTATED_TOKEN) : authExpired(config)
    }) satisfies AxiosAdapter
    setAccessToken(STALE_TOKEN)
    const refresh = refreshAccessToken()
    await flushPromises()

    setAccessToken(nextToken)
    gate.resolve()

    await expect(refresh).resolves.toBeNull()
    expect(getAccessToken()).toBe(nextToken)
  })

  it('does not replay an old write with the next signed-in account', async () => {
    const gate = deferred<void>()
    const requests: string[] = []
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    http.defaults.adapter = (async (config) => {
      requests.push(config.url ?? '')
      if (config.url === REFRESH_URL) return tokenResponse(config, ROTATED_TOKEN)
      await gate.promise
      return authExpired(config)
    }) satisfies AxiosAdapter
    setAccessToken(STALE_TOKEN)
    const result = expect(http.put('/users/me/profile', { fullName: 'Previous account' })).rejects.toMatchObject({
      response: { status: 401 },
    })
    await flushPromises()
    setAccessToken(FRESH_TOKEN)
    gate.resolve()
    await result

    expect(requests).toEqual(['/users/me/profile'])
    expect(getAccessToken()).toBe(FRESH_TOKEN)
    expect(dispatchEvent).not.toHaveBeenCalled()
  })

  it('does not clear a newer session when an old sign-in fails', async () => {
    const gate = deferred<void>()
    http.defaults.adapter = (async (config) => {
      await gate.promise
      return authExpired(config)
    }) satisfies AxiosAdapter
    const result = expect(http.post('/auth/login', {})).rejects.toMatchObject({ response: { status: 401 } })
    await flushPromises()
    setAccessToken(FRESH_TOKEN)
    gate.resolve()
    await result
    expect(getAccessToken()).toBe(FRESH_TOKEN)
  })

  it('does not invalidate a newer session when an old retry fails', async () => {
    const gate = deferred<void>()
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    let protectedCalls = 0
    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, ROTATED_TOKEN)
      protectedCalls += 1
      if (protectedCalls > 1) await gate.promise
      return authExpired(config)
    }) satisfies AxiosAdapter
    setAccessToken(STALE_TOKEN)
    const result = expect(http.get(HOME_URL)).rejects.toMatchObject({ response: { status: 401 } })
    await flushPromises()
    expect(protectedCalls).toBe(2)
    setAccessToken(FRESH_TOKEN)
    gate.resolve()
    await result
    expect(getAccessToken()).toBe(FRESH_TOKEN)
    expect(dispatchEvent).not.toHaveBeenCalled()
  })

  it('does not send a refresh queued behind another tab after sign-out', async () => {
    const gate = deferred<void>()
    mockNavigatorLocks(async (_name, task) => {
      await gate.promise
      return task()
    })
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => tokenResponse(config, ROTATED_TOKEN))
    http.defaults.adapter = adapter
    setAccessToken(STALE_TOKEN)
    const refresh = refreshAccessToken()
    setAccessToken(null)
    gate.resolve()
    await expect(refresh).resolves.toBeNull()
    expect(adapter).not.toHaveBeenCalled()
    expect(getAccessToken()).toBeNull()
  })

  it('keeps the new refresh shared after an older refresh settles', async () => {
    const gated = installGatedRefreshAdapter()
    setAccessToken(STALE_TOKEN)
    const oldRefresh = refreshAccessToken()
    await flushPromises()
    setAccessToken(FRESH_TOKEN)
    const newRefresh = refreshAccessToken()
    await flushPromises()
    gated.firstGate.resolve()
    await oldRefresh
    const sharedNewRefresh = refreshAccessToken()
    await flushPromises()
    gated.secondGate.resolve()
    const tokens = await Promise.all([oldRefresh, newRefresh, sharedNewRefresh])

    expect(tokens).toEqual([null, ROTATED_TOKEN, ROTATED_TOKEN])
    expect(gated.calls()).toBe(2)
    expect(getAccessToken()).toBe(ROTATED_TOKEN)
  })

  it('invalidates once when concurrent requests share a failed refresh', async () => {
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    http.defaults.adapter = (async (config) => authExpired(config)) satisfies AxiosAdapter
    setAccessToken(STALE_TOKEN)
    await Promise.allSettled([http.get(HOME_URL), http.get(HOME_URL)])
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    expect(getAccessToken()).toBeNull()
  })

  it('cancels a retry if the session changes before the request interceptor runs', async () => {
    const gate = deferred<void>()
    let attempts = 0
    let sentWrites = 0
    const interceptor = http.interceptors.request.use(async (config) => {
      if (config.url === HOME_URL && ++attempts === 2) await gate.promise
      return config
    })
    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, ROTATED_TOKEN)
      sentWrites += 1
      return authExpired(config)
    }) satisfies AxiosAdapter
    try {
      setAccessToken(STALE_TOKEN)
      const result = expect(http.post(HOME_URL, { value: 'old write' })).rejects.toMatchObject({ code: 'ERR_CANCELED' })
      await flushPromises()
      expect(attempts).toBe(2)
      setAccessToken(FRESH_TOKEN)
      gate.resolve()
      await result
      expect(sentWrites).toBe(1)
      expect(getAccessToken()).toBe(FRESH_TOKEN)
    } finally {
      gate.resolve()
      http.interceptors.request.eject(interceptor)
    }
  })

  it('does not retry refresh after sign-out during the other-tab cookie settling delay', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => authExpired(config))
    http.defaults.adapter = adapter
    setAccessToken(STALE_TOKEN)
    otherTabStartsRefresh()
    const refresh = refreshAccessToken()
    await flushPromises()
    expect(adapter).toHaveBeenCalledOnce()
    setAccessToken(null)
    await vi.advanceTimersByTimeAsync(300)
    await expect(refresh).resolves.toBeNull()
    expect(adapter).toHaveBeenCalledOnce()
    expect(getAccessToken()).toBeNull()
  })

  it('falls back to a direct refresh when navigator.locks.request rejects with SecurityError', async () => {
    const request = vi.fn(() => Promise.reject(new DOMException('Storage access denied', 'SecurityError')))
    mockNavigatorLocks(request)
    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, FRESH_TOKEN)
      throw new Error(`Unexpected request ${config.url}`)
    }) satisfies AxiosAdapter

    setAccessToken(STALE_TOKEN)
    await expect(refreshAccessToken()).resolves.toBe(FRESH_TOKEN)
    expect(request).toHaveBeenCalledOnce()
    expect(getAccessToken()).toBe(FRESH_TOKEN)
  })

  it.each([
    ['different address', 'bob@example.com', '42', false],
    ['reused address', 'alice@example.com', '43', false],
    ['missing account id', 'alice@example.com', undefined, false],
    ['same account', 'alice@example.com', '42', true],
  ] as const)('checks account identity on refresh (%s)', async (_, email, uid, accepted) => {
    const aliceToken = fakeJwt('alice@example.com', '42')
    const replacement = fakeJwt(email, uid)
    http.defaults.adapter = (async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, replacement)
      throw new Error(`Unexpected request ${config.url}`)
    }) satisfies AxiosAdapter

    setAccessToken(aliceToken)
    const expected = accepted ? replacement : null
    await expect(refreshAccessToken()).resolves.toBe(expected)
    expect(getAccessToken()).toBe(expected)
  })

  it('does not bind a visitor to the first account when its profile could not load', async () => {
    const auth = useAuthStore(createPinia())
    const next = accountOf('Lin', { id: 43, email: 'lin@example.com' })
    const previous = fakeJwt('mei@example.com', '42')
    const replacement = fakeJwt(next.email, String(next.id))
    let token = previous
    http.defaults.adapter = async (config) => {
      if (config.url === REFRESH_URL) return tokenResponse(config, token)
      if (config.url !== '/auth/me') throw new Error(`Unexpected request ${config.url}`)
      if (authorization(config) === bearer(previous)) throw new Error('offline')
      expect(authorization(config)).toBe(bearer(replacement))
      return ok(config, { success: true, data: next })
    }
    await expect(auth.bootstrap()).rejects.toThrow('offline')
    expect.soft(getAccessToken()).toBeNull()
    expect(auth.currentUser).toBeNull()

    token = replacement
    const announcement = JSON.stringify({ userId: next.id, at: Date.now() })
    localStorage.setItem(storageKeys.sessionOwner, announcement)
    auth.followOtherTabSession(announcement)
    await auth.bootstrap()
    expect(auth.currentUser).toEqual(next)
    expect(getAccessToken()).toBe(replacement)
  })

  it.each(['/health', '/public/support', '/auth/confirm-email'])(
    'sends %s without credentials and takes its answer across a change of account',
    async (url) => {
      const release = deferred<void>()
      http.defaults.adapter = async (config) => {
        expect(authorization(config)).toBeNull()
        expect(config.withCredentials).toBe(false)
        await release.promise
        return ok(config, { success: true })
      }
      setAccessToken(STALE_TOKEN)
      const answer = http.request({ url })
      setAccessToken(FRESH_TOKEN)
      release.resolve()
      await expect(answer).resolves.toMatchObject({ data: { success: true } })
    },
  )

  it('aborts a fresh refresh if the session changes while awaiting an in-flight refresh', async () => {
    const gated = installGatedRefreshAdapter()

    setAccessToken(STALE_TOKEN)
    const initial = refreshAccessToken()
    const staleFresh = refreshAccessToken(undefined, { fresh: true })
    setAccessToken(null)
    gated.firstGate.resolve()
    await expect(initial).resolves.toBeNull()
    await expect(staleFresh).resolves.toBeNull()
    expect(gated.calls()).toBe(1)
  })

  it('coalesces concurrent fresh waiters after an in-flight refresh completes', async () => {
    const gated = installGatedRefreshAdapter()

    setAccessToken(STALE_TOKEN)
    const inflight = refreshAccessToken()
    const freshA = refreshAccessToken(undefined, { fresh: true })
    const freshB = refreshAccessToken(undefined, { fresh: true })
    gated.firstGate.resolve()
    await expect(inflight).resolves.toBe(FRESH_TOKEN)
    await flushPromises()
    expect(gated.calls()).toBe(2)
    gated.secondGate.resolve()
    await expect(Promise.all([freshA, freshB])).resolves.toEqual([ROTATED_TOKEN, ROTATED_TOKEN])
    expect(gated.calls()).toBe(2)
  })
})

describe('administrator verification is scoped to one explicit action', () => {
  afterEach(() => verification.value?.(false))
  it('asks for confirmation before resubmitting a refused write exactly once', async () => {
    setAccessToken(APP_SESSION_TOKEN)
    let calls = 0
    http.defaults.adapter = (async (config) => {
      calls++
      if (calls === 1) throw axiosHttpError(config, 428, { success: false })
      return ok(config, { success: true })
    }) satisfies AxiosAdapter
    const request = http.post('/admin/admin-invites', {})
    await flushPromises()
    expect(calls).toBe(1)
    expect(verification.value).not.toBeNull()
    verification.value?.(true)
    expect((await request).status).toBe(200)
    expect(calls).toBe(2)
  })
  it('never retries a cancelled confirmation or replays across users', async () => {
    setAccessToken(APP_SESSION_TOKEN)
    let calls = 0
    http.defaults.adapter = (async (config) => {
      calls++
      throw axiosHttpError(config, 428, { success: false })
    }) satisfies AxiosAdapter
    for (const changed of [false, true]) {
      const request = expect(http.post('/users/me/password', {})).rejects.toBeDefined()
      await flushPromises()
      expect(verification.value).not.toBeNull()
      if (changed) {
        setAccessToken(null)
        setAccessToken(FRESH_TOKEN)
      }
      verification.value?.(changed)
      await request
    }
    expect(calls).toBe(2)
  })
  it('sends no access token when replacing a lost device', async () => {
    setAccessToken(APP_SESSION_TOKEN)
    let sent: string | null = 'unexpected'
    http.defaults.adapter = (async (config) => {
      sent = authorization(config)
      return ok(config, {})
    }) satisfies AxiosAdapter
    await http.post('/auth/admin-recovery', {})
    expect(sent).toBeNull()
  })
})
