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

/** Reuse the original request and its ID until acknowledged. List editors retry each record independently. */
export function retryableSubmission<Input = unknown>(
  scope: 'session' | 'public' = 'session',
  options: {
    /** The fields that identify the intent. Retries keep incidental details such as language or thread version. */
    keyOf?: (input: Input) => unknown
    resetOnError?: (reason: unknown) => boolean
  } = {},
) {
  const pending = new Map<number | undefined, { signature: string; id: string; input: Input }>()
  return {
    reset(recordId?: number) {
      pending.delete(recordId)
    },
    async send<T>(
      input: Input,
      submit: (operationId: string, original: Input) => Promise<T>,
      recordId?: number,
    ): Promise<T> {
      const key = options.keyOf ? options.keyOf(input) : input
      const signature = JSON.stringify([scope === 'session' ? getAuthSessionVersion() : null, key])
      let attempt = pending.get(recordId)
      if (attempt?.signature !== signature) {
        attempt = { signature, id: operationId(), input }
        pending.set(recordId, attempt)
      }
      try {
        const result = await submit(attempt.id, attempt.input)
        if (pending.get(recordId) === attempt) pending.delete(recordId)
        return result
      } catch (reason) {
        if (pending.get(recordId) === attempt && options.resetOnError?.(reason)) pending.delete(recordId)
        throw reason
      }
    },
  }
}
