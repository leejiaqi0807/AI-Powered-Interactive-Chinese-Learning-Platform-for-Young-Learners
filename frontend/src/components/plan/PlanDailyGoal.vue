<template>
  <div ref="root" class="plan-daily-goal" :aria-busy="saving || undefined">
    <FilterChips
      ref="chipsRef"
      :model-value="current"
      :options="options"
      :label="t('common.dailyGoal')"
      size="sm"
      :disabled="saving || current === null"
      @update:model-value="choose"
    />
    <span v-if="current !== null" data-testid="plan-daily-goal-lessons">
      {{ t('plan.result.dailyGoalLessons', { count: lessons }, lessons) }}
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
import { computed, nextTick, ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { xpApi } from '@/api/learn'
import FilterChips, { type FilterChipOption, type FilterChipsHandle } from '@/components/common/FilterChips.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { notifyProgressChanged } from '@/composables/useProgressRefresh'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import { restoreFocusIfDropped } from '@/utils/focus'
import { DAILY_GOALS } from '@/utils/xpLevel'

/**
 * The daily goal on the plan result (S1.09): 10, 20 or 30 XP a day, the learner's current goal picked (20 for a new
 * account), and its equivalent in new 10 XP lessons. It is an account setting (also editable on Home
 * and the Account page), so a pick saves at once, as it does on Home; the time a day only sets the plan's weeks.
 */
const emit = defineEmits<{ saved: [message: string] }>()

/** XP for a first completion of a regular Learn lesson in the standard path. */
const LESSON_XP = 10

const { t } = useLocalMessages({ plan: planSummaryMessages })
const resource = useResource(xpApi.dailyGoal)
const root = ref<HTMLElement | null>(null)
const chipsRef = ref<FilterChipsHandle | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)
const saving = ref(false)
const { failure, error } = useRequestFailure()
const isUnmounted = useIsUnmounted()

const current = computed(() => resource.data.value?.dailyGoalXp ?? null)
const lessons = computed(() => Math.max(1, Math.round((current.value ?? 0) / LESSON_XP)))
const options = computed<FilterChipOption<number | null>[]>(() =>
  DAILY_GOALS.map((xp) => ({ value: xp, label: t('common.dailyGoalOption', { xp }), testId: `daily-goal-${xp}` })),
)

async function retry(): Promise<void> {
  const hadFocus = document.activeElement === retryButton.value
  await resource.reload()
  if (hadFocus) {
    await restoreFocusIfDropped(
      () => (current.value !== null ? () => chipsRef.value?.focusSelected() : retryButton.value),
      () => !isUnmounted(),
    )
  }
}

async function choose(xp: number | null): Promise<void> {
  if (xp === null || saving.value || current.value === null) return
  const hadFocus = Boolean(root.value?.contains(document.activeElement))
  const session = getAuthSessionVersion()
  saving.value = true
  failure.value = null
  try {
    const saved = await xpApi.setDailyGoal(xp)
    if (session !== getAuthSessionVersion()) return
    notifyProgressChanged()
    if (isUnmounted()) return
    resource.replace(saved)
    emit('saved', t('plan.result.dailyGoalSaved', { xp: saved.dailyGoalXp }))
  } catch (reason) {
    if (isUnmounted() || session !== getAuthSessionVersion()) return
    failure.value = { reason, fallback: () => t('plan.result.dailyGoalError') }
  } finally {
    if (!isUnmounted()) {
      saving.value = false
      if (hadFocus) {
        void nextTick(() => {
          if (isUnmounted()) return
          const active = document.activeElement
          if (!active || active === document.body || !active.isConnected || root.value?.contains(active)) {
            chipsRef.value?.focusSelected()
          }
        })
      }
    }
  }
}
</script>
