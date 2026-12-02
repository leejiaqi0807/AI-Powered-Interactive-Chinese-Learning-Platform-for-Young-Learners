<template>
  <div class="class-detail">
    <template v-if="page">
      <div class="class-detail-toolbar">
        <RouterLink
          class="class-detail-back"
          :to="
            page.joined
              ? { name: 'student-classes' }
              : { name: 'student-classes-find', query: catalogueQuery(route.query) }
          "
        >
          <IconGlyph name="arrowLeft" :size="18" />
          {{ t(page.joined ? 'classCatalogue.tabs.mine' : 'classCatalogue.tabs.find') }}
        </RouterLink>
        <button
          v-if="page.joined && !page.archived"
          class="class-detail-leave"
          type="button"
          data-testid="leave-class"
          @click="leaveOpen = true"
        >
          {{ t('studentClasses.classPage.leave') }}
        </button>
      </div>

      <DataNotice
        :error="(!leaveOpen && membershipError) || resource.error.value"
        :on-retry="membershipError ? undefined : resource.reload"
      />

      <header class="class-detail-hero" :style="classCoverStyle(page.summary.title)">
        <div class="class-detail-intro">
          <p v-if="page.summary.topicName" class="class-detail-topic">
            <IconGlyph name="students" :size="23" /><CjkText :text="page.summary.topicName" />
          </p>
          <h1><CjkText :text="page.summary.title" /></h1>
          <p v-if="page.summary.description" class="class-detail-description">
            <CjkText :text="page.summary.description" />
          </p>
          <div v-if="page.joined && page.summary.lessonCount" class="class-detail-progress">
            <ProgressBar
              :progress="ratioPercent(page.completedLessons, page.summary.lessonCount)"
              :label="t('studentClasses.mine.progressLabel', { title: page.summary.title })"
            />
            <span>{{
              t(
                'studentClasses.classPage.lessonsComplete',
                { done: page.completedLessons, total: page.summary.lessonCount },
                page.summary.lessonCount,
              )
            }}</span>
          </div>
          <p v-else-if="!page.joined" class="class-detail-preview-facts">
            {{ t('classCatalogue.lessons', page.summary.lessonCount) }}
          </p>
        </div>
      </header>

      <p v-if="page.archived" class="callout is-compact" data-testid="class-archived">
        <IconGlyph name="archive" :size="16" /><span>{{ archivedBanner }}</span>
      </p>
      <p
        v-else-if="page.joined && !page.nextStep && page.summary.lessonCount > 0"
        class="callout is-compact"
        data-testid="class-complete"
      >
        <IconGlyph name="check" :size="18" /><span>{{ t('studentClasses.classPage.allDone') }}</span>
      </p>

      <div class="class-detail-body">
        <section class="class-detail-outline" aria-labelledby="class-outline-title">
          <h2 id="class-outline-title">{{ t('studentClasses.classPage.outline') }}</h2>
          <p v-if="!units.length" class="class-detail-description">{{ t('studentClasses.classPage.emptyOutline') }}</p>
          <section
            v-for="(unit, index) in units"
            :key="unit.id"
            class="class-detail-unit"
            :aria-labelledby="`class-unit-${unit.id}`"
          >
            <div class="class-unit-head">
              <h3
                :id="`class-unit-${unit.id}`"
                :aria-label="t('classes.unitLabel', { number: index + 1, title: unit.title })"
              >
                <span class="class-unit-number" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
                <span><CjkText :text="unit.title" /></span>
              </h3>
              <span v-if="unit.completedCount !== null" class="class-unit-count">{{
                t('studentClasses.classPage.unitFacts', { done: unit.completedCount, total: unit.lessonCount })
              }}</span>
            </div>
            <ol class="class-detail-lessons">
              <li v-for="lesson in unit.lessons" :key="lesson.id">
                <component
                  :is="lesson.available ? RouterLink : 'div'"
                  class="class-detail-row"
                  :class="{ 'is-current': lesson.id === currentLessonId }"
                  :to="lesson.available ? classLessonRoute(page.summary.id, lesson.id) : undefined"
                  :aria-current="lesson.id === currentLessonId ? 'step' : undefined"
                  :title="
                    lesson.available ? t('studentClasses.classPage.openLesson', { title: lesson.title }) : undefined
                  "
                >
                  <span
                    class="class-row-marker"
                    :class="lesson.available ? lesson.status?.toLowerCase() : 'locked'"
                    aria-hidden="true"
                  >
                    <IconGlyph v-if="!lesson.available" name="lock" :size="14" />
                    <IconGlyph v-else-if="lesson.status === 'COMPLETED'" name="check" :size="14" />
                    <span
                      v-else-if="lesson.status === 'IN_PROGRESS' || lesson.id === currentLessonId"
                      class="class-row-play"
                    ></span>
                  </span>
                  <span class="class-row-name"><CjkText :text="lesson.title" /></span>
                  <span v-if="lesson.status" class="class-row-state">{{
                    t(`studentClasses.lessonState.${lesson.available ? lesson.status : 'unavailable'}`)
                  }}</span>
                  <IconGlyph v-if="lesson.available" name="chevronRight" :size="16" />
                </component>
              </li>
            </ol>
          </section>
        </section>

        <section
          v-if="!page.archived && page.nextStep"
          class="class-detail-next"
          aria-labelledby="class-next-title"
          data-testid="class-next"
        >
          <div class="class-next-head">
            <h2 id="class-next-title">
              <IconGlyph name="play" :size="24" />{{ t('studentClasses.classPage.nextStep') }}
            </h2>
            <span v-if="!nextNotStarted && page.nextStep.stepsTotal" class="class-step-count">{{
              t(
                'studentClasses.classPage.stepsDone',
                { done: page.nextStep.stepsDone, total: page.nextStep.stepsTotal },
                page.nextStep.stepsTotal,
              )
            }}</span>
          </div>
          <h3><CjkText :text="page.nextStep.lessonTitle" /></h3>
          <p v-if="page.nextStep.lessonSummary" class="class-detail-description">
            <CjkText :text="page.nextStep.lessonSummary" />
          </p>
          <img
            class="class-next-notebook"
            src="@/assets/class-greeting-notebook.webp"
            alt=""
            width="444"
            height="252"
          />
          <RouterLink
            class="btn btn-primary class-detail-action"
            :to="classLessonRoute(page.summary.id, page.nextStep.lessonId)"
            data-testid="continue-class"
            :aria-label="
              nextNotStarted
                ? t('studentClasses.mine.startLessonLabel', {
                    number: page.nextStep.lessonNumber,
                    title: page.nextStep.lessonTitle,
                  })
                : t('studentClasses.mine.continueLessonLabel', { title: page.nextStep.lessonTitle })
            "
          >
            {{ t(nextNotStarted ? 'studentClasses.classPage.startLesson' : 'studentClasses.mine.continueLesson') }}
            <IconGlyph name="arrowRight" :size="19" />
          </RouterLink>
        </section>
        <aside v-else-if="!page.joined" class="class-detail-next">
          <p class="class-detail-preview-facts" data-testid="class-preview-facts">{{ previewFacts }}</p>
          <img
            class="class-next-notebook"
            src="@/assets/class-greeting-notebook.webp"
            alt=""
            width="444"
            height="252"
          />
          <button
            ref="joinButton"
            type="button"
            class="btn btn-primary class-detail-action"
            :disabled="busy"
            :aria-busy="busy"
            data-testid="join-class"
            @click="changeMembership('join')"
          >
            {{ t('studentClasses.classPage.preview.join') }}<IconGlyph name="arrowRight" :size="19" />
          </button>
        </aside>
      </div>

      <ConfirmDialog
        v-if="page.joined"
        theme="study"
        :open="leaveOpen"
        :busy="busy"
        :error="membershipError"
        :title="t('studentClasses.classPage.leaveTitle', { title: page.summary.title })"
        :message="t('studentClasses.classPage.leaveMessage')"
        :confirm-label="t('studentClasses.classPage.leave')"
        :cancel-label="t('studentClasses.classPage.stay')"
        @confirm="changeMembership('leave')"
        @cancel="closeLeave"
      />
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
        :message="membershipCheckFailed ? t('studentClasses.membershipUnconfirmed') : resource.error.value"
        :back-to="{ name: 'student-classes' }"
        :back-label="t('studentClasses.classPage.backToClasses')"
        @retry="resource.reload"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { classCoverStyle } from '@/utils/classCover'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { clearClassNotice, queueClassNotice } from '@/composables/useClassNotice'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageActive } from '@/composables/usePageNavigation'
