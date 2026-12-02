<template>
  <div ref="setupRef" class="plan-setup focus-theme focus-theme-plan">
    <FocusTopBar
      :label="topLabel"
      :close-label="t('plan.setup.closeLabel')"
      :close-disabled="actionBusy || hasPlanAlready"
      :progress="topProgress"
      :progress-label="t('plan.setup.progressLabel')"
      @close="requestClose"
    />
    <h1 class="sr-only">{{ t('plan.setup.title') }}</h1>
    <!--
      Exit or "Start my path" failure. A plan built more than a day ago (409) is built again from the same answers; a
      plan whose goal date has passed (409) needs a new date first, so its goal opens with the date to pick again.
    -->
    <div
      v-if="setupError"
      ref="setupErrorRef"
      class="callout is-danger plan-setup-error"
      role="alert"
      tabindex="-1"
      :data-testid="setupError.testId"
    >
      <span>{{ setupError.message }}</span>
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
    </div>

    <StatePanel
      v-if="loading"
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
      <ol
        v-if="step !== 'welcome' && step !== 'saved' && step !== 'skipped'"
        class="setup-milestones"
        :aria-label="t('plan.setup.progressLabel')"
      >
        <li
          v-for="(item, index) in WELCOME_STEPS"
          :key="item.title"
          :aria-current="index === currentMilestone ? 'step' : undefined"
          :class="{ 'is-past': index < currentMilestone }"
        >
          <span>{{ index + 1 }}/{{ WELCOME_STEPS.length }}</span> {{ t(item.title) }}
        </li>
      </ol>
      <!-- Welcome -->
      <section v-if="step === 'welcome'" class="plan-center" aria-labelledby="plan-welcome-title">
        <h2 id="plan-welcome-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.welcomeTitle') }}</h2>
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
      <section v-else-if="step === 'level'" class="focus-stage plan-question" aria-labelledby="plan-level-title">
        <div class="plan-question-head">
          <h2 id="plan-level-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.levelTitle') }}</h2>
        </div>
        <PlanChoiceGrid
          :choices="selfLevelChoices"
          :selected="levelChoice ? [levelChoice] : []"
          :label="t('plan.setup.levelTitle')"
          variant="rows"
          :columns="2"
          test-id="self-level-choices"
          @toggle="levelChoice = $event"
        />
        <p class="callout is-compact">
          <IconGlyph name="info" :size="16" /><span>{{ t('plan.setup.checkInfo') }}</span>
        </p>
        <!-- Brand new learners start from the first lesson (S1.32); anyone else can still skip the check. -->
        <p>
          <button
            v-if="levelChoice === 'NEW'"
            class="btn btn-link"
            type="button"
            data-testid="take-check"
            @click="startCheck"
          >
            {{ t('plan.setup.takeCheckInstead') }}
          </button>
          <button v-else class="btn btn-link" type="button" data-testid="skip-check" @click="skipCheck">
            {{ t('plan.setup.skipCheck') }}
          </button>
        </p>
      </section>

      <!-- Level check -->
      <LevelCheckRunner
        v-else-if="step === 'check'"
        :start-level="setupOptions.checkStarts[selfLevel]"
        :paused="leaving"
        @progress="checkProgress"
        @finished="checkFinished"
      />
      <section
        v-else-if="step === 'checkDone' && check"
        class="plan-center"
        aria-live="polite"
        data-testid="level-check-done"
      >
        <h2 class="focus-headline" tabindex="-1">
          {{ t('plan.check.startingLevel', { level: t(LEVEL_KEYS[check.result.level]) }) }}
        </h2>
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
      <section v-else-if="step === 'result' && plan" class="focus-stage plan-wide" aria-labelledby="plan-result-title">
        <h2 id="plan-result-title" class="focus-headline" tabindex="-1">{{ t('plan.setup.resultTitle') }}</h2>
        <PlanResult :plan="plan" :skipped-check="!check" @reported="reported" @daily-goal="showToast" />
      </section>

      <!-- Path -->
      <PlanSetupPath
        v-else-if="step === 'path' && plan"
        :plan="plan"
        :picked="picked"
        :pick-error="pickError"
        :starting="actionBusy"
        @pick="togglePick"
        @reported="reported"
      />

      <section v-else-if="finished" class="plan-center" aria-labelledby="plan-finished-title">
        <h2 id="plan-finished-title" class="focus-headline" tabindex="-1">
          {{ t(step === 'saved' ? 'plan.setup.pathSaved' : 'plan.setup.setupSkipped') }}
        </h2>
      </section>

      <AppOverlay
        theme="path"
        :open="editing"
        :title="t('plan.setup.editTitle')"
        test-id="edit-goal-dialog"
        @close="cancelEdit"
      >
        <template v-if="editDraft">
          <p
            v-if="deadlinePassed(draft.deadline, setupOptions.today) && !deadlineReady(editDraft)"
            class="callout is-compact"
            role="status"
            data-testid="edit-deadline-passed"
          >
            <IconGlyph name="calendar" :size="16" /><span>{{ t('plan.page.deadlinePassed') }}</span>
          </p>
          <GoalForm v-model="editDraft" :options="setupOptions" :sections="['goals', 'deadline']" compact />
        </template>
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
        <button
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

    <!-- × and "Set up later" ask first (X2.01); once the plan is built, leaving loses more and says so (X2.28). -->
    <ConfirmDialog
      theme="study"
      :open="leaving"
      :title="plan ? t('plan.setup.readyTitle') : t('plan.setup.laterTitle')"
      :message="plan ? t('plan.setup.readyMessage') : t('plan.setup.laterMessage')"
      :confirm-label="plan ? t('plan.setup.discardDraft') : t('plan.setup.setUpLater')"
      :cancel-label="t('plan.setup.keepGoing')"
      :busy="pendingAction === 'skip'"
      @confirm="finishSetup('skip')"
      @cancel="leaving = false"
    />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import '@/styles/learn-shared.css'
