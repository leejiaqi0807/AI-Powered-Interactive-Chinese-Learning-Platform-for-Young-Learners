import { computed, shallowReactive, shallowRef } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { apiErrorStatus, isWriteOutcomeUnknown } from '@/utils/apiError'

/** Date.parse drops the sub-millisecond part of the server's version timestamps. */
export function isNewerVersion(candidate: string, loaded: string): boolean {
  const difference = Date.parse(candidate) - Date.parse(loaded)
  if (difference !== 0) return difference > 0
  const fraction = (time: string) => Number(time.match(/\.\d+/)?.[0] ?? 0)
  return fraction(candidate) > fraction(loaded)
}

/**
 * A lost response can hide a committed save. On conflict, retry once against the latest version only
 * when it matches an unconfirmed edit of this record in the same session.
 */
export function versionedSave<TRecord, TSent>(
  read: () => Promise<TRecord>,
  holds: (stored: TRecord, sent: TSent) => boolean,
) {
  const pending = shallowRef<{ session: number; edits: TSent[] }>()
  // Reverting a form to its last known value cannot settle an earlier write whose reply was lost.
  const unconfirmed = computed(() => Boolean(pending.value?.edits.length))

  function reset(): void {
    pending.value = undefined
  }

  /** `submit` uses the form's original version unless a readback confirms our own later save. */
  async function send(input: TSent, submit: (own: TRecord | null) => Promise<TRecord>): Promise<TRecord> {
    const session = getAuthSessionVersion()
    if (pending.value?.session !== session) pending.value = { session, edits: shallowReactive([]) }
    // A reset detaches this history, even if the user comes back to the same record before the reply.
    const history = pending.value
    const isCurrent = () => history === pending.value && session === getAuthSessionVersion()
    const sent = JSON.parse(JSON.stringify(input)) as TSent

    async function attempt(own: TRecord | null): Promise<TRecord> {
      try {
        const saved = await submit(own)
        if (isCurrent()) reset()
        return saved
      } catch (reason) {
        if (isCurrent() && isWriteOutcomeUnknown(reason)) history.edits.push(sent)
        throw reason
      }
    }

    try {
      return await attempt(null)
    } catch (reason) {
      if (apiErrorStatus(reason) !== 409 || !isCurrent() || !history.edits.length) throw reason
      const stored = await read().catch(() => null)
      if (stored === null || !isCurrent() || !history.edits.some((edit) => holds(stored, edit))) throw reason
      return attempt(stored)
    }
  }

  return { reset, send, unconfirmed }
}

/** Trim form fields at the edges. Interior spacing can distinguish two answers or two edits. */
function asStored(value: unknown): unknown {
  if (typeof value === 'string') return value.trim() || null
  if (Array.isArray(value)) return value.length ? value.map(asStored) : null
  if (value === null || typeof value !== 'object') return value ?? null
  return Object.entries(value)
    .map(([key, field]) => [key, asStored(field)] as const)
    .filter(([, field]) => field !== null)
    .sort(([one], [other]) => (one < other ? -1 : 1))
}

/** The stored record has every field that was sent. */
export function holdsFields(stored: object, sent: object): boolean {
  const record = stored as Record<string, unknown>
  return Object.entries(sent).every(
    ([key, value]) => JSON.stringify(asStored(record[key])) === JSON.stringify(asStored(value)),
  )
}
