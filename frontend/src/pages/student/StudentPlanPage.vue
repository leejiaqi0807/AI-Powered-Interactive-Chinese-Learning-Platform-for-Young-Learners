<template>
  <div class="plan-page page-stack">
    <header class="plan-detail-header">
      <RouterLink class="plan-back" :to="{ name: 'student-progress' }"
        ><IconGlyph name="chevronLeft" :size="16" />{{ t('nav.progress') }}</RouterLink
      >
      <div class="plan-heading-row">
        <h1>{{ t('plan.page.title') }}</h1>
        <div v-if="data" class="plan-toolbar">
          <RouterLink :to="{ name: 'student-level-check' }">{{ t('plan.page.retake') }}</RouterLink>
          <button class="btn btn-secondary" type="button" data-testid="update-goal" @click="openUpdate">
            <IconGlyph name="edit" :size="16" />{{ t('plan.page.editGoal') }}
          </button>
        </div>
      </div>
    </header>

    <StatePanel
      v-if="resource.loading.value"
      heading-tag="h2"
      tone="loading"
      :title="t('plan.page.loading')"
      :message="t('plan.page.loadingHint')"
    />
    <StatePanel
      v-else-if="resource.error.value && !data"
      heading-tag="h2"
      tone="error"
      :title="t('plan.page.loadError')"
      :message="resource.error.value"
      @retry="resource.reload"
    />
    <StatePanel
      v-else-if="!data"
      heading-tag="h2"
      tone="empty"
      icon="route"
      :title="t('plan.page.noPlanTitle')"
      :message="t('plan.page.noPlanMessage')"
      spacious
    >
      <template #actions>
        <RouterLink class="btn btn-primary" :to="{ name: 'student-setup' }">{{ t('plan.page.buildPlan') }}</RouterLink>
      </template>
    </StatePanel>

    <template v-else>
      <section class="panel plan-stats" :aria-label="t('plan.page.statsLabel')" data-testid="plan-stats">
        <div class="plan-goal-cell">
          <span class="plan-goal-icon"><IconGlyph :name="REASON_ICONS[data.goal.reason]" :size="36" /></span>
          <div>
            <h2>{{ goalTitle(t, data.goal.title, data.goal.reason) }}</h2>
            <p>{{ whenLine }}</p>
          </div>
        </div>
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.mandarinLevel') }}</p>
          <p class="plan-stat-value">{{ levelSpan(t, data.level.placed, data.level.target) }}</p>
          <p v-if="data.level.placed === data.level.target" class="type-caption">
            {{ t('plan.page.targetReached') }}
          </p>
        </div>
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.planProgress') }}</p>
          <p class="plan-stat-value">{{ data.progress.percent }}%</p>
          <ProgressBar class="is-sm" :progress="data.progress.percent" :label="t('plan.page.planProgress')" />
        </div>
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.dailyPace') }}</p>
          <p class="plan-stat-value">{{ t(PACES[data.pace.key].label) }}</p>
        </div>
      </section>

      <div class="plan-layout">
        <section class="panel plan-road-card" aria-labelledby="plan-path-heading">
          <h2 id="plan-path-heading" class="card-title">{{ t('plan.page.yourPath') }}</h2>
          <PlanPath :plan="data" live :picked="picked" @pick="togglePick" />
          <p v-if="pickError" class="field-error" role="alert" data-testid="pick-error">{{ pickError }}</p>
        </section>

        <aside class="plan-detail-aside">
          <section class="panel plan-week-card" aria-labelledby="plan-week-heading">
            <div class="plan-week-header">
              <h2 id="plan-week-heading" class="card-title">
                <IconGlyph name="calendar" :size="24" />{{ t('plan.page.thisWeek') }}
              </h2>
              <span class="plan-week-status" :class="{ 'is-behind': ended || data.progress.status === 'BEHIND' }">{{
                ended ? t('plan.cards.planEnded') : t(`plan.status.${data.progress.status}`)
              }}</span>
            </div>
            <p class="plan-week-count">
              {{ t('plan.page.daysOf', { done: data.progress.daysThisWeek, total: DAYS_A_WEEK }) }}
            </p>
            <div class="plan-week-meter" aria-hidden="true">
              <span v-for="day in DAYS_A_WEEK" :key="day" :class="{ 'is-filled': day <= data.progress.daysThisWeek }" />
            </div>
            <ul v-if="tasks.length" class="plan-tasks" :aria-label="t('plan.page.tasksLabel')" data-testid="plan-tasks">
              <li v-for="task in tasks" :key="task.key" :class="{ 'is-done': task.done }">
                <span class="plan-task-box" aria-hidden="true">
                  <IconGlyph :name="task.done ? 'check' : task.icon" :size="19" />
                </span>
                <span class="plan-task-copy">
                  <RouterLink v-if="task.to && !task.done" :to="task.to" class="plan-task-title">{{
                    task.title
                  }}</RouterLink>
                  <span v-else class="plan-task-title">{{ task.title }}</span>
                  <span class="type-caption">{{ task.meta }}</span>
                </span>
                <IconGlyph v-if="task.to && !task.done" name="chevronRight" :size="17" />
                <span class="sr-only">{{ task.done ? t('plan.page.taskDone') : t('plan.page.taskToDo') }}</span>
              </li>
            </ul>
          </section>
          <PlanOutcomes class="panel plan-outcomes-card" :plan="data" heading-tag="h2" detail />
          <!-- Learners can report suggestions when SparkBot helped build the plan. -->
          <div class="plan-ai-note" data-testid="plan-ai-note">
            <IconGlyph :name="data.aiAssisted ? 'magic' : 'info'" :size="14" />
            <p>
              {{ data.aiAssisted ? t('plan.page.aiNote') : t('plan.path.rulesNote') }}
              <PlanReportLink v-if="data.aiAssisted" :plan="data" @sent="showToast(t('aiSafety.reportSent'))" />
            </p>
          </div>
        </aside>
      </div>
    </template>

    <AppOverlay
      theme="path"
      :open="updating"
      variant="drawer"
      size="lg"
      :subtitle="data ? goalTitle(t, data.goal.title, data.goal.reason) : undefined"
      :title="t('plan.page.update')"
      :busy="rebuilding"
      :loading="options.loading.value"
      test-id="update-goal-drawer"
      @close="closeUpdate"
    >
      <!-- A failed rebuild says so at the top, where it is seen first; the draft stays to try again (S12.12). -->
      <p
        v-if="actionError"
        ref="errorNotice"
        class="callout is-danger"
        role="alert"
        tabindex="-1"
        data-testid="rebuild-error"
      >
        {{ actionError }}
      </p>
      <template v-if="drawerOptions">
        <p
          v-if="data && deadlinePassed(data.goal.deadline, effectiveToday) && !deadlineReady(draft)"
          class="callout is-compact"
          role="status"
          data-testid="deadline-passed"
        >
          <IconGlyph name="calendar" :size="16" /><span>{{ t('plan.page.deadlinePassed') }}</span>
        </p>
        <fieldset class="field-set" :disabled="rebuilding">
          <legend class="sr-only">{{ t('plan.page.update') }}</legend>
          <GoalForm
            v-model="draft"
            :options="drawerOptions"
            :sections="['reason', 'goals', 'deadline', 'pace', 'focus']"
            compact
          />
        </fieldset>
        <p class="callout is-compact">
          <IconGlyph name="info" :size="16" /><span>{{ t('plan.page.keptNote') }}</span>
        </p>
      </template>
      <StatePanel
        v-else-if="options.error.value"
        tone="error"
        :title="t('plan.page.optionsError')"
        :message="options.error.value"
        @retry="options.reload"
      />
      <StatePanel v-else tone="loading" :title="t('plan.page.optionsLoading')" :message="t('plan.check.loadingHint')" />
      <template #footer>
        <p v-if="rebuilding" class="type-caption is-far-left" role="status">{{ t('plan.page.readingGoal') }}</p>
        <p
          v-else-if="otherGoalMissing"
          id="plan-other-goal-hint"
          class="type-caption is-far-left"
          role="status"
          data-testid="other-goal-hint"
        >
          {{ t('plan.page.otherGoalHint') }}
        </p>
        <button class="btn btn-secondary" type="button" :disabled="rebuilding" @click="closeUpdate">
          {{ t('common.cancel') }}
        </button>
        <button
          class="btn btn-primary"
          type="button"
          data-testid="rebuild"
          :disabled="rebuilding || !canRebuild"
          :aria-busy="rebuilding"
          :aria-describedby="otherGoalMissing ? 'plan-other-goal-hint' : undefined"
          @click="rebuild"
        >
          {{ rebuilding ? t('plan.page.rebuilding') : t('plan.page.rebuild') }}
        </button>
      </template>
    </AppOverlay>

    <!-- Closing the drawer with changes in it asks first (X2.31); without changes it just closes. -->
    <ConfirmDialog
      theme="calendar"
      :open="discarding"
      :title="t(unconfirmed ? 'plan.page.checkSavedTitle' : 'plan.page.discardTitle')"
      :message="t(unconfirmed ? 'plan.page.updateUnconfirmed' : 'plan.page.discardMessage')"
      :confirm-label="t(unconfirmed ? 'plan.page.closeAndReload' : 'plan.page.discardChanges')"
      :cancel-label="t('plan.page.keepEditing')"
      @confirm="discardChanges"
      @cancel="discarding = false"
    />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import '@/styles/plan.css'
