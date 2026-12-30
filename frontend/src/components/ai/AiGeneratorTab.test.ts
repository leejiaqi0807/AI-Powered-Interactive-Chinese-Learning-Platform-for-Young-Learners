import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { aiHelperApi } from '@/api/ai'
import { i18n } from '@/plugins/i18n'
import { acceptReport, deferred, pickAiQuizOption } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import type { AiStoryGeneratorResponse } from '@/types/ai'
import type { AiQuizGeneratorResponse } from '@/types/api'

const api = vi.hoisted(() => ({
  quiz: vi.fn<typeof aiHelperApi.quiz>(),
  story: vi.fn<typeof aiHelperApi.story>(),
  report: vi.fn<typeof aiHelperApi.report>(),
}))

vi.mock('@/api/ai', () => ({ aiHelperApi: api }))
// Hints have their own tests (AiQuizHint.test.ts): here they are off.
vi.mock('@/composables/useHintSettings', async () => {
  const { ref } = await import('vue')
  return { usePlayerHintSettings: () => ref(null) }
})

import AiGeneratorTab from './AiGeneratorTab.vue'

const QUIZ: AiQuizGeneratorResponse = {
  title: 'Food words',
  status: 'SUCCESS',
  message: null,
  questions: [
    {
      questionText: 'What does 米饭 mean?',
      questionType: 'MULTIPLE_CHOICE',
      options: ['rice', 'noodles', 'tea'],
      correctAnswer: 'rice',
      explanation: '米饭 (mǐfàn) is cooked rice.',
      pinyin: null,
      translation: null,
    },
    {
      questionText: 'Which word means tea?',
      questionType: 'MULTIPLE_CHOICE',
      options: ['水', '茶', '汤'],
      correctAnswer: '茶',
      explanation: '茶 (chá) is tea.',
      pinyin: null,
      translation: null,
    },
  ],
}

const noQuiz = (status: 'FAILED' | 'UNAVAILABLE'): AiQuizGeneratorResponse => ({
  title: null,
  status,
  message: null,
  questions: [],
})

const STORY: AiStoryGeneratorResponse = {
  title: '下雨天',
  titleTranslation: 'A rainy day',
  status: 'SUCCESS',
  message: null,
  lines: [{ chinese: '今天下雨。', pinyin: 'Jīntiān xià yǔ.', translation: 'It is raining today.' }],
  vocabularyList: [{ chineseWord: '下雨', pinyin: 'xià yǔ', englishMeaning: 'to rain', bahasaMelayuMeaning: 'hujan' }],
  comprehensionQuestions: [
    { question: 'What is the weather like?', options: ['Sunny', 'Rainy', 'Windy'], answer: 'Rainy' },
    { question: 'When is it?', options: ['Today', 'Tomorrow', 'Sunday'], answer: 'Today' },
  ],
}

function mountGenerator(kind: 'quiz' | 'story') {
  return mount(AiGeneratorTab, {
    attachTo: document.body,
    props: { kind, blocked: null, aiNotice: 'AI can make mistakes.' },
    global: { stubs: { IconGlyph: true, teleport: true } },
  })
}

async function submitTopic(wrapper: ReturnType<typeof mountGenerator>, topic: string) {
  await wrapper.get('.ai-maker-form input').setValue(topic)
  await wrapper.get('.ai-maker-form').trigger('submit')
}

