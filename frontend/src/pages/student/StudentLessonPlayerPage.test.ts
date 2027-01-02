import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi, learnApi, xpApi } from '@/api/learn'
import { onDataChange } from '@/composables/dataChanges'
import { mountAtRoute } from '@/test/routes'
import { apiStatusError, buttonNamed, canUnload, checkChoice, deferred, withSetup } from '@/test/helpers'
import { answerCheck, hintSettings, hintStep, lessonPlay, lessonResult, today, xpResult } from '@/test/learnFixtures'
import type { AnswerCheck, TodaySummary } from '@/types/learn'
import { storageKeys } from '@/utils/storage'

const api = vi.hoisted(() => ({
  lesson: vi.fn<typeof learnApi.lesson>(),
  checkLesson: vi.fn<typeof learnApi.checkLesson>(),
  completeLesson: vi.fn<typeof learnApi.completeLesson>(),
  hint: vi.fn<typeof learnApi.hint>(),
  today: vi.fn<typeof xpApi.today>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))

vi.mock('@/api/learn', () => ({
  learnApi: { lesson: api.lesson, checkLesson: api.checkLesson, completeLesson: api.completeLesson, hint: api.hint },
  hintApi,
  xpApi: { today: api.today },
}))

import QuestionStage from '@/components/learn/QuestionStage.vue'
import StudentLessonPlayerPage from './StudentLessonPlayerPage.vue'

async function mountPage() {
  const { wrapper, router } = await mountAtRoute(StudentLessonPlayerPage, '/student/learn/lessons/13', {
    attachTo: document.body,
  })
  return { wrapper, router, push: vi.spyOn(router, 'push') }
}

function pressKey(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key }))
}

async function skipToResult(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="skip"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-testid="continue"]').trigger('click')
  await flushPromises()
}

function singleQuestionCheckpoint() {
  const lesson = lessonPlay({ kind: 'CHECKPOINT', passPercent: 70 })
  return { ...lesson, questions: lesson.questions.slice(0, 1) }
}

// Nothing Chinese comes up in this question, so there is no phrase to say.
async function finishOneQuestionLesson(result = lessonResult()) {
  const lesson = lessonPlay()
  api.lesson.mockResolvedValue({ ...lesson, questions: lesson.questions.slice(1, 2) })
  api.checkLesson.mockResolvedValue(answerCheck({ correctAnswer: 'Amira', pinyin: null, meaning: null }))
  api.completeLesson.mockResolvedValue(result)
  const page = await mountPage()
  await skipToResult(page.wrapper)
  return page
}

