import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { levelCheckApi } from '@/api/learn'
import { checkChoice, deferred } from '@/test/helpers'
import { checkDone, checkStep } from '@/test/planFixtures'
import type { LevelCheckStep } from '@/types/learn'

const api = vi.hoisted(() => ({ next: vi.fn<typeof levelCheckApi.next>() }))

vi.mock('@/api/learn', () => ({ levelCheckApi: { next: api.next } }))

import LevelCheckRunner from './LevelCheckRunner.vue'

type Skill = NonNullable<LevelCheckStep['next']>['skill']

/** The question `id` of the check, its right answer "Hello" among four. */
function question(
  id: number,
  answeredCount: number,
  feedback: LevelCheckStep['feedback'] = null,
  skill: Skill = 'VOCABULARY',
): LevelCheckStep {
  return checkStep({
    feedback,
    answeredCount,
    next: {
      id,
      prompt: 'What does this mean?',
      hanzi: '你好',
      pinyin: 'nǐ hǎo',
      audioText: null,
      skill,
      options: [
        { id: id * 10 + 1, text: 'Thank you' },
        { id: id * 10 + 2, text: 'Hello' },
        { id: id * 10 + 3, text: 'Goodbye' },
        { id: id * 10 + 4, text: 'Sorry' },
      ],
    },
  })
}

const WRONG = { correct: false, skipped: false, correctAnswer: 'Hello', explanation: null }
const SKIPPED = { ...WRONG, skipped: true, explanation: '你好 (nǐ hǎo) means “Hello”.' }

async function mountRunner(paused = false) {
  const wrapper = mount(LevelCheckRunner, {
    props: { startLevel: 'BEGINNER_1', paused },
    attachTo: document.body,
    global: { stubs: { IconGlyph: true } },
  })
  await flushPromises()
  return wrapper
}

function key(name: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: name }))
}