import '@/styles/plan.css'
import '@/styles/plan-setup.css'

import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import AppOverlay from '@/components/common/AppOverlay.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import GoalForm, { type Section } from '@/components/plan/GoalForm.vue'
import {
  deadlinePassed,
  deadlineReady,
  emptyDraft,
  goalInput,
  sameGoal,
  type GoalDraft,
} from '@/components/plan/goalDraft'
import LevelCheckRunner from '@/components/plan/LevelCheckRunner.vue'
import PlanChoiceGrid, { type PlanChoice } from '@/components/plan/PlanChoiceGrid.vue'
import { FOCUS_FOR_SKILL, LEVEL_KEYS, SELF_LEVELS, type SelfLevelChoice } from '@/components/plan/planLabels'
import PlanResult from '@/components/plan/PlanResult.vue'
import PlanSetupPath from '@/components/plan/PlanSetupPath.vue'
import { planGoalSubmission, usePlanBuilder, type BuiltPlan } from '@/components/plan/usePlanBuilder'
import { usePlanOptions } from '@/components/plan/usePlanOptions'
import { usePlanPick } from '@/components/plan/usePlanPick'
import { invalidateHintSettings } from '@/composables/useHintSettings'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { usePageActive, usePageRedirect } from '@/composables/usePageNavigation'
import { useToast } from '@/composables/useToast'
import { planPathMessages } from '@/plugins/planPathMessages'
import { planSetupMessages } from '@/plugins/planSetupMessages'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import type { LevelCheckAnswer, LevelCheckStep } from '@/types/learn'
import type { LearningPlan, PlanOptions, PlanSelfLevel } from '@/types/plan'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/**
 * The learning plan setup after sign-up (focus mode, about 3 minutes): why, the goal, the goal date (picked on a
 * calendar, or No date) with the daily time, how much Mandarin, the level check, the focus, then the plan is built
 * (with SparkBot, or from rules when it is unavailable) as a draft, revealed for the learner to confirm, and shown as a
 * road map; "Start my path" makes the draft the learner's plan. "Set up later" (× asks first) leaves for Home and
 * discards a draft. A learner who already has a plan is sent to My learning plan, where the goal and the level change.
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
  icon?: string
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
const BEFORE_CHECK = 45
const AFTER_CHECK = 72

/** Progress through the goal, assessment and final plan review, including the optional level check. */
const STEP_PROGRESS: Record<Step, number> = {
  welcome: 0,
  why: 8,
  goal: 20,
  pace: 32,
  level: BEFORE_CHECK,
  check: BEFORE_CHECK,
  checkDone: AFTER_CHECK,
  focus: 77,
  building: 84,
  result: 90,
  path: 96,
  saved: 100,
  skipped: 100,
}

