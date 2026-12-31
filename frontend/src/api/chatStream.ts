import {
  AUTHORIZATION_HEADER,
  bearer,
  getAccessToken,
  getAuthSessionVersion,
  http,
  invalidateAuthSession,
  refreshForRetry,
  reportServiceDown,
  requireCurrentSession,
} from './http'
import type { AiChatResponse } from '@/types/ai'
import { AI_RESULT_STATUSES, type AppLanguage } from '@/types/api'
import { apiClientMessage } from '@/plugins/apiClientMessages'
import { ApiEnvelopeError, httpStatusMessage } from '@/utils/apiError'
import { beginRequest } from '@/utils/diagnostics'
import { isRecord } from '@/utils/isRecord'
import { isRecordId } from '@/utils/recordId'
import { cleanServerMessage } from '@/utils/serverMessages'

import { JSON_CONTENT_TYPE_PATTERN } from './request'

const AI_CHAT_STREAM_PATH = '/ai/chat/stream'
/** Allow the server's 45 s stream deadline and network transit, both for headers and for the response body. */
const AI_STREAM_TIMEOUT_MS = 50_000
const JSON_CONTENT_TYPE = 'application/json'

function cancelBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined)
}

/** fetch() and a body read reject with a TypeError when the connection fails: say so as a network error. */
function asNetworkError(error: unknown): unknown {
  return error instanceof TypeError ? new ApiEnvelopeError(apiClientMessage('network')) : error
}

interface AiChatPayload {
  message: string
  languagePreference?: AppLanguage
  sessionId?: number
}

type AiStreamHandlers = {
  onDelta?: (chunk: string) => void
  /** Cancels the request and stops reading the stream; the call then rejects with a DOMException named `AbortError`. */
  signal?: AbortSignal
}

/** The server's JSON error body when there is a readable one, otherwise the message for the HTTP status. */
async function sseHttpError(response: Response): Promise<ApiEnvelopeError> {
  const { status } = response
  const isJson = JSON_CONTENT_TYPE_PATTERN.test(response.headers.get('content-type') ?? '')
  if (!isJson) cancelBody(response)
  const payload: unknown = isJson ? await response.json().catch(() => null) : null
  const streamFallback = apiClientMessage('streamFallback')
  const message = isRecord(payload) ? cleanServerMessage(payload.message) : null
  return new ApiEnvelopeError(message ?? httpStatusMessage(status, streamFallback) ?? streamFallback, status)
}

function streamAbortError(): DOMException {
  return new DOMException('The AI chat stream was cancelled.', 'AbortError')
}

function incompleteStream(): ApiEnvelopeError {
  return new ApiEnvelopeError(apiClientMessage('streamIncomplete'))
}

function isChatResponse(value: unknown): value is AiChatResponse {
  if (!isRecord(value) || typeof value.aiResponse !== 'string' || !value.aiResponse.trim()) return false
  const { status, sessionId, chatMessageId } = value
  if (!AI_RESULT_STATUSES.some((known) => known === status)) return false
  // A completed answer is always stored. A refusal can refer to an existing thread but never creates a message.
  return status === 'SUCCESS'
    ? isRecordId(sessionId) && isRecordId(chatMessageId)
    : (sessionId === null || isRecordId(sessionId)) && chatMessageId === null
}

function parseCompletion(data: string): AiChatResponse {
  let payload: unknown
  try {
    payload = JSON.parse(data)
  } catch {
    throw incompleteStream()
  }
  if (!isChatResponse(payload)) throw incompleteStream()
  return payload
}

/** Only a complete event ends a successful stream. Comments and events without data are ignored. */
function handleSseEvent(rawEvent: string, onDelta: AiStreamHandlers['onDelta']): AiChatResponse | undefined {
  let event = 'message'
  const dataLines: string[] = []
  // SSE consumes at most one separator space. Any further whitespace belongs to the reply.
  for (const line of rawEvent.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice('event:'.length).trim()
    else if (line.startsWith('data:'))
      dataLines.push(line.slice(line.startsWith('data: ') ? 'data: '.length : 'data:'.length))
  }
  if (!dataLines.length) return undefined

  const data = dataLines.join('\n')
  switch (event) {
    case 'complete':
      return parseCompletion(data)
    case 'error':
      throw new ApiEnvelopeError(cleanServerMessage(data) ?? apiClientMessage('streamStopped'))
    case 'delta':
      onDelta?.(data)
  }
  return undefined
}

