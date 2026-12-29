const MIN_PASSWORD_LENGTH = 8
const BCRYPT_MAX_PASSWORD_BYTES = 72

const textEncoder = new TextEncoder()

/** Keep the stricter ASCII rule separate so it doesn't reject existing mixed passwords. */
export function isBlankPassword(password: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/^[\u0000-\u0020]*$/.test(password)) return true
  // Java @NotBlank accepts non-breaking spaces and most control characters.
  // eslint-disable-next-line no-control-regex
  return /^(?:[\t-\r\u001c-\u001f]|(?![\u00a0\u2007\u202f])\p{Z})*$/u.test(password)
}

type EncodingIssue = 'common.passwordInvalidCharacter' | 'common.passwordLong'

/** TextEncoder replaces lone surrogates. Reject them before counting bytes, as the server does. */
export function passwordEncodingIssue(password: string): EncodingIssue | undefined {
  if (password.length > BCRYPT_MAX_PASSWORD_BYTES) return 'common.passwordLong'
  if (/\p{Cs}/u.test(password)) return 'common.passwordInvalidCharacter'
  return textEncoder.encode(password).byteLength > BCRYPT_MAX_PASSWORD_BYTES ? 'common.passwordLong' : undefined
}

export function meetsPasswordMinimum(password: string): boolean {
  // Match the server's CodePointLength. A supplementary character occupies two UTF-16 units.
  return Array.from(password).length >= MIN_PASSWORD_LENGTH && !isBlankPassword(password)
}

export interface PasswordChangeForm {
  currentPassword: string
  newPassword: string
  confirmPassword: string
}

/** Account field errors from local validation or a refused current password (FRAUTH08). */
type PasswordChangeErrorKey =
  | 'account.currentPasswordWrong'
  | 'common.passwordShort'
  | EncodingIssue
  | 'common.passwordMismatch'
  | 'account.sameAsCurrent'

export type PasswordChangeErrors = Partial<Record<keyof PasswordChangeForm, PasswordChangeErrorKey>>

/**
 * A valid new password, a matching confirmation, and a new password unlike the current. The form is only sent with
 * all three fields filled (not blank), so blank fields are not checked here.
 */
export function validatePasswordChange(form: PasswordChangeForm): PasswordChangeErrors {
  const errors: PasswordChangeErrors = {}
  if (passwordEncodingIssue(form.currentPassword)) errors.currentPassword = 'account.currentPasswordWrong'
  const issue = passwordEncodingIssue(form.newPassword)
  if (issue) errors.newPassword = issue
  else if (!meetsPasswordMinimum(form.newPassword)) errors.newPassword = 'common.passwordShort'
  else if (form.newPassword === form.currentPassword) errors.newPassword = 'account.sameAsCurrent'
  if (form.confirmPassword !== form.newPassword) errors.confirmPassword = 'common.passwordMismatch'
  return errors
}
