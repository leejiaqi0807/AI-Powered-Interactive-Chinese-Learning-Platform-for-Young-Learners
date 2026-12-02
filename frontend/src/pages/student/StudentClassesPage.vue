<template>
  <div class="page-stack student-classes-page">
    <StudentClassesTabs :joined-count="overview?.classes.length" :catalogue-count="overview?.moreClassCount" />
    <AppToast :message="toast" :action="toastAction" />
    <DataNotice
      :error="undoError ?? (overview ? resource.error.value : null)"
      :on-retry="resource.error.value ? resource.reload : undefined"
    />

    <StudentClassListSkeleton v-if="resource.loading.value && !overview" :label="t('classes.loading')" />

    <StatePanel
      v-else-if="resource.error.value && !overview"
      heading-tag="h2"
      tone="error"
      :title="t('studentClasses.mine.loadErrorTitle')"
      :message="resource.error.value"
      @retry="resource.reload"
    />

    <template v-else-if="overview">
      <div v-if="!overview.classes.length" class="panel student-classes-empty">
        <StatePanel
          heading-tag="h2"
          tone="empty"
          icon="classes"
          :title="t('studentClasses.mine.emptyTitle')"
          :message="t('studentClasses.mine.emptyMessage')"
        >
          <template #actions>
            <RouterLink class="btn btn-primary" :to="{ name: 'student-classes-find' }">
              {{ t('classCatalogue.tabs.find') }}
            </RouterLink>
          </template>
        </StatePanel>
      </div>

      <ul v-else class="student-classes-list">
        <li
          v-for="(entry, index) in classes"
          :key="entry.summary.id"
          :aria-labelledby="`study-class-${entry.summary.id}`"
        >
          <StudentClassCard :summary="entry.summary" :featured="index === 0" :archived="entry.archived">
            <template #badge>
              <span
                v-if="entry.archived"
                class="student-classes-archived"
                :title="entry.archivedAt ? formatShortDate(entry.archivedAt) : undefined"
              >
                {{ t('studentClasses.mine.archived') }}
                <time v-if="entry.archivedAt" class="sr-only" :datetime="entry.archivedAt">{{
                  formatShortDate(entry.archivedAt)
                }}</time>
              </span>
            </template>
            <p v-if="entry.nextStep && !entry.archived" class="student-classes-next" data-testid="my-class-next">
              <IconGlyph name="play" :size="22" />
              <span><CjkText :text="t('studentClasses.mine.next', { title: entry.nextStep.lessonTitle })" /></span>
            </p>
            <div class="student-classes-progress">
              <ProgressBar
                :progress="entry.progressPercent"
                :label="t('studentClasses.mine.progressLabel', { title: entry.summary.title })"
              />
              <span class="student-classes-progress-label"
                ><IconGlyph v-if="entry.progressPercent === 100" name="check" :size="17" />{{
                  progressText(entry)
                }}</span
              >
            </div>
            <template #actions>
              <RouterLink
                v-if="entry.nextStep && !entry.archived"
                class="btn btn-primary"
                :to="classLessonRoute(entry.summary.id, entry.nextStep.lessonId)"
                :aria-label="
                  isNotStarted(entry)
                    ? t('studentClasses.mine.startLessonLabel', {
                        number: entry.nextStep.lessonNumber,
                        title: entry.nextStep.lessonTitle,
                      })
                    : t('studentClasses.mine.continueLessonLabel', { title: entry.nextStep.lessonTitle })
                "
              >
                {{
                  isNotStarted(entry)
                    ? t('studentClasses.mine.startLesson', { number: entry.nextStep.lessonNumber })
                    : t('studentClasses.mine.continueLesson')
                }}
                <IconGlyph name="arrowRight" :size="19" />
              </RouterLink>
              <RouterLink
                class="btn btn-secondary"
                :to="{ name: 'student-class', params: { classId: entry.summary.id } }"
                :aria-label="t('studentClasses.mine.openClassLabel', { title: entry.summary.title })"
              >
                {{ t('classes.openClass') }}
              </RouterLink>
            </template>
          </StudentClassCard>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { RouterLink, useRouter } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import StudentClassCard from '@/components/classes/StudentClassCard.vue'
