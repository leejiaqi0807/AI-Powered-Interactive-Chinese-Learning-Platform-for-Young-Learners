<template>
  <div class="plan-result" data-testid="plan-result">
    <section class="plan-result-card" aria-labelledby="plan-result-level-title">
      <h3 id="plan-result-level-title" class="page-eyebrow">{{ t('plan.result.yourLevel') }}</h3>
      <ol class="plan-ladder" :aria-label="t('plan.level.ladder')">
        <li
          v-for="(level, index) in LADDER"
          :key="level"
          class="plan-ladder-rung"
          :class="{
            'is-reached': index <= placedIndex,
            'is-target': level === plan.level.target && level !== plan.level.placed,
          }"
          :style="{ '--rung': index }"
        >
          <span class="plan-ladder-tag-slot">
            <span v-if="level === plan.level.placed" class="tag is-strong">{{ t('plan.result.you') }}</span>
            <span v-else-if="level === plan.level.target" class="tag is-outline">{{ t('plan.result.target') }}</span>
          </span>
          <span class="plan-ladder-bar" aria-hidden="true" />
          <span class="plan-ladder-hsk">{{ t(LEVEL_CODE_KEYS[level]) }}</span>
        </li>
      </ol>
      <p class="plan-result-level">{{ t(LEVEL_KEYS[plan.level.placed]) }}</p>
      <!-- Self-placement has no assessed skill evidence. -->
      <div v-if="plan.level.selfSelected" class="plan-result-list" data-testid="plan-result-skipped">
        <h4 class="plan-result-sub">{{ t('plan.result.skippedTitle') }}</h4>
        <ul class="plan-icon-list">
          <li v-if="startMessage"><IconGlyph name="learn" :size="16" />{{ startMessage }}</li>
          <li><IconGlyph name="target" :size="16" />{{ t('plan.result.skippedLater') }}</li>
        </ul>
      </div>
      <div v-else-if="known.length" class="plan-result-list" data-testid="plan-result-known">
        <h4 class="plan-result-sub">{{ knownHeading }}</h4>
        <ul class="plan-icon-list">
          <li v-for="(item, index) in known" :key="`${index}-${item}`">
            <IconGlyph :name="knownIcon" :size="16" />{{ item }}
          </li>
        </ul>
      </div>
      <div v-if="toLearn.length" class="plan-result-list" data-testid="plan-result-learn">
        <h4 class="plan-result-sub">{{ learnHeading }}</h4>
        <ul class="plan-icon-list">
          <li v-for="(item, index) in toLearn.slice(0, LIST_LENGTH)" :key="`${index}-${item}`">
            <IconGlyph name="progress" :size="16" />{{ item }}
          </li>
        </ul>
      </div>
      <div v-if="scenarios.length" class="plan-result-list">
        <h4 class="plan-result-sub">{{ t('bridge.task') }}</h4>
        <ul class="plan-icon-list">
          <li v-for="item in scenarios" :key="item.refId"><IconGlyph name="classes" :size="16" />{{ item.title }}</li>
        </ul>
      </div>
    </section>

    <section class="plan-result-card" aria-labelledby="plan-result-goal-title">
      <h3 id="plan-result-goal-title" class="page-eyebrow">{{ t('plan.result.yourGoal') }}</h3>
      <div class="plan-result-goal">
        <span class="plan-icon-tile" aria-hidden="true"
          ><IconGlyph :name="REASON_ICONS[plan.goal.reason]" :size="24"
        /></span>
        <div>
          <p class="plan-result-goal-title">{{ title }}</p>
          <p class="type-caption" data-testid="plan-result-when">{{ when }}</p>
        </div>
      </div>
      <p v-if="plan.milestone" class="callout is-compact" role="note" data-testid="plan-result-milestone">
        <IconGlyph name="info" :size="16" /><span>{{ milestoneReason }}</span>
      </p>
      <blockquote v-if="aiQuote" class="plan-result-quote">“{{ aiQuote }}”</blockquote>
      <p v-else-if="plan.milestone" class="plan-result-quote">{{ milestoneRules }}</p>
      <template v-else>
        <blockquote v-if="plan.goal.ownWords" class="plan-result-quote">“{{ plan.goal.ownWords }}”</blockquote>
        <!-- Without SparkBot's summary, the goals they picked say what the plan is for. -->
        <ul class="plan-result-picks">
          <li v-for="goal in plan.goal.goals" :key="goal" class="tag">{{ t(`plan.goal.${goal}`) }}</li>
        </ul>
      </template>
      <p v-if="plan.aiAssisted" class="plan-form-note plan-result-ai">
        <IconGlyph name="magic" :size="14" />{{ aiNote }}
        <PlanReportLink :plan="plan" @sent="emit('reported')" />
      </p>
      <div class="plan-result-week">
        <h4 id="plan-result-week-title" class="plan-result-sub">{{ t('plan.result.typicalWeek') }}</h4>
        <ul class="plan-result-week-rows" aria-labelledby="plan-result-week-title">
          <li v-for="row in week" :key="row.key">
            <span class="plan-result-week-icon" aria-hidden="true"><IconGlyph :name="row.icon" :size="16" /></span>
            <div class="plan-result-week-copy">
              <p class="plan-result-week-title">{{ row.title }}</p>
              <PlanDailyGoal v-if="row.key === 'dailyGoal'" @saved="emit('dailyGoal', $event)" />
              <p v-else class="plan-result-week-meta">{{ row.meta }}</p>
            </div>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import IconGlyph, { type IconName } from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { bridgeMessages } from '@/plugins/bridgeMessages'
