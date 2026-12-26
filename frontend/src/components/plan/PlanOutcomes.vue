<template>
  <section
    v-if="plan.milestone && due.length"
    class="plan-rail-block"
    :aria-labelledby="milestoneId"
    data-testid="plan-milestone"
  >
    <component :is="headingTag" :id="milestoneId" class="card-title">
      {{ t('plan.side.unitsDue', { date: formatPlanDate(plan.milestone.date, plan.today, locale) }) }}
    </component>
    <ul class="plan-icon-list">
      <li v-for="step in due" :key="step.position"><IconGlyph name="learn" :size="16" />{{ step.title }}</li>
    </ul>
    <div v-if="plan.milestone.text" class="plan-ai-note">
      <IconGlyph name="magic" :size="14" />
      <p>{{ t('plan.side.milestoneAdvice', { text: plan.milestone.text }) }}</p>
    </div>
  </section>
  <section v-if="items.length" class="plan-rail-block" :aria-labelledby="headingId" data-testid="plan-outcomes">
    <component :is="headingTag" :id="headingId" class="card-title">{{ heading }}</component>
    <ul class="plan-icon-list">
      <li v-for="(item, index) in items" :key="`${index}-${item}`"><IconGlyph name="check" :size="16" />{{ item }}</li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { planPathBundle } from '@/plugins/planPathMessages'
import type { LearningPlan } from '@/types/plan'
import { formatPlanDate, formatWeekdayDate } from '@/utils/format'

import { remainingMilestoneSteps, ruleOutcomes } from './planFormat'
import { LEVEL_CODE_KEYS } from './planLabels'

/**
 * What the plan leads to: SparkBot's list, or what its steps teach when it was built from rules. "By the end" of a plan
 * with a date, "By Mon 1 Jun" of a first milestone, "At HSK 2" of a plan without a date.
 */
const props = withDefaults(defineProps<{ plan: LearningPlan; headingTag?: 'h2' | 'h3' }>(), { headingTag: 'h3' })

const { t, locale } = useLocalMessages({ plan: planPathBundle })
const headingId = `${useId()}-title`
const milestoneId = `${useId()}-milestone`
const due = computed(() => remainingMilestoneSteps(props.plan))

const fromRules = computed(() => (props.plan.outcomes.length ? null : ruleOutcomes(t, props.plan)))
const heading = computed(() => {
  const { milestone, goal, level } = props.plan
  if (fromRules.value?.study) return t('plan.common.study')
  if (milestone) return t('plan.side.byDate', { date: formatWeekdayDate(milestone.date, locale.value) })
  if (!goal.deadline) return t('plan.side.atLevel', { level: t(LEVEL_CODE_KEYS[level.target]) })
  return t('plan.side.byTheEnd')
})

// The fallback study list also names the units. Only show those names once.
const items = computed(() =>
  fromRules.value?.study && due.value.length ? [] : (fromRules.value?.items ?? props.plan.outcomes),
)
</script>
