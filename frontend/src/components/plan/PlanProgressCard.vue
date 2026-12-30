<template>
  <section
    class="panel plan-strip"
    :class="{ 'is-loading': loading }"
    :aria-labelledby="resource.data.value ? 'plan-strip-title' : undefined"
    data-testid="plan-card"
  >
    <template v-if="loading">
      <span class="plan-icon-tile is-lg" aria-hidden="true"><IconGlyph name="target" :size="28" /></span>
      <div class="plan-strip-goal" role="status">
        <span class="sr-only">{{ t('plan.page.loading') }}</span>
        <span class="skeleton skeleton-line is-short" aria-hidden="true" />
        <span class="skeleton skeleton-line" aria-hidden="true" />
      </div>
    </template>
    <StatePanel
      v-else-if="resource.error.value && !resource.data.value"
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

    <template v-else-if="summary">
      <span class="plan-icon-tile is-lg" aria-hidden="true"><IconGlyph name="target" :size="28" /></span>
      <div class="plan-strip-goal">
        <h2 id="plan-strip-title" class="page-eyebrow">{{ t('plan.page.title') }}</h2>
        <p class="plan-strip-title">{{ goalTitle(t, summary.goalTitle, summary.reason) }}</p>
        <p class="type-caption" data-testid="plan-card-when">{{ whenLine }}</p>
      </div>
      <div class="plan-strip-level">
        <p class="page-eyebrow">{{ t('plan.page.mandarinLevel') }}</p>
        <p class="plan-strip-value">{{ levelSpan(t, summary.level, summary.targetLevel) }}</p>
      </div>
      <div class="plan-strip-progress">
        <p class="page-eyebrow">{{ t('plan.cards.planProgress', { percent: summary.percent }) }}</p>
        <ProgressBar class="is-sm" :progress="summary.percent" :label="t('plan.page.planProgress')" />
        <p class="type-caption">{{ statusLine }}</p>
      </div>
      <RouterLink class="btn btn-secondary btn-sm" :to="{ name: 'student-plan' }">
        {{ t('plan.cards.viewPlan') }}
      </RouterLink>
    </template>

    <template v-else>
      <span class="plan-icon-tile is-lg" aria-hidden="true"><IconGlyph name="magic" :size="28" /></span>
      <div class="plan-strip-goal plan-strip-build">
        <h2 id="plan-strip-title" class="plan-strip-title">{{ t('plan.cards.buildTitle') }}</h2>
        <p class="type-caption">{{ t('plan.cards.buildText') }}</p>
      </div>
      <RouterLink class="btn btn-primary" :to="{ name: 'student-setup' }">{{ t('plan.page.buildPlan') }}</RouterLink>
    </template>
    <DataNotice v-if="resource.data.value" :error="resource.error.value" @retry="resource.reload" />
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import { planApi } from '@/api/plan'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { onDataChange } from '@/composables/dataChanges'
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
onDataChange(['progress', 'study', 'ai', 'day', 'resume'], resource.reload)

/** The first load only: a later refresh keeps the strip on screen. */
const loading = computed(() => resource.loading.value && !resource.data.value)
const summary = computed(() => resource.data.value?.plan ?? null)

const ended = computed(() => {
  const value = summary.value
  return value !== null && planExpired(value, value.deadline, value.today)
})

const whenLine = computed(() => {
  const value = summary.value
  if (!value) return ''
  return planWhenLine(t, locale.value, { ...value, ended: ended.value })
})
const statusLine = computed(() => {
  const value = summary.value
  if (!value) return ''
  if (ended.value) return t('plan.cards.planEnded')
  return value.status === 'ON_TRACK' ? t('plan.cards.onTrackWeek') : t(`plan.status.${value.status}`)
})
</script>

<style scoped>
.plan-strip {
  display: grid;
  grid-template-columns: auto minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-6);
  border-radius: var(--radius-2xl);
}

/* As high as with a plan, so that nothing under the strip moves when it has loaded. */
.plan-strip.is-loading {
  min-height: calc(2 * var(--card-padding) + 4rem);
}

/* An error takes the whole strip, or a row of its own under a plan already on screen. */
.plan-strip > :deep(:is(.state-panel, .data-notice)) {
  grid-column: 1 / -1;
}

.plan-strip-goal,
.plan-strip-level {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.plan-strip-progress {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.plan-strip-title {
  margin: 0;
  font-size: var(--type-h2-size);
  font-weight: var(--font-weight-heading);
  line-height: var(--line-height-snug);
}

.plan-strip-value {
  margin: 0;
  font-size: var(--type-card-title-size);
  font-weight: var(--font-weight-heading);
  line-height: 1.375;
}

.plan-strip-build {
  grid-column: 2 / span 3;
}

@media (max-width: 75rem) {
  .plan-strip {
    grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr) auto;
  }

  .plan-strip.is-loading {
    min-height: calc(2 * var(--card-padding) + 9rem);
  }

  .plan-strip-level {
    grid-column: 2;
    grid-row: 2;
  }

  .plan-strip-progress {
    grid-column: 3 / -1;
    grid-row: 2;
  }

  .plan-strip-goal {
    grid-column: 2 / 4;
  }
}

@media (max-width: 48rem) {
  .plan-strip {
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--space-4);
  }

  .plan-strip-goal {
    grid-column: 2;
  }

  .plan-strip-level,
  .plan-strip-progress {
    grid-column: 1 / -1;
    grid-row: auto;
  }

  .plan-strip > .btn {
    grid-column: 1 / -1;
    justify-self: start;
  }
}
</style>
