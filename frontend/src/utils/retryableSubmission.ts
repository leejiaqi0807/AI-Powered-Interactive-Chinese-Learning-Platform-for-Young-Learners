import { getAuthSessionVersion } from '@/api/http'

function operationId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // getRandomValues is also available when the local server is opened over HTTP on a LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/** Keep one operation ID for an unchanged, unacknowledged submission. A confirmed submission ends that intent. */
export function retryableSubmission(scope: 'session' | 'public' = 'session') {
  let pending: { signature: string; id: string } | null = null

  return {
    reset() {
      pending = null
    },
    async send<T>(input: unknown, submit: (operationId: string) => Promise<T>): Promise<T> {
      const signature = JSON.stringify([scope === 'session' ? getAuthSessionVersion() : null, input])
      if (pending?.signature !== signature) pending = { signature, id: operationId() }
      const attempt = pending
      const result = await submit(attempt.id)
      if (pending === attempt) pending = null
      return result
    },
  }
}
