import { AxiosError, CanceledError, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { apiChatStream } from './chatStream'
import { http, setAccessToken } from './http'
import { apiDownload, apiGet, apiPost } from './request'
import { axiosHttpError, axiosResponse, restoreAxiosAdapterAfterEach } from '@/test/axiosCapture'
import { deferred } from '@/test/helpers'
import { beginRequest, clearDiagnostics, installDiagnostics } from '@/utils/diagnostics'
import { storageKeys } from '@/utils/storage'

const HEADER = 'X-Request-Id'
const ID = '3576fb47-d354-4245-be5e-1d23fb117abc'
const RETRY_ID = '8238c5c7-acdb-4902-b9ea-ad53327634c7'
const payload = { message: 'private text' }
const wire = { sessionId: 1, chatMessageId: 5, aiResponse: 'private reply', status: 'SUCCESS' }
const complete = 'event:complete\ndata:' + JSON.stringify(wire) + '\n\n'
const snapshot = () => window.mandarinSparkDiagnostics!()

function withId(config: InternalAxiosRequestConfig, id = ID, data: unknown = { success: true, data: payload }) {
  return { ...axiosResponse(config, 200, data), headers: { 'x-request-id': id } }
}

restoreAxiosAdapterAfterEach()
beforeEach(() => {
  installDiagnostics()
  clearDiagnostics()
})
afterEach(() => setAccessToken(null))

describe('local request diagnostics', () => {
  it('keeps one receipt per physical REST attempt through a token refresh', async () => {
    setAccessToken('initial')
    const refreshId = '661879cc-19fc-43d9-a186-8ab393986420'
    http.defaults.adapter = async (config) => {
      expect(config.headers.has(HEADER)).toBe(false)
      if (config.url === '/auth/refresh')
        return withId(config, refreshId, { success: true, data: { token: 'renewed' } })
      if (config.headers.get('Authorization') === 'Bearer renewed') return withId(config, RETRY_ID)
      const unauthorized = axiosHttpError(config, 401, {})
      unauthorized.response!.headers[HEADER] = ID
      throw unauthorized
    }
    await expect(apiGet('/users/me')).resolves.toEqual(payload)
    expect(snapshot().map(({ status, requestId }) => [status, requestId])).toEqual([
      [401, ID],
      [200, refreshId],
      [200, RETRY_ID],
    ])
  })

  it('discards the caller header, preserves the business receipt and captures only the server UUID', async () => {
    vi.useFakeTimers()
    const at = Date.now()
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    const out = vi.spyOn(console, 'error')
    const warn = vi.spyOn(console, 'warn')
    setAccessToken('private bearer')
    http.defaults.adapter = async (config) => {
      expect(config.headers.has(HEADER)).toBe(false)
      expect(config.params).toEqual({ requestId: 'business receipt' })
      vi.advanceTimersByTime(75)
      return withId(config)
    }
    await expect(
      apiPost('/users/me?secret=unrelated', payload, {
        headers: { 'x-REQUEST-id': RETRY_ID },
        params: { requestId: 'business receipt' },
      }),
    ).resolves.toEqual(payload)
    expect(snapshot()).toEqual([
      { source: 'api', result: 'ok', status: 200, requestId: ID, at: at + 75, elapsedMs: 75 },
    ])
    expect(writes).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(out).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('keeps distinct IDs for simultaneous failures, including reverse completion order', async () => {
    const gate = deferred<void>()
    http.defaults.adapter = async (config) => {
      if (config.url === '/first') await gate.promise
      const err = axiosHttpError(config, 503, { requestId: 'not a header', message: 'private reply' })
      err.response!.headers[HEADER] = config.url === '/first' ? ID : RETRY_ID
      err.response!.headers['Set-Cookie'] = 'private cookie'
      throw err
    }
    const first = expect(apiGet('/first')).rejects.toMatchObject({ response: { status: 503 } })
    await expect(apiGet('/second')).rejects.toMatchObject({ response: { status: 503 } })
    gate.resolve()
    await first
    expect(snapshot().map(({ requestId, result }) => [requestId, result])).toEqual([
      [RETRY_ID, 'http'],
      [ID, 'http'],
    ])
    expect(JSON.stringify(snapshot())).not.toContain('private')
  })

  it.each(['private text', '3576fb47-d354-1245-be5e-1d23fb117abc', ID + '\nprivate', ID + ',' + ID])(
    'omits malformed, duplicated or unsupported response identifiers (%s)',
    async (id) => {
      http.defaults.adapter = async (config) => withId(config, id)
      await apiGet('/health')
      expect(snapshot()[0]).not.toHaveProperty('requestId')
    },
  )

  it('rejects trailing control characters before a transport has normalised the header', () => {
    // Axios trims outer whitespace when building its response headers. Test the exact boundary too.
    beginRequest('api')('http', 500, ID + '\n')
    expect(snapshot()[0]).not.toHaveProperty('requestId')
  })

  it('ignores external traffic and rejects identifiers from redirects outside the configured API', async () => {
    http.defaults.adapter = async (config) => ({
      ...withId(config),
      request: { responseURL: 'https://example.invalid/external' },
    })
    await apiGet('https://example.invalid/external')
    expect(snapshot()).toHaveLength(0)
    await apiGet('/public/classes')
    expect(snapshot()).toHaveLength(1)
    expect(snapshot()[0]).not.toHaveProperty('requestId')
  })

  it('corrects malformed REST and file responses without recording bodies, file names or duplicate successes', async () => {
    http.defaults.adapter = async (config) =>
      withId(
        config,
        ID,
        config.responseType === 'blob'
          ? new Blob(['private content'], { type: 'text/html' })
          : { success: false, message: 'private details' },
      )
    await expect(apiGet('/public')).rejects.toThrow()
    await expect(apiDownload('/private-file')).rejects.toThrow()
    expect(snapshot().map(({ result, requestId }) => [result, requestId])).toEqual([
      ['format', ID],
      ['format', ID],
    ])
    expect(JSON.stringify(snapshot())).not.toContain('private')
  })

  it('distinguishes cancelled requests, timeouts and lost connections without fabricating an ID', async () => {
    http.defaults.adapter = async (config) => {
      if (config.url === '/stop') throw new CanceledError('private', config)
      throw new AxiosError('private', config.url === '/slow' ? 'ETIMEDOUT' : 'ERR_NETWORK', config)
    }
    for (const url of ['/stop', '/slow', '/offline']) await expect(apiGet(url)).rejects.toThrow()
    expect(snapshot().map(({ result }) => result)).toEqual(['timeout', 'network'])
    expect(snapshot().every((entry) => !('requestId' in entry))).toBe(true)
  })

  it('returns immutable, bounded copies that expire even after a quiet period', async () => {
    vi.useFakeTimers()
    http.defaults.adapter = async (config) => withId(config)
    for (let i = 0; i < 40; i++) {
      await apiGet('/health')
      vi.advanceTimersByTime(1000)
    }
    const copy = snapshot()
    expect(copy).toHaveLength(32)
    expect(copy[0]?.at).toBe(Date.now() - 32_000)
    expect(Object.isFrozen(copy)).toBe(true)
    expect(Object.isFrozen(copy[0])).toBe(true)
    vi.advanceTimersByTime(570_000)
    expect(snapshot()).toHaveLength(29)
    vi.advanceTimersByTime(30_000)
    expect(snapshot()).toEqual([])
    expect(copy).toHaveLength(32)
  })

  it.each(['logout', 'switch', 'storage', 'pagehide'])(
    'clears history and ignores late public replies after %s',
    async (reason) => {
      const gate = deferred<void>()
      http.defaults.adapter = async (config) => {
        if (config.url === '/public/classes') await gate.promise
        return withId(config)
      }
      setAccessToken('first')
      await apiGet('/health')
      expect(snapshot()).toHaveLength(1)
      const delayed = apiGet('/public/classes')
      if (reason === 'storage')
        window.dispatchEvent(new StorageEvent('storage', { key: storageKeys.sessionOwner, newValue: 'private' }))
      else if (reason === 'pagehide') window.dispatchEvent(new Event('pagehide'))
      else setAccessToken(reason === 'logout' ? null : 'second')
      gate.resolve()
      await expect(delayed).resolves.toEqual(payload)
      expect(snapshot()).toEqual([])
    },
  )

  it('observes browser faults once without reading arguments, changing default behavior or making a report', () => {
    const isolated = new EventTarget() as Window
    installDiagnostics(isolated)
    installDiagnostics(isolated)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const problem = new ErrorEvent('error', { message: 'private error', filename: 'private address', cancelable: true })
    const rejection = new Event('unhandledrejection', { cancelable: true })
    Object.defineProperty(rejection, 'reason', {
      get() {
        throw new Error('Never inspect an exception')
      },
    })
    expect(isolated.dispatchEvent(problem)).toBe(true)
    expect(isolated.dispatchEvent(rejection)).toBe(true)
    expect(isolated.mandarinSparkDiagnostics?.()).toEqual([
      { source: 'browser', result: 'exception', at: expect.any(Number) },
      { source: 'browser', result: 'rejection', at: expect.any(Number) },
    ])
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('stream diagnostics', () => {
  it('tracks each physical request across a 401, REST refresh and completed SSE without retaining messages', async () => {
    setAccessToken('initial')
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 401, headers: { [HEADER]: ID } }))
      .mockResolvedValueOnce(new Response(complete, { headers: { [HEADER]: RETRY_ID } }))
    vi.stubGlobal('fetch', send)
    http.defaults.adapter = async (config) => withId(config, ID, { success: true, data: { token: 'private refresh' } })
    await expect(apiChatStream(payload)).resolves.toEqual(wire)
    for (const [, init] of send.mock.calls) expect(new Headers(init?.headers).has(HEADER)).toBe(false)
    expect(snapshot().map(({ source, status, result, requestId }) => [source, status, result, requestId])).toEqual([
      ['stream', 401, 'http', ID],
      ['api', 200, 'ok', ID],
      ['stream', 200, 'ok', RETRY_ID],
    ])
    expect(JSON.stringify(snapshot())).not.toContain('private')
  })

  it('distinguishes interrupted SSE, HTTP failure and offline fetch without retaining error text', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('event:delta\ndata:private\n\n', { headers: { [HEADER]: ID } }))
      .mockResolvedValueOnce(new Response('private', { status: 502, headers: { [HEADER]: RETRY_ID } }))
      .mockRejectedValueOnce(new TypeError('private'))
    vi.stubGlobal('fetch', send)
    for (let i = 0; i < 3; i++) await expect(apiChatStream(payload)).rejects.toThrow()
    expect(snapshot().map(({ result, requestId }) => [result, requestId])).toEqual([
      ['incomplete', ID],
      ['http', RETRY_ID],
      ['network', undefined],
    ])
    expect(JSON.stringify(snapshot())).not.toContain('private')
  })

  it('keeps the server ID when an ongoing stream exceeds its deadline, and ignores deliberate aborts', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(new ReadableStream(), { headers: { [HEADER]: ID } }))),
    )
    const interrupted = expect(apiChatStream(payload)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(50_000)
    await interrupted
    const stop = new AbortController()
    const cancelled = expect(apiChatStream(payload, { signal: stop.signal })).rejects.toThrow()
    stop.abort()
    await cancelled
    expect(snapshot()).toEqual([
      { source: 'stream', result: 'timeout', status: 200, requestId: ID, elapsedMs: 50_000, at: expect.any(Number) },
    ])
  })
})
