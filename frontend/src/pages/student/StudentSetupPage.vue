<template>
  <div ref="setupRef" class="plan-setup">
    <FocusTopBar
      :label="topLabel"
      :close-label="t('plan.setup.closeLabel')"
      :close-text="showSkipLabel ? t('plan.setup.skipSetup') : undefined"
      :close-disabled="actionBusy || hasPlanAlready"
      :progress="topProgress"
      :progress-label="t('plan.setup.progressLabel')"
      @close="requestClose"
    />
    <h1 class="sr-only">{{ t('plan.setup.title') }}</h1>
    <!--
      Exit or "Start my path" failure. A plan built more than a day ago (409) is built again from the same answers; a
      plan whose goal date has passed (409) needs a new date first, so its goal opens with the date to pick again; one
      that another tab replaced (409) gives way to the latest.
    -->
    <div
      v-if="setupError"
      ref="setupErrorRef"
      class="callout is-danger plan-setup-error"
      role="alert"
      tabindex="-1"
      :data-testid="setupError.testId"
    >
      <IconGlyph name="alert" :size="18" />
      <span>{{ setupError.message() }}</span>
      <button
        v-if="setupError.action === 'rebuild'"
        class="btn btn-secondary btn-sm"
        type="button"
        :disabled="actionBusy || options.refreshing.value"
        :aria-busy="pendingAction === 'rebuild' || undefined"
        data-testid="setup-build-again"
        @click="buildAgain"
      >
        {{ t('plan.setup.buildAgain') }}
      </button>
      <button
        v-else-if="setupError.action === 'pickDate'"
        class="btn btn-secondary btn-sm"
        type="button"
        :disabled="actionBusy"
        data-testid="setup-pick-new-date"
        @click="pickNewDate"
      >
        {{ t('plan.setup.editGoal') }}
      </button>
      <button
        v-else-if="setupError.action === 'latest'"
        class="btn btn-secondary btn-sm"
        type="button"
        :disabled="actionBusy"
        :aria-busy="pendingAction === 'latest' || undefined"
        data-testid="setup-show-latest"
        @click="followLatestPlan"
      >
        {{ t('plan.setup.showLatest') }}
      </button>
    </div>

    <section v-if="finished" class="plan-center" aria-labelledby="plan-finished-title">
      <h2 id="plan-finished-title" class="focus-headline" tabindex="-1">
        {{ t(step === 'saved' ? 'plan.setup.pathSaved' : 'plan.setup.setupSkipped') }}
      </h2>
    </section>
    <StatePanel
      v-else-if="redirectFailed"
      heading-tag="h2"
      tone="error"
      :title="t('common.errorTitle')"
      :message="t('common.openPageError')"
      spacious
      @retry="retryRedirect"
    />
    <StatePanel
      v-else-if="loading"
      heading-tag="h2"
      tone="loading"
      :title="t('plan.page.loading')"
      :message="t('plan.check.loadingHint')"
      spacious
    />
    <StatePanel
      v-else-if="!setupOptions"
      heading-tag="h2"
      tone="error"
      :title="t('plan.page.loadError')"
      :message="loadError"
      spacious
      @retry="reloadPage"
    />

    <template v-else>
      <!-- Welcome -->
      <section v-if="step === 'welcome'" class="plan-center" aria-labelledby="plan-welcome-title">
        <h2 id="plan-welcome-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.welcomeTitle') }}</h2>
        <DataNotice
          v-if="existing.data.value?.waiting === undefined"
          :error="t('plan.setup.draftReadError')"
          @retry="existing.clearAndReload"
        />
        <ol class="plan-welcome-steps">
          <li v-for="(item, index) in WELCOME_STEPS" :key="item.title">
            <span class="plan-welcome-number" aria-hidden="true">{{ index + 1 }}</span>
            <span class="plan-welcome-copy">
              <strong>{{ t(item.title) }}</strong>
              <span>{{ t(item.hint) }}</span>
            </span>
          </li>
        </ol>
        <p class="plan-form-note"><IconGlyph name="clock" :size="16" />{{ t('plan.setup.welcomeNote') }}</p>
      </section>

      <!-- Why, the goal, when and how much time, the focus -->
      <section
        v-else-if="formStep"
        :key="step"
        class="focus-stage plan-question"
        :aria-labelledby="`plan-${step}-title`"
      >
        <div class="plan-question-head">
          <h2 :id="`plan-${step}-title`" class="focus-headline" tabindex="-1">{{ t(formStep.title) }}</h2>
          <p v-if="formStep.lead">{{ t(formStep.lead) }}</p>
        </div>
        <GoalForm
          v-model="draft"
          :options="setupOptions"
          :sections="formStep.sections"
          :suggested-focus="suggestedFocus"
        />
        <p v-if="step === 'focus' && suggestedFocus" class="plan-form-note" data-testid="focus-suggested">
          <IconGlyph name="magic" :size="14" />{{ t('plan.setup.suggestedNote') }}
        </p>
      </section>

      <!-- How much Mandarin -->
      <PlanSetupLevel
        v-else-if="step === 'level'"
        v-model="levelChoice"
        :note="checkUnavailable ? t('plan.setup.noCheck') : startingLevel"
      />

      <!-- Level check -->
      <LevelCheckRunner
        v-else-if="step === 'check'"
        :paused="leaving || outage"
        @progress="checkQuestion = $event"
        @unavailable="noPlacement"
        @finished="checkFinished"
      >
        <button type="button" class="btn btn-link" data-testid="change-level" @click="step = 'level'">
          {{ t('plan.setup.changeLevel') }}
        </button>
      </LevelCheckRunner>
      <section
        v-else-if="step === 'checkDone' && check"
        class="plan-center"
        aria-live="polite"
        data-testid="level-check-done"
      >
        <h2 class="focus-headline" tabindex="-1">{{ startingLevel }}</h2>
      </section>

      <!-- Building -->
      <template v-else-if="step === 'building'">
        <StatePanel
          v-if="buildError"
          heading-tag="h2"
          tone="error"
          :title="t('plan.setup.buildError')"
          :message="buildError"
          spacious
        >
          <template #actions>
            <button class="btn btn-secondary" type="button" @click="backFromBuildError">
              {{ t('plan.common.back') }}
            </button>
            <button
              v-if="needsCheckRestart"
              class="btn btn-primary"
              type="button"
              data-testid="setup-restart-check"
              @click="startCheck"
            >
              {{ t('plan.retake.startAgain') }}
            </button>
            <template v-else>
              <button
                v-if="buildErrorStatus === 400"
                class="btn btn-secondary"
                type="button"
                data-testid="setup-edit-pace"
                @click="editGoalFromBuildError"
              >
                {{ t('plan.setup.editGoal') }}
              </button>
              <button class="btn btn-primary" type="button" @click="retryBuild">{{ t('common.retry') }}</button>
            </template>
          </template>
        </StatePanel>
        <div v-else class="plan-center" role="status">
          <span class="spinner" aria-hidden="true" />
          <h2 id="plan-building-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.buildingTitle') }}</h2>
        </div>
      </template>

      <!-- Result -->
      <section
        v-else-if="step === 'result' && shownPlan"
        class="focus-stage plan-wide"
        aria-labelledby="plan-result-title"
      >
        <h2 id="plan-result-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.resultTitle') }}</h2>
        <PlanResult :plan="shownPlan" @reported="reported" @daily-goal="showToast" />
      </section>

      <!-- Path -->
      <PlanSetupPath
        v-else-if="step === 'path' && shownPlan"
        :plan="shownPlan"
        :picked="picked"
        :pick-error="pickError"
        :busy="actionBusy"
        @pick="trackSave(togglePick($event))"
        @reported="reported"
      />

      <AppOverlay :open="editing" :title="t('plan.setup.editTitle')" test-id="edit-goal-dialog" @close="cancelEdit">
        <p v-if="replaced && plan" class="callout is-info" role="status" data-testid="setup-goal-conflict">
          <IconGlyph name="info" :size="18" />
          <span>{{ t('plan.page.goalConflict', { goal: goalTitle(t, plan.goal.title, plan.goal.reason) }) }}</span>
        </p>
        <GoalForm
          v-if="editDraft"
          v-model="editDraft"
          :options="setupOptions"
          :sections="['goals', 'deadline']"
          :saved-deadline="originalDeadline"
          compact
        />
        <template #footer>
          <button class="btn btn-secondary" type="button" @click="cancelEdit">
            {{ t('common.cancel') }}
          </button>
          <button
            class="btn btn-primary"
            type="button"
            :disabled="!canSaveEdit"
            data-testid="save-rebuild"
            @click="rebuild"
          >
            {{ t('plan.setup.saveRebuild') }}
          </button>
        </template>
      </AppOverlay>
    </template>

    <FocusFooter v-if="footer">
      <template #start>
        <button
          v-if="footer.secondary"
          class="btn btn-secondary btn-lg"
          type="button"
          data-testid="setup-secondary"
          :disabled="actionBusy"
          @click="footer.secondary.run"
        >
          <IconGlyph v-if="footer.secondary.icon" :name="footer.secondary.icon" :size="18" />
          {{ footer.secondary.label }}
        </button>
      </template>
      <template v-if="footer.note" #default>
        <span role="status">{{ footer.note }}</span>
      </template>
      <template #end>
        <!-- Each step has a button of its own, so that a double click does not go through two steps. -->
        <button
          :key="step"
          class="btn btn-primary btn-lg"
          type="button"
          data-testid="setup-primary"
          :disabled="footer.primary.disabled"
          :aria-busy="(starting && step === 'path') || undefined"
          @click="footer.primary.run"
        >
          {{ footer.primary.label }}
        </button>
      </template>
    </FocusFooter>

    <!-- × and "Set up later" ask first; once the plan is built, leaving loses more and says so. -->
    <ConfirmDialog
      :open="leaving"
      :title="plan ? t('plan.setup.readyTitle') : t('plan.setup.laterTitle')"
      :message="plan ? t('plan.setup.readyMessage') : t('plan.setup.laterMessage')"
      :confirm-label="plan ? t('plan.setup.discardDraft') : t('plan.setup.setUpLater')"
      :cancel-label="t('plan.setup.keepGoing')"
      :busy="pendingAction === 'skip'"
      @confirm="finishSetup('skip')"
      @cancel="leaving = false"
    />
    <ConfirmDialog
      v-bind="leaveDialog"
      :open="outage || (leaveDialog.open && !!plan)"
      :message="t(outage ? 'plan.setup.outageMessage' : 'plan.setup.leaveEditedGoal')"
      :cancel-label="t('plan.setup.keepGoing')"
    />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import '@/styles/learn-shared.css'
