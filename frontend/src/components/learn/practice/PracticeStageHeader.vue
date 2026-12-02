<template>
  <header class="practice-stage-heading">
    <div v-if="summary" class="practice-stage-identity">
      <h2><CjkText :text="summary.title" /></h2>
      <p v-if="summary.hskLevel || !finished" class="practice-stage-meta">
        <span v-if="summary.hskLevel">{{ t('hsk.number', { level: summary.hskLevel }) }}</span>
        <span v-if="!finished" class="practice-set-reward"
          ><IconGlyph name="flash" :size="13" />{{ t('practice.xpTag', { xp: summary.xpReward }) }}</span
        >
      </p>
    </div>
    <div class="practice-position">
      <p class="practice-counter" aria-live="polite" :data-testid="counterTestId">{{ label }}</p>
      <span v-if="total && total <= 12" class="practice-segments" aria-hidden="true">
        <i v-for="n in total" :key="n" :class="{ 'is-filled': n <= current }" />
      </span>
      <progress v-else-if="total" aria-hidden="true" :value="current" :max="total" />
    </div>
  </header>
</template>

<script setup lang="ts">
import IconGlyph from '@/components/common/IconGlyph.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeSetSummary } from '@/types/learn'

withDefaults(
  defineProps<{
    summary?: PracticeSetSummary
    label: string
    current?: number
    total?: number
    finished?: boolean
    counterTestId?: string
  }>(),
  { summary: undefined, current: 0, total: 0, counterTestId: 'practice-counter' },
)
const { t } = useLocalMessages({ practice: practiceMessages })
</script>
