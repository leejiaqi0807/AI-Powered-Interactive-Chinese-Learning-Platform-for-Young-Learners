/** Low-level REST envelope and protected blob download helpers shared by all domain API modules. */
import type { AxiosRequestConfig } from 'axios'

import { apiClientMessage } from '@/plugins/apiClientMessages'
import type { ApiResponse } from '@/types/api'
import { ApiEnvelopeError, apiErrorResponse, isWriteOutcomeUnknown } from '@/utils/apiError'
import { invalidEnvelope } from '@/utils/diagnostics'
import { isRecord } from '@/utils/isRecord'
import { cleanServerMessage } from '@/utils/serverMessages'

import { getAuthSessionVersion, http } from './http'

const DISPOSITION_PARAMETER = /(?:^|;)\s*([^=\s;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/g
export const JSON_CONTENT_TYPE_PATTERN = /^\s*application\/(?:[^;\s]+\+)?json\s*(?:;|$)/i
const HTML_CONTENT_TYPE_PATTERN = /^\s*(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i

export type DownloadResult = {
  blob: Blob
  fileName: string | null
}

/** A REST call and a file download can both receive a JSON failure with a 2xx status. */
function envelopeError(payload: unknown): ApiEnvelopeError {
  const message =
    isRecord(payload) && payload.success === false
      ? (cleanServerMessage(payload.message) ?? apiClientMessage('fallback'))
      : apiClientMessage('unexpectedFormat')
  return new ApiEnvelopeError(message)
}

/**
 * The `data` of a successful `ApiResponse` envelope. The backend answers every failure with an error status, which
 * axios rejects; a 2xx answer that is no envelope at all (a proxy's page) throws an ApiEnvelopeError.
 */
async function unwrap<T>(request: Promise<{ data: ApiResponse<T> }>): Promise<T> {
  const response = await request
  const payload = response.data
  if (payload?.success !== true || !('data' in payload)) {
    invalidEnvelope(response)
    throw envelopeError(payload)
  }
  return payload.data
}

export const apiGet = <T>(url: string, config?: AxiosRequestConfig) => unwrap<T>(http.get(url, config))
export const apiPost = <T>(url: string, body?: unknown, config?: AxiosRequestConfig) =>
  unwrap<T>(http.post(url, body, config))
export const apiPut = <T>(url: string, body?: unknown, config?: AxiosRequestConfig) =>
  unwrap<T>(http.put(url, body, config))
export const apiPatch = <T>(url: string, body?: unknown) => unwrap<T>(http.patch(url, body))
export const apiDelete = <T>(url: string, config?: AxiosRequestConfig) => unwrap<T>(http.delete(url, config))

/**
 * A missing receipt can follow a committed change. Read once in the same session and keep the original error on a
 * mismatch.
 */
export async function writeWithReadback<T>(
  write: () => Promise<T>,
  read: () => Promise<T>,
  matches: (saved: T) => boolean,
): Promise<T> {
  const session = getAuthSessionVersion()
  try {
    return await write()
  } catch (failure) {
    if (session === getAuthSessionVersion() && isWriteOutcomeUnknown(failure)) {
      const saved = await read().catch(() => null)
      if (saved != null && session === getAuthSessionVersion() && matches(saved)) return saved
    }
    throw failure
  }
}

export const withOperationId = (operationId?: string) => ({ params: { operationId } })
export const withRevision = (expectedRevision?: string | number) => ({ params: { expectedRevision } })
export const withUpdatedAt = (expectedUpdatedAt: string, operationId?: string) => ({
  params: { expectedUpdatedAt, operationId },
})

/** The file name of a Content-Disposition header (the UTF-8 form first), or null. */
function parseContentDispositionFileName(contentDisposition: unknown): string | null {
  if (typeof contentDisposition !== 'string') return null

  let fallback: string | undefined
  let encoded: string | undefined
  for (const [, name, quoted, token] of contentDisposition.matchAll(DISPOSITION_PARAMETER)) {
    const value = quoted?.replace(/\\(.)/g, '$1') ?? token
    if (!value) continue
    if (name?.toLowerCase() === 'filename') fallback ??= value
    if (name?.toLowerCase() === 'filename*') encoded ??= /^UTF-8'[^']*'(.+)$/i.exec(value)?.[1]
  }
  if (!encoded) return fallback ?? null
  try {
    return decodeURIComponent(encoded)
  } catch {
    return fallback ?? encoded
  }
}

function blobContentType(data: unknown, headers: unknown): string {
  if (data instanceof Blob && data.type) return data.type
  return isRecord(headers) && typeof headers['content-type'] === 'string' ? headers['content-type'] : ''
}

async function parseJsonBlob(data: unknown): Promise<unknown> {
  if (!(data instanceof Blob)) return undefined
  try {
    return JSON.parse(await data.text()) as unknown
  } catch {
    return undefined
  }
}

/** A failed blob download receives the server's JSON error as a Blob; parse it so its message can be shown. */
async function readBlobErrorBody(error: unknown): Promise<never> {
  const response = apiErrorResponse(error)
  if (response && JSON_CONTENT_TYPE_PATTERN.test(blobContentType(response.data, response.headers))) {
    const parsed = await parseJsonBlob(response.data)
    if (parsed !== undefined) response.data = parsed
  }
  throw error
}

/** A protected file fetched with the bearer token as a Blob, with its file name. */
export async function apiDownload(url: string, config?: AxiosRequestConfig): Promise<DownloadResult> {
  const response = await http.get<Blob>(url, { ...config, responseType: 'blob' }).catch(readBlobErrorBody)
  const contentType = blobContentType(response.data, response.headers)
  if (!(response.data instanceof Blob) || response.data.size === 0 || HTML_CONTENT_TYPE_PATTERN.test(contentType)) {
    invalidEnvelope(response)
    throw new ApiEnvelopeError(apiClientMessage('unexpectedFormat'))
  }
  if (JSON_CONTENT_TYPE_PATTERN.test(contentType)) {
    invalidEnvelope(response)
    throw envelopeError(await parseJsonBlob(response.data))
  }
  return { blob: response.data, fileName: parseContentDispositionFileName(response.headers?.['content-disposition']) }
}
