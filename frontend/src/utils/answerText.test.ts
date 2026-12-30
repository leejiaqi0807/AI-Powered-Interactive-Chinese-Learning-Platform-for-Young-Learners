import { describe, expect, it } from 'vitest'

import { learnAnswerKey, normalizeAnswerText, optionLabelProblem, practiceTiles, quizAnswerText } from './answerText'
import { formText } from './formText'

describe('visible answer text', () => {
  it.each(['\uFE0F', '\u200B\u{E0100}', ' \u034F\u3164 '])('treats isolated format marks as blank (%j)', (value) => {
    expect(quizAnswerText(value)).toBe('')
    expect(normalizeAnswerText(value)).toBe('')
    expect(optionLabelProblem([{ text: value }])?.index).toBe(0)
    expect(formText(value)).toBe('')
  })

  it('preserves a variant with its character and tones with their vowels', () => {
    const variant = '葛\u{E0100}'
    expect(quizAnswerText(variant)).toBe(variant)
    expect(normalizeAnswerText(variant)).toBe(variant)
    expect(formText(variant)).toBe(variant)
    expect(optionLabelProblem([{ text: 'mǎ' }, { text: 'mā' }])).toBeNull()
  })

  it('keeps visible punctuation tiles while requiring content for a graded choice', () => {
    expect(practiceTiles('我 \u200B 喜欢 \u3164 茶\uFE00 ！')).toEqual(['我', '喜欢', '茶\uFE00', '！'])
    expect(learnAnswerKey('！\uFE0F')).toBe('')
  })
})