import { useRecordById, useRequestFailure } from '@/composables/useResource'
import { classCatalogueMessages } from '@/plugins/classCatalogueMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import { catalogueQuery, classLessonRoute } from '@/utils/classes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatShortDate, ratioPercent } from '@/utils/format'
import { parseRecordId } from '@/utils/recordId'
import '@/styles/class-detail.css'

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
const busy = ref(false)
const joinButton = ref<HTMLButtonElement | null>(null)
let pageVersion = 0
onBeforeUnmount(() => pageVersion++)

const classId = computed(() => (route.name === 'student-class' ? parseRecordId(route.params.classId) : null))
const resource = useRecordById(classId, studentClassesApi.classPage)
const page = resource.data

// Another class in this same page (Back or Forward): nothing of the last one stays.
watch(classId, () => {
  pageVersion++
  busy.value = false
  membershipCheckFailed.value = false
  closeLeave()
})

/** "Free · best after Unit 3 of Learn · join to open the lessons" */
const previewFacts = computed(() => {
  const unit = page.value?.summary.bestAfterUnit
  return [
    t('classes.free'),
    unit ? t('classes.bestAfterLearn', { unit }) : null,
    t('studentClasses.classPage.preview.joinToOpen'),
  ]
    .filter(Boolean)
    .join(' · ')
})

