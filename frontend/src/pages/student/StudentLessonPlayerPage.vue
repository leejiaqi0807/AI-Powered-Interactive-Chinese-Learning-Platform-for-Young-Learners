<template>
  <div class="learn-lesson-page">
    <AppToast :message="toast" />
    <FocusTopBar
      :label="topLabel"
      :close-label="t('learn.leaveLesson')"
      :close-disabled="savingResult"
      :progress="progress"
      :progress-label="t('learn.lessonProgress')"
      @close="requestLeave"
    />

    <h1 class="sr-only">{{ lesson.data.value?.title ?? t('learn.lesson') }}</h1>

    <div class="focus-stage" :class="{ 'learn-done-stage': result !== null }">
      <StatePanel
        v-if="lesson.loading.value"
        heading-tag="h2"
        tone="loading"
        :title="t('learn.lessonLoading')"
        :message="t('learn.lessonLoadingHint')"
        spacious
      />
      <StatePanel
        v-else-if="lesson.error.value"
        heading-tag="h2"
        tone="error"
        :icon="isLocked ? 'lock' : 'alert'"
        :title="t('learn.lessonUnavailable')"
        :message="lesson.error.value"
        spacious
      >
        <template #actions>
          <button v-if="canRetry" class="btn btn-secondary" type="button" @click="lesson.reload">
            {{ t('common.retry') }}
          </button>
          <RouterLink class="btn btn-primary" :to="{ name: 'student-learn' }">{{ t('learn.backToPath') }}</RouterLink>
        </template>
      </StatePanel>
      <LessonDone v-else-if="result" :result="result" />
      <SayStep v-else-if="saying && sayPhrase" v-bind="sayPhrase" :paused="savingResult || leaving" />
      <QuestionStage
        v-else-if="question"
        v-model="answer"
        v-model:audio-failed="audioFailed"
        :question="question"
        :locked="checking || check !== null"
        :check="check"
        :ruled-out="hint.ruledOut.value"
      />

      <!-- A unit that came back meanwhile adds its questions: only a new run can answer them. -->
      <div v-if="questionsAdded" class="callout is-danger" role="alert">
        <span>{{ t('learn.checkpointChanged') }}</span>
        <button class="btn btn-secondary btn-sm" type="button" data-testid="lesson-restart" @click="tryAgain">
          {{ t('learn.tryAgain') }}
        </button>
      </div>
      <!-- A unit joined or left the path meanwhile, so this stop is locked or gone: nothing more can be answered. -->
      <div v-else-if="closedMeanwhile" class="callout is-danger" role="alert">
        <span>{{ actionError }}</span>
        <RouterLink class="btn btn-secondary btn-sm" :to="{ name: 'student-learn' }" data-testid="lesson-closed-back">
          {{ t('learn.backToPath') }}
        </RouterLink>
      </div>
      <p v-else-if="actionError" class="callout is-danger" role="alert">{{ actionError }}</p>
    </div>

    <FocusFooter v-if="result">
      <template #start>
        <RouterLink
          v-if="result.accuracy < 100"
          class="btn btn-secondary btn-lg"
          :to="REVISION"
          data-testid="lesson-revision"
          @click.capture="openRevision"
        >
          {{ t('common.openRevision') }}
        </RouterLink>
      </template>
      <template #end>
        <!-- The review XP this run missed can be earned at once. -->
        <button
          v-if="result.dailyReview?.outcome === 'OPEN'"
          class="btn btn-secondary btn-lg"
          type="button"
          data-testid="lesson-review-again"
          @click="tryAgain"
        >
          {{ t('learn.tryAgain') }}
        </button>
        <button
          class="btn btn-lg"
          :class="result.passed ? 'btn-primary' : 'btn-secondary'"
          type="button"
          data-testid="lesson-continue"
          @click="finish"
        >
          {{ t('learn.continue') }}
        </button>
        <button v-if="!result.passed" class="btn btn-primary btn-lg" type="button" @click="tryAgain">
          {{ t('learn.tryAgain') }}
        </button>
      </template>
    </FocusFooter>
    <!-- Saying it is not graded: Continue moves on whether or not anything was recorded. -->
    <FocusFooter v-else-if="saying">
      <template #end>
        <button
          ref="sayDoneButton"
          class="btn btn-primary btn-lg"
          type="button"
          :disabled="checking"
          :aria-busy="checking"
          data-testid="say-done"
          @click="finishSayStep"
        >
          {{ t('learn.continue') }}
        </button>
      </template>
    </FocusFooter>
    <CheckBar
      v-else-if="question"
      :check="check"
      :can-check="answer !== null"
      :checking="checking"
      :skipped="check !== null && answer === null"
      :answer-line="question.answerKind === 'BUILD'"
      :note="uncounted ? t('learn.audioNotCounted') : ''"
      :hint="isCheckpoint ? t('learn.checkpointHint', { percent: lesson.data.value?.passPercent }) : ''"
      :continue-label="isLast && check && !sayPhrase ? t('common.seeResult') : ''"
      @check="submit(answer)"
      @skip="submit(null)"
      @continue="next"
    >
      <!-- The hint of a stuck learner sits in the footer, so the question above it never moves; until then the footer
           names the keys. Checkpoints have no hints. -->
      <template v-if="!isCheckpoint" #middle>
        <QuestionHint
          :question="question"
          :hint="hint"
          :report-context="
            [lesson.data.value?.title, questionReportText(question), `LEARN #${lessonId} / ${question.id}`].join(' · ')
          "
          @reported="showToast(t('aiSafety.reportSent'))"
        />
      </template>
    </CheckBar>

    <RankUpDialog
      v-if="rankingUp && result?.xp.rankUp"
      :rank-up="result.xp.rankUp"
      :streak="result.xp.currentStreak"
      source="lesson"
      @close="leaveResult"
    />

    <ConfirmDialog
      :open="leaveDialog.open"
      :busy="leaveDialog.busy"
      :error="leaveDialog.error"
      :title="leaveDialog.title"
      :message="t(resultUnconfirmed ? 'learn.resultUnconfirmed' : 'learn.leaveLessonMessage')"
      :confirm-label="t('learn.leave')"
      :cancel-label="t('learn.keepGoing')"
      @confirm="leaveDialog.onConfirm"
      @cancel="leaveDialog.onCancel"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { learnApi } from '@/api/learn'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import CheckBar from '@/components/learn/CheckBar.vue'
