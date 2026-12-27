import { computed, ref, useTemplateRef } from 'vue'

import { xpApi } from '@/api/learn'
import type { FilterChipsHandle } from '@/components/common/FilterChips.vue'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { Translate } from '@/plugins/i18n'
import type { DailyGoalChange } from '@/types/learn'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { dailyGoalChoices } from '@/utils/xpLevel'

/** A goal change may also earn XP. Refresh other views even when the save receipt was lost. */
export async function updateDailyGoal(
  xp: number,
  session: number,
  isUnmounted: () => boolean,
): Promise<DailyGoalChange> {
  const refresh = () => notifyDataChanged('progress', session, { current: !isUnmounted() })
  try {
    const saved = await xpApi.setDailyGoal(xp)
    refresh()
    return saved
  } catch (reason) {
    if (isWriteOutcomeUnknown(reason)) refresh()
    throw reason
  }
}

/** Home and the setup result save each selection immediately, including a retry of the displayed goal. */
export function useDailyGoalPicker(t: Translate, apply: (goal: DailyGoalChange) => void | Promise<void>) {
  const chips = useTemplateRef<FilterChipsHandle>('dailyGoalChips')
  const focusSelected = () => chips.value?.focusSelected()
  const options = computed(() => dailyGoalChoices(t))
  const saving = ref(false)
  const { failure, error } = useRequestFailure()
  const { captureSession, isUnmounted } = useStaleGuard()
  const { session, isStale } = captureSession()

  async function choose(xp: number | null): Promise<void> {
    if (xp === null || saving.value || isStale()) return
    const hadFocus = chips.value?.$el?.contains(document.activeElement)
    saving.value = true
    failure.value = null
    try {
      const saved = await updateDailyGoal(xp, session, isUnmounted)
      if (!isStale()) await apply(saved)
    } catch (reason) {
      if (!isStale()) failure.value = { reason, fallback: () => t('plan.result.dailyGoalError') }
    } finally {
      if (!isUnmounted()) saving.value = false
    }
    if (hadFocus) {
      await restoreFocusIfDropped(
        () => focusSelected,
        () => !isStale(),
      )
    }
  }
  return { focusSelected, options, saving, error, choose }
}