describe('Quick quiz', () => {
  it('ignores pasted controls without sending an empty topic', async () => {
    const wrapper = mountGenerator('quiz')
    await submitTopic(wrapper, '\u200B \u2060')
    expect(api.quiz).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLButtonElement>('.ai-maker-form button').element.disabled).toBe(true)

    api.quiz.mockResolvedValue(QUIZ)
    await submitTopic(wrapper, ' Fo\u200bod ')
    await flushPromises()
    expect(api.quiz.mock.lastCall?.[0].topic).toBe('Food')
  })

  it('asks for the chosen number of questions and checks answers in the browser', async () => {
    api.quiz.mockResolvedValue(QUIZ)
    const wrapper = mountGenerator('quiz')

    await wrapper.get('.ai-maker-form select').setValue('2')
    await submitTopic(wrapper, 'Food')
    await flushPromises()

    expect(api.quiz).toHaveBeenCalledWith({ topic: 'Food', numberOfQuestions: 2, languagePreference: 'en' })
    const result = wrapper.get('[data-testid="ai-quiz-result"]')
    expect(result.find('[data-testid="ai-result-label"]').exists()).toBe(true)
    // The AI notice sits in the quiz's head, beside Report.
    expect(result.get('.ai-panel-head').text()).toContain('AI can make mistakes.')

    await pickAiQuizOption(wrapper, 0, 0) // rice
    await pickAiQuizOption(wrapper, 1, 0) // 水
    await result.get('.ai-result-foot button').trigger('click')

    expect(result.get('.ai-result-foot p').text()).toBe('1 of 2 correct')
    expect(result.text()).toContain('米饭 (mǐfàn) is cooked rice.')
    expect(result.text()).toContain('茶 (chá) is tea.')
    expect(wrapper.emitted('used')).toHaveLength(1)
  })

  it('takes the focus on to the quiz, and back to the topic when none came', async () => {
    const made = deferred<typeof QUIZ>()
    const failed = deferred<typeof QUIZ>()
    api.quiz.mockReturnValueOnce(made.promise).mockReturnValueOnce(failed.promise)
    const wrapper = mountGenerator('quiz')
    const topic = wrapper.get<HTMLInputElement>('.ai-maker-form input').element

    await submitTopic(wrapper, 'Food')
    // The disabled form has dropped the focus.
    topic.blur()
    made.resolve(QUIZ)
    await flushPromises()
    const quiz = wrapper.get<HTMLElement>('[data-testid="ai-quiz-result"]').element
    expect(document.activeElement).toBe(quiz)

    await submitTopic(wrapper, 'Tea')
    quiz.blur()
    failed.reject(new Error('503'))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).not.toBe('')
    expect(document.activeElement).toBe(topic)
  })

  it('shows the making state while the request runs', async () => {
    const made = deferred<typeof QUIZ>()
    api.quiz.mockReturnValue(made.promise)
    const wrapper = mountGenerator('quiz')
    await submitTopic(wrapper, 'Food')

    const button = wrapper.get<HTMLButtonElement>('.ai-maker-form button')
    expect(button.text()).toBe('Making…')
    expect(button.element.disabled).toBe(true)
    expect(wrapper.get('.ai-panel').text()).toContain('SparkBot is writing 3 questions on “Food”…')
    expect(wrapper.get('.ai-panel').text()).toContain('AI can make mistakes.')
    // One outline for each question that was asked for, for the eye only.
    expect(wrapper.findAll('.ai-panel-making .ai-question')).toHaveLength(3)
    expect(wrapper.get('.ai-panel-making').attributes('aria-hidden')).toBe('true')

    made.resolve(QUIZ)
    await flushPromises()
    expect(wrapper.get('.ai-maker-form button').text()).toBe('Make quiz')
    expect(wrapper.find('.ai-panel-making').exists()).toBe(false)
  })

  it('offers the ten topic ideas of the design, which fill the topic', async () => {
    const wrapper = mountGenerator('quiz')

    expect(wrapper.findAll('.filter-chip').map((chip) => chip.text())).toEqual([
      'Numbers',
      'Food and drink',
      'Directions',
      'Time',
      'Family',
      'Shopping',
      'Weather',
      'Hobbies',
      'Transport',
      'Campus life',
    ])
    await itemAt(wrapper.findAll('.filter-chip'), 1).trigger('click')

    expect(wrapper.get<HTMLInputElement>('.ai-maker-form input').element.value).toBe('Food and drink')
  })

  it('reports the quiz with the topic and the questions as the student saw them', async () => {
    api.quiz.mockResolvedValue(QUIZ)
    api.report.mockImplementation(acceptReport)
    const wrapper = mountGenerator('quiz')
    await submitTopic(wrapper, 'Food')
    await flushPromises()

    await wrapper.get('.ai-result-report').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenCalledWith(
      {
        featureKey: 'QUIZ_GENERATOR',
        promptSnapshot: 'Food',
        aiResponseSnapshot:
          'Food words\n1. What does 米饭 mean? [rice / noodles / tea] → rice (米饭 (mǐfàn) is cooked rice.)\n2. Which word means tea? [水 / 茶 / 汤] → 茶 (茶 (chá) is tea.)',
        reasonCategory: 'INCORRECT_CONTENT',
        description: undefined,
      },
      expect.any(String),
    )
    expect(wrapper.get('.ai-result-report').text()).toBe('Reported')
  })

  it('reports the quiz on screen under its own topic when a later one could not be made', async () => {
    api.quiz.mockResolvedValueOnce(QUIZ).mockResolvedValueOnce(noQuiz('FAILED'))
    api.report.mockImplementation(acceptReport)
    const wrapper = mountGenerator('quiz')
    await submitTopic(wrapper, 'Food')
    await flushPromises()
    await submitTopic(wrapper, 'Family')
    await flushPromises()

    await wrapper.get('.ai-result-report').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenLastCalledWith(expect.objectContaining({ promptSnapshot: 'Food' }), expect.any(String))
  })

  it('says SparkBot is unavailable instead of showing a made-up quiz', async () => {
    api.quiz.mockResolvedValue(noQuiz('UNAVAILABLE'))
    const wrapper = mountGenerator('quiz')

    await submitTopic(wrapper, 'Food')
    await flushPromises()

    expect(wrapper.find('[data-testid="ai-quiz-result"]').exists()).toBe(false)
    expect(wrapper.get('.callout.is-danger').text()).toBe('SparkBot isn’t available right now. Please try again later.')
  })

  it.each([true, false])('translates an existing error without regenerating (server reply=%s)', async (reply) => {
    if (reply) api.quiz.mockResolvedValue(noQuiz('UNAVAILABLE'))
    else api.quiz.mockRejectedValue(new Error('offline'))
    const wrapper = mountGenerator('quiz')
    await submitTopic(wrapper, 'Food')
    await flushPromises()

    i18n.global.locale.value = 'zh-CN'
    document.documentElement.lang = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(reply ? '暂时无法使用' : '无法生成这个测验')
    expect(api.quiz).toHaveBeenCalledOnce()
  })

  it('shows the server safety reason when the quiz request is blocked', async () => {
    const blockedMsg =
      'This request was not sent to the AI helper because it may contain unsafe content. Please keep AI requests to Mandarin learning.'
    api.quiz.mockResolvedValue({ title: null, status: 'FAILED', questions: [], message: blockedMsg })
    const wrapper = mountGenerator('quiz')

    await submitTopic(wrapper, 'Unsafe')
    await flushPromises()

    expect(wrapper.get('.callout.is-danger').text()).toBe(blockedMsg)
  })

  it('cannot make a quiz while AI requests are blocked and keeps the AI notice visible', async () => {
    const wrapper = mountGenerator('quiz')
    await wrapper.get('.ai-maker-form input').setValue('Food')
    await wrapper.setProps({ blocked: 'unavailable' })

    expect(wrapper.text()).toContain('AI can make mistakes.')
    expect(wrapper.get<HTMLInputElement>('.ai-maker-form input').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.ai-maker-form button').element.disabled).toBe(true)
  })
})

