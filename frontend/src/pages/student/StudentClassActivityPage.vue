<template>
  <div class="class-focus-page class-activity-page">
    <AppToast :message="toast" />
    <FocusTopBar
      :label="play ? play.lessonTitle : t(loading ? 'classes.loading' : 'nav.classes')"
      :close-label="t('classPlayer.activity.leaveLabel')"
      :close-disabled="saving"
      :progress="progress"
      @close="leave"
    />

    <div ref="stageRef" class="focus-stage">
      <h1 v-if="stale || !play" class="sr-only">{{ t('nav.classes') }}</h1>
      <ClassLoadError
        v-if="stale"
        :title="t('classPlayer.activity.loadErrorTitle')"
        :message="saveError"
        :back-to="lessonRoute"
        :back-label="t('common.openLesson')"
        :on-retry="reloadActivity"
        :reason="failure?.reason"
        :class-id="classId"
      />
      <template v-else-if="play">
        <DataNotice :error="loadError" @retry="refreshActivity" />
        <DataNotice :error="actionError" :on-retry="saveUnconfirmed ? complete : undefined" />
        <ClassFlashcards
          v-if="play.type === 'FLASHCARDS'"
          :key="`f-${run}`"
          :title="play.title"
          :cards="play.cards"
          :busy="saving"
          :done="done"
          @finish="complete"
        />
        <ClassTracing
          v-else-if="play.type === 'TRACING'"
          :key="`t-${run}`"
          :title="play.title"
          :characters="play.characters"
          :busy="saving"
          :done="done"
          @finish="complete"
        />
        <ClassMatching
          v-else
          :key="`m-${run}`"
          :title="play.title"
          :activity-id="play.id"
          :revision="play.revision"
          :lesson-title="play.lessonTitle"
          :words="play.words"
          :meanings="play.meanings"
          :hints-allowed="play.hintsAllowed"
          :done="done"
          @outcome="finished"
          @busy="saving = $event"
          @stale="failure = { reason: $event }"
          @error="matchingError = $event"
        />

        <FocusFooter v-if="done" tone="done">
          <template #start>
            <button type="button" class="btn btn-secondary btn-lg" @click="practiseAgain">
              {{ t('common.practiseAgain') }}
            </button>
          </template>
          <template #middle>
            <div class="class-focus-band" role="status" data-testid="activity-done">
              <span class="class-focus-band-mark" aria-hidden="true"><IconGlyph name="check" :size="24" /></span>
              <div class="class-focus-band-copy">
                <p class="class-focus-band-title">{{ t('classPlayer.activity.completed') }}</p>
                <p class="class-focus-sub"><CjkText :text="doneText" /></p>
              </div>
            </div>
          </template>
          <template #end>
            <RouterLink
              v-if="play.next && !completesLesson"
              class="btn btn-primary btn-lg"
              :to="classActivityRoute(play.classId, play.lessonId, play.next)"
            >
              {{ t('classPlayer.activity.next') }}
            </RouterLink>
            <RouterLink
              v-else
              class="btn btn-primary btn-lg"
              :to="lessonRoute"
              data-testid="finish-lesson"
              @click="finishLesson"
            >
              {{ completesLesson ? t('classPlayer.finishLesson') : t('common.openLesson') }}
            </RouterLink>
          </template>
        </FocusFooter>
      </template>

      <template v-else>
        <StatePanel
          v-if="loading"
          heading-tag="h2"
          tone="loading"
          spacious
          :title="t('classes.loading')"
          :message="t('classPlayer.activity.loadingMessage')"
        />
        <ClassLoadError
          v-else-if="loadError"
          :title="t('classPlayer.activity.loadErrorTitle')"
          :message="loadError"
          :back-to="lessonRoute"
          :back-label="t('common.openLesson')"
          :on-retry="resource.reload"
          :reason="resource.errorReason.value"
          :class-id="classId"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import ClassFlashcards from '@/components/classes/ClassFlashcards.vue'
