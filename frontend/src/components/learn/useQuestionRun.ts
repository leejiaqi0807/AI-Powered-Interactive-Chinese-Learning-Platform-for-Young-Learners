import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { notifyProgressChanged } from '@/composables/useProgressRefresh'
import type { AnswerCheck, HintStep, QuestionAnswer, QuestionView } from '@/types/learn'
import { useRequestFailure } from '@/composables/useResource'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { useAnswerKeys } from '@/utils/questionShortcut'

import { isListeningQuestion } from './listeningQuestion'
import { useStuckHint } from './practice/useStuckHint'

interface QuestionRunOptions<TResult> {
  questions: Readonly<Ref<readonly QuestionView[]>>
  grade: (answer: QuestionAnswer, index: number) => Promise<AnswerCheck>
  /** Sends every answer once the run is over; null skips committing a result (e.g. missing lesson id). */
  saveResult: (answers: readonly QuestionAnswer[], operationId: string) => Promise<TResult | null>
  /** The page's, with the `learn` bundle (for the failure messages). */
  t: (key: string) => string
  onChecked?: (question: QuestionView, verdict: AnswerCheck) => void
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
  const session = getAuthSessionVersion()
  const sameSession = () => session === getAuthSessionVersion()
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
  const resultUnconfirmed = ref(false)
  let answers: QuestionAnswer[] = []
  const question = computed(() => options.questions.value[index.value] ?? null)
  const isLast = computed(() => index.value >= options.questions.value.length - 1)

  const hint = useStuckHint({
    itemKey: computed(() => (question.value ? `${index.value}:${question.value.id}` : null)),
    open: computed(() => question.value !== null && !check.value && !busy.value && (options.hintsAllowed?.() ?? true)),
    load: () => options.loadHint(question.value?.id ?? 0, index.value),
  })
  watch(answer, hint.poke)

  /** The batch itself identifies a run. Reset and unmount detach all of its pending replies. */
  async function send(action: QuestionAnswer | 'result'): Promise<void> {
    const current = question.value
    if (!current || busy.value || result.value !== null || !sameSession()) return
    const batch = answers
    const isCurrent = () => answers === batch && sameSession()
    pending.value = action === 'result' ? 'result' : 'answer'
    failure.value = null
    try {
      if (action === 'result') {
        const saved = await completion.send(batch, (key) => options.saveResult(batch, key))
        if (saved === null || !sameSession()) return
        notifyProgressChanged()
        if (batch === answers) {
          resultUnconfirmed.value = false
          result.value = saved
        }
      } else {
        const verdict = await options.grade(action, index.value)
        if (!isCurrent()) return
        check.value = verdict
        uncounted.value = action.audioFailed === true
        answer.value = action.answer
        batch.push(action)
        options.onChecked?.(current, verdict)
      }
    } catch (reason) {
      if (!isCurrent()) return
      if (action === 'result') resultUnconfirmed.value ||= isWriteOutcomeUnknown(reason)
      const key =
        action !== 'result'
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
    const unheard = given === null && audioFailed.value && isListeningQuestion(current)
    void send({ questionId: current.id, answer: given, ...(unheard && { audioFailed: true }) })
  }

  const complete = () => send('result')

  async function next(): Promise<void> {
    if (busy.value || !check.value || result.value !== null) return
    if (isLast.value) {
      if (options.onLastQuestion) await options.onLastQuestion()
      else await complete()
      return
    }
    advance()
  }

  function advance(): void {
    failure.value = null
    index.value += 1
    audioFailed.value = false
    uncounted.value = false
    answer.value = null
    check.value = null
  }

  /** A changed review item has no verdict. Omit it without dropping already checked answers. */
  function omitUnavailable(): void {
    if (busy.value || check.value || result.value || isLast.value || !question.value) return
    advance()
  }

  function reset(): void {
    index.value = 0
    audioFailed.value = false
    uncounted.value = false
    answer.value = null
    check.value = null
    result.value = null
    pending.value = null
    failure.value = null
    resultUnconfirmed.value = false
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

  onBeforeUnmount(() => {
    answers = []
  })

  return {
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
    sameSession,
    hasProgress: () => index.value > 0 || check.value !== null || answer.value !== null || busy.value,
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