import '@/styles/plan-detail.css'

import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import AppOverlay from '@/components/common/AppOverlay.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import GoalForm from '@/components/plan/GoalForm.vue'
import {
  deadlinePassed,
  deadlineReady,
  draftFromPlan,
  emptyDraft,
  sameGoal,
  type GoalDraft,
} from '@/components/plan/goalDraft'
import { goalTitle, levelSpan, planExpired, planWhenLine, practiceSetTitle } from '@/components/plan/planFormat'
import { PACES, REASON_ICONS, LEVEL_KEYS } from '@/components/plan/planLabels'
import PlanOutcomes from '@/components/plan/PlanOutcomes.vue'
import PlanPath from '@/components/plan/PlanPath.vue'
import PlanReportLink from '@/components/plan/PlanReportLink.vue'
import { usePlanOptions } from '@/components/plan/usePlanOptions'
import { planGoalSubmission } from '@/components/plan/usePlanBuilder'
import { canTalkWithXiaomei } from '@/composables/usePublicPlatformSettings'
import { usePlanPick } from '@/components/plan/usePlanPick'
import { practiceSetRoute } from '@/config/practiceActivities'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { pauseDuringNavigation } from '@/composables/usePageNavigation'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { planPathMessages } from '@/plugins/planPathMessages'
import { planSetupMessages } from '@/plugins/planSetupMessages'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import { formatDate } from '@/utils/format'