const units = computed(() => {
  const current = page.value
  if (!current) return []
  if (current.joined) return current.units
  return current.preview.map((unit) => ({
    ...unit,
    completedCount: null,
    lessonCount: unit.lessons.length,
    lessons: unit.lessons.map((lesson) => ({ ...lesson, status: null, available: false })),
  }))
})

const currentLessonId = computed(() => (page.value?.archived ? null : page.value?.nextStep?.lessonId))

const archivedBanner = computed(() => {
  const at = page.value?.archivedAt
  return at
    ? t('studentClasses.classPage.archivedOn', { date: formatShortDate(at) })
    : t('studentClasses.classPage.archivedBanner')
})

const nextNotStarted = computed(() => {
  const next = page.value?.nextStep
  if (!next) return false
  const row = page.value?.units.flatMap((unit) => unit.lessons).find((lesson) => lesson.id === next.lessonId)
  return row ? row.status === 'NOT_STARTED' : next.stepsDone === 0
})

function closeLeave(): void {
  leaveOpen.value = false
  membershipFailure.value = null
}

async function returnToMyClasses(isCurrent: () => boolean): Promise<void> {
  await router.push({ name: 'student-classes' }).catch(() => undefined)
  if (isCurrent() && router.currentRoute.value.name === 'student-class') {
    clearClassNotice()
    await resource.reload()
    if (isCurrent() && resource.error.value) page.value = null
  }
}

/** A join can be undone from My classes. Leaving is confirmed in the dialog. */
async function changeMembership(action: 'join' | 'leave'): Promise<void> {
  if (busy.value || !page.value) return
  const version = pageVersion
  const session = getAuthSessionVersion()
  const isCurrent = () => version === pageVersion && session === getAuthSessionVersion()
  const { id, title } = page.value.summary
  const isJoin = action === 'join'
  let refocusJoin = false
  busy.value = true
  membershipFailure.value = null
  membershipCheckFailed.value = false
  try {
    try {
      await studentClassesApi[action](id)
    } catch (reason) {
      if (!isCurrent()) return
      await resource.reload()
      if (!isCurrent()) return
      if (resource.error.value || !page.value) {
        membershipCheckFailed.value = true
        closeLeave()
        page.value = null
        return
      }
      if (page.value.joined !== isJoin) {
        const key = isJoin ? 'studentClasses.classPage.preview.joinError' : 'studentClasses.classPage.leaveError'
        membershipFailure.value = { reason, fallback: () => t(key) }
        refocusJoin = isJoin
        return
      }
    }
    if (!isCurrent()) return
    if (!isJoin) leaveOpen.value = false
    if (pageActive.value) {
      queueClassNotice(
        isJoin
          ? {
              message: t('studentClasses.classPage.preview.joined', { title }),
              targetRoute: 'student-classes',
              joinedClassId: id,
              joinedClassTitle: title,
            }
          : { message: t('studentClasses.classPage.left', { title }), targetRoute: 'student-classes' },
      )
      await returnToMyClasses(isCurrent)
    }
  } finally {
    if (version === pageVersion) busy.value = false
    if (refocusJoin) await restoreFocusIfDropped(() => joinButton.value, isCurrent)
  }
}
</script>
