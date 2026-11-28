import { computed, ref, type ComputedRef } from 'vue'

import { studentClassesApi } from '@/api/classes'
import type { QuizSession } from '@/types/classes'
import { resolveApiError } from '@/utils/apiError'
import { isTypedQuestion } from '@/utils/classes'

const TYPING_SAVE_DELAY_MS = 700

export type TypedSaveResult = { ok: true } | { ok: false; error: string | null }

interface UseQuizAttemptOptions {
  session: QuizSession
  /** True while navigation, submission, or leaving locks answer edits. */
  locked: ComputedRef<boolean>
  /** True while discarding the attempt on leave; prevents in-flight saves from racing with discard. */
  leaving: ComputedRef<boolean>
  ownsAttempt: () => boolean
  onPoke: () => void
  onClearSubmitError: () => void
  onActionError: (message: string | null) => void
  saveErrorMessage: () => string
}

/**
 * Shows a selected option immediately and requires the learner to choose again if the save is unconfirmed.
 * Typed answers save after a pause, one write at a time per question. Submitting waits for all typed answers to save.
 */
export function useQuizAttempt(options: UseQuizAttemptOptions) {
  const chosen = ref<Record<number, number>>({})
  const typed = ref<Record<number, string>>({})
  const savingOption = ref(false)
  const typingTimers = new Map<number, ReturnType<typeof setTimeout>>()
  const pendingTyped = new Map<number, { text: string; promise: Promise<TypedSaveResult> }>()

  const { session } = options
  const typedQuestionIds = new Set(
    session.questions.filter((item) => isTypedQuestion(item.type)).map((item) => item.id),
  )
  for (const answer of session.answers) {
    if (answer.optionId !== null) chosen.value[answer.questionId] = answer.optionId
    if (answer.answerText !== null && typedQuestionIds.has(answer.questionId))
      typed.value[answer.questionId] = answer.answerText
  }
  const savedTyped: Record<number, string> = {}
  for (const id of typedQuestionIds) savedTyped[id] = typed.value[id] ?? ''

  /** A typed answer counts while its box holds text; Submit flushes any unsaved draft before grading. */
  function isAnswered(questionId: number): boolean {
    return chosen.value[questionId] !== undefined || Boolean(typed.value[questionId]?.trim())
  }

  const answeredCount = computed(() => session.questions.filter((item) => isAnswered(item.id)).length)
  const remaining = computed(() => session.questions.length - answeredCount.value)

  function stopTimers(): void {
    typingTimers.forEach((timer) => clearTimeout(timer))
    typingTimers.clear()
  }

  const canPersist = (): boolean => options.ownsAttempt() && !options.leaving.value

  async function choose(questionId: number, optionId: number): Promise<void> {
    if (savingOption.value || options.locked.value || !canPersist()) return
    if (chosen.value[questionId] === optionId) return
    options.onActionError(null)
    options.onClearSubmitError()
    chosen.value[questionId] = optionId
    savingOption.value = true
    try {
      await studentClassesApi.saveAnswer(session.attemptId, { questionId, optionId })
    } catch (reason) {
      if (!options.ownsAttempt()) return
      // The server may have saved the new choice. Require an acknowledged choice before grading.
      delete chosen.value[questionId]
      if (!options.leaving.value) {
        options.onActionError(resolveApiError(reason, options.saveErrorMessage()))
      }
    } finally {
      if (options.ownsAttempt()) savingOption.value = false
    }
  }

  function typeAnswer(questionId: number, value: string): void {
    if (options.locked.value || !canPersist()) return
    options.onClearSubmitError()
    typed.value = { ...typed.value, [questionId]: value }
    options.onPoke()
    clearTimeout(typingTimers.get(questionId))
    typingTimers.set(
      questionId,
      setTimeout(() => void saveTyped(questionId), TYPING_SAVE_DELAY_MS),
    )
  }

  async function persistTyped(questionId: number, value: string): Promise<TypedSaveResult> {
    if (!canPersist()) return { ok: false, error: null }
    options.onActionError(null)
    try {
      if (value) await studentClassesApi.saveAnswer(session.attemptId, { questionId, answerText: value })
      else await studentClassesApi.clearAnswer(session.attemptId, questionId)
      if (!canPersist()) return { ok: false, error: null }
      savedTyped[questionId] = value
      return { ok: true }
    } catch (reason) {
      let error: string | null = null
      if (options.ownsAttempt()) {
        // The server may have committed the write before the response was lost.
        delete savedTyped[questionId]
        if (!options.leaving.value) {
          error = resolveApiError(reason, options.saveErrorMessage())
          options.onActionError(error)
        }
      }
      return { ok: false, error }
    }
  }

  /** Saves what the box holds if it changed; returns `{ ok: false, error }` when that save failed. */
  async function saveTyped(questionId: number): Promise<TypedSaveResult> {
    clearTimeout(typingTimers.get(questionId))
    typingTimers.delete(questionId)
    if (!canPersist()) return { ok: false, error: null }
    // Blur, navigation, and debounce may ask to save the same question; serialize them and re-read latest text.
    while (pendingTyped.has(questionId)) {
      const active = pendingTyped.get(questionId)!
      const result = await active.promise
      if (!canPersist()) return { ok: false, error: null }
      if (!result.ok && (typed.value[questionId] ?? '').trim() === active.text) return result
    }
    const value = (typed.value[questionId] ?? '').trim()
    if (value === savedTyped[questionId]) return { ok: true }
    const entry = { text: value, promise: persistTyped(questionId, value) }
    pendingTyped.set(questionId, entry)
    try {
      return await entry.promise
    } finally {
      if (pendingTyped.get(questionId) === entry) pendingTyped.delete(questionId)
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

  return {
    chosen,
    typed,
    savingOption,
    isAnswered,
    answeredCount,
    remaining,
    stopTimers,
    choose,
    typeAnswer,
    saveTyped,
    flushTypedAnswers,
  }
}
