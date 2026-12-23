<template>
  <div class="class-focus-page class-quiz-page">
    <FocusTopBar
      :label="t('classes.lessonQuiz')"
      :close-label="t('classPlayer.quiz.leaveLabel')"
      :close-disabled="submitting || leaving || reloading || stage?.pausing"
      :progress="topProgress"
      @close="requestLeave"
    />

    <!-- Result -->
    <QuizResultStage
      v-if="result"
      :result="result"
      :just-submitted="justSubmitted"
      :playable-lesson="playableLesson"
      :lesson-route="lessonRoute"
      :starting="opening !== null"
      :action-error="actionError"
      :lesson-error="lessonError"
      @retake="retake"
      @retry-lesson="readLesson"
    />

    <!-- Reset local fields only once the replacement session has loaded successfully. -->
    <QuizAttemptStage
      v-else-if="activeSession"
      ref="stage"
      :key="`${activeSession.attemptId}-${reloadCount}`"
      :error="actionError"
      :conflict="attemptOutdated(actionStatus) || reloadFailed"
      :session="activeSession"
      :leave-open="leaveOpen"
      :leaving="leaving || reloading"
      @failure="onAttemptFailure"
      @saved="attemptVersion = $event"
      @reload="reloadAttempt"
      @progress="attemptProgress = $event"
      @submitting="submitting = $event"
      @submitted="onSubmitted"
      @toast="showToast"
    />

    <div v-else class="focus-stage">
      <h1 class="sr-only">{{ t('classes.lessonQuiz') }}</h1>
      <StatePanel
        v-if="opening || leaving"
        heading-tag="h2"
        tone="loading"
        spacious
        :title="t('classes.loading')"
        :message="t('classPlayer.quiz.loadingMessage')"
      />
      <StatePanel
        v-else-if="discardedTarget"
        heading-tag="h2"
        tone="empty"
        spacious
        :title="t('classPlayer.quiz.discardedTitle')"
        :message="actionError ?? t('classPlayer.quiz.discardedMessage')"
        data-testid="quiz-discarded"
      >
        <template #actions>
          <!-- A fresh document can retry a failed lesson import cached by the current page. -->
          <a class="btn btn-primary" :href="router.resolve(discardedTarget).href">{{ t('common.openLesson') }}</a>
        </template>
      </StatePanel>
      <ClassLoadError
        v-else
        :title="t('classPlayer.quiz.loadErrorTitle')"
        :message="actionError"
        :back-to="{ name: 'student-classes' }"
        :back-label="t('nav.classes')"
        :on-retry="requestedId === null ? undefined : openRequestedAttempt"
        :reason="actionReason"
      />
    </div>

    <ConfirmDialog
      :open="leaveOpen"
      :busy="leaving"
      :title="t('classPlayer.quiz.leaveTitle')"
      :message="leaveMessage"
      :confirm-label="t(leaveUnconfirmed ? 'classPlayer.quiz.leaveAnyway' : 'classPlayer.quiz.leave')"
      tone="danger"
      :cancel-label="t('classPlayer.quiz.keepGoing')"
      @confirm="leave"
      @cancel="leaveOpen = false"
    >
      <template #actions>
        <button type="button" class="btn btn-primary" data-testid="quiz-pause" :disabled="leaving" @click="pause">
          {{ t('classPlayer.quiz.pause') }}
        </button>
      </template>
    </ConfirmDialog>
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import QuizAttemptStage from '@/components/classes/QuizAttemptStage.vue'
import QuizResultStage from '@/components/classes/QuizResultStage.vue'
import { attemptOutdated } from '@/components/classes/useQuizAttempt'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import { usePageActive, usePageNavigation, usePageRedirect } from '@/composables/usePageNavigation'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyOtherTabs } from '@/composables/useProgressRefresh'
import { useRequestFailure, type RequestFailure } from '@/composables/useResource'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import { classesMessages } from '@/plugins/classesMessages'
import type { QuizResult, QuizSession, StudentLesson } from '@/types/classes'
import { apiErrorStatus, hasServerMessage } from '@/utils/apiError'
import { classLessonRoute } from '@/utils/classes'
import { parseRecordId } from '@/utils/recordId'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import '@/styles/classes.css'

const { t } = useLocalMessages({
  classPlayer: classPlayerMessages,
  classes: classesMessages,
})
const route = useRoute()
const router = useRouter()
const pageActive = usePageActive()
const { toast, showToast, openPage } = usePageNavigation()

