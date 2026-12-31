import { storageKeys } from './storage'

// Local, per-tab troubleshooting only. Never retain a request, response, URL, error, stack, component or user input.
const CAPACITY = 32
const LIFETIME_MS = 10 * 60_000
const SERVER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
type Fault = 'exception' | 'rejection' | 'navigation' | 'component' | 'video-unavailable' | 'video-disconnected'
type Outcome = 'ok' | 'http' | 'network' | 'timeout' | 'incomplete' | 'format'
type Diagnostic = {
  at: number
  source: 'api' | 'stream' | 'browser'
  result: Outcome | Fault
  elapsedMs?: number
  status?: number
  requestId?: string
}

const recent: Diagnostic[] = []
// A 2xx can subsequently fail envelope or blob validation. The response is only a weak key.
const accepted = new WeakMap<object, WeakRef<Diagnostic>>()
let generation = 0
let expiry: ReturnType<typeof setTimeout> | undefined

function expire(): void {
  const now = Date.now()
  while (recent.length && (recent[0]!.at > now || recent[0]!.at <= now - LIFETIME_MS)) recent.shift()
  if (expiry === undefined && recent.length) {
    expiry = setTimeout(
      () => {
        expiry = undefined
        expire()
      },
      recent[0]!.at + LIFETIME_MS - now,
    )
  }
}

function append(entry: Diagnostic): void {
  if (recent.length === CAPACITY) recent.shift()
  recent.push(entry)
  expire()
}

export function clearDiagnostics(): void {
  generation++
  recent.length = 0
  clearTimeout(expiry)
  expiry = undefined
}

export function recordFault(result: Fault): void {
  append({ at: Date.now(), source: 'browser', result })
}

/** One completion per physical attempt, including a retry. Late arrivals cannot repopulate a cleared session. */
export function beginRequest(source: 'api' | 'stream') {
  const owner = generation
  const start = Date.now()
  let finished = false
  return (result: Outcome, status?: number, requestId?: unknown, response?: object) => {
    const at = Date.now()
    if (finished || owner !== generation || at < start || at - start >= LIFETIME_MS) return
    finished = true
    const entry: Diagnostic = { at, source, result, elapsedMs: at - start }
    if (status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599) entry.status = status
    if (typeof requestId === 'string' && requestId.length === 36 && SERVER_UUID.test(requestId)) {
      entry.requestId = requestId
    }
    append(entry)
    if (response && result === 'ok') accepted.set(response, new WeakRef(entry))
  }
}

export function invalidEnvelope(response: object): void {
  const entry = accepted.get(response)?.deref()
  if (entry) entry.result = 'format'
}

function snapshot(): readonly Readonly<Diagnostic>[] {
  expire()
  return Object.freeze(recent.map((entry) => Object.freeze({ ...entry })))
}

declare global {
  interface Window {
    readonly mandarinSparkDiagnostics?: typeof snapshot
  }
}

/** No new network requests, storage writes, console output or changes to default error handling. */
export function installDiagnostics(target: Window = window): void {
  if ('mandarinSparkDiagnostics' in target) return
  Object.defineProperty(target, 'mandarinSparkDiagnostics', { value: snapshot, configurable: true })
  target.addEventListener('pagehide', clearDiagnostics)
  target.addEventListener('storage', ({ key }) => {
    if (key === null || key === storageKeys.sessionOwner || key === storageKeys.signInMarker) clearDiagnostics()
  })
  target.addEventListener('error', () => recordFault('exception'))
  target.addEventListener('unhandledrejection', () => recordFault('rejection'))
}
