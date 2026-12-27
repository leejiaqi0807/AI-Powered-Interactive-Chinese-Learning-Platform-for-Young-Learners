<template>
  <div class="plan-page page-stack">
    <PageHeaderBlock :title="t('plan.page.title')" :description="goalLine">
      <template #before>
        <!-- One step back, in the breadcrumb's size; the title is not said twice. -->
        <div class="breadcrumb">
          <RouterLink :to="{ name: 'student-progress' }">
            <IconGlyph name="chevronLeft" :size="14" />
            {{ t('nav.progress') }}
          </RouterLink>
        </div>
      </template>
      <template v-if="data" #actions>
        <RouterLink class="btn btn-ghost" :to="{ name: 'student-level-check' }">
          {{ t(data.level.selfSelected ? 'plan.page.takeCheck' : 'plan.page.retake') }}
        </RouterLink>
        <button
          v-if="!data.pathFinished"
          class="btn btn-secondary"
          type="button"
          data-testid="update-goal"
          @click="openUpdate"
        >
          {{ t('plan.page.update') }}
        </button>
      </template>
    </PageHeaderBlock>

    <ResourcePanel
      v-if="!data && (resource.loading.value || resource.error.value)"
      heading-tag="h2"
      :resource="resource"
      :loading-title="t('plan.page.loading')"
      :loading-message="t('plan.page.loadingHint')"
      :error-title="t('plan.page.loadError')"
    />
    <StatePanel
      v-else-if="!data"
      class="panel"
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
      <DataNotice :error="resource.error.value" @retry="refreshPlan" />
      <section class="panel plan-stats" :aria-label="t('plan.page.statsLabel')" data-testid="plan-stats">
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.mandarinLevel') }}</p>
          <p class="plan-stat-value">{{ levelSpan(t, data.level.placed, data.level.target) }}</p>
          <p v-if="data.level.targetReached" class="type-caption">{{ t('plan.page.targetReached') }}</p>
          <p v-else-if="data.level.selfSelected" class="type-caption">{{ t('plan.page.selfSelected') }}</p>
        </div>
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.planProgress') }}</p>
          <p class="plan-stat-value">{{ data.progress.percent }}%</p>
          <ProgressBar class="is-sm" :progress="data.progress.percent" :label="t('plan.page.planProgress')" />
        </div>
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.thisWeek') }}</p>
          <p class="plan-stat-value">
            {{ t('plan.page.daysOf', { done: data.progress.daysThisWeek, total: DAYS_A_WEEK }) }}
          </p>
          <p class="type-caption" :class="{ 'plan-stat-behind': !ended && data.progress.status === 'BEHIND' }">
            {{ ended ? t('plan.cards.planEnded') : t(`plan.status.${data.progress.status}`) }}
          </p>
        </div>
        <div class="plan-stat">
          <p class="page-eyebrow">{{ t('plan.page.pace') }}</p>
          <p class="plan-stat-value">{{ paceDaily(t, data.pace) }}</p>
        </div>
      </section>

      <div class="plan-layout">
        <section class="panel plan-road-card" aria-labelledby="plan-path-heading">
          <h2 id="plan-path-heading" class="card-title">{{ t('plan.page.yourPath') }}</h2>
          <p v-if="data.progress.lessonsAdded" class="callout is-info" data-testid="plan-lessons-added">
            <IconGlyph name="info" :size="18" />
            <span>{{ t('plan.page.lessonsAdded') }}</span>
            <button class="btn btn-link" type="button" @click="openUpdate">{{ t('plan.page.rebuild') }}</button>
          </p>
          <!-- The server keeps a finished plan: until more is published, a new goal would find no lesson. -->
          <p v-else-if="data.pathFinished" class="callout is-info" data-testid="plan-path-finished">
            <IconGlyph name="info" :size="18" />
            <span>{{ t('plan.page.pathFinished') }}</span>
            <span class="callout-actions">
              <RouterLink class="btn btn-link" to="/student/practice">{{ t('common.openPractice') }}</RouterLink>
              <RouterLink class="btn btn-link" :to="{ name: 'student-classes-find' }">{{
                t('plan.page.findClasses')
              }}</RouterLink>
            </span>
          </p>
          <p v-else-if="data.progress.status === 'COMPLETE'" class="callout is-info" data-testid="plan-complete">
            <IconGlyph name="info" :size="18" />
            <span>{{ t('plan.page.planComplete') }}</span>
            <button class="btn btn-link" type="button" @click="openUpdate">{{ t('plan.retake.setNewGoal') }}</button>
          </p>
          <p v-else-if="data.progress.status === 'NO_LESSONS'" class="callout is-info" data-testid="no-plan-lessons">
            <IconGlyph name="info" :size="18" />
            <span>{{ t('plan.cards.noLessonsHint') }}</span>
            <RouterLink class="btn btn-link" to="/student/practice">{{ t('common.openPractice') }}</RouterLink>
          </p>
          <PlanPath :plan="data" live :picked="picked" @pick="trackSave(togglePick($event))" />
          <p v-if="pickError" class="field-error" role="alert" data-testid="pick-error">{{ pickError }}</p>
        </section>

        <aside class="panel plan-rail">
          <section v-if="tasks.length" class="plan-rail-block" aria-labelledby="plan-week-heading">
            <h2 id="plan-week-heading" class="card-title">{{ t('plan.page.thisWeek') }}</h2>
            <ul class="plan-tasks" :aria-label="t('plan.page.tasksLabel')" data-testid="plan-tasks">
              <li v-for="task in tasks" :key="task.key" :class="{ 'is-done': task.done }">
                <span class="plan-task-box" aria-hidden="true">
                  <IconGlyph v-if="task.done" name="check" :size="14" />
                </span>
                <span class="plan-task-copy">
                  <RouterLink v-if="task.to && !task.done" :to="task.to" class="plan-task-title">{{
                    task.title
                  }}</RouterLink>
                  <span v-else class="plan-task-title">{{ task.title }}</span>
                  <span class="type-caption">{{ task.meta }}</span>
                </span>
                <span class="sr-only">{{ task.done ? t('plan.page.taskDone') : t('plan.page.taskToDo') }}</span>
              </li>
            </ul>
          </section>
          <PlanOutcomes :plan="data" heading-tag="h2" />
          <!-- Learners can report suggestions when SparkBot helped build the plan, or ask for its help once it can give
               it. -->
          <div class="plan-ai-note" data-testid="plan-ai-note">
            <IconGlyph :name="data.aiAssisted ? 'magic' : 'info'" :size="14" />
            <p>
              {{ data.aiAssisted ? t('plan.page.aiNote') : t('plan.path.rulesNote') }}
              <PlanReportLink v-if="data.aiAssisted" :plan="data" @sent="showToast(t('aiSafety.reportSent'))" />
              <template v-else-if="data.sparkBotCanHelp">
                {{ t('plan.page.sparkBotCanHelp') }}
                <button
                  class="btn btn-link plan-report-link"
                  type="button"
                  data-testid="plan-ask-sparkbot"
                  @click="openUpdate"
                >
                  {{ t('plan.page.rebuild') }}
                </button>
              </template>
            </p>
          </div>
        </aside>
      </div>
    </template>

    <AppOverlay
      :open="updating"
      variant="drawer"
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
        <IconGlyph name="alert" :size="18" /><span>{{ actionError }}</span>
      </p>
      <template v-if="drawerOptions">
        <p
          v-if="data && deadlinePassed(data.goal.deadline, effectiveToday) && !deadlineReady(draft)"
          class="callout is-compact"
          role="status"
          data-testid="deadline-passed"
        >
          <IconGlyph name="calendar" :size="16" /><span>{{
            t(data.goal.deadline === effectiveToday ? 'plan.page.deadlineToday' : 'plan.page.deadlinePassed')
          }}</span>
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
      <ResourcePanel
        v-else
        :resource="options"
        :loading-title="t('plan.page.optionsLoading')"
        :loading-message="t('plan.check.loadingHint')"
        :error-title="t('plan.page.optionsError')"
      />
      <template #footer>
        <p v-if="rebuilding" class="type-caption is-far-left" role="status">{{ t('plan.page.updatingPlan') }}</p>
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
    <ConfirmDialog v-if="leaveDialog.open" v-bind="leaveDialog" :message="discardMessage" />
    <ConfirmDialog
      v-else
      :open="discarding"
      :title="t(unconfirmed ? 'plan.page.checkSavedTitle' : 'plan.page.discardTitle')"
      :message="discardMessage"
      :confirm-label="t(unconfirmed ? 'plan.page.closeAndReload' : 'plan.page.discardChanges')"
      :cancel-label="t('common.keepEditing')"
      @confirm="discardChanges"
      @cancel="discarding = false"
    />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import '@/styles/plan.css'

