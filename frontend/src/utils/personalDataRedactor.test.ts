import { describe, expect, it } from 'vitest'

import { redactPersonalData } from './personalDataRedactor'

/** Parity coverage with backend PersonalDataRedactorTests.java (NFRSEC06). */
describe('redactPersonalData', () => {
  it('drops isolated surrogates while keeping paired characters intact', () => {
    expect(redactPersonalData('𠀀\uD800🙂 mei\uDC00@example.org')).toBe('𠀀🙂 [EMAIL]')
  })

  it('redacts email addresses including CJK-adjacent and digit-adjacent addresses', () => {
    expect(redactPersonalData('Email me at amy.tan+fyp@student.upm.edu.my please')).toBe('Email me at [EMAIL] please')
    expect(redactPersonalData('我的邮箱是abc_1@example.com。')).toBe('我的邮箱是[EMAIL]。')
    expect(redactPersonalData('alice@gmail.com0123456789')).toBe('[EMAIL][PHONE]')
    expect(redactPersonalData('alice@example.com_work')).toBe('[EMAIL]_work')
  })

  it('redacts international mailbox spellings before sharing learning text', () => {
    expect(redactPersonalData('我的邮箱是amélie@café.example。')).toBe('我的邮箱是[EMAIL]。')
    expect(redactPersonalData('Mail amélie@café.example now')).toBe('Mail [EMAIL] now')
    expect(redactPersonalData('Write to lin@学校.中国。')).toBe('Write to [EMAIL]。')
    expect(redactPersonalData('联系δοκιμή@σχολείο.example。')).toBe('联系[EMAIL]。')
    expect(redactPersonalData('电邮：小明@学校.中国。')).toBe('电邮：[EMAIL]。')
    expect(redactPersonalData('联系amélie@café.example即可')).toBe('联系[EMAIL]即可')
    expect(redactPersonalData('Use lin@xn--caf-dma.xn--fiqs8s.')).toBe('Use [EMAIL].')
    expect(redactPersonalData('联系ｍｅｉ．ｌｉ＋１＠ｓｃｈｏｏｌ．ｅｄｕ即可')).toBe('联系[EMAIL]即可')
    expect(redactPersonalData('写作＠，或联系mei@school．example。')).toBe('写作＠，或联系[EMAIL]。')
  })

  it('redacts quoted and single-label addresses without removing surrounding text', () => {
    expect(redactPersonalData('Mail mei@school. Then "mei..li@school"@localhost.')).toBe('Mail [EMAIL]. Then [EMAIL].')
    expect(redactPersonalData('联系mei@school即可')).toBe('联系[EMAIL]即可')
    expect(redactPersonalData('Ask "mei..li"@school.example about @history.')).toBe('Ask [EMAIL] about @history.')
  })

  it('redacts full mailbox local parts and address literals', () => {
    for (const symbol of "!#$%&'*+/=?^_`{|}~-") {
      expect(redactPersonalData(`Write to mei${symbol}lin@school.example today.`)).toBe('Write to [EMAIL] today.')
    }
    expect(redactPersonalData("To o'neil@[192.0.2.5] or lin@[IPv6:2001:db8::5].")).toBe('To [EMAIL] or [EMAIL].')
  })

  it('redacts identifiers pasted from formatted text and preserves readable line breaks', () => {
    expect(
      redactPersonalData("Mail o'neil@\u00ADschool.example.\nCall 012\u200B-345-6789.\tIC 990101\u00AD-14-5678."),
    ).toBe('Mail [EMAIL].\nCall [PHONE].\tIC [ID_NUMBER].')
  })

  it('redacts Malaysian NRIC-like numbers including full-width IME digits', () => {
    expect(redactPersonalData('My IC is 990101-14-5678.')).toBe('My IC is [ID_NUMBER].')
    expect(redactPersonalData('IC 990101145678')).toBe('IC [ID_NUMBER]')
    expect(redactPersonalData('证件号９９０１０１－１４－５６７８已登记')).toBe('证件号[ID_NUMBER]已登记')
    expect(redactPersonalData('My IC is 990101 14 5678.')).toBe('My IC is [ID_NUMBER].')
    expect(redactPersonalData('My IC is 990101\u201314\u20135678.')).toBe('My IC is [ID_NUMBER].')
  })

  it('redacts phone numbers in common Malaysian and full-width formats', () => {
    expect(redactPersonalData('Call 012-345 6789')).toBe('Call [PHONE]')
    expect(redactPersonalData('Call 0123456789')).toBe('Call [PHONE]')
    expect(redactPersonalData('WhatsApp +60 12-345 6789 now')).toBe('WhatsApp [PHONE] now')
    expect(redactPersonalData('Call +60 3-8946 6000')).toBe('Call [PHONE]')
    expect(redactPersonalData('Call +60 (3) 8946 6000')).toBe('Call [PHONE]')
    expect(redactPersonalData('Call +601112345678')).toBe('Call [PHONE]')
    expect(redactPersonalData('Call +65 9123 4567')).toBe('Call [PHONE]')
    expect(redactPersonalData('Office (03) 8946 6000')).toBe('Office [PHONE]')
    expect(redactPersonalData('Office 012\u00A0345\u20116789')).toBe('Office [PHONE]')
    expect(redactPersonalData('我的电话是0123456789')).toBe('我的电话是[PHONE]')
    expect(redactPersonalData('请拨＋６０　（０３）８９４６－６０００转接')).toBe('请拨[PHONE]转接')
  })

  it('redacts pasted number groups without joining lines', () => {
    expect(redactPersonalData('012  - 345\t6789, 990101 — 14  5678')).toBe('[PHONE], [ID_NUMBER]')
    expect(redactPersonalData('012\n345 6789')).toBe('012\n345 6789')
  })

  it('preserves ordinary learning numbers, dates, prices, and Chinese text', () => {
    const learningText =
      '我有3个苹果, it costs RM12.50, the class is at 10:30 on 2026-10-18, room 1203, count 1 2 3 4 5 6 7 8 9 10. 你好 (nǐ hǎo)! ２０２６年'
    expect(redactPersonalData(learningText)).toBe(learningText)
    expect(redactPersonalData('')).toBe('')
  })

  it('redacts several identifiers in one message', () => {
    expect(redactPersonalData('Name: Ali, email ali@example.com, phone 019-876 5432, IC 010203-10-1234')).toBe(
      'Name: Ali, email [EMAIL], phone [PHONE], IC [ID_NUMBER]',
    )
  })

  it('handles long repeated dot-label chains linearly and stops before a trailing sentence continuation', () => {
    const pathological = `a@${'a.'.repeat(3_000)}!`
    const started = performance.now()
    expect(redactPersonalData(pathological)).toBe(pathological)
    expect(performance.now() - started).toBeLessThan(1_000)
    expect(redactPersonalData('Reach me at a@b.com.I am here')).toBe('Reach me at [EMAIL].I am here')
  })
})
