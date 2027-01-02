<template>
  <div class="page-stack">
    <AppToast :message="toast" />
    <DataNotice v-if="lesson" :error="loadError" @retry="refreshLesson" />
    <template v-if="lesson && lesson.available">
      <ClassPageHeader
        :crumbs="[
          { label: t('nav.classes'), to: { name: 'student-classes' } },
          { label: lesson.classTitle, to: classRoute },
          { label: lesson.title },
        ]"
        :class-title="lesson.classTitle"
        :title="lesson.title"
        :meta="stateLine"
      >
        <template #actions>
          <RouterLink
            class="btn btn-wrap"
            :class="lesson.archived ? 'btn-secondary' : 'btn-primary'"
            :to="nextAction.to"
            data-testid="lesson-next"
          >
            <span><CjkText :text="nextAction.label" /></span>
            <IconGlyph v-if="!lesson.archived" name="chevronRight" :size="16" />
          </RouterLink>
        </template>
      </ClassPageHeader>

      <TransferCoach
        v-if="lessonId && lesson.status === 'COMPLETED' && !lesson.archived"
        :lesson-id="lessonId"
        :class-id="classId"
      />
      <div class="student-lesson-layout">
        <section class="panel student-lesson-content" aria-labelledby="lesson-content-title">
          <h2 id="lesson-content-title" class="card-title">{{ t('studentClasses.lesson.content') }}</h2>

          <p v-if="!lesson.video && !lesson.keyPhrases.length" class="type-caption">
            {{ t('studentClasses.lesson.noContent') }}
          </p>

          <div v-if="lesson.video" class="student-lesson-block">
            <h3 class="page-eyebrow">{{ t('studentClasses.lesson.video') }}</h3>
            <SceneStudy
              v-if="lesson.video.externalUrl && /^\/assets\/ms[0-9]{3}\.mp4$/.test(lesson.video.externalUrl)"
              :key="lesson.video.id"
              :url="lesson.video.externalUrl"
              @watched="markWatched"
            />
            <LessonVideo
              v-else
              :key="`${lesson.video.id}:${lesson.video.streamPath ?? lesson.video.externalUrl}`"
              :video="lesson.video"
              @watched="markWatched"
              @report="reporting = true"
              @unavailable="checkVideo"
            />
            <DataNotice :error="videoProgressError" @retry="markWatched" />
          </div>

          <div v-if="lesson.keyPhrases.length" class="student-lesson-block">
            <h3 class="page-eyebrow">{{ t('studentClasses.lesson.keyPhrases') }}</h3>
            <KeyPhraseCards :phrases="lesson.keyPhrases" />
          </div>
        </section>

        <div class="student-lesson-side">
          <section
            v-if="lesson.activities.length"
            class="panel student-lesson-activities-card"
            aria-labelledby="lesson-activities-title"
          >
            <h2 id="lesson-activities-title" class="card-title">{{ t('studentClasses.lesson.activities') }}</h2>
            <!-- Each row is one link: Start on an activity to do, a chevron on a done one. An archived class's rows only
                 show what was done. -->
            <ol class="row-list">
              <li
                v-for="activity in lesson.activities"
                :key="`${activity.type}-${activity.id}`"
                class="student-lesson-activity-row"
              >
                <component
                  :is="lesson.archived ? 'div' : RouterLink"
                  class="student-lesson-activity"
                  v-bind="lesson.archived ? {} : activityLink(activity)"
                >
                  <span class="student-lesson-step" :class="{ 'is-done': activity.done }">
                    <IconGlyph v-if="activity.done" name="check" :size="16" />
                    <template v-else>{{ activity.number }}</template>
                  </span>
                  <span class="row-list-copy">
                    <strong class="row-list-title"><CjkText :text="activity.title" /></strong>
                    <span class="row-list-meta">
                      {{ t(`practiceType.${activity.type}`) }}
                      <span v-if="activity.done" class="sr-only"> · {{ t('studentClasses.lesson.done') }}</span>
                    </span>
                  </span>
                  <template v-if="!lesson.archived">
                    <IconGlyph v-if="activity.done" class="class-row-chevron" name="chevronRight" :size="16" />
                    <span v-else class="btn btn-secondary btn-sm">
                      {{ t('studentClasses.lesson.start') }}
                    </span>
                  </template>
                </component>
              </li>
            </ol>
          </section>

          <section class="panel student-lesson-quiz" aria-labelledby="lesson-quiz-title">
            <div class="row-list-copy">
              <h2 id="lesson-quiz-title" class="card-title">{{ t('classes.lessonQuiz') }}</h2>
              <p v-if="quiz" class="card-subtitle">
                {{ t('common.questionCount', quiz.questionCount) }} · {{ t('studentClasses.lesson.passRule') }}
              </p>
            </div>
            <p v-if="!quiz" class="type-caption">{{ t('studentClasses.lesson.noQuiz') }}</p>
            <template v-else>
              <div class="student-lesson-quiz-row">
                <span v-if="quiz.bestPercent !== null" class="student-lesson-best">
                  <span class="type-caption">{{ t('classes.bestScore') }}</span>
                  <strong class="student-lesson-best-figure">{{ quiz.bestPercent }}%</strong>
                </span>
                <button
                  v-if="lesson.archived"
                  type="button"
                  class="btn btn-secondary"
                  disabled
                  data-testid="quiz-start"
                >
                  <IconGlyph v-if="quiz.attemptCount" name="retry" :size="16" />
                  {{ quiz.attemptCount ? t('classes.retakeQuiz') : t('studentClasses.lesson.startQuiz') }}
                </button>
                <RouterLink v-else class="btn btn-secondary" :to="quizRoute(quiz.id)" data-testid="quiz-start">
                  <IconGlyph v-if="quiz.attemptCount && !quiz.inProgress" name="retry" :size="16" />
                  {{
                    quiz.inProgress
                      ? t('studentClasses.lesson.resumeQuiz')
                      : quiz.attemptCount
                        ? t('classes.retakeQuiz')
                        : t('studentClasses.lesson.startQuiz')
                  }}
                </RouterLink>
              </div>
              <LessonQuizResults v-if="quiz.bestAttemptId" :key="quiz.id" :quiz="quiz" />
            </template>
          </section>
        </div>
      </div>

      <ReportProblemDialog
        v-if="reporting && lesson.video"
        :lesson-title="lesson.title"
        :class-title="lesson.classTitle"
        :video-title="lesson.video.title"
        @close="reporting = false"
        @sent="onReportSent"
      />
    </template>

    <template v-else>
      <h1 class="sr-only">{{ lesson?.title ?? t('nav.classes') }}</h1>
      <!-- A lesson shown here is unavailable, and goes on saying so while it is read again. -->
      <StatePanel
        v-if="lesson"
        heading-tag="h2"
        tone="empty"
        icon="archive"
        spacious
        :title="t('classes.lessonUnavailableTitle')"
        :message="t('classes.lessonUnavailableMessage')"
      >
        <template #actions>
          <RouterLink class="btn btn-primary" :to="classRoute">{{ t('classes.openClass') }}</RouterLink>
        </template>
      </StatePanel>
      <StatePanel
        v-else-if="loading"
        heading-tag="h2"
        tone="loading"
        spacious
        :title="t('classes.loading')"
        :message="t('studentClasses.lesson.loading')"
      />
      <ClassLoadError
        v-else-if="loadError"
        :title="t('classes.lessonLoadError')"
        :message="loadError"
        :back-to="classRoute"
        :back-label="t('classes.openClass')"
        :reason="resource.errorReason.value"
        @retry="resource.reload"
      />
      <section v-if="quiz?.bestAttemptId" class="panel student-lesson-quiz">
        <h2 class="card-title">{{ t('classes.lessonQuiz') }}</h2>
        <LessonQuizResults :key="quiz.id" :quiz="quiz" />
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import SceneStudy from '@/components/classes/SceneStudy.vue'
import TransferCoach from '@/components/learn/TransferCoach.vue'
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import ClassPageHeader from '@/components/classes/ClassPageHeader.vue'
import KeyPhraseCards from '@/components/classes/KeyPhraseCards.vue'
import LessonVideo from '@/components/classes/LessonVideo.vue'
import LessonQuizResults from '@/components/classes/LessonQuizResults.vue'
import ReportProblemDialog from '@/components/classes/ReportProblemDialog.vue'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { useClassJoinRedirect } from '@/composables/useClassJoinRedirect'
import { usePageRedirect } from '@/composables/usePageNavigation'
import { useClassNotice } from '@/composables/useClassNotice'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useDeferredReload, useRecordById, useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { classesMessages } from '@/plugins/classesMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import type { StudentLesson } from '@/types/classes'
import { apiErrorStatus, isWriteOutcomeUnknown } from '@/utils/apiError'
import { classActivityRoute, classLessonRoute, lessonAccessRefused } from '@/utils/classes'
import { parseRecordId } from '@/utils/recordId'
import '@/styles/classes.css'

