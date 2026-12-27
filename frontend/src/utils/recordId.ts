/** JSON responses and browser storage carry numeric IDs, never rounded numbers or strings. */
export function isRecordId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/** A positive decimal record id from a route or query, representable exactly by the browser. */
export function parseRecordId(value: unknown): number | null {
  const id = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value
  return isRecordId(id) ? id : null
}

/** All record parameters in the route table are named classId, lessonId, quizId, etc. */
export function hasInvalidRecordId(params: Record<string, unknown>): boolean {
  return Object.entries(params).some(([name, value]) => name.endsWith('Id') && parseRecordId(value) === null)
}
