<template>
  <div class="plan-daily-goal" :aria-busy="saving || undefined">
    <FilterChips
      ref="dailyGoalChips"
      :model-value="current"
      :options="options"
      :label="t('common.dailyGoal')"
      size="sm"
      :disabled="saving || current === null"
      @update:model-value="choose"
    />
    <span v-if="current !== null" data-testid="plan-daily-goal-lessons">
      {{ t('plan.result.dailyGoalLessons', { count: lessons, xp: LESSON_XP }) }}
    </span>
    <p v-if="error || resource.error.value" class="field-error" role="alert">
      {{ error ?? resource.error.value }}
      <button v-if="resource.error.value" ref="retryButton" class="btn btn-link btn-sm" type="button" @click="retry">
        {{ t('common.retry') }}
      </button>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { xpApi } from '@/api/learn'
import FilterChips from '@/components/common/FilterChips.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useDailyGoalPicker } from '@/composables/useDailyGoalPicker'
import { useGoalRewardText } from '@/composables/useGoalRewardText'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { onDataChange } from '@/composables/useProgressRefresh'
import { useDeferredReload, useResource } from '@/composables/useResource'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import { restoreFocusIfDropped } from '@/utils/focus'

/**
 * The daily goal on the plan result (S1.09): 10, 20 or 30 XP a day, the learner's current goal picked (20 for a new
 * account), and its equivalent in new 10 XP lessons. It is an account setting (also editable on Home
 * and the Account page), so a pick saves at once, as it does on Home; the time a day only sets the plan's weeks.
 */
const emit = defineEmits<{ saved: [message: string] }>()

/** XP for a first completion of a regular Learn lesson in the standard path. */
const LESSON_XP = 10

const { t } = useLocalMessages({ plan: planSummaryMessages })
const withRewards = useGoalRewardText()
const resource = useResource(xpApi.dailyGoal)
const retryButton = ref<HTMLButtonElement | null>(null)
const isUnmounted = useIsUnmounted()

const current = computed(() => resource.data.value?.dailyGoalXp ?? null)
const lessons = computed(() => Math.max(1, Math.round((current.value ?? 0) / LESSON_XP)))
const { focusSelected, options, saving, error, choose } = useDailyGoalPicker(t, (saved) => {
  resource.replace(saved)
  emit('saved', withRewards(t('plan.result.dailyGoalSaved', { xp: saved.dailyGoalXp }), saved))
})
onDataChange(['progress', 'resume'], useDeferredReload(resource, saving))

async function retry(): Promise<void> {
  const hadFocus = document.activeElement === retryButton.value
  await resource.reload()
  if (hadFocus) {
    await restoreFocusIfDropped(
      () => (current.value !== null ? focusSelected : retryButton.value),
      () => !isUnmounted(),
    )
  }
}
</script>