/**
 * My learning plan (nested under Progress): the Mandarin level, plan progress, this week's days and the daily time; the
 * road map from where the learner is to the goal; this week's to-dos and what the plan leads to. "Update my goal"
 * rebuilds the plan as a new version (progress is kept); "Retake level check" opens the check in focus mode. Home's
 * "Adjust plan" / "Set a new goal" open the drawer (`?edit=goal`), and a retake that changed the level is confirmed on
 * arrival (`?updated=level`).
 */
const DAYS_A_WEEK = 7

const route = useRoute()
const router = useRouter()
const { t, locale } = useLocalMessages({ plan: [planSummaryMessages, planSetupMessages, planPathMessages] })
const { toast, showToast } = useToast()
const resource = useResource(planApi.plan)
const options = usePlanOptions(route.query.edit === 'goal')

const data = resource.data
const effectiveToday = computed(() => {
  const planToday = data.value?.today ?? ''
  const optionsToday = options.data.value?.today ?? ''
  return optionsToday > planToday ? optionsToday : planToday
})
const drawerOptions = computed(() =>
  options.data.value ? { ...options.data.value, today: effectiveToday.value } : null,
)
const updating = ref(false)
const rebuilding = ref(false)
/** "Discard your changes?" over the drawer. */
const discarding = ref(false)
const unconfirmed = ref(false)
const { failure: actionFailure, error: actionError } = useRequestFailure((reason, fallback) => {
  if (!unconfirmed.value) return resolveApiError(reason, fallback)
  const status = t('plan.page.updateUnconfirmed')
  return isWriteOutcomeUnknown(reason) ? status : `${resolveApiError(reason)} ${status}`
})
const errorNotice = ref<HTMLElement | null>(null)
const draft = ref<GoalDraft>(emptyDraft())

