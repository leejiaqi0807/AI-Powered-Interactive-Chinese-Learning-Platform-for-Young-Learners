import { computed, onScopeDispose, ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { practiceApi } from '@/api/learn'
import { notifyProgressChanged } from '@/composables/useProgressRefresh'
import { useRequestFailure } from '@/composables/useResource'
import type { AnswerCheck, PracticeItemAnswer, PracticeResult, PracticeSet } from '@/types/learn'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { retryableSubmission } from '@/utils/retryableSubmission'

/**
 * The server calls of one run of a Practice set: instant checks (a wrong answer becomes a mistake) and the finished
 * run. `busy` covers both; `error` holds the last failure in the interface language (`t` is the player's, with the
 * `practice` bundle).
 */
export function usePracticeRun(set: () => PracticeSet, t: (key: string) => string) {
  const checking = retryableSubmission()
  const finishing = retryableSubmission()
  const busy = ref(false)
  const completed = ref(false)
  const locked = computed(() => busy.value || completed.value)
  const { failure, error } = useRequestFailure((reason) =>
    isWriteOutcomeUnknown(reason) ? t('practice.saveUnconfirmed') : resolveApiError(reason, t('practice.saveFailed')),
  )
  let active = true
  onScopeDispose(() => {
    active = false
  })

  function clearError(): void {
    failure.value = null
  }

  async function run<T>(call: () => Promise<T>): Promise<T | null> {
    if (locked.value || !active) return null
    busy.value = true
    clearError()
    try {
      const value = await call()
      return active ? value : null
    } catch (reason) {
      if (active) failure.value = { reason }
      return null
    } finally {
      if (active) busy.value = false
    }
  }

  /** One answer, with how sure the student was (the server counts it as a guess after a hint it gave). */
  function check(answer: PracticeItemAnswer): Promise<AnswerCheck | null> {
    const current = set()
    const session = getAuthSessionVersion()
    return run(async () => {
      const verdict = await checking.send([current.type, current.id, answer], (id) =>
        practiceApi.check(current.type, current.id, answer, id),
      )
      if (!verdict.correct && !answer.audioFailed && session === getAuthSessionVersion()) notifyProgressChanged()
      return verdict
    })
  }

  function complete(answers: readonly PracticeItemAnswer[], strokeCount?: number): Promise<PracticeResult | null> {
    const current = set()
    const session = getAuthSessionVersion()
    return run(async () => {
      const result = await finishing.send([current.type, current.id, answers, strokeCount], (id) =>
        practiceApi.complete(current.type, current.id, answers, strokeCount, id),
      )
      if (active) completed.value = true
      if (session === getAuthSessionVersion()) notifyProgressChanged()
      return result
    })
  }

  return { busy, locked, error, clearError, run, check, complete }
}