import StudentClassListSkeleton from '@/components/classes/StudentClassListSkeleton.vue'
import StudentClassesTabs from '@/components/classes/StudentClassesTabs.vue'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useClassNotice } from '@/composables/useClassNotice'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageActive } from '@/composables/usePageNavigation'
import { useResource } from '@/composables/useResource'
import { classCatalogueMessages } from '@/plugins/classCatalogueMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import type { MyClassCard } from '@/types/classes'
import { resolveApiError } from '@/utils/apiError'
import { classLessonRoute } from '@/utils/classes'
import { formatShortDate } from '@/utils/format'
import '@/styles/classes.css'

const { t } = useLocalMessages({
  studentClasses: studentClassesMessages,
  classCatalogue: classCatalogueMessages,
  classes: classesMessages,
})
const router = useRouter()
const pageActive = usePageActive()

const resource = useResource(studentClassesApi.myClasses)
const overview = resource.data
// Give the first unfinished class with activity the larger card. Keep the other classes in server order.
const classes = computed(() => {
  const joined = overview.value?.classes ?? []
  const available = joined.filter((entry) => !entry.archived && entry.nextStep)
  const featured = available.find((entry) => !isNotStarted(entry)) ?? available[0]
  return featured ? [featured, ...joined.filter((entry) => entry !== featured)] : joined
})
const undoFailure = shallowRef<'unconfirmed' | { reason: unknown; title: string } | null>(null)
const undoError = computed(() => {
  const failure = undoFailure.value
  if (!failure) return null
  if (failure === 'unconfirmed') {
    return overview.value && resource.error.value ? t('studentClasses.membershipUnconfirmed') : null
  }
  return resolveApiError(failure.reason, t('studentClasses.mine.undoError', { title: failure.title }))
})
let undoing = false
const isUnmounted = useIsUnmounted()

/**
 * Undo of a join that ended here: the class is left again and the learner is back in Find classes, where it is listed
 * again. If navigation stops after the class was left, refresh this list to show the saved membership.
 */
async function undoJoin(classId: number, fallbackTitle?: string): Promise<void> {
  if (undoing) return
  undoing = true
  undoFailure.value = null
  const version = getAuthSessionVersion()
  const isCurrent = () => !isUnmounted() && version === getAuthSessionVersion()
  const title =
    overview.value?.classes.find((entry) => entry.summary.id === classId)?.summary.title ?? fallbackTitle ?? ''
  try {
    await studentClassesApi.leave(classId)
  } catch (reason) {
    if (!isCurrent()) return
    await resource.reload()
    if (!isCurrent()) return
    if (resource.error.value || !overview.value) {
      undoFailure.value = 'unconfirmed'
      return
    }
    if (overview.value.classes.some((entry) => entry.summary.id === classId)) {
      undoFailure.value = { reason, title }
      return
    }
  } finally {
    undoing = false
  }
  if (!isCurrent() || !pageActive.value) return
  await router.push({ name: 'student-classes-find' }).catch(() => undefined)
  if (isCurrent() && router.currentRoute.value.name === 'student-classes') {
    await resource.reload()
  }
}

const { toast, toastAction } = useClassNotice('student-classes', {
  label: t('common.undo'),
  run: (classId, title) => void undoJoin(classId, title),
})

/** Nothing begun yet in the whole class. */
function isNotStarted(entry: MyClassCard): boolean {
  return entry.lessons.every((lesson) => lesson.status === 'NOT_STARTED')
}

function progressText(entry: MyClassCard): string {
  const total = entry.summary.lessonCount
  return !entry.archived && isNotStarted(entry)
    ? t('studentClasses.lessonState.NOT_STARTED')
    : t('studentClasses.lessonsDone', { done: entry.completedLessons, total }, total)
}
</script>
