<template>
  <div class="page-stack">
    <AppToast :message="toast" :action="toastAction" />

    <template v-if="editor">
      <PageHeaderBlock :title="editor.title" :description="headerDescription">
        <template #before>
          <AppBreadcrumb
            :items="[
              { label: t('nav.classes'), to: { name: 'admin-classes' } },
              { label: editor.classTitle, to: classRoute },
              { label: editor.title },
            ]"
          />
        </template>
        <!-- The other states are explained in the status line under the header, with their badge. -->
        <template v-if="!statusText" #badge>
          <StatusPill :label="t(`adminClasses.statuses.${editor.status}`)" :tone="contentStatusTone(editor.status)" />
        </template>
        <template v-if="editor.classStatus !== 'ARCHIVED'" #actions>
          <button
            v-if="editor.status === 'ARCHIVED'"
            ref="restoreLessonButton"
            type="button"
            class="btn btn-secondary"
            :disabled="writePending"
            :aria-busy="pendingAction === 'restoreLesson'"
            data-testid="restore-lesson"
            @click="restoreLesson"
          >
            <IconGlyph name="archive" :size="16" />{{ t('adminClasses.page.restore') }}
          </button>
          <button
            v-else
            ref="archiveLessonButton"
            type="button"
            class="btn btn-ghost"
            :disabled="writePending"
            data-testid="archive-lesson"
            @click="dialog = 'archive'"
          >
            <IconGlyph name="archive" :size="16" />{{ t('adminClasses.page.archive') }}
          </button>
        </template>
      </PageHeaderBlock>

      <section
        v-if="statusText"
        ref="statusRef"
        class="panel lesson-status"
        tabindex="-1"
        data-testid="lesson-status"
        :aria-label="t('lessonEditor.status.label')"
      >
        <span class="lesson-status-line">
          <StatusPill :label="t(`adminClasses.statuses.${editor.status}`)" :tone="contentStatusTone(editor.status)" />
          <span class="type-caption">{{ statusText }}</span>
        </span>
        <!-- Just published: the class page, where its other lessons are, is the next step. -->
        <RouterLink
          v-if="justPublished && editor.status === 'PUBLISHED'"
          class="btn btn-secondary btn-sm"
          :to="classRoute"
          data-testid="open-class"
        >
          {{ t('classes.openClass') }}<IconGlyph name="chevronRight" :size="16" />
        </RouterLink>
      </section>

      <DataNotice
        ref="noticeRef"
        :error="failure?.message()"
        :error-title="failure?.titleKey ? t(failure.titleKey) : undefined"
      >
        <!-- A failed save can be repeated from here; a load error has its own retry in the page's error state. -->
        <template v-if="failure?.removed || failure?.review || failure?.retry" #actions>
          <RouterLink v-if="failure.removed" class="btn btn-secondary btn-sm" :to="{ name: 'admin-classes' }">
            {{ t('nav.classes') }}
          </RouterLink>
          <button
            v-else-if="failure.review"
            ref="reviewButton"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="writePending"
            :aria-busy="pendingAction === 'review'"
            data-testid="review-saved"
            @click="reviewSaved"
          >
            {{ t('lessonEditor.reviewSaved') }}
          </button>
          <button
            v-else
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="writePending"
            data-testid="retry-save"
            @click="failure?.retry?.()"
          >
            {{ t('common.retry') }}
          </button>
        </template>
      </DataNotice>

      <RouteTabs :tabs="tabs" :label="t('lessonEditor.tabsLabel')" :disabled="tabsLocked" />

      <LessonContentPanel
        v-if="tab === 'content'"
        v-model:title="content.title"
        v-model:unit-id="content.unitId"
        v-model:key-phrases="content.keyPhrases"
        :editor="panelEditor!"
        :removed="failure?.removed"
        :unit-names="unitNames"
        :title-error="titleError"
        :write-pending="writePending"
        :inert="pendingAction === 'copy'"
        @blur-title="validateTitle"
        @removed="markRemoved"
        @updated="applyPanelUpdate"
        @notice="showToast"
        @saving="panelSaving = $event"
      />
      <LessonActivitiesPanel
        v-else-if="tab === 'activities'"
        :editor="panelEditor!"
        :inert="saving"
        @removed="markRemoved"
        @updated="applyPanelUpdate"
        @notice="showToast"
        @saving="panelSaving = $event"
      />
      <LessonQuizPanel
        v-else-if="tab === 'quiz'"
        :editor="panelEditor!"
        :inert="saving"
        @removed="markRemoved"
        @updated="applyPanelUpdate"
        @notice="showToast"
        @error="onQuizError"
        @deleted="offerQuestionUndo"
        @draft-pending="pendingQuizDraft = $event"
        @copy="copyLesson"
        @saving="panelSaving = $event"
      />
      <LessonPreviewPanel
        v-else
        :editor="livePreview!"
        :content-route="contentRoute"
        @video-unavailable="showCurrentVideo"
      />

      <section class="panel lesson-footer" :aria-label="t('lessonEditor.footer.label')">
        <template v-if="editor.editable">
          <div class="lesson-footer-note">
            <span v-if="publishBlocker" id="lesson-publish-hint" class="lesson-footer-hint" data-testid="publish-hint">
              <IconGlyph name="edit" :size="16" />{{ publishBlocker }}
            </span>
            <!-- Saved edits of a published lesson can be dropped: learners keep the published version anyway. -->
            <button
              v-if="canDiscard"
              type="button"
              class="btn btn-ghost btn-sm"
              :disabled="writePending"
              data-testid="discard-changes"
              @click="dialog = 'discard'"
            >
              {{ t('lessonEditor.discard.action') }}
            </button>
          </div>
          <div class="btn-group">
            <button
              ref="saveDraftButton"
              type="button"
              class="btn btn-secondary"
              :disabled="writePending || !dirty || !draft.title"
              :aria-busy="pendingAction === 'save'"
              data-testid="save-draft"
              @click="saveContent()"
            >
              {{ t('lessonEditor.footer.saveDraft') }}
            </button>
            <button
              ref="publishButton"
              type="button"
              class="btn btn-primary"
              :disabled="writePending || Boolean(publishBlocker)"
              :aria-describedby="publishBlocker ? 'lesson-publish-hint' : undefined"
              data-testid="open-publish"
              @click="dialog = 'publish'"
            >
              <IconGlyph name="send" :size="16" />{{ t('lessonEditor.publish.action') }}
            </button>
          </div>
        </template>
        <template v-else>
          <div class="lesson-footer-note">
            <span class="lesson-footer-hint" data-testid="read-only-reason"
              ><IconGlyph name="lock" :size="16" />{{ readOnlyReason }}</span
            >
          </div>
          <RouterLink class="btn btn-secondary" :to="classRoute">
            {{ t('classes.openClass') }}<IconGlyph name="chevronRight" :size="16" />
          </RouterLink>
        </template>
      </section>
    </template>

    <template v-else>
      <h1 class="sr-only">{{ t('nav.classes') }}</h1>
      <StatePanel
        v-if="resource.loading.value"
        heading-tag="h2"
        tone="loading"
        spacious
        :title="t('lessonEditor.loading')"
        :message="t('common.loadingMessage')"
      />
      <ClassLoadError
        v-else
        :title="t('classes.lessonLoadError')"
        :message="resource.error.value"
        :reason="resource.errorReason.value"
        :back-to="classRoute"
        :back-label="t('classes.openClass')"
        @retry="resource.reload"
      />
    </template>

    <AppOverlay
      :open="dialog === 'publish'"
      :title="t('adminClasses.publish.title', { title: livePreview?.title ?? '' })"
      :busy="saving"
      test-id="publish-dialog"
      @close="dialog = null"
    >
      <ul class="row-list authoring-checklist">
        <li v-for="item in publishChecklist" :key="item">
          <span class="authoring-tile is-filled" aria-hidden="true"><IconGlyph name="check" :size="16" /></span>
          <strong class="row-list-title">{{ item }}</strong>
        </li>
      </ul>
      <p v-if="dirty" class="overlay-message">{{ t('lessonEditor.publish.saveFirst') }}</p>
      <p v-if="dialogError" class="field-error" role="alert">{{ dialogError }}</p>
      <template #footer>
        <button type="button" class="btn btn-secondary" :disabled="saving" data-autofocus @click="dialog = null">
          {{ t('common.cancel') }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="saving"
          :aria-busy="pendingAction === 'publish'"
          data-testid="publish-confirm"
          @click="confirmAction"
        >
          {{ t('lessonEditor.publish.action') }}
        </button>
      </template>
    </AppOverlay>

    <ConfirmDialog
      :open="dialog === 'discard'"
      :title="t('lessonEditor.discard.title')"
      :message="withUnsavedNote(t('lessonEditor.discard.message'))"
      :confirm-label="t('lessonEditor.discard.action')"
      :cancel-label="t('lessonEditor.discard.keep')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="confirmAction"
    />

    <ConfirmDialog
      :open="dialog === 'archive'"
      :title="t('adminClasses.archive.title', { title: editor?.title ?? '' })"
      :message="withUnsavedNote(t(`lessonEditor.archive.${editor?.status === 'DRAFT' ? 'draftMessage' : 'message'}`))"
      :confirm-label="t('lessonEditor.archive.confirm')"
      :cancel-label="t('lessonEditor.archive.keep')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="confirmAction"
    />

    <ConfirmDialog v-bind="leaveDialog" :message="t('lessonEditor.leave.message')" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, provide, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationNormalized, type RouteLocationRaw } from 'vue-router'

