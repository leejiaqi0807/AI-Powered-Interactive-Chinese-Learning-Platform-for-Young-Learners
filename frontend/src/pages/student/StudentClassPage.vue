<template>
  <div class="page-stack">
    <template v-if="page">
      <ClassPageHeader
        :crumbs="[
          page.joined
            ? { label: t('nav.classes'), to: { name: 'student-classes' } }
            : {
                label: t('classCatalogue.tabs.find'),
                to: { name: 'student-classes-find', query: catalogueQuery(route.query) },
              },
          { label: page.summary.title },
        ]"
        :class-title="page.summary.title"
        :title="page.summary.title"
        :meta="page.joined ? joinedFacts : page.summary.topicName ? classThemeLabel(page.summary.topicName) : undefined"
      >
        <template v-if="page.enrolment && !page.archived" #actions>
          <button class="btn btn-secondary" type="button" data-testid="leave-class" @click="setLeaveOpen(true)">
            {{ t('studentClasses.classPage.leave') }}
          </button>
        </template>
      </ClassPageHeader>

      <DataNotice
        :error="(!leaveOpen && membershipError) || resource.error.value"
        :on-retry="membershipError ? undefined : resource.reload"
      />

      <!-- Not joined yet: what the class holds, free to join, the lessons locked until then. -->
      <template v-if="!page.joined">
        <div class="panel student-class-join">
          <div class="student-class-join-copy">
            <p v-if="page.summary.description" class="student-class-join-about">
              <CjkText :text="page.summary.description" />
            </p>
            <p class="type-caption" data-testid="class-preview-facts">{{ previewFacts }}</p>
          </div>
          <button
            ref="joinButton"
            type="button"
            class="btn btn-primary"
            :disabled="busy"
            :aria-busy="busy"
            data-testid="join-class"
            @click="changeMembership('join')"
          >
            {{ t('studentClasses.classPage.preview.join') }}
          </button>
        </div>

        <div class="student-class-preview">
          <section
            v-for="unit in page.preview"
            :key="unit.id"
            class="panel student-class-unit"
            :aria-labelledby="`class-unit-${unit.id}`"
          >
            <h2 :id="`class-unit-${unit.id}`" class="card-title">
              <CjkText :text="t('classes.unitLabel', { number: unit.number, title: unit.title })" />
            </h2>
            <ol class="row-list">
              <li v-for="lesson in unit.lessons" :key="lesson.id" class="student-class-locked">
                <span class="student-class-lock" aria-hidden="true"><IconGlyph name="lock" :size="16" /></span>
                <span class="row-list-title"><CjkText :text="lesson.title" /></span>
              </li>
            </ol>
          </section>
        </div>
      </template>

      <template v-else>
        <p v-if="page.archived" class="callout is-compact" data-testid="class-archived">
          <IconGlyph name="archive" :size="16" />
          <span>{{ archivedBanner }}</span>
        </p>

        <section
          v-else-if="page.nextStep || page.summary.lessonCount > 0"
          class="panel student-class-next"
          aria-labelledby="class-next-title"
          data-testid="class-next"
        >
          <div class="row-list-copy">
            <h2 id="class-next-title" class="page-eyebrow">{{ t('studentClasses.classPage.nextStep') }}</h2>
            <p class="card-title"><CjkText :text="nextStepText" /></p>
          </div>
          <div class="btn-group">
            <RouterLink
              v-if="page.nextStep"
              class="btn btn-primary btn-wrap"
              :to="classLessonRoute(page.summary.id, page.nextStep.lessonId)"
              data-testid="continue-class"
            >
              <span>
                <CjkText
                  :text="
                    t(nextNotStarted ? 'studentClasses.classPage.start' : 'classes.continueNamed', {
                      title: page.nextStep.lessonTitle,
                    })
                  "
                />
              </span>
              <IconGlyph name="chevronRight" :size="16" />
            </RouterLink>
            <template v-else>
              <RouterLink class="btn btn-secondary" :to="{ name: 'student-classes-find' }">
                {{ t('classCatalogue.tabs.find') }}
              </RouterLink>
              <ResumePath />
            </template>
          </div>
        </section>

        <section
          v-for="unit in page.units"
          :key="unit.id"
          class="panel student-class-unit"
          :aria-labelledby="`class-unit-${unit.id}`"
        >
          <div class="row-list-copy">
            <h2 :id="`class-unit-${unit.id}`" class="card-title">
              <CjkText :text="t('classes.unitLabel', { number: unit.number, title: unit.title })" />
            </h2>
            <span v-if="unit.lessonCount" class="row-list-meta">
              {{ t('studentClasses.classPage.unitFacts', { done: unit.completedCount, total: unit.lessonCount }) }}
            </span>
          </div>
          <ol class="row-list student-class-lessons">
            <li v-for="lesson in unit.lessons" :key="lesson.id">
              <RouterLink
                v-if="lesson.available || lesson.hasResults"
                class="student-class-lesson"
                :to="classLessonRoute(page.summary.id, lesson.id)"
                :title="
                  t(lesson.available ? 'studentClasses.classPage.openLesson' : 'studentClasses.classPage.openResults', {
                    title: lesson.title,
                  })
                "
              >
                <strong class="row-list-title student-class-lesson-title"><CjkText :text="lesson.title" /></strong>
                <StatusPill
                  v-if="lesson.available"
                  :label="t(`studentClasses.lessonState.${lesson.status}`)"
                  :tone="stateTone(lesson)"
                />
                <StatusPill v-else :label="t('studentClasses.lessonState.resultsOnly')" tone="outline" />
                <IconGlyph class="class-row-chevron" name="chevronRight" :size="16" />
              </RouterLink>
              <div v-else class="student-class-lesson is-unavailable">
                <strong class="row-list-title student-class-lesson-title"><CjkText :text="lesson.title" /></strong>
                <StatusPill :label="t('studentClasses.lessonState.unavailable')" tone="outline" />
              </div>
            </li>
          </ol>
        </section>

        <ConfirmDialog
          :open="leaveOpen"
          :busy="busy"
          :error="membershipError"
          :title="t('studentClasses.classPage.leaveTitle', { title: page.summary.title })"
          :message="t('studentClasses.classPage.leaveMessage')"
          :confirm-label="t('studentClasses.classPage.leave')"
          :cancel-label="t('studentClasses.classPage.stay')"
          @confirm="changeMembership('leave')"
          @cancel="setLeaveOpen(false)"
        />
      </template>
    </template>

    <template v-else>
      <h1 class="sr-only">{{ t('nav.classes') }}</h1>
      <StatePanel
        v-if="resource.loading.value"
        heading-tag="h2"
        tone="loading"
        spacious
        :title="t('classes.loading')"
        :message="t('studentClasses.classPage.loading')"
      />
      <ClassLoadError
        v-else-if="resource.error.value"
        :title="t('classes.classLoadError')"
        :message="membershipCheckFailed && !unavailable ? t('common.membershipUnconfirmed') : resource.error.value"
        :reason="resource.errorReason.value"
        :back-to="{ name: 'student-classes' }"
        :back-label="t('studentClasses.classPage.backToClasses')"
        @retry="resource.reload"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { hasPrimer } from '@/config/scenarioTitles'
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import ClassPageHeader from '@/components/classes/ClassPageHeader.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill, { type PillTone } from '@/components/common/StatusPill.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { clearClassNotice, queueClassNotice } from '@/composables/useClassNotice'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageActive } from '@/composables/usePageNavigation'
import { useDeferredReload, useRecordById, useRequestFailure } from '@/composables/useResource'
import { useRecordGuard } from '@/composables/useStaleGuard'
import { classCatalogueMessages } from '@/plugins/classCatalogueMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import type { LessonProgressRow } from '@/types/classes'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { catalogueQuery, classLessonRoute, studyFacts } from '@/utils/classes'
import { classThemeLabel } from '@/utils/classThemes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatShortDate } from '@/utils/format'
import ResumePath from '@/components/classes/ResumePath.vue'
import { parseRecordId } from '@/utils/recordId'
import { operationId } from '@/utils/retryableSubmission'
import '@/styles/classes.css'

