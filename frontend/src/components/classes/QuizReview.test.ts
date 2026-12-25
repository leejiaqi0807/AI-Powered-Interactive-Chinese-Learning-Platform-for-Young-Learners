import { flushPromises, mount } from '@vue/test-utils'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { aiHelperApi as aiApi } from '@/api/ai'
import { receiveProgressChange } from '@/composables/useProgressRefresh'
import { i18n } from '@/plugins/i18n'
import { aiStatus, buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { testRouter } from '@/test/routes'
import type { QuizResult } from '@/types/classes'

const aiHelperApi = vi.hoisted(() => ({ status: vi.fn<typeof aiApi.status>() }))
vi.mock('@/api/ai', () => ({ aiHelperApi }))

import QuizReview from './QuizReview.vue'

let router: Awaited<ReturnType<typeof testRouter>>
beforeAll(async () => {
  router = await testRouter('/')
})

/** A five-question attempt with these question numbers right. */
function attempt(right: number[]): QuizResult {
  const questions = [1, 2, 3, 4, 5].map((number) => {
    const correct = right.includes(number)
    return {
      questionId: number,
      number,
      text: `Question text ${number}`,
      audioUrl: null,
      imageUrl: null,
      yourAnswer: 'Student',
      correctAnswer: correct ? 'Student' : 'Name',
      correct,
      explanation: correct ? null : '名字 (míngzi) means “name”.',
      // The admin wrote feedback for the wrong answer picked in question 4 only.
      optionFeedback: number === 4 && !correct ? '学生 (xuésheng) means “student”.' : null,
    }
  })
  return {
    attemptId: 40,
    quiz: { id: 21, classId: 7, classTitle: 'Class', lessonId: 11, lessonTitle: 'Lesson' },
    submittedAt: '2026-05-18T10:04:00',
    percent: right.length * 20,
    bestPercent: 80,
    bestCorrect: 4,
    bestTotal: 5,
    correctCount: right.length,
    wrongCount: 5 - right.length,
    questions,
    lessonStatus: 'IN_PROGRESS',
    activitiesLeft: 0,
    newBadges: [],
  }
}

function mountReview(right: number[], title: string) {
  return mount(QuizReview, { props: { result: attempt(right), title }, global: { plugins: [router] } })
}

function heading(right: number[]): string {
  return mountReview(right, 'Answers to review').get('h2').text().replace(/\s+/g, ' ')
}

/** Whether SparkBot answers questions, and how many of today's requests are left. */
function sparkBot(CHAT_TUTOR: boolean, left = 5) {
  return aiStatus({ features: { CHAT_TUTOR }, usedToday: 20 - left, dailyLimit: 20 })
}

describe('QuizReview', () => {
  beforeEach(() => {
    aiHelperApi.status.mockReset().mockResolvedValue(sparkBot(true))
  })

  it('names the right answers in the heading, numbers in a row as a range', () => {
    expect(heading([1, 2, 3])).toBe('Answers to review · Questions 1–3 were correct.')
    expect(heading([1, 3, 4])).toBe('Answers to review · Questions 1 and 3–4 were correct.')
    // British English lists: no comma before "and".
    expect(heading([1, 3, 5])).toBe('Answers to review · Questions 1, 3 and 5 were correct.')
    expect(heading([2])).toBe('Answers to review · Question 2 was correct.')
    expect(heading([])).toBe('Answers to review')
  })

  it('writes the list in the interface language, and again after a switch', async () => {
    const wrapper = mountReview([1, 3, 5], 'Answers to review')
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()

    expect(wrapper.get('h2').text()).toBe('Answers to review · 第 1、3和5 题答对了。')
  })

  it('shows every wrong answer with the right one, its explanation and a question for SparkBot, and no toggle', () => {
    const wrapper = mountReview([1, 2, 3], '2 answers to review')

    const items = wrapper.findAll('.quiz-review-item')
    expect(items).toHaveLength(2)
    const first = itemAt(items, 0)
    expect(first.text()).toContain('4. Question text 4')
    expect(first.text()).toContain('Incorrect')
    expect(first.text().replace(/\s+/g, ' ')).toContain('Your answer: Student · Correct answer: Name')
    expect(first.text()).toContain('名字 (míngzi) means “name”.')
    expect(first.get('a').attributes('href')).toContain('/student/ai/ask?q=')
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false)
  })

  it('lets the learner see the picture and hear the recording of a wrong answer again', async () => {
    const play = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    const pause = vi.fn()
    const played: string[] = []
    vi.stubGlobal(
      'Audio',
      class {
        play = play
        pause = pause
        constructor(url: string) {
          played.push(url)
        }
      },
    )
    const result = attempt([1, 2, 3])
    const media = [
      { imageUrl: 'https://example.com/right.png', audioUrl: 'https://example.com/right.mp3' },
      {},
      {},
      { imageUrl: 'https://example.com/moon.png' },
      { audioUrl: 'https://example.com/moon.mp3' },
    ]
    result.questions = result.questions.map((question, index) => ({ ...question, ...media[index] }))
    const wrapper = mount(QuizReview, { props: { result, title: 'Review' }, global: { plugins: [router] } })
    const items = wrapper.findAll('.quiz-review-item')
    const withPicture = itemAt(items, 0)
    const withRecording = itemAt(items, 1)

    // A right answer needs no second look.
    expect(wrapper.findAll('img')).toHaveLength(1)
    const picture = withPicture.get('img')
    expect(picture.attributes()).toMatchObject({
      src: 'https://example.com/moon.png',
      alt: 'Picture for this question',
    })
    await picture.trigger('error')
    expect(withPicture.find('img').exists()).toBe(false)
    expect(withPicture.text()).toContain('The question picture could not be loaded.')

    const button = buttonNamed(wrapper, 'Play audio')
    const question = wrapper.get(`[id="${button.attributes('aria-describedby')}"]`)
    expect(question.text()).toContain('5. Question text 5')
    await button.trigger('click')
    await flushPromises()
    expect(withRecording.get('[role="alert"]').text()).toBe('The audio could not be played.')
    await button.trigger('click')
    await flushPromises()
    expect(withRecording.find('[role="alert"]').exists()).toBe(false)
    expect(played).toEqual(['https://example.com/moon.mp3', 'https://example.com/moon.mp3'])

    pause.mockClear()
    wrapper.unmount()
    expect(pause).toHaveBeenCalledOnce()
  })

  it('offers SparkBot only while it can answer, and until that is known', async () => {
    const known = deferred<ReturnType<typeof sparkBot>>()
    aiHelperApi.status.mockReturnValueOnce(known.promise)
    const wrapper = mountReview([1, 2, 3], '2 answers to review')
    const links = () => wrapper.findAll('a').length
    expect(links()).toBe(2)
    known.resolve(sparkBot(false))
    await flushPromises()
    expect(links()).toBe(0)

    async function refresh() {
      receiveProgressChange('ai')
      await flushPromises()
      return links()
    }
    aiHelperApi.status.mockResolvedValueOnce(sparkBot(true))
    expect(await refresh()).toBe(2)
    aiHelperApi.status.mockResolvedValueOnce(sparkBot(true, 0))
    expect(await refresh()).toBe(0)
  })

  it('keeps the link when the status cannot be read, and does not ask for it without a wrong answer', async () => {
    aiHelperApi.status.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountReview([1, 2, 3, 4], '1 answer to review')
    await flushPromises()
    expect(wrapper.findAll('a')).toHaveLength(1)

    aiHelperApi.status.mockClear()
    mountReview([1, 2, 3, 4, 5], 'No answers to review')
    receiveProgressChange('ai')
    await flushPromises()
    // Only the review above, which is still open, follows the change.
    expect(aiHelperApi.status).toHaveBeenCalledOnce()
  })

  it('keeps the original answer in the review and masks identifiers before building the AI link', () => {
    const result = attempt([])
    const original = 'me@example.org 012-345-6789'
    result.questions = result.questions.map((question) => ({ ...question, yourAnswer: original }))
    const wrapper = mount(QuizReview, { props: { result, title: 'Review' }, global: { plugins: [router] } })
    expect(wrapper.get('.quiz-review-line').text()).toContain(original)
    const href = wrapper.get('a').attributes('href')
    if (!href) throw new Error('Expected a link to the AI Helper.')
    const prompt = router.resolve(href).query.q
    expect(prompt).toContain('[EMAIL] [PHONE]')
    expect(prompt).not.toContain('example.org')
    expect(prompt).not.toContain('012-345-6789')
  })

  it('says why a wrong pick was wrong when the admin wrote feedback for it, before the explanation', () => {
    const wrapper = mountReview([1, 2, 3], '2 answers to review')

    const items = wrapper.findAll('.quiz-review-item')
    const lines = itemAt(items, 0)
      .findAll('.quiz-review-line')
      .map((line) => line.text())
    expect(lines.slice(1)).toEqual(['学生 (xuésheng) means “student”.', '名字 (míngzi) means “name”.'])
    expect(itemAt(items, 1).find('[data-testid="quiz-review-feedback"]').exists()).toBe(false)
  })
})