import { planPathBundle } from '@/plugins/planPathMessages'
import type { LearningPlan } from '@/types/plan'
import { daysBetween, formatList, formatWeekdayDate, formatWeekdayLongDate } from '@/utils/format'

import PlanDailyGoal from './PlanDailyGoal.vue'
import { goalTitle, paceDaily, remainingLearnSteps, remainingMilestoneSteps, ruleOutcomes } from './planFormat'
import { FOCUS_ICONS, LADDER, LEVEL_CODE_KEYS, LEVEL_KEYS, REASON_ICONS, ladderRung } from './planLabels'
import PlanReportLink from './PlanReportLink.vue'

/**
 * "Your plan is ready!", two equal cards. Left, where the learner stands: the level ladder and the level, then the topics
 * they answered correctly (or how their self-selected level guides the plan) and what they will
 * learn, shown at once. Right, where they are going: the goal and its date, SparkBot's summary to confirm (a date too
 * close for the plan gets a first milestone instead), and their typical week: the daily time, the daily goal
 * and the focus.
 */
const props = defineProps<{ plan: LearningPlan }>()
const emit = defineEmits<{ reported: []; dailyGoal: [message: string] }>()

const { t, locale } = useLocalMessages({ plan: planPathBundle, bridge: bridgeMessages })
const scenarios = computed(() =>
  props.plan.steps.filter((step) => step.kind === 'CLASS' && step.status !== 'DONE').slice(0, 2),
)

/** The lists stay short: the road and the rail on the next screen carry the rest. */
const LIST_LENGTH = 3

const activeLearnSteps = computed(() => remainingLearnSteps(props.plan))
const startMessage = computed(() => {
  // A learner can finish lessons before building a plan. The next required stop can even be a checkpoint.
  const { level, progress } = props.plan
  const current = activeLearnSteps.value.find((step) => step.nextLesson)
  if (!current?.nextLesson) return progress.status === 'NO_LESSONS' ? t('plan.status.NO_LESSONS') : null
  if (current.completedCount === 0 && current.nextLesson.kind !== 'CHECKPOINT') {
    if (current.unitNumber === 1 && level.placed === 'NEW_TO_MANDARIN') return t('plan.result.skippedStart')
    if (current.unitNumber === 1 && current.quickReview) return t('plan.result.soundReview')
    if (level.placed !== 'NEW_TO_MANDARIN' && level.placed !== 'BEGINNER_1') return t('plan.result.selectedStart')
  }
  return t('plan.result.nextOnPath', { title: current.nextLesson.title })
})
const placedIndex = computed(() => ladderRung(props.plan.level.placed))

const title = computed(() => goalTitle(t, props.plan.goal.title, props.plan.goal.reason))

const when = computed(() =>
  props.plan.goal.deadline
    ? t('plan.result.byDate', { date: formatWeekdayLongDate(props.plan.goal.deadline, locale.value) })
    : t('plan.result.atYourPace'),
)

