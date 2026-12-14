<template>
  <section class="focus-stage plan-question" aria-labelledby="plan-level-title">
    <div class="plan-question-head">
      <h2 id="plan-level-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.levelTitle') }}</h2>
    </div>
    <PlanChoiceGrid
      :choices="choices"
      :selected="choice ? [choice] : []"
      :label="t('plan.setup.levelTitle')"
      variant="rows"
      :columns="2"
      test-id="self-level-choices"
      @toggle="choice = $event"
    />
    <p class="callout is-compact">
      <IconGlyph name="info" :size="16" /><span>{{ t('plan.setup.checkInfo') }}</span>
    </p>
    <!-- Brand new learners start from the first lesson (S1.32); anyone else can still skip the check. -->
    <p>
      <button
        v-if="choice === 'NEW'"
        class="btn btn-link"
        type="button"
        data-testid="take-check"
        @click="emit('startCheck')"
      >
        {{ t('plan.setup.takeCheckInstead') }}
      </button>
      <button v-else class="btn btn-link" type="button" data-testid="skip-check" @click="emit('skipCheck')">
        {{ t('plan.setup.skipCheck') }}
      </button>
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { planSetupMessages } from '@/plugins/planSetupMessages'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'

import PlanChoiceGrid, { type PlanChoice } from './PlanChoiceGrid.vue'
import { SELF_LEVELS, type SelfLevelChoice } from './planLabels'

/**
 * The setup's "How much Mandarin do you know?": the six answers (each only sets where the level check starts) and the
 * way past the check, or back to it for a learner who picked brand new. The page's footer starts the check.
 */
const choice = defineModel<SelfLevelChoice | null>({ required: true })
const emit = defineEmits<{ startCheck: []; skipCheck: [] }>()

const { t } = useLocalMessages({ plan: [planSummaryMessages, planSetupMessages] })

const choices = computed<PlanChoice<SelfLevelChoice>[]>(() =>
  (Object.keys(SELF_LEVELS) as SelfLevelChoice[]).map((value) => {
    const level = SELF_LEVELS[value]
    return { value, label: t(level.label), hint: t(level.hint), icon: level.icon, tag: level.tag ? t(level.tag) : null }
  }),
)
</script>
