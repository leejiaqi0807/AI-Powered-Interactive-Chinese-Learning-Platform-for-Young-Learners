import { computed, ref, useTemplateRef } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { xpApi } from '@/api/learn'
import type { FilterChipsHandle } from '@/components/common/FilterChips.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { notifyProgressChanged } from '@/composables/useProgressRefresh'
import { useRequestFailure } from '@/composables/useResource'
import type { Translate } from '@/plugins/i18n'
import type { DailyGoalChange } from '@/types/learn'
import { restoreFocusIfDropped } from '@/utils/focus'
import { dailyGoalChoices } from '@/utils/xpLevel'

/** Home and the setup result save each selection immediately, including a retry of the displayed goal. */
export function useDailyGoalPicker(t: Translate, apply: (goal: DailyGoalChange) => void | Promise<void>) {
  const chips = useTemplateRef<FilterChipsHandle>('dailyGoalChips')
  const focusSelected = () => chips.value?.focusSelected()
  const options = computed(() => dailyGoalChoices(t))
  const saving = ref(false)
  const { failure, error } = useRequestFailure()
  const isUnmounted = useIsUnmounted()

  async function choose(xp: number | null): Promise<void> {
    if (xp === null || saving.value) return
    const session = getAuthSessionVersion()
    const active = () => !isUnmounted() && session === getAuthSessionVersion()
    const hadFocus = chips.value?.$el?.contains(document.activeElement)
    saving.value = true
    failure.value = null
    try {
      const saved = await xpApi.setDailyGoal(xp)
      if (session !== getAuthSessionVersion()) return
      notifyProgressChanged()
      if (!isUnmounted()) await apply(saved)
    } catch (reason) {
      if (active()) failure.value = { reason, fallback: () => t('plan.result.dailyGoalError') }
    } finally {
      if (!isUnmounted()) saving.value = false
    }
    if (hadFocus) await restoreFocusIfDropped(() => focusSelected, active)
  }
  return { focusSelected, options, saving, error, choose }
}
