import { computed, reactive, ref, shallowReactive, shallowRef, type ComputedRef } from 'vue'

import { studentClassesApi } from '@/api/classes'
import type { RequestFailure } from '@/composables/useResource'
import type { QuizAnswer, QuizSession, QuizWriteReceipt } from '@/types/classes'
import { quizAnswerText } from '@/utils/answerText'
import { ApiEnvelopeError, hasServerMessage } from '@/utils/apiError'
import { isTypedQuestion, lessonClosed } from '@/utils/classes'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const TYPING_SAVE_DELAY_MS = 700

/**
 * The attempt, its questions or its lesson changed since the page read them: sending the same again is refused again,
 * and reading the attempt again shows what is left of it.
 */
export function attemptOutdated(status: number | null): boolean {
  return status === 400 || status === 404 || status === 409
}

/** A discarded attempt, a closed lesson or a cancelled membership can no longer accept answers. */
export function attemptOver(reason: unknown): boolean {
  return (
    hasServerMessage(reason, SERVER_MESSAGE.QUIZ_ATTEMPT_GONE) ||
    hasServerMessage(reason, SERVER_MESSAGE.JOIN_CLASS_TO_OPEN_LESSONS) ||
    lessonClosed(reason)
  )
}

type TypedSaveResult = { ok: true } | { ok: false; failure: RequestFailure | null }

interface UseQuizAttemptOptions {
  session: QuizSession
  /** True while navigation, submission, or leaving locks answer edits. */
  locked: ComputedRef<boolean>
  /** True while the page discards the attempt or reads it again: no save may start or report meanwhile. */
  leaving: ComputedRef<boolean>
  ownsAttempt: () => boolean
  onPoke: () => void
  onClearSubmitError: () => void
  onActionError: (failure: RequestFailure | null) => void
  onSaved: (updatedAt: string) => void
  saveErrorMessage: () => string
}

/**
 * Shows a selected option immediately and requires the learner to choose again if the save is unconfirmed.
 * Typed answers save after a pause, one write at a time per question. Submitting waits for all typed answers to save.
 */