const { t } = useLocalMessages({
  studentClasses: studentClassesMessages,
  classes: classesMessages,
  classCatalogue: classCatalogueMessages,
})
const route = useRoute()
const router = useRouter()
const pageActive = usePageActive()
const { failure: membershipFailure, error: membershipError } = useRequestFailure()
const membershipCheckFailed = ref(false)
const leaveOpen = ref(false)
/** A join or a leave on its way: one at a time. */
const activeChange = shallowRef<(() => boolean) | null>(null)
const busy = computed(() => activeChange.value !== null)
const joinButton = ref<HTMLButtonElement | null>(null)

const classId = computed(() => (route.name === 'student-class' ? parseRecordId(route.params.classId) : null))
const resource = useRecordById(classId, studentClassesApi.classPage)
const page = resource.data
const unavailable = computed(() => resource.errorStatus.value === 403 || resource.errorStatus.value === 404)
watch(unavailable, (gone) => {
  if (gone) page.value = null
})
const refreshClass = useDeferredReload(resource, busy)
onDataChange(['study', 'resume'], () => {
  if (classId.value) refreshClass()
})
// A confirmation must never apply to a replacement enrolment or an archived class.
watch([() => page.value?.enrolment?.id, () => page.value?.archived], () => setLeaveOpen(false), { flush: 'sync' })

// Another class in this same page (Back or Forward): nothing of the last one stays.
const guardClass = useRecordGuard(classId, () => {
  activeChange.value = null
  membershipCheckFailed.value = false
  setLeaveOpen(false)
})

/** "Free · Beginner · about 52 min · best after Unit 3 of Learn · join to open the lessons" */
const previewFacts = computed(() => {
  const unit = page.value?.summary.bestAfterUnit
  return [
    t('classes.free'),
    studyFacts(page.value?.summary, t),
    unit ? t(hasPrimer(page.value?.summary.title) ? 'classes.guidedAfter' : 'classes.bestAfterLearn', { unit }) : null,
    t('studentClasses.classPage.preview.joinToOpen'),
  ]
    .filter(Boolean)
    .join(' · ')
})