import { lessonEditorApi } from '@/api/adminClasses'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import LessonActivitiesPanel from '@/components/classes/admin/LessonActivitiesPanel.vue'
import LessonContentPanel from '@/components/classes/admin/LessonContentPanel.vue'
import LessonPreviewPanel from '@/components/classes/admin/LessonPreviewPanel.vue'
import LessonQuizPanel from '@/components/classes/admin/LessonQuizPanel.vue'
import { LessonOvertakenError, lessonRemoved, sendLessonChange } from '@/components/classes/admin/lessonChanges'
import { lessonDrawerKey } from '@/components/classes/admin/useLessonPanelGuard'
import AppBreadcrumb from '@/components/common/AppBreadcrumb.vue'
import AppOverlay from '@/components/common/AppOverlay.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import RouteTabs, { type RouteTab } from '@/components/common/RouteTabs.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import PageHeaderBlock from '@/components/layout/PageHeaderBlock.vue'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRecordById, useRequestFailure } from '@/composables/useResource'
import { usePageRedirect } from '@/composables/usePageNavigation'
import { useRecordGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { adminClassesMessages } from '@/plugins/adminClassesMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { lessonEditorMessages } from '@/plugins/lessonEditorMessages'
import type { EditorQuestion, LessonContentPayload, LessonEditor } from '@/types/adminClasses'
import { CLASS_ACTIVITY_TYPES } from '@/types/classes'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatList } from '@/utils/format'
import {
  QUIZ_SIZE,
  hasRoomForQuestion,
  lessonDraftFields,
  lessonPublishBlocker,
  matchesPublishedLesson,
  questionAdded,
  questionPayload,
  savedLessonContent,
  type LessonMissingPart,
  type LessonPublishBlocker,
} from '@/utils/lessonEditor'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'
import '@/styles/class-authoring.css'

