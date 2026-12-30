import { describe, expect, it } from 'vitest'

import { isBlankPassword, meetsPasswordMinimum, passwordEncodingIssue, validatePasswordChange } from './password'

describe('password length and byte limits', () => {
  it('counts supplementary characters once without changing the text entered', () => {
    expect(meetsPasswordMinimum('😀💧🐏🍍')).toBe(false)
    expect(meetsPasswordMinimum('abc123𠮷')).toBe(false)
    expect(meetsPasswordMinimum('abcd123𠮷')).toBe(true)
    expect(meetsPasswordMinimum('😀'.repeat(8))).toBe(true)
  })

  it('accepts passwords within both the character and UTF-8 byte limits', () => {
    for (const password of ['secure123', 'a'.repeat(72), '  pass word  ']) {
      expect(meetsPasswordMinimum(password)).toBe(true)
      expect(passwordEncodingIssue(password)).toBeUndefined()
    }
  })

  it('rejects passwords outside the backend bcrypt limits', () => {
    expect(meetsPasswordMinimum('short7')).toBe(false)
    expect(passwordEncodingIssue('a'.repeat(73))).toBe('common.passwordLong')
    expect(passwordEncodingIssue('密'.repeat(25))).toBe('common.passwordLong')
    expect(passwordEncodingIssue('😀'.repeat(18))).toBeUndefined()
    expect(passwordEncodingIssue('😀'.repeat(18) + 'x')).toBe('common.passwordLong')
  })

  it('rejects incomplete characters without treating them as byte overflow', () => {
    expect(passwordEncodingIssue('Password1\ud800')).toBe('common.passwordInvalidCharacter')
    expect(passwordEncodingIssue('\udc00Password1')).toBe('common.passwordInvalidCharacter')
  })

  it('rejects a password the server counts as blank, however long', () => {
    expect(meetsPasswordMinimum(' '.repeat(8))).toBe(false)
    expect(meetsPasswordMinimum('\t\n'.repeat(5))).toBe(false)
  })
})

describe('isBlankPassword', () => {
  it('rejects Java whitespace and control-only input without trimming a password', () => {
    expect(isBlankPassword('')).toBe(true)
    expect(isBlankPassword(' \t\r\n\u0000')).toBe(true)
    expect(isBlankPassword(' \u1680\u2001\u2028\u2029\u205f\u3000')).toBe(true)
    expect(meetsPasswordMinimum('\u3000'.repeat(8))).toBe(false)
    expect(meetsPasswordMinimum('\u3000'.repeat(7) + 'A')).toBe(true)
    expect(meetsPasswordMinimum('\u3000'.repeat(7) + '\u0001')).toBe(true)
    expect(isBlankPassword(' a ')).toBe(false)
    // Java's String.isBlank() excludes non-breaking spaces.
    for (const space of ['\u00a0', '\u2007', '\u202f']) expect(isBlankPassword(space)).toBe(false)
  })
})

describe('validatePasswordChange (FRAUTH08)', () => {
  const valid = { currentPassword: 'OldPassword1', newPassword: 'NewPassword1', confirmPassword: 'NewPassword1' }

  it('accepts a complete, matching, different new password', () => {
    expect(validatePasswordChange(valid)).toEqual({})
  })

  it('enforces 8..72 characters and the 72-byte bcrypt limit', () => {
    expect(validatePasswordChange({ ...valid, newPassword: 'short', confirmPassword: 'short' }).newPassword).toBe(
      'common.passwordShort',
    )
    const long = 'a'.repeat(73)
    expect(validatePasswordChange({ ...valid, newPassword: long, confirmPassword: long }).newPassword).toBe(
      'common.passwordLong',
    )
    const multiByte = '密'.repeat(25)
    expect(validatePasswordChange({ ...valid, newPassword: multiByte, confirmPassword: multiByte }).newPassword).toBe(
      'common.passwordLong',
    )
    expect(validatePasswordChange({ ...valid, currentPassword: multiByte }).currentPassword).toBe(
      'account.currentPasswordWrong',
    )
  })

  it('rejects a mismatched confirmation and a new password equal to the current one', () => {
    expect(validatePasswordChange({ ...valid, confirmPassword: 'NewPassword2' }).confirmPassword).toBe(
      'common.passwordMismatch',
    )
    expect(
      validatePasswordChange({
        currentPassword: 'SamePassword1',
        newPassword: 'SamePassword1',
        confirmPassword: 'SamePassword1',
      }).newPassword,
    ).toBe('account.sameAsCurrent')
  })
})
