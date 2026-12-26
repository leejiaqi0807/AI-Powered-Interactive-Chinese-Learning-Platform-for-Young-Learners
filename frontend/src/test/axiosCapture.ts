import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, expect } from 'vitest'

import { http } from '@/api/http'

import { itemAt } from './itemAt'

const ORIGINAL_ADAPTER = http.defaults.adapter

/** Puts the shared axios adapter back after every test of the calling file (tests replace it to answer requests). */
export function restoreAxiosAdapterAfterEach(): void {
  afterEach(() => {
    http.defaults.adapter = ORIGINAL_ADAPTER
  })
}

/** One request seen by the capture adapter; `data` is the parsed JSON body when there is one. */
interface CapturedRequest {
  method: string
  url: string
  data?: unknown
  params?: unknown
  timeout?: number
  signal?: InternalAxiosRequestConfig['signal']
  responseType?: InternalAxiosRequestConfig['responseType']
}

/** What each request says, not how it is sent. `toEqual` then also refuses a query or body the expected list leaves out. */
export function sentRequests(calls: readonly CapturedRequest[]) {
  return calls.map(({ method, url, params, data }) => ({ method, url, params, data }))
}

export function capturedForm(calls: readonly CapturedRequest[], index: number): FormData {
  const { method, url, data } = itemAt(calls, index)
  if (!(data instanceof FormData)) throw new TypeError(`Expected FormData for ${method} ${url}.`)
  return data
}

/** A plain axios response for an adapter to return or throw. */
export function axiosResponse<T>(config: InternalAxiosRequestConfig, status: number, data: T): AxiosResponse<T> {
  return {
    data,
    status,
    statusText: status >= 400 ? 'Error' : 'OK',
    headers: {},
    config,
  }
}

/** What axios rejects with when the server answers an error `status` (4xx or 5xx) with `data`. */
export function axiosHttpError(config: InternalAxiosRequestConfig, status: number, data: unknown): AxiosError {
  const response = axiosResponse(config, status, data)
  return new AxiosError(
    `Request failed with status code ${status}`,
    status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
    config,
    undefined,
    response,
  )
}

/**
 * Replaces the shared axios adapter: records every request and answers each with `respond` (default: an empty success
 * envelope). See restoreAxiosAdapterAfterEach.
 */
export function installAxiosCapture(
  respond: (config: InternalAxiosRequestConfig) => AxiosResponse | Promise<AxiosResponse> = (config) =>
    axiosResponse(config, 200, { success: true, data: {} }),
): CapturedRequest[] {
  const calls: CapturedRequest[] = []
  http.defaults.adapter = (async (config) => {
    calls.push({
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      data: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
      params: config.params,
      timeout: config.timeout,
      signal: config.signal,
      responseType: config.responseType,
    })
    return respond(config)
  }) satisfies AxiosAdapter
  return calls
}

/** Runs each API call in turn and checks the request it sends, written `METHOD /path`. */
export async function expectRequests(cases: [run: () => Promise<unknown>, request: string][]): Promise<void> {
  const calls = installAxiosCapture()
  for (const [run] of cases) await run()
  expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual(cases.map(([, request]) => request))
}
