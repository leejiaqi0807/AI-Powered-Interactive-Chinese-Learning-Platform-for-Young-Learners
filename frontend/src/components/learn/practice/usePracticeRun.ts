import { computed, inject, ref, shallowRef, watch, type InjectionKey, type Ref } from 'vue'

import { practiceApi } from '@/api/learn'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { AnswerCheck, PracticeItemAnswer, PracticeResult, PracticeSet } from '@/types/learn'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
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
  const { session, isStale } = useStaleGuard().captureSession()
  const checking = retryableSubmission()
  const finishing = retryableSubmission()
  // A refused retry does not settle an earlier submission whose receipt was lost.
  const unresolved = shallowRef<PracticeItemAnswer | 'result' | null>(null)
  const unconfirmed = computed(() => unresolved.value !== null)
  const unconfirmedCompletion = computed(() => unresolved.value === 'result')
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

  function refresh(change: 'answers' | 'progress'): void {
    notifyDataChanged(change, session, { current: !isStale() })
  }

  async function submit<T>(action: PracticeItemAnswer | 'result', call: () => Promise<T>): Promise<T | null> {
    if (locked.value || isStale()) return null
    const pressed = document.activeElement
    state.value = 'busy'
    clearError()
    try {
      const value = await call()
      if (isStale()) return null
      unresolved.value = null
      if (action === 'result') state.value = 'finished'
      return value
    } catch (reason) {
      const uncertain = isWriteOutcomeUnknown(reason)
      if (uncertain && (action === 'result' || !action.audioFailed)) refresh('progress')
      if (isStale()) return null
      if (uncertain) unresolved.value = action
      failure.value = { reason }
      // A disabled button loses the focus. Give it back for the retry.
      if (pressed instanceof HTMLElement)
        void restoreFocusIfDropped(
          () => pressed,
          () => !isStale(),
        )
      return null
    } finally {
      if (busy.value) state.value = 'ready'
    }
  }

  function check(answer: PracticeItemAnswer): Promise<AnswerCheck | null> {
    return submit(answer, async () => {
      const verdict = await checking.send(answer, (id) => practiceApi.check(set.type, set.id, answer, id, set.revision))
      if (!answer.audioFailed) refresh(verdict.correct ? 'answers' : 'progress')
      return verdict
    })
  }

  function complete(answers: readonly PracticeItemAnswer[], strokeCount?: number): Promise<PracticeResult | null> {
    return submit('result', async () => {
      const result = await finishing.send([answers, strokeCount], (id) =>
        practiceApi.complete(set.type, set.id, answers, strokeCount, id, set.revision),
      )
      refresh('progress')
      return result
    })
  }

  function navigation(hasProgress: () => boolean) {
    return {
      busy,
      keepRun: computed(() => locked.value || unconfirmed.value),
      dirty: computed(() => state.value === 'ready' && (unconfirmed.value || hasProgress())),
      unconfirmed,
    }
  }

  return { busy, locked, unconfirmedCompletion, unresolved, error, clearError, check, complete, navigation }
}
