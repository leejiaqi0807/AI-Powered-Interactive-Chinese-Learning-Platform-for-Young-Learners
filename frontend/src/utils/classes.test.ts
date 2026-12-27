import { describe, expect, it } from 'vitest'

import { classesMessages } from '@/plugins/classesMessages'
import { QUIZ_QUESTION_TYPES } from '@/types/api'

import { classInitials, questionTypeKey } from './classes'

describe('question types', () => {
  it('names every type of the question builder in every language', () => {
    expect(QUIZ_QUESTION_TYPES).toHaveLength(10)
    for (const type of QUIZ_QUESTION_TYPES) {
      expect(questionTypeKey(type)).toBe(`classes.questionType.${type}`)
      for (const messages of Object.values(classesMessages)) {
        expect(messages.questionType[type], type).toEqual(expect.any(String))
      }
    }
  })
})

describe('class initials', () => {
  it('takes the first two words of the title, leaving out its lower-case small words', () => {
    expect(classInitials('Mandarin for Campus Life')).toBe('MC')
    expect(classInitials('Shopping and Prices')).toBe('SP')
    expect(classInitials('Chinese Through Film')).toBe('CT')
    expect(classInitials('Basic Work Mandarin')).toBe('BW')
    expect(classInitials('  Mandarin   Foundations ')).toBe('MF')
    expect(classInitials('Mandarin 𠀀')).toBe('M𠀀')
    // In lower case throughout, no word is small beside the others.
    expect(classInitials('everyday mandarin')).toBe('EM')
  })

  it('reads a title of one word, or none', () => {
    expect(classInitials('Pinyin')).toBe('P')
    expect(classInitials('汉字入门')).toBe('汉字')
    expect(classInitials('𠀀好')).toBe('𠀀好')
    expect(classInitials('')).toBe('')
  })
})