/** "2 of 5 lessons done", or "Archived · 5 of 5 lessons done". */
const joinedFacts = computed(() => {
  const current = page.value
  if (!current) return ''
  const counts = { done: current.completedLessons, total: current.summary.lessonCount }
  const progress = t(
    current.archived ? 'studentClasses.archivedLessonsDone' : 'studentClasses.lessonsDone',
    counts,
    current.summary.lessonCount,
  )
  return [progress, studyFacts(current.summary, t)].filter(Boolean).join(' · ')
})

const archivedBanner = computed(() => {
  const at = page.value?.archivedAt
  return at
    ? t('studentClasses.classPage.archivedOn', { date: formatShortDate(at) })
    : t('studentClasses.classPage.archivedBanner')
})

/** The lesson to continue with is not begun yet: "Start: University Life" instead of "Continue: …". */
const nextNotStarted = computed(() => {
  const nextId = page.value?.nextStep?.lessonId
  const lessons = page.value?.units.flatMap((unit) => unit.lessons)
  return lessons?.find((lesson) => lesson.id === nextId)?.status === 'NOT_STARTED'
})

/** "Meeting Classmates · 3 of 4 steps done", "University Life · not started yet", or all done. */
const nextStepText = computed(() => {
  const next = page.value?.nextStep
  if (!next) return t('studentClasses.classPage.allDone')
  if (nextNotStarted.value) return t('studentClasses.classPage.nextNotStarted', { lesson: next.lessonTitle })
  if (!next.stepsTotal) return next.lessonTitle
  return t(
    'studentClasses.classPage.nextInProgress',
    {
      lesson: next.lessonTitle,
      done: next.stepsDone,
      total: next.stepsTotal,
    },
    next.stepsTotal,
  )
})

function stateTone(lesson: LessonProgressRow): PillTone {
  if (lesson.status === 'IN_PROGRESS') return 'info'
  return lesson.status === 'NOT_STARTED' ? 'outline' : 'success'
}

function setLeaveOpen(open: boolean): void {
  leaveOpen.value = open
  membershipFailure.value = null
}

/** A lost response may hide a completed change. Only the refreshed membership can settle it. */
function membershipConfirmed(joining: boolean, reason: unknown): boolean {
  if (resource.error.value || !page.value) {
    membershipCheckFailed.value = true
    page.value = null
    return false
  }
  // The archive banner explains why membership is now read-only.
  if (page.value.archived) return false
  if (page.value.joined === joining) return true

  const key = joining ? 'studentClasses.classPage.preview.joinError' : 'studentClasses.classPage.leaveError'
  membershipFailure.value = { reason, fallback: () => t(key) }
  return false
}

/** A join can be undone from My classes. Leaving is confirmed in the dialog. */
async function changeMembership(action: 'join' | 'leave'): Promise<void> {
  if (busy.value || !page.value || page.value.archived) return
  const isJoin = action === 'join'
  if (isJoin ? page.value.joined : !leaveOpen.value) return
  const session = getAuthSessionVersion()
  const isCurrent = guardClass()
  const { id, title } = page.value.summary
  // Leaving also withdraws unread notices about this class.
  const refreshMembership = () =>
    notifyDataChanged('study', session, { current: isCurrent(), notificationsChanged: !isJoin })
  const requestId = isJoin ? operationId() : undefined
  let enrolment = page.value.enrolment
  activeChange.value = isCurrent
  membershipFailure.value = null
  membershipCheckFailed.value = false
  try {
    try {
      if (isJoin) enrolment = await studentClassesApi.join(id, requestId)
      else if (enrolment) await studentClassesApi.leave(id, enrolment.id)
      else return
    } catch (reason) {
      if (isCurrent()) await resource.reload()
      if (!isCurrent() || !membershipConfirmed(isJoin, reason)) {
        if (isWriteOutcomeUnknown(reason)) refreshMembership()
        return
      }
      enrolment = page.value.enrolment
    }
    refreshMembership()
    if (!isCurrent()) return
    if (!isJoin) leaveOpen.value = false
    if (pageActive.value) {
      const joinedHere = isJoin && enrolment?.requestId === requestId
      queueClassNotice({
        message: t(isJoin ? 'studentClasses.classPage.preview.joined' : 'studentClasses.classPage.left', { title }),
        targetRoute: 'student-classes',
        ...(joinedHere && enrolment ? { joined: { classId: id, enrolmentId: enrolment.id } } : {}),
      })
      await router.push({ name: 'student-classes' }).catch(() => undefined)
      if (!isCurrent() || route.name !== 'student-class') return
      clearClassNotice()
    }
    // A pending or cancelled navigation can leave us here. Reuse any successful readback.
    if (page.value?.joined !== isJoin) {
      await resource.reload()
      if (isCurrent() && resource.error.value) page.value = null
    }
  } finally {
    if (activeChange.value === isCurrent) {
      activeChange.value = null
      if (isJoin && membershipFailure.value) await restoreFocusIfDropped(() => joinButton.value, isCurrent)
    }
  }
}
</script>