const quizId = computed(() => parseRecordId(route.params.quizId))
const requestedAttempt = computed(() => parseRecordId(route.query.attempt))
const requestedKind = computed(() => (route.query.attempt !== undefined ? 'result' : 'quiz'))
const requestedId = computed(() => (requestedKind.value === 'result' ? requestedAttempt.value : quizId.value))
const attempt = shallowRef<QuizSession | QuizResult | null>(null)
const activeSession = computed(() =>
  attempt.value && 'answers' in attempt.value && attempt.value.questions.length ? attempt.value : null,
)
const result = computed(() => (attempt.value && 'submittedAt' in attempt.value ? attempt.value : null))
const opening = shallowRef<{ id: number; result: boolean } | null>(null)
const justSubmitted = ref(false)
const submitting = ref(false)
const attemptProgress = ref(0)
const attemptVersion = ref('')
const reloadCount = ref(0)
const reloading = ref(false)
const reloadFailed = ref(false)
const {
  failure: actionFailure,
  error: actionError,
  errorStatus: actionStatus,
  errorReason: actionReason,
} = useRequestFailure()
const leaveOpen = ref(false)
const leaveUnconfirmed = ref(false)
const leaving = ref(false)
const stage = ref<InstanceType<typeof QuizAttemptStage> | null>(null)
const discardedTarget = ref<RouteLocationRaw | null>(null)
let viewVersion = 0

const lesson = ref<StudentLesson | null>(null)
const { failure: lessonFailure, error: lessonError } = useRequestFailure()
const playableLesson = computed(() => (lesson.value?.available && !lesson.value.archived ? lesson.value : null))
let lessonRequest = 0
const account = getAuthSessionVersion()

const ownsView = (version: number): boolean => version === viewVersion && account === getAuthSessionVersion()

const lessonRoute = computed(() => {
  const quiz = attempt.value?.quiz
  return quiz ? classLessonRoute(quiz.classId, quiz.lessonId) : (discardedTarget.value ?? { name: 'student-classes' })
})

const topProgress = computed(() => {
  if (result.value) return 100
  return activeSession.value ? attemptProgress.value : null
})

const leaveMessage = computed(() => {
  if (leaveUnconfirmed.value) return t('classPlayer.quiz.unconfirmedMessage')
  const activeQuizId = activeSession.value?.quiz.id
  const quiz = lesson.value?.quiz
  const best = quiz && quiz.id === activeQuizId ? quiz.bestPercent : null
  return best === null ? t('classPlayer.quiz.leaveMessageFirst') : t('classPlayer.quiz.leaveMessage', { percent: best })
})

/** With `keep`, a lesson read before stays until the new one is here, and stays when that cannot be read. */
async function readLesson(lessonId: number, keep = false): Promise<void> {
  if (account !== getAuthSessionVersion()) return
  if (!keep) {
    lesson.value = null
    lessonFailure.value = null
  }
  const request = ++lessonRequest
  const stillCurrent = () => request === lessonRequest && account === getAuthSessionVersion()
  try {
    const loaded = await studentClassesApi.lesson(lessonId)
    if (!stillCurrent()) return
    lesson.value = loaded
    lessonFailure.value = null
  } catch (reason) {
    if (stillCurrent() && (!keep || !lesson.value)) lessonFailure.value = { reason }
  }
}

// Retaking keeps the previous score usable until the new attempt is ready.
async function openAttempt(id: number | null, kind: 'result' | 'quiz' | 'retake'): Promise<void> {
  const readResult = kind === 'result'
  if (account !== getAuthSessionVersion()) return
  if (id !== null && (readResult ? result.value?.attemptId : activeSession.value?.quiz.id) === id) return
  if (kind !== 'retake') {
    lessonRequest++
    attempt.value = null
    justSubmitted.value = false
    lesson.value = null
    lessonFailure.value = null
  }
  if (opening.value?.id === id && opening.value.result === readResult) return
  const version = ++viewVersion
  reloading.value = false
  reloadFailed.value = false
  submitting.value = false
  attemptProgress.value = 0
  leaveOpen.value = false
  leaving.value = false
  discardedTarget.value = null
  actionFailure.value = null
  if (id === null) {
    opening.value = null
    return
  }
  opening.value = { id, result: readResult }
  try {
    const next = readResult ? await studentClassesApi.quizResult(id) : await studentClassesApi.startQuiz(id)
    if (!readResult && account === getAuthSessionVersion()) notifyOtherTabs('study')
    if (!ownsView(version)) return
    attempt.value = next
    if ('answers' in next) attemptVersion.value = next.updatedAt
    justSubmitted.value = false
    void readLesson(next.quiz.lessonId)
  } catch (reason) {
    if (ownsView(version)) actionFailure.value = { reason, fallback: () => t('classPlayer.quiz.loadErrorTitle') }
  } finally {
    if (ownsView(version)) opening.value = null
  }
}

async function reloadAttempt(): Promise<void> {
  const current = activeSession.value
  if (!current || submitting.value || leaving.value || reloading.value || account !== getAuthSessionVersion()) return
  const version = viewVersion
  reloading.value = true
  try {
    const next = await studentClassesApi.attemptState(current.attemptId)
    if (!ownsView(version)) return
    actionFailure.value = null
    reloadFailed.value = false
    reloadCount.value++
    attempt.value = next
    if ('answers' in next) attemptVersion.value = next.updatedAt
    void readLesson(next.quiz.lessonId)
  } catch (reason) {
    if (!ownsView(version) || closeIfDiscarded(reason)) return
    actionFailure.value = { reason, fallback: () => t('classPlayer.quiz.loadErrorTitle') }
    // Its lesson was withdrawn or its class archived: nothing can be answered here, so the page says that alone.
    if (attemptOutdated(apiErrorStatus(reason))) attempt.value = null
    else reloadFailed.value = true
  } finally {
    if (ownsView(version)) reloading.value = false
  }
}