export function useQuizAttempt(options: UseQuizAttemptOptions) {
  const chosen = ref<Record<number, number>>({})
  const typed = ref<Record<number, string>>({})
  const pendingOption = shallowRef<Promise<boolean> | null>(null)
  const savingOption = computed(() => pendingOption.value !== null)
  // A failed DELETE can have succeeded. Keep the clear action available until a reply confirms it.
  const unconfirmedClear = ref<number | null>(null)
  // Only one text box is mounted. Changing questions waits for its save.
  let typingTimer: ReturnType<typeof setTimeout> | undefined
  const pendingTyped = shallowReactive(new Map<number, { text: string; promise: Promise<TypedSaveResult> }>())

  const { session } = options
  let version = session.updatedAt
  function acknowledge(change: QuizWriteReceipt, questionId: number, answerText: string | null): void {
    if (!options.ownsAttempt()) return
    if (typeof change.updatedAt !== 'string' || !change.updatedAt.trim()) throw new Error('Missing quiz version.')
    // An identical retry can also match another tab's choice. Never adopt a version that would allow
    // discarding unseen edits. Compare the text sent, even if the learner has typed more since then.
    const replay = change.replayState
    if (replay) {
      const matches =
        replay.length === session.questions.length &&
        session.questions.every(({ id }, index) => {
          const saved = replay[index]
          const text = id === questionId ? answerText : savedTyped[id] || null
          return saved?.questionId === id && saved.optionId === (chosen.value[id] ?? null) && saved.answerText === text
        })
      if (!matches) throw new ApiEnvelopeError(SERVER_MESSAGE.QUIZ_ATTEMPT_CHANGED, 409)
    }
    version = change.updatedAt
    options.onSaved(version)
  }

  async function saveAnswer(answer: QuizAnswer): Promise<void> {
    const saved = await studentClassesApi.saveAnswer(session.attemptId, answer, version)
    if (
      saved.questionId !== answer.questionId ||
      saved.optionId !== (answer.optionId ?? null) ||
      saved.answerText !== (answer.answerText ?? null)
    ) {
      throw new Error('The saved quiz answer did not match the request.')
    }
    acknowledge(saved, answer.questionId, saved.answerText)
  }

  const textOf = (id: number) => quizAnswerText(typed.value[id] ?? '')
  const typedQuestionIds = new Set(
    session.questions.filter((item) => isTypedQuestion(item.type)).map((item) => item.id),
  )
  for (const answer of session.answers) {
    if (answer.optionId !== null) chosen.value[answer.questionId] = answer.optionId
    if (answer.answerText !== null && typedQuestionIds.has(answer.questionId))
      typed.value[answer.questionId] = answer.answerText
  }
  const savedTyped = reactive<Record<number, string>>({})
  for (const id of typedQuestionIds) savedTyped[id] = typed.value[id] ?? ''
  const hasUnsaved = computed(
    () =>
      savingOption.value ||
      unconfirmedClear.value !== null ||
      pendingTyped.size > 0 ||
      [...typedQuestionIds].some((id) => textOf(id) !== savedTyped[id]),
  )

  /** A typed answer counts while its box holds text; Submit flushes any unsaved draft before grading. */
  function isAnswered(questionId: number): boolean {
    return chosen.value[questionId] !== undefined || Boolean(textOf(questionId))
  }

  const answeredCount = computed(() => session.questions.filter((item) => isAnswered(item.id)).length)
  const remaining = computed(() => session.questions.length - answeredCount.value)

  function stopTypingTimer(): void {
    clearTimeout(typingTimer)
  }

  const canPersist = (): boolean => options.ownsAttempt() && !options.leaving.value

  async function choose(questionId: number, optionId: number | null): Promise<void> {
    if (savingOption.value || options.locked.value || !canPersist()) return
    if (
      chosen.value[questionId] === optionId ||
      (optionId === null && chosen.value[questionId] === undefined && unconfirmedClear.value !== questionId)
    )
      return
    options.onActionError(null)
    options.onClearSubmitError()
    unconfirmedClear.value = optionId === null ? questionId : null
    if (optionId === null) delete chosen.value[questionId]
    else chosen.value[questionId] = optionId
    pendingOption.value = persistOption(questionId, optionId)
    try {
      await pendingOption.value
    } finally {
      pendingOption.value = null
    }
  }

  async function persistOption(questionId: number, optionId: number | null): Promise<boolean> {
    try {
      if (optionId === null) {
        acknowledge(await studentClassesApi.clearAnswer(session.attemptId, questionId, version), questionId, null)
        unconfirmedClear.value = null
      } else await saveAnswer({ questionId, optionId })
      return canPersist()
    } catch (reason) {
      if (!options.ownsAttempt()) return false
      // The server may have saved the new choice. Require an acknowledged choice before grading.
      delete chosen.value[questionId]
      if (!options.leaving.value) {
        options.onActionError({ reason, fallback: options.saveErrorMessage })
      }
      return false
    }
  }

  function typeAnswer(questionId: number, value: string): void {
    if (options.locked.value || !canPersist()) return
    options.onClearSubmitError()
    typed.value[questionId] = value
    options.onPoke()
    stopTypingTimer()
    typingTimer = setTimeout(() => void saveTyped(questionId), TYPING_SAVE_DELAY_MS)
  }

  async function persistTyped(questionId: number, value: string): Promise<TypedSaveResult> {
    try {
      if (value) await saveAnswer({ questionId, answerText: value })
      else acknowledge(await studentClassesApi.clearAnswer(session.attemptId, questionId, version), questionId, null)
      // A concurrent discard may fail. Keep the acknowledged value for the resumed attempt.
      savedTyped[questionId] = value
      if (!canPersist()) return { ok: false, failure: null }
      // The last failure stands while the text is tried again: leaving meanwhile must say that it is not saved.
      options.onActionError(null)
      return { ok: true }
    } catch (reason) {
      if (!options.ownsAttempt()) return { ok: false, failure: null }
      // The server may have committed the write before the response was lost.
      delete savedTyped[questionId]
      if (options.leaving.value) return { ok: false, failure: null }
      const failure = { reason, fallback: options.saveErrorMessage }
      options.onActionError(failure)
      return { ok: false, failure }
    }
  }

  async function saveTyped(questionId: number): Promise<TypedSaveResult> {
    stopTypingTimer()
    if (!canPersist()) return { ok: false, failure: null }
    // Blur, navigation, and debounce may ask to save the same question; serialize them and re-read latest text.
    while (pendingTyped.has(questionId)) {
      const active = pendingTyped.get(questionId)!
      const result = await active.promise
      if (!canPersist()) return { ok: false, failure: null }
      if (!result.ok && textOf(questionId) === active.text) return result
    }
    const value = textOf(questionId)
    if (value === savedTyped[questionId]) return { ok: true }
    const entry = { text: value, promise: persistTyped(questionId, value) }
    pendingTyped.set(questionId, entry)
    try {
      return await entry.promise
    } finally {
      pendingTyped.delete(questionId)
    }
  }

  /** Flushes each typed answer in quiz order, including restored drafts. Choices were saved when selected. */
  async function flushTypedAnswers(): Promise<TypedSaveResult> {
    for (const id of typedQuestionIds) {
      const result = await saveTyped(id)
      if (!result.ok) return result
    }
    return { ok: true }
  }

  async function saveForLater(): Promise<boolean> {
    if (pendingOption.value && !(await pendingOption.value)) return false
    if (unconfirmedClear.value !== null && !(await persistOption(unconfirmedClear.value, null))) return false
    return (await flushTypedAnswers()).ok && !hasUnsaved.value && canPersist()
  }

  /** Compare the answers shown in this tab with the saved attempt under the server's submit lock. */
  function expectedAnswers(): QuizAnswer[] {
    return session.questions.map(({ id: questionId }) =>
      typedQuestionIds.has(questionId)
        ? { questionId, answerText: textOf(questionId) }
        : { questionId, optionId: chosen.value[questionId]! },
    )
  }

  return {
    chosen,
    hasUnsaved,
    saveForLater,
    expectedAnswers,
    typed,
    savingOption,
    unconfirmedClear,
    isAnswered,
    answeredCount,
    remaining,
    stopTypingTimer,
    choose,
    typeAnswer,
    saveTyped,
    flushTypedAnswers,
  }
}
