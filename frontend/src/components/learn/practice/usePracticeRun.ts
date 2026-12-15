import { computed, ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { practiceApi } from '@/api/learn'
import { notifyProgressChanged } from '@/composables/useProgressRefresh'
import { useRequestFailure } from '@/composables/useResource'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import type { AnswerCheck, PracticeItemAnswer, PracticeResult, PracticeSet } from '@/types/learn'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { retryableSubmission } from '@/utils/retryableSubmission'

/** PracticeTypeView mounts a fresh player for each signed run. Only its original session may submit answers. */
export function usePracticeRun(set: PracticeSet, t: (key: string) => string) {
  const session = getAuthSessionVersion()
  const isUnmounted = useIsUnmounted()
  const isStale = () => isUnmounted() || session !== getAuthSessionVersion()
  const checking = retryableSubmission()
  const finishing = retryableSubmission()
  const state = ref<'ready' | 'busy' | 'finished'>('ready')
  const busy = computed(() => state.value === 'busy')
  const locked = computed(() => state.value !== 'ready')
  const { failure, error } = useRequestFailure((reason) =>
    isWriteOutcomeUnknown(reason) ? t('practice.saveUnconfirmed') : resolveApiError(reason, t('practice.saveFailed')),
  )

  function clearError(): void {
    failure.value = null
  }

  // Badge counts outlive the player, but belong to the account that made the submission.
  function progressChanged(): void {
    if (session === getAuthSessionVersion()) notifyProgressChanged()
  }

  async function submit<T>(call: () => Promise<T>): Promise<T | null> {
    if (locked.value || isStale()) return null
    state.value = 'busy'
    clearError()
    try {
      const value = await call()
      return isStale() ? null : value
    } catch (reason) {
      if (!isStale()) failure.value = { reason }
      return null
    } finally {
      if (busy.value) state.value = 'ready'
    }
  }

  function check(answer: PracticeItemAnswer): Promise<AnswerCheck | null> {
    return submit(async () => {
      const verdict = await checking.send(answer, (id) => practiceApi.check(set.type, set.id, answer, id))
      if (!verdict.correct && !answer.audioFailed) progressChanged()
      return verdict
    })
  }

  function complete(answers: readonly PracticeItemAnswer[], strokeCount?: number): Promise<PracticeResult | null> {
    return submit(async () => {
      const result = await finishing.send([answers, strokeCount], (id) =>
        practiceApi.complete(set.type, set.id, answers, strokeCount, id),
      )
      state.value = 'finished'
      progressChanged()
      return result
    })
  }

  return { busy, locked, error, clearError, submit, progressChanged, check, complete }
}