const { t, locale } = useLocalMessages({
  lessonEditor: lessonEditorMessages,
  adminClasses: adminClassesMessages,
  classes: classesMessages,
})
const route = useRoute()
const router = useRouter()
const { toast, toastAction, showToast, hideToast } = useToast()

function normalizedTab(value: unknown): 'content' | 'activities' | 'quiz' | 'preview' {
  return value === 'activities' || value === 'quiz' || value === 'preview' ? value : 'content'
}

const classId = computed(() => parseRecordId(route.params.classId))
const lessonId = computed(() => parseRecordId(route.params.lessonId))
const tab = computed(() => normalizedTab(route.params.tab))

const resource = useRecordById(lessonId, (id) => lessonEditorApi.get(id))
const editor = resource.data

const resolvedClassId = computed(() => editor.value?.classId ?? classId.value)
const classRoute = computed<RouteLocationRaw>(() =>
  resolvedClassId.value !== null
    ? { name: 'admin-class', params: { classId: resolvedClassId.value } }
    : { name: 'admin-classes' },
)
/** The address of one of the lesson's tabs. Content, the first one, goes without a name. */
function tabRoute(name: 'activities' | 'quiz' | 'preview' | null = null): RouteLocationRaw {
  return { name: 'admin-lesson', params: { classId: resolvedClassId.value, lessonId: lessonId.value, tab: name } }
}
const contentRoute = computed(() => tabRoute())

const quiz = computed(() => editor.value?.quiz ?? null)
const lessonQuizCount = computed(() => quiz.value?.questions.length ?? 0)

const tabs = computed<RouteTab[]>(() => [
  { label: t('lessonEditor.tabs.content'), to: contentRoute.value, icon: 'file' },
  {
    label: t('lessonEditor.activities.title'),
    to: tabRoute('activities'),
    icon: 'target',
    count: editor.value?.activities.length,
  },
  { label: t('lessonEditor.tabs.quiz'), to: tabRoute('quiz'), icon: 'quiz', count: lessonQuizCount.value },
  { label: t('lessonEditor.tabs.preview'), to: tabRoute('preview'), icon: 'eye' },
])

// Status: what the lesson is for learners right now.

const justPublished = ref(false)
const statusRef = ref<HTMLElement | null>(null)

const statusText = computed(() => {
  const current = editor.value
  if (!current) return ''
  if (current.classStatus === 'ARCHIVED') {
    return t('lessonEditor.status.classArchived')
  }
  if (current.status === 'ARCHIVED') return t('lessonEditor.status.archived')
  if (current.classStatus === 'DRAFT') return t('lessonEditor.status.draftClass')
  if (current.status === 'DRAFT') return t(`lessonEditor.status.${current.classFull ? 'classFull' : 'draft'}`)
  return justPublished.value ? t('lessonEditor.status.publishedConfirmation') : ''
})

const unitNames = computed(
  () =>
    new Map(
      (editor.value?.units ?? []).map((unit, index) => [
        unit.id,
        t('classes.unitLabel', { number: index + 1, title: unit.title }),
      ]),
    ),
)

const headerDescription = computed(() => {
  const current = editor.value
  if (!current) return ''
  const unit = unitNames.value.get(current.unitId) ?? current.unitTitle
  const publishedAndEditable =
    current.classStatus === 'PUBLISHED' && current.status === 'PUBLISHED' && current.editable && !justPublished.value
  return publishedAndEditable ? t('lessonEditor.status.publishedMeta', { unit }) : unit
})

