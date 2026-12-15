import { getAuthSessionVersion } from '@/api/http'

export function operationId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // getRandomValues is also available when the local server is opened over HTTP on a LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/** Keep the operation ID until acknowledgement. List editors can retry each record independently. */
export function retryableSubmission(scope: 'session' | 'public' = 'session') {
  const pending = new Map<number | undefined, { signature: string; id: string }>()

  return {
    reset(recordId?: number) {
      pending.delete(recordId)
    },
    async send<T>(input: unknown, submit: (operationId: string) => Promise<T>, recordId?: number): Promise<T> {
      const signature = JSON.stringify([scope === 'session' ? getAuthSessionVersion() : null, input])
      let attempt = pending.get(recordId)
      if (attempt?.signature !== signature) {
        attempt = { signature, id: operationId() }
        pending.set(recordId, attempt)
      }
      const result = await submit(attempt.id)
      if (pending.get(recordId) === attempt) pending.delete(recordId)
      return result
    },
  }
}
