export const EMAIL_MAX_LENGTH = 150

/** Validate and submit the same value. Unicode case conversion may change the address length. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

/** New contact addresses use a dotted domain, nonempty dot-separated parts and none of the marks a paste adds. */
const EMAIL_PATTERN = /^[^@.,;:<>()[\]"\\]+(?:\.[^@.,;:<>()[\]"\\]+)*@[^@.,;:<>()[\]"\\]+(?:\.[^@.,;:<>()[\]"\\]+)+$/

export function isValidEmail(value: string): boolean {
  return isPlausibleAccountEmail(value) && EMAIL_PATTERN.test(value)
}

/** Existing accounts may have a quoted local part or a single-label domain. The API validates their full syntax. */
export function isPlausibleAccountEmail(value: string): boolean {
  if (value.length > EMAIL_MAX_LENGTH) return false
  const separator = value.lastIndexOf('@')
  return separator > 0 && separator < value.length - 1 && !/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value)
}
