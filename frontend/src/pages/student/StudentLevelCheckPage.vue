<template>
  <div ref="stageRef" class="plan-setup">
    <AppToast :message="toast" />
    <FocusTopBar
      :label="t('plan.check.label')"
      :close-label="t('plan.retake.leaveLabel')"
      :close-text="phase.kind === 'checking' && planSummary ? t('plan.retake.skipCheck') : undefined"
      :close-disabled="phase.kind === 'saving'"
      :progress="progress"
      :progress-label="t('plan.retake.title')"
      @close="close"
    />
    <h1 class="sr-only">{{ t('plan.retake.title') }}</h1>
    <p class="sr-only" role="status">{{ statusAnnouncement }}</p>

    <ResourcePanel
      v-if="overview.loading.value || overview.error.value"
      heading-tag="h2"
      spacious
      :resource="overview"
      :loading-title="t('plan.page.loading')"
      :loading-message="t('plan.check.loadingHint')"
      :error-title="t('plan.page.loadError')"
    />
    <StatePanel
      v-else-if="!planSummary"
      heading-tag="h2"
      tone="empty"
      icon="route"
      :title="t('plan.retake.noPlanTitle')"
      :message="t('plan.retake.noPlanMessage')"
      spacious
    >
      <template #actions>
        <RouterLink class="btn btn-primary" :to="{ name: 'student-setup' }">{{ t('plan.page.buildPlan') }}</RouterLink>
      </template>
    </StatePanel>

    <LevelCheckRunner
      v-else-if="phase.kind === 'checking'"
      ref="runner"
      :start-level="planSummary.level"
      :paused="leaveDialog.open"
      @progress="onProgress"
      @unavailable="phase = { kind: 'unavailable' }"
      @finished="finishCheck"
    />
    <section v-else-if="phase.kind === 'unavailable'" class="plan-center" data-testid="check-unavailable">
      <h2 ref="doneHeading" class="focus-headline" tabindex="-1">{{ t('plan.retake.unavailable') }}</h2>
      <RouterLink class="btn btn-primary" :to="planRoute">{{ t('plan.common.continue') }}</RouterLink>
    </section>
    <section v-else-if="phase.kind === 'review'" class="plan-center" data-testid="placement-result">
      <span class="plan-icon-tile is-lg" aria-hidden="true"><IconGlyph name="target" :size="28" /></span>
      <h2 ref="doneHeading" class="focus-headline" tabindex="-1">
        {{ t('plan.retake.reviewTitle', { result: t(LEVEL_KEYS[phase.result.level]) }) }}
      </h2>
      <p class="plan-center-lead">{{ t('plan.retake.reviewLead') }}</p>
    </section>
    <StatePanel
      v-else-if="phase.kind === 'saving'"
      heading-tag="h2"
      tone="loading"
      :title="t('plan.retake.saving')"
      :message="t('plan.check.loadingHint')"
      spacious
    />
    <StatePanel
      v-else-if="phase.kind === 'error'"
      heading-tag="h2"
      tone="error"
      :title="t(phase.unconfirmed ? 'plan.retake.saveUnconfirmed' : 'plan.retake.saveError')"
      :message="saveError"
      spacious
    >
      <template #actions>
        <button
          v-if="phase.restart"
          class="btn btn-primary"
          type="button"
          data-testid="retake-restart"
          @click="restartCheck"
        >
          {{ t('plan.retake.startAgain') }}
        </button>
        <button v-else class="btn btn-primary" type="button" @click="save(phase.answers, phase.runToken)">
          {{ t('common.retry') }}
        </button>
        <RouterLink v-if="phase.unconfirmed" class="btn btn-secondary" :to="planRoute" data-testid="retake-check-plan">
          {{ t('plan.cards.viewPlan') }}
        </RouterLink>
      </template>
    </StatePanel>
    <section v-else-if="outcome" class="plan-center" data-testid="level-check-done">
      <span class="plan-icon-tile is-lg" aria-hidden="true"><IconGlyph name="target" :size="28" /></span>
      <h2 ref="doneHeading" class="focus-headline" tabindex="-1">{{ outcome.title }}</h2>
      <p v-if="outcome.lead" class="plan-center-lead" data-testid="level-check-lead">{{ outcome.lead }}</p>
    </section>

    <FocusFooter v-if="phase.kind === 'review' && planSummary">
      <template #start>
        <button
          type="button"
          class="btn btn-secondary btn-lg"
          data-testid="apply-placement"
          @click="save(phase.answers, phase.runToken)"
        >
          {{ t('plan.retake.useLevel', { level: t(LEVEL_CODE_KEYS[phase.result.level]) }) }}
        </button>
      </template>
      <template #end>
        <RouterLink class="btn btn-primary btn-lg" :to="planRoute" data-testid="keep-level">
          {{ t('plan.retake.keepLevel', { level: t(LEVEL_CODE_KEYS[planSummary.level]) }) }}
        </RouterLink>
      </template>
    </FocusFooter>
    <FocusFooter v-else-if="outcome">
      <template v-if="outcome.canSetGoal" #start>
        <RouterLink
          class="btn btn-secondary btn-lg"
          :to="{ name: 'student-plan', query: { edit: 'goal' } }"
          data-testid="retake-new-goal"
        >
          {{ t('plan.retake.setNewGoal') }}
        </RouterLink>
      </template>
      <template #end>
        <RouterLink class="btn btn-primary btn-lg" :to="planRoute" data-testid="back-to-plan">
          {{ t('plan.common.continue') }}
        </RouterLink>
      </template>
    </FocusFooter>

    <ConfirmDialog
      :open="leaveDialog.open"
      :busy="leaveDialog.busy"
      :error="leaveDialog.error"
      :title="leaveDialog.title"
      :message="planSummary ? t('plan.retake.leaveMessage', { level: t(LEVEL_KEYS[planSummary.level]) }) : ''"
      :confirm-label="t('plan.retake.leave')"
      :cancel-label="t('plan.retake.keepGoing')"
      @confirm="leaveDialog.onConfirm"
      @cancel="leaveDialog.onCancel"
    />
  </div>
