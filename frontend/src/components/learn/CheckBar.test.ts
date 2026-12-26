import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { buttonElsewhere } from '@/test/helpers'
import { answerCheck } from '@/test/learnFixtures'
import type { AnswerCheck } from '@/types/learn'

import CheckBar from './CheckBar.vue'

/** The bar after a wrong answer, with the right one written on it, as for a sentence built from tiles. */
function mountWrongAnswer(check: Partial<AnswerCheck>) {
  return mount(CheckBar, {
    props: { check: answerCheck({ correct: false, ...check }), canCheck: false, checking: false, answerLine: true },
  })
}

describe('CheckBar', () => {
  // A pronunciation lesson builds its answer from pinyin syllables; only Chinese is read as Chinese.
  it.each([
    ['我叫 Amira', 'zh-CN'],
    ['mā pà dú hē', undefined],
  ])('writes the right answer “%s” of a built sentence in its own language', (correctAnswer, lang) => {
    const wrapper = mountWrongAnswer({ correctAnswer, pinyin: null, meaning: null })

    const answer = wrapper.get('.learn-checkbar-answer span')
    expect(answer.text()).toBe(correctAnswer)
    expect(answer.attributes('lang')).toBe(lang)
  })

  it('keeps the user’s new focus when grading answers after they have moved away', async () => {
    const wrapper = mount(CheckBar, {
      props: { check: null, canCheck: true, checking: false },
      attachTo: document.body,
    })
    const exit = buttonElsewhere()
    wrapper.get<HTMLButtonElement>('[data-testid="check"]').element.focus()
    await wrapper.setProps({ checking: true })
    exit.focus()
    await wrapper.setProps({ checking: false, check: answerCheck() })
    await flushPromises()
    expect(wrapper.find('[data-testid="continue"]').exists()).toBe(true)
    expect(document.activeElement).toBe(exit)
  })

  it('describes the Continue button by the feedback', () => {
    const wrapper = mountWrongAnswer({ correctAnswer: '你好' })
    const feedbackId = wrapper.get('.learn-checkbar-feedback').attributes('id')
    expect(feedbackId).toBeTruthy()
    expect(wrapper.get('[data-testid="continue"]').attributes('aria-describedby')).toBe(feedbackId)
  })

  it('marks the pinyin of the answer and the Chinese words of a mixed explanation in their own language', () => {
    const wrapper = mountWrongAnswer({
      correctAnswer: '你好',
      pinyin: 'nǐ hǎo',
      explanation: 'Use 你好 for a polite greeting.',
    })
    expect(wrapper.get('.learn-checkbar-answer span[lang="zh-Latn"]').text()).toContain('nǐ hǎo')
    expect(wrapper.get('.learn-checkbar-explanation span[lang="zh-CN"]').text()).toBe('你好')
  })
})
