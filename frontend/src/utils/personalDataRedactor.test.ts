import { describe, expect, it } from 'vitest'

import examples from '../../../backend/src/test/resources/personal-data-redaction.json'
import { redactPersonalData } from './personalDataRedactor'

/** Parity coverage with backend PersonalDataRedactorTests.java (NFRSEC06). */
describe('redactPersonalData', () => {
  it('drops isolated surrogates while keeping paired characters intact', () => {
    expect(redactPersonalData('')).toBe('')
    expect(redactPersonalData('𠀀\uD800🙂 mei\uDC00@example.org')).toBe('𠀀🙂 [EMAIL]')
  })

  it.each(examples)('redacts only direct identifiers in $input', ({ input, expected }) => {
    expect(redactPersonalData(input)).toBe(expected)
  })

  it('accepts mailbox punctuation', () => {
    for (const symbol of "!#$%&'*+/=?^_`{|}~-") {
      expect(redactPersonalData(`Write to mei${symbol}lin@school.example today.`)).toBe('Write to [EMAIL] today.')
    }
  })

  it('redacts identifiers pasted from formatted text and preserves readable line breaks', () => {
    expect(
      redactPersonalData("Mail o'neil@\u00ADschool.example.\nCall 012\u200B-345-6789.\tIC 990101\u00AD-14-5678."),
    ).toBe('Mail [EMAIL].\nCall [PHONE].\tIC [ID_NUMBER].')
  })

  it.each(['10 ', '2000 ', '1900\t', '2010  ', '1200 ', '900 9000 '])(
    'handles a long list of "%s" linearly',
    (number) => {
      for (const end of ['', '5', '4567', 'x']) {
        const started = performance.now()
        redactPersonalData(number.repeat(3_000) + end)
        expect(performance.now() - started).toBeLessThan(1_000)
      }
      expect(redactPersonalData(number.repeat(3_000) + 'x')).toBe(number.repeat(3_000) + 'x')
    },
  )

  it('handles long repeated dot-label chains linearly', () => {
    const pathological = `a@${'a.'.repeat(3_000)}!`
    const started = performance.now()
    expect(redactPersonalData(pathological)).toBe(pathological)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