import '@/styles/plan.css'
import '@/styles/plan-setup.css'

import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'

import { planApi } from '@/api/plan'
import AppOverlay from '@/components/common/AppOverlay.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph, { type IconName } from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import GoalForm, { type Section } from '@/components/plan/GoalForm.vue'
import {
  deadlinePassed,
  deadlineReady,
  draftFromPlan,
  emptyDraft,
  sameGoal,
  withoutPassedDeadline,
  type GoalDraft,
} from '@/components/plan/goalDraft'
import LevelCheckRunner from '@/components/plan/LevelCheckRunner.vue'
import { goalTitle } from '@/components/plan/planFormat'
import { FOCUS_FOR_SKILL, LEVEL_KEYS, SELF_LEVELS, type SelfLevelChoice } from '@/components/plan/planLabels'
import PlanResult from '@/components/plan/PlanResult.vue'
import PlanSetupLevel from '@/components/plan/PlanSetupLevel.vue'
import PlanSetupPath from '@/components/plan/PlanSetupPath.vue'
import { planBuildSubmission, planGoalSubmission } from '@/components/plan/planGoalSubmission'
import { saveSetup, type SetupAction } from '@/components/plan/saveSetup'
import { usePlanOptions } from '@/components/plan/usePlanOptions'
import { usePlanPick } from '@/components/plan/usePlanPick'
import { onDataChange } from '@/composables/dataChanges'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { usePageActive, usePageRedirect } from '@/composables/usePageNavigation'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { planPathBundle } from '@/plugins/planPathMessages'
import type { LevelCheckAnswer, LevelCheckResult } from '@/types/learn'
import type { BuildPlanPayload, LearningPlan } from '@/types/plan'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { ratioPercent } from '@/utils/format'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/**
 * The learning plan setup after sign-up (focus mode, about 3 minutes): why, the goal, the goal date (picked on a
 * calendar, or No date) with the daily time, self-placement or a level check, the focus, then the plan is built
 * (with SparkBot, or from rules when it is unavailable) as a draft, revealed for the learner to confirm, and shown as a
 * road map; "Start my path" makes the draft the learner's plan. "Set up later" (×, and Back once a question is
 * answered, ask first) leaves for Home and discards a draft. A learner who already has a plan is sent to My learning
 * plan, where the goal and the level change.
 */
