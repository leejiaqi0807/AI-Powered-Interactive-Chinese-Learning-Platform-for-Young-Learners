export const EMAIL_MAX_LENGTH = 150

/** Validate and submit the same value. Unicode case conversion may change the address length. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

/** The longest name before the @, and the longest part of a domain. */
const MAX_LOCAL_LENGTH = 64
const MAX_DOMAIN_PART_LENGTH = 63

/** New contact addresses use a dotted domain, nonempty dot-separated parts, none of the marks a paste adds and no emoji. */
const EMAIL_PATTERN =
  /^[^@.,;:<>()[\]"\\\uD800-\uDFFF]+(?:\.[^@.,;:<>()[\]"\\\uD800-\uDFFF]+)*@[^@.,;:<>()[\]"\\\uD800-\uDFFF]+(?:\.[^@.,;:<>()[\]"\\\uD800-\uDFFF]+)+$/

/** New addresses. Stricter than the server, whose answer on public forms does not say that the address is the problem. */
export function isValidEmail(value: string): boolean {
  if (!isPlausibleAccountEmail(value) || !EMAIL_PATTERN.test(value)) return false
  const separator = value.indexOf('@')
  return (
    separator <= MAX_LOCAL_LENGTH &&
    value
      .slice(separator + 1)
      .split('.')
      .every((part) => part.length <= MAX_DOMAIN_PART_LENGTH && !part.startsWith('-') && !part.endsWith('-'))
  )
}

/** Existing accounts may have a quoted local part or a single-label domain. The API validates their full syntax. */
export function isPlausibleAccountEmail(value: string): boolean {
  if (value.length > EMAIL_MAX_LENGTH) return false
  const separator = value.lastIndexOf('@')
  return separator > 0 && separator < value.length - 1 && !/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value)
}