import ClassMatching from '@/components/classes/ClassMatching.vue'
import ClassTracing from '@/components/classes/ClassTracing.vue'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { useClassJoinRedirect } from '@/composables/useClassJoinRedirect'
import { queueClassNoticeOnPlainClick } from '@/composables/useClassNotice'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useDeferredReload, useRecordById, useRequestFailure } from '@/composables/useResource'
import { usePageNavigation, usePageRedirect } from '@/composables/usePageNavigation'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { CLASS_ACTIVITY_TYPES, type ActivityOutcome, type ActivityPlay } from '@/types/classes'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { activityOutdated, classActivityRoute, classLessonRoute, lessonAccessRefused } from '@/utils/classes'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { formatList, ratioPercent } from '@/utils/format'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'
import '@/styles/classes.css'

const { t, locale } = useLocalMessages({
  classPlayer: classPlayerMessages,
  classes: classesMessages,
})
const route = useRoute()
const { toast, showToast, openPage } = usePageNavigation()
const matchingError = ref<string | null>(null)
const { failure, error: saveError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason)
    ? t('classPlayer.activity.saveUnconfirmed')
    : resolveApiError(reason, t('classPlayer.activity.saveError')),
)
/** The activity may be saved although its answer was lost. Sending the same save again settles it. */
const saveUnconfirmed = computed(() => failure.value !== null && isWriteOutcomeUnknown(failure.value.reason))
const actionError = computed(() => matchingError.value ?? saveError.value)
const stale = computed(() => activityOutdated(failure.value?.reason))
const submission = retryableSubmission()
const session = getAuthSessionVersion()

const routeClassId = computed(() => parseRecordId(route.params.classId))
const routeLessonId = computed(() => parseRecordId(route.params.lessonId))
const activityId = computed(() => parseRecordId(route.params.activityId))
const activityType = computed(() => {
  const raw = String(route.params.activityType).toUpperCase()
  return CLASS_ACTIVITY_TYPES.find((type) => type === raw)
})
const onActivity = computed(() => route.name === 'student-class-activity')
// A new object here loads the activity again. It reads `route` only through the values above, so that a redirect to the
// right class and lesson, or another query, does not count as another activity.
const activity = computed(() =>
  onActivity.value && activityType.value && activityId.value !== null
    ? { type: activityType.value, id: activityId.value }
    : null,
)
const resource = useRecordById(activity, async ({ type, id }): Promise<ActivityPlay> => {
  const latest = await studentClassesApi.activity(type, id)
  if (latest.id !== id || latest.type !== type) throw new Error('The activity response did not match the request.')
  // The server shuffles the matching board on every read. Keep the learner's existing board and selections.
  const current = play.value
  return current && current.revision === latest.revision ? { ...latest, meanings: current.meanings } : latest
})
const play = resource.data
const classId = computed(() => play.value?.classId ?? routeClassId.value)
const lessonId = computed(() => play.value?.lessonId ?? routeLessonId.value)
const lessonRoute = computed(() =>
  classId.value !== null && lessonId.value !== null
    ? classLessonRoute(classId.value, lessonId.value)
    : { name: 'student-classes' },
)
const joinRedirect = useClassJoinRedirect(resource.errorReason)
const loadError = resource.error
const loading = computed(() => resource.loading.value || (joinRedirect.value !== null && !redirectFailed.value))

const { redirectFailed } = usePageRedirect(() => {
  if (joinRedirect.value) return joinRedirect.value
  const current = play.value
  if (!current || current.type !== activityType.value || current.id !== activityId.value) return null
  if (current.classId === routeClassId.value && current.lessonId === routeLessonId.value) {
    return null
  }
  return {
    ...classActivityRoute(current.classId, current.lessonId, current),
    query: route.query,
    hash: route.hash,
  }
})