describe('LevelCheckRunner', () => {
  beforeEach(() => {
    api.next.mockReset()
  })

  it('retries an initial refusal without sending an answer', async () => {
    api.next.mockRejectedValueOnce({ response: { status: 400 } }).mockResolvedValueOnce(question(1, 0))
    const wrapper = await mountRunner()
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(api.next.mock.calls).toEqual([
      ['BEGINNER_1', []],
      ['BEGINNER_1', []],
    ])
    expect(wrapper.get('.page-eyebrow').text()).toContain('Question 1 of 8')
  })

  it('passes over a question it cannot play without counting it, unlike “I don’t know yet”', async () => {
    const step = question(4, 1, null, 'LISTENING')
    const heard = { ...step, next: { ...step.next!, hanzi: null, pinyin: null, audioText: '你好' } }
    api.next
      .mockResolvedValueOnce(heard)
      .mockResolvedValueOnce(question(5, 2, SKIPPED))
      .mockResolvedValueOnce(checkDone())
    const wrapper = await mountRunner()
    expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(true)
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    const unheard = { questionId: 4, optionId: null, audioFailed: true }
    expect(api.next.mock.lastCall?.[1]).toEqual([unheard])
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('The audio didn’t play, so it isn’t counted.')

    await wrapper.get('[data-testid="continue"]').trigger('click')
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(api.next.mock.lastCall?.[1]).toEqual([unheard, { questionId: 5, optionId: null }])
  })

  it.each([2, 3, 8])(
    'shows the answer with “No problem!” after “I don’t know yet” on question %i, then goes on',
    async (number) => {
      api.next
        .mockResolvedValueOnce(question(number, number - 1))
        .mockResolvedValueOnce(question(number + 1, number, SKIPPED))
      const wrapper = await mountRunner()

      expect(wrapper.get('.page-eyebrow').text()).toBe(`Question ${number} of 8 · Vocabulary · 词语`)
      await wrapper.get('[data-testid="skip"]').trigger('click')
      await flushPromises()

      // The server got "I don't know yet" for this question and answered with the feedback first.
      expect(api.next).toHaveBeenLastCalledWith('BEGINNER_1', [{ questionId: number, optionId: null }], 'signed-step')
      // The feedback stays on the same question.
      expect(wrapper.get('.page-eyebrow').text()).toBe(`Question ${number} of 8 · Vocabulary · 词语`)
      const bar = wrapper.get('[data-testid="check-bar"]')
      expect(bar.text()).toContain('No problem!')
      // Neutral: "I don't know yet" is not a mistake, so the band has no red and no cross.
      expect(bar.classes()).toContain('is-done')
      expect(bar.classes()).not.toContain('is-wrong')
      expect(bar.text()).toContain('你好 (nǐ hǎo) means “Hello”.')
      // The right option is marked in place; nothing was picked, so nothing is marked wrong.
      expect(wrapper.get('[data-testid="option-1"]').classes()).toContain('is-correct')
      expect(wrapper.findAll('.learn-option.is-wrong')).toHaveLength(0)

      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="continue"]').exists()).toBe(false)
      expect(wrapper.emitted('progress')?.at(-1)).toEqual([number, 8])
    },
  )

  it('marks a wrong pick with “Almost!” beside the right answer', async () => {
    api.next.mockResolvedValueOnce(question(1, 0)).mockResolvedValueOnce(question(2, 1, WRONG))
    const wrapper = await mountRunner()

    await checkChoice(wrapper, 2)

    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Almost!')
    expect(wrapper.get('[data-testid="check-bar"]').classes()).toContain('is-wrong')
    expect(wrapper.get('[data-testid="option-1"]').classes()).toContain('is-correct')
    expect(wrapper.get('[data-testid="option-2"]').classes()).toContain('is-wrong')
  })

  it.each([false, true])(
    'distinguishes options that differ only by punctuation, including a skip (%s)',
    async (skip) => {
      const first = question(1, 0)
      const options = [
        { id: 11, text: '你好？' },
        { id: 12, text: '你好。' },
      ]
      api.next
        .mockResolvedValueOnce({ ...first, next: { ...first.next!, options } })
        .mockResolvedValueOnce(
          question(2, 1, { correct: false, skipped: skip, correctAnswer: '你好。', explanation: null }),
        )
      const wrapper = await mountRunner()

      await wrapper.get('[data-testid="option-0"]').trigger('click')
      await wrapper.get(skip ? '[data-testid="skip"]' : '[data-testid="check"]').trigger('click')
      await flushPromises()

      expect(api.next).toHaveBeenLastCalledWith(
        'BEGINNER_1',
        [{ questionId: 1, optionId: skip ? null : 11 }],
        'signed-step',
      )
      expect(wrapper.get('[data-testid="option-1"]').classes()).toContain('is-correct')
      expect(wrapper.findAll('.learn-option.is-correct')).toHaveLength(1)
      expect(wrapper.get('[data-testid="option-0"]').classes().includes('is-wrong')).toBe(!skip)
    },
  )

  it('names the stretch question and calls a miss on it a tricky one', async () => {
    api.next
      .mockResolvedValueOnce(question(8, 7, null, 'IDIOMS'))
      .mockResolvedValueOnce(question(9, 8, WRONG, 'IDIOMS'))
    const wrapper = await mountRunner()

    expect(wrapper.get('.page-eyebrow').text()).toBe('Question 8 of 8 · Idioms · 成语 · Stretch question')
    await checkChoice(wrapper, 2)

    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Tricky one!')
  })

  it('shows the number of available shortcuts and checks and goes on with Enter', async () => {
    const right = { correct: true, skipped: false, correctAnswer: 'Hello', explanation: null }
    const first = question(1, 0)
    const next = first.next!
    api.next
      .mockResolvedValueOnce({
        ...first,
        next: { ...next, options: [...next.options, { id: 15, text: 'Good night' }] },
      })
      .mockResolvedValueOnce(question(2, 1, right))
    const wrapper = await mountRunner()

    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Press 1–5 to choose')
    key('5')
    await flushPromises()
    expect(wrapper.get('[data-testid="option-4"]').attributes('aria-pressed')).toBe('true')
    key('2')
    await flushPromises()
    expect(wrapper.get('[data-testid="option-1"]').attributes('aria-pressed')).toBe('true')
    key('Enter')
    await flushPromises()
    expect(api.next).toHaveBeenLastCalledWith('BEGINNER_1', [{ questionId: 1, optionId: 12 }], 'signed-step')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Nice!')

    // The answers count only once they are in: a key after the check picks nothing.
    key('3')
    await flushPromises()
    expect(wrapper.get('[data-testid="option-2"]').attributes('aria-pressed')).toBe('false')
    key('Enter')
    await flushPromises()
    expect(wrapper.find('[data-testid="continue"]').exists()).toBe(false)
    expect(wrapper.emitted('progress')?.at(-1)).toEqual([1, 8])
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Press 1–4 to choose')
  })

  it('leaves the keys to a dialog open over the check', async () => {
    api.next.mockResolvedValueOnce(question(1, 0))
    const wrapper = await mountRunner(true)

    key('2')
    await flushPromises()
    expect(wrapper.get('[data-testid="option-1"]').attributes('aria-pressed')).toBe('false')
  })

  it.each([
    ['feedback', checkDone({ feedback: null })],
    ['signature', checkDone({ runToken: ' ' })],
    ['next question', checkStep({ next: null, feedback: WRONG })],
  ] as const)('lets the same answer retry after a response missing its %s', async (_, incomplete) => {
    api.next
      .mockResolvedValueOnce(question(1, 0))
      .mockResolvedValueOnce(incomplete)
      .mockResolvedValueOnce(checkDone({ runToken: 'signed' }))
    const wrapper = await mountRunner()
    await checkChoice(wrapper, 1)
    expect(wrapper.find('.callout.is-danger').exists()).toBe(true)
    expect(wrapper.emitted('finished')).toBeUndefined()
    await wrapper.get('[data-testid="check"]').trigger('click')
    await flushPromises()
    expect(api.next.mock.calls[2]).toEqual(api.next.mock.calls[1])
    await wrapper.get('[data-testid="continue"]').trigger('click')
    expect(wrapper.emitted('finished')?.[0]?.[2]).toBe('signed')
  })

  it('hands the answers and the result to the page when the check is done', async () => {
    api.next.mockResolvedValueOnce(question(1, 0)).mockResolvedValueOnce(checkDone())
    const wrapper = await mountRunner()

    await checkChoice(wrapper, 1)
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('finished')).toEqual([
      [[{ questionId: 1, optionId: 12 }], expect.objectContaining({ level: 'BEGINNER_1' }), 'signed-result'],
    ])
  })

  it('forwards the server-signed runToken across steps and into finished', async () => {
    api.next
      .mockResolvedValueOnce({ ...question(1, 0), runToken: 'v1.step0.sig' })
      .mockResolvedValueOnce(checkDone({ runToken: 'v1.done.sig' }))
    const wrapper = await mountRunner()

    await checkChoice(wrapper, 1)
    expect(api.next).toHaveBeenLastCalledWith('BEGINNER_1', [{ questionId: 1, optionId: 12 }], 'v1.step0.sig')
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('finished')?.[0]?.[2]).toBe('v1.done.sig')
  })

  it('keeps the learner’s new focus when an expired check offers a restart', async () => {
    const response = deferred<LevelCheckStep>()
    api.next.mockResolvedValueOnce(question(1, 0)).mockReturnValueOnce(response.promise)
    const wrapper = await mountRunner()
    const leave = document.body.appendChild(document.createElement('button'))
    try {
      await checkChoice(wrapper, 1)
      leave.focus()
      response.reject({ isAxiosError: true, response: { status: 400, data: { message: 'Run expired.' } } })
      await flushPromises()
      expect(wrapper.find('.callout.is-danger button').exists()).toBe(true)
      expect(document.activeElement).toBe(leave)
    } finally {
      leave.remove()
    }
  })

  it('focuses the first question heading on mount and restores focus after a 400 restart', async () => {
    api.next
      .mockResolvedValueOnce(question(1, 0))
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { message: 'Run expired.' } } })
      .mockResolvedValueOnce(question(2, 0))
    const wrapper = await mountRunner()

    expect(document.activeElement).toBe(wrapper.get('h2.focus-title').element)

    await checkChoice(wrapper, 1)
    const retry = wrapper.get('.callout.is-danger button')
    expect(document.activeElement).toBe(retry.element)
    await retry.trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('h2.focus-title').element)
  })
})