const readOnlyReason = computed(() =>
  t(
    editor.value?.classStatus === 'ARCHIVED'
      ? 'lessonEditor.footer.readOnlyClassArchived'
      : 'lessonEditor.footer.readOnlyArchived',
  ),
)

// Content form (saved with Save draft)

const content = ref<LessonContentPayload>({ title: '', unitId: null, keyPhrases: [] })
// Only unanswered attempts against the current version can explain a later conflict.
const unconfirmedContents = reactive(new Set<string>())
const draft = computed(() => lessonDraftFields(content.value))
const savedDraft = computed(() => editor.value && JSON.stringify(lessonDraftFields(editor.value)))
const publishableContentDirty = computed(
  () => editor.value?.editable === true && JSON.stringify(draft.value) !== savedDraft.value,
)
// Moving a lesson is saved immediately. Only the title and phrases need publishing.
const dirty = computed(
  () =>
    editor.value?.editable === true &&
    (unconfirmedContents.size > 0 || content.value.unitId !== editor.value.unitId || publishableContentDirty.value),
)
const formSnapshot = computed(() => contentSnapshot(content.value))
const contentTitle = computed(() => draft.value.title)
const {
  error: titleError,
  validate: validateTitle,
  reset: resetTitleError,
} = useFieldCheck(contentTitle, (value) => (value ? null : t('lessonEditor.details.titleMissing')))

const livePreview = computed<LessonEditor | null>(() =>
  editor.value
    ? {
        ...editor.value,
        title: draft.value.title || editor.value.title,
        unitId: content.value.unitId ?? editor.value.unitId,
        unitTitle: unitNames.value.get(content.value.unitId ?? editor.value.unitId) ?? editor.value.unitTitle,
        keyPhrases: draft.value.keyPhrases,
      }
    : null,
)

function fillContent(lesson: LessonEditor): void {
  content.value = savedLessonContent(lesson)
  resetTitleError()
}

/** Save draft also moves the lesson, so a title and phrases alone cannot identify an earlier save. */
function contentSnapshot(lesson: LessonContentPayload): string {
  return JSON.stringify([lesson.unitId, lessonDraftFields(lesson)])
}

function applyEditor(next: LessonEditor, keepEdits?: boolean): void {
  if (next.lessonId !== lessonId.value) return
  // A panel can read back the latest editor after a lost response or a replay.
  // Keep the original write precondition if the saved content under a local draft changed.
  if (
    keepEdits === undefined &&
    dirty.value &&
    (!next.editable || !editor.value || contentSnapshot(next) !== contentSnapshot(editor.value))
  ) {
    askForReview(next)
    return
  }
  const preserve = keepEdits ?? dirty.value
  unconfirmedContents.clear()
  resource.replace(next)
  failure.value = null
  if (next.hasUnpublishedChanges || next.status !== 'PUBLISHED') justPublished.value = false
  if (!preserve) fillContent(next)
}

/** The title, unit or phrases changed elsewhere while there are edits to them here: nothing is replaced unasked. */
function askForReview(latest: LessonEditor): void {
  const { editable } = latest
  failure.value = {
    message: () => t(editable ? 'lessonEditor.concurrentEdit' : 'lessonEditor.concurrentArchive'),
    review: true,
  }
}

/**
 * Shows the lesson as it is saved now. An edit to a field that nobody else has changed stays in the form; where both
 * changed the same one, the saved text shows.
 */
async function reviewSaved(): Promise<void> {
  const base = editor.value
  if (!base || writePending.value) return
  const stillOpen = guardLesson()
  await runPageAction(
    'review',
    async (isCurrent) => {
      const latest = await lessonEditorApi.get(base.lessonId)
      if (!isCurrent()) return
      const before = savedLessonContent(base)
      const typed = content.value
      applyEditor(latest, false)
      if (!latest.editable) return
      const saved = content.value
      const merged = <K extends keyof LessonContentPayload>(key: K) =>
        JSON.stringify(saved[key]) === JSON.stringify(before[key]) ? typed[key] : saved[key]
      content.value = { title: merged('title'), unitId: merged('unitId'), keyPhrases: merged('keyPhrases') }
    },
    (reason) => {
      failure.value = { message: () => resolveApiError(reason, t('classes.lessonLoadError')), review: true }
    },
  )
  await restoreFocusIfDropped(
    () => [reviewButton.value, document.getElementById('lesson-title'), statusRef.value],
    stillOpen,
  )
}

// Retrying navigation to a confirmed copy must not create a second draft.
let unopenedCopy: RouteLocationRaw | null = null

watch(editor, (current, previous) => {
  if (!current || current.lessonId !== lessonId.value) return
  if (current.updatedAt !== previous?.updatedAt) unopenedCopy = null
  if (current.lessonId !== previous?.lessonId) fillContent(current)
  if (route.query.created)
    showToast(t(route.query.created === 'copy' ? 'lessonEditor.copy.done' : 'lessonEditor.created'))
})
usePageRedirect(() => {
  const current = editor.value
  if (!current || current.lessonId !== lessonId.value || (current.classId === classId.value && !route.query.created)) {
    return null
  }
  return {
    name: 'admin-lesson',
    params: { ...route.params, classId: current.classId },
    query: { ...route.query, created: undefined },
    hash: route.hash,
  }
})

