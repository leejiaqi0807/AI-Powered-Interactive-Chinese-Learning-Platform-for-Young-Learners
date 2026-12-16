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
    <p v-if="choice === 'NOT_SURE'" class="callout is-compact" role="status">
      <IconGlyph name="info" :size="16" /><span>{{ note ?? t('plan.setup.checkInfo') }}</span>
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { planSetupBundle } from '@/plugins/planSetupMessages'

import PlanChoiceGrid, { type PlanChoice } from './PlanChoiceGrid.vue'
import { SELF_LEVELS, type SelfLevelChoice } from './planLabels'

defineProps<{ note?: string }>()
const choice = defineModel<SelfLevelChoice | null>({ required: true })

const { t } = useLocalMessages({ plan: planSetupBundle })

const choices = computed<PlanChoice<SelfLevelChoice>[]>(() =>
  (Object.keys(SELF_LEVELS) as SelfLevelChoice[]).map((value) => {
    const level = SELF_LEVELS[value]
    return { value, label: t(level.label), hint: t(level.hint), icon: level.icon, tag: level.tag ? t(level.tag) : null }
  }),
)
</script>