const { picked, togglePick, pickError, whenSaved } = usePlanPick(data, () => t('plan.path.pickError'))
const isUnmounted = useIsUnmounted()

/** The drawer opens on the plan's own goal: there is nothing to rebuild until the learner changes it (S12.11). */
const baselineDraft = computed(() =>
  data.value ? draftFromPlan({ ...data.value, today: effectiveToday.value }) : null,
)
const goalChanged = computed(() => (baselineDraft.value ? !sameGoal(draft.value, baselineDraft.value) : false))
const otherGoalMissing = computed(
  () => draft.value.reason === 'OTHER' && !draft.value.reasonText.trim() && !draft.value.goalText.trim(),
)
const canRebuild = computed(() =>
  Boolean(
    options.data.value &&
    !options.busy.value &&
    goalChanged.value &&
    deadlineReady(draft.value) &&
    !otherGoalMissing.value,
  ),
)

const ended = computed(() =>
  Boolean(data.value && planExpired(data.value.progress.status, data.value.goal.deadline, effectiveToday.value)),
)

const whenLine = computed(() => {
  const plan = data.value
  if (!plan) return ''
  return planWhenLine(t, locale.value, {
    ended: ended.value,
    deadline: plan.goal.deadline,
    milestoneDate: plan.milestone?.date ?? null,
    week: plan.weeks.current,
    totalWeeks: plan.weeks.total,
  })
})

const tasks = computed<
  { key: string; done: boolean; title: string; icon: string; meta: string; to: RouteLocationRaw | null }[]
>(() =>
  (data.value?.thisWeek ?? [])
    .filter((task) => task.kind !== 'XIAOMEI' || task.done || canTalkWithXiaomei(task.textConversationAvailable))
    .map((task, index) => {
      const key = `${task.kind}-${index}`
      switch (task.kind) {
        case 'LEARN_DONE':
          return {
            key,
            done: true,
            icon: 'check',
            title: task.title,
            meta: t('plan.page.learnDone', { day: formatDate(task.doneOn, { weekday: 'long' }, locale.value) }),
            to: null,
          }
        case 'LEARN_NEXT': {
          const isCheckpoint = task.lessonKind === 'CHECKPOINT'
          return {
            key,
            done: false,
            icon: isCheckpoint ? 'quiz' : 'learn',
            title: task.title,
            meta: t(isCheckpoint ? 'plan.page.learnCheckpoint' : 'plan.page.learnNext', { minutes: task.minutes }),
            to: { name: 'student-learn-lesson', params: { lessonId: task.lessonId } },
          }
        }
        case 'PRACTICE':
          return {
            key,
            done: false,
            icon: task.practiceType === 'LISTENING' ? 'listening' : 'practice',
            title: practiceSetTitle(t, task.practiceType, task.title),
            meta: t('plan.page.practice'),
            to: practiceSetRoute(task.practiceType, task.practiceSetId),
          }
        case 'XIAOMEI':
          return {
            key,
            done: task.done,
            icon: 'chat',
            title: t('plan.page.xiaomei'),
            meta: t('plan.page.xiaomeiMeta'),
            to: { name: 'student-ai', params: { tab: 'talk' } },
          }
      }
    }),
)

