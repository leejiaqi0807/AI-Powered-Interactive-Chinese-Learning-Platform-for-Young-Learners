<template>
  <span v-if="reported" class="ai-reported plan-report-link" data-testid="plan-reported">
    <IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}
  </span>
  <button
    v-else
    class="btn btn-link plan-report-link"
    type="button"
    :aria-label="t('plan.report.title')"
    data-testid="plan-report"
    @click="reporting = true"
  >
    {{ t('aiSafety.report') }}
  </button>
  <AiReportDialog
    v-if="reporting"
    :payload="payload"
    :title="t('plan.report.title')"
    :attached="t('plan.report.attached')"
    @close="reporting = false"
    @sent="sent"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import AiReportDialog from '@/components/ai/AiReportDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { planPathBundle } from '@/plugins/planPathMessages'
import type { AiReportAttachment } from '@/types/ai'
import type { LearningPlan } from '@/types/plan'

import { PACES } from './planLabels'

/**
 * "Report" beside a text SparkBot wrote for the plan (the goal summary, the first milestone, the path's reasons): the
 * learner's structured goal plus own words and SparkBot's texts are attached. `sent` lets the page confirm it with a toast.
 * A plan is reported once: a rebuilt plan is a new one, with texts of its own.
 */
const props = defineProps<{ plan: LearningPlan }>()
const emit = defineEmits<{ sent: [] }>()

const { t } = useLocalMessages({ plan: planPathBundle })
const reporting = ref(false)
/** The plan reported from here; `plan.reported` covers an earlier visit. */
const sentPlanId = ref<number | null>(null)
const reported = computed(() => props.plan.reported || sentPlanId.value === props.plan.id)

/** The texts that are there, each on a line of its own. */
function joinLines(lines: readonly (string | null | undefined)[]): string {
  return lines
    .map((line) => line?.trim())
    .filter(Boolean)
    .join('\n')
}

const payload = computed<AiReportAttachment>(() => {
  const { id, goal, pace, steps, outcomes, milestone } = props.plan
  const reason = t(`plan.reason.${goal.reason}`)
  const goals = goal.goals.map((key) => t(`plan.goal.${key}`)).join(', ')
  const focus = goal.focus.map((key) => t(`plan.focus.${key}`)).join(', ')
  return {
    featureKey: 'LEARNING_PLAN',
    learningPlanId: id,
    promptSnapshot: joinLines([
      `${t('plan.setup.reasonsLabel')}: ${reason}`,
      goal.reasonText,
      goals && `${t('plan.setup.goalsLabel')}: ${goals}`,
      goal.ownWords,
      `${t('plan.date.label')}: ${goal.deadline ?? t('plan.date.noDate')}`,
      `${t('plan.setup.timeLabel')}: ${t(PACES[pace.key].label)}`,
      focus && `${t('plan.setup.focusLabel')}: ${focus}`,
    ]),
    aiResponseSnapshot:
      joinLines([
        goal.title,
        goal.summary,
        ...goal.workOn,
        ...steps.map((step) => {
          const why = step.reason?.trim()
          return why && `${step.title.trim()}: ${why}`
        }),
        ...outcomes,
        milestone?.text,
      ]) || reason,
  }
})

watch(
  () => props.plan.id,
  () => {
    reporting.value = false
  },
)

function sent(): void {
  reporting.value = false
  sentPlanId.value = props.plan.id
  emit('sent')
}
</script>
