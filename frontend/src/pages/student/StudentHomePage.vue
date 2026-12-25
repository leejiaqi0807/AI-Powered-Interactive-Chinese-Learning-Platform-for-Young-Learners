<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ greeting }}</h1>

    <!-- No connection: say so once, above everything, with a way to try again. -->
    <div v-if="!online" class="callout home-notice is-warning" data-testid="home-offline">
      <IconGlyph name="alert" :size="18" />
      <p class="home-notice-copy" role="status">{{ t('studentHome.offline') }}</p>
      <button
        ref="retryButton"
        class="btn btn-secondary btn-sm"
        type="button"
        :disabled="retrying"
        :aria-busy="retrying"
        data-testid="home-retry"
        @click="retryLoad"
      >
        {{ t('common.retry') }}
      </button>
    </div>

    <DataNotice v-if="home" :error="resource.error.value" @retry="retryLoad" />

    <StatePanel
      v-if="redirectFailed"
      heading-tag="h2"
      tone="error"
      :title="t('common.errorTitle')"
      :message="t('common.openPageError')"
      spacious
      @retry="retryRedirect"
    />
    <StatePanel
      v-else-if="(resource.loading.value && !home) || redirectingToSetup"
      heading-tag="h2"
      tone="loading"
      :title="t('studentHome.loading')"
      :message="t('studentHome.loadingHint')"
      spacious
    />
    <StatePanel
      v-else-if="resource.error.value && !home"
      heading-tag="h2"
      tone="error"
      :title="t('studentHome.loadError')"
      :message="resource.error.value"
      spacious
      @retry="resource.reload"
    />

    <template v-else-if="home">
      <div v-if="unconfirmedEmail" class="callout home-notice is-info" data-testid="home-email">
        <IconGlyph name="mail" :size="18" />
        <p class="home-notice-copy">
          {{
            t(
              !unconfirmedEmail.deliveryAvailable
                ? 'studentHome.emailUnavailable'
                : unconfirmedEmail.linkOpen
                  ? 'studentHome.confirmEmail'
                  : 'studentHome.confirmEmailNewLink',
              { email: unconfirmedEmail.email },
            )
          }}
        </p>
        <p v-if="sendError" class="field-error" role="alert">{{ sendError }}</p>
        <button
          v-if="unconfirmedEmail.deliveryAvailable"
          ref="sendAgainButton"
          class="btn btn-secondary btn-sm"
          type="button"
          :disabled="sending"
          :aria-busy="sending"
          data-testid="send-again"
          @click="sendAgain"
        >
          {{ t(unconfirmedEmail.linkOpen ? 'studentHome.sendAgain' : 'studentHome.sendLink') }}
        </button>
      </div>

      <!-- The goal is a strip across the top, the first day included (S3.01, S3.03, S3.15, S3.16). -->
      <section v-if="plan" class="panel home-strip" aria-labelledby="home-goal-title" data-testid="home-goal">
        <span class="plan-icon-tile" aria-hidden="true"
          ><IconGlyph :name="REASON_ICONS[plan.reason]" :size="20"
        /></span>
        <div class="home-strip-goal">
          <h2 id="home-goal-title" class="page-eyebrow">{{ t('plan.result.yourGoal') }}</h2>
          <p class="home-strip-title">{{ goalLine }}</p>
        </div>
        <div class="home-strip-progress">
          <ProgressBar class="is-sm" :progress="plan.percent" :label="t('plan.page.planProgress')" />
          <p class="type-caption" data-testid="home-goal-status">{{ goalStatus }}</p>
        </div>
        <RouterLink class="btn btn-secondary btn-sm" :to="goalAction.to" data-testid="home-goal-action">
          {{ goalAction.label }}
        </RouterLink>
      </section>

      <!-- A plan that is behind, or whose date has passed: what happened and what to do, in one line. -->
      <div v-if="planNotice" class="callout home-notice is-warning" role="status" data-testid="home-plan-notice">
        <IconGlyph :name="ended ? 'calendar' : 'alert'" :size="18" />
        <p class="home-notice-copy">{{ planNotice }}</p>
      </div>

      <div class="home-desk">
        <HomeNextTile
          :has-published-lessons="home.hasPublishedLessons"
          :next="home.next"
          :review="home.today.dailyReview ?? null"
          :has-plan="planRunning"
          :first-time="home.firstTime"
        />

        <div class="panel home-rail">
          <!-- No plan yet, on any day: the offer to build one. -->
          <section v-if="!plan" class="home-build" aria-labelledby="home-build-title" data-testid="home-build">
            <h2 id="home-build-title" class="home-build-title">
              <span class="home-build-icon" aria-hidden="true"><IconGlyph name="magic" :size="20" /></span>
              {{ t('plan.cards.buildTitle') }}
            </h2>
            <p>{{ t('plan.cards.buildText') }}</p>
            <RouterLink class="btn btn-secondary btn-sm" :to="{ name: 'student-setup' }">
              {{ t('plan.page.buildPlan') }}
            </RouterLink>
          </section>

          <!-- The first day without a plan: the daily goal and a first week. -->
          <section
            v-if="!plan && home.firstTime"
            class="home-rail-section"
            aria-labelledby="home-first-week"
            data-testid="home-week"
          >
            <div class="home-rail-head">
              <h2 id="home-first-week" class="card-title">{{ t('studentHome.firstWeek') }}</h2>
              <span class="type-caption">{{ t('common.dailyGoal') }}</span>
            </div>
            <FilterChips
              ref="dailyGoalChips"
              :model-value="home.today.dailyGoalXp"
              :label="t('common.dailyGoal')"
              :options="dailyGoalOptions"
              :disabled="savingGoal"
              @update:model-value="setDailyGoal"
            />
            <p v-if="goalError" class="field-error" role="alert">{{ goalError }}</p>
            <HomeTimeline :items="firstWeekWithoutPlan" :label="t('studentHome.firstWeek')" />
          </section>

          <!-- Every other day, and the first day with a plan: today, against the daily goal. -->
          <section v-else class="home-rail-section" aria-labelledby="home-today-title" data-testid="home-today">
            <div class="home-rail-head">
              <h2 id="home-today-title" class="card-title">{{ todayTitle }}</h2>
              <span class="home-rail-figure">{{
                t('common.xpOfGoal', { xp: home.today.todayXp, goal: home.today.dailyGoalXp })
              }}</span>
            </div>
            <ProgressBar
              v-if="!home.firstTime"
              class="is-sm"
              :progress="ratioPercent(home.today.todayXp, home.today.dailyGoalXp)"
              :label="t('studentHome.todayXp')"
              :tone="home.today.goalReached ? 'success' : 'primary'"
            />
            <HomeTimeline :items="todayItems" :label="todayTitle" />
          </section>
        </div>
      </div>
    </template>

    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import '@/styles/home.css'