const pendingAction = ref<
  'save' | 'review' | 'publish' | 'discard' | 'archive' | 'restoreLesson' | 'restoreQuestion' | 'copy' | null
>(null)
const saving = computed(() => pendingAction.value !== null)
const saveDraftButton = ref<HTMLButtonElement | null>(null)
const publishButton = ref<HTMLButtonElement | null>(null)
const archiveLessonButton = ref<HTMLButtonElement | null>(null)
const restoreLessonButton = ref<HTMLButtonElement | null>(null)
const reviewButton = ref<HTMLButtonElement | null>(null)
const failure = shallowRef<{
  titleKey?: string
  message: () => string
  retry?: () => void
  /** Another version is waiting to be shown over the edits here. */
  review?: boolean
  removed?: boolean
} | null>(null)
// Leave local text available for copying. The original editor still owns the unsaved-change guard.
const panelEditor = computed(() =>
  failure.value?.removed && editor.value ? { ...editor.value, editable: false } : editor.value,
)
function markRemoved(): void {
  dialog.value = null
  failure.value = { message: () => t('lessonEditor.removed'), removed: true }
}
const noticeRef = ref<{ $el: HTMLElement } | null>(null)
// Save and Publish are at the end of a long page, the notice at its top: bring it into view.
watch(
  failure,
  (shown) => {
    if (shown) noticeRef.value?.$el.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
/** A write of the open tab's panel is out (video upload/remove, hint switch, question, AI draft, activity). */
const panelSaving = ref(false)
const pendingQuizDraft = ref(false)

function onQuizError(reason: unknown): void {
  reportFailure(reason, 'lessonEditor.quiz.error')
}

/** A change overtaken by one made elsewhere has no retry: the admin first checks the version now shown. */
function reportFailure(reason: unknown, fallbackKey: string, retry?: () => void): void {
  if (reason instanceof LessonOvertakenError) showLatest(reason.latest)
  else failure.value = { message: () => resolveApiError(reason, t(fallbackKey)), retry }
}

/**
 * After a change made elsewhere has overtaken one sent from here, the page shows that version (unless edits typed here
 * would be lost with it) and says so.
 */
function showLatest(latest: LessonEditor): void {
  applyEditor(latest)
  failure.value ??= { message: () => t('lessonEditor.changedElsewhere') }
}

/** The class can be archived and quiz questions can lock without a write to the lesson itself. */
function sameLessonVersion(current: LessonEditor, latest: LessonEditor): boolean {
  return (
    current.updatedAt === latest.updatedAt &&
    current.classStatus === latest.classStatus &&
    current.quiz?.questionsLocked === latest.quiz?.questionsLocked
  )
}

/** An open confirmation belongs to the version the admin reviewed before the background read. */
function reviewRefresh(latest: LessonEditor): void {
  dialog.value = null
  showLatest(latest)
}

function applyPanelUpdate(latest: LessonEditor): void {
  // Closing a drawer can start a readback. Never let it replace a pending page action's snapshot.
  const current = editor.value
  if (saving.value || !current || current.lessonId !== latest.lessonId) return
  if (dialog.value && !sameLessonVersion(current, latest)) reviewRefresh(latest)
  else applyEditor(latest)
}

/** The first change made elsewhere, or publishing it there, gives the recording another id: Play needs that version. */
async function showCurrentVideo(): Promise<void> {
  const current = editor.value
  if (!current || writePending.value) return
  const stillOpen = guardLesson()
  const latest = await lessonEditorApi.get(current.lessonId).catch(() => null)
  if (!latest || !stillOpen() || editor.value !== current || writePending.value || sameLessonVersion(current, latest))
    return
  reviewRefresh(latest)
}

function isCurrentLessonRoute(target: RouteLocationNormalized): boolean {
  return (
    target.name === 'admin-lesson' &&
    lessonId.value !== null &&
    parseRecordId(target.params.classId) === classId.value &&
    parseRecordId(target.params.lessonId) === lessonId.value
  )
}

// Keep the active panel mounted for its result. Copy will navigate away from the confirmed draft.
const tabsLocked = computed(() => panelSaving.value || pendingAction.value === 'copy')
const removeTabGuard = router.beforeEach(
  (to) => !tabsLocked.value || !isCurrentLessonRoute(to) || normalizedTab(to.params.tab) === tab.value,
)
const drawerDirty = ref(false)
const tabHasDraft = computed(() => drawerDirty.value || pendingQuizDraft.value)
const hasPendingLeaveRisk = computed(
  () => dirty.value || tabHasDraft.value || panelSaving.value || pendingAction.value === 'publish',
)
const { leaveDialog, leaveTo, trackSave, askToLeave } = useEditorLeaveGuard(
  (target) => isCurrentLessonRoute(target) && (!tabHasDraft.value || normalizedTab(target.params.tab) === tab.value),
  hasPendingLeaveRisk,
)
provide(lessonDrawerKey, { dirty: drawerDirty, askToLeave })

async function runPageAction(
  action: NonNullable<typeof pendingAction.value>,
  work: (isCurrent: () => boolean) => Promise<void>,
  onError: (reason: unknown) => void,
): Promise<boolean> {
  const isCurrent = guardLesson()
  pendingAction.value = action
  failure.value = null
  try {
    await work(isCurrent)
    return isCurrent()
  } catch (reason) {
    if (isCurrent()) {
      if (lessonRemoved(reason)) markRemoved()
      else onError(reason)
    }
    return false
  } finally {
    if (isCurrent()) pendingAction.value = null
  }
}

async function persistContent(
  current: LessonEditor,
  isCurrent: () => boolean,
  submittedSnapshot = formSnapshot.value,
): Promise<'saved' | 'readBack' | false> {
  const original = contentSnapshot(current)
  const payload = { ...draft.value, unitId: content.value.unitId }
  let readBack = false
  const change = sendLessonChange(
    current,
    {
      send: (version) => lessonEditorApi.saveContent(version, payload),
      applied: (latest) => {
        readBack = true
        return latest.editable && contentSnapshot(latest) === submittedSnapshot
      },
      stillApplies: (latest) => {
        const snapshot = contentSnapshot(latest)
        return latest.editable && (snapshot === original || unconfirmedContents.has(snapshot))
      },
    },
    isCurrent,
  )
  const next = await change.catch((reason: unknown) => {
    if (isCurrent() && isWriteOutcomeUnknown(reason)) unconfirmedContents.add(submittedSnapshot)
    throw reason
  })
  if (!isCurrent()) return false
  applyEditor(next, formSnapshot.value !== submittedSnapshot)
  return readBack ? 'readBack' : 'saved'
}

function saveFailureMessage(reason: unknown): string {
  return apiErrorStatus(reason) === null
    ? t('lessonEditor.saveFailed')
    : resolveApiError(reason, t('lessonEditor.saveFailed'))
}

async function saveContent(restoreFocus = false): Promise<void> {
  const current = editor.value
  if (writePending.value || !current?.editable || !validateTitle()) return
  const stillOpen = guardLesson()
  const shouldRestoreFocus = restoreFocus || document.activeElement === saveDraftButton.value
  const movedPublishedUnit = current.status === 'PUBLISHED' && content.value.unitId !== current.unitId
  const hadDraftContentChange = publishableContentDirty.value
  const submittedSnapshot = formSnapshot.value
  const save = runPageAction(
    'save',
    async (isCurrent) => {
      if (await persistContent(current, isCurrent, submittedSnapshot)) {
        const key = movedPublishedUnit
          ? hadDraftContentChange
            ? 'lessonEditor.savedWithUnitMove'
            : 'lessonEditor.savedUnitMoved'
          : 'lessonEditor.saved'
        showToast(t(key))
      }
    },
    (reason) => {
      if (reason instanceof LessonOvertakenError) {
        askForReview(reason.latest)
        return
      }
      failure.value = {
        titleKey: isWriteOutcomeUnknown(reason) ? 'lessonEditor.saveUnconfirmedTitle' : 'lessonEditor.saveFailedTitle',
        message: () => saveFailureMessage(reason),
        retry: () => {
          void saveContent(true)
        },
      }
    },
  )
  await trackSave(save, () => formSnapshot.value === submittedSnapshot && !panelSaving.value && !pendingQuizDraft.value)
  if (shouldRestoreFocus) {
    await restoreFocusIfDropped(
      () => [saveDraftButton.value, publishButton.value, archiveLessonButton.value, statusRef.value],
      stillOpen,
    )
  }
}

// Publish, archive, restore & discard

const dialog = ref<'publish' | 'discard' | 'archive' | null>(null)
const { failure: dialogFailure, error: dialogError } = useRequestFailure()

const writePending = computed(() => saving.value || panelSaving.value || failure.value?.removed === true)
watch(
  writePending,
  (pending) => {
    if (pending && toastAction.value) hideToast()
  },
  { flush: 'sync' },
)

const MISSING_PART_KEYS: Record<LessonMissingPart, string> = {
  video: 'lessonEditor.footer.needVideo',
  phrases: 'lessonEditor.footer.needPhrases',
  activities: 'lessonEditor.footer.needActivities',
  matchingChoices: 'lessonEditor.footer.needMatchingChoices',
  quiz: 'lessonEditor.footer.needQuiz',
}

const lessonRequirements = { activities: CLASS_ACTIVITY_TYPES.length, questions: QUIZ_SIZE }

function publishBlockerText(blocker: LessonPublishBlocker): string {
  switch (blocker.kind) {
    case 'titleMissing':
      return t('lessonEditor.details.titleMissing')
    case 'missingParts':
      return t('lessonEditor.footer.needs', {
        items: formatList(
          blocker.parts.map((part) => t(MISSING_PART_KEYS[part], lessonRequirements)),
          locale.value,
        ),
      })
    case 'questionsShort':
      return t('lessonEditor.footer.questionsShort', { count: blocker.missing, total: QUIZ_SIZE })
    case 'questionsOver':
      return t('lessonEditor.footer.questionsOver', { count: blocker.extra, total: QUIZ_SIZE })
    case 'questionMedia':
      return t('lessonEditor.footer.questionMedia', { numbers: formatList(blocker.numbers.map(String), locale.value) })
    case 'aiDrafts':
      return t(
        'lessonEditor.footer.checkAiDrafts',
        { numbers: formatList(blocker.numbers.map(String), locale.value) },
        blocker.numbers.length,
      )
    case 'phrasesIncomplete':
      return t('lessonEditor.footer.phrasesIncomplete')
    case 'needsPinyin':
      return t('lessonEditor.footer.needsPinyin')
    case 'nothingNew':
      return t(`lessonEditor.footer.${quiz.value?.correctionsWaiting ? 'correctionsWaiting' : 'nothingNew'}`)
  }
}
const publishBlocker = computed(() => {
  if (!editor.value) return null
  const blocker = lessonPublishBlocker(editor.value, draft.value, publishableContentDirty.value)
  return blocker && publishBlockerText(blocker)
})
const canDiscard = computed(
  () => editor.value?.status === 'PUBLISHED' && (editor.value.hasUnpublishedChanges || quiz.value?.correctionsWaiting),
)

const publishChecklist = computed(() => [
  t('lessonEditor.publish.content'),
  t('lessonEditor.publish.activities', {
    ...lessonRequirements,
    types: formatList(
      CLASS_ACTIVITY_TYPES.map((type) => t(`practiceType.${type}`)),
      locale.value,
    ),
  }),
  t('lessonEditor.publish.quiz', { count: lessonQuizCount.value }),
  t('lessonEditor.publish.pinyin'),
])

watch(dialog, () => {
  dialogFailure.value = null
})

/** Archiving and discarding both refill the form from the saved lesson. */
function withUnsavedNote(message: string): string {
  return dirty.value
    ? t('lessonEditor.archive.messageWithUnsaved', { message, unsaved: t('lessonEditor.archive.unsavedNote') })
    : message
}

async function publishLesson(current: LessonEditor, isCurrent: () => boolean): Promise<void> {
  if (dirty.value) {
    const result = await persistContent(current, isCurrent)
    if (!result || !isCurrent()) return
    // This only confirms the form. The quiz, activities or video may have changed since the admin confirmed.
    if (result === 'readBack' || dirty.value) {
      showToast({ text: t('lessonEditor.reviewBeforePublishing'), tone: 'info' })
      return
    }
  }
  const confirmed = editor.value
  if (!confirmed) return
  if (confirmed.status === 'PUBLISHED' && !confirmed.hasUnpublishedChanges) {
    showToast(t('lessonEditor.saved'))
    return
  }
  const next = await sendLessonChange(
    confirmed,
    {
      send: lessonEditorApi.publish,
      // Without unpublished changes the lesson was published as confirmed, or its changes were discarded elsewhere.
      applied: (latest) =>
        latest.status === 'PUBLISHED' && !latest.hasUnpublishedChanges && matchesPublishedLesson(latest, confirmed),
    },
    isCurrent,
  )
  if (!isCurrent()) return
  applyEditor(next)
  // Learners took the quiz before its corrected questions went live: those stayed behind.
  if (next.quiz?.correctionsWaiting) {
    failure.value = {
      titleKey: 'lessonEditor.publish.questionsLockedTitle',
      message: () => t('lessonEditor.publish.questionsLocked'),
    }
  } else {
    justPublished.value = true
  }
}

async function archiveOrDiscard(
  current: LessonEditor,
  action: 'archive' | 'discard',
  isCurrent: () => boolean,
): Promise<void> {
  const next = await sendLessonChange(
    current,
    action === 'archive'
      ? {
          send: lessonEditorApi.archive,
          applied: (latest) => latest.status === 'ARCHIVED',
        }
      : {
          send: lessonEditorApi.discardChanges,
          // The changes are gone, unless another admin has just published them.
          applied: (latest) =>
            latest.status === 'PUBLISHED' &&
            !latest.hasUnpublishedChanges &&
            !latest.quiz?.correctionsWaiting &&
            (!current.hasUnpublishedChanges || !matchesPublishedLesson(latest, current)),
        },
    isCurrent,
  )
  if (!isCurrent()) return
  applyEditor(next, false)
  showToast(t(`lessonEditor.${action}.done`))
}

async function confirmAction(): Promise<void> {
  const action = dialog.value
  const current = editor.value
  if (!action || writePending.value || !current?.editable) return
  const stillOpen = guardLesson()
  dialogFailure.value = null
  const done = await runPageAction(
    action,
    (isCurrent) =>
      action === 'publish' ? publishLesson(current, isCurrent) : archiveOrDiscard(current, action, isCurrent),
    (reason) => {
      let errorKey = `lessonEditor.${action}.error`
      if (reason instanceof LessonOvertakenError) {
        errorKey = 'lessonEditor.changedElsewhere'
        applyEditor(reason.latest)
        // A refreshed lesson can lose its draft or fail the publish checklist. Only offer a retry the page still allows.
        if (
          !reason.latest.editable ||
          failure.value ||
          (action === 'publish' && publishBlocker.value) ||
          (action === 'discard' && !canDiscard.value)
        ) {
          dialog.value = null
          failure.value ??= { message: () => t(errorKey) }
          return
        }
      }
      dialogFailure.value = { reason, fallback: () => t(errorKey) }
    },
  )
  if (!done || !stillOpen()) return
  dialog.value = null
  if (action === 'discard') return
  await nextTick()
  if (!stillOpen()) return
  if (action === 'archive') (restoreLessonButton.value ?? statusRef.value)?.focus()
  else if (justPublished.value) statusRef.value?.focus()
}

async function restoreLesson(): Promise<void> {
  const current = editor.value
  if (writePending.value || current?.status !== 'ARCHIVED' || current.classStatus === 'ARCHIVED') return
  const stillOpen = guardLesson()
  const restored = await runPageAction(
    'restoreLesson',
    async (isCurrent) => {
      const next = await sendLessonChange(
        current,
        {
          send: lessonEditorApi.restore,
          applied: (latest) => latest.status === 'DRAFT' || latest.status === 'PUBLISHED',
        },
        isCurrent,
      )
      if (!isCurrent()) return
      applyEditor(next, false)
      const asDraft = next.status === 'DRAFT'
      // The editor shows the title of the unpublished version, which is not what learners get back.
      const key = next.hasUnpublishedChanges
        ? 'lessonEditor.archive.restoredPublished'
        : asDraft
          ? 'adminClasses.page.restoredDraft'
          : 'adminClasses.page.restored'
      showToast(t(key, { title: next.title }))
    },
    (reason) => {
      reportFailure(reason, 'lessonEditor.archive.restoreError', () => {
        restoreLessonButton.value?.focus()
        void restoreLesson()
      })
    },
  )
  await restoreFocusIfDropped(
    () => (restored ? (archiveLessonButton.value ?? statusRef.value) : restoreLessonButton.value),
    stillOpen,
  )
}

// Correcting a quiz that learners have taken: its questions stay locked, so the lesson is copied into a new draft.

const lessonCopy = retryableSubmission()
function copyLesson(): void {
  if (writePending.value || !editor.value?.editable) return
  // The copy has the saved lesson only: decide about unsaved edits first.
  if (hasPendingLeaveRisk.value) askToLeave(() => void openCopy())
  else void openCopy()
}

async function openCopy(): Promise<void> {
  const id = lessonId.value
  if (id === null || writePending.value) return
  await runPageAction(
    'copy',
    async (isCurrent) => {
      if (!unopenedCopy) {
        const copy = await lessonCopy.send(id, (key) => lessonEditorApi.copy(id, key))
        if (!isCurrent()) return
        unopenedCopy = {
          name: 'admin-lesson',
          params: { classId: copy.classId, lessonId: copy.lessonId, tab: 'quiz' },
          query: { created: 'copy' },
        }
      }
      const failed = await leaveTo(unopenedCopy).catch(() => true)
      if (failed && isCurrent()) {
        failure.value = {
          titleKey: 'lessonEditor.copy.created',
          message: () => t('common.openPageError'),
          retry: copyLesson,
        }
      }
    },
    (reason) => reportFailure(reason, 'lessonEditor.copy.error', copyLesson),
  )
}

// Undo of a deleted question

function offerQuestionUndo(question: EditorQuestion, quizId: number): void {
  const stillOpen = guardLesson()
  const payload = { ...questionPayload(question), position: question.number }
  const submission = retryableSubmission()
  const restore = () => {
    const current = editor.value
    if (!stillOpen() || writePending.value || !current) return
    void runPageAction(
      'restoreQuestion',
      async (isCurrent) => {
        const next = await sendLessonChange(
          current,
          {
            send: (version) => {
              const targetQuiz = version.quiz?.id ?? quizId
              return submission.send([version.lessonId, targetQuiz, payload], (key) =>
                lessonEditorApi.addQuestion(version, targetQuiz, payload, key),
              )
            },
            applied: (latest) => questionAdded(current, latest, payload),
            stillApplies: hasRoomForQuestion,
          },
          isCurrent,
        )
        if (isCurrent()) applyEditor(next)
      },
      (reason) => reportFailure(reason, 'lessonEditor.question.error', restore),
    )
  }
  showToast(t('lessonEditor.question.deleted', { number: question.number }), {
    label: t('common.undo'),
    run: restore,
  })
}

const guardLesson = useRecordGuard(lessonId, () => {
  unconfirmedContents.clear()
  unopenedCopy = null
  pendingAction.value = null
  dialog.value = null
  hideToast()
  failure.value = null
  justPublished.value = false
  pendingQuizDraft.value = false
  panelSaving.value = false
})

onBeforeUnmount(removeTabGuard)
</script>
