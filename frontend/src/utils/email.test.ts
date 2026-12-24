import { describe, expect, it } from 'vitest'

import { isPlausibleAccountEmail, isValidEmail } from './email'

describe('isValidEmail', () => {
  it.each([
    'mei@example.com',
    'mei.ling+tag@mail.example.edu.my',
    'a@b.co',
    'mei-ling@my-school.edu.my',
    '-mei-@example.com',
    `${'m'.repeat(64)}@${'e'.repeat(63)}.com`,
  ])('accepts %s', (email) => {
    expect(isValidEmail(email)).toBe(true)
  })

  // New contact addresses use a dotted domain. Account lookup also accepts existing local domains.
  it('refuses an address whose domain has no dot', () => {
    expect(isValidEmail('mei@example')).toBe(false)
    expect(isPlausibleAccountEmail('mei@example')).toBe(true)
    expect(isPlausibleAccountEmail('"mei@work"@example')).toBe(true)
  })

  it.each([
    '',
    'mei',
    'mei@@example.com',
    'mei ling@example.com',
    'mei@example..com',
    'mei@.example.com',
    'mei@example.com.',
    'mei.@example.com',
    '.mei@example.com',
    'mei..ling@example.com',
    'mei@example.com,',
    'mei@example.com;',
    '<mei@example.com>',
    'mei,ling@example.com',
    'mei(work)@example.com',
    'mei@school-.com',
    'mei@-school.com',
    'mei😀@example.com',
    `${'m'.repeat(65)}@example.com`,
    `mei@${'e'.repeat(64)}.com`,
  ])('refuses %j, as the server would', (email) => {
    expect(isValidEmail(email)).toBe(false)
  })
})

describe('email constraints shared by contact and account forms', () => {
  it('accepts the full 150-character limit', () => {
    const address = 'a@' + 'b.'.repeat(73) + 'co'
    expect(isValidEmail(address)).toBe(true)
    expect(isPlausibleAccountEmail(address)).toBe(true)
  })

  it.each([
    'me\u200Bi@example.com',
    'mei@exam\u0000ple.com',
    'mei@exam\u00adple.com',
    'mei\ud800@example.com',
    'a@' + 'b.'.repeat(74) + 'c',
  ])('rejects hidden characters and addresses over 150 characters (%j)', (email) => {
    expect(isValidEmail(email)).toBe(false)
    expect(isPlausibleAccountEmail(email)).toBe(false)
  })
})