import { computed, ref, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import { accountOpsApi } from '@/api/ops'
import { planApi } from '@/api/plan'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import HomeNextTile from '@/components/home/HomeNextTile.vue'
import HomeTimeline, { type TimelineItem } from '@/components/home/HomeTimeline.vue'
import { goalTitle, planExpired, practiceSetTitle } from '@/components/plan/planFormat'
import { REASON_ICONS } from '@/components/plan/planLabels'
import { usePageRedirect } from '@/composables/usePageNavigation'
import { canTalkWithXiaomei, usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { useDailyGoalPicker } from '@/composables/useDailyGoalPicker'
import { useEmailLinkState } from '@/composables/useEmailLinkState'
import { useGoalRewardText } from '@/composables/useGoalRewardText'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useResource } from '@/composables/useResource'
import { onDataChange } from '@/composables/useProgressRefresh'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { revisionSessionInfo, practiceSetRoute } from '@/config/practiceActivities'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import { studentHomeMessages } from '@/plugins/studentHomeMessages'
import type { HomeView, PlanSummary } from '@/types/plan'
import { hasServerMessage } from '@/utils/apiError'
import { classLessonRoute } from '@/utils/classes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatPlanDate, ratioPercent, shiftDay } from '@/utils/format'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/**
 * The learner Home: the goal of the learning plan as a strip across the top (its week and whether it is on track), the
 * next lesson as the one big action, and the daily goal in a rail beside it (Revision, Xiaomei). A plan that is
 * behind, or whose date has passed, says so in one line with the way to adjust it. The first day shows the goal and
 * today's first steps in the rail, or the offer to build a plan. A new learner who has not seen the setup yet is sent to
 * it. Every state comes from the Home request: the plan's status, dates and weeks, and today's XP.
 */
/** How much later "move your goal date" suggests: one calendar week of the plan. */
const MOVE_DATE_DAYS = 7

const { t, locale } = useLocalMessages({ studentHome: studentHomeMessages, plan: planSummaryMessages })
const resource = useResource(loadHome)
onDataChange(['progress', 'study', 'ai', 'day', 'resume'], resource.reload)
const { isUnmounted, guardRequest } = useStaleGuard()
const { toast, showToast } = useToast()
const withRewards = useGoalRewardText()
// Xiaomei is offered when she can reply in text or the server names a live video deployment.
const { liveVideoDeploymentId } = usePublicPlatformSettings()
// Offline is said on the page; when the connection returns, Home reads today again before confirming recovery.
let reconnect = 0
const { online } = useOnlineStatus(async () => {
  const request = ++reconnect
  const isStale = guardRequest()
  await resource.reload()
  if (request === reconnect && !isStale() && online.value && !resource.pending.value && !resource.error.value) {
    showToast(t('studentHome.backOnline'))
  }
})

const home = resource.data
const plan = computed(() => home.value?.plan ?? null)
const xiaomeiAvailable = computed(() =>
  Boolean(home.value && canTalkWithXiaomei(home.value.textConversationAvailable, liveVideoDeploymentId.value)),
)
const redirectingToSetup = computed(() => home.value?.setupState === 'NOT_STARTED')
const retrying = resource.pending
const { sending, sendFailure, sendError } = useEmailLinkState(t, 'studentHome.sendError')
const retryButton = ref<HTMLButtonElement | null>(null)
const sendAgainButton = ref<HTMLButtonElement | null>(null)

async function retryLoad(): Promise<void> {
  if (retrying.value) return
  await resource.reload()
  await restoreFocusIfDropped(
    () => retryButton.value,
    () => !isUnmounted(),
  )
}

const { redirectFailed, retryRedirect } = usePageRedirect(() =>
  redirectingToSetup.value ? { name: 'student-setup' } : null,
)

/** The goal date has passed on an unfinished plan: the plan has ended until the learner picks a new date or goal. */
const ended = computed(() => {
  const summary = plan.value
  return summary !== null && planExpired(summary, summary.deadline, summary.today)
})

/** A plan that is still running guides the next step ("Next in your plan"). */
const planRunning = computed(() => {
  const status = plan.value?.status
  return !!status && status !== 'COMPLETE' && status !== 'NO_LESSONS' && !ended.value
})

/** The page's h1 (for screen readers: the header bar names the page). */
const greeting = computed(() => {
  const value = home.value
  if (!value) return t('nav.home')
  return t(value.firstTime ? 'studentHome.welcomeFirst' : 'studentHome.welcomeBack', { name: value.firstName })
})

const goalLine = computed(() => {
  const summary = plan.value
  if (!summary) return ''
  const goal = goalTitle(t, summary.goalTitle, summary.reason)
  if (ended.value && summary.deadline) {
    return t('studentHome.goalWasDue', { goal, date: formatPlanDate(summary.deadline, summary.today, locale.value) })
  }
  if (summary.milestoneDate) {
    return t('studentHome.goalMilestone', {
      goal,
      date: formatPlanDate(summary.milestoneDate, summary.today, locale.value),
    })
  }
  if (!summary.deadline) return t('studentHome.goalNoDate', { goal })
  return t('studentHome.goalBy', { goal, date: formatPlanDate(summary.deadline, summary.today, locale.value) })
})

/** "Week 2 of 10 · on track": each number once, the plan's own words for where it stands. */
const goalStatus = computed(() => {
  const summary = plan.value
  if (!summary) return ''
  if (ended.value) return t('plan.cards.planEnded')
  return t(`studentHome.weekStatus.${summary.status}`, { week: summary.week, total: summary.totalWeeks })
})

/** Home's way into the plan: to look at it, or to change it when it is behind, complete or has ended. */
const goalAction = computed<{ label: string; to: RouteLocationRaw }>(() => {
  const editGoal = { name: 'student-plan', query: { edit: 'goal' } }
  // With the path finished there is no lesson to plan yet.
  const complete = plan.value?.status === 'COMPLETE' && !plan.value.pathFinished
  if (ended.value || complete) return { label: t('plan.retake.setNewGoal'), to: editGoal }
  if (plan.value?.status === 'BEHIND') return { label: t('studentHome.adjustPlan'), to: editGoal }
  return { label: t('plan.cards.viewPlan'), to: { name: 'student-plan' } }
})

/** Behind, or past the goal date: what happened and what to do, once (the strip keeps the week). */
const planNotice = computed(() => {
  const summary = plan.value
  if (!summary) return null
  if (ended.value) return t('studentHome.ended')
  if (summary.status !== 'BEHIND') return null
  const days = summary.daysBehind
  const moved = summary.deadline
    ? formatPlanDate(shiftDay(summary.deadline, MOVE_DATE_DAYS), summary.today, locale.value)
    : null
  if (days > 0) {
    return moved ? t('studentHome.behindDate', { count: days, date: moved }) : t('studentHome.behindNoDate', days)
  }
  // No missed day yet, but progress well under the time that has passed: behind without a count.
  return moved ? t('studentHome.behindPlanDate', { date: moved }) : t('studentHome.behindPlanNoDate')
})

const todayTitle = computed(() => (planRunning.value ? t('common.dailyGoal') : t('studentHome.today')))

function xiaomeiItem(first: boolean): TimelineItem {
  return {
    key: 'xiaomei',
    when: t('studentHome.anytime'),
    title: first ? t('studentHome.sayHi') : t('plan.page.xiaomei'),
    meta: t('plan.page.xiaomeiMeta'),
    action: { label: t('studentHome.startTalking'), to: { name: 'student-ai', params: { tab: 'talk' } } },
  }
}

/** The practice set the plan suggests from the learner's focus. */
function focusPracticeItem(practice: NonNullable<PlanSummary['practice']>): TimelineItem {
  return {
    key: 'practice',
    when: t('studentHome.then'),
    title: practiceSetTitle(t, practice.type, practice.title),
    meta: t('plan.page.practice'),
    action: { label: t('studentHome.practise'), to: practiceSetRoute(practice.type, practice.setId) },
  }
}

/** A class of the plan that the learner has not joined. */
function optionalClassItem(optional: NonNullable<PlanSummary['optionalClass']>): TimelineItem {
  return {
    key: 'class',
    when: t('studentHome.optional'),
    title: optional.title,
    meta: optional.bestAfterUnit
      ? t('studentHome.classBestAfter', { unit: optional.bestAfterUnit })
      : t('studentHome.classFromWeek', { week: optional.weekFrom }),
    action: optional.classId
      ? { label: t('studentHome.viewClass'), to: { name: 'student-class', params: { classId: optional.classId } } }
      : { label: t('studentHome.findClass'), to: { name: 'student-classes-find' } },
  }
}

/**
 * The plan's class is due once its unit is done (the next stop is past it: a checkpoint has the number of the unit
 * before it), or from its week on. When the rest of the plan is done, only the class is left of it.
 */
const dueClass = computed(() => {
  const summary = plan.value
  const optional = summary?.optionalClass
  if (!summary || !optional || ended.value) return null
  const next = home.value?.next
  const unitsDone = next ? next.unitNumber - (next.kind === 'CHECKPOINT' ? 0 : 1) : Infinity
  const due = optional.bestAfterUnit ? unitsDone >= optional.bestAfterUnit : summary.week >= optional.weekFrom
  return due || summary.status === 'COMPLETE' ? optional : null
})

/**
 * The first day with a plan: Then · a practice set of the focus, Anytime · Xiaomei, Optional · the plan's class.
 * Any other day: Then · Revision, Later · the next class lesson, Anytime · Xiaomei, and without a class to go on with,
 * Optional · the plan's class once it is due. The next lesson is the big card. When the plan has only class lessons left
 * (that card then shows a lesson outside it), the class comes first. With nothing else to do, a practice set.
 */
const todayItems = computed<TimelineItem[]>(() => {
  const value = home.value
  if (!value) return []
  const items: TimelineItem[] = []
  const summary = plan.value
  if (value.firstTime && planRunning.value && summary) {
    if (summary.practice) items.push(focusPracticeItem(summary.practice))
    if (xiaomeiAvailable.value) items.push(xiaomeiItem(true))
    if (summary.optionalClass) items.push(optionalClassItem(summary.optionalClass))
  } else {
    const steps: Omit<TimelineItem, 'when'>[] = []
    const waiting = value.today.mistakesWaiting
    if (waiting > 0) {
      const review = revisionSessionInfo(waiting)
      steps.push({
        key: 'revision',
        title: t('studentHome.reviewItems', review.count),
        // S3.01: where the review is, what it takes and pays, as the Practice tab's Revision footer says it.
        meta: t('studentHome.fixMeta', {
          minutes: review.minutes,
          reward: t('common.revisionReward', { xp: review.xp }),
        }),
        action: { label: t('studentHome.startReview'), to: { name: 'student-practice-review' } },
      })
    }
    if (value.nextClass) {
      const lesson = value.nextClass
      const classStep: Omit<TimelineItem, 'when'> = {
        key: 'class',
        title: lesson.lessonTitle,
        meta: t('studentHome.joinedClass', { title: lesson.classTitle }),
        action: { label: t('common.openLesson'), to: classLessonRoute(lesson.classId, lesson.lessonId) },
      }
      if (planRunning.value && !value.next?.inPlan) steps.unshift(classStep)
      else steps.push(classStep)
    }
    items.push(
      ...steps.map((step, position) => ({ ...step, when: t(position ? 'studentHome.later' : 'studentHome.then') })),
    )
    if (xiaomeiAvailable.value) items.push(xiaomeiItem(false))
    if (!value.nextClass && dueClass.value) items.push(optionalClassItem(dueClass.value))
    const practice = planRunning.value ? summary?.practice : null
    if (!steps.length && practice) items.unshift(focusPracticeItem(practice))
  }
  if (!items.length) items.push(practiceItem())
  return items
})

/** Then · try a practice set: the step when nothing else is planned for today. */
function practiceItem(): TimelineItem {
  return {
    key: 'practice',
    when: t('studentHome.then'),
    title: t('studentHome.tryPractice'),
    meta: t('studentHome.tryPracticeMeta'),
    action: { label: t('common.openPractice'), to: '/student/practice' },
  }
}

/** The first day without a plan: Then · a practice set, Later · a class, Anytime · Xiaomei. */
const firstWeekWithoutPlan = computed<TimelineItem[]>(() => [
  practiceItem(),
  {
    key: 'class',
    when: t('studentHome.later'),
    title: t('studentHome.joinClass'),
    meta: t('studentHome.joinClassMeta'),
    action: { label: t('studentHome.findClass'), to: { name: 'student-classes-find' } },
  },
  ...(xiaomeiAvailable.value ? [xiaomeiItem(true)] : []),
])

// A resend can finish while Home is refreshing. Keep a newer link without discarding the
// rest of the refresh. A confirmed or changed address always takes precedence.
async function loadHome(): Promise<HomeView> {
  const before = home.value?.email
  const refreshed = await planApi.home()
  const current = home.value?.email
  if (!current || current === before || refreshed.email.confirmed || refreshed.email.email !== current.email) {
    return refreshed
  }
  return { ...refreshed, email: current }
}

const unconfirmedEmail = computed(() => {
  const email = home.value?.email
  return email && !email.confirmed ? email : null
})
const resendAddress = computed(() => (unconfirmedEmail.value?.deliveryAvailable ? unconfirmedEmail.value.email : null))

watch(resendAddress, () => {
  sendFailure.value = null
})

async function sendAgain(): Promise<void> {
  const address = resendAddress.value
  if (sending.value || !address) return
  const isStale = guardRequest()
  sending.value = true
  sendFailure.value = null
  try {
    const sent = await accountOpsApi.resendEmailConfirmation()
    if (isStale() || address !== resendAddress.value || !home.value) return
    // Update the banner without cancelling a concurrent refresh of the rest of Home.
    home.value = { ...home.value, email: sent }
    if (sent.deliveryAvailable && !sent.confirmed) showToast(t('studentHome.linkSent', { email: sent.email }))
  } catch (reason) {
    if (isStale() || address !== resendAddress.value || !home.value) return
    if (hasServerMessage(reason, SERVER_MESSAGE.EMAIL_ALREADY_CONFIRMED)) {
      home.value = { ...home.value, email: { ...home.value.email, confirmed: true, linkOpen: false } }
    } else {
      sendFailure.value = { reason }
    }
  } finally {
    if (!isUnmounted()) sending.value = false
  }
  await restoreFocusIfDropped(
    () => (sendAgainButton.value?.isConnected ? sendAgainButton.value : document.getElementById('main-content')),
    () => !isUnmounted(),
  )
}

const {
  options: dailyGoalOptions,
  saving: savingGoal,
  error: goalError,
  choose: setDailyGoal,
} = useDailyGoalPicker(t, async (saved) => {
  if (!home.value) return
  const isStale = guardRequest()
  const { dailyGoalXp } = saved
  const { today } = home.value
  resource.replace({ ...home.value, today: { ...today, dailyGoalXp, goalReached: today.todayXp >= dailyGoalXp } })
  await resource.reload()
  if (!isStale()) showToast(withRewards(t('plan.result.dailyGoalSaved', { xp: dailyGoalXp }), saved))
})
</script>