type Step =
  | 'welcome'
  | 'why'
  | 'goal'
  | 'pace'
  | 'level'
  | 'check'
  | 'checkDone'
  | 'focus'
  | 'building'
  | 'result'
  | 'path'
  | 'saved'
  | 'skipped'

interface FooterAction {
  label: string
  run: () => void
  disabled?: boolean
  icon?: IconName
}

interface SetupError {
  message: () => string
  action?: 'rebuild' | 'pickDate' | 'latest' | null
  testId?: string
}

/** The steps that ask for part of the goal. */
const FORM_STEPS: Partial<Record<Step, { title: string; lead?: string; sections: Section[] }>> = {
  why: { title: 'plan.setup.whyTitle', lead: 'plan.setup.whyLead', sections: ['reason'] },
  goal: { title: 'plan.setup.goalTitle', lead: 'plan.setup.goalLead', sections: ['goals'] },
  pace: { title: 'plan.setup.paceTitle', sections: ['deadline', 'pace'] },
  focus: { title: 'plan.setup.focusTitle', lead: 'plan.setup.focusLead', sections: ['focus'] },
}

const WELCOME_STEPS = [
  { title: 'plan.setup.stepGoal', hint: 'plan.setup.stepGoalHint' },
  { title: 'plan.setup.stepLevel', hint: 'plan.setup.stepLevelHint' },
  { title: 'plan.setup.stepPlan', hint: 'plan.setup.stepPlanHint' },
] as const

