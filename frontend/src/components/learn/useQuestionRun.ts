import { computed, ref, shallowRef, watch, type Ref } from 'vue'

import { notifyDataChanged } from '@/composables/dataChanges'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { AnswerCheck, HintStep, QuestionAnswer, QuestionView } from '@/types/learn'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { useAnswerKeys } from '@/utils/questionShortcut'

import { useStuckHint } from './practice/useStuckHint'

interface QuestionRunOptions<TResult> {
  questions: Readonly<Ref<readonly QuestionView[]>>
  grade: (answer: QuestionAnswer) => Promise<AnswerCheck>
  /** Lessons record misses immediately. Revision only writes when the whole review finishes. */
  recordsMistakesOnCheck: boolean
  /** Sends every answer once the run is over. */
  saveResult: (answers: readonly QuestionAnswer[], operationId: string) => Promise<TResult>
  /** The page's, with the `learn` bundle (for the failure messages). */
  t: (key: string) => string
  onChecked?: (question: QuestionView, verdict: AnswerCheck) => void
  /** A guided lesson can offer one correction. The original miss is already recorded for Revision. */
  allowCorrection?: () => boolean
  /** Continue after the last question; by default it saves the result (`complete`). */
  onLastQuestion?: () => void | Promise<void>
  keysBlocked: () => boolean
  /** Whether the run has hints (it has by default); a question offers none once it is checked or being checked. */
  hintsAllowed?: () => boolean
  loadHint: (questionId: number, index: number) => Promise<HintStep>
}

/**
 * The server-graded questions of a Learn lesson and Revision: the question on screen and its answer, the
 * verdict after Check or Skip, the answers sent so far and the result saved at the end, the current question's hint,
 * and the keys on the document (1–9 pick an answer, Enter checks it or goes on).
 */
export function useQuestionRun<TResult>(options: QuestionRunOptions<TResult>) {
  // Answers belong to the session that opened the player, even if the user changes before Check.
  const { session, isStale } = useStaleGuard().captureSession()
  const index = ref(0)
  const answer = ref<string | null>(null)
  const check = shallowRef<AnswerCheck | null>(null)
  /** The audio of the question on screen did not play (QuestionStage's `audioFailed`). */
  const audioFailed = ref(false)
  /** The checked question was passed over without its audio, so it does not count. Playing it afterwards changes nothing. */
  const uncounted = ref(false)
  const result = shallowRef<TResult | null>(null)
  const pending = ref<'answer' | 'result' | null>(null)
  const busy = computed(() => pending.value !== null)
  const savingResult = computed(() => pending.value === 'result')
  const {
    failure,
    error: actionError,
    errorStatus: actionErrorStatus,
    errorReason: actionErrorReason,
  } = useRequestFailure()
  const completion = retryableSubmission()
  const unconfirmed = ref<'answer' | 'result' | null>(null)
  const resultUnconfirmed = computed(() => unconfirmed.value === 'result')
  let answers: QuestionAnswer[] = []
  const question = computed(() => options.questions.value[index.value] ?? null)
  const isLast = computed(() => index.value >= options.questions.value.length - 1)

  const hint = useStuckHint({
    itemKey: computed(() => (question.value ? `${index.value}:${question.value.id}` : null)),
    open: computed(() => question.value !== null && !check.value && !busy.value && (options.hintsAllowed?.() ?? true)),
    load: () => options.loadHint(question.value!.id, index.value),
  })
  watch(answer, hint.poke)

  /** Reset starts a new batch, even when the same learner replays the same questions. */
  async function send(action: QuestionAnswer | 'result'): Promise<void> {
    const current = question.value
    if (!current || busy.value || result.value !== null || isStale()) return
    const batch = answers
    const isCurrent = () => answers === batch && !isStale()
    const refreshProgress = () => notifyDataChanged('progress', session, { current: isCurrent() })
    const mayWriteProgress = action === 'result' || (options.recordsMistakesOnCheck && !action.audioFailed)
    const kind = action === 'result' ? 'result' : 'answer'
    pending.value = kind
    failure.value = null
    try {
      if (action === 'result') {
        const saved = await completion.send(batch, (key) => options.saveResult(batch, key))
        refreshProgress()
        if (!isCurrent()) return
        unconfirmed.value = null
        result.value = saved
        return
      }

      const verdict = await options.grade(action)
      if (mayWriteProgress && !verdict.correct) refreshProgress()
      if (!isCurrent()) return
      unconfirmed.value = null
      check.value = verdict
      uncounted.value = action.audioFailed === true
      answer.value = action.answer
      batch.push(action)
      options.onChecked?.(current, verdict)
    } catch (reason) {
      const uncertain = mayWriteProgress && isWriteOutcomeUnknown(reason)
      if (uncertain) refreshProgress()
      if (!isCurrent()) return
      if (uncertain) unconfirmed.value = kind
      const key =
        kind === 'answer'
          ? 'learn.checkFailed'
          : resultUnconfirmed.value
            ? 'learn.resultUnconfirmed'
            : 'learn.completeFailed'
      failure.value = { reason, fallback: () => options.t(key) }
    } finally {
      if (batch === answers) pending.value = null
    }
  }

  function submit(given: string | null): void {
    const current = question.value
    if (!current || check.value) return
    const unheard = given === null && audioFailed.value
    void send({ questionId: current.id, answer: given, ...(unheard && { audioFailed: true }) })
  }

  const correcting = ref(false)
  const canCorrect = computed(() =>
    Boolean(
      options.allowCorrection?.() &&
      !correcting.value &&
      check.value &&
      !check.value.correct &&
      answer.value !== null &&
      !uncounted.value,
    ),
  )
  const complete = () => send('result')

  async function next(): Promise<void> {
    if (busy.value || !check.value || result.value !== null) return
    if (canCorrect.value) {
      // Completion accepts one answer per question. Only the rechecked answer replaces the first one.
      answers.pop()
      showQuestion(index.value)
      correcting.value = true
      return
    }
    if (isLast.value) {
      if (options.onLastQuestion) await options.onLastQuestion()
      else await complete()
      return
    }
    showQuestion(index.value + 1)
  }

  function showQuestion(position: number): void {
    failure.value = null
    correcting.value = false
    index.value = position
    audioFailed.value = false
    uncounted.value = false
    answer.value = null
    check.value = null
  }

  /** Goes on without the answer of a review item that changed meanwhile. The answers checked before it stay. */
  function omitUnavailable(): void {
    showQuestion(index.value + 1)
  }

  function reset(): void {
    showQuestion(0)
    result.value = null
    pending.value = null
    unconfirmed.value = null
    completion.reset()
    answers = []
    hint.reset()
  }

  useAnswerKeys({
    question,
    answer,
    check,
    ruledOut: hint.ruledOut,
    blocked: () => busy.value || result.value !== null || options.keysBlocked(),
    submit,
    next,
  })

  return {
    canCorrect,
    correcting,
    index,
    answer,
    audioFailed,
    uncounted,
    check,
    result,
    busy,
    savingResult,
    resultUnconfirmed,
    actionError,
    actionErrorStatus,
    actionErrorReason,
    isStale,
    hasProgress: () =>
      correcting.value ||
      index.value > 0 ||
      check.value !== null ||
      answer.value !== null ||
      busy.value ||
      unconfirmed.value !== null,
    question,
    isLast,
    hint,
    submit,
    next,
    omitUnavailable,
    complete,
    reset,
  }
}