import LessonDone from '@/components/learn/LessonDone.vue'
import QuestionHint from '@/components/learn/QuestionHint.vue'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import RankUpDialog from '@/components/learn/RankUpDialog.vue'
import SayStep from '@/components/learn/SayStep.vue'
import { questionReportText } from '@/components/learn/practice/useStuckHint'
import { useQuestionRun } from '@/components/learn/useQuestionRun'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageNavigation } from '@/composables/usePageNavigation'
import { notifyOtherTabs } from '@/composables/useProgressRefresh'
import { useRecordById } from '@/composables/useResource'
import { learnBundle } from '@/plugins/learnMessages'
import type { AnswerCheck, QuestionView } from '@/types/learn'
import { hasServerMessage } from '@/utils/apiError'
import { hasHan } from '@/utils/cjkText'
import { restoreFocusIfDropped } from '@/utils/focus'
import { stepProgress } from '@/utils/format'
import { isPlainClick } from '@/utils/plainClick'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import '@/styles/learn-shared.css'
import '@/styles/learn-lesson.css'
import { finishedLessonState } from './finishedLesson'

/**
 * A Learn lesson in focus mode: one question at a time (the footer names the keys, and offers SparkBot's hint once the
 * learner is stuck), the verdict straight after each answer (checked on the server), a last ungraded step to say a
 * phrase from the lesson aloud, and then the completion moment: the seal, the XP earned and accuracy, the streak, what
 * unlocked and any new badge. Continue goes back to the map and Open Revision to the missed questions, through the
 * rank-up dialog when the lesson passed a rank. Try again starts the lesson anew while its daily review can be earned.
 */
const route = useRoute()
const { t } = useLocalMessages({ learn: learnBundle })
const { toast, showToast, openPage } = usePageNavigation()

const lessonId = computed(() => parseRecordId(route.params.lessonId))
const lesson = useRecordById(lessonId, learnApi.lesson)

const sayDoneButton = ref<HTMLButtonElement | null>(null)
const isUnmounted = useIsUnmounted()

const questions = computed(() => lesson.data.value?.questions ?? [])
const isCheckpoint = computed(() => lesson.data.value?.kind === 'CHECKPOINT')
const isLocked = computed(
  () => lesson.errorStatus.value === 409 && hasServerMessage(lesson.errorReason.value, SERVER_MESSAGE.LESSON_LOCKED),
)
const canRetry = computed(() => lesson.errorStatus.value !== 409 && lesson.errorStatus.value !== 404)

/** The top bar's fixed column names the lesson by the part of its title before " · ". */
const topLabel = computed(() => lesson.data.value?.title.split(' · ')[0] ?? t('learn.lesson'))

// Saying a phrase from the lesson: not graded; a checkpoint is a test and has no such step.

interface SayPhrase {
  hanzi: string
  pinyin: string | null
  meaning: string | null
}

const saying = ref(false)
const sayPhrase = ref<SayPhrase | null>(null)