describe('Story generator', () => {
  it('shows the AI notice in the story’s head and checks comprehension answers', async () => {
    api.story.mockResolvedValue(STORY)
    const wrapper = mountGenerator('story')
    await submitTopic(wrapper, 'A rainy day')
    await flushPromises()

    expect(api.story).toHaveBeenCalledWith({ topic: 'A rainy day', languagePreference: 'en' })
    expect(wrapper.get('.ai-panel-head').text()).toContain('AI can make mistakes.')

    const check = wrapper.get('.ai-story-check')
    await pickAiQuizOption(wrapper, 0, 0) // Sunny
    await pickAiQuizOption(wrapper, 1, 0) // Today
    await check.get('.ai-result-foot button').trigger('click')

    expect(check.get('.ai-result-foot p').text()).toBe('1 of 2 correct')
  })

  it('keeps the learner’s Pinyin and Translation choice for the next story', async () => {
    api.story.mockResolvedValue(STORY)
    const wrapper = mountGenerator('story')
    const toggles = () => wrapper.findAll<HTMLInputElement>('.ai-story-show input[type="checkbox"]')
    const shownLines = () => wrapper.findAll('.ai-story-lines .type-caption').map((line) => line.text())

    await submitTopic(wrapper, 'A rainy day')
    await flushPromises()
    expect(shownLines()).toEqual(['Jīntiān xià yǔ.'])
    await itemAt(toggles(), 0).setValue(false)
    await itemAt(toggles(), 1).setValue(true)
    expect(shownLines()).toEqual(['It is raining today.'])

    await submitTopic(wrapper, 'A rainy day')
    await flushPromises()
    expect(api.story).toHaveBeenCalledTimes(2)
    expect(toggles().map((toggle) => toggle.element.checked)).toEqual([false, true])
    expect(shownLines()).toEqual(['It is raining today.'])
  })

  it('offers the ten story topics of the design', () => {
    const wrapper = mountGenerator('story')

    expect(wrapper.findAll('.filter-chip').map((chip) => chip.text())).toEqual([
      'Taking the LRT',
      'My family',
      'A rainy day',
      'At the pasar malam',
      'My weekend',
      'First day at work',
      'Lost my phone',
      'Birthday party',
      'At the clinic',
      'Hari Raya open house',
    ])
  })

  it('reports the story with its lines, words and questions, and marks it reported', async () => {
    api.story.mockResolvedValue(STORY)
    api.report.mockImplementation(acceptReport)
    const wrapper = mountGenerator('story')
    await submitTopic(wrapper, 'A rainy day')
    await flushPromises()

    await wrapper.get('.ai-result-report').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({
        featureKey: 'STORY_GENERATOR',
        promptSnapshot: 'A rainy day',
        aiResponseSnapshot: [
          '下雨天 · A rainy day',
          '今天下雨。 | Jīntiān xià yǔ. | It is raining today.',
          '下雨 — xià yǔ — to rain',
          '1. What is the weather like? [Sunny / Rainy / Windy] → Rainy',
          '2. When is it? [Today / Tomorrow / Sunday] → Today',
        ].join('\n'),
      }),
      expect.any(String),
    )
    expect(wrapper.emitted('reported')).toHaveLength(1)
    expect(wrapper.get('.ai-reported').text()).toContain('Reported')
  })
})

// These scenarios use an already authorised learner. privacy.test.ts exercises the actual choice gate.
vi.mock('@/api/privacy', async (load) => ({
  ...(await load<typeof import('@/api/privacy')>()),
  permit: vi.fn(async () => true),
}))