describe('StudentLessonPlayerPage (focus mode lesson)', () => {
  beforeEach(() => {
    api.lesson.mockResolvedValue(lessonPlay())
    api.today.mockResolvedValue(today())
    // A new sign-in, so the shared hint settings are read again: hints are off unless a test turns them on.
    setAccessToken(null)
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
  })

  it('asks for a hint with its run, and says why the server refused one and offers none more, as Practice does', async () => {
    const lesson = lessonPlay()
    api.lesson.mockResolvedValue(lesson)
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 2 }))
    api.hint.mockRejectedValueOnce(apiStatusError(400, 'There are no hints left in this set.'))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()

    // The run is the copy of the lesson read: the server counts its hints against the level's limit.
    expect(api.hint).toHaveBeenCalledWith(
      13,
      101,
      expect.objectContaining({ runStartedAt: lesson.runStartedAt, runSignature: lesson.runSignature }),
    )
    expect(wrapper.get('[data-testid="hint-failed"]').text()).toBe('There are no hints left in this set.')
    expect(wrapper.find('[data-testid="hint-offer"]').exists()).toBe(false)
    expect(api.hint).toHaveBeenCalledTimes(1)
    // The question is still answered and checked as usual.
    api.checkLesson.mockResolvedValue(answerCheck())
    await checkChoice(wrapper, 0)
    expect(api.checkLesson).toHaveBeenLastCalledWith(13, { questionId: 101, answer: 'name' }, expect.any(String))
  })

  it('does not count a listening question that this browser cannot play', async () => {
    const lesson = lessonPlay()
    const [first] = lesson.questions
    const spoken = {
      ...first!,
      type: 'LISTEN_CHOOSE' as const,
      hanzi: null,
      pinyin: null,
      meaning: null,
      audioText: '妈',
    }
    api.lesson.mockResolvedValue({ ...lesson, questions: [spoken, first!] })
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    const { wrapper } = await mountPage()
    expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(true)

    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(api.checkLesson.mock.lastCall?.[1]).toEqual({ questionId: spoken.id, answer: null, audioFailed: true })
    expect(wrapper.get('[data-testid="answer-note"]').text()).toBe('The audio didn’t play, so it isn’t counted.')
    // What was sent decides, not what the speaker button does afterwards.
    wrapper.getComponent(QuestionStage).vm.$emit('update:audioFailed', false)
    await flushPromises()
    expect(wrapper.find('[data-testid="answer-note"]').exists()).toBe(true)

    // The next question can be read: skipping it counts as before.
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(api.checkLesson.mock.lastCall?.[1]).toEqual({ questionId: first!.id, answer: null })
    wrapper.getComponent(QuestionStage).vm.$emit('update:audioFailed', true)
    await flushPromises()
    expect(wrapper.find('[data-testid="answer-note"]').exists()).toBe(false)
  })

  it('takes back an answer a hint rules out, and its number key no longer picks it', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.hint.mockResolvedValue(hintStep({ words: ['teacher'], ruledOut: ['teacher'] }))
    const { wrapper } = await mountPage()
    const pressed = (index: number) => wrapper.get(`[data-testid="option-${index}"]`).attributes('aria-pressed')

    pressKey('2')
    await flushPromises()
    expect(pressed(1)).toBe('true')

    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    expect(pressed(1)).toBe('false')
    expect(wrapper.get('[data-testid="check"]').attributes('disabled')).toBeDefined()

    pressKey('2')
    await flushPromises()
    expect(pressed(1)).toBe('false')
    pressKey('1')
    await flushPromises()
    expect(pressed(0)).toBe('true')
  })

  it('does not grade a previous learner’s selection after a new sign-in', async () => {
    api.checkLesson.mockResolvedValue(answerCheck())
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    setAccessToken('next-learner')
    await wrapper.get('[data-testid="check"]').trigger('click')
    expect(api.checkLesson).not.toHaveBeenCalled()
  })

  it('does not award a previous learner’s completion to the next sign-in', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockResolvedValue(answerCheck())
    api.completeLesson.mockResolvedValue(lessonResult())
    const { wrapper } = await mountPage()
    await checkChoice(wrapper, 0)
    setAccessToken('next-learner')
    await wrapper.get('[data-testid="continue"]').trigger('click')
    expect(api.completeLesson).not.toHaveBeenCalled()
  })

  it.each(['mouse', 'keyboard'])('keeps the submitted choice while checking despite %s input', async (input) => {
    const checked = deferred<AnswerCheck>()
    api.checkLesson.mockReturnValue(checked.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="check"]').trigger('click')
    if (input === 'mouse') await wrapper.get('[data-testid="option-1"]').trigger('click')
    else pressKey('2')
    await flushPromises()
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
    expect(api.checkLesson).toHaveBeenCalledOnce()
    checked.resolve(answerCheck())
    await flushPromises()
    expect(wrapper.get('[data-testid="check-bar"]').classes()).toContain('is-correct')
  })

  it('checks each answer on the server, shows the verdict, says a phrase and finishes with the result screen', async () => {
    api.checkLesson.mockResolvedValueOnce(answerCheck()).mockResolvedValueOnce(
      answerCheck({
        correct: false,
        correctAnswer: '我叫Amira',
        pinyin: 'Wǒ jiào Amira',
        meaning: 'My name is Amira.',
      }),
    )
    api.completeLesson.mockResolvedValue(lessonResult())
    const { wrapper, router } = await mountPage()

    expect(api.lesson).toHaveBeenCalledWith(13)
    const bar = () => wrapper.get('[data-testid="check-bar"]')
    expect(bar().element.tagName).toBe('FOOTER')
    expect(bar().classes()).toContain('focus-footer')
    expect(wrapper.get('[data-testid="check"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="check"]').classes()).toEqual(expect.arrayContaining(['btn-primary', 'btn-lg']))
    expect(wrapper.get('[data-testid="skip"]').classes()).toEqual(expect.arrayContaining(['btn-secondary', 'btn-lg']))
    // The word is set in the hanzi serif with its pinyin, not on a tile; the answers are option rows with keycaps.
    const stage = wrapper.get('[data-testid="question-stage"]')
    expect(stage.find('.hanzi-tile').exists()).toBe(false)
    expect(stage.get('.learn-question-hanzi').text()).toBe('名字')
    expect(stage.get('.learn-question-pinyin').text()).toBe('míngzi')
    expect(wrapper.get('[data-testid="option-0"]').classes()).toContain('option-row')
    expect(wrapper.get('[data-testid="option-0"] .option-keycap').text()).toBe('1')
    // Until the learner is stuck, the footer's middle names the keys.
    expect(wrapper.get('.focus-footer-middle').text()).toBe('Press 1–2 to choose · Enter to check')

    await wrapper.get('[data-testid="option-0"]').trigger('click')
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-testid="check"]').trigger('click')
    await flushPromises()
    expect(api.checkLesson).toHaveBeenLastCalledWith(13, { questionId: 101, answer: 'name' }, expect.any(String))
    expect(bar().classes()).toContain('is-correct')
    expect(bar().text()).toContain('Nice!')
    expect(wrapper.get('[data-testid="option-0"]').classes()).toContain('is-correct')

    await wrapper.get('[data-testid="continue"]').trigger('click')
    // Second question: build "我叫Amira" from tiles, but only place two of them.
    await wrapper.get('[data-testid="tile-1"]').trigger('click')
    await wrapper.get('[data-testid="tile-0"]').trigger('click')
    expect(wrapper.get('[data-testid="build-answer"]').text()).toContain('我')
    expect(wrapper.get('[data-testid="tile-1"]').classes()).toContain('is-used')
    await wrapper.get('[data-testid="check"]').trigger('click')
    await flushPromises()
    expect(api.checkLesson).toHaveBeenLastCalledWith(13, { questionId: 102, answer: '我 叫' }, expect.any(String))
    expect(bar().classes()).toContain('is-wrong')
    expect(bar().text()).toContain('Correct answer:')
    expect(bar().text()).toContain('Wǒ jiào Amira')
    expect(wrapper.get('[data-testid="continue"]').text()).toBe('Continue')

    // Not graded and not sent: a phrase from the lesson to say aloud. Continue is the only way on.
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
    const say = wrapper.get('[data-testid="say-step"]')
    expect(say.text()).toContain('Listen, then say it')
    expect(say.text()).toContain('我叫Amira')
    expect(say.text()).toContain('Wǒ jiào Amira · My name is Amira.')
    expect(wrapper.findAll('.focus-footer button').map((button) => button.text())).toEqual(['Continue'])
    expect(api.completeLesson).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="say-done"]').trigger('click')
    await flushPromises()
    expect(api.completeLesson).toHaveBeenCalledWith(
      13,
      [
        { questionId: 101, answer: 'name' },
        { questionId: 102, answer: '我 叫' },
      ],
      expect.any(String),
    )
    const done = wrapper.get('[data-testid="lesson-complete"]')
    expect(done.text()).toContain('Lesson complete!')
    expect(done.text()).toContain('+10')
    expect(done.text()).toContain('Next up: Fruit')
    expect(done.text()).toContain('New badge: Unit Champion')
    expect(done.get('.learn-stamp-seal').text()).toBe('棒')
    expect(done.get('.learn-stamp-caption').text()).toBe('bàng · great job!')
    // The result leads with the XP and the accuracy; the streak line says where today's goal stands.
    expect(done.findAll('dt').map((term) => term.text())).toEqual(['XP earned', 'accuracy'])
    expect(done.get('.learn-done-streak').text()).toBe('10 XP more reaches today’s goal')
    expect(done.findAll('.learn-done-week > span')).toHaveLength(7)
    expect(done.findAll('.learn-done-week > .is-reached')).toHaveLength(6)
    // One wrong answer: Open Revision on the left, Continue on the right.
    expect(wrapper.get('[data-testid="lesson-revision"]').text()).toBe('Open Revision')
    expect(wrapper.get('.focus-footer-end [data-testid="lesson-continue"]').classes()).toContain('btn-primary')
    await wrapper.get('[data-testid="lesson-revision"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/practice/revision?fromStudy=13')
  })

  it('pauses the Say step during leave confirmation and while the lesson result is pending', async () => {
    const lesson = lessonPlay()
    api.lesson.mockResolvedValue({ ...lesson, questions: lesson.questions.slice(0, 1) })
    api.checkLesson.mockResolvedValue(answerCheck())
    const saving = deferred<ReturnType<typeof lessonResult>>()
    api.completeLesson.mockReturnValueOnce(saving.promise)
    const { wrapper } = await mountPage()
    await skipToResult(wrapper)
    const say = wrapper.get('[data-testid="say-step"]')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(say.attributes('inert')).toBeDefined()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(say.attributes('inert')).toBeUndefined()
    await wrapper.get('[data-testid="say-done"]').trigger('click')
    expect(say.attributes('inert')).toBeDefined()
    saving.reject(new Error('offline'))
    await flushPromises()
    expect(say.attributes('inert')).toBeUndefined()
  })

  it('sends a skipped question as a null answer and calls the verdict Skipped', async () => {
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    const { wrapper } = await mountPage()

    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()

    expect(api.checkLesson).toHaveBeenCalledWith(13, { questionId: 101, answer: null }, expect.any(String))
    const bar = wrapper.get('[data-testid="check-bar"]')
    expect(bar.classes()).toContain('is-wrong')
    expect(bar.get('.learn-checkbar-title').text()).toBe('Skipped')
    // The right option is marked in place, so the band does not write it again.
    expect(wrapper.get('[data-testid="option-0"]').classes()).toContain('is-correct')
    expect(bar.find('.learn-checkbar-answer').exists()).toBe(false)
  })

  it('says “Not quite.” and why after a wrong pick, with the right option marked in place', async () => {
    api.checkLesson.mockResolvedValue(
      answerCheck({ correct: false, explanation: '名字 (míngzi) means “name”; 老师 is a teacher.' }),
    )
    const { wrapper } = await mountPage()

    await checkChoice(wrapper, 1)

    const bar = wrapper.get('[data-testid="check-bar"]')
    expect(bar.get('.learn-checkbar-title').text()).toBe('Not quite.')
    expect(bar.get('.learn-checkbar-explanation').text()).toBe('名字 (míngzi) means “name”; 老师 is a teacher.')
    expect(bar.find('.learn-checkbar-answer').exists()).toBe(false)
    expect(wrapper.get('[data-testid="option-0"]').classes()).toContain('is-correct')
    expect(wrapper.get('[data-testid="option-1"]').classes()).toContain('is-wrong')
  })

  it('offers SparkBot’s hint in the footer once the learner is stuck, with its AI note and Report', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.hint.mockResolvedValue(hintStep({ kind: 'CLUE', words: [], text: 'It is what people call you.', ruledOut: [] }))
    const { wrapper } = await mountPage()

    const middle = wrapper.get('.focus-footer-middle')
    expect(middle.get('[data-testid="hint-offer"]').text()).toContain('Want a hint? Ask SparkBot whenever you like.')
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()

    const card = wrapper.get('.focus-footer-middle [data-testid="hint-card"]')
    expect(card.get('.hint-panel-title').text()).toBe('SparkBot hint')
    expect(card.text()).toContain('AI can make mistakes.')
    expect(card.text()).toContain('It is what people call you.')
    expect(card.get('.hint-panel-note').text()).toBe('Hints never cost XP.')
    expect(card.get('[data-testid="hint-report"]').text()).toBe('Report')
    // The question above never moves: the hint is not part of the stage.
    expect(wrapper.find('.focus-stage [data-testid="hint-card"]').exists()).toBe(false)
  })

  it('goes straight to the result of a checkpoint: a test has no step to say a phrase', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    api.completeLesson.mockResolvedValue(
      lessonResult({ kind: 'CHECKPOINT', passed: false, passPercent: 70, accuracy: 0, nextLesson: null }),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Answer 70% or more right to pass.')
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="continue"]').text()).toBe('See my result')

    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="say-step"]').exists()).toBe(false)
    const done = wrapper.get('[data-testid="lesson-complete"]')
    expect(done.text()).toContain('Not passed yet')
    expect(done.text()).toContain('You need 70% to pass and got 0%.')
    // Not passed: Try again is the main action, Continue steps back beside it.
    const end = wrapper.findAll('.focus-footer-end button')
    expect(end.map((button) => button.text())).toEqual(['Continue', 'Try again'])
    expect(end[0]!.classes()).toContain('btn-secondary')
    expect(end[1]!.classes()).toContain('btn-primary')
  })

  it('lets Try again answer at once while the week’s streak is still on its way, and shows the latest week', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    api.completeLesson.mockResolvedValue(
      lessonResult({ kind: 'CHECKPOINT', passed: false, passPercent: 70, accuracy: 0, nextLesson: null }),
    )
    const firstWeek = deferred<TodaySummary>()
    const secondWeek = deferred<TodaySummary>()
    api.today.mockReturnValue(firstWeek.promise)
    const { wrapper } = await mountPage()
    await skipToResult(wrapper)
    expect(wrapper.get('[data-testid="lesson-complete"]').text()).toContain('Not passed yet')

    await buttonNamed(wrapper, 'Try again').trigger('click')
    expect(wrapper.get('[data-testid="option-0"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-testid="check"]').trigger('click')
    await flushPromises()
    expect(api.checkLesson).toHaveBeenLastCalledWith(13, { questionId: 101, answer: 'name' }, expect.any(String))

    api.today.mockReturnValue(secondWeek.promise)
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
    expect(api.completeLesson).toHaveBeenCalledTimes(2)
    // The first attempt's week answers last: the strip still shows the second one's.
    secondWeek.resolve(today({ week: today().week.map((day) => ({ ...day, goalReached: true })) }))
    await flushPromises()
    firstWeek.resolve(today())
    await flushPromises()
    expect(wrapper.findAll('.learn-done-week > .is-reached')).toHaveLength(7)
  })

  it.each([
    ['locked again', 409, 'This lesson is still locked. Finish the lessons before it first.'],
    ['taken off the path', 404, 'This lesson is not on the learning path.'],
  ])('leads back to the path when the stop is %s while it is being taken', async (_, status, message) => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockRejectedValueOnce(apiStatusError(status, message))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(message)
    expect(wrapper.get('[data-testid="lesson-closed-back"]').text()).toBe('Go to Learn')
    // Nothing here can be saved any more, so leaving asks nothing.
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
  })

  it('stops grading when a hint confirms the lesson has been withdrawn after a failed check', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.checkLesson.mockRejectedValueOnce(apiStatusError(503, 'Check unavailable'))
    const message = 'This lesson is not on the learning path.'
    api.hint.mockRejectedValueOnce(apiStatusError(404, message))
    const { wrapper } = await mountPage()
    await checkChoice(wrapper, 0)
    const ask = wrapper.get<HTMLButtonElement>('[data-testid="hint-show"]')
    ask.element.focus()
    await ask.trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(message)
    expect(wrapper.getComponent(QuestionStage).props('locked')).toBe(true)
    expect(wrapper.find('[data-testid="check-bar"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="lesson-closed-back"]').element)
    expect(canUnload()).toBe(true)
    pressKey('Enter')
    await flushPromises()
    expect(api.checkLesson).toHaveBeenCalledOnce()
  })

  it('uses the same operation for a lost answer or result and starts a new operation on replay', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockRejectedValueOnce(new Error('Lost check response')).mockResolvedValue(answerCheck())
    api.completeLesson
      .mockRejectedValueOnce(new Error('Lost result response'))
      .mockResolvedValue(lessonResult({ kind: 'CHECKPOINT', passed: false, passPercent: 70, accuracy: 0 }))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    await skipToResult(wrapper)
    const checkKey = api.checkLesson.mock.calls[0]![2]
    expect(checkKey).toEqual(expect.any(String))
    expect(api.checkLesson.mock.calls[1]![2]).toBe(checkKey)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain(
      'We couldn’t confirm whether your result was saved.',
    )
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
    const resultKey = api.completeLesson.mock.calls[0]![2]
    expect(resultKey).toEqual(expect.any(String))
    expect(resultKey).not.toBe(checkKey)
    expect(api.completeLesson.mock.calls[1]![2]).toBe(resultKey)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await skipToResult(wrapper)
    expect(api.checkLesson.mock.calls[2]![2]).not.toBe(checkKey)
    expect(api.completeLesson.mock.calls[2]![2]).not.toBe(resultKey)
  })

  it('finishes once and waits for the saved result before allowing a close', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    const saving = deferred<ReturnType<typeof lessonResult>>()
    api.completeLesson.mockReturnValueOnce(saving.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()

    pressKey('Enter')
    pressKey('Enter')
    await flushPromises()

    expect(api.completeLesson).toHaveBeenCalledOnce()
    const close = wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]')
    expect(close.element.disabled).toBe(true)
    saving.resolve(lessonResult())
    await flushPromises()
    expect(close.element.disabled).toBe(false)
  })

  it('keeps a skipped lesson question retryable when its first check was not confirmed', async () => {
    api.checkLesson.mockRejectedValueOnce(new Error('Lost response')).mockResolvedValue(answerCheck({ correct: false }))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(canUnload()).toBe(false)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(api.checkLesson.mock.calls[0]).toEqual(api.checkLesson.mock.calls[1])
  })

  it('protects a skipped answer on navigation, reload and a second navigation after cancellation', async () => {
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    const { wrapper, router } = await mountPage()
    expect(canUnload()).toBe(true)
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(canUnload()).toBe(false)
    await router.push('/student/home')
    expect(router.currentRoute.value.name).toBe('student-learn-lesson')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await router.push('/student/learn/lessons/14')
    expect(api.lesson).toHaveBeenCalledOnce()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.params.lessonId).toBe('14')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(canUnload()).toBe(true)
  })

  it('asks before leaving a lesson in progress: Keep going stays, Leave goes back to the path', async () => {
    api.checkLesson.mockResolvedValue(answerCheck())
    const { wrapper, push } = await mountPage()
    await checkChoice(wrapper, 0)

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave this lesson?')
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').classes()).toContain('btn-secondary')
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').classes()).toContain('btn-primary')

    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(push).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(push).toHaveBeenCalledWith({ name: 'student-learn' })
  })

  it('asks before leaving once an answer is chosen, even before it is checked', async () => {
    const { wrapper, push } = await mountPage()

    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(true)
    expect(push).not.toHaveBeenCalled()
  })

  it('leaves without asking when nothing is answered', async () => {
    const { wrapper, push } = await mountPage()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(push).toHaveBeenCalledWith({ name: 'student-learn' })
  })

  it('opens the rank-up dialog on Continue when the lesson passed a rank, then goes on to the map', async () => {
    const { wrapper, push } = await finishOneQuestionLesson(
      lessonResult({
        xp: xpResult({ currentStreak: 8, rankUp: { rank: 4, rankXp: 300, nextRankXp: 400 } }),
      }),
    )
    await wrapper.get('[data-testid="lesson-continue"]').trigger('click')
    const dialog = wrapper.get('[data-testid="rank-up"]')
    expect(dialog.text()).toContain('You reached Rank 4 · ')
    expect(dialog.text()).toContain(
      'You reached 300 XP with today’s lesson. Keep the 8-day streak going — Rank 5 opens at 400 XP.',
    )
    expect(push).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="rank-up-keep-going"]').trigger('click')
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ name: 'student-learn' }))
  })

  it('offers another run at once while the lesson’s daily review XP can still be earned', async () => {
    const { wrapper } = await finishOneQuestionLesson(
      lessonResult({
        accuracy: 50,
        dailyReview: { outcome: 'OPEN', xp: 10, dailyLimit: 3 },
        xp: xpResult({ xpEarned: 0 }),
      }),
    )
    expect(wrapper.get('[data-testid="lesson-xp-note"]').text()).toBe(
      'This lesson can still earn +10 XP today. Try it again and get every answer right.',
    )

    await wrapper.get('[data-testid="lesson-review-again"]').trigger('click')
    await flushPromises()
    expect(api.lesson).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="lesson-complete"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="question-stage"]').exists()).toBe(true)
  })

  it.each([
    [
      { outcome: 'LIMIT_REACHED', xp: 10, dailyLimit: 3 } as const,
      'You’ve earned today’s XP for 3 daily reviews. You can earn more tomorrow.',
    ],
    [null, 'You earned this lesson’s XP the first time. Practising again keeps it fresh.'],
  ])('says why a perfect repeat earned no XP', async (dailyReview, note) => {
    const { wrapper } = await finishOneQuestionLesson(
      lessonResult({ accuracy: 100, dailyReview, xp: xpResult({ xpEarned: 0 }) }),
    )
    expect(wrapper.get('[data-testid="lesson-xp-note"]').text()).toBe(note)
    expect(wrapper.find('[data-testid="lesson-review-again"]').exists()).toBe(false)
  })

  it('says how much of the XP came from the daily review and how much from the daily goal', async () => {
    const { wrapper } = await finishOneQuestionLesson(
      lessonResult({
        accuracy: 100,
        dailyReview: { outcome: 'EARNED', xp: 10, dailyLimit: 3 },
        xp: xpResult({ xpEarned: 10, bonusXp: 5, goalReached: true }),
      }),
    )
    const done = wrapper.get('[data-testid="lesson-complete"]')
    expect(done.get('.is-xp dd').text()).toBe('+15')
    expect(done.findAll('.learn-done-note').map((note) => note.text())).toEqual([
      'Perfect daily review · +10 XP',
      'Includes +5 XP for reaching today’s goal.',
    ])
  })

  it('shows the new rank on the way to Revision too', async () => {
    const { wrapper, push } = await finishOneQuestionLesson(
      lessonResult({ accuracy: 50, xp: xpResult({ rankUp: { rank: 2, rankXp: 100, nextRankXp: 200 } }) }),
    )
    await wrapper.get('[data-testid="lesson-revision"]').trigger('click')
    expect(wrapper.get('[data-testid="rank-up"]').text()).toContain('You reached Rank 2 · ')
    expect(push).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="rank-up-keep-going"]').trigger('click')
    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'student-practice',
      params: { type: 'revision' },
      query: { fromStudy: '13' },
    })
  })

  it('tells other tabs about a missed question, which waits in Revision even if the lesson is left', async () => {
    api.checkLesson.mockResolvedValue(answerCheck({ correct: false }))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^progress:/)
  })

  it.each([
    ['missed', true],
    ['lost', true],
    ['refused', false],
    ['switched', false],
  ] as const)('refreshes possible mistakes after leaving (%s)', async (outcome, changed) => {
    const pending = deferred<AnswerCheck>()
    api.checkLesson.mockReturnValue(pending.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    wrapper.unmount()
    if (outcome === 'switched') setAccessToken('next-learner')

    const refresh = vi.fn()
    withSetup(() => onDataChange(['progress'], refresh))
    if (outcome === 'lost') pending.reject(new Error('Lost check response'))
    else if (outcome === 'refused') pending.reject(apiStatusError(429, 'Wait'))
    else pending.resolve(answerCheck({ correct: false }))
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(changed ? 1 : 0)
    expect(localStorage.getItem(storageKeys.changeMarker) !== null).toBe(changed)
  })

  it('refreshes progress after leaving if the lesson result receipt is lost', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockResolvedValue(answerCheck())
    const pending = deferred<ReturnType<typeof lessonResult>>()
    api.completeLesson.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountPage()
    await skipToResult(wrapper)
    wrapper.unmount()

    const refresh = vi.fn()
    withSetup(() => onDataChange(['progress'], refresh))
    pending.reject(apiStatusError(504, 'No receipt'))
    await flushPromises()

    expect(refresh).toHaveBeenCalledOnce()
    expect(api.completeLesson).toHaveBeenCalledOnce()
  })

  it('stops submitting a withdrawn checkpoint question until a fresh run is ready', async () => {
    api.lesson.mockResolvedValue(singleQuestionCheckpoint())
    api.checkLesson.mockRejectedValueOnce(apiStatusError(404, 'This question is not part of the lesson.'))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    const check = wrapper.get<HTMLButtonElement>('[data-testid="check"]')
    check.element.focus()
    await check.trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This question was removed from the checkpoint')
    expect(wrapper.getComponent(QuestionStage).props('locked')).toBe(true)
    expect(wrapper.find('[data-testid="check-bar"]').exists()).toBe(false)
    expect(canUnload()).toBe(true)
    const restart = wrapper.get('[data-testid="lesson-restart"]')
    expect(document.activeElement).toBe(restart.element)
    pressKey('Enter')
    await flushPromises()
    expect(api.checkLesson).toHaveBeenCalledTimes(1)
    const shortened = singleQuestionCheckpoint()
    api.lesson.mockResolvedValue({ ...shortened, questions: [{ ...shortened.questions[0]!, id: 102 }] })
    await restart.trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.getComponent(QuestionStage).props('question').id).toBe(102)
    expect(wrapper.getComponent(QuestionStage).props('locked')).toBe(false)
    expect(wrapper.get('[data-testid="check"]').attributes('disabled')).toBeDefined()
  })

  it('offers a new run when a checkpoint gained questions while it was answered', async () => {
    const checkpoint = singleQuestionCheckpoint()
    api.lesson.mockResolvedValue(checkpoint)
    api.checkLesson.mockResolvedValue(answerCheck())
    api.completeLesson.mockRejectedValueOnce(
      apiStatusError(400, 'Answer or skip every question before you finish the lesson.'),
    )
    const { wrapper } = await mountPage()
    await skipToResult(wrapper)
    expect(wrapper.get('[role="alert"]').text()).toContain('This checkpoint has new questions')
    const grown = lessonPlay({ kind: 'CHECKPOINT', passPercent: 70 })
    api.lesson.mockResolvedValue(grown)
    await wrapper.get('[data-testid="lesson-restart"]').trigger('click')
    await flushPromises()
    expect(api.lesson).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.getComponent(QuestionStage).props('question').id).toBe(grown.questions[0]!.id)
  })

  it('goes straight back to the map when the lesson passed no rank', async () => {
    const { wrapper, push } = await finishOneQuestionLesson()
    await wrapper.get('[data-testid="lesson-continue"]').trigger('click')

    expect(wrapper.find('[data-testid="rank-up"]').exists()).toBe(false)
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ name: 'student-learn' }))
  })

  it('keeps the saved result available to retry navigation without resubmitting', async () => {
    const { wrapper, push } = await finishOneQuestionLesson()
    push.mockRejectedValueOnce(new Error('Page unavailable'))
    const next = wrapper.get('[data-testid="lesson-continue"]')
    await next.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('couldn’t open that page')
    expect(wrapper.get('[data-testid="toast"]').attributes('data-tone')).toBe('error')
    await next.trigger('click')
    await flushPromises()
    expect(push).toHaveBeenCalledTimes(2)
    expect(push.mock.calls[1]).toEqual(push.mock.calls[0])
    expect(api.completeLesson).toHaveBeenCalledOnce()
  })

  it('does not forward the previous learner’s reward after a session change', async () => {
    const { wrapper, push } = await finishOneQuestionLesson()
    setAccessToken('next-learner')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(push).not.toHaveBeenCalled()
  })

  it('closing the result screen keeps what unlocked for the path toast', async () => {
    const { wrapper, push } = await finishOneQuestionLesson()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'student-learn',
      state: { lessonResult: expect.any(String) },
    })
  })

  it('shows why a locked lesson cannot be opened', async () => {
    api.lesson.mockRejectedValue(
      apiStatusError(409, 'This lesson is still locked. Finish the lessons before it first.'),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('This lesson is still locked. Finish the lessons before it first.')
    expect(wrapper.find('.state-panel .lucide-lock').exists()).toBe(true)
    expect(wrapper.find('[data-testid="question-stage"]').exists()).toBe(false)
  })

  it('recovers from a temporary lesson load failure by reading the lesson again', async () => {
    api.lesson.mockRejectedValueOnce({ response: { status: 503 } })
    const { wrapper } = await mountPage()
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.lesson.mock.calls).toEqual([[13], [13]])
    expect(wrapper.get('[data-testid="question-stage"]').text()).toContain('名字')
  })

  it('shows an alert icon rather than a lock icon when a 409 conflict reports an empty lesson', async () => {
    api.lesson.mockRejectedValue(apiStatusError(409, 'This lesson has no questions yet.'))
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('This lesson has no questions yet.')
    expect(wrapper.find('.state-panel .lucide-triangle-alert').exists()).toBe(true)
    expect(wrapper.find('.state-panel .lucide-lock').exists()).toBe(false)
    expect(wrapper.findAll('.state-panel button')).toHaveLength(0)
  })
})
