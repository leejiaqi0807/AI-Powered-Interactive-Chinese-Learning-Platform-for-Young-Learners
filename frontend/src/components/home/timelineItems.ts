import { hasPrimer } from '@/config/scenarioTitles'
import type { RouteLocationRaw } from 'vue-router'

import { practiceSetTitle } from '@/components/plan/planFormat'
import { practiceSetRoute, revisionSessionInfo } from '@/config/practiceActivities'
import type { Translate } from '@/plugins/i18n'
import type { HomeView, PlanSummary } from '@/types/plan'
import { classLessonRoute } from '@/utils/classes'

export interface TimelineItem {
  key: string
  when: string
  title: string
  meta: string
  action: { label: string; to: RouteLocationRaw }
}

function xiaomeiItem(t: Translate, first: boolean): TimelineItem {
  return {
    key: 'xiaomei',
    when: t('studentHome.anytime'),
    title: first ? t('studentHome.sayHi') : t('plan.page.xiaomei'),
    meta: t('plan.page.xiaomeiMeta'),
    action: { label: t('studentHome.startTalking'), to: { name: 'student-ai', params: { tab: 'talk' } } },
  }
}

/** The practice set the plan suggests from the learner's focus. */
function focusPracticeItem(t: Translate, practice: NonNullable<PlanSummary['practice']>): TimelineItem {
  return {
    key: 'practice',
    when: t('studentHome.then'),
    title: practiceSetTitle(t, practice.type, practice.title),
    meta: t('plan.page.practice'),
    action: { label: t('studentHome.practise'), to: practiceSetRoute(practice.type, practice.setId) },
  }
}

/** A class of the plan that the learner has not joined. */
function optionalClassItem(t: Translate, optional: NonNullable<PlanSummary['optionalClass']>): TimelineItem {
  return {
    key: 'class',
    when: t('studentHome.optional'),
    title: optional.title,
    meta: optional.bestAfterUnit
      ? t(hasPrimer(optional.title) ? 'studentHome.guidedAfter' : 'studentHome.classBestAfter', {
          unit: optional.bestAfterUnit,
        })
      : t('studentHome.classFromWeek', { week: optional.weekFrom }),
    action: {
      label: t('studentHome.viewClass'),
      to: { name: 'student-class', params: { classId: optional.classId } },
    },
  }
}

function practiceItem(t: Translate): TimelineItem {
  return {
    key: 'practice',
    when: t('studentHome.then'),
    title: t('studentHome.tryPractice'),
    meta: t('studentHome.tryPracticeMeta'),
    action: { label: t('common.openPractice'), to: '/student/practice' },
  }
}

/** An optional class is introduced on the plan's first day. Later it waits for its unit or week. */
function suggestedClass({ plan, next, nextClass }: HomeView, firstInPlan: boolean, ended: boolean) {
  const optional = plan?.optionalClass
  if (!plan || !optional) return null
  if (firstInPlan) return optional
  if (ended || nextClass) return null
  // A checkpoint carries the number of the unit just finished.
  const unitsDone = next ? next.unitNumber - (next.kind === 'CHECKPOINT' ? 0 : 1) : Infinity
  const due = optional.bestAfterUnit ? unitsDone >= optional.bestAfterUnit : plan.week >= optional.weekFrom
  return due || plan.status === 'COMPLETE' ? optional : null
}

function dailySteps(t: Translate, home: HomeView, planRunning: boolean): TimelineItem[] {
  const steps: Omit<TimelineItem, 'when'>[] = []
  const waiting = home.today.mistakesWaiting
  if (waiting > 0) {
    const review = revisionSessionInfo(waiting)
    steps.push({
      key: 'revision',
      title: t('studentHome.reviewItems', { count: review.count }),
      // Where the review is, what it takes and pays, as the Practice tab's Revision footer says it.
      meta: t('studentHome.reviewItemsMeta', {
        minutes: review.minutes,
        reward: t('common.revisionReward', { xp: review.xp }),
      }),
      action: { label: t('studentHome.startReview'), to: { name: 'student-practice-review' } },
    })
  }
  if (home.nextClass) {
    const lesson = home.nextClass
    const classStep: Omit<TimelineItem, 'when'> = {
      key: 'class',
      title: lesson.lessonTitle,
      meta: t('studentHome.joinedClass', { title: lesson.classTitle }),
      action: { label: t('common.openLesson'), to: classLessonRoute(lesson.classId, lesson.lessonId) },
    }
    // Prioritise the class when the main lesson is already outside the plan.
    if (planRunning && !home.next?.inPlan) steps.unshift(classStep)
    else steps.push(classStep)
  }
  return steps.map((step, position) => ({ ...step, when: t(position ? 'studentHome.later' : 'studentHome.then') }))
}

/** The next lesson has its own tile. The rail shows the remaining steps, in the order the learner can take them. */
export function timelineItems(
  t: Translate,
  home: HomeView,
  { planRunning, ended, xiaomeiAvailable }: { planRunning: boolean; ended: boolean; xiaomeiAvailable: boolean },
): TimelineItem[] {
  const { firstTime, plan } = home
  if (firstTime && !plan) {
    return [
      practiceItem(t),
      {
        key: 'class',
        when: t('studentHome.later'),
        title: t('studentHome.joinClass'),
        meta: t('studentHome.joinClassMeta'),
        action: { label: t('studentHome.findClass'), to: { name: 'student-classes-find' } },
      },
      ...(xiaomeiAvailable ? [xiaomeiItem(t, true)] : []),
    ]
  }

  const firstInPlan = firstTime && planRunning
  const items = firstInPlan ? [] : dailySteps(t, home, planRunning)
  if (!items.length && planRunning && plan?.practice) items.push(focusPracticeItem(t, plan.practice))
  if (xiaomeiAvailable) items.push(xiaomeiItem(t, firstInPlan))
  const optional = suggestedClass(home, firstInPlan, ended)
  if (optional) items.push(optionalClassItem(t, optional))
  return items.length ? items : [practiceItem(t)]
}
