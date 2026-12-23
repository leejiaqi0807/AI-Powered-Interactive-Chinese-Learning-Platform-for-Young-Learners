<template>
  <aside class="panel learn-rail" :aria-label="t('learn.railLabel')">
    <section class="learn-rail-section learn-rail-goal" data-testid="next-goal">
      <h2 class="learn-rail-overline">{{ t('learn.nextGoal') }}</h2>
      <template v-if="goal.kind === 'lessons'">
        <p class="learn-rail-title">{{ goal.title }}</p>
        <p class="learn-rail-text">{{ t('learn.lessonsToGo', { count: goal.remaining }, goal.remaining) }}</p>
      </template>
      <template v-else-if="goal.kind === 'checkpoint'">
        <p class="learn-rail-title">{{ t('learn.checkpointOverline', { hsk: goal.hskLevel }) }}</p>
        <p class="learn-rail-text">
          {{
            goal.nextHsk
              ? t('learn.checkpointGoal', { percent: goal.checkpoint.passPercent, hsk: goal.nextHsk })
              : t('learn.checkpointGoalLast', { percent: goal.checkpoint.passPercent })
          }}
        </p>
        <RouterLink
          class="btn btn-secondary btn-sm"
          :to="{ name: 'student-learn-lesson', params: { lessonId: goal.checkpoint.id } }"
        >
          {{ t('learn.startWithXp', { xp: goal.checkpoint.xpReward }) }}
        </RouterLink>
      </template>
      <template v-else-if="goal.kind === 'unavailable'">
        <p class="learn-rail-title">{{ t('learn.emptyPathTitle') }}</p>
        <p class="learn-rail-text">{{ t('learn.emptyPathMessage') }}</p>
      </template>
      <p v-else class="learn-rail-title">{{ t('learn.pathFinished') }}</p>
    </section>

    <section v-if="today" class="learn-rail-section">
      <DailyGoalMeter :today="today" :pending-hint="goalHint" />
    </section>
    <section v-if="todayError" class="learn-rail-section" data-testid="today-error">
      <DataNotice :error="todayError" :on-retry="onRetryToday" />
    </section>

    <section v-if="today?.dailyReview" class="learn-rail-section">
      <DailyReviewLink :review="today.dailyReview" />
    </section>

    <section v-if="today && today.mistakesWaiting > 0" class="learn-rail-section" data-testid="practise-card">
      <h2 class="learn-rail-heading">{{ t('learn.practiseWhatYouLearned') }}</h2>
      <p class="learn-rail-note">
        {{ t('learn.revisionItemsWaiting', { count: today.mistakesWaiting }, today.mistakesWaiting) }}
      </p>
      <RouterLink class="btn btn-secondary btn-sm" :to="{ name: 'student-practice', params: { type: 'revision' } }">
        {{ t('common.openRevision') }}
      </RouterLink>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import DataNotice from '@/components/common/DataNotice.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnBundle } from '@/plugins/learnMessages'
import type { LearnPath, PathCheckpoint, TodaySummary } from '@/types/learn'

import DailyGoalMeter from './DailyGoalMeter.vue'
import DailyReviewLink from './DailyReviewLink.vue'

/**
 * The Learn page's fixed side column: what the next lessons unlock, today's goal and items on the Revision list (only
 * when some are waiting). Every number comes from the path and today's summary.
 */
interface Props {
  path: LearnPath
  today: TodaySummary | null
  todayError?: string | null
  onRetryToday?: () => void
}

const props = defineProps<Props>()

const { t } = useLocalMessages({ learn: learnBundle })

type Goal =
  | { kind: 'lessons'; title: string; remaining: number }
  | { kind: 'checkpoint'; checkpoint: PathCheckpoint; hskLevel: number; nextHsk: number | undefined }
  | { kind: 'unavailable' }
  | { kind: 'done' }

/**
 * What the next lessons open: the next unit, the level checkpoint (only a level that has one), the end of the path
 * (its last unit), or nothing (the path is finished). A bonus chest is not a lesson, so it is never counted.
 */
const goal = computed<Goal>(() => {
  const { nextLesson, levels } = props.path
  if (!levels.some((level) => !level.optionalReview && level.units.some((unit) => unit.lessonCount > 0))) {
    return { kind: 'unavailable' }
  }
  let remaining = 0
  for (const [index, level] of levels.entries()) {
    if (level.optionalReview) continue
    for (const unit of level.units) {
      if (!remaining && unit.id !== nextLesson?.unitId) continue
      if (unit.state === 'LOCKED') {
        return { kind: 'lessons', title: t('learn.unlockUnit', { number: unit.number }), remaining }
      }
      // Republishing an earlier unit can leave more than one unit partly completed.
      if (unit.state === 'ACTIVE') remaining += unit.lessonCount - unit.completedCount
    }
    if (remaining && level.checkpoint?.state === 'LOCKED') {
      return { kind: 'lessons', title: t('learn.reachCheckpoint'), remaining }
    }
    if (level.checkpoint?.state === 'AVAILABLE') {
      // The path lists only levels with published units, so the level that opens may not be the next number.
      const nextHsk = levels[index + 1]?.hskLevel
      return { kind: 'checkpoint', checkpoint: level.checkpoint, hskLevel: level.hskLevel, nextHsk }
    }
  }
  return remaining ? { kind: 'lessons', title: t('learn.finishPath'), remaining } : { kind: 'done' }
})

/** Only promise a lesson can finish the goal when its actual first-completion reward covers the gap. */
const goalHint = computed(() => {
  const today = props.today
  if (!today) return ''
  const remaining = Math.max(0, today.dailyGoalXp - today.todayXp)
  const next = props.path.nextLesson
  if (next && remaining > 0 && next.xpReward >= remaining) return t('learn.goalHintNext')
  return t('learn.goalHintRemaining', { xp: remaining })
})
</script>
