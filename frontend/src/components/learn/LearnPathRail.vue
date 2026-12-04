<template>
  <aside class="learn-rail" :aria-label="t('learn.railLabel')">
    <section class="learn-rail-section learn-rail-goal" data-testid="next-goal">
      <h2 class="learn-rail-heading">
        <span class="learn-rail-icon is-mint"><IconGlyph name="flag" :size="17" /></span>{{ t('learn.nextGoal') }}
      </h2>
      <template v-if="goal.kind === 'lessons'">
        <div class="learn-next-unit">
          <span v-if="goal.unit" class="learn-next-tile" aria-hidden="true" lang="zh-CN">
            <template v-if="goalCharacter">{{ goalCharacter }}</template
            ><IconGlyph v-else :name="goal.unit.iconKey" :size="28" />
          </span>
          <div>
            <p v-if="goal.unit" class="learn-rail-kicker">{{ t('learn.unitNumber', { number: goal.unit.number }) }}</p>
            <p class="learn-rail-title">{{ goal.title }}</p>
          </div>
        </div>
        <p class="learn-rail-text learn-unlock-note">
          <IconGlyph name="lock" :size="13" />{{
            t(goal.unit ? 'learn.unlocksAfter' : 'learn.lessonsToGo', { count: goal.remaining }, goal.remaining)
          }}
        </p>
      </template>
      <template v-else-if="goal.kind === 'checkpoint'">
        <p class="learn-rail-title">{{ t('learn.checkpointOverline', { hsk: goal.hskLevel }) }}</p>
        <p class="learn-rail-text">
          {{ t('learn.checkpointGoal', { percent: goal.checkpoint.passPercent, hsk: goal.hskLevel + 1 }) }}
        </p>
        <RouterLink
          class="btn btn-secondary btn-sm"
          :to="{ name: 'student-learn-lesson', params: { lessonId: goal.checkpoint.id } }"
        >
          {{ t('learn.startWithXp', { xp: goal.checkpoint.xpReward }) }}
        </RouterLink>
      </template>
      <p v-else class="learn-rail-title">{{ t('learn.pathFinished') }}</p>
    </section>

    <section v-if="today" class="learn-rail-section">
      <DailyGoalMeter
        :today-xp="today.todayXp"
        :goal-xp="today.dailyGoalXp"
        :reached="today.goalReached"
        :pending-hint="goalHint"
      />
    </section>
    <section v-else-if="todayError" class="learn-rail-section" data-testid="today-error">
      <DataNotice :error="todayError" :on-retry="onRetryToday" />
    </section>

    <section v-if="today && today.mistakesWaiting > 0" class="learn-rail-section" data-testid="practise-card">
      <h2 class="learn-rail-heading">
        <span class="learn-rail-icon is-peach"><IconGlyph name="pen" :size="17" /></span>{{ t('learn.mistakeReview') }}
      </h2>
      <RouterLink class="learn-review-link" :to="{ name: 'student-practice', params: { type: 'mistakes' } }">
        {{ t('learn.reviewCount', { count: today.mistakesWaiting }, today.mistakesWaiting)
        }}<IconGlyph name="arrowRight" :size="14" />
      </RouterLink>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import IconGlyph from '@/components/common/IconGlyph.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnMessages } from '@/plugins/learnMessages'
import type { LearnPath, PathCheckpoint, PathUnit, TodaySummary } from '@/types/learn'

import DailyGoalMeter from './DailyGoalMeter.vue'

/**
 * The Learn page's fixed side column: what the next lessons unlock, today's goal and the mistakes to practise (only
 * when some are waiting). Every number comes from the path and today's summary.
 */
interface Props {
  path: LearnPath
  today: TodaySummary | null
  todayError?: string | null
  onRetryToday?: () => void
}

const props = defineProps<Props>()

const { t } = useLocalMessages({ learn: learnMessages })

type Goal =
  | { kind: 'lessons'; title: string; remaining: number; unit?: PathUnit }
  | { kind: 'checkpoint'; checkpoint: PathCheckpoint; hskLevel: number }
  | { kind: 'done' }

/**
 * What the next lessons open: the next unit, the level checkpoint (only a level that has one), the end of the path
 * (its last unit), or nothing (the path is finished). A bonus chest is not a lesson, so it is never counted.
 */
const goal = computed<Goal>(() => {
  const { nextLesson, levels } = props.path
  if (nextLesson) {
    for (const [levelIndex, level] of levels.entries()) {
      const index = level.units.findIndex((unit) => unit.id === nextLesson.unitId)
      const current = level.units[index]
      if (!current) continue
      const remaining = current.lessonCount - current.completedCount
      if (!(remaining > 0)) break
      const nextLockedInLevel = level.units.find((unit, i) => i > index && unit.state === 'LOCKED')
      if (nextLockedInLevel) {
        return { kind: 'lessons', title: nextLockedInLevel.title, unit: nextLockedInLevel, remaining }
      }
      if (level.checkpoint && level.checkpoint.state !== 'DONE') {
        return { kind: 'lessons', title: t('learn.reachCheckpoint'), remaining }
      }
      // Fall through to the next locked unit on a later level, or finishing the path when later stops are already open.
      for (let i = levelIndex + 1; i < levels.length; i++) {
        const unit = levels[i].units.find((candidate) => candidate.state === 'LOCKED')
        if (unit) return { kind: 'lessons', title: unit.title, remaining, unit }
      }
      return { kind: 'lessons', title: t('learn.finishPath'), remaining }
    }
  }
  for (const level of levels) {
    if (level.checkpoint?.state === 'AVAILABLE') {
      return { kind: 'checkpoint', checkpoint: level.checkpoint, hskLevel: level.hskLevel }
    }
  }
  return { kind: 'done' }
})

const goalCharacter = computed(() =>
  goal.value.kind === 'lessons' ? goal.value.unit?.titleZh?.match(/\p{Script=Han}/gu)?.at(-1) : undefined,
)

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
