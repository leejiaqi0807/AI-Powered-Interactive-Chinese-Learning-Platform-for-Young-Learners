<template>
  <section class="plan-rail-block" :aria-labelledby="headingId" data-testid="plan-outcomes">
    <component :is="headingTag" :id="headingId" class="card-title"
      ><IconGlyph v-if="detail" name="target" :size="24" />{{ heading }}</component
    >
    <ul class="plan-icon-list">
      <li v-for="(item, index) in items" :key="`${index}-${item.label}`">
        <IconGlyph :name="detail ? item.icon : 'check'" :size="detail ? 20 : 16" />{{ item.label }}
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { planPathMessages } from '@/plugins/planPathMessages'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import type { LearningPlan, PlanGoal } from '@/types/plan'
import { formatWeekdayDate } from '@/utils/format'

import { LEVEL_CODE_KEYS } from './planLabels'

/**
 * What the plan leads to: SparkBot's list, or the plan's goals when it was built from rules. "By the end" of a plan
 * with a date, "By Mon 1 Jun" of a first milestone, "At HSK 2" of a plan without a date.
 */
const props = withDefaults(defineProps<{ plan: LearningPlan; headingTag?: 'h2' | 'h3'; detail?: boolean }>(), {
  headingTag: 'h3',
})

const { t, locale } = useLocalMessages({ plan: [planSummaryMessages, planPathMessages] })
const headingId = `${useId()}-title`

const heading = computed(() => {
  const { milestone, goal, level } = props.plan
  if (milestone) return t('plan.side.byDate', { date: formatWeekdayDate(milestone.date, locale.value) })
  if (!goal.deadline) return t('plan.side.atLevel', { level: t(LEVEL_CODE_KEYS[level.target]) })
  return t(props.detail ? 'plan.page.endOutcomes' : 'plan.side.byTheEnd')
})

const icons: Partial<Record<PlanGoal, string>> = {
  ASK_DIRECTIONS: 'route',
  ORDER_FOOD: 'cafe',
  READ_SIGNS: 'map',
  INTRODUCE_MYSELF: 'profile',
  GET_AROUND: 'mapPin',
  GO_SHOPPING: 'shopping',
  SHORT_CHATS: 'chat',
  TELL_TIME: 'clock',
  WRITE_MESSAGES: 'pen',
}
const items = computed(() => {
  const goals = props.plan.goal.goals.map((goal) => ({
    label: t(`plan.outcome.${goal}`),
    icon: icons[goal] ?? 'target',
  }))
  return props.plan.outcomes.length
    ? props.plan.outcomes.map((label) => ({
        label,
        icon: goals.find((goal) => goal.label === label)?.icon ?? 'target',
      }))
    : goals
})
</script>