/** Where the bar stands on "How much Mandarin do you know?", the last step before the level check. */
const BEFORE_CHECK = 80

/**
 * The steps up to the level check fill the bar to there, and the check carries on from it; the steps after the check
 * leave it full.
 */
const STEP_PROGRESS: Partial<Record<Step, number>> = {
  welcome: 0,
  why: 20,
  goal: 40,
  pace: 60,
  level: BEFORE_CHECK,
  check: BEFORE_CHECK,
}

const router = useRouter()
const { t, locale } = useLocalMessages({ plan: planPathBundle })
const { toast, showToast } = useToast()
const setupSession = useStaleGuard().captureSession()
const { isStale } = setupSession
const options = usePlanOptions()
/**
 * Whether the learner already has a plan. The setup builds a first plan; a learner who has one (back from the plan, a
 * refresh after it was built, a bookmark) changes it on My learning plan ("Update my goal", "Retake level check"), so a
 * second setup cannot replace its goal and level from a fresh start.
 */
const existing = useResource(async () => {
  if (isStale()) return null
  const { plan } = await planApi.overview()
  if (isStale()) return null
  // A plan that was built but not started waits on the server for a day: a reload goes on with it.
  // Null means no draft. A failed read leaves the welcome screen available with a retry.
  const waiting = plan ? null : await planApi.plan(true).catch(() => undefined)
  return isStale() ? null : { plan, waiting }
})
/** A plan built before this visit or in another tab: the overview is read when the setup opens and after a conflict. */
const hasPlanAlready = computed(() => Boolean(existing.data.value?.plan))

const step = ref<Step>('welcome')
const finished = computed(() => step.value === 'saved' || step.value === 'skipped')
const draft = ref<GoalDraft>(emptyDraft())
const editDraft = ref<GoalDraft | null>(null)
const levelChoice = ref<SelfLevelChoice | null>(null)
const checkUnavailable = ref(false)
const resumeResultAfterDateFix = ref(false)
/** The question of the level check on screen, as its `progress` event tells it; null until the first one is in. */
const checkQuestion = ref<{ answered: number; max: number } | null>(null)
/** The finished level check; null when it was skipped. */
const check = ref<{
  answers: LevelCheckAnswer[]
  result: LevelCheckResult
  runToken: string
} | null>(null)
/** "Your starting level: HSK 1 (Basic)", once the check has a result. */
const startingLevel = computed(() =>
  check.value ? t('plan.check.startingLevel', { level: t(LEVEL_KEYS[check.value.result.level]) }) : undefined,
)
const plan = shallowRef<LearningPlan | null>(null)
const reportedPlanId = ref<number | null>(null)
/** The result and the path both offer "Report": sent from one of them, it shows on the other too. */
const shownPlan = computed(
  () => plan.value && { ...plan.value, reported: plan.value.reported || plan.value.id === reportedPlanId.value },
)
const closeRequested = ref(false)
// A restored draft leaves an expired date unselected. Keep the saved date for the message and rebuild check.
const originalDeadline = computed(() =>
  draft.value.deadline === undefined ? plan.value?.goal.deadline : draft.value.deadline,
)
const editedGoal = computed(() => editDraft.value !== null && !sameGoal(editDraft.value, draft.value))
// Back can leave a saved draft on the server. Protect local edits without discarding that draft.
const unsaved = computed(() => {
  if (finished.value || hasPlanAlready.value) return false
  return plan.value ? editedGoal.value : draft.value.reason !== null
})
// `outage`: the service went away. The answers can wait here for it, while "Set up later" could not be saved now.
const { leaveDialog, outage, trackSave } = useEditorLeaveGuard((route) => route.name === 'student-setup', unsaved)
const leaving = computed({
  get: () => closeRequested.value || (leaveDialog.value.open && !outage.value && !plan.value),
  set: (open) => {
    closeRequested.value = open
    if (!open) leaveDialog.value.onCancel()
  },
})
const pendingAction = ref<SetupAction | 'rebuild' | 'latest' | null>(null)
const starting = computed(() => pendingAction.value === 'confirm')
const actionBusy = computed(() => pendingAction.value !== null)
const setupError = shallowRef<SetupError | null>(null)
const setupErrorRef = ref<HTMLElement | null>(null)
const setupRef = ref<HTMLElement | null>(null)
const editing = ref(false)
/** The goal being edited belongs to a draft that another tab has replaced since. */
const replaced = ref(false)
const canSaveEdit = computed(
  () => editDraft.value !== null && editedGoal.value && !options.refreshing.value && deadlineReady(editDraft.value),
)