async function readSseStream(
  response: Response,
  signal: AbortSignal,
  sessionVersion: number,
  onDelta?: AiStreamHandlers['onDelta'],
): Promise<AiChatResponse> {
  const assertActive = () => {
    signal.throwIfAborted()
    requireCurrentSession(sessionVersion)
  }

  if (!response.body) {
    assertActive()
    throw new ApiEnvelopeError(apiClientMessage('streamMissingBody'))
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''

  // Cancelling the reader settles a pending read() and closes the connection.
  const cancelRead = () => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', cancelRead, { once: true })

  try {
    assertActive()
    while (true) {
      const { value, done } = await reader.read().catch((error: unknown) => {
        assertActive()
        throw asNetworkError(error)
      })
      assertActive()
      try {
        buffer += decoder.decode(value, { stream: !done })
      } catch {
        throw incompleteStream()
      }
      const events = buffer.split(/\r?\n\r?\n/)
      if (!done) buffer = events.pop() ?? ''

      for (const event of events) {
        const complete = handleSseEvent(event, onDelta)
        if (complete) return complete
        // A delta callback can cancel the request or change accounts before the next event in this chunk.
        assertActive()
      }
      if (done) throw incompleteStream()
    }
  } finally {
    signal.removeEventListener('abort', cancelRead)
    // Parsing or a delta handler can fail before the server has closed the body.
    cancelRead()
    reader.releaseLock()
  }
}

async function sendAiChatStreamRequest(
  payload: AiChatPayload,
  signal: AbortSignal,
  token: string | null,
): Promise<Response> {
  signal.throwIfAborted()
  const headers = new Headers({ Accept: 'text/event-stream', 'Content-Type': JSON_CONTENT_TYPE })
  if (token) headers.set(AUTHORIZATION_HEADER, bearer(token))

  try {
    return await fetch(http.getUri({ url: AI_CHAT_STREAM_PATH }), {
      method: 'POST',
      credentials: 'include',
      headers,
      signal,
      body: JSON.stringify(payload),
    })
  } catch (error) {
    throw asNetworkError(error)
  }
}

export async function apiChatStream(payload: AiChatPayload, handlers: AiStreamHandlers = {}): Promise<AiChatResponse> {
  const version = getAuthSessionVersion()
  if (handlers.signal?.aborted) throw streamAbortError()
  // One deadline covers connection setup, the optional retry and the whole response body (including error JSON).
  const abortController = new AbortController()
  const signal = abortController.signal
  const timeoutId = globalThis.setTimeout(() => abortController.abort(), AI_STREAM_TIMEOUT_MS)
  const abortFromCaller = () => abortController.abort()
  handlers.signal?.addEventListener('abort', abortFromCaller, { once: true })

  let complete = beginRequest('stream')
  let received: Response | undefined
  function finish(result: 'ok' | 'http' | 'timeout' | 'incomplete' | 'network') {
    complete(result, received?.status, received?.redirected ? undefined : received?.headers.get('X-Request-Id'))
  }
  try {
    const token = getAccessToken()
    let response = await sendAiChatStreamRequest(payload, signal, token)
    received = response
    // A protected stream can retry once, while its original account session is still current.
    if (response.status === 401 && version === getAuthSessionVersion()) {
      finish('http')
      const refreshedToken = await refreshForRetry(token ? bearer(token) : null, signal).catch((error: unknown) => {
        cancelBody(response)
        throw error
      })
      if (refreshedToken && version === getAuthSessionVersion()) {
        cancelBody(response)
        received = undefined
        complete = beginRequest('stream')
        response = await sendAiChatStreamRequest(payload, signal, refreshedToken)
        received = response
      }
      if (response.status === 401) {
        const rejectedToken = refreshedToken ?? token
        invalidateAuthSession(version, rejectedToken ? bearer(rejectedToken) : null)
      }
    }
    if (!response.ok) {
      finish('http')
      reportServiceDown(response.status, version)
      throw await sseHttpError(response)
    }
    const answer = await readSseStream(response, signal, version, handlers.onDelta)
    finish('ok')
    return answer
  } catch (error) {
    if (handlers.signal?.aborted) throw streamAbortError()
    finish(signal.aborted ? 'timeout' : received ? 'incomplete' : 'network')
    if (signal.aborted) throw new ApiEnvelopeError(apiClientMessage('streamTimeout'))
    throw error
  } finally {
    globalThis.clearTimeout(timeoutId)
    handlers.signal?.removeEventListener('abort', abortFromCaller)
  }
}
