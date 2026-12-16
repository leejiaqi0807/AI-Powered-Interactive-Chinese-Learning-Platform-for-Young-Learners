import { computed, inject, ref, watch, type InjectionKey, type Ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { practiceApi } from '@/api/learn'
import { notifyOtherTabs, notifyProgressChanged } from '@/composables/useProgressRefresh'
import { useRequestFailure } from '@/composables/useResource'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import type { AnswerCheck, PracticeItemAnswer, PracticeResult, PracticeSet } from '@/types/learn'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { retryableSubmission } from '@/utils/retryableSubmission'

/** The parent replaces a stale player with one recovery action for grades, hints and typing lookups. */
export const practiceInvalidated: InjectionKey<(reason: unknown) => void> = Symbol('practiceInvalidated')

export interface PracticeNavigation {
  busy: boolean
  keepRun: boolean
  dirty: boolean
  unconfirmed: boolean
}

export function watchPracticeError(reason: Readonly<Ref<unknown>>) {
  const invalidate = inject(practiceInvalidated, null)
  if (!invalidate) return
  watch(reason, (error) => {
    const status = apiErrorStatus(error)
    if (status === 404 || status === 409) invalidate(error)
  })
}

/** PracticeTypeView mounts a fresh player for each signed run. Only its original session may submit answers. */
export function usePracticeRun(set: PracticeSet, t: (key: string) => string) {
  const session = getAuthSessionVersion()
  const isUnmounted = useIsUnmounted()
  const isStale = () => isUnmounted() || session !== getAuthSessionVersion()
  const checking = retryableSubmission()
  const finishing = retryableSubmission()
  // Once the server might have saved the result, retries must keep the same answers and operation ID.
  const unconfirmedCompletion = ref(false)
  const state = ref<'ready' | 'busy' | 'finished'>('ready')
  const busy = computed(() => state.value === 'busy')
  const locked = computed(() => state.value !== 'ready')
  const { failure, error, errorReason } = useRequestFailure((reason) =>
    isWriteOutcomeUnknown(reason) ? t('practice.saveUnconfirmed') : resolveApiError(reason, t('practice.saveFailed')),
  )
  watchPracticeError(errorReason)

  function clearError(): void {
    failure.value = null
  }

  // Badge counts outlive the player, but belong to the account that made the submission.
  function progressChanged(change: 'answers' | 'progress'): void {
    if (session !== getAuthSessionVersion()) return
    if (change === 'answers') notifyOtherTabs('answers')
    else notifyProgressChanged()
  }

  async function submit<T>(call: () => Promise<T>, completing = false): Promise<T | null> {
    if (locked.value || isStale()) return null
    state.value = 'busy'
    clearError()
    try {
      const value = await call()
      return isStale() ? null : value
    } catch (reason) {
      if (!isStale()) {
        if (completing && isWriteOutcomeUnknown(reason)) unconfirmedCompletion.value = true
        failure.value = { reason }
      }
      return null
    } finally {
      if (busy.value) state.value = 'ready'
    }
  }

  function check(answer: PracticeItemAnswer): Promise<AnswerCheck | null> {
    return submit(async () => {
      const verdict = await checking.send(answer, (id) => practiceApi.check(set.type, set.id, answer, id, set.revision))
      if (!answer.audioFailed) progressChanged(verdict.correct ? 'answers' : 'progress')
      return verdict
    })
  }

  function checkPairs(answers: readonly PracticeItemAnswer[]): Promise<Map<string, boolean> | null> {
    return submit(async () => {
      const { correctByItem } = await checking.send(answers, (id) =>
        practiceApi.checkPairs(set.id, answers, id, set.revision),
      )
      progressChanged(Object.values(correctByItem).includes(false) ? 'progress' : 'answers')
      return new Map(Object.entries(correctByItem))
    })
  }

  function complete(answers: readonly PracticeItemAnswer[], strokeCount?: number): Promise<PracticeResult | null> {
    return submit(async () => {
      const result = await finishing.send([answers, strokeCount], (id) =>
        practiceApi.complete(set.type, set.id, answers, strokeCount, id, set.revision),
      )
      state.value = 'finished'
      unconfirmedCompletion.value = false
      progressChanged('progress')
      return result
    }, true)
  }

  function navigation(hasProgress: () => boolean) {
    return {
      busy,
      keepRun: computed(() => locked.value || unconfirmedCompletion.value),
      dirty: computed(() => state.value === 'ready' && hasProgress()),
      unconfirmed: computed(
        () => unconfirmedCompletion.value || (!!errorReason.value && isWriteOutcomeUnknown(errorReason.value)),
      ),
    }
  }

  return { busy, locked, unconfirmedCompletion, error, clearError, check, checkPairs, complete, navigation }
}
