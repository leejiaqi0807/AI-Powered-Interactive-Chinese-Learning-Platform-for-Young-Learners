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
    default-reason="DOES_NOT_MATCH_INPUT"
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

const reportable = computed(() => {
  const { goal, pace, steps, outcomes, milestone } = props.plan
  const written = [
    goal.title,
    goal.summary,
    ...goal.workOn,
    ...steps.map((step) => {
      const reason = step.reason?.trim()
      return reason ? `${step.title.trim()}: ${reason}` : null
    }),
    ...outcomes,
    milestone?.text,
  ]
    .map((line) => line?.trim())
    .filter((line): line is string => Boolean(line))
  return {
    reason: goal.reason,
    reasonText: goal.reasonText?.trim() ?? '',
    goals: goal.goals,
    ownWords: goal.ownWords?.trim() ?? '',
    deadline: goal.deadline,
    pace: pace.key,
    focus: goal.focus,
    written,
  }
})

const payload = computed<AiReportAttachment>(() => {
  const r = reportable.value
  const paceLabel = PACES[r.pace]?.label ? t(PACES[r.pace].label) : r.pace
  const promptLines = [
    `${t('plan.setup.reasonsLabel')}: ${t(`plan.reason.${r.reason}`)}`,
    r.reasonText || null,
    r.goals.length
      ? `${t('plan.setup.goalsLabel')}: ${r.goals.map((goal) => t(`plan.goal.${goal}`)).join(', ')}`
      : null,
    r.ownWords || null,
    `${t('plan.date.label')}: ${r.deadline ?? t('plan.date.noDate')}`,
    `${t('plan.setup.timeLabel')}: ${paceLabel}`,
    r.focus.length
      ? `${t('plan.setup.focusLabel')}: ${r.focus.map((focus) => t(`plan.focus.${focus}`)).join(', ')}`
      : null,
  ].filter((line): line is string => Boolean(line))
  return {
    featureKey: 'LEARNING_PLAN',
    learningPlanId: props.plan.id,
    promptSnapshot: promptLines.join('\n'),
    aiResponseSnapshot: r.written.join('\n') || t(`plan.reason.${r.reason}`),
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
