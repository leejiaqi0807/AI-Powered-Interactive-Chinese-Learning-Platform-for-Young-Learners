/** A non-array object whose fields can be inspected. Each field still needs its own type check. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