const { t } = useLocalMessages({ studentClasses: studentClassesMessages, classes: classesMessages })
const route = useRoute()
const { toast, showToast } = useClassNotice('student-class-lesson')

const routeClassId = computed(() => parseRecordId(route.params.classId))
const lessonId = computed(() => (route.name === 'student-class-lesson' ? parseRecordId(route.params.lessonId) : null))
const resource = useRecordById(lessonId, studentClassesApi.lesson)
const lesson = resource.data
const classId = computed(() => lesson.value?.classId ?? routeClassId.value)
const classRoute = computed(() =>
  classId.value !== null ? { name: 'student-class', params: { classId: classId.value } } : { name: 'student-classes' },
)

const joinRedirect = useClassJoinRedirect(resource.errorReason)
const loadError = resource.error
const loading = computed(() => resource.loading.value || (joinRedirect.value !== null && !redirectFailed.value))
const reporting = ref(false)
const { failure: videoProgressFailure, error: videoProgressError } = useRequestFailure()
const { captureSession } = useStaleGuard()
const markingVideo = shallowRef<(() => boolean) | null>(null)
const refreshLesson = useDeferredReload(
  resource,
  computed(() => !!markingVideo.value || reporting.value),
)
onDataChange(['study', 'resume'], () => {
  if (lessonId.value) refreshLesson()
})