const router = useRouter()
const { t, locale } = useLocalMessages({ plan: [planSummaryMessages, planSetupMessages, planPathMessages] })
const { toast, showToast } = useToast()
const options = usePlanOptions()
/**
 * Whether the learner already has a plan. The setup builds a first plan; a learner who has one (back from the plan, a
 * refresh after it was built, a bookmark) changes it on My learning plan ("Update my goal", "Retake level check"), so a
 * second setup cannot replace its goal and level from a fresh start.
 */
const existing = useResource(planApi.overview)

const step = ref<Step>('welcome')
const finished = computed(() => step.value === 'saved' || step.value === 'skipped')
const draft = ref<GoalDraft>(emptyDraft())
const editDraft = ref<GoalDraft | null>(null)
const levelChoice = ref<SelfLevelChoice | null>(null)
/** The question of the level check on screen, as its `progress` event tells it; null until the first one is in. */
const checkQuestion = ref<{ answered: number; max: number } | null>(null)
/** The finished level check; null when it was skipped. */
const check = ref<{
  answers: LevelCheckAnswer[]
  result: NonNullable<LevelCheckStep['result']>
  runToken: string | null
} | null>(null)
const plan = ref<LearningPlan | null>(null)
const leaving = ref(false)
const pendingAction = ref<'confirm' | 'skip' | 'rebuild' | null>(null)
const starting = computed(() => pendingAction.value === 'confirm')
const actionBusy = computed(() => pendingAction.value !== null)
const setupError = ref<{ message: string; action?: 'rebuild' | 'pickDate' | null; testId?: string } | null>(null)
const setupErrorRef = ref<HTMLElement | null>(null)
const setupRef = ref<HTMLElement | null>(null)
const editing = ref(false)
const canSaveEdit = computed(
  () =>
    editDraft.value !== null &&
    !options.refreshing.value &&
    deadlineReady(editDraft.value) &&
    !sameGoal(editDraft.value, draft.value),
)
const isUnmounted = useIsUnmounted()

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
    if (isUnmounted() || leaving.value || editing.value || setupError.value) return
    window.scrollTo?.({ top: 0 })
    if (nextStep !== 'check') {
      setupRef.value?.querySelector<HTMLElement>('h2[tabindex="-1"]')?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' },
)

const { picked, togglePick, pickError, whenSaved } = usePlanPick(plan, () => t('plan.path.pickError'))

function applyBuiltPlan({ plan: built, draft: committedDraft }: BuiltPlan): void {
  if (committedDraft) draft.value = committedDraft
  editDraft.value = null
  plan.value = built
  step.value = 'result'
}

const builder = usePlanBuilder({
  isBuilding: () => step.value === 'building' && pendingAction.value === null,
  canStart: () => pendingAction.value === null && !finished.value,
  beforeRequest: whenSaved,
  onStart: () => {
    step.value = 'building'
  },
  onBuilt: applyBuiltPlan,
  fallbackError: () => t('plan.setup.buildError'),
})
const { buildError, buildErrorStatus, buildErrorReason, retry: retryBuild } = builder
const LEVEL_CHECK_RESTART_MESSAGES = [
  SERVER_MESSAGE.RESTART_LEVEL_CHECK,
  SERVER_MESSAGE.FINISH_LEVEL_CHECK_FIRST,
  SERVER_MESSAGE.QUESTION_NOT_IN_LEVEL_CHECK,
] as const

const needsCheckRestart = computed(
  () =>
    buildErrorStatus.value === 400 &&
    LEVEL_CHECK_RESTART_MESSAGES.some((message) => hasServerMessage(buildErrorReason.value, message)),
)