/** The attempt was discarded in another tab or on another device, and its answers with it: only the lesson is left. */
function closeIfDiscarded(reason: unknown): boolean {
  if (!hasServerMessage(reason, SERVER_MESSAGE.QUIZ_ATTEMPT_GONE)) return false
  const target = lessonRoute.value
  viewVersion += 1
  reloading.value = false
  submitting.value = false
  leaveOpen.value = false
  actionFailure.value = null
  attempt.value = null
  discardedTarget.value = target
  return true
}

function onAttemptFailure(failure: RequestFailure | null): void {
  if (!closeIfDiscarded(failure?.reason)) actionFailure.value = failure
}

function retake(): void {
  if (playableLesson.value && result.value && !opening.value) void openAttempt(result.value.quiz.id, 'retake')
}

function onSubmitted(next: QuizResult): void {
  if (activeSession.value?.attemptId !== next.attemptId || account !== getAuthSessionVersion()) return
  notifyOtherTabs('study')
  viewVersion += 1
  attempt.value = next
  submitting.value = false
  actionFailure.value = null
  justSubmitted.value = true
  // Another tab may have finished an activity since the quiz was opened: "Continue" leads to one still to do.
  if (next.activitiesLeft > 0) void readLesson(next.quiz.lessonId, true)
}

function requestLeave(): void {
  if (submitting.value || leaving.value || reloading.value) return
  if (!activeSession.value) return openPage(lessonRoute.value)
  // Freeze the meaning of the destructive button while the dialog is visible.
  leaveUnconfirmed.value = !!stage.value?.hasUnsaved && !!actionError.value
  leaveOpen.value = true
}

function pause(): void {
  leaveOpen.value = false
  openPage(lessonRoute.value)
}

// Back and switching quizzes must also wait for the last keystroke or choice to reach the server.
const removeGuard = router.beforeEach((to, from) => {
  if (from.name !== 'student-quiz' || !activeSession.value || leaving.value || account !== getAuthSessionVersion())
    return
  if (to.name === 'auth' || to.name === 'unauthorized') return
  if (to.name === from.name && to.params.quizId === from.params.quizId && to.query.attempt === from.query.attempt)
    return
  if (submitting.value || reloading.value) return false
  return stage.value?.hasUnsaved ? stage.value.pause() : true
})

async function leave(): Promise<void> {
  const current = activeSession.value
  if (leaving.value || submitting.value || !current || account !== getAuthSessionVersion()) return
  const version = viewVersion
  const target = lessonRoute.value
  leaving.value = true
  if (leaveUnconfirmed.value) {
    // Even when the server is unreachable, leaving must not delete an acknowledged answer.
    leaveOpen.value = false
    try {
      await router.push(target)
    } catch (reason) {
      if (ownsView(version)) actionFailure.value = { reason }
    } finally {
      if (ownsView(version)) leaving.value = false
    }
    return
  }
  actionFailure.value = null
  try {
    await studentClassesApi.discardAttempt(current.attemptId, attemptVersion.value)
    if (account === getAuthSessionVersion()) notifyOtherTabs('study')
  } catch (reason) {
    if (ownsView(version)) {
      actionFailure.value = { reason, fallback: () => t('classPlayer.quiz.leaveError') }
      leaving.value = false
      leaveOpen.value = false
    }
    return
  }
  if (!ownsView(version)) return
  leaveOpen.value = false
  attempt.value = null
  discardedTarget.value = target
  if (!pageActive.value) {
    leaving.value = false
    return
  }
  try {
    await router.push(target)
  } catch (reason) {
    if (ownsView(version)) actionFailure.value = { reason }
  } finally {
    if (ownsView(version)) leaving.value = false
  }
}

function openRequestedAttempt(): void {
  if (route.name === 'student-quiz') void openAttempt(requestedId.value, requestedKind.value)
}

watch([requestedId, requestedKind], openRequestedAttempt, { immediate: true })

// A saved score names its quiz and attempt. A retake opens at the quiz address without the old attempt.
usePageRedirect(() => {
  const score = result.value
  if (score && (score.quiz.id !== quizId.value || score.attemptId !== requestedAttempt.value)) {
    return {
      name: 'student-quiz',
      params: { quizId: score.quiz.id },
      query: { ...route.query, attempt: score.attemptId },
      hash: route.hash,
    }
  }
  if (activeSession.value && (activeSession.value.quiz.id !== quizId.value || route.query.attempt !== undefined)) {
    return {
      name: 'student-quiz',
      params: { quizId: activeSession.value.quiz.id },
      query: { ...route.query, attempt: undefined },
      hash: route.hash,
    }
  }
  return null
}, pageActive)

onBeforeUnmount(() => {
  removeGuard()
  viewVersion += 1
  lessonRequest += 1
})
</script>
