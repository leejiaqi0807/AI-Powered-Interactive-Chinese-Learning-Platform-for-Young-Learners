/** Study time, levels and titles of the learning plan, written in the interface language. */
import type { Translate } from '@/plugins/i18n'
import type { AppLanguage } from '@/types/api'
import type { MandarinLevel, PracticeType } from '@/types/learn'
import type { LearningPlan, PlanPace, PlanPaceBand, PlanReason, PlanStatus, PlanStep } from '@/types/plan'
import { formatList, formatWeekdayLongDate } from '@/utils/format'

import { LEVEL_CODE_KEYS, PACES } from './planLabels'

/** Keep a single day in its original units and retain half-hours when adding several days. */
function studyTime(t: Translate, days: number, pace: PlanPaceBand): string {
  if (days === 1) return paceInSentence(t, pace.key)
  const hours = (minutes: number) => (days * minutes) / 60
  const least = hours(pace.minMinutesPerDay)
  if (pace.maxMinutesPerDay === null) return t('plan.hours.atLeast', { hours: least })
  const most = hours(pace.maxMinutesPerDay)
  if (least === 0) return t('plan.hours.under', { hours: most }, most)
  return t('plan.hours.range', { least, most })
}

export function paceInSentence(t: Translate, key: PlanPace): string {
  const pace = PACES[key]
  return t(pace.inline ?? pace.label)
}

/**
 * The line that joins the two choices. In the edit dialog and drawer it shows the sum, "61 days × 1–2 hours a day =
 * 61–122 hours of Chinese"; in the setup, under a date field that already shows the date and the days to go, it says
 * only what they add up to (`sentence`): "1–2 hours a day adds up to 61–122 hours of Chinese." (S1.18). Every number
 * comes from the learner's own date and band.
 */
export function studyFormula(t: Translate, days: number, pace: PlanPaceBand, sentence = false): string {
  const safeDays = Math.max(1, Math.round(days))
  const hours = studyTime(t, safeDays, pace)
  if (sentence) return t('plan.formula.total', { daily: paceDaily(t, pace), hours })
  return t('plan.formula.plain', {
    days: t('plan.common.days', { count: safeDays }),
    pace: paceInSentence(t, pace.key),
    hours,
  })
}

/** "1–2 hours a day" */
export function paceDaily(t: Translate, pace: PlanPaceBand): string {
  return t('plan.pace.daily', { pace: t(PACES[pace.key].label) })
}

/** A saved plan may include units completed or withdrawn since it was built. */
export function remainingLearnSteps(plan: LearningPlan): PlanStep[] {
  return plan.steps.filter(
    (step) => step.kind === 'LEARN_UNIT' && step.status !== 'DONE' && step.status !== 'UNAVAILABLE',
  )
}

/** Use the server's milestone boundary, which may fall before the rest of the path. */
export function remainingMilestoneSteps(plan: LearningPlan): PlanStep[] {
  const positions = plan.milestone?.stepPositions
  return positions ? remainingLearnSteps(plan).filter((step) => positions.includes(step.position)) : []
}

/** SparkBot's goal title or the learner's own reason, else the reason they picked ("Travel"). */
export function goalTitle(t: Translate, title: string | null, reason: PlanReason): string {
  return title ?? t(`plan.reason.${reason}`)
}

/**
 * What a plan built from rules leads to: the goals its steps teach (up to the first milestone, when it has one). From
 * HSK 2 up the units teach no goal by name, so the plan promises none and names what the learner will study instead.
 */
export function ruleOutcomes(t: Translate, plan: LearningPlan): { study: boolean; items: string[] } {
  const positions = plan.milestone?.stepPositions ?? []
  const steps = plan.steps.filter(
    (step) => step.status !== 'UNAVAILABLE' && (!positions.length || positions.includes(step.position)),
  )
  const units = steps.filter((step) => step.kind === 'LEARN_UNIT')
  if (units.length && !units.some((unit) => unit.goals.length)) {
    return { study: true, items: units.map((unit) => unit.title) }
  }
  const taught = plan.goal.goals.filter((goal) => steps.some((step) => step.goals.includes(goal)))
  return { study: false, items: taught.map((goal) => t(`plan.outcome.${goal}`)) }
}

/** A plan with Learn lessons still to do expires on the platform day after the goal date. */
export function planExpired(
  { status, pathFinished }: { readonly status: PlanStatus; readonly pathFinished: boolean },
  deadline: string | null,
  today: string,
): boolean {
  const learnDone = pathFinished || status === 'COMPLETE' || status === 'CLASSES_LEFT'
  return !learnDone && deadline !== null && deadline < today
}

/** "by Sat 18 Jul 2026 · week 2 of 10", the first milestone's date, an ended date, or the week alone without a date. */
export function planWhenLine(
  t: Translate,
  locale: AppLanguage,
  plan: {
    ended: boolean
    deadline: string | null
    milestoneDate: string | null
    week: number
    totalWeeks: number
  },
): string {
  if (plan.ended && plan.deadline) {
    return t('plan.cards.wasDue', { date: formatWeekdayLongDate(plan.deadline, locale) })
  }
  const weeks = { week: plan.week, total: plan.totalWeeks }
  if (plan.milestoneDate) {
    return t('plan.cards.milestoneWeek', { date: formatWeekdayLongDate(plan.milestoneDate, locale), ...weeks })
  }
  if (plan.deadline) {
    return t('plan.cards.byWeek', { date: formatWeekdayLongDate(plan.deadline, locale), ...weeks })
  }
  return t('plan.cards.weekOnly', weeks)
}

/** A practice set the plan suggests, named with its type ("Listening set: At the Café"). */
export function practiceSetTitle(t: Translate, type: PracticeType, title: string): string {
  return t('plan.practiceType.setTitle', { type: t(`practiceType.${type}`), title })
}

/** Short stats name a level by its code: one level when the goal is the level already reached ("HSK 2"). */
export function levelSpan(t: Translate, placed: MandarinLevel, target: MandarinLevel): string {
  if (placed === target) return t(LEVEL_CODE_KEYS[placed])
  return t('plan.level.fromTo', { from: t(LEVEL_CODE_KEYS[placed]), to: t(LEVEL_CODE_KEYS[target]) })
}

/** A group of Learn units: contiguous runs become ranges ("Units 2–4"), gaps stay distinct ("Unit 1 and Unit 3"). */
export function unitsWord(t: Translate, units: readonly number[], locale: AppLanguage): string {
  const runs: [number, number][] = []
  for (const unit of units) {
    const last = runs[runs.length - 1]
    if (last && unit === last[1] + 1) last[1] = unit
    else runs.push([unit, unit])
  }
  // A list of none is empty and a list of one is that item, so every length goes through the same formatter.
  const labels = runs.map(([from, to]) =>
    from === to ? t('plan.path.unitOne', { unit: from }) : t('plan.path.unitRange', { from, to }),
  )
  return formatList(labels, locale)
}