watch(
  step,
  () => {
    setupError.value = null
  },
  { flush: 'sync' },
)

watch(
  step,
  (nextStep) => {
    if (isStale() || leaving.value || editing.value || setupError.value) return
    window.scrollTo({ top: 0 })
    if (nextStep !== 'check') {
      setupRef.value?.querySelector<HTMLElement>('h2[tabindex="-1"]')?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' },
)

const { picked, togglePick, pickError, whenSaved } = usePlanPick(plan, () => t('plan.path.pickError'), 'draft')

const {
  failure: buildFailure,
  error: buildError,
  errorStatus: buildErrorStatus,
  errorReason: buildErrorReason,
} = useRequestFailure((reason) => resolveApiError(reason, t('plan.setup.buildError')))
const goalSubmission = planGoalSubmission('draft')
const submitBuild = planBuildSubmission()
let pendingBuild: Promise<LearningPlan | null> | null = null
const LEVEL_CHECK_RESTART_MESSAGES = [
  SERVER_MESSAGE.RESTART_LEVEL_CHECK,
  SERVER_MESSAGE.FINISH_LEVEL_CHECK_FIRST,
  SERVER_MESSAGE.QUESTION_NOT_IN_LEVEL_CHECK,
] as const

const needsCheckRestart = computed(() =>
  LEVEL_CHECK_RESTART_MESSAGES.some((message) => hasServerMessage(buildErrorReason.value, message)),
)

watch(
  buildError,
  (error) => {
    if (error && step.value === 'building') {
      void restoreFocusIfDropped(
        () => setupRef.value?.querySelector<HTMLElement>('.state-panel button'),
        () => !isStale() && step.value === 'building',
      )
    }
  },
  { flush: 'post' },
)

/** Reading the choices and the learner's plan, or on the way to the plan they already have. */
const loading = computed(() => options.loading.value || existing.loading.value || hasPlanAlready.value)
const loadError = computed(() => options.error.value ?? existing.error.value)
/** The setup's choices once the setup can be used: they are in, and the learner has no plan yet (or built it here). */
const setupOptions = computed(() => (loading.value || loadError.value !== null ? null : options.data.value))
const showSkipLabel = computed(() => step.value === 'check' || (!finished.value && !loading.value && !!loadError.value))

watch(
  () => existing.data.value?.waiting,
  (waiting) => {
    if (waiting && step.value === 'welcome' && !plan.value) showDraft(waiting)
  },
)

const pageActive = usePageActive()
const { redirectFailed, retryRedirect } = usePageRedirect(
  () => (hasPlanAlready.value ? { name: 'student-plan' } : null),
  pageActive,
)

function reloadPage(): void {
  if (options.error.value !== null) void options.reload()
  if (existing.error.value !== null) void existing.reload()
}

// Backtracking must never carry a signed run or suggested focus into a different placement.
watch(levelChoice, () => {
  checkUnavailable.value = false
  check.value = null
})

const suggestedFocus = computed(() => {
  const skill = check.value?.result.newSkills[0]
  return skill ? FOCUS_FOR_SKILL[skill] : null
})

const formStep = computed(() => FORM_STEPS[step.value])

/**
 * The top bar names the flow: the plan (while it is built too), or the level check while it runs; the bar alone
 * shows where the learner is.
 */
const topLabel = computed(() =>
  t(step.value === 'check' || step.value === 'checkDone' ? 'plan.check.label' : 'plan.setup.stepPlan'),
)

/**
 * One bar for the whole setup: it never goes back when the level check starts. The check's questions fill the rest of
 * the bar, half a question ahead while one is being answered, and only its result completes it.
 */
const topProgress = computed(() => {
  if (!setupOptions.value) return null
  const question = step.value === 'check' ? checkQuestion.value : null
  if (!question) return STEP_PROGRESS[step.value] ?? 100
  const share = ratioPercent(question.answered + 0.5, question.max) / 100
  return Math.min(BEFORE_CHECK + (100 - BEFORE_CHECK) * share, 99)
})

const whyReady = computed(
  () => draft.value.reason !== null && (draft.value.reason !== 'OTHER' || formText(draft.value.reasonText) !== ''),
)

/** Home stays available after a confirmed skip even if the setup choices never loaded. */
const footer = computed<{ primary: FooterAction; secondary?: FooterAction; note?: string } | null>(() => {
  if (!finished.value && !setupOptions.value) return null
  const back = (to: Step): FooterAction => ({ label: t('plan.common.back'), run: () => (step.value = to) })
  const continueTo = (to: Step, disabled = false): FooterAction => ({
    label: t('plan.common.continue'),
    run: () => (step.value = to),
    disabled,
  })
  switch (step.value) {
    case 'saved':
    case 'skipped':
      return { primary: { label: t('nav.home'), run: openHome } }
    case 'welcome':
      return {
        secondary: { label: t('plan.setup.setUpLater'), run: () => (leaving.value = true) },
        primary: { label: t('plan.setup.letsStart'), run: () => (step.value = 'why') },
      }
    case 'why':
      return { secondary: back('welcome'), primary: continueTo('goal', !whyReady.value) }
    case 'goal':
      return { secondary: back('why'), primary: continueTo('pace') }
    case 'pace':
      return {
        secondary: back('goal'),
        primary: continueTo(
          resumeResultAfterDateFix.value && check.value ? 'checkDone' : 'level',
          options.refreshing.value || !deadlineReady(draft.value),
        ),
        // The date looks optional beside a daily time that is chosen already.
        note: deadlineReady(draft.value) ? undefined : t('plan.setup.dateNeeded'),
      }
    case 'level':
      return {
        secondary: { label: t('plan.common.back'), run: returnToPace },
        primary:
          levelChoice.value === 'NOT_SURE' && !check.value
            ? { label: t('plan.setup.startCheck'), run: startCheck }
            : continueTo(check.value ? 'checkDone' : 'focus', levelChoice.value === null),
      }
    case 'checkDone':
      return {
        secondary: back('level'),
        primary: continueTo('focus'),
      }
    case 'focus':
      return {
        secondary: back(check.value ? 'checkDone' : 'level'),
        primary: { label: t('plan.page.buildPlan'), run: build },
      }
    case 'result':
      return {
        secondary: { label: t('plan.setup.editGoal'), run: openEdit, icon: 'pen' },
        primary: { label: t('plan.setup.showPath'), run: () => (step.value = 'path') },
      }
    case 'path':
      return {
        secondary: back('result'),
        note: plan.value?.aiAssisted ? undefined : t('plan.path.rulesNote'),
        primary: {
          label: starting.value ? t('plan.setup.starting') : t('plan.setup.startPath'),
          run: () => finishSetup('confirm'),
          disabled: actionBusy.value,
        },
      }
    default:
      return null
  }
})

/** Home sends NOT_STARTED learners back here, so even a failed load needs a confirmed deferral before leaving. */
function requestClose(): void {
  if (actionBusy.value || hasPlanAlready.value) return
  if (finished.value) void openHome()
  else leaving.value = true
}

/** Says above the step what went wrong, and takes the focus there. */
async function showSetupError(error: SetupError): Promise<void> {
  setupError.value = error
  await nextTick()
  setupErrorRef.value?.focus()
}

function recoverFailedSkip(builtDuringSkip: LearningPlan | null): void {
  leaving.value = false
  // A skip takes over the build. Restore its result or leave the spinner if skipping fails.
  if (step.value !== 'building') return
  if (builtDuringSkip) applyBuiltPlan(builtDuringSkip)
  else backFromBuildError()
}

/** Save outstanding picks before confirming or discarding the draft, then open Home for the same session. */
async function finishSetup(action: SetupAction): Promise<void> {
  if (isStale() || actionBusy.value || finished.value) return
  pendingAction.value = action
  const hadPickError = pickError.value !== null
  setupError.value = null
  let builtDuringSkip: LearningPlan | null = null
  try {
    // Discard after a draft already being built has reached the server, even if that build failed.
    if (action === 'skip' && pendingBuild) {
      builtDuringSkip = await pendingBuild.catch(() => null)
    }
    await whenSaved()
    if (isStale()) return
    if (action === 'confirm' && !hadPickError && pickError.value !== null) return
    await saveSetup(action, builtDuringSkip?.id ?? plan.value?.id, setupSession)
    if (isStale()) return
    leaving.value = false
    step.value = action === 'confirm' ? 'saved' : 'skipped'
    await openHome()
  } catch (reason) {
    if (isStale()) return
    const skip = action === 'skip'
    if (skip) recoverFailedSkip(builtDuringSkip)
    await showSetupError({
      message: () =>
        isWriteOutcomeUnknown(reason)
          ? t(skip ? 'plan.setup.skipUnconfirmed' : 'plan.setup.startUnconfirmed')
          : resolveApiError(reason, t(skip ? 'plan.setup.skipError' : 'plan.setup.startError')),
      action: setupErrorAction(action, reason),
      testId: skip ? undefined : 'plan-start-error',
    })
  } finally {
    if (!isStale()) pendingAction.value = null
  }
}

async function openHome(): Promise<void> {
  if (isStale() || !pageActive.value) return
  setupError.value = null
  const failed = await router.push({ name: 'student-home' }).catch(() => true)
  if (!failed || isStale() || !pageActive.value) return
  await showSetupError({ message: () => t('common.openPageError') })
}

/** Refreshes `setupOptions.today` on day rollover so passed target dates are cleared and disabled. */
onDataChange(['day'], () => {
  if (!finished.value && !hasPlanAlready.value) void refreshOptions()
})

async function refreshOptions(): Promise<void> {
  const fresh = await options.refresh()
  if (!fresh) return
  if (editDraft.value) editDraft.value = withoutPassedDeadline(editDraft.value, fresh.today)
  if (!plan.value) draft.value = withoutPassedDeadline(draft.value, fresh.today)
}

function returnToPace(): void {
  // Only a date correction from a failed build should bypass the level picker on the way back.
  resumeResultAfterDateFix.value = step.value === 'building'
  step.value = 'pace'
  void refreshOptions()
}

function backFromBuildError(): void {
  step.value = plan.value ? 'result' : 'focus'
}

function editGoalFromBuildError(): void {
  if (plan.value) {
    step.value = 'result'
    openEdit()
  } else {
    returnToPace()
  }
}

/**
 * The way on from a refusal: see the plan that replaced this one, or for "Start my path" build again or (the goal date
 * has passed) pick a new date first.
 */
function setupErrorAction(action: SetupAction, reason: unknown): SetupError['action'] {
  if (hasServerMessage(reason, SERVER_MESSAGE.PLAN_CHANGED)) return 'latest'
  if (action === 'skip' || apiErrorStatus(reason) !== 409) return null
  return hasServerMessage(reason, SERVER_MESSAGE.GOAL_DATE_PASSED) ? 'pickDate' : 'rebuild'
}

/** Shows a draft from the server: the one waiting when the setup opens, or the one that replaced this page's. */
function showDraft(waiting: LearningPlan): void {
  const { placed, selfSelected } = waiting.level
  levelChoice.value = !selfSelected ? 'NOT_SURE' : placed === 'NEW_TO_MANDARIN' ? 'NEW' : placed
  // The signed check of this page, if any, placed the draft that is gone.
  check.value = null
  draft.value = draftFromPlan(waiting)
  plan.value = waiting
  step.value = 'result'
}

/**
 * Another tab or device has replaced the draft on screen or started a plan, so no request for this one can succeed.
 * Goes on from what the server has now: a started plan opens on My learning plan, a newer draft is shown here. A goal
 * edited meanwhile stays open to save over it.
 */
async function followLatestPlan(): Promise<void> {
  if (isStale() || actionBusy.value) return
  const refusal = buildFailure.value
  buildFailure.value = null
  pendingAction.value = 'latest'
  await existing.reload()
  if (isStale()) return
  pendingAction.value = null
  if (existing.error.value !== null || existing.data.value?.waiting === undefined) {
    buildFailure.value = refusal
    if (existing.error.value === null) showToast({ text: t('plan.page.loadError'), tone: 'error' })
    return
  }
  const { waiting } = existing.data.value
  if (hasPlanAlready.value) return
  // The answers of a first build are all here: building again replaces a draft made meanwhile.
  if (!plan.value) return build()
  setupError.value = null
  const edited = editDraft.value
  if (!waiting) {
    acceptGoalEdit()
    plan.value = null
    step.value = currentLevelCheck() ? 'focus' : 'level'
    return
  }
  editDraft.value = null
  showDraft(waiting)
  // This dialog only edits the goal choices, free text and date. Carry those over the latest
  // draft so saving here cannot silently undo its reason, daily time or focus.
  const changes = edited && {
    ...draft.value,
    goals: edited.goals,
    goalText: edited.goalText,
    deadline: edited.deadline,
  }
  if (changes && !sameGoal(changes, draft.value)) {
    replaced.value = true
    openGoalEditor(changes)
    return
  }
  showToast(t('plan.page.planReloaded'))
  // The button that asked for the latest plan has gone with its message.
  void restoreFocusIfDropped(
    () => setupRef.value?.querySelector<HTMLElement>('h2[tabindex="-1"]'),
    () => !isStale(),
  )
}

function retryBuild(): Promise<void> {
  return hasServerMessage(buildErrorReason.value, SERVER_MESSAGE.PLAN_CHANGED) ? followLatestPlan() : build()
}

/**
 * Reads the platform's day again first: a goal date that has passed meanwhile would be refused. Every other action
 * waits for it, so the learner is still on the path afterwards.
 */
async function buildAgain(): Promise<void> {
  if (isStale() || actionBusy.value) return
  pendingAction.value = 'rebuild'
  await refreshOptions()
  if (isStale()) return
  pendingAction.value = null
  if (deadlinePassed(originalDeadline.value, setupOptions.value?.today)) {
    setupError.value = null
    openGoalEditor(draft.value, { refresh: false })
    return
  }
  editDraft.value = null
  void build()
}

/** Opens the goal over the plan. */
function openGoalEditor(source: GoalDraft, { refresh = true } = {}): void {
  editDraft.value = withoutPassedDeadline(source, setupOptions.value?.today)
  editing.value = true
  if (refresh) void refreshOptions()
}

function cancelEdit(): void {
  editDraft.value = null
  editing.value = false
  replaced.value = false
}

/** Building again with the same date would be refused, so the goal opens with no date chosen. */
function pickNewDate(): void {
  if (actionBusy.value || finished.value) return
  setupError.value = null
  openGoalEditor({ ...draft.value, deadline: undefined })
}

function startCheck(): void {
  checkUnavailable.value = false
  // A missing draft can require a fresh check. Keep the goal the learner just submitted.
  acceptGoalEdit()
  plan.value = null
  check.value = null
  checkQuestion.value = null
  step.value = 'check'
}

function noPlacement(): void {
  checkUnavailable.value = true
  step.value = 'level'
}

function checkFinished(answers: LevelCheckAnswer[], result: LevelCheckResult, runToken: string): void {
  check.value = { answers, result, runToken }
  step.value = 'checkDone'
}

function currentLevelCheck(): BuildPlanPayload['levelCheck'] | null {
  const level = levelChoice.value ? SELF_LEVELS[levelChoice.value].self : 'NOT_SURE'
  if (level !== 'NOT_SURE') return { selfLevel: level, skipped: true, answers: [] }
  if (!check.value) return null
  const { answers, runToken } = check.value
  return { selfLevel: level, skipped: false, answers, runToken }
}

function acceptGoalEdit(): void {
  if (editDraft.value) draft.value = editDraft.value
  editDraft.value = null
}

function applyBuiltPlan(built: LearningPlan): void {
  acceptGoalEdit()
  plan.value = built
  step.value = 'result'
}

async function requestPlan(
  target: GoalDraft,
  placement: BuildPlanPayload['levelCheck'] | null,
  stillBuilding: () => boolean,
): Promise<LearningPlan | null> {
  const language = locale.value
  await whenSaved()
  if (!stillBuilding()) return null

  // Rebuild only the displayed draft, preserving its placement and class pick.
  if (plan.value) {
    try {
      return await goalSubmission.send(target, language, plan.value.id)
    } catch (reason) {
      const missingDraft = apiErrorStatus(reason) === 409 && hasServerMessage(reason, SERVER_MESSAGE.BUILD_PLAN_FIRST)
      if (!missingDraft || !stillBuilding()) throw reason
    }
  }

  if (placement) return submitBuild(target, language, placement)
  // The draft is gone. Keep the edited goal when asking the learner to choose their level again.
  acceptGoalEdit()
  plan.value = null
  step.value = 'level'
  return null
}

// A concurrent skip needs the resulting draft ID even when it takes over the screen.
async function build(): Promise<void> {
  if (isStale() || pendingBuild || actionBusy.value || finished.value) return
  // A draft opened again after a reload keeps its placement on the server; the signed check itself is gone.
  const placement = currentLevelCheck()
  if (!placement && !plan.value) {
    step.value = 'level'
    return
  }
  const stillBuilding = () => !isStale() && step.value === 'building' && !actionBusy.value
  const target = editDraft.value ?? draft.value
  // A platform-day refresh can clear a deadline after the learner has left the calendar.
  if (!deadlineReady(target)) {
    if (plan.value) openGoalEditor(target)
    else {
      resumeResultAfterDateFix.value = true
      step.value = 'pace'
    }
    return
  }
  buildFailure.value = null
  step.value = 'building'
  try {
    pendingBuild = requestPlan(target, placement, stillBuilding)
    const built = await pendingBuild
    if (built && stillBuilding()) applyBuiltPlan(built)
  } catch (reason) {
    if (stillBuilding()) buildFailure.value = { reason }
  } finally {
    pendingBuild = null
  }
}

function openEdit(): void {
  if (actionBusy.value || finished.value) return
  openGoalEditor(editDraft.value ?? draft.value)
}

function rebuild(): void {
  if (!canSaveEdit.value) return
  editing.value = false
  replaced.value = false
  void build()
}

function reported(): void {
  reportedPlanId.value = plan.value?.id ?? null
  showToast(t('aiSafety.reportSent'))
}
</script>
