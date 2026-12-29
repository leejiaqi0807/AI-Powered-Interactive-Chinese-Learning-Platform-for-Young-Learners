import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { aiHelperApi as aiApi } from '@/api/ai'
import type { studentClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi } from '@/api/learn'
import { onDataChange, receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { acceptReport, apiStatusError, buttonNamed, canUnload, deferred, withSetup } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { hintSettings } from '@/test/learnFixtures'
import { mountAtRoute } from '@/test/routes'
import type { QuizIntro, QuizResult, QuizSession, SavedAnswerReceipt, StudentLesson } from '@/types/classes'
import type { HintMode } from '@/types/learn'
import { formatDateTime } from '@/utils/format'

const api = vi.hoisted(() => ({
  startQuiz: vi.fn<typeof studentClassesApi.startQuiz>(),
  attemptState: vi.fn<typeof studentClassesApi.attemptState>(),
  saveAnswer: vi.fn<typeof studentClassesApi.saveAnswer>(),
  clearAnswer: vi.fn<typeof studentClassesApi.clearAnswer>(),
  hint: vi.fn<typeof studentClassesApi.hint>(),
  submitQuiz: vi.fn<typeof studentClassesApi.submitQuiz>(),
  quizResult: vi.fn<typeof studentClassesApi.quizResult>(),
  lesson: vi.fn<typeof studentClassesApi.lesson>(),
  discardAttempt: vi.fn<typeof studentClassesApi.discardAttempt>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))
const aiHelperApi = vi.hoisted(() => ({ report: vi.fn<typeof aiApi.report>(), status: vi.fn<typeof aiApi.status>() }))
const queueClassNoticeOnPlainClick = vi.hoisted(() => vi.fn())

vi.mock('@/api/classes', () => ({
  studentClassesApi: api,
}))
vi.mock('@/api/learn', () => ({ hintApi }))
vi.mock('@/api/ai', () => ({ aiHelperApi }))
vi.mock('@/composables/useClassNotice', () => ({ queueClassNoticeOnPlainClick }))

import StudentQuizPage from './StudentQuizPage.vue'

const intro: QuizIntro = {
  id: 9,
  classId: 7,
  classTitle: 'Mandarin for Campus Life',
  lessonId: 11,
  lessonTitle: 'Meeting Classmates',
}

const session: QuizSession = {
  updatedAt: 'v1',
  attemptId: 40,
  quiz: intro,
  questions: [
    {
      id: 1,
      type: 'MULTIPLE_CHOICE',
      text: 'Reply to “你叫什么名字？” (“What’s your name?”)',
      audioUrl: null,
      imageUrl: null,
      hasHint: true,
      options: [
        { id: 101, text: '我是学生。\nwǒ shì xuésheng.' },
        { id: 102, text: '我叫 Amira。\nwǒ jiào Amira.' },
      ],
    },
    {
      id: 2,
      type: 'LISTEN_CHOOSE',
      text: 'Listen, then choose the phrase you hear.',
      audioUrl: null,
      imageUrl: null,
      hasHint: false,
      options: [
        { id: 201, text: '你是老师吗？' },
        { id: 202, text: '你是学生吗？' },
      ],
    },
  ],
  answers: [],
  revised: false,
}

const choiceQuestion = itemAt(session.questions, 0)
const listeningQuestion = itemAt(session.questions, 1)
const correctOption = itemAt(choiceQuestion.options, 1)

const result: QuizResult = {
  attemptId: 40,
  quiz: intro,
  submittedAt: '2026-05-18T10:04:00',
  percent: 50,
  bestPercent: 80,
  bestCorrect: 4,
  bestTotal: 5,
  correctCount: 1,
  wrongCount: 1,
  questions: [
    {
      questionId: 1,
      number: 1,
      text: choiceQuestion.text,
      audioUrl: null,
      imageUrl: null,
      yourAnswer: correctOption.text,
      correctAnswer: correctOption.text,
      correct: true,
      explanation: null,
      optionFeedback: null,
    },
    {
      questionId: 2,
      number: 2,
      text: 'Listen, then choose the phrase you hear.',
      audioUrl: null,
      imageUrl: null,
      yourAnswer: '你是老师吗？',
      correctAnswer: '你是学生吗？',
      correct: false,
      explanation: '学生 (xuésheng) is “student”.',
      optionFeedback: '老师 (lǎoshī) is “teacher”.',
    },
  ],
  lessonStatus: 'IN_PROGRESS',
  activitiesLeft: 1,
  newBadges: [],
}

function lesson(overrides: Partial<StudentLesson> = {}): StudentLesson {
  return {
    classId: intro.classId,
    classTitle: 'Mandarin for Campus Life',
    title: 'Meeting Classmates',
    available: true,
    video: null,
    keyPhrases: [],
    activities: [
      { type: 'FLASHCARDS', id: 6, title: 'Classmate Phrases', number: 1, done: true },
      { type: 'MATCHING', id: 8, title: 'Match the Answers', number: 2, done: false },
    ],
    quiz: {
      id: 9,
      questionCount: 2,
      bestPercent: 80,
      attemptCount: 1,
      bestAttemptId: 39,
      inProgress: true,
    },
    stepsDone: 1,
    stepsTotal: 3,
    status: 'IN_PROGRESS',
    archived: false,
    ...overrides,
  }
}

function mountQuiz(path = '/student/quiz/9', options?: { attachTo: HTMLElement }) {
  return mountAtRoute(StudentQuizPage, path, options)
}

const LESSON_ARCHIVED = 'This lesson is no longer available. Your progress is kept.'
const CLASS_ARCHIVED = 'This class is archived. You can still open its lessons and your results.'

/** Opens the quiz and does something in it that the server refuses. */
async function mountRefused(action: string, reason: unknown) {
  api.saveAnswer.mockRejectedValue(reason)
  api.submitQuiz.mockRejectedValue(reason)
  api.hint.mockRejectedValue(reason)
  api.attemptState.mockRejectedValue(reason)
  api.discardAttempt.mockRejectedValue(reason)
  if (action === 'submit') api.startQuiz.mockResolvedValue(answeredSession())
  if (action === 'type') api.startQuiz.mockResolvedValue(typedSession())
  if (action === 'hint') useMode('ON_REQUEST')
  const mounted = await mountQuiz()
  const { wrapper } = mounted

  if (action === 'choose') await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
  if (action === 'hint') await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
  if (action === 'submit') await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
  if (action === 'type') {
    await wrapper.get('#answer-1').setValue('我叫')
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
  }
  if (action === 'reload') {
    api.saveAnswer.mockRejectedValue({ response: { status: 409 } })
    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-reload"]').trigger('click')
  }
  if (action === 'discard') {
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  }
  await flushPromises()
  return mounted
}

function mountListeningQuiz(play: () => Promise<void>) {
  vi.stubGlobal(
    'Audio',
    class {
      play = play
      pause() {}
    },
  )
  api.startQuiz.mockResolvedValue({
    ...session,
    questions: [{ ...listeningQuestion, audioUrl: 'https://example.com/hello.mp3' }],
  })
  return mountQuiz()
}

function typedSession(): QuizSession {
  return { ...session, questions: [{ ...choiceQuestion, type: 'FILL_BLANK', hasHint: false, options: [] }] }
}

/** One question, answered already. */
function answeredSession(): QuizSession {
  return {
    ...session,
    questions: session.questions.slice(0, 1),
    answers: [{ questionId: 1, optionId: 101, answerText: null }],
  }
}

function useMode(mode: HintMode): void {
  hintApi.settings.mockResolvedValue(hintSettings({ mode, delaySeconds: 4 }))
}

describe('StudentQuizPage', () => {
  beforeEach(() => {
    aiHelperApi.status.mockReturnValue(deferred<never>().promise)
    setAccessToken(null)
    useMode('OFF')
    api.startQuiz.mockResolvedValue(session)
    api.lesson.mockResolvedValue(lesson())
    api.discardAttempt.mockResolvedValue(undefined)
    api.clearAnswer.mockResolvedValue({ updatedAt: 'v3' })
    api.saveAnswer.mockImplementation(async (_attemptId, answer) => ({
      updatedAt: 'v2',
      questionId: answer.questionId,
      optionId: answer.optionId ?? null,
      answerText: answer.answerText ?? null,
    }))
    api.submitQuiz.mockResolvedValue(result)
  })

  it('opens on the first question with its instruction, and on the last one says how many are answered', async () => {
    const { wrapper } = await mountQuiz()
    expect(api.startQuiz).toHaveBeenCalledWith(9)
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Lesson quiz')
    expect(wrapper.get('h1').text()).toBe('Lesson quiz: Meeting Classmates')
    // The gloss goes beside the instruction, the pinyin under the option.
    expect(wrapper.get('h2').text()).toBe('Reply to “你叫什么名字？”')
    expect(wrapper.get('.class-quiz-question .class-focus-sub').text().replace(/\s+/g, ' ')).toBe(
      '“What’s your name?” Choose the best answer.',
    )
    expect(wrapper.get('[data-testid="quiz-option-101"]').text()).toContain('wǒ shì xuésheng.')
    // Where the learner is, once, as text; the next question waits for this one's answer.
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 1 of 2')
    expect(wrapper.get('[data-testid="quiz-next"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="quiz-submit"]').exists()).toBe(false)

    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledWith(40, { questionId: 1, optionId: 102 }, 'v1')
    expect(wrapper.get('[data-testid="quiz-next"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
    // A question that says what to do gets no second instruction.
    expect(wrapper.find('.class-quiz-question .class-focus-sub').exists()).toBe(false)
    expect(wrapper.find('.focus-footer-note').exists()).toBe(false)
    const submit = wrapper.get('[data-testid="quiz-submit"]')
    expect(submit.text()).toBe('Submit quiz')
    expect(submit.attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="quiz-option-202"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.focus-footer-note').text()).toBe('All answered')
    expect(submit.attributes('disabled')).toBeUndefined()
  })

  it('submits once every answer is in, leads with the result, and continues with the activity left', async () => {
    const { wrapper, router } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Next').trigger('click')
    await wrapper.get('[data-testid="quiz-option-201"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()

    expect(api.submitQuiz).toHaveBeenCalledWith(40, [
      { questionId: 1, optionId: 102 },
      { questionId: 2, optionId: 201 },
    ])
    // This attempt's score, then the best one, both as answers and a percentage.
    const head = wrapper.get('[data-testid="quiz-result"]')
    expect(head.get('h1').text()).toBe('You scored 1 out of 2 (50%)')
    expect(head.text()).toContain(`Submitted ${formatDateTime(result.submittedAt)} · Your best is 4 out of 5 (80%)`)
    // The wrong answer, with what was right, the explanation and a question for SparkBot.
    const review = wrapper.findAll('.quiz-review-item')
    expect(review).toHaveLength(1)
    expect(review[0]!.text()).toContain('学生 (xuésheng) is “student”.')
    expect(review[0]!.get('[data-testid="quiz-review-feedback"]').text()).toBe('老师 (lǎoshī) is “teacher”.')
    expect(review[0]!.find('a').attributes('href')).toContain('/student/ai/ask?q=')
    expect(wrapper.text()).toContain('1 answer to review')
    expect(wrapper.text()).toContain('Finish 1 more activity to complete this lesson')
    const next = wrapper.get('[data-testid="quiz-result-next"]')
    expect(next.text()).toBe('Continue: Match the Answers')
    expect(next.attributes('href')).toBe('/student/classes/7/lessons/11/activities/matching/8')
    // A reload shows this result instead of starting a new attempt.
    expect(router.currentRoute.value.query.attempt).toBe('40')
    expect(api.quizResult).not.toHaveBeenCalled()
    expect(api.startQuiz).toHaveBeenCalledTimes(1)
  })

  it('keeps the requested quiz address when another quiz arrives and retries the original request', async () => {
    api.startQuiz.mockResolvedValueOnce({ ...session, quiz: { ...intro, id: 10 } })
    const { wrapper, router } = await mountQuiz()
    expect(router.currentRoute.value.path).toBe('/student/quiz/9')
    expect(api.lesson).not.toHaveBeenCalled()
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.startQuiz.mock.calls).toEqual([[9], [9]])
    expect(wrapper.find('[data-testid="quiz-position"]').exists()).toBe(true)
  })

  it.each(['offline', 'another attempt'])(
    'keeps the current attempt through a failed reload (%s) and opens a score submitted elsewhere',
    async (failure) => {
      const { wrapper, router } = await mountQuiz()
      api.saveAnswer.mockRejectedValueOnce(apiStatusError(409, 'This quiz attempt has already been submitted.'))
      if (failure === 'offline') api.attemptState.mockRejectedValueOnce(new Error('offline'))
      else api.attemptState.mockResolvedValueOnce({ ...result, attemptId: 41 })
      api.attemptState.mockResolvedValueOnce(result)
      await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="quiz-reload"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 1 of 2')
      await wrapper.get('[data-testid="quiz-reload"]').trigger('click')
      await flushPromises()
      expect(api.attemptState).toHaveBeenCalledWith(40)
      expect(router.currentRoute.value.query.attempt).toBe('40')
      expect(wrapper.get('[data-testid="quiz-result"]').text()).toContain('50%')
      expect(api.startQuiz).toHaveBeenCalledTimes(1)
    },
  )

  it('finishes the lesson when this attempt completed it, with the lesson page confirming it', async () => {
    api.lesson.mockResolvedValue(
      lesson({ activities: [{ type: 'FLASHCARDS', id: 6, title: 'Classmate Phrases', number: 1, done: true }] }),
    )
    api.startQuiz.mockResolvedValue(answeredSession())
    api.submitQuiz.mockResolvedValue({
      ...result,
      lessonStatus: 'COMPLETED',
      activitiesLeft: 0,
      newBadges: ['QUIZ_STAR'],
    })
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="new-badges"]').text()).toBe('New badge: Quiz Star')
    expect(wrapper.get('.focus-footer-note').text()).toBe('Lesson completed')
    const finish = wrapper.get('[data-testid="quiz-result-next"]')
    expect(finish.text()).toBe('Finish lesson')
    expect(finish.attributes('href')).toBe('/student/classes/7/lessons/11')
    await finish.trigger('click')
    expect(queueClassNoticeOnPlainClick).toHaveBeenCalledWith(expect.any(MouseEvent), {
      message: 'Lesson completed.',
      targetRoute: 'student-class-lesson',
    })
  })

  it('opens the lesson from an earlier result', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    api.quizResult.mockResolvedValue({ ...result, lessonStatus: 'COMPLETED', activitiesLeft: 0 })
    api.lesson.mockResolvedValue(lesson({ status: 'COMPLETED' }))
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')

    expect(api.quizResult).toHaveBeenCalledWith(40)
    expect(api.startQuiz).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="quiz-result"]').text()).toContain('Submitted 18 May, 10:04 AM')
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Open lesson')
    expect(wrapper.find('[data-testid="new-badges"]').exists()).toBe(false)
  })

  it('keeps an archived result readable without offering a new attempt or activity', async () => {
    const details = deferred<StudentLesson>()
    api.quizResult.mockResolvedValue(result)
    api.lesson.mockReturnValueOnce(details.promise)
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')
    expect(wrapper.get('[data-testid="quiz-result"] h1').text()).toBe('You scored 1 out of 2 (50%)')
    expect(wrapper.text()).not.toContain('Retake quiz')
    details.resolve(lesson({ archived: true }))
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Open lesson')
    expect(wrapper.text()).not.toContain('Retake quiz')
    expect(wrapper.text()).not.toContain('Finish 1 more activity')
  })

  it('stops showing a result if the learner has left the class on another device before retaking', async () => {
    api.quizResult.mockResolvedValue(result)
    api.startQuiz.mockRejectedValueOnce(apiStatusError(409, 'Join this class to open its lessons.'))
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')
    await buttonNamed(wrapper, 'Retake quiz').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Find classes')
    expect(api.startQuiz).toHaveBeenCalledOnce()
  })

  it('keeps a retake and its answers when a background score update finishes late', async () => {
    const refresh = deferred<QuizResult>()
    api.quizResult.mockResolvedValueOnce(result).mockReturnValueOnce(refresh.promise)
    api.startQuiz.mockResolvedValueOnce({ ...session, attemptId: 41 })
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')
    receiveDataChange('study')
    await flushPromises()
    expect(api.quizResult.mock.calls).toEqual([[40], [40]])
    await buttonNamed(wrapper, 'Retake quiz').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    refresh.resolve(result)
    receiveDataChange('study')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-option-102"]').attributes('aria-checked')).toBe('true')
    expect(api.startQuiz).toHaveBeenCalledOnce()
    expect(api.quizResult).toHaveBeenCalledTimes(2)
  })

  it('keeps the score on screen and retries the lesson before offering a retake', async () => {
    api.quizResult.mockResolvedValue(result)
    api.lesson.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')
    expect(wrapper.get('[data-testid="quiz-result"] h1').text()).toBe('You scored 1 out of 2 (50%)')
    expect(wrapper.get('[role="alert"]').text()).toContain('This lesson could not be loaded')
    expect(wrapper.text()).not.toContain('Retake quiz')

    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Retake quiz')
    expect(api.quizResult).toHaveBeenCalledTimes(1)
    expect(api.startQuiz).not.toHaveBeenCalled()
  })

  it('keeps a question’s gloss when its own instruction already says what to do', async () => {
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [{ ...choiceQuestion, text: 'Choose the right answer (你好 means hello)' }],
    })
    const { wrapper } = await mountQuiz()
    expect(wrapper.get('h2').text()).toBe('Choose the right answer')
    expect(wrapper.get('.class-quiz-question .class-focus-sub').text()).toBe('你好 means hello')
  })

  it('retakes the quiz that owns the linked result and retains the rest of the link', async () => {
    api.quizResult.mockResolvedValue(result)
    const { wrapper, router } = await mountQuiz('/student/quiz/99?attempt=40&from=review#score')
    expect(router.currentRoute.value.fullPath).toBe('/student/quiz/9?attempt=40&from=review#score')
    await buttonNamed(wrapper, 'Retake quiz').trigger('click')
    await flushPromises()
    expect(api.startQuiz).toHaveBeenCalledWith(9)
    expect(router.currentRoute.value.fullPath).toBe('/student/quiz/9?from=review#score')
  })

  it.each(['no', '0', '9007199254740993', '40&attempt=41'])(
    'rejects malformed attempt %s without opening a new quiz',
    async (attempt) => {
      const { wrapper } = await mountQuiz(`/student/quiz/9?attempt=${attempt}`)
      expect(wrapper.text()).toContain('This quiz could not be loaded')
      expect(api.quizResult).not.toHaveBeenCalled()
      expect(api.startQuiz).not.toHaveBeenCalled()
    },
  )

  it('keeps an unconfirmed clear pending until saving and leaving has confirmed the removal', async () => {
    api.startQuiz.mockResolvedValueOnce(answeredSession())
    api.clearAnswer.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, router } = await mountQuiz()
    const clear = wrapper.get<HTMLButtonElement>('[data-testid="quiz-clear"]')
    await clear.trigger('click')
    await flushPromises()
    expect(api.clearAnswer).toHaveBeenCalledExactlyOnceWith(40, 1, 'v1')
    expect(canUnload()).toBe(false)
    expect(clear.element.disabled).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="quiz-submit"]').element.disabled).toBe(true)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="quiz-pause"]').trigger('click')
    await flushPromises()
    expect(api.clearAnswer).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
    expect(api.discardAttempt).not.toHaveBeenCalled()
    expect(canUnload()).toBe(true)
  })

  it('allows a new choice after a failed clear without erasing it when leaving', async () => {
    api.startQuiz.mockResolvedValueOnce(answeredSession())
    api.clearAnswer.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, router } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-clear"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLButtonElement>('[data-testid="quiz-submit"]').element.disabled).toBe(false)
    await router.push({ name: 'student-classes' })
    expect(api.clearAnswer).toHaveBeenCalledOnce()
    expect(api.saveAnswer).toHaveBeenCalledExactlyOnceWith(40, { questionId: 1, optionId: 102 }, 'v1')
  })

  it('keeps a local answer through a failed background read but closes work after the class is archived', async () => {
    api.startQuiz.mockResolvedValueOnce(typedSession())
    const { wrapper } = await mountQuiz()
    expect(wrapper.find('[data-testid="quiz-clear"]').exists()).toBe(false)
    const box = wrapper.get<HTMLInputElement>('#answer-1')
    await box.setValue('早')
    api.lesson.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange('study')
    await flushPromises()
    expect(box.element.value).toBe('早')
    api.lesson.mockResolvedValueOnce(lesson({ archived: true }))
    receiveDataChange('study')
    await flushPromises()
    expect(wrapper.find('#answer-1').exists()).toBe(false)
    expect(wrapper.text()).toContain('This class is archived')
    expect(api.startQuiz).toHaveBeenCalledOnce()
    expect(api.discardAttempt).not.toHaveBeenCalled()
  })

  it('saves an unblurred draft before navigating and keeps the attempt when offline', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const { wrapper, router } = await mountQuiz()
    const box = wrapper.get<HTMLInputElement>('#answer-1')
    await box.setValue('  你好  ')
    expect(canUnload()).toBe(false)
    api.saveAnswer.mockRejectedValueOnce(new Error('offline'))
    await router.push({ name: 'student-classes' })
    expect(router.currentRoute.value.name).toBe('student-quiz')
    expect(wrapper.text()).toContain('This answer could not be saved. Try again.')
    expect(box.element.value).toBe('  你好  ')
    const save = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="quiz-pause"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-quiz')
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, answerText: '你好' }, 'v1')
    save.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: '你好' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
    expect(canUnload()).toBe(true)
    expect(api.discardAttempt).not.toHaveBeenCalled()
    expect(api.submitQuiz).not.toHaveBeenCalled()
  })

  it('allows an explicit exit after a failed text save without deleting the saved attempt', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    api.saveAnswer.mockRejectedValue(new Error('offline'))
    const { wrapper, router } = await mountQuiz()
    await wrapper.get('#answer-1').setValue('无法保存')
    await router.push({ name: 'student-classes' })
    expect(router.currentRoute.value.name).toBe('student-quiz')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Unsaved text will be lost.')
    await buttonNamed(wrapper, 'Leave anyway').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
    expect(api.discardAttempt).not.toHaveBeenCalled()
    expect(api.submitQuiz).not.toHaveBeenCalled()
  })

  it('offers to leave without an unsaved edit at once, also while the edit is being saved again', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const retry = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retry.promise)
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    await box.setValue('我叫')
    await box.trigger('blur')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This answer could not be saved. Try again.')

    // The button takes the cursor out of the box, which saves the text once more.
    await box.trigger('blur')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Unsaved text will be lost.')
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Leave anyway')

    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    retry.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: '我叫' })
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('waits for an option to save before leaving and stays if the save fails', async () => {
    const { wrapper, router } = await mountQuiz()
    const save = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    const pending = router.push({ name: 'student-classes' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-quiz')
    save.reject(new Error('offline'))
    await pending
    expect(router.currentRoute.value.name).toBe('student-quiz')
    expect(wrapper.text()).toContain('This answer could not be saved. Try again.')
  })

  it('offers to resume later or discard this attempt without losing the best score', async () => {
    const { wrapper, router } = await mountQuiz()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave the quiz?')
    expect(dialog.text()).toContain(
      'Save your answers to resume later, or discard this attempt. Your best score, 80%, stays.',
    )
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(router.currentRoute.value.name).toBe('student-quiz')
    expect(api.discardAttempt).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.discardAttempt).toHaveBeenCalledWith(40, 'v1')
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
  })

  it('keeps a first attempt open when discarding fails, and leaves once the retry succeeds', async () => {
    api.lesson.mockResolvedValue(lesson({ quiz: { ...lesson().quiz!, bestPercent: null, attemptCount: 0 } }))
    api.discardAttempt.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, router } = await mountQuiz()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain(
      'Save your answers to resume later, or discard this attempt.',
    )
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).not.toContain('best score')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-quiz')
    expect(wrapper.text()).toContain('Couldn’t discard this attempt. Try again.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.text()).toContain('未能丢弃本次作答，请重试。')
    expect(api.discardAttempt).toHaveBeenCalledOnce()
    i18n.global.locale.value = 'en'
    await flushPromises()
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
  })

  it('offers the SparkBot hint at once in “Only when I ask”, keeps it with its question, and lets it be reported', async () => {
    useMode('ON_REQUEST')
    api.hint.mockResolvedValue({ hint: '叫 means “to be called”. Say 我叫 + your name.' })
    aiHelperApi.report.mockImplementation(acceptReport)
    const { wrapper } = await mountQuiz()

    expect(wrapper.get('[data-testid="class-hint-offer"]').text()).toContain('Stuck? SparkBot can give you a hint.')
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    expect(api.hint).toHaveBeenCalledWith(40, 1)
    const card = wrapper.get('[data-testid="class-hint"]')
    expect(card.text()).toContain('SparkBot hint')
    expect(card.text()).toContain('叫 means “to be called”. Say 我叫 + your name.')
    expect(card.text()).toContain('AI can make mistakes.')
    // In focus mode the footnote is plain text, so the quiz is not left by accident.
    expect(card.get('[data-testid="class-hint-settings"]').text()).toBe('You can change hints in Account.')
    expect(card.find('a[href="/student/account"]').exists()).toBe(false)

    // The next question has no hint; back on this one the hint is still there, without asking again.
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Next').trigger('click')
    expect(wrapper.find('[data-testid="class-hint"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)
    await buttonNamed(wrapper, 'Previous').trigger('click')
    expect(wrapper.get('[data-testid="class-hint"]').text()).toContain('Say 我叫 + your name.')
    expect(api.hint).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="class-hint-report"]').trigger('click')
    await wrapper.get('[data-testid="hint-report-form"]').trigger('submit')
    await flushPromises()
    expect(aiHelperApi.report.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        featureKey: 'HINT',
        promptSnapshot: expect.stringContaining('Meeting Classmates · Reply to'),
      }),
    )
    expect(wrapper.get('[data-testid="class-hint-report"]').text()).toBe('Reported')

    // Moving to a question without a hint unmounts HintPanel, yet returning keeps its Reported state.
    await buttonNamed(wrapper, 'Next').trigger('click')
    await buttonNamed(wrapper, 'Previous').trigger('click')
    expect(wrapper.get('[data-testid="class-hint-report"]').text()).toBe('Reported')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="class-hint-report"]').element.disabled).toBe(true)
  })

  it('hides a late hint while hints are off and restores it without another request', async () => {
    useMode('ON_REQUEST')
    const pending = deferred<{ hint: string }>()
    api.hint.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    useMode('OFF')
    receiveDataChange('study')
    await flushPromises()
    pending.resolve({ hint: 'A greeting.' })
    await flushPromises()
    expect(wrapper.find('.hint-panel').exists()).toBe(false)
    useMode('ON_REQUEST')
    receiveDataChange('study')
    await flushPromises()
    expect(wrapper.get('[data-testid="class-hint"]').text()).toContain('A greeting.')
    expect(api.hint).toHaveBeenCalledOnce()
  })

  it('offers the hint only once the learner is stuck, and never once they picked an answer', async () => {
    // Only the offer's wait is faked; the page's requests still settle.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    useMode('AUTOMATIC')
    const { wrapper } = await mountQuiz()
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(4000)
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(true)

    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)
  })

  it('offers no hint when the learner turned hints off', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    useMode('OFF')
    const { wrapper } = await mountQuiz()

    await vi.advanceTimersByTimeAsync(10_000)
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)
  })

  it('says the hint could not be loaded (not that an answer was lost), and clears that once it loads', async () => {
    useMode('ON_REQUEST')
    api.hint.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ hint: 'A greeting.' })
    const { wrapper } = await mountQuiz()

    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('The hint could not be loaded. Try again.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.text()).toContain('提示没有加载出来，请重试。')
    expect(api.hint).toHaveBeenCalledOnce()
    i18n.global.locale.value = 'en'
    await flushPromises()
    expect(wrapper.text()).not.toContain('This answer could not be saved')

    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="class-hint"]').text()).toContain('A greeting.')
    expect(wrapper.text()).not.toContain('The hint could not be loaded')
  })

  it('cannot spend a hint on an attempt opened in another session', async () => {
    useMode('ON_REQUEST')
    const { wrapper } = await mountQuiz()
    setAccessToken('another-session')
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    expect(api.hint).not.toHaveBeenCalled()
  })

  it('does not show a delayed hint failure on the next question', async () => {
    useMode('ON_REQUEST')
    const pending = deferred<{ hint: string }>()
    api.hint.mockReturnValueOnce(pending.promise)
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: session.questions.map((item) => ({ ...item, hasHint: true })),
    })
    const { wrapper } = await mountQuiz()

    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    // Q2's hint button stays available even while Q1's hint request is still in flight.
    expect(wrapper.get('[data-testid="class-hint-show"]').attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.get('[data-testid="class-hint-show"]').attributes('aria-busy')).toBe('false')
    pending.reject(new Error('offline'))
    await flushPromises()

    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
    expect(wrapper.get('[data-testid="class-hint-show"]').attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('The hint could not be loaded')
  })

  it('wraps focus and choice together with arrow keys, waiting for the selected option to save', async () => {
    const pending = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountQuiz('/student/quiz/9', { attachTo: document.body })
    const first = wrapper.get<HTMLButtonElement>('[data-testid="quiz-option-101"]')
    const last = wrapper.get<HTMLButtonElement>('[data-testid="quiz-option-102"]')
    first.element.focus()
    await first.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(last.element)
    expect(last.attributes('aria-checked')).toBe('true')
    expect(last.element.tabIndex).toBe(0)
    expect(first.element.tabIndex).toBe(-1)
    await last.trigger('keydown', { key: 'ArrowDown' })
    expect(api.saveAnswer).toHaveBeenCalledExactlyOnceWith(40, { questionId: 1, optionId: 102 }, 'v1')
    expect(document.activeElement).toBe(last.element)

    pending.resolve({ questionId: 1, optionId: 102, answerText: null, updatedAt: 'v2' })
    await flushPromises()
    await last.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(document.activeElement).toBe(first.element)
    expect(first.attributes('aria-checked')).toBe('true')
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, optionId: 101 }, 'v2')
  })

  it('leaves Enter to the Chinese input method and submits only the completed answer once', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const { wrapper } = await mountQuiz('/student/quiz/9', { attachTo: document.body })
    const input = wrapper.get<HTMLInputElement>('#answer-1')
    input.element.focus()
    await input.setValue('ni hao')
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await input.trigger('keydown', { key: 'Enter', repeat: true })
    await flushPromises()
    expect(api.submitQuiz).not.toHaveBeenCalled()

    await input.setValue(' 你好 ')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledExactlyOnceWith(40, { questionId: 1, answerText: '你好' }, 'v1')
    expect(api.submitQuiz).toHaveBeenCalledExactlyOnceWith(40, [{ questionId: 1, answerText: '你好' }])
  })

  it('keeps the saved choice of the next question when Enter leaves a typed one', async () => {
    const typed = itemAt(typedSession().questions, 0)
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [typed, listeningQuestion],
      answers: [{ questionId: 2, optionId: 201, answerText: null }],
    })
    // Chromium blurs a focused field while removing it; jsdom only drops the focus.
    const removeChild = Node.prototype.removeChild
    const removal = vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function (this: Node, child) {
      if (child.contains(document.activeElement)) document.activeElement?.dispatchEvent(new FocusEvent('blur'))
      return removeChild.call(this, child)
    })
    onTestFinished(() => removal.mockRestore())
    const { wrapper } = await mountQuiz('/student/quiz/9', { attachTo: document.body })
    const box = wrapper.get<HTMLInputElement>('#answer-1')
    box.element.focus()
    await box.setValue('你好')
    await box.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
    expect(wrapper.get('[data-testid="quiz-option-201"]').attributes('aria-checked')).toBe('true')
    expect(api.saveAnswer).toHaveBeenCalledExactlyOnceWith(40, { questionId: 1, answerText: '你好' }, 'v1')
    expect(api.clearAnswer).not.toHaveBeenCalled()
  })

  it('picks an answer with its number key and goes on with Enter', async () => {
    const { wrapper } = await mountQuiz()
    // Each answer shows the key that picks it.
    expect(wrapper.findAll('.option-keycap').map((keycap) => keycap.text())).toEqual(['1', '2'])

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledWith(40, { questionId: 1, optionId: 102 }, 'v1')

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(wrapper.get('h2').text()).toBe('Listen, then choose the phrase you hear.')
  })

  it('hands the focus on to the question that Next, Previous or Retake opens', async () => {
    const questions = [...session.questions, { ...listeningQuestion, id: 3 }]
    api.startQuiz.mockResolvedValue({ ...session, questions })
    api.quizResult.mockResolvedValue(result)
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40', { attachTo: document.body })
    async function press(name: string) {
      buttonNamed(wrapper, name).element.focus()
      await buttonNamed(wrapper, name).trigger('click')
      await flushPromises()
    }
    await press('Retake quiz')
    expect(document.activeElement).toBe(wrapper.get('h2').element)

    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    // The next question has no answer yet, so Next is disabled as soon as it opens.
    await press('Next')
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 3')
    expect(buttonNamed(wrapper, 'Next').element.disabled).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('h2').element)

    await press('Previous')
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 1 of 3')
    expect(document.activeElement).toBe(wrapper.get('h2').element)
  })

  it('leaves the focus alone when the quiz opens and when the learner moved it while an answer was saving', async () => {
    const typed = itemAt(typedSession().questions, 0)
    api.startQuiz.mockResolvedValue({ ...session, questions: [typed, listeningQuestion] })
    const { wrapper } = await mountQuiz('/student/quiz/9', { attachTo: document.body })
    expect(document.activeElement).toBe(document.body)

    const save = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    await wrapper.get('#answer-1').setValue('我叫')
    const next = wrapper.get<HTMLButtonElement>('[data-testid="quiz-next"]')
    next.element.focus()
    await next.trigger('click')
    const close = wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]')
    close.element.focus()
    save.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: '我叫' })
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
    expect(document.activeElement).toBe(close.element)
  })

  it('keeps a choice pending until it is saved and permits retry after failure', async () => {
    const save = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    expect(api.saveAnswer).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="quiz-option-101"]').attributes('aria-checked')).toBe('true')

    save.reject(new Error('offline'))
    await flushPromises()
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, optionId: 102 }, 'v1')
    expect(wrapper.get('[data-testid="quiz-option-102"]').attributes('aria-checked')).toBe('true')
  })

  it('saves newer typed text after the pending text without overlapping or duplicate writes', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const first = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(first.promise)
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    await box.setValue('first text')
    await box.trigger('blur')
    await box.setValue('latest text')
    await box.trigger('blur')
    await box.trigger('blur')
    expect(api.saveAnswer).toHaveBeenCalledTimes(1)

    first.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: 'first text' })
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, answerText: 'latest text' }, 'v2')
    await box.trigger('blur')
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
  })

  it.each(['saved', 'response lost'])('keeps a cleared answer empty after an earlier write (%s)', async (outcome) => {
    api.startQuiz.mockResolvedValue(typedSession())
    const pending = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    await box.setValue('old answer')
    await box.trigger('blur')
    await box.setValue('')
    await box.trigger('blur')
    expect(api.clearAnswer).not.toHaveBeenCalled()
    if (outcome === 'saved')
      pending.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: 'old answer' })
    else pending.reject(new Error('response lost'))
    await flushPromises()

    expect(api.clearAnswer).toHaveBeenCalledExactlyOnceWith(40, 1, outcome === 'saved' ? 'v2' : 'v1')
    await box.trigger('blur')
    expect(api.clearAnswer).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="quiz-submit"]').attributes('disabled')).toBeDefined()
  })

  it('saves an edit back to the original text after a pending save succeeds but discard fails', async () => {
    api.startQuiz.mockResolvedValue({
      ...typedSession(),
      answers: [{ questionId: 1, optionId: null, answerText: 'original' }],
    })
    const save = deferred<SavedAnswerReceipt>()
    const discard = deferred<void>()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    api.discardAttempt.mockReturnValueOnce(discard.promise)
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    await box.setValue('changed')
    await box.trigger('blur')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    save.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: 'changed' })
    await flushPromises()
    discard.reject(new Error('offline'))
    await flushPromises()
    await box.setValue('original')
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, answerText: 'original' }, 'v2')
    expect(api.submitQuiz).toHaveBeenCalledExactlyOnceWith(40, [{ questionId: 1, answerText: 'original' }])
  })

  it('locks the typed answer while flushing its last edit and submitting', async () => {
    api.startQuiz.mockResolvedValue({
      ...typedSession(),
      answers: [{ questionId: 1, optionId: null, answerText: 'saved' }],
    })
    const save = deferred<SavedAnswerReceipt>()
    const submit = deferred<QuizResult>()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    api.submitQuiz.mockReturnValueOnce(submit.promise)
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    await box.setValue('final edit')
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    expect(box.attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="focus-close"]').attributes('disabled')).toBeDefined()
    expect(api.submitQuiz).not.toHaveBeenCalled()
    save.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: 'final edit' })
    await flushPromises()
    expect(api.submitQuiz).toHaveBeenCalledOnce()
    expect(box.attributes('disabled')).toBeDefined()
    submit.resolve(result)
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
  })

  it('keeps a typed question open when saving before Next fails and allows the same text to be retried', async () => {
    api.startQuiz.mockResolvedValue({
      ...typedSession(),
      questions: [...typedSession().questions, listeningQuestion],
    })
    const { wrapper } = await mountQuiz()
    await wrapper.get('#answer-1').setValue('first answer')
    api.saveAnswer.mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 1 of 2')
    expect(wrapper.text()).toContain('This answer could not be saved')
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
  })

  it('flushes restored and edited typed answers before submitting a mixed quiz', async () => {
    const typed = typedSession().questions[0]!
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [{ ...typed, id: 8 }, listeningQuestion, { ...typed, id: 3 }],
      answers: [
        { questionId: 8, optionId: null, answerText: '  first  ' },
        { questionId: 2, optionId: 201, answerText: 'old option label' },
        { questionId: 3, optionId: null, answerText: '  last  ' },
      ],
    })
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Previous').trigger('click')
    await wrapper.get('#answer-8').setValue('edited first')
    const pending = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(pending.promise)
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 1 of 3')
    pending.resolve({ updatedAt: 'v2', questionId: 8, optionId: null, answerText: 'edited first' })
    await flushPromises()
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(api.saveAnswer.mock.calls).toEqual([
      [40, { questionId: 8, answerText: 'first' }, 'v1'],
      [40, { questionId: 8, answerText: 'edited first' }, 'v2'],
      [40, { questionId: 3, answerText: 'last' }, 'v2'],
    ])
    expect(api.submitQuiz).toHaveBeenCalledExactlyOnceWith(40, [
      { questionId: 8, answerText: 'edited first' },
      { questionId: 2, optionId: 201 },
      { questionId: 3, answerText: 'last' },
    ])
  })

  it('waits for a debounced edit and retries the saved draft if that request fails', async () => {
    api.startQuiz.mockResolvedValue({
      ...typedSession(),
      answers: [{ questionId: 1, optionId: null, answerText: 'old' }],
    })
    const pending = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountQuiz()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await wrapper.get('#answer-1').setValue('new')
    await vi.advanceTimersByTimeAsync(700)
    const submit = wrapper.get<HTMLButtonElement>('[data-testid="quiz-submit"]')
    await submit.trigger('click')
    expect(submit.element.disabled).toBe(true)
    expect(api.submitQuiz).not.toHaveBeenCalled()
    pending.reject(new Error('offline'))
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledTimes(1)
    expect(api.submitQuiz).not.toHaveBeenCalled()
    expect(submit.element.disabled).toBe(false)
    await submit.trigger('click')
    await flushPromises()
    expect(api.saveAnswer.mock.calls).toEqual([
      [40, { questionId: 1, answerText: 'new' }, 'v1'],
      [40, { questionId: 1, answerText: 'new' }, 'v1'],
    ])
    expect(api.submitQuiz).toHaveBeenCalledExactlyOnceWith(40, [{ questionId: 1, answerText: 'new' }])
  })

  it('advances on the first click of Next even when blurring the typed box starts saving it', async () => {
    api.startQuiz.mockResolvedValue({
      ...typedSession(),
      questions: [...typedSession().questions, listeningQuestion],
    })
    const pending = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountQuiz()

    const box = wrapper.get('#answer-1')
    await box.setValue('ni hao')
    await box.trigger('blur')
    const next = wrapper.get<HTMLButtonElement>('[data-testid="quiz-next"]')
    expect(next.element.disabled).toBe(false)
    await next.trigger('click')

    pending.resolve({ updatedAt: 'v2', questionId: 1, optionId: null, answerText: 'ni hao' })
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
  })

  it('keeps Submit enabled on a brand-new typed answer after a debounced save fails, and retries on submit', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const pending = deferred<SavedAnswerReceipt>()
    api.saveAnswer.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountQuiz()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await wrapper.get('#answer-1').setValue('ni hao')
    await vi.advanceTimersByTimeAsync(700)
    pending.reject(new Error('offline'))
    await flushPromises()

    const submit = wrapper.get<HTMLButtonElement>('[data-testid="quiz-submit"]')
    expect(submit.element.disabled).toBe(false)
    await submit.trigger('click')
    await flushPromises()

    expect(api.saveAnswer.mock.calls).toEqual([
      [40, { questionId: 1, answerText: 'ni hao' }, 'v1'],
      [40, { questionId: 1, answerText: 'ni hao' }, 'v1'],
    ])
    expect(api.submitQuiz).toHaveBeenCalledExactlyOnceWith(40, [{ questionId: 1, answerText: 'ni hao' }])
  })

  it('reloads cleanly when navigating to another quiz while mounted', async () => {
    api.startQuiz
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ ...session, attemptId: 41, quiz: { ...intro, id: 10 } })
    const { wrapper, router } = await mountQuiz('/student/quiz/9')

    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Next').trigger('click')
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')

    await router.push('/student/quiz/10')
    await flushPromises()

    expect(api.startQuiz).toHaveBeenNthCalledWith(1, 9)
    expect(api.startQuiz).toHaveBeenNthCalledWith(2, 10)
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 1 of 2')
  })

  it('leads a learner who left the class to Find classes instead of trying again', async () => {
    api.startQuiz.mockRejectedValueOnce(apiStatusError(409, 'Join this class to open its lessons.'))
    const { wrapper } = await mountQuiz()
    expect(wrapper.find('.state-panel button').exists()).toBe(false)
    expect(wrapper.get('.state-panel a').attributes('href')).toBe('/student/classes/find')
  })

  it('says in the footer when the quiz could not be submitted, and submits again from there', async () => {
    api.startQuiz.mockResolvedValue(answeredSession())
    api.submitQuiz.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result)
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('.focus-footer [data-testid="quiz-submit-error"]').text()).toBe(
      'Couldn’t submit. Your answers are kept. Try again.',
    )
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.text()).toContain('提交失败。你的答案已保留，请再试一次。')
    expect(api.submitQuiz).toHaveBeenCalledOnce()
    i18n.global.locale.value = 'en'
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.get('[data-testid="quiz-option-101"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-testid="quiz-submit"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(api.submitQuiz).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
  })

  it('keeps the submitted options fixed while the result is pending', async () => {
    api.startQuiz.mockResolvedValue(answeredSession())
    api.submitQuiz.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    expect(api.saveAnswer).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="quiz-option-101"]').attributes('aria-checked')).toBe('true')
  })

  it.each([
    ['open', 'confirmed'],
    ['open', 'lost'],
    ['discard', 'confirmed'],
    ['discard', 'lost'],
  ] as const)(
    'refreshes the lesson when the previous quiz finishes %s after leaving (%s response)',
    async (action, response) => {
      const pending = deferred<void>()
      if (action === 'open') api.startQuiz.mockReturnValueOnce(pending.promise.then(() => session))
      else api.discardAttempt.mockReturnValueOnce(pending.promise)
      const { wrapper } = await mountQuiz()
      if (action === 'discard') {
        await wrapper.get('[data-testid="focus-close"]').trigger('click')
        await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      }
      wrapper.unmount()
      const reload = vi.fn()
      withSetup(() => onDataChange(['study'], reload))
      if (response === 'confirmed') pending.resolve()
      else pending.reject(new Error('Response lost'))
      await flushPromises()
      expect(reload).toHaveBeenCalledOnce()
    },
  )

  it.each(['confirmed', 'lost'])(
    'refreshes the next page without navigating when a submitted result arrives late (%s response)',
    async (response) => {
      api.startQuiz.mockResolvedValue(answeredSession())
      const submit = deferred<QuizResult>()
      api.submitQuiz.mockReturnValueOnce(submit.promise)
      const { wrapper, router } = await mountQuiz()
      await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
      await flushPromises()
      wrapper.unmount()
      await router.push('/student/classes/7/lessons/11')
      const reload = vi.fn()
      withSetup(() => onDataChange(['study'], reload))
      if (response === 'confirmed') submit.resolve(result)
      else submit.reject(new Error('Response lost'))
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/student/classes/7/lessons/11')
      expect(reload).toHaveBeenCalledOnce()
    },
  )

  it('keeps the newer attempt result when an earlier result finishes last', async () => {
    const earlier = deferred<QuizResult>()
    api.quizResult.mockReturnValueOnce(earlier.promise).mockResolvedValueOnce({
      ...result,
      attemptId: 41,
      correctCount: 2,
      wrongCount: 0,
      percent: 100,
      bestPercent: 100,
      bestCorrect: 2,
      bestTotal: 2,
      questions: result.questions.map((question) => ({
        ...question,
        yourAnswer: question.correctAnswer,
        correct: true,
        optionFeedback: null,
      })),
    })
    const { wrapper, router } = await mountQuiz('/student/quiz/9?attempt=40')
    await router.replace({ query: { attempt: '41' } })
    await flushPromises()
    earlier.resolve(result)
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-result"]').text()).toContain('You scored 2 out of 2')
    expect(router.currentRoute.value.query.attempt).toBe('41')
  })

  it('keeps a requested result when starting the previous attempt completes late', async () => {
    const opening = deferred<QuizSession>()
    api.startQuiz.mockReturnValueOnce(opening.promise)
    api.quizResult.mockResolvedValue(result)
    const { wrapper, router } = await mountQuiz()
    await router.replace({ query: { attempt: '40' } })
    await flushPromises()
    opening.resolve(session)
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
    expect(router.currentRoute.value.query.attempt).toBe('40')
  })

  it.each(['offline', 'another result'])('retries only the requested result after %s', async (failure) => {
    if (failure === 'offline') api.quizResult.mockRejectedValueOnce(new Error('offline'))
    else api.quizResult.mockResolvedValueOnce({ ...result, attemptId: 41 })
    api.quizResult.mockResolvedValueOnce(result)
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.startQuiz).not.toHaveBeenCalled()
    expect(api.quizResult).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
  })

  it('retains the result and offers retake again when opening a retake fails', async () => {
    api.quizResult.mockResolvedValue(result)
    api.startQuiz.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(session)
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40')
    await buttonNamed(wrapper, 'Retake quiz').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
    await buttonNamed(wrapper, 'Retake quiz').trigger('click')
    await flushPromises()
    expect(api.startQuiz).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="quiz-option-101"]').exists()).toBe(true)
  })

  it.each([
    [LESSON_ARCHIVED, { available: false }],
    [CLASS_ARCHIVED, { archived: true }],
  ])('offers neither a retake nor an activity once a retake is refused: %s', async (message, change) => {
    api.quizResult.mockResolvedValue(result)
    api.startQuiz.mockRejectedValue(apiStatusError(409, message))
    const { wrapper } = await mountQuiz('/student/quiz/9?attempt=40', { attachTo: document.body })
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Continue: Match the Answers')
    api.lesson.mockResolvedValue(lesson(change))
    const retake = buttonNamed(wrapper, 'Retake quiz')
    retake.element.focus()
    await retake.trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(message)
    expect(wrapper.text()).not.toContain('Retake quiz')
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Open lesson')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="quiz-result"] h1').element)
  })

  it('keeps the reload action for an answer conflict through audio failure and retry', async () => {
    const play = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    api.saveAnswer.mockRejectedValueOnce({ response: { status: 409 } })
    const { wrapper } = await mountListeningQuiz(play)
    await wrapper.get('[data-testid="quiz-option-201"]').trigger('click')
    await flushPromises()
    const reload = '[data-testid="quiz-reload"]'
    expect(wrapper.find(reload).exists()).toBe(true)
    const audio = buttonNamed(wrapper, 'Play audio')
    await audio.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('The audio could not be played.')
    expect(wrapper.find(reload).exists()).toBe(true)
    await audio.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('The audio could not be played.')
    api.attemptState.mockResolvedValue(result)
    await wrapper.get(reload).trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
  })

  it('reports only a clip that failed, not one stopped before it started', async () => {
    const failPlay: ((reason: unknown) => void)[] = []
    const { wrapper } = await mountListeningQuiz(() => {
      const played = deferred<void>()
      failPlay.push(played.reject)
      return played.promise
    })

    // Played again while the first clip still loads: the browser rejects the first one's play() as aborted.
    await buttonNamed(wrapper, 'Play audio').trigger('click')
    await buttonNamed(wrapper, 'Play audio').trigger('click')
    failPlay[0]!(new DOMException('The play() request was interrupted by a call to pause().', 'AbortError'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('The audio could not be played.')

    failPlay[1]!(new DOMException('No supported source was found.', 'NotSupportedError'))
    await flushPromises()
    expect(wrapper.text()).toContain('The audio could not be played.')
  })

  it('reports a decoding error after playback starts and detaches the old clip on retry', async () => {
    const clips: HTMLAudioElement[] = []
    const { wrapper } = await mountListeningQuiz(async function (this: HTMLAudioElement) {
      clips.push(this)
    })
    const play = buttonNamed(wrapper, 'Play audio')
    await play.trigger('click')
    const first = itemAt(clips, 0)
    first.onerror?.(new Event('error'))
    await flushPromises()
    expect(wrapper.text()).toContain('The audio could not be played.')
    await play.trigger('click')
    expect(first.onerror).toBeNull()
    expect(wrapper.text()).not.toContain('The audio could not be played.')
  })

  it('can retry audio after the browser refuses playback synchronously', async () => {
    const play = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new DOMException('Not supported', 'NotSupportedError')
      })
      .mockResolvedValue(undefined)
    const { wrapper } = await mountListeningQuiz(play)
    const button = buttonNamed(wrapper, 'Play audio')
    await button.trigger('click')
    expect(wrapper.text()).toContain('The audio could not be played.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.text()).toContain('Audio tidak dapat dimainkan.')
    await button.trigger('click')
    await flushPromises()
    expect(play).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('Audio tidak dapat dimainkan.')
  })

  it('stops the recording on the next question and ignores its delayed playback failure', async () => {
    const playback = deferred<void>()
    const pause = vi.fn()
    vi.stubGlobal(
      'Audio',
      class {
        play = () => playback.promise
        pause = pause
      },
    )
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [{ ...choiceQuestion, audioUrl: 'https://example.com/hello.mp3' }, listeningQuestion],
    })
    const { wrapper } = await mountQuiz()
    await buttonNamed(wrapper, 'Play audio').trigger('click')
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')

    expect(pause).toHaveBeenCalledOnce()
    playback.reject(new Error('playback interrupted'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('The audio could not be played.')
  })

  it('names the picture of a word-and-picture question for screen readers', async () => {
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [{ ...choiceQuestion, type: 'MATCH_WORD_IMAGE', imageUrl: '/files/apple.png' }],
    })
    const { wrapper } = await mountQuiz()

    expect(wrapper.get('img.class-quiz-image').attributes('alt')).toBe('Picture for this question')
  })

  it('retries a failed question picture in place and preserves the selected answer', async () => {
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [
        { ...choiceQuestion, type: 'MATCH_WORD_IMAGE', imageUrl: '/files/first.png' },
        { ...listeningQuestion, type: 'MATCH_WORD_IMAGE', imageUrl: '/files/second.png' },
      ],
    })
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
    await flushPromises()
    const first = wrapper.get('img.class-quiz-image')
    await first.trigger('error')
    expect(wrapper.get('[role="alert"]').text()).toContain('The question picture could not be loaded.')
    await buttonNamed(wrapper.get('[role="alert"]'), 'Try again').trigger('click')
    const reloaded = wrapper.get('img.class-quiz-image')
    expect(reloaded.element).not.toBe(first.element)
    expect(reloaded.attributes('src')).toBe('/files/first.png')
    expect(wrapper.get('[data-testid="quiz-option-102"]').attributes('aria-checked')).toBe('true')
    await reloaded.trigger('error')
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('img.class-quiz-image').attributes('src')).toBe('/files/second.png')
    expect(api.startQuiz).toHaveBeenCalledOnce()
    expect(api.saveAnswer).toHaveBeenCalledOnce()
    expect(api.submitQuiz).not.toHaveBeenCalled()
  })

  it('says so and takes the answer back when it cannot be saved', async () => {
    api.saveAnswer.mockRejectedValue(new Error('nope'))
    const { wrapper } = await mountQuiz()

    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('This answer could not be saved. Try again.')
    expect(wrapper.get('[data-testid="quiz-option-101"]').attributes('aria-checked')).toBe('false')
    expect(api.submitQuiz).not.toHaveBeenCalled()

    api.saveAnswer.mockResolvedValue({ updatedAt: 'v2', questionId: 1, optionId: 101, answerText: null })
    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('This answer could not be saved. Try again.')
  })

  it('saves and submits the same visible text, ignoring pasted controls without changing tones or spaces', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    const submit = wrapper.get<HTMLButtonElement>('[data-testid="quiz-submit"]')

    await box.setValue('\u200B \u2060')
    await box.trigger('blur')
    await flushPromises()
    expect(submit.element.disabled).toBe(true)
    expect(api.saveAnswer).not.toHaveBeenCalled()
    expect(api.clearAnswer).not.toHaveBeenCalled()

    await box.setValue('\u200B  nǐ\u2060 hǎo  \u200B')
    await submit.trigger('click')
    await flushPromises()
    const answer = { questionId: 1, answerText: 'nǐ hǎo' }
    expect(api.saveAnswer).toHaveBeenCalledExactlyOnceWith(40, answer, 'v1')
    expect(api.submitQuiz).toHaveBeenCalledExactlyOnceWith(40, [answer])
  })

  it.each([
    ['another question', { questionId: 2 }],
    ['another option', { optionId: 102 }],
    ['no version', { updatedAt: '  ' }],
  ])('keeps the previous version when the receipt of a choice names %s', async (_, wrong) => {
    api.saveAnswer.mockResolvedValueOnce({ questionId: 1, optionId: 101, answerText: null, updatedAt: 'v2', ...wrong })
    const { wrapper } = await mountQuiz()
    const choice = wrapper.get('[data-testid="quiz-option-101"]')
    await choice.trigger('click')
    await flushPromises()

    expect(choice.attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).toContain('This answer could not be saved.')
    await choice.trigger('click')
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, optionId: 101 }, 'v1')
    expect(choice.attributes('aria-checked')).toBe('true')
  })

  it.each([
    ['another answer', { questionId: 2, optionId: 201, answerText: null }],
    ['a replaced question', { questionId: 3, optionId: null, answerText: null }],
  ] as const)('retains the old discard version when a repeated choice reveals %s', async (_, other) => {
    const answer = { questionId: 1, optionId: 101, answerText: null }
    api.saveAnswer.mockResolvedValueOnce({ ...answer, updatedAt: 'v3', replayState: [answer, other] })
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('This quiz or your saved answers changed. Reload to review them.')
    expect(wrapper.find('[data-testid="quiz-reload"]').exists()).toBe(true)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(api.discardAttempt).toHaveBeenCalledWith(40, 'v1')
  })

  it('accepts a repeated save when the questions and every other answer still match', async () => {
    const answer = { questionId: 1, optionId: 101, answerText: null }
    const blank = { questionId: 2, optionId: null, answerText: null }
    api.saveAnswer.mockResolvedValueOnce({ ...answer, updatedAt: 'v2', replayState: [answer, blank] })
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await wrapper.get('[data-testid="quiz-option-201"]').trigger('click')
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 2, optionId: 201 }, 'v2')
  })

  it('keeps a clear unconfirmed when another tab also cleared a different question', async () => {
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [...typedSession().questions, listeningQuestion],
      answers: [
        { questionId: 1, optionId: null, answerText: 'hello' },
        { questionId: 2, optionId: 201, answerText: null },
      ],
    })
    api.clearAnswer.mockResolvedValueOnce({
      updatedAt: 'v3',
      replayState: [
        { questionId: 1, optionId: null, answerText: null },
        { questionId: 2, optionId: null, answerText: null },
      ],
    })
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    await box.setValue('')
    await box.trigger('blur')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-reload"]').exists()).toBe(true)
    expect(canUnload()).toBe(false)
  })

  it('keeps an edit unsaved when a reply acknowledges other text', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    api.saveAnswer.mockResolvedValueOnce({ questionId: 1, optionId: null, answerText: 'old', updatedAt: 'v2' })
    const { wrapper } = await mountQuiz()
    await wrapper.get('#answer-1').setValue('new')
    const submit = wrapper.get('[data-testid="quiz-submit"]')
    await submit.trigger('click')
    await flushPromises()
    expect(api.submitQuiz).not.toHaveBeenCalled()
    expect(canUnload()).toBe(false)

    await submit.trigger('click')
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenLastCalledWith(40, { questionId: 1, answerText: 'new' }, 'v1')
    expect(api.submitQuiz).toHaveBeenCalledOnce()
  })

  it('counts a typed answer only while its box holds text, and does not submit over a failed save', async () => {
    api.startQuiz.mockResolvedValue(typedSession())
    const { wrapper } = await mountQuiz()
    const box = wrapper.get('#answer-1')
    const submit = wrapper.get('[data-testid="quiz-submit"]')

    await box.setValue('ni hao')
    await box.trigger('blur')
    await flushPromises()
    expect(api.saveAnswer).toHaveBeenCalledWith(40, { questionId: 1, answerText: 'ni hao' }, 'v1')
    expect(submit.attributes('disabled')).toBeUndefined()

    await box.setValue('')
    expect(submit.attributes('disabled')).toBeDefined()

    await box.setValue('nǐ hǎo')
    api.saveAnswer.mockRejectedValueOnce(new Error('nope'))
    await submit.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('This answer could not be saved. Try again.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.text()).toContain('无法保存这个答案，请重试。')
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
    i18n.global.locale.value = 'en'
    await flushPromises()
    expect(api.submitQuiz).not.toHaveBeenCalled()
  })

  it('offers a retry when the quiz cannot be opened', async () => {
    api.startQuiz.mockRejectedValue(new Error('nope'))
    const { wrapper } = await mountQuiz()

    expect(wrapper.text()).toContain('This quiz could not be loaded')
    api.startQuiz.mockResolvedValue(session)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-option-101"]').exists()).toBe(true)
  })

  it.each([
    [404, 'Quiz was not found.', 'Quiz was not found.'],
    [409, LESSON_ARCHIVED, 'This lesson is no longer available'],
    [409, CLASS_ARCHIVED, CLASS_ARCHIVED],
  ])('leads back to Classes without a retry when the quiz is refused with %i: %s', async (status, message, shown) => {
    api.startQuiz.mockRejectedValue(apiStatusError(status, message))
    const { wrapper } = await mountQuiz()
    const panel = wrapper.get('.state-panel')
    expect(panel.text()).toContain(shown)
    expect(panel.find('button').exists()).toBe(false)
    expect(panel.get('a').text()).toBe('Classes')
    expect(panel.get('a').attributes('href')).toBe('/student/classes')
  })

  it('clears the discarded attempt and does not override a concurrent navigation when leaving finishes', async () => {
    const discard = deferred<void>()
    const nav = deferred<void>()
    api.discardAttempt.mockReturnValueOnce(discard.promise)
    const { wrapper, router } = await mountQuiz()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    router.beforeResolve((to) => (to.name === 'student-classes' ? nav.promise : true))
    const pendingNav = router.push({ name: 'student-classes' })
    await flushPromises()

    discard.resolve()
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-option-101"]').exists()).toBe(false)
    nav.resolve()
    await pendingNav

    expect(router.currentRoute.value.name).toBe('student-classes')
  })

  it.each(['choose', 'type', 'submit', 'hint', 'reload'])(
    'closes an attempt that was discarded in another tab when the learner goes to %s',
    async (action) => {
      const { wrapper, router } = await mountRefused(action, apiStatusError(404, 'Quiz attempt was not found.'))

      const discarded = wrapper.get('[data-testid="quiz-discarded"]')
      expect(discarded.text()).toContain('Attempt discarded')
      expect(discarded.text()).toContain('Your answers in this attempt were not saved.')
      expect(discarded.get('a').attributes('href')).toBe('/student/classes/7/lessons/11')
      expect(wrapper.text()).not.toContain('Quiz attempt was not found.')

      // Nothing is left to save, so × goes straight to the lesson.
      await wrapper.get('[data-testid="focus-close"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('student-class-lesson')
    },
  )

  it.each(['choose', 'type', 'submit', 'hint', 'reload', 'discard'])(
    'closes an attempt whose lesson was archived when the learner goes to %s, and leads on to its class',
    async (action) => {
      const { wrapper, router } = await mountRefused(action, apiStatusError(409, LESSON_ARCHIVED))

      const panel = wrapper.get('.state-panel')
      expect(panel.get('h2').text()).toBe('This lesson is no longer available')
      expect(panel.text()).toContain('Your progress is kept.')
      expect(wrapper.find('[data-testid="quiz-position"]').exists()).toBe(false)
      expect(panel.find('button').exists()).toBe(false)
      expect(panel.get('a').text()).toBe('Open class')
      expect(panel.get('a').attributes('href')).toBe('/student/classes/7')

      // The answers cannot be saved any more, so × asks nothing.
      await wrapper.get('[data-testid="focus-close"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/student/classes/7/lessons/11')
    },
  )

  it('closes an attempt of an archived class and leads to its lesson, which stays readable', async () => {
    const { wrapper } = await mountRefused('choose', apiStatusError(409, CLASS_ARCHIVED))
    const panel = wrapper.get('.state-panel')
    expect(panel.text()).toContain('This quiz could not be loaded')
    expect(panel.text()).toContain(CLASS_ARCHIVED)
    expect(panel.find('button').exists()).toBe(false)
    expect(panel.get('a').text()).toBe('Open lesson')
    expect(panel.get('a').attributes('href')).toBe('/student/classes/7/lessons/11')
  })

  it('says that a quiz was updated when the reload shows it, and opens the question to answer again', async () => {
    const changed = 'This quiz or your saved answers changed. Reload to review them.'
    const answers = [
      { questionId: 1, optionId: 102, answerText: null },
      { questionId: 2, optionId: 202, answerText: null },
    ]
    api.startQuiz.mockResolvedValue({ ...session, answers })
    api.submitQuiz.mockRejectedValueOnce(apiStatusError(409, changed))
    const { wrapper } = await mountQuiz('/student/quiz/9', { attachTo: document.body })
    await wrapper.get('[data-testid="quiz-next"]').trigger('click')
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(changed)

    // The published revision has another second question, which nobody has answered yet.
    api.attemptState.mockResolvedValue({
      ...session,
      updatedAt: 'v4',
      questions: [choiceQuestion, { ...listeningQuestion, id: 3, text: 'Which reply fits?' }],
      answers: answers.slice(0, 1),
    })
    const reload = wrapper.get<HTMLButtonElement>('[data-testid="quiz-reload"]')
    reload.element.focus()
    await reload.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'This quiz was updated. Your saved answers to unchanged questions are kept.',
    )
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
    expect(document.activeElement).toBe(wrapper.get('h2').element)
    expect(document.activeElement?.textContent).toBe('Which reply fits?')

    await buttonNamed(wrapper, 'Previous').trigger('click')
    expect(wrapper.get('[data-testid="quiz-option-102"]').attributes('aria-checked')).toBe('true')
  })

  it('says that a quiz was updated when an attempt left open is resumed, and opens the question to answer again', async () => {
    api.startQuiz.mockResolvedValue({
      ...session,
      questions: [choiceQuestion, { ...listeningQuestion, id: 3, text: 'Which reply fits?' }],
      answers: [{ questionId: 1, optionId: 102, answerText: null }],
      revised: true,
    })
    const { wrapper } = await mountQuiz()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'This quiz was updated. Your saved answers to unchanged questions are kept.',
    )
    expect(wrapper.get('[data-testid="quiz-position"]').text()).toBe('Question 2 of 2')
  })

  it.each([
    [404, 'Quiz was not found.'],
    [400, 'Question does not belong to this quiz.'],
    [409, 'This quiz or your saved answers changed. Reload to review them.'],
  ])(
    'offers to read the attempt again after a refusal with %i, then the way out when that is refused',
    async (status, message) => {
      const refused = apiStatusError(status, message)
      api.saveAnswer.mockRejectedValue(refused)
      api.attemptState.mockResolvedValueOnce({ ...answeredSession(), questions: session.questions })
      api.attemptState.mockRejectedValueOnce(refused)
      const { wrapper } = await mountQuiz()
      await wrapper.get('[data-testid="quiz-option-101"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="quiz-reload"]').trigger('click')
      await flushPromises()
      // The saved answers are back and the attempt goes on.
      expect(wrapper.get('[data-testid="quiz-option-101"]').attributes('aria-checked')).toBe('true')
      expect(wrapper.find('[data-testid="quiz-reload"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)

      await wrapper.get('[data-testid="quiz-option-102"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="quiz-reload"]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('This quiz could not be loaded')
      expect(wrapper.find('[data-testid="quiz-option-101"]').exists()).toBe(false)
      expect(wrapper.get('a[href="/student/classes/7/lessons/11"]').text()).toBe('Open lesson')
      // A quiz that is gone stays gone.
      expect(wrapper.text().includes('Try again')).toBe(status !== 404)
    },
  )

  it('continues with an activity still to do when another tab finished one during the quiz', async () => {
    api.startQuiz.mockResolvedValue(answeredSession())
    const activities = lesson().activities
    api.lesson.mockResolvedValueOnce(lesson({ activities: activities.map((item) => ({ ...item, done: false })) }))
    const { wrapper } = await mountQuiz()
    const details = deferred<StudentLesson>()
    api.lesson.mockReturnValueOnce(details.promise)

    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Continue: Classmate Phrases')
    expect(wrapper.get('[data-testid="quiz-result-next"]').classes()).toContain('btn-wrap')

    details.resolve(lesson())
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Continue: Match the Answers')
  })

  it.each([403, 404, 409])('drops cached lesson actions after access is refused on refresh (%i)', async (status) => {
    api.startQuiz.mockResolvedValue(answeredSession())
    api.lesson.mockResolvedValueOnce(lesson()).mockRejectedValueOnce({ response: { status } })
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="quiz-result"] h1').text()).toContain('1 out of 2')
    expect(wrapper.text()).not.toContain('Retake quiz')
    expect(wrapper.text()).not.toContain('Finish 1 more activity')
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Open lesson')
    expect(wrapper.get('[role="alert"]').text()).toContain('This lesson could not be loaded')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Retake quiz')
    expect(api.submitQuiz).toHaveBeenCalledOnce()
  })

  it('keeps the activity link if refreshing a previously loaded lesson only failed temporarily', async () => {
    api.startQuiz.mockResolvedValue(answeredSession())
    api.lesson.mockResolvedValueOnce(lesson()).mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Continue: Match the Answers')
    expect(wrapper.text()).toContain('Finish 1 more activity')
  })

  it('drops a stale activity count when another tab finishes the lesson after submission', async () => {
    api.startQuiz.mockResolvedValue(answeredSession())
    api.lesson.mockResolvedValueOnce(lesson()).mockResolvedValueOnce(
      lesson({
        status: 'COMPLETED',
        stepsDone: 3,
        activities: lesson().activities.map((item) => ({ ...item, done: true })),
      }),
    )
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-result-next"]').text()).toBe('Open lesson')
    expect(wrapper.get('.focus-footer-note').text()).toBe('Lesson completed')
  })

  it('offers to load the lesson again when neither read of it reached the result', async () => {
    api.startQuiz.mockResolvedValue(answeredSession())
    api.lesson.mockReturnValueOnce(deferred<StudentLesson>().promise).mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountQuiz()
    await wrapper.get('[data-testid="quiz-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This lesson could not be loaded')

    api.lesson.mockResolvedValueOnce(lesson())
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Retake quiz')
  })

  it.each([
    ['attempt', { ...result, attemptId: 999 }],
    ['quiz', { ...result, quiz: { ...intro, id: 10 } }],
  ] as const)('keeps the current answers and offers retry when the score belongs to another %s', async (_, other) => {
    api.startQuiz.mockResolvedValueOnce(answeredSession())
    api.submitQuiz.mockResolvedValueOnce(other)
    const { wrapper } = await mountQuiz()
    const submit = wrapper.get<HTMLButtonElement>('[data-testid="quiz-submit"]')
    await submit.trigger('click')
    await flushPromises()

    expect(api.submitQuiz).toHaveBeenCalledWith(40, [{ questionId: 1, optionId: 101 }])
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="quiz-option-101"]').exists()).toBe(true)
    expect(submit.element.disabled).toBe(false)
    expect(wrapper.get('[data-testid="quiz-submit-error"]').text()).toContain('Try again.')
    await submit.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-result"]').exists()).toBe(true)
  })

  it('uses a fresh document to reopen the lesson when navigation after discard fails', async () => {
    const { wrapper, router } = await mountQuiz()
    vi.spyOn(router, 'push').mockRejectedValueOnce(new Error('navigation blocked'))

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    const discarded = wrapper.get('[data-testid="quiz-discarded"]')
    expect(discarded.text()).toContain('Attempt discarded')
    expect(discarded.get('a').attributes('href')).toBe('/student/classes/7/lessons/11')
    expect(wrapper.text()).not.toContain('This quiz could not be loaded')
    const link = discarded.get('a')
    let intercepted: boolean | undefined
    link.element.addEventListener('click', (event) => {
      intercepted = event.defaultPrevented
      event.preventDefault() // jsdom cannot perform the document navigation.
    })
    await link.trigger('click')
    expect(intercepted).toBe(false)
    expect(router.push).toHaveBeenCalledTimes(1)
    expect(api.discardAttempt).toHaveBeenCalledTimes(1)
  })
})