const goalSubmission = planGoalSubmission()

function openUpdate(): void {
  if (!data.value) return
  goalSubmission.reset()
  unconfirmed.value = false
  draft.value = draftFromPlan({ ...data.value, today: effectiveToday.value })
  actionFailure.value = null
  updating.value = true
  if (!options.data.value) {
    if (!options.loading.value) void options.reload()
  } else if (data.value.today > options.data.value.today) {
    void options.refresh()
  }
}

// If setup options arrive with a newer platform day that has passed the draft's deadline, clear the expired date.
watch(options.data, (loaded) => {
  if (!updating.value || !loaded) return
  if (deadlinePassed(draft.value.deadline, effectiveToday.value)) {
    draft.value = { ...draft.value, deadline: undefined }
  }
})

/** Cancel, × and Escape: changes to the goal are lost on close, so the learner confirms that first (X2.31). */
function closeUpdate(): void {
  if (goalChanged.value || unconfirmed.value) discarding.value = true
  else updating.value = false
}

/** The confirm dialog closes before the drawer, so focus goes back to "Update my goal". */
async function discardChanges(): Promise<void> {
  discarding.value = false
  await nextTick()
  updating.value = false
  if (unconfirmed.value && !isUnmounted()) {
    resource.replace(null)
    await resource.reload()
  }
}

async function rebuild(): Promise<void> {
  if (rebuilding.value || !canRebuild.value) return
  rebuilding.value = true
  actionFailure.value = null
  const session = getAuthSessionVersion()
  const stillCurrent = () => !isUnmounted() && session === getAuthSessionVersion()
  const target = draft.value
  const base = data.value?.id
  const language = locale.value
  try {
    await whenSaved()
    if (!stillCurrent()) return
    const updated = await goalSubmission.send(target, language, base)
    if (!stillCurrent()) return
    resource.replace(updated)
    updating.value = false
    showToast(t('plan.page.updated'))
  } catch (reason) {
    if (!stillCurrent()) return
    unconfirmed.value ||= isWriteOutcomeUnknown(reason) || hasServerMessage(reason, SERVER_MESSAGE.PLAN_CHANGED)
    if (unconfirmed.value) {
      const latest = await planApi.plan().catch(() => undefined)
      if (!stillCurrent()) return
      if (latest !== undefined && latest?.id !== base) {
        resource.replace(latest)
        updating.value = false
        const goalMatches = latest && sameGoal(target, draftFromPlan(latest))
        showToast(t(goalMatches ? 'plan.page.updated' : 'plan.page.planReloaded'))
        return
      }
    }
    if (apiErrorStatus(reason) === 400) void options.refresh()
    actionFailure.value = { reason, fallback: () => t('plan.page.rebuildError') }
    await nextTick()
    errorNotice.value?.focus()
  } finally {
    if (stillCurrent()) rebuilding.value = false
  }
}

// What the page was opened for, once the plan is in: the drawer, or the confirmation of a new level. The address
// drops the request, so going back or reloading does not repeat it.
const openFromQuery = watch(
  [data, () => route.query.edit, () => route.query.updated],
  ([plan]) => {
    if (route.name !== 'student-plan' || !plan) return
    const { edit, updated, ...query } = route.query
    if (edit === undefined && updated === undefined) return
    if (edit === 'goal' && !updating.value) openUpdate()
    if (updated === 'level') showToast(t('plan.page.levelUpdated', { level: t(LEVEL_KEYS[plan.level.placed]) }))
    void router.replace({ query, hash: route.hash })
  },
  { immediate: true },
)
pauseDuringNavigation(openFromQuery)
</script>