</template>

<script setup lang="ts">
import '@/styles/learn-shared.css'
import '@/styles/plan-setup.css'

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import LevelCheckRunner from '@/components/plan/LevelCheckRunner.vue'
import { planSubmission } from '@/components/plan/planGoalSubmission'
import { ladderRung, LEVEL_CODE_KEYS, LEVEL_KEYS } from '@/components/plan/planLabels'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { invalidateHintSettings } from '@/composables/useHintSettings'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageNavigation } from '@/composables/usePageNavigation'
import { notifyDataChanged } from '@/composables/useProgressRefresh'
import { useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { planSetupBundle } from '@/plugins/planSetupMessages'
import type { AppLanguage } from '@/types/api'
import type { LevelCheckAnswer, LevelCheckResult } from '@/types/learn'
import type { RetakeResult } from '@/types/plan'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import { restoreFocusIfDropped } from '@/utils/focus'
import { ratioPercent } from '@/utils/format'

/**
 * Retaking the level check from My learning plan (focus mode). It starts at the plan's level; the server verifies
 * the signed result and rebuilds the plan for a confirmed change (progress is kept). Leaving midway (also with
 * Back) asks first: the answers of this try are not saved and the level stays. The result leads with the level reached and
 * what it means for the plan; back on the plan a changed level is confirmed.
 */
const { toast, openPage } = usePageNavigation()
const { t, locale } = useLocalMessages({ plan: planSetupBundle })
const overview = useResource(planApi.overview)

type RetakePhase =
  | { kind: 'unavailable' }
  | { kind: 'checking' }
  | { kind: 'review'; answers: LevelCheckAnswer[]; result: LevelCheckResult; runToken: string }
  | { kind: 'saving' }
  | {
      kind: 'error'
      answers: LevelCheckAnswer[]
      runToken: string
      reason: unknown
      restart: boolean
      unconfirmed: boolean
      session: number
    }
  | { kind: 'done'; result: RetakeResult }

const planSummary = computed(() => overview.data.value?.plan ?? null)
const checkQuestion = ref<{ answered: number; max: number } | null>(null)
const phase = shallowRef<RetakePhase>({ kind: 'checking' })
const stageRef = ref<HTMLElement | null>(null)
const doneHeading = ref<HTMLElement | null>(null)
const retake = planSubmission<AppLanguage>()
const saveError = computed(() => (phase.value.kind === 'error' ? resolveApiError(phase.value.reason) : ''))
const { isUnmounted, captureSession } = useStaleGuard()
const runner = ref<InstanceType<typeof LevelCheckRunner> | null>(null)

/** This try ends unsaved when the learner leaves now: at its questions, or after a save that did not get through. */
const unsaved = computed(() => {
  const current = phase.value
  return current.kind === 'checking' || (current.kind === 'error' && !current.unconfirmed && !current.restart)
})
const { leaveDialog, askToLeave } = useEditorLeaveGuard(
  (route) => route.name === 'student-level-check',
  computed(() => unsaved.value && (phase.value.kind !== 'checking' || !!runner.value?.hasAnswers)),
  computed(() => phase.value.kind === 'saving'),
  () => t('plan.retake.leaveTitle'),
)

const progress = computed(() => {
  if (overview.loading.value || overview.error.value || !planSummary.value) return null
  if (phase.value.kind !== 'checking') return 100
  return checkQuestion.value ? ratioPercent(checkQuestion.value.answered + 0.5, checkQuestion.value.max) : null
})

/**
 * The result screen. The plan on this page is the one loaded before the retake, so its level and target are the ones
 * to compare with.
 */
const outcome = computed(() => {
  const before = planSummary.value
  if (phase.value.kind !== 'done' || !before) return null
  const value = phase.value.result
  const level = t(LEVEL_KEYS[value.level])
  const rung = ladderRung(value.level)
  const previous = ladderRung(before.level)
  if (rung === previous) {
    return {
      title: t('plan.retake.sameTitle', { level }),
      lead: value.changed ? t('plan.retake.changedLead') : t('plan.retake.sameLead'),
      canSetGoal: false,
    }
  }
  const target = ladderRung(before.targetLevel)
  const targetReached = rung > previous && rung >= target
  return {
    title: t(rung > previous ? 'plan.retake.upTitle' : 'plan.retake.downTitle', { level }),
    // Without a lesson to plan from the new level on, the learner keeps the plan they have at that level.
    lead: t(
      targetReached && rung === target
        ? 'plan.retake.targetLead'
        : value.changed
          ? 'plan.retake.changedLead'
          : 'plan.retake.sameLead',
    ),
    // A finished path stays until more lessons are published, so there is no new goal to set.
    canSetGoal: targetReached && !value.pathFinished,
  }
})

/** Back to the plan, which confirms a new level. */
const planRoute = computed<RouteLocationRaw>(() =>
  phase.value.kind === 'done' && phase.value.result.changed
    ? { name: 'student-plan', query: { updated: 'level' } }
    : { name: 'student-plan' },
)

const statusAnnouncement = computed(() => {
  if (outcome.value) return [outcome.value.title, outcome.value.lead].filter(Boolean).join(' ')
  return saveError.value
})

watch(
  phase,
  (next) => {
    if (next.kind === 'unavailable' || next.kind === 'review' || (next.kind === 'done' && outcome.value)) {
      void restoreFocusIfDropped(
        () => doneHeading.value,
        () => !isUnmounted(),
      )
    } else if (next.kind === 'error') {
      void restoreFocusIfDropped(
        () => stageRef.value?.querySelector<HTMLElement>('.state-panel button'),
        () => !isUnmounted(),
      )
    }
  },
  { flush: 'post' },
)

function onProgress(count: number, total: number): void {
  checkQuestion.value = { answered: count, max: total }
}

function restartCheck(): void {
  retake.reset()
  phase.value = { kind: 'checking' }
  checkQuestion.value = null
  // A plan can take a new level in another tab without a new id: a refused check may have started at the old one.
  void overview.clearAndReload()
}

/** A new entry level changes the required path. Confirm that change before saving. */
function finishCheck(answers: LevelCheckAnswer[], result: LevelCheckResult, runToken: string): void {
  const plan = planSummary.value
  if (plan && plan.level !== result.level) {
    phase.value = { kind: 'review', answers, result, runToken }
    return
  }
  void save(answers, runToken)
}

/** Skills can change even at the same level. A new or uncertain placement also invalidates hint rules. */
function refreshPlacement(session: number, levelMayHaveChanged: boolean): void {
  if (session !== getAuthSessionVersion()) return
  if (levelMayHaveChanged) invalidateHintSettings()
  notifyDataChanged('study', session, { current: !isUnmounted() })
}

onBeforeUnmount(() => {
  const state = phase.value
  if (state.kind === 'error' && state.unconfirmed) refreshPlacement(state.session, true)
})

async function save(sent: LevelCheckAnswer[], token: string): Promise<void> {
  const base = planSummary.value?.id
  if (base === undefined || phase.value.kind === 'saving') return
  const { session, isStale } = captureSession()
  leaveDialog.value.onCancel()
  const previouslyUnconfirmed = phase.value.kind === 'error' && phase.value.unconfirmed
  phase.value = { kind: 'saving' }
  try {
    const saved = await retake.send([base, sent, token], locale.value, (language, id) =>
      planApi.retake(sent, language, token, base, id),
    )
    refreshPlacement(session, saved.changed || saved.level !== planSummary.value?.level)
    if (isStale()) return
    phase.value = { kind: 'done', result: saved }
  } catch (reason) {
    const status = apiErrorStatus(reason)
    // A pending write can still finish. Only a conflicting plan or an expired check needs a restart.
    const pending = status === 409 && hasServerMessage(reason, SERVER_MESSAGE.PLAN_IN_PROGRESS)
    const unconfirmed = previouslyUnconfirmed || isWriteOutcomeUnknown(reason) || pending
    if (isStale()) {
      if (unconfirmed) refreshPlacement(session, true)
      return
    }
    phase.value = {
      kind: 'error',
      answers: sent,
      runToken: token,
      reason,
      session,
      restart: status === 400 || (status === 409 && !pending),
      unconfirmed,
    }
  }
}

/** Once the server has saved the result, closing takes the learner back to the plan. */
function close(): void {
  if (phase.value.kind === 'saving') return
  if (unsaved.value && planSummary.value) askToLeave({ name: 'student-plan' })
  else openPage(planRoute.value)
}
</script>
