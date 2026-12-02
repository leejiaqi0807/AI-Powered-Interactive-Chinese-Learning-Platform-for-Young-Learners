import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deferred } from '@/test/helpers'

const api = vi.hoisted(() => ({ quiz: vi.fn(), story: vi.fn(), report: vi.fn() }))

vi.mock('@/api/ai', () => ({ aiHelperApi: api }))
// Hints have their own tests (AiQuizHint.test.ts): here they are off.
vi.mock('@/composables/useHintSettings', async () => {
  const { ref } = await import('vue')
  return { useHintSettings: () => ({ settings: ref(null) }) }
})

import AiGeneratorTab from './AiGeneratorTab.vue'

const QUIZ = {
  title: 'Food words',
  status: 'SUCCESS',
  questions: [
    {
      questionText: 'What does 米饭 mean?',
      questionType: 'MULTIPLE_CHOICE',
      options: ['rice', 'noodles', 'tea'],
      correctAnswer: 'rice',
      explanation: '米饭 (mǐfàn) is cooked rice.',
    },
    {
      questionText: 'Which word means tea?',
      questionType: 'MULTIPLE_CHOICE',
      options: ['水', '茶', '汤'],
      correctAnswer: '茶',
      explanation: '茶 (chá) is tea.',
    },
  ],
}

const STORY = {
  title: '下雨天',
  titleTranslation: 'A rainy day',
  status: 'SUCCESS',
  lines: [{ chinese: '今天下雨。', pinyin: 'Jīntiān xià yǔ.', translation: 'It is raining today.' }],
  vocabularyList: [{ chineseWord: '下雨', pinyin: 'xià yǔ', englishMeaning: 'to rain', bahasaMelayuMeaning: 'hujan' }],
  comprehensionQuestions: [
    { question: 'What is the weather like?', options: ['Sunny', 'Rainy'], answer: 'Rainy' },
    { question: 'When is it?', options: ['Today', 'Tomorrow'], answer: 'Today' },
  ],
}

function mountGenerator(kind: 'quiz' | 'story', blocked: 'limit' | 'unavailable' | null = null) {
  return mount(AiGeneratorTab, {
    props: { kind, blocked, aiNotice: 'AI can make mistakes.' },
    global: { stubs: { IconGlyph: true, teleport: true } },
  })
}

async function submitTopic(wrapper: ReturnType<typeof mountGenerator>, topic: string) {
  await wrapper.get('.ai-maker-form input').setValue(topic)
  await wrapper.get('.ai-maker-form').trigger('submit')
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset())
})

describe('Quick quiz', () => {
  it('asks for the chosen number of questions and checks answers in the browser', async () => {
    api.quiz.mockResolvedValue(QUIZ)
    const wrapper = mountGenerator('quiz')

    await wrapper.get('.ai-maker-form input').setValue('Food')
    await wrapper.get('.ai-maker-form select').setValue('2')
    await wrapper.get('.ai-maker-form').trigger('submit')
    await flushPromises()

    expect(api.quiz).toHaveBeenCalledWith({ topic: 'Food', numberOfQuestions: 2, languagePreference: 'en' })
    const result = wrapper.get('[data-testid="ai-quiz-result"]')
    expect(result.find('[data-testid="ai-result-label"]').exists()).toBe(true)
    // The AI notice sits in the quiz's head, beside Report.
    expect(result.get('.ai-panel-head').text()).toContain('AI can make mistakes.')

    const radios = result.findAll('input[type="radio"]')
    await radios[0]!.setValue(true) // rice: correct
    await radios[3]!.setValue(true) // 水: wrong
    await result.get('.ai-result-foot button').trigger('click')

    expect(result.get('.ai-result-foot p').text()).toBe('1 of 2 correct')
    expect(result.text()).toContain('米饭 (mǐfàn) is cooked rice.')
    expect(result.text()).toContain('茶 (chá) is tea.')
    expect(wrapper.emitted('used')).toHaveLength(1)
  })

  it('shows the making state while the request runs', async () => {
    const made = deferred<typeof QUIZ>()
    api.quiz.mockReturnValue(made.promise)
    const wrapper = mountGenerator('quiz')
    await submitTopic(wrapper, 'Food')

    const button = wrapper.get<HTMLButtonElement>('.ai-maker-form button[type="submit"]')
    expect(button.text()).toBe('Making…')
    expect(button.element.disabled).toBe(true)
    expect(wrapper.get('.ai-panel').text()).toContain('SparkBot is writing 3 questions on “Food”…')
    expect(wrapper.get('.ai-panel').text()).toContain('AI can make mistakes.')

    made.resolve(QUIZ)
    await flushPromises()
    expect(wrapper.get('.ai-maker-form button[type="submit"]').text()).toBe('Make quiz')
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
    await wrapper
      .findAll('.filter-chip')
      .find((chip) => chip.text() === 'Food and drink')!
      .trigger('click')

    expect(wrapper.get<HTMLInputElement>('.ai-maker-form input').element.value).toBe('Food and drink')
  })

  it('reports the quiz with the topic and the questions as the student saw them', async () => {
    api.quiz.mockResolvedValue(QUIZ)
    api.report.mockResolvedValue({ id: 8, status: 'PENDING_REVIEW' })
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
    api.quiz.mockResolvedValueOnce(QUIZ).mockResolvedValueOnce({ title: '', status: 'FAILED', questions: [] })
    api.report.mockResolvedValue({ id: 9, status: 'PENDING_REVIEW' })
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
    api.quiz.mockResolvedValue({ title: '', status: 'UNAVAILABLE', questions: [] })
    const wrapper = mountGenerator('quiz')

    await submitTopic(wrapper, 'Food')
    await flushPromises()

    expect(wrapper.find('[data-testid="ai-quiz-result"]').exists()).toBe(false)
    expect(wrapper.find('.callout.is-danger').exists()).toBe(true)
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

  it('cannot make a quiz while AI requests are blocked and keeps the AI notice visible', () => {
    const wrapper = mountGenerator('quiz', 'unavailable')

    expect(wrapper.text()).toContain('AI can make mistakes.')
    expect(wrapper.get<HTMLInputElement>('.ai-maker-form input').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.ai-maker-form button[type="submit"]').element.disabled).toBe(true)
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
    const radios = check.findAll('input[type="radio"]')
    await radios[0]!.setValue(true) // Sunny: wrong
    await radios[2]!.setValue(true) // Today: right
    await check.get('.ai-result-foot button').trigger('click')

    expect(check.get('.ai-result-foot p').text()).toBe('1 of 2 correct')
  })

  it('keeps the learner’s Pinyin and Translation choice for the next story', async () => {
    api.story.mockResolvedValue(STORY)
    const wrapper = mountGenerator('story')
    const toggles = () => wrapper.findAll<HTMLInputElement>('.ai-story-show input[type="checkbox"]')
    const shownLines = () => wrapper.findAll('.ai-story-lines .ai-line-pinyin').map((line) => line.text())

    await submitTopic(wrapper, 'A rainy day')
    await flushPromises()
    expect(shownLines()).toEqual(['Jīntiān xià yǔ.'])
    await toggles()[0]!.setValue(false)
    await toggles()[1]!.setValue(true)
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

  it('reports a generated story through the report dialog and marks it reported', async () => {
    api.story.mockResolvedValue(STORY)
    api.report.mockResolvedValue({ id: 9 })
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
      }),
      expect.any(String),
    )
    expect(wrapper.emitted('reported')).toHaveLength(1)
    expect(wrapper.get('.ai-reported').text()).toContain('Reported')
  })
})
