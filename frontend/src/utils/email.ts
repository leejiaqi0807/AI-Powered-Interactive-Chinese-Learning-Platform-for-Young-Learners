/** New contact addresses use a dotted domain and nonempty dot-separated parts. */
const EMAIL_PATTERN = /^[^@.]+(?:\.[^@.]+)*@[^@.]+(?:\.[^@.]+)+$/

export function isValidEmail(value: string): boolean {
  return isPlausibleAccountEmail(value) && EMAIL_PATTERN.test(value)
}

/** Existing accounts may have a quoted local part or a single-label domain. The API validates their full syntax. */
export function isPlausibleAccountEmail(value: string): boolean {
  if (value.length > 150) return false
  const separator = value.lastIndexOf('@')
  return separator > 0 && separator < value.length - 1 && !/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value)
}
