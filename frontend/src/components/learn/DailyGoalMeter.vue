<template>
  <!-- The strip above the Practice stage: one line, "Goal reached" at its end once it is. -->
  <div v-if="strip" class="practice-goal" :class="{ 'is-reached': reached }" data-testid="daily-goal">
    <span class="practice-goal-label"><IconGlyph name="target" :size="19" />{{ t('common.dailyGoal') }}</span>
    <ProgressBar
      class="practice-goal-bar"
      :progress="percent"
      :tone="reached ? 'success' : 'primary'"
      :label="t('common.dailyGoal')"
    />
    <strong>{{ t('learn.xpOfGoal', { xp: todayXp, goal: goalXp }) }}</strong>
    <span v-if="reached" class="practice-goal-note">
      <IconGlyph name="check" :size="14" />
      {{ t('learn.goalReached') }}
    </span>
  </div>

  <div v-else class="learn-goal" :class="{ 'is-reached': reached }" data-testid="daily-goal">
    <h2 class="learn-rail-heading">
      <span class="learn-rail-icon is-lilac"><IconGlyph name="target" :size="17" /></span>{{ t('common.dailyGoal') }}
    </h2>
    <div class="learn-goal-body">
      <div
        class="learn-goal-ring"
        role="progressbar"
        :aria-label="t('common.dailyGoal')"
        :aria-valuenow="percent"
        :aria-valuetext="t('learn.xpOfGoal', { xp: todayXp, goal: goalXp })"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <svg viewBox="0 0 68 68" aria-hidden="true">
          <circle cx="34" cy="34" r="29" />
          <circle
            v-if="percent > 0"
            class="learn-ring-fill"
            cx="34"
            cy="34"
            r="29"
            pathLength="100"
            :stroke-dasharray="[percent, 100].join(' ')"
            transform="rotate(-90 34 34)"
          />
        </svg>
        <strong>{{ todayXp }}<small>XP</small></strong>
      </div>
      <div>
        <strong>{{ t('learn.xpTarget', { goal: goalXp }) }}</strong>
        <p class="learn-goal-hint">{{ reached ? t('learn.goalReached') : pendingHint }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnSharedMessages } from '@/plugins/learnSharedMessages'
import { ratioPercent } from '@/utils/format'

/**
 * Today's XP against the daily goal: a one-line `strip` (Practice) or the compact block of the Learn rail with what it
 * takes to reach the goal, then "Goal reached" (in green, with a check). The streak is not repeated here: the
 * sidebar's status card shows it once.
 */
interface Props {
  todayXp: number
  goalXp: number
  reached: boolean
  /** The rail's line while the goal is not reached yet ("One more lesson reaches today’s goal."). */
  pendingHint?: string
  strip?: boolean
}

const props = defineProps<Props>()

const { t } = useLocalMessages({ learn: learnSharedMessages })

const percent = computed(() => ratioPercent(props.todayXp, props.goalXp))
</script>