watch(lessonId, () => {
  markingVideo.value = null
  reporting.value = false
})
// A failed redirect must not leave the previous lesson or its controls on screen.
watch(resource.errorStatus, (status) => {
  if (lessonAccessRefused(status)) lesson.value = null
})
watch(lesson, (current, previous) => {
  if (!current?.available || current.archived || current.video?.watched || current.video?.id !== previous?.video?.id) {
    videoProgressFailure.value = null
  }
})

// The lesson id is global; a bookmarked URL may carry a different class in its parent segment.
const { redirectFailed } = usePageRedirect(() => {
  if (joinRedirect.value) return joinRedirect.value
  const current = lesson.value
  const id = lessonId.value
  if (!current || id === null || current.classId === routeClassId.value) return null
  return { ...classLessonRoute(current.classId, id), query: route.query, hash: route.hash }
})

/** "In progress · 3 of 4 steps", or "Completed · archived class". */
const stateLine = computed(() => {
  const current = lesson.value
  if (!current) return ''
  const status = t(`studentClasses.lessonState.${current.status}`)
  return current.archived
    ? t('studentClasses.lesson.archivedLine', { status })
    : t(
        'studentClasses.lesson.stateLine',
        { status, done: current.stepsDone, total: current.stepsTotal },
        current.stepsTotal,
      )
})

/** A lesson has one quiz. */
const quiz = computed(() => lesson.value?.quiz ?? null)