watch(
  buildError,
  (error) => {
    if (error && step.value === 'building') {
      void restoreFocusIfDropped(
        () => setupRef.value?.querySelector<HTMLElement>('.state-panel button'),
        () => !isUnmounted() && step.value === 'building',
      )
    }
  },
  { flush: 'post' },
)

/** A plan built before this visit: the overview is read once, when the setup opens. */
const hasPlanAlready = computed(() => Boolean(existing.data.value?.plan))
/** Reading the choices and the learner's plan, or on the way to the plan they already have. */
const loading = computed(() => options.loading.value || existing.loading.value || hasPlanAlready.value)
const loadError = computed(() => options.error.value ?? existing.error.value)
/** The setup's choices once the setup can be used: they are in, and the learner has no plan yet (or built it here). */
const setupOptions = computed(() => (loading.value || loadError.value !== null ? null : options.data.value))

const pageActive = usePageActive()
usePageRedirect(() => (hasPlanAlready.value ? { name: 'student-plan' } : null), pageActive)

function reloadPage(): void {
  if (options.error.value !== null) void options.reload()
  if (existing.error.value !== null) void existing.reload()
}

const selfLevel = computed<PlanSelfLevel>(() => (levelChoice.value ? SELF_LEVELS[levelChoice.value].self : 'NOT_SURE'))

const selfLevelChoices = computed<PlanChoice<SelfLevelChoice>[]>(() =>
  (Object.keys(SELF_LEVELS) as SelfLevelChoice[]).map((value) => {
    const level = SELF_LEVELS[value]
    return { value, label: t(level.label), hint: t(level.hint), icon: level.icon, tag: level.tag ? t(level.tag) : null }
  }),
)

const suggestedFocus = computed(() => {
  const skill = check.value?.result.newSkills[0]
  return skill ? FOCUS_FOR_SKILL[skill] : null
})

const formStep = computed(() => FORM_STEPS[step.value])

const currentMilestone = computed(() => {
  if (['why', 'goal', 'pace'].includes(step.value)) return 0
  if (['level', 'check', 'checkDone'].includes(step.value)) return 1
  return 2
})

const topLabel = computed(() =>
  t(step.value === 'check' || step.value === 'checkDone' ? 'plan.check.label' : 'plan.setup.stepPlan'),
)

/** Each question advances the assessment's share of the setup progress. */
const topProgress = computed(() => {
  if (!setupOptions.value) return null
  const question = step.value === 'check' ? checkQuestion.value : null
  if (!question) return STEP_PROGRESS[step.value]
  const share = question.max > 0 ? Math.min((question.answered + 0.5) / question.max, 1) : 0
  return BEFORE_CHECK + (AFTER_CHECK - BEFORE_CHECK) * share
})

const whyReady = computed(
  () => draft.value.reason !== null && (draft.value.reason !== 'OTHER' || draft.value.reasonText.trim() !== ''),
)