import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink, useRoute, type RouteLocationRaw } from 'vue-router'

import { planApi } from '@/api/plan'
import AppOverlay from '@/components/common/AppOverlay.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import GoalForm from '@/components/plan/GoalForm.vue'
import {
  deadlinePassed,
  deadlineReady,
  draftFromPlan,
  emptyDraft,
  sameGoal,
  withoutPassedDeadline,
  type GoalDraft,
} from '@/components/plan/goalDraft'
import {
  goalTitle,
  levelSpan,
  paceDaily,
  planExpired,
  planWhenLine,
  practiceSetTitle,
} from '@/components/plan/planFormat'
import { LEVEL_KEYS } from '@/components/plan/planLabels'
import PlanOutcomes from '@/components/plan/PlanOutcomes.vue'
import PlanPath from '@/components/plan/PlanPath.vue'
import PlanReportLink from '@/components/plan/PlanReportLink.vue'
import { usePlanOptions } from '@/components/plan/usePlanOptions'
import { planGoalSubmission } from '@/components/plan/planGoalSubmission'
import { canTalkWithXiaomei, usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { usePlanPick } from '@/components/plan/usePlanPick'
import PageHeaderBlock from '@/components/layout/PageHeaderBlock.vue'
import { practiceSetRoute } from '@/config/practiceActivities'
import { classLessonRoute } from '@/utils/classes'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { pauseDuringNavigation, useQuerySync } from '@/composables/usePageNavigation'
import { useDeferredReload, useRequestFailure, useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { planPathBundle } from '@/plugins/planPathMessages'
import type { LearningPlan } from '@/types/plan'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { formText } from '@/utils/formText'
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
const syncQuery = useQuerySync()
const { t, locale } = useLocalMessages({ plan: planPathBundle })
const { toast, showToast } = useToast()
// Xiaomei is offered when she can reply in text or the server names a live video deployment.
const { liveVideoDeploymentId } = usePublicPlatformSettings()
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

const { picked, picking, togglePick, pickError, whenSaved } = usePlanPick(data, () => t('plan.path.pickError'))
const { session, isStale } = useStaleGuard().captureSession()

// A background read must not replace the edit base or reset an optimistic class pick.
const editing = computed(() => updating.value || rebuilding.value || picking.value)
const refreshPlan = useDeferredReload(resource, editing)
onDataChange(['progress', 'study', 'ai', 'day', 'resume'], refreshPlan)
onDataChange(['day'], () => {
  if (updating.value) void options.refresh()
})

/**
 * The drawer opens on the plan's own goal: there is nothing to rebuild until the learner changes it (S12.11), unless the
 * plan can start again.
 */
const baselineDraft = computed(() =>
  data.value ? draftFromPlan({ ...data.value, today: effectiveToday.value }) : null,
)
const goalChanged = computed(() => (baselineDraft.value ? !sameGoal(draft.value, baselineDraft.value) : false))
/**
 * A plan whose Learn lessons are done, a lagging one, one that new lessons came into, or one built without SparkBot once
 * it can help can start again today with the same goal: from the next lesson, with new weeks.
 */
const canStartAgain = computed(() => {
  if (!data.value) return false
  const { status, lessonsAdded } = data.value.progress
  const learnDone = status === 'COMPLETE' || status === 'CLASSES_LEFT'
  return (
    data.value.sparkBotCanHelp || lessonsAdded || learnDone || (status === 'BEHIND' && data.value.weeks.current > 1)
  )
})
const dirty = computed(() => updating.value && (goalChanged.value || unconfirmed.value))
const discardMessage = computed(() => t(unconfirmed.value ? 'plan.page.updateUnconfirmed' : 'plan.page.discardMessage'))
const { leaveDialog, trackSave } = useEditorLeaveGuard((route) => route.name === 'student-plan', dirty)
const otherGoalMissing = computed(
  () => draft.value.reason === 'OTHER' && !formText(draft.value.reasonText) && !formText(draft.value.goalText),
)
const canRebuild = computed(() =>
  Boolean(
    data.value &&
    !data.value.pathFinished &&
    !hasServerMessage(actionFailure.value?.reason, SERVER_MESSAGE.PATH_FINISHED) &&
    options.data.value &&
    !options.busy.value &&
    (goalChanged.value || canStartAgain.value) &&
    deadlineReady(draft.value) &&
    !otherGoalMissing.value,
  ),
)

const ended = computed(() => {
  if (!data.value) return false
  const { progress, pathFinished, goal } = data.value
  return planExpired({ status: progress.status, pathFinished }, goal.deadline, effectiveToday.value)
})

const goalLine = computed(() => {
  const plan = data.value
  if (!plan) return ''
  const goal = goalTitle(t, plan.goal.title, plan.goal.reason)
  const when = planWhenLine(t, locale.value, {
    ended: ended.value,
    deadline: plan.goal.deadline,
    milestoneDate: plan.milestone?.date ?? null,
    week: plan.weeks.current,
    totalWeeks: plan.weeks.total,
  })
  return `${goal} · ${when}`
})

const tasks = computed<{ key: string; done: boolean; title: string; meta: string; to: RouteLocationRaw | null }[]>(() =>
  (data.value?.thisWeek ?? [])
    .filter(
      (task) =>
        task.kind !== 'XIAOMEI' ||
        task.done ||
        canTalkWithXiaomei(task.textConversationAvailable, liveVideoDeploymentId.value),
    )
    .map((task, index) => {
      const key = `${task.kind}-${index}`
      switch (task.kind) {
        case 'LEARN_DONE':
          return {
            key,
            done: true,
            title: task.title,
            meta: t('plan.page.learnDone', { day: formatDate(task.doneOn, { weekday: 'long' }, locale.value) }),
            to: null,
          }
        case 'LEARN_NEXT': {
          const isCheckpoint = task.lessonKind === 'CHECKPOINT'
          return {
            key,
            done: false,
            title: task.title,
            meta: t(isCheckpoint ? 'plan.page.learnCheckpoint' : 'plan.page.learnNext', { minutes: task.minutes }),
            to: { name: 'student-learn-lesson', params: { lessonId: task.lessonId } },
          }
        }
        case 'CLASS_NEXT':
          return {
            key,
            done: false,
            title: task.title,
            meta: t('plan.page.classNext', { title: task.classTitle }),
            to: classLessonRoute(task.classId, task.lessonId),
          }
        case 'PRACTICE':
          return {
            key,
            done: false,
            title: practiceSetTitle(t, task.practiceType, task.title),
            meta: t('plan.page.practice'),
            to: practiceSetRoute(task.practiceType, task.practiceSetId),
          }
        case 'XIAOMEI':
          return {
            key,
            done: task.done,
            title: t('plan.page.xiaomei'),
            meta: t('plan.page.xiaomeiMeta'),
            to: { name: 'student-ai', params: { tab: 'talk' } },
          }
      }
    }),
)

const goalSubmission = planGoalSubmission('active')

function openUpdate(): void {
  if (!data.value || data.value.pathFinished || !baselineDraft.value) return
  goalSubmission.reset()
  unconfirmed.value = false
  draft.value = baselineDraft.value
  actionFailure.value = null
  updating.value = true
  if (!options.data.value) {
    if (!options.loading.value) void options.reload()
  } else if (data.value.today > options.data.value.today) {
    void options.refresh()
  }
}

// Either the options or a conflicting plan can bring a newer platform day.
watch(effectiveToday, (today) => {
  if (updating.value) draft.value = withoutPassedDeadline(draft.value, today)
})

/** Cancel, × and Escape: changes to the goal are lost on close, so the learner confirms that first (X2.31). */
function closeUpdate(): void {
  if (dirty.value) discarding.value = true
  else updating.value = false
}

/** The confirm dialog closes before the drawer, so focus goes back to "Update my goal". */
async function discardChanges(): Promise<void> {
  discarding.value = false
  await nextTick()
  if (isStale()) return
  if (unconfirmed.value) {
    // Drop the uncertain version and share the single refresh queued for the end of editing.
    resource.replace(null)
    refreshPlan()
  }
  updating.value = false
}

function rebuild(): void {
  if (rebuilding.value || !canRebuild.value) return
  void trackSave(saveGoal())
}

/** SparkBot was expected to help, but the rules built the plan again: it failed, or the day's requests just ran out. */
function updatedText(updated: LearningPlan, sparkBotOffered: boolean): string {
  const unanswered = !updated.aiAssisted && (sparkBotOffered || updated.sparkBotCanHelp)
  return t(unanswered ? 'plan.page.updatedWithoutSparkBot' : 'plan.page.updated')
}

async function saveGoal(): Promise<boolean> {
  if (!data.value || isStale()) return false
  rebuilding.value = true
  actionFailure.value = null
  const target = draft.value
  const { id: base, sparkBotCanHelp: sparkBotOffered } = data.value
  const language = locale.value
  try {
    await whenSaved()
    if (isStale()) return false
    const updated = await goalSubmission.send(target, language, base)
    notifyDataChanged('study', session, { current: !isStale() })
    if (isStale()) return false
    resource.replace(updated)
    updating.value = false
    showToast(updatedText(updated, sparkBotOffered))
    return true
  } catch (reason) {
    const changed = hasServerMessage(reason, SERVER_MESSAGE.PLAN_CHANGED)
    const finished = hasServerMessage(reason, SERVER_MESSAGE.PATH_FINISHED)
    const needsCheck = unconfirmed.value || isWriteOutcomeUnknown(reason) || changed || finished
    const latest = needsCheck && !isStale() ? await planApi.plan().catch(() => undefined) : undefined
    if (needsCheck) notifyDataChanged('study', session, { current: !isStale() })
    if (isStale()) return false
    if (latest && (latest.id !== base || changed || finished)) {
      // A different goal belongs to another update. Keep local edits until the learner cancels or submits again.
      const edited = goalChanged.value
      const goalMatches = latest.id !== base && sameGoal(target, draftFromPlan(latest))
      resource.replace(latest)
      if (goalMatches || !edited) {
        updating.value = false
        showToast(goalMatches ? updatedText(latest, sparkBotOffered) : t('plan.page.planReloaded'))
        return goalMatches
      }
      unconfirmed.value = false
      actionFailure.value = {
        reason: null,
        fallback: () =>
          latest.pathFinished
            ? t('plan.page.pathFinished')
            : t('plan.page.goalConflict', { goal: goalTitle(t, latest.goal.title, latest.goal.reason) }),
      }
    } else {
      unconfirmed.value = needsCheck && !finished
      // The server confirmed completion even though the readback failed. Refresh once the draft closes.
      if (finished) refreshPlan()
      else if (apiErrorStatus(reason) === 400) void options.refresh()
      actionFailure.value = { reason, fallback: () => t('plan.page.rebuildError') }
    }
    await nextTick()
    errorNotice.value?.focus()
    return false
  } finally {
    if (!isStale()) rebuilding.value = false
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
    syncQuery({ query, hash: route.hash })
  },
  { immediate: true },
)
pauseDuringNavigation(openFromQuery)
</script>