const nextAction = computed(() => {
  if (lesson.value?.archived) return { to: classRoute.value, label: t('studentClasses.lesson.backToClass') }
  const notStarted = lesson.value?.status === 'NOT_STARTED'
  const activity = lesson.value?.activities.find((item) => !item.done)
  if (activity && classId.value !== null && lessonId.value !== null) {
    return {
      to: classActivityRoute(classId.value, lessonId.value, activity),
      label: t(notStarted ? 'studentClasses.classPage.start' : 'classes.continueNamed', { title: activity.title }),
    }
  }
  const currentQuiz = quiz.value
  if (currentQuiz && (currentQuiz.inProgress || (currentQuiz.bestPercent ?? 0) < 80)) {
    return {
      to: quizRoute(currentQuiz.id),
      label: t(
        notStarted && !currentQuiz.inProgress
          ? 'studentClasses.lesson.startQuiz'
          : 'studentClasses.lesson.continueQuiz',
      ),
    }
  }
  return { to: classRoute.value, label: t('classes.openClass') }
})

/** The row itself supplies the activity name, type and status. Its tooltip describes the action. */
function activityLink(activity: StudentLesson['activities'][number]) {
  return {
    to:
      classId.value !== null && lessonId.value !== null
        ? classActivityRoute(classId.value, lessonId.value, activity)
        : classRoute.value,
    title: t(activity.done ? 'studentClasses.lesson.openActivity' : 'studentClasses.lesson.startActivity', {
      title: activity.title,
    }),
  }
}

function quizRoute(quizId: number) {
  return { name: 'student-quiz', params: { quizId } }
}

/** Watching starts the lesson without adding a completed activity or quiz. */
async function markWatched(): Promise<void> {
  const id = lessonId.value
  const current = lesson.value
  const video = current?.video
  if (id === null || !current?.available || current.archived || !video || video.watched || markingVideo.value) return
  const { session, isStale: stale } = captureSession()
  const stillMarking = () => markingVideo.value === stale && !stale()
  markingVideo.value = stale
  videoProgressFailure.value = null
  try {
    await studentClassesApi.markVideoWatched(id, video.id)
    const showingVideo = lesson.value === current && stillMarking()
    notifyDataChanged('study', session, { current: showingVideo })
    if (!showingVideo) return
    resource.replace({
      ...current,
      status: current.status === 'NOT_STARTED' ? 'IN_PROGRESS' : current.status,
      video: { ...video, watched: true },
    })
  } catch (reason) {
    const uncertain = isWriteOutcomeUnknown(reason)
    const showingVideo = lesson.value === current && stillMarking()
    if (uncertain) notifyDataChanged('study', session, { current: showingVideo })
    if (!showingVideo) return
    const status = apiErrorStatus(reason)
    if (status === 404 || status === 409) {
      await resource.clearAndReload()
      if (stillMarking()) explainRefusedVideo()
      return
    }
    if (uncertain) {
      await resource.reload()
      const refreshed = lesson.value
      if (!refreshed || !stillMarking()) return
      if (refreshed.video?.id !== video.id || !refreshed.available || refreshed.archived) {
        explainRefusedVideo()
        return
      }
      if (refreshed.video.watched) return
    }
    videoProgressFailure.value = { reason, fallback: () => t('studentClasses.lesson.videoProgressError') }
  } finally {
    if (markingVideo.value === stale) markingVideo.value = null
  }
}

/** After the lesson was read again. A lesson that was withdrawn says so itself, in place of its video. */
function explainRefusedVideo(): void {
  if (!lesson.value?.available) return
  const key = lesson.value.archived ? 'studentClasses.classPage.archivedBanner' : 'studentClasses.lesson.videoChanged'
  showToast({ text: t(key), tone: 'info' })
}

/** The recording was refused: read the lesson again. The player keeps its error if the video itself is unchanged. */
async function checkVideo(): Promise<void> {
  const id = lessonId.value
  const refused = lesson.value?.video?.streamPath
  if (id === null || !refused) return
  await resource.reload()
  if (lessonId.value !== id || loadError.value || lesson.value?.video?.streamPath === refused) return
  explainRefusedVideo()
}

function onReportSent(): void {
  reporting.value = false
  showToast(t('studentClasses.report.sent'))
}
</script>