/** The step's actions, only once the page knows the setup is for this learner. */
const footer = computed<{ primary: FooterAction; secondary?: FooterAction; note?: string } | null>(() => {
  if (!setupOptions.value) return null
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
          check.value ? 'checkDone' : 'level',
          options.refreshing.value || !deadlineReady(draft.value),
        ),
      }
    case 'level':
      return {
        secondary: { label: t('plan.common.back'), run: returnToPace },
        primary:
          levelChoice.value === 'NEW'
            ? { label: t('plan.setup.startFirstLesson'), run: skipCheck }
            : { label: t('plan.setup.startCheck'), run: startCheck, disabled: levelChoice.value === null },
      }
    case 'checkDone':
      return {
        secondary: { label: t('plan.common.back'), run: returnToPace },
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

/** Close leaves directly while loading, on load error, or once setup is done; otherwise asks before discarding. */
function requestClose(): void {
  if (actionBusy.value || hasPlanAlready.value) return
  if (finished.value || !setupOptions.value) void openHome()
  else leaving.value = true
}

/** Checks the intended result after a missing receipt; an older skip alone cannot confirm this draft was discarded. */
async function setupActionApplied(action: 'confirm' | 'skip', draftId: number | undefined): Promise<boolean> {
  if (action === 'confirm') return draftId !== undefined && (await planApi.plan())?.id === draftId
  const [home, remaining] = await Promise.all([planApi.home(), draftId === undefined ? null : planApi.plan(true)])
  return home.setupState === 'SKIPPED' && remaining === null
}

/** Save outstanding picks before confirming or discarding the draft, then open Home for the same session. */
async function finishSetup(action: 'confirm' | 'skip'): Promise<void> {
  if (pendingAction.value !== null || finished.value) return
  pendingAction.value = action
  const version = getAuthSessionVersion()
  const stillHere = () => !isUnmounted() && version === getAuthSessionVersion()
  const hadPickError = pickError.value !== null
  setupError.value = null
  let builtDuringSkip: BuiltPlan | null = null
  try {
    // Discard after a draft already being built has reached the server, even if that build failed.
    if (action === 'skip') {
      builtDuringSkip = await builder.waitForPending()
    }
    await whenSaved()
    if (!stillHere()) return
    if (action === 'confirm' && !hadPickError && pickError.value !== null) return
    const draftId = builtDuringSkip?.plan.id ?? plan.value?.id
    await planApi[action](draftId).catch(async (reason: unknown) => {
      if (!stillHere() || !isWriteOutcomeUnknown(reason)) throw reason
      if (!(await setupActionApplied(action, draftId).catch(() => false))) throw reason
    })
    if (action === 'confirm' && version === getAuthSessionVersion()) invalidateHintSettings()
    if (stillHere()) {
      leaving.value = false
      step.value = action === 'confirm' ? 'saved' : 'skipped'
      await openHome()
    }
  } catch (reason) {
    if (!stillHere()) return
    if (action === 'skip') {
      leaving.value = false
      // Never leave the learner stranded on the infinite building spinner if skip fails after aborting the build.
      if (step.value === 'building') {
        if (builtDuringSkip) applyBuiltPlan(builtDuringSkip)
        else backFromBuildError()
      }
      setupError.value = {
        message: isWriteOutcomeUnknown(reason)
          ? t('plan.setup.skipUnconfirmed')
          : resolveApiError(reason, t('plan.setup.skipError')),
      }
    } else {
      setupError.value = {
        message: isWriteOutcomeUnknown(reason)
          ? t('plan.setup.startUnconfirmed')
          : resolveApiError(reason, t('plan.setup.startError')),
        action: startErrorAction(reason),
        testId: 'plan-start-error',
      }
    }
    await nextTick()
    if (stillHere()) setupErrorRef.value?.focus()
  } finally {
    if (stillHere()) pendingAction.value = null
  }
}

async function openHome(): Promise<void> {
  if (!pageActive.value) return
  setupError.value = null
  try {
    await router.push({ name: 'student-home' })
  } catch (reason) {
    if (!isUnmounted()) {
      setupError.value = { message: resolveApiError(reason) }
      await nextTick()
      if (!isUnmounted()) setupErrorRef.value?.focus()
    }
  }
}

function clearExpiredDeadline(goal: GoalDraft, today?: string): GoalDraft {
  return deadlinePassed(goal.deadline, today) ? { ...goal, deadline: undefined } : goal
}

/** Refreshes `setupOptions.today` on day rollover so passed target dates are cleared and disabled. */
async function refreshOptions(): Promise<PlanOptions | null> {
  const fresh = await options.refresh()
  if (!fresh) return null
  if (editDraft.value) editDraft.value = clearExpiredDeadline(editDraft.value, fresh.today)
  if (!plan.value) draft.value = clearExpiredDeadline(draft.value, fresh.today)
  return fresh
}

function returnToPace(): void {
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

/** The way on from a refused "Start my path": build again, or (the goal date has passed) pick a new date first. */
function startErrorAction(reason: unknown): 'rebuild' | 'pickDate' | null {
  if (apiErrorStatus(reason) !== 409 || hasServerMessage(reason, SERVER_MESSAGE.PLAN_CHANGED)) return null
  return hasServerMessage(reason, SERVER_MESSAGE.GOAL_DATE_PASSED) ? 'pickDate' : 'rebuild'
}

async function buildAgain(): Promise<void> {
  if (pendingAction.value !== null || finished.value || step.value !== 'path') return
  pendingAction.value = 'rebuild'
  const session = getAuthSessionVersion()
  let fresh: PlanOptions | null
  try {
    fresh = await refreshOptions()
  } finally {
    if (!isUnmounted() && pendingAction.value === 'rebuild') pendingAction.value = null
  }
  if (
    isUnmounted() ||
    session !== getAuthSessionVersion() ||
    leaving.value ||
    pendingAction.value !== null ||
    finished.value ||
    step.value !== 'path'
  ) {
    return
  }
  const today = fresh?.today ?? setupOptions.value?.today
  if (deadlinePassed(draft.value.deadline, today)) {
    setupError.value = null
    openGoalEditor(draft.value, { clearDeadline: true, refresh: false })
    return
  }
  if (check.value) {
    runGoalRebuild(draft.value)
  } else {
    build()
  }
}

function openGoalEditor(source: GoalDraft, { clearDeadline = false, refresh = true } = {}): void {
  editDraft.value = clearDeadline
    ? { ...source, deadline: undefined }
    : clearExpiredDeadline({ ...source }, setupOptions.value?.today)
  editing.value = true
  if (refresh) void refreshOptions()
}

function cancelEdit(): void {
  editDraft.value = null
  editing.value = false
}

/** Building again with the same date would be refused, so the goal opens with no date chosen. */
function pickNewDate(): void {
  if (actionBusy.value || finished.value) return
  setupError.value = null
  openGoalEditor(draft.value, { clearDeadline: true })
}

function startCheck(): void {
  plan.value = null
  editDraft.value = null
  check.value = null
  checkQuestion.value = null
  step.value = 'check'
}

/** "Brand new? Skip the check": start from the first lesson. */
function skipCheck(): void {
  levelChoice.value = 'NEW'
  check.value = null
  step.value = 'focus'
}

function checkProgress(answered: number, max: number): void {
  checkQuestion.value = { answered, max }
}

function checkFinished(
  answers: LevelCheckAnswer[],
  result: NonNullable<LevelCheckStep['result']>,
  runToken: string | null = null,
): void {
  check.value = { answers, result, runToken }
  step.value = 'checkDone'
}

function currentLevelCheck() {
  const runToken = check.value?.runToken
  return {
    selfLevel: selfLevel.value,
    skipped: !check.value,
    answers: check.value?.answers ?? [],
    ...(runToken ? { runToken } : {}),
  }
}

function build(): void {
  editDraft.value = null
  const goal = goalInput(draft.value)
  const levelCheck = currentLevelCheck()
  void builder.run(async () => ({ plan: await planApi.build({ goal, levelCheck, language: locale.value }) }))
}

function openEdit(): void {
  if (actionBusy.value || finished.value) return
  openGoalEditor(editDraft.value ?? draft.value)
}

const goalSubmission = planGoalSubmission()

function runGoalRebuild(targetDraft: GoalDraft, commitDraft?: GoalDraft): void {
  if (!commitDraft) editDraft.value = null
  const goal = goalInput(targetDraft)
  const levelCheck = currentLevelCheck()
  const language = locale.value
  void builder.run(async () => {
    try {
      const base = plan.value?.id
      const updated = await goalSubmission.send(targetDraft, language, base)
      return { plan: updated, draft: commitDraft }
    } catch (reason) {
      if (apiErrorStatus(reason) === 409 && hasServerMessage(reason, SERVER_MESSAGE.BUILD_PLAN_FIRST)) {
        return { plan: await planApi.build({ goal, levelCheck, language }), draft: commitDraft }
      }
      throw reason
    }
  })
}

/** "Save and rebuild": the level check result stays; the plan is rebuilt for the new goal. */
function rebuild(): void {
  if (!canSaveEdit.value || !editDraft.value) return
  const nextDraft = { ...editDraft.value }
  editing.value = false
  runGoalRebuild(nextDraft, nextDraft)
}

function reported(): void {
  showToast(t('aiSafety.reportSent'))
}
</script>
