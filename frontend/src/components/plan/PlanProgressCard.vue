<template>
  <section
    class="panel plan-strip"
    :aria-labelledby="resource.loading.value || resource.error.value ? undefined : 'plan-strip-title'"
    data-testid="plan-card"
  >
    <StatePanel
      v-if="resource.loading.value"
      heading-tag="h2"
      tone="loading"
      :title="t('plan.page.loading')"
      :message="t('plan.page.loadingHint')"
    />
    <StatePanel
      v-else-if="resource.error.value"
      heading-tag="h2"
      tone="error"
      :title="t('plan.page.loadError')"
      :message="resource.error.value"
    >
      <template #actions>
        <button class="btn btn-secondary btn-sm" type="button" @click="resource.reload">
          {{ t('common.retry') }}
        </button>
      </template>
    </StatePanel>

    <div v-else-if="summary" class="plan-strip-copy">
      <h2 id="plan-strip-title">{{ t('plan.page.title') }}</h2>
      <p class="plan-strip-title">{{ goalTitle(t, summary.goalTitle, summary.reason) }}</p>
      <p class="plan-strip-meta">
        <span class="plan-strip-value"
          ><span class="sr-only">{{ t('plan.page.mandarinLevel') }} </span
          >{{ levelSpan(t, summary.level, summary.targetLevel) }}</span
        >
        <span aria-hidden="true">·</span>
        <span data-testid="plan-card-when">{{ whenLine }}</span>
      </p>
      <div class="plan-strip-progress" :title="statusLine">
        <ProgressBar :progress="summary.percent" :label="t('plan.page.planProgress')" />
        <span>{{ t('plan.cards.percentComplete', { percent: summary.percent }) }}</span>
        <RouterLink class="progress-text-link" :to="{ name: 'student-plan' }" :aria-label="t('plan.cards.viewPlan')"
          >{{ t('plan.cards.openPlan') }} <IconGlyph name="arrowRight" :size="17"
        /></RouterLink>
      </div>
      <p v-if="ended || summary.status !== 'ON_TRACK'" class="plan-strip-status">{{ statusLine }}</p>
    </div>
    <div v-else class="plan-strip-copy">
      <h2 id="plan-strip-title" class="plan-strip-title">{{ t('plan.cards.buildTitle') }}</h2>
      <p class="plan-strip-meta">{{ t('plan.cards.buildText') }}</p>
      <RouterLink class="progress-text-link" :to="{ name: 'student-setup' }"
        >{{ t('plan.page.buildPlan') }} <IconGlyph name="arrowRight" :size="17"
      /></RouterLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import { planApi } from '@/api/plan'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'

import { goalTitle, levelSpan, planExpired, planWhenLine } from './planFormat'

/**
 * The strip at the top of Progress: where the learner is heading (the goal, its date and its week), the Mandarin level
 * from the level check, plan progress and the way to the plan; or "Build your learning plan".
 */
const { t, locale } = useLocalMessages({ plan: planSummaryMessages })
const resource = useResource(planApi.overview)

const summary = computed(() => resource.data.value?.plan ?? null)

const ended = computed(() => {
  const value = summary.value
  return value !== null && planExpired(value.status, value.deadline, value.today)
})

const whenLine = computed(() => {
  const value = summary.value
  if (!value) return ''
  return planWhenLine(t, locale.value, {
    ended: ended.value,
    deadline: value.deadline,
    milestoneDate: value.milestoneDate,
    week: value.week,
    totalWeeks: value.totalWeeks,
  })
})

const statusLine = computed(() => {
  const value = summary.value
  if (!value) return ''
  if (ended.value) return t('plan.cards.planEnded')
  return value.status === 'ON_TRACK' ? t('plan.cards.onTrackWeek') : t(`plan.status.${value.status}`)
})
</script>
