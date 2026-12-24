import { apiErrorStatus, isWriteOutcomeUnknown } from '@/utils/apiError'

/**
 * Saves a record the server only takes for the version it was edited from. A save whose answer was lost may have been
 * stored all the same, and the next one is then refused (409) as if somebody else had changed the record. So what was
 * sent stays known until a save is confirmed: when the stored record `holds` just that, its version is this page's own,
 * and the save goes out once more for it. Any other refusal is somebody else's change.
 */
export function versionedSave<TRecord, TSent>(
  read: () => Promise<TRecord>,
  holds: (stored: TRecord, sent: TSent) => boolean,
) {
  let unconfirmed: TSent[] = []

  async function attempt(sent: TSent, submit: () => Promise<TRecord>): Promise<TRecord> {
    try {
      const saved = await submit()
      unconfirmed = []
      return saved
    } catch (reason) {
      if (isWriteOutcomeUnknown(reason)) unconfirmed.push(sent)
      throw reason
    }
  }

  return {
    /** Another record is open now. */
    reset() {
      unconfirmed = []
    },
    /** `submit` sends for the version the form was filled from, or for this page's `own` later one. */
    async send(input: TSent, submit: (own: TRecord | null) => Promise<TRecord>): Promise<TRecord> {
      // A copy: the form goes on changing.
      const sent = JSON.parse(JSON.stringify(input)) as TSent
      try {
        return await attempt(sent, () => submit(null))
      } catch (reason) {
        if (apiErrorStatus(reason) !== 409 || !unconfirmed.length) throw reason
        const stored = await read().catch(() => null)
        if (stored === null || !unconfirmed.some((earlier) => holds(stored, earlier))) throw reason
        return attempt(sent, () => submit(stored))
      }
    },
  }
}

/** A value as the server keeps it: text without outer or repeated spaces, and nothing for an empty text or list. */
function asStored(value: unknown): unknown {
  if (typeof value === 'string') return value.trim().replace(/\s+/g, ' ') || null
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
