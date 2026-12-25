import { afterEach, describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'

import { reportAnswer, reportPrompt } from './reportSnapshot'

const score = {
  featureKey: 'PRACTICE_CHECK' as const,
  promptSnapshot: 'Recording · 谢谢你 · Greetings',
  aiResponseSnapshot: [
    '78 / 100 · Pronunciation check complete.',
    'Accuracy 85 · Fluency 80 · Completeness -',
    '谢 · Expected tone 4, detected tone 2',
    '你 · Possible omission',
  ].join('\n'),
}

describe('report snapshots', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('reads a pronunciation score in the interface language', () => {
    expect(reportAnswer(score)).toBe(
      [
        '78 / 100 · Pronunciation assessment',
        'Accuracy 85 · Fluency 80 · Completeness Not measured',
        '谢 · Target tone 4, detected tone 2',
        '你 · This part may have been missed. Read the whole target text again.',
      ].join('\n'),
    )
    i18n.global.locale.value = 'zh-CN'
    expect(reportPrompt(score)).toBe('录音 · 谢谢你 · Greetings')
    expect(reportAnswer(score)).not.toMatch(/[A-Za-z]/)
  })

  it('leaves what SparkBot or the learner wrote as it is', () => {
    i18n.global.locale.value = 'ms'
    const handwriting = {
      ...score,
      promptSnapshot: 'Handwriting · 好',
      aiResponseSnapshot: '88 / 100 · Check the proportions',
    }
    expect(reportPrompt(handwriting)).toBe('Tulisan tangan · 好')
    expect(reportAnswer(handwriting)).toBe('88 / 100 · Check the proportions')
    // A handwriting provider writes its own headline and feedback, even if they look like a recorded score.
    expect(reportAnswer({ ...score, promptSnapshot: handwriting.promptSnapshot })).toBe(score.aiResponseSnapshot)
    expect(reportPrompt({ ...score, featureKey: 'CHAT_TUTOR' })).toBe(score.promptSnapshot)
    expect(reportAnswer({ ...score, aiResponseSnapshot: null })).toBeNull()
  })
})