/** "14 days is short, so we set a first milestone." for a date too close, else why SparkBot set one. */
const milestoneReason = computed(() => {
  const { deadline } = props.plan.goal
  if (!deadline || props.plan.weeks.content <= props.plan.weeks.total) return t('plan.result.ambitious')
  const days = daysBetween(props.plan.today, deadline)
  return t('plan.result.shortDate', { days: t('plan.common.days', days) })
})

/** A first milestone built from rules, named by the plan's own steps: "First milestone by Mon 1 Jun: Say hello." */
const milestoneRules = computed(() => {
  const { milestone } = props.plan
  if (!milestone) return ''
  const date = formatWeekdayDate(milestone.date, locale.value)
  const titles = remainingMilestoneSteps(props.plan).map((step) => step.title)
  if (!titles.length) return t('plan.result.milestoneRulesDate', { date })
  return t('plan.result.milestoneRules', { date, steps: formatList(titles, locale.value) })
})

/** SparkBot's text to confirm: the first milestone it suggests, or its summary of the goal. */
const aiQuote = computed(() => (props.plan.milestone ? props.plan.milestone.text : props.plan.goal.summary))
const aiNote = computed(() => {
  if (!aiQuote.value) return t('plan.result.planNote')
  return props.plan.milestone?.text ? t('plan.result.milestoneNote') : t('plan.result.summaryNote')
})

const hasCorrectAnswers = computed(() => props.plan.level.knownSkills.length > 0)
const knownHeading = computed(() =>
  hasCorrectAnswers.value ? t('plan.result.correctTopics') : t('plan.result.startWith'),
)
const knownIcon = computed(() => (hasCorrectAnswers.value ? 'check' : 'learn'))

// A correct answer identifies a topic. It cannot establish mastery of a whole skill.
const known = computed(() => {
  if (hasCorrectAnswers.value) {
    return props.plan.level.knownSkills.slice(0, LIST_LENGTH).map((skill) => t(`plan.skillEyebrow.${skill}`))
  }
  return activeLearnSteps.value.slice(0, LIST_LENGTH).map((step) => step.title)
})

/** What the check found new, else SparkBot's list, else what the plan's steps teach. */
const fromRules = computed(() =>
  props.plan.level.newSkills.length || props.plan.goal.workOn.length ? null : ruleOutcomes(t, props.plan),
)
const toLearn = computed(() => {
  if (fromRules.value) return fromRules.value.items
  const { newSkills } = props.plan.level
  return newSkills.length ? newSkills.map((skill) => t(`plan.skillLearn.${skill}`)) : props.plan.goal.workOn
})
const learnHeading = computed(() => {
  if (fromRules.value?.study) return t('plan.common.study')
  return props.plan.milestone
    ? t('plan.result.learnMilestone')
    : t('plan.result.learnFor', { for: t(`plan.reason.${props.plan.goal.reason}_for`) })
})

/** A new or reopened draft can have no Learn lessons left, even while it still suggests optional classes. */
const dailyTimeFor = computed(() => {
  const { steps, milestone, progress, pathFinished } = props.plan
  if (progress.status === 'CLASSES_LEFT') return t('plan.status.CLASSES_LEFT')
  if (pathFinished || progress.status === 'COMPLETE' || progress.status === 'NO_LESSONS') {
    return t('plan.side.reviewWeeks')
  }
  if (milestone && steps.some((step) => step.status === 'OPTIONAL')) return t('plan.result.weekAfterMilestone')
  const joined = steps.find((step) => step.status === 'IN_MY_CLASSES')
  return joined ? t('plan.result.weekLearnClass', { week: joined.weekFrom }) : t('plan.result.weekLearn')
})

const week = computed(() => {
  const rows: { key: string; icon: IconName; title: string; meta: string }[] = [
    { key: 'pace', icon: 'clock', title: paceDaily(t, props.plan.pace), meta: dailyTimeFor.value },
    { key: 'dailyGoal', icon: 'target', title: t('common.dailyGoal'), meta: '' },
  ]
  for (const focus of props.plan.goal.focus) {
    rows.push({
      key: focus,
      icon: FOCUS_ICONS[focus],
      title: t(`plan.focus.${focus}_week`),
      meta: t(`plan.focus.${focus}_where`),
    })
  }
  return rows
})
</script>
