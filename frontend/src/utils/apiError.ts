import { isCancel } from 'axios'

import { apiClientMessage } from '@/plugins/apiClientMessages'
import {
  cleanServerMessage,
  isKnownServerMessage,
  localizeServerMessage,
  messageKey,
  SERVER_MESSAGE,
} from '@/utils/serverMessages'

/** Gives REST envelope and streaming errors the same status and message shape as an HTTP failure. */
export class ApiEnvelopeError extends Error {
  readonly response: { status?: number; data: { message: string } }

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiEnvelopeError'
    this.response = { status, data: { message } }
  }
}

type ApiErrorPayload = {
  response?: {
    status?: number
    headers?: Record<string, unknown>
    data?: {
      message?: unknown
      fieldErrors?: unknown
    }
  }
  request?: unknown
  code?: string
}

/** Maps an HTTP status code to its generic SDD Table 6.3 message, or null when no status-specific message applies. */
export function httpStatusMessage(status: number | undefined, fallback?: string): string | null {
  if (status === 401) return apiClientMessage('unauthorized')
  if (status === 403) return apiClientMessage('forbidden')
  if (status === 404) return fallback ?? apiClientMessage('notFound')
  if (status === 429) return apiClientMessage('rateLimited')
  if (status && status >= 500) return apiClientMessage('server')
  return null
}

/**
 * The message to show for a failed request (SDD Table 6.3). A readable server message wins, and where it only says that
 * something in the form is wrong, the first field message that can be shown in every language; otherwise the HTTP status
 * or transport failure picks a generic message. `fallback` is the caller's text for a missing item (404) and for any
 * other failure without a more specific message.
 */
export function resolveApiError(reason: unknown, fallback?: string): string {
  const payload = reason as ApiErrorPayload | null
  const serverMessage = cleanServerMessage(payload?.response?.data?.message)

  // The server says how long a pause lasts, after too many wrong passwords or too many requests.
  const pause = retryAfterSeconds(reason)
  if (payload?.response?.status === 429 && pause !== null) {
    const key = matchesMessage(serverMessage, SERVER_MESSAGE.TOO_MANY_PASSWORDS) ? 'passwordPaused' : 'rateLimitedFor'
    return apiClientMessage(key).replace('{minutes}', String(Math.ceil(pause / 60)))
  }

  // FRLANG02: known backend messages are shown in the interface language; others stay as sent.
  if (serverMessage) {
    const detail = matchesMessage(serverMessage, SERVER_MESSAGE.VALIDATION_FAILED)
      ? Object.values(apiFieldErrors(reason)).find(isKnownServerMessage)
      : undefined
    return localizeServerMessage(detail ?? serverMessage)
  }

  const statusMessage = httpStatusMessage(payload?.response?.status, fallback)
  if (statusMessage) return statusMessage

  if (isTimeoutCode(payload?.code)) return apiClientMessage('timeout')

  if (isNetworkError(reason)) {
    return apiClientMessage('network')
  }

  return fallback ?? apiClientMessage('fallback')
}

/** The seconds of a refused request's Retry-After header, or null without one. */
export function retryAfterSeconds(reason: unknown): number | null {
  const seconds = Number((reason as ApiErrorPayload | null)?.response?.headers?.['retry-after'])
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

function isTimeoutCode(code: string | undefined): boolean {
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT'
}

/** True when a request failed at the transport layer with no HTTP response, and was neither cancelled nor timed out. */
export function isNetworkError(reason: unknown): boolean {
  if (isCancel(reason)) return false
  const payload = reason as ApiErrorPayload | null
  if (payload?.code === 'ERR_CANCELED' || isTimeoutCode(payload?.code)) return false
  return Boolean(payload?.request) && !payload?.response
}

/** HTTP status of a failed request, or null for network errors and non-HTTP failures. */
export function apiErrorStatus(reason: unknown): number | null {
  return (reason as ApiErrorPayload | null)?.response?.status ?? null
}

/** A missing confirmation, request timeout or server error can follow a committed write. */
export function isWriteOutcomeUnknown(reason: unknown): boolean {
  const status = apiErrorStatus(reason)
  return status === null || status === 408 || status >= 500
}

/**
 * True when a failed request is the server's refusal with `message` (its English text), for a refusal a page explains
 * in its own words. Matched as a message is matched for translation: case, repeated spaces and a final full stop do
 * not matter.
 */
export function hasServerMessage(reason: unknown, message: string): boolean {
  const sent = cleanServerMessage((reason as ApiErrorPayload | null)?.response?.data?.message)
  return matchesMessage(sent, message)
}

function matchesMessage(sent: string | null, message: string): boolean {
  return sent !== null && messageKey(sent) === messageKey(message)
}

/**
 * The server's own message for each field of a rejected form (HTTP 400 `fieldErrors`, English as sent; the first readable
 * message per field). Empty when the failure names no field.
 */
export function apiFieldErrors(reason: unknown): Record<string, string> {
  const fieldErrors = (reason as ApiErrorPayload | null)?.response?.data?.fieldErrors
  if (!fieldErrors || typeof fieldErrors !== 'object') return {}
  const found: Record<string, string> = {}
  for (const [field, messages] of Object.entries(fieldErrors)) {
    if (!Array.isArray(messages)) continue
    for (const message of messages) {
      const first = cleanServerMessage(message)
      if (!first) continue
      found[field] = first
      break
    }
  }
  return found
}