/** The Chinese of an answered question: shown on the question, or else revealed by the answer. */
function phraseOf(asked: QuestionView, verdict: AnswerCheck): SayPhrase | null {
  const hanzi = asked.hanzi ?? (hasHan(verdict.correctAnswer) ? verdict.correctAnswer : null)
  if (!hanzi) return null
  return { hanzi, pinyin: asked.pinyin ?? verdict.pinyin, meaning: asked.meaning ?? verdict.meaning }
}

const grading = retryableSubmission()
const {
  index,
  answer,
  audioFailed,
  uncounted,
  check,
  result,
  busy: checking,
  savingResult,
  resultUnconfirmed,
  actionError,
  actionErrorReason,
  sameSession,
  hasProgress,
  question,
  isLast,
  hint,
  submit,
  next,
  complete,
  reset,
} = useQuestionRun({
  questions,
  grade: (sent) => {
    const id = lessonId.value
    if (id === null) return Promise.reject(new Error('Missing lesson id'))
    return grading.send([id, sent], (key) => learnApi.checkLesson(id, sent, key))
  },
  saveResult: (sent, key) =>
    lessonId.value === null ? Promise.resolve(null) : learnApi.completeLesson(lessonId.value, sent, key),
  t,
  onChecked: (current, verdict) => {
    // It waits in Revision from now on, whether or not the lesson is finished.
    if (!verdict.correct && !uncounted.value) notifyOtherTabs('progress')
    if (!isCheckpoint.value) sayPhrase.value = phraseOf(current, verdict) ?? sayPhrase.value
  },
  onLastQuestion: async () => {
    if (sayPhrase.value) saying.value = true
    else await complete()
  },
  keysBlocked: (): boolean => leaving.value || saying.value,
  hintsAllowed: () => !isCheckpoint.value,
  loadHint: (id) =>
    lessonId.value === null
      ? Promise.reject(new Error('Missing lesson id'))
      : learnApi.hint(lessonId.value, id, lesson.data.value),
})

const closedMeanwhile = computed(() =>
  [SERVER_MESSAGE.LESSON_LOCKED, SERVER_MESSAGE.LESSON_OFF_PATH].some((message) =>
    hasServerMessage(actionErrorReason.value, message),
  ),
)
const { leaveDialog, askToLeave } = useEditorLeaveGuard(
  (target) => target.name === 'student-learn-lesson' && parseRecordId(target.params.lessonId) === lessonId.value,
  computed(() => !result.value && hasProgress() && !closedMeanwhile.value),
  savingResult,
  () => t('learn.leaveLessonTitle'),
)
const leaving = computed(() => leaveDialog.value.open)

const progress = computed(() => {
  if (result.value) return 100
  if (!questions.value.length) return null
  const total = questions.value.length + (isCheckpoint.value ? 0 : 1)
  return stepProgress(index.value, total, check.value !== null)
})

async function finishSayStep(): Promise<void> {
  await complete()
  if (!result.value) {
    await restoreFocusIfDropped(
      () => sayDoneButton.value,
      () => !isUnmounted() && saying.value,
    )
  }
}

// The result screen

/** The rank-up dialog is open: the lesson took the learner past a rank, and Keep going goes on where they were going. */
const rankingUp = ref(false)

function resetRun(): void {
  grading.reset()
  reset()
  saying.value = false
  sayPhrase.value = null
  leaveDialog.value.onCancel()
  rankingUp.value = false
}

watch(lessonId, resetRun)

const REVISION = { name: 'student-practice', params: { type: 'revision' } }
const toRevision = ref(false)

/** Continue: back to the map, which says what the lesson earned and unlocked; first the rank-up when there is one. */
function finish(): void {
  toRevision.value = false
  if (result.value?.xp.rankUp && !rankingUp.value) rankingUp.value = true
  else leaveResult()
}

/** Open Revision shows the rank-up first too. The link itself leads on when there is none, or in another tab. */
function openRevision(event: MouseEvent): void {
  if (!result.value?.xp.rankUp || !isPlainClick(event)) return
  event.preventDefault()
  toRevision.value = true
  rankingUp.value = true
}

function leaveResult(): void {
  if (!sameSession()) return
  rankingUp.value = false
  openPage(toRevision.value ? REVISION : { name: 'student-learn', state: finishedLessonState(result.value) })
}

const questionsAdded = computed(() => hasServerMessage(actionErrorReason.value, SERVER_MESSAGE.LESSON_INCOMPLETE))

/** The stop as it is now: a checkpoint's questions follow the units on the path. */
function tryAgain(): void {
  resetRun()
  void lesson.clearAndReload()
}

// Leaving

function requestLeave(): void {
  if (savingResult.value) return
  // A finished lesson is saved: closing is the same as Continue, so the map still says what unlocked.
  if (result.value) finish()
  else if (!hasProgress() || closedMeanwhile.value) openPage({ name: 'student-learn' })
  else askToLeave({ name: 'student-learn' })
}
</script>