const stageRef = ref<HTMLElement | null>(null)
const phase = ref<'playing' | 'replaying' | 'done' | 'lesson-completed'>('playing')
const done = computed(() => phase.value === 'done' || phase.value === 'lesson-completed')
const saving = ref(false)
// A new run remounts the player and invalidates pending saves.
const run = ref(0)
onBeforeUnmount(() => {
  run.value++
})
function resetRun(): void {
  run.value++
  submission.reset()
  phase.value = 'playing'
  saving.value = false
  matchingError.value = null
  failure.value = null
}
watch(activity, resetRun)
// Refresh the next step and access after work in another tab. Let this run's write finish first.
const refreshActivity = useDeferredReload(resource, saving)
onDataChange(['study', 'resume'], () => {
  if (activity.value && !stale.value && session === getAuthSessionVersion()) refreshActivity()
})
watch(resource.errorStatus, (status) => {
  if (lessonAccessRefused(status)) {
    play.value = null
    resetRun()
  }
})
watch(play, (latest, previous) => {
  if (!latest || !previous || latest.revision === previous.revision) return
  resetRun()
  showToast({ text: t('classPlayer.activity.updated'), tone: 'info' })
})

function reloadActivity(): void {
  resetRun()
  void resource.clearAndReload()
}

/** The activities of the lesson done so far: half an activity while on it, the whole one once finished. */
const progress = computed(() => {
  const current = play.value
  if (!current) return null
  return ratioPercent(current.number - (phase.value === 'playing' ? 0.5 : 0), current.activityCount)
})

/** "All 5 cards reviewed.", "You traced 名 and 字.", "All 4 pairs are correct." */
const doneText = computed(() => {
  const current = play.value
  if (!current) return ''
  if (current.type === 'FLASHCARDS') return t('classPlayer.flashcards.done', current.cards.length)
  if (current.type === 'MATCHING') return t('classPlayer.matching.done', current.words.length)
  const characters = formatList(
    current.characters.map((item) => item.character),
    locale.value,
  )
  return t('classPlayer.tracing.doneResult', { characters })
})

function finished({ lessonCompletedNow }: ActivityOutcome): void {
  matchingError.value = null
  phase.value = lessonCompletedNow ? 'lesson-completed' : 'done'
}

/** The button that goes on: Next or Done of the activity, or the way out of its result. */
function primaryAction(): HTMLElement | null | undefined {
  return stageRef.value?.querySelector<HTMLElement>('.focus-footer .btn-primary')
}

async function complete(): Promise<void> {
  const current = play.value
  if (!current || saving.value || done.value || session !== getAuthSessionVersion()) return
  const version = run.value
  const isCurrent = () => version === run.value && session === getAuthSessionVersion()
  saving.value = true
  failure.value = null
  try {
    // An earlier play may already have marked this step done. Only this run's receipt confirms its outcome.
    const result = await submission.send([current.type, current.id, current.revision], (id) =>
      studentClassesApi.completeActivity(current.type, current.id, current.revision, id),
    )
    notifyDataChanged('study', session, { current: isCurrent() })
    if (isCurrent()) finished(result)
  } catch (reason) {
    if (isWriteOutcomeUnknown(reason)) notifyDataChanged('study', session, { current: isCurrent() })
    if (isCurrent()) failure.value = { reason }
  } finally {
    if (version === run.value) saving.value = false
  }
  if (isCurrent() && !done.value) await restoreFocusIfDropped(primaryAction, isCurrent)
}

/**
 * True only when finishing this activity completed the lesson on this visit (not on replay or while earlier steps
 * remain).
 */
const completesLesson = computed(() => phase.value === 'lesson-completed')

function practiseAgain(): void {
  phase.value = 'replaying'
  run.value++
}

watch(
  done,
  (next) => {
    if (!focusStayedOrDropped(null)) return
    if (next) {
      primaryAction()?.focus({ preventScroll: true })
    } else {
      stageRef.value
        ?.querySelector<HTMLElement>('.class-player button:not(:disabled), .class-player [tabindex="0"]')
        ?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' },
)

/** Finishing the last activity lands on the lesson, which confirms it if that completed the lesson. */
function finishLesson(event: MouseEvent): void {
  if (completesLesson.value) {
    queueClassNoticeOnPlainClick(event, {
      message: t('classes.lessonCompletedNotice'),
      targetRoute: 'student-class-lesson',
    })
  }
}

/** Each finished activity is saved, so leaving one midway loses nothing worth a question. */
function leave(): void {
  if (saving.value) return
  openPage(lessonRoute.value)
}
</script>
