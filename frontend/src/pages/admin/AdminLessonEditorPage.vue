<template>
  <div class="page-stack workspace-page studio-lesson">
    <AppToast :message="toast" :action="toastAction" />

    <template v-if="editor">
      <PageHeaderBlock
        class="course-studio-heading"
        :style="classCoverStyle(editor.classTitle)"
        :title="editor.title"
        :description="headerDescription"
      >
        <template #before>
          <AppBreadcrumb
            :items="[
              { label: t('nav.classes'), to: { name: 'admin-classes' } },
              { label: editor.classTitle, to: classRoute },
              { label: editor.title },
            ]"
          />
        </template>
        <template v-if="editor.classStatus !== 'ARCHIVED' && !sharedUnit" #actions>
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
        <!-- Just published: the class page, where its other lessons are, is the next step (A3.34). -->
        <RouterLink
          v-if="justPublished && editor.status === 'PUBLISHED'"
          class="btn btn-secondary btn-sm"
          :to="classRoute"
          data-testid="open-class"
        >
          {{ t('classes.openClass') }}<IconGlyph name="chevronRight" :size="16" />
        </RouterLink>
      </section>

      <DataNotice v-if="contentConflict" :error="t('lessonEditor.conflictingEdits')">
        <template #actions>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="writePending" @click="reviewContent">
            {{ t('adminClasses.details.reviewSaved') }}
          </button>
        </template>
      </DataNotice>
      <section v-if="reviewedContent" class="panel card-body" aria-live="polite">
        <h2 class="card-title">{{ t('lessonEditor.savedVersion') }}</h2>
        <p>{{ reviewedContent.title }} · {{ reviewedContent.unitTitle }}</p>
        <ul v-if="reviewedContent.keyPhrases.length">
          <li v-for="(phrase, index) in reviewedContent.keyPhrases" :key="index">
            {{ phrase.chinese }} · {{ phrase.pinyin }} · {{ phrase.meaning }}
          </li>
        </ul>
      </section>
      <DataNotice
        v-if="!contentConflict || failure?.titleKey === 'lessonEditor.loadSavedFailed'"
        :error="failure?.message()"
        :error-title="failure?.titleKey ? t(failure.titleKey) : undefined"
      >
        <!-- A failed save can be repeated from here; a load error has its own retry in the page's error state. -->
        <template v-if="failure?.retry" #actions>
          <button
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

      <RouteTabs :tabs="tabs" :label="t('lessonEditor.tabsLabel')" :disabled="panelSaving" />

      <LessonContentPanel
        v-if="tab === 'content'"
        v-model:title="content.title"
        v-model:unit-id="content.unitId"
        v-model:key-phrases="content.keyPhrases"
        :editor="editor"
        :unit-names="unitNames"
        :title-error="titleError"
        :write-pending="writePending"
        @blur-title="validateTitle"
        @stale="onPanelStale"
        @updated="applyEditor"
        @notice="showToast"
        @saving="panelSaving = $event"
      />
      <LessonActivitiesPanel
        v-else-if="tab === 'activities'"
        :editor="editor"
        :inert="saving"
        @stale="onPanelStale"
        @updated="applyEditor"
        @notice="showToast"
        @saving="panelSaving = $event"
      />
      <LessonQuizPanel
        v-else-if="tab === 'quiz'"
        :editor="editor"
        :inert="saving"
        @stale="onPanelStale"
        @updated="applyEditor"
        @notice="showToast"
        @error="onPanelError"
        @deleted="offerQuestionUndo"
        @draft-pending="pendingQuizDraft = $event"
        @saving="panelSaving = $event"
      />
      <LessonPreviewPanel v-else :editor="livePreview!" :content-route="contentRoute" />

      <section class="panel lesson-footer" :aria-label="t('lessonEditor.footer.label')">
        <template v-if="editor.editable">
          <div class="lesson-footer-note">
            <span v-if="publishBlocker" id="lesson-publish-hint" class="lesson-footer-hint" data-testid="publish-hint">
              <IconGlyph name="edit" :size="16" />{{ publishBlocker }}
            </span>
            <!-- Saved edits of a published lesson can be dropped: learners keep the published version anyway. -->
            <button
              v-if="editor.status === 'PUBLISHED' && editor.hasUnpublishedChanges"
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
              :disabled="writePending || contentConflict || !dirty || !content.title.trim()"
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
              :disabled="writePending || contentConflict || Boolean(publishBlocker)"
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
        :back-to="classRoute"
        :back-label="t('classes.openClass')"
        @retry="resource.reload"
      />
    </template>

    <AppOverlay
      theme="study"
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
          @click="publish"
        >
          {{ t('lessonEditor.publish.action') }}
        </button>
      </template>
    </AppOverlay>

    <ConfirmDialog
      theme="study"
      :open="dialog === 'discard'"
      :title="t('lessonEditor.discard.title')"
      :message="t('lessonEditor.discard.message')"
      :confirm-label="t('lessonEditor.discard.action')"
      :cancel-label="t('lessonEditor.discard.keep')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="discardChanges"
    />

    <ConfirmDialog
      theme="study"
      :open="dialog === 'archive'"
      :title="t('adminClasses.archive.title', { title: editor?.title ?? '' })"
      :message="
        dirty
          ? t('lessonEditor.archive.messageWithUnsaved', {
              message: t('lessonEditor.archive.message'),
              unsaved: t('lessonEditor.archive.unsavedNote'),
            })
          : t('lessonEditor.archive.message')
      "
      :confirm-label="t('lessonEditor.archive.confirm')"
      :cancel-label="t('lessonEditor.archive.keep')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="archiveLesson"
    />

    <ConfirmDialog
      theme="study"
      :open="leaveTarget !== null"
      :title="t('adminClasses.details.leaveTitle')"
      :message="t('lessonEditor.leave.message')"
      :confirm-label="t('adminClasses.details.leaveConfirm')"
      :cancel-label="t('adminClasses.details.leaveKeep')"
      @cancel="leaveTarget = null"
      @confirm="leaveWithoutSaving"
    />
  </div>
</template>

<script setup lang="ts">
import { classCoverStyle } from '@/utils/classCover'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { lessonEditorApi } from '@/api/adminClasses'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import LessonActivitiesPanel from '@/components/classes/LessonActivitiesPanel.vue'
import LessonContentPanel from '@/components/classes/LessonContentPanel.vue'
import LessonPreviewPanel from '@/components/classes/LessonPreviewPanel.vue'
import LessonQuizPanel from '@/components/classes/LessonQuizPanel.vue'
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
import { useRecordById } from '@/composables/useResource'
import { usePageRedirect } from '@/composables/usePageNavigation'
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
  lessonDraftFields,
  lessonPublishBlocker,
  lessonQuiz,
  questionPayload,
  savedLessonContent,
  type LessonMissingPart,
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

const lessonContext = computed(() =>
  lessonId.value === null ? null : { lessonId: lessonId.value, classId: classId.value },
)
const resource = useRecordById(lessonContext, (context) =>
  lessonEditorApi.get(context.lessonId, context.classId ?? undefined),
)
const editor = resource.data
let pageVersion = 0

const resolvedClassId = computed(() => editor.value?.classId ?? classId.value)
const classRoute = computed<RouteLocationRaw>(() =>
  resolvedClassId.value !== null
    ? { name: 'admin-class', params: { classId: resolvedClassId.value } }
    : { name: 'admin-classes' },
)
const contentRoute = computed<RouteLocationRaw>(() =>
  resolvedClassId.value !== null && lessonId.value !== null
    ? { name: 'admin-lesson', params: { classId: resolvedClassId.value, lessonId: lessonId.value } }
    : classRoute.value,
)

const quiz = computed(() => (editor.value ? lessonQuiz(editor.value) : null))
const lessonQuizCount = computed(() => quiz.value?.questions.length ?? 0)

const tabs = computed<RouteTab[]>(() => {
  const currentClassId = resolvedClassId.value
  const currentLessonId = editor.value?.lessonId ?? lessonId.value
  if (currentClassId === null || currentLessonId === null) return []
  const params = { classId: currentClassId, lessonId: currentLessonId }
  return [
    { label: t('lessonEditor.tabs.content'), to: { name: 'admin-lesson', params }, icon: 'file' },
    {
      label: t('lessonEditor.activities.title'),
      to: { name: 'admin-lesson', params: { ...params, tab: 'activities' } },
      icon: 'target',
      count: editor.value?.activities.length ?? null,
    },
    {
      label: t('lessonEditor.tabs.quiz'),
      to: { name: 'admin-lesson', params: { ...params, tab: 'quiz' } },
      icon: 'quiz',
      count: lessonQuizCount.value,
    },
    {
      label: t('lessonEditor.tabs.preview'),
      to: { name: 'admin-lesson', params: { ...params, tab: 'preview' } },
      icon: 'eye',
    },
  ]
})

// Status: what the lesson is for learners right now (A3.14, A3.34).

const justPublished = ref(false)
const statusRef = ref<HTMLElement | null>(null)

const sharedUnit = computed(() => editor.value?.units.find((unit) => unit.id === editor.value?.unitId)?.shared)
const statusText = computed(() => {
  const current = editor.value
  if (!current) return ''
  if (current.classStatus === 'ARCHIVED') {
    return t(sharedUnit.value ? 'lessonEditor.footer.readOnlyClassArchived' : 'lessonEditor.status.classArchived')
  }
  if (current.status === 'ARCHIVED') return t('lessonEditor.status.archived')
  if (current.classStatus === 'DRAFT') return t('lessonEditor.status.draftClass')
  if (current.status === 'DRAFT') return t('lessonEditor.status.draft')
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

const readOnlyReason = computed(() => {
  if (sharedUnit.value) return t('adminClasses.units.sharedReadOnly')
  return editor.value?.classStatus === 'ARCHIVED'
    ? t('lessonEditor.footer.readOnlyClassArchived')
    : t('lessonEditor.footer.readOnlyArchived')
})

// Content form (saved with Save draft)

const contentConflict = ref(false)
const reviewedContent = shallowRef<LessonEditor | null>(null)
const contentBase = shallowRef<LessonEditor | null>(null)
const content = ref<LessonContentPayload>({ title: '', unitId: null, keyPhrases: [] })
const draft = computed(() => lessonDraftFields(content.value))
const draftJson = computed(() => JSON.stringify(draft.value))
const savedDraft = computed(() => (editor.value ? JSON.stringify(lessonDraftFields(editor.value)) : null))
const formSnapshot = computed(() => `${draftJson.value}|${content.value.unitId ?? ''}`)
const publishableContentDirty = computed(() => Boolean(editor.value?.editable) && draftJson.value !== savedDraft.value)
const contentTitle = computed(() => content.value.title)
const {
  error: titleError,
  validate: validateTitle,
  reset: resetTitleError,
} = useFieldCheck(contentTitle, (value) => (value.trim() ? null : t('lessonEditor.details.titleMissing')))

const dirty = computed(
  () =>
    publishableContentDirty.value || Boolean(editor.value?.editable && content.value.unitId !== editor.value.unitId),
)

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
  contentConflict.value = false
  reviewedContent.value = null
  contentBase.value = lesson
  content.value = savedLessonContent(lesson)
  resetTitleError()
}

function applyEditor(next: LessonEditor, keepEdits = dirty.value): void {
  if (next.lessonId !== lessonId.value) return
  resource.replace(next)
  failure.value = null
  if (next.hasUnpublishedChanges || next.status !== 'PUBLISHED') justPublished.value = false
  if (!keepEdits) fillContent(next)
}

watch(editor, (current, previous) => {
  if (!current || current.lessonId !== lessonId.value) return
  if (current.lessonId !== previous?.lessonId) fillContent(current)
  if (route.query.created) showToast(t('lessonEditor.created'))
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
  'review' | 'save' | 'publish' | 'discard' | 'archive' | 'restoreLesson' | 'restoreQuestion' | null
>(null)
const saving = computed(() => pendingAction.value !== null)
const saveDraftButton = ref<HTMLButtonElement | null>(null)
const publishButton = ref<HTMLButtonElement | null>(null)
const archiveLessonButton = ref<HTMLButtonElement | null>(null)
const restoreLessonButton = ref<HTMLButtonElement | null>(null)
const failure = shallowRef<{ titleKey?: string; message: () => string; retry?: () => void } | null>(null)
/** A write of the open tab's panel is out (video upload/remove, hint switch, question, AI draft, activity). */
const panelSaving = ref(false)
const pendingQuizDraft = ref(false)

async function onPanelStale(): Promise<void> {
  const current = editor.value
  const version = pageVersion
  if (!current) return
  const latest = await lessonEditorApi.get(current.lessonId, current.classId).catch(() => null)
  if (latest && version === pageVersion && editor.value === current) {
    const panelFailure = failure.value
    applyEditor(latest)
    failure.value = panelFailure
  }
}

function onPanelError(reason: unknown, errorKey: string): void {
  failure.value = { message: () => resolveApiError(reason, t(errorKey)) }
}

function isCurrentLessonRoute(target: { name?: unknown; params: Record<string, unknown> }): boolean {
  return (
    target.name === 'admin-lesson' &&
    lessonId.value !== null &&
    parseRecordId(target.params.classId) === classId.value &&
    parseRecordId(target.params.lessonId) === lessonId.value
  )
}

// Block switching to another tab of this lesson while a panel write or video upload is in flight, rather than queueing
// an invisible deferred jump that would discard inline errors on failure or yank the admin off the tab when a long
// upload finishes.
const removeTabGuard = router.beforeEach((to) => {
  if (panelSaving.value && isCurrentLessonRoute(to) && normalizedTab(to.params.tab) !== tab.value) {
    return false
  }
})
const hasPendingLeaveRisk = computed(
  () => dirty.value || pendingQuizDraft.value || panelSaving.value || pendingAction.value === 'publish',
)
const { leaveTarget, leaveWithoutSaving, trackSave } = useEditorLeaveGuard(
  (target) => isCurrentLessonRoute(target) && (!pendingQuizDraft.value || normalizedTab(target.params.tab) === 'quiz'),
  hasPendingLeaveRisk,
)

async function runPageAction(
  action: NonNullable<typeof pendingAction.value>,
  work: (isCurrent: () => boolean) => Promise<void>,
  onError: (reason: unknown) => void,
): Promise<boolean> {
  const version = pageVersion
  const isCurrent = () => version === pageVersion
  pendingAction.value = action
  failure.value = null
  try {
    await work(isCurrent)
    return isCurrent()
  } catch (reason) {
    if (isCurrent()) onError(reason)
    return false
  } finally {
    if (isCurrent()) pendingAction.value = null
  }
}

async function persistContent(
  id: number,
  isCurrent: () => boolean,
  submittedSnapshot = formSnapshot.value,
  reviewedLessonRevision?: string,
): Promise<boolean> {
  const submittedDraft = draft.value
  const payload = { ...submittedDraft, unitId: content.value.unitId }
  let next: LessonEditor
  try {
    if (!contentBase.value) return false
    next = await lessonEditorApi.saveContent(id, payload, contentBase.value.contentRevision, reviewedLessonRevision)
  } catch (reason) {
    if (!isCurrent()) return false
    if (apiErrorStatus(reason) === 409) {
      contentConflict.value = true
      dialog.value = null
    }
    if (!isWriteOutcomeUnknown(reason)) throw reason
    const saved = await lessonEditorApi.get(id, classId.value ?? undefined).catch(() => null)
    if (!isCurrent()) return false
    if (!saved || !saved.editable || saved.lessonId !== id || saved.unitId !== payload.unitId) throw reason
    if (JSON.stringify(lessonDraftFields(saved)) !== JSON.stringify(submittedDraft)) throw reason
    next = saved
  }
  if (!isCurrent()) return false
  contentBase.value = next
  applyEditor(next, formSnapshot.value !== submittedSnapshot)
  return true
}

async function reviewContent(): Promise<void> {
  const base = contentBase.value
  if (!base || writePending.value) return
  await runPageAction(
    'review',
    async (isCurrent) => {
      const latest = await lessonEditorApi.get(base.lessonId, base.classId)
      if (!isCurrent()) return
      const local = content.value
      const original = savedLessonContent(base)
      const changedPhrases = JSON.stringify(lessonDraftFields(local).keyPhrases) !== JSON.stringify(original.keyPhrases)
      applyEditor(latest, false)
      if (!latest.editable) return
      // Keep the administrator's edits, and take every field they left alone from the saved lesson.
      content.value = {
        title: local.title.trim() === original.title ? latest.title : local.title,
        unitId: local.unitId === original.unitId ? latest.unitId : local.unitId,
        keyPhrases: changedPhrases ? local.keyPhrases : savedLessonContent(latest).keyPhrases,
      }
      reviewedContent.value = latest
    },
    (reason) => {
      failure.value = {
        titleKey: 'lessonEditor.loadSavedFailed',
        message: () => resolveApiError(reason, t('lessonEditor.loadSavedFailed')),
      }
    },
  )
}

function saveFailureMessage(reason: unknown): string {
  return apiErrorStatus(reason) === null
    ? t('lessonEditor.saveFailed')
    : resolveApiError(reason, t('lessonEditor.saveFailed'))
}

async function saveContent(restoreFocus = false): Promise<void> {
  const id = lessonId.value
  if (id === null || writePending.value || contentConflict.value || !editor.value?.editable || !validateTitle()) return
  const version = pageVersion
  const shouldRestoreFocus = restoreFocus || document.activeElement === saveDraftButton.value
  const movedPublishedUnit = editor.value.status === 'PUBLISHED' && content.value.unitId !== editor.value.unitId
  const hadDraftContentChange = publishableContentDirty.value
  const submittedSnapshot = formSnapshot.value
  const save = runPageAction(
    'save',
    async (isCurrent) => {
      if (await persistContent(id, isCurrent, submittedSnapshot)) {
        const key = movedPublishedUnit
          ? hadDraftContentChange
            ? 'lessonEditor.savedWithUnitMove'
            : 'lessonEditor.savedUnitMoved'
          : 'lessonEditor.saved'
        showToast(t(key))
      }
    },
    (reason) => {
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
  if (shouldRestoreFocus && version === pageVersion) {
    await restoreFocusIfDropped(
      () =>
        saveDraftButton.value && !saveDraftButton.value.disabled
          ? saveDraftButton.value
          : ((publishButton.value && !publishButton.value.disabled ? publishButton.value : null) ??
            archiveLessonButton.value ??
            statusRef.value),
      () => version === pageVersion,
    )
  }
}

// Publish, archive, restore & discard

const dialog = ref<'publish' | 'discard' | 'archive' | null>(null)
const dialogError = ref<string | null>(null)

const writePending = computed(() => saving.value || panelSaving.value)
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

const publishBlocker = computed<string | null>(() => {
  const current = editor.value
  if (!current) return null
  const blocker = lessonPublishBlocker(current, draft.value, publishableContentDirty.value)
  if (!blocker) return null
  switch (blocker.kind) {
    case 'titleMissing':
      return t('lessonEditor.details.titleMissing')
    case 'missingParts':
      return t('lessonEditor.footer.needs', {
        items: formatList(
          blocker.parts.map((part) => t(MISSING_PART_KEYS[part])),
          locale.value,
        ),
      })
    case 'questionsShort':
      return t('lessonEditor.footer.questionsShort', { count: blocker.missing, total: QUIZ_SIZE }, blocker.missing)
    case 'questionsOver':
      return t('lessonEditor.footer.questionsOver', { count: blocker.extra, total: QUIZ_SIZE }, blocker.extra)
    case 'questionMedia':
      return t('lessonEditor.footer.questionMedia', { numbers: formatList(blocker.numbers.map(String), locale.value) })
    case 'aiDrafts':
      return t(
        'lessonEditor.footer.checkAiDrafts',
        { numbers: formatList(blocker.numbers.map(String), locale.value) },
        blocker.numbers.length,
      )
    case 'needsPinyin':
      return t('lessonEditor.footer.needsPinyin')
    case 'nothingNew':
      return t('lessonEditor.footer.nothingNew')
    default: {
      const exhaustive: never = blocker
      return exhaustive
    }
  }
})

const publishChecklist = computed(() => [
  t('lessonEditor.publish.content'),
  t('lessonEditor.publish.activities', {
    types: formatList(
      CLASS_ACTIVITY_TYPES.map((type) => t(`practiceType.${type}`)),
      locale.value,
    ),
  }),
  t('lessonEditor.publish.quiz', { count: lessonQuizCount.value }),
  t('lessonEditor.publish.pinyin'),
])

watch(dialog, () => {
  dialogError.value = null
})

async function runDialogAction(
  action: 'publish' | 'discard' | 'archive',
  work: (id: number, isCurrent: () => boolean) => Promise<void>,
  errorKey: string,
): Promise<boolean> {
  const id = lessonId.value
  if (id === null || writePending.value) return false
  dialogError.value = null
  return runPageAction(
    action,
    (isCurrent) => work(id, isCurrent),
    (reason) => {
      dialogError.value = resolveApiError(reason, t(errorKey))
      if (apiErrorStatus(reason) === 409 && (action === 'publish' || action === 'discard')) {
        dialog.value = null
        contentConflict.value = true
      }
    },
  )
}

async function publish(): Promise<void> {
  if (!editor.value?.editable) return
  await runDialogAction(
    'publish',
    async (id, isCurrent) => {
      if (dirty.value && !(await persistContent(id, isCurrent, formSnapshot.value, editor.value!.revision))) return
      if (editor.value?.status === 'PUBLISHED' && !editor.value.hasUnpublishedChanges) {
        dialog.value = null
        showToast(t('lessonEditor.saved'))
        return
      }
      const next = await lessonEditorApi.publish(id, editor.value!.revision)
      if (!isCurrent()) return
      applyEditor(next)
      justPublished.value = true
      dialog.value = null
      await nextTick()
      if (isCurrent()) statusRef.value?.focus()
    },
    'lessonEditor.publish.error',
  )
}

async function discardChanges(): Promise<void> {
  await runDialogAction(
    'discard',
    async (id, isCurrent) => {
      const next = await lessonEditorApi.discardChanges(id, editor.value!.revision)
      if (!isCurrent()) return
      applyEditor(next, false)
      dialog.value = null
      showToast(t('lessonEditor.discard.done'))
    },
    'lessonEditor.discard.error',
  )
}

async function archiveLesson(): Promise<void> {
  if (!editor.value?.editable) return
  const version = pageVersion
  const archived = await runDialogAction(
    'archive',
    async (id, isCurrent) => {
      const next = await lessonEditorApi.archive(id)
      if (!isCurrent()) return
      applyEditor(next, false)
      dialog.value = null
      showToast(t('lessonEditor.archive.done'))
    },
    'lessonEditor.archive.error',
  )
  if (archived && version === pageVersion) {
    await nextTick()
    if (version === pageVersion) (restoreLessonButton.value ?? statusRef.value)?.focus()
  }
}

async function restoreLesson(): Promise<void> {
  const id = lessonId.value
  if (
    id === null ||
    writePending.value ||
    editor.value?.status !== 'ARCHIVED' ||
    editor.value.classStatus === 'ARCHIVED' ||
    sharedUnit.value
  )
    return
  const version = pageVersion
  const hadFocus = document.activeElement === restoreLessonButton.value
  const restored = await runPageAction(
    'restoreLesson',
    async (isCurrent) => {
      const next = await lessonEditorApi.restore(id)
      if (!isCurrent()) return
      applyEditor(next, false)
      const asDraft = next.status === 'DRAFT'
      showToast(t(asDraft ? 'adminClasses.page.restoredDraft' : 'adminClasses.page.restored', { title: next.title }))
    },
    (reason) => {
      failure.value = {
        message: () => resolveApiError(reason, t('lessonEditor.archive.restoreError')),
        retry: () => {
          restoreLessonButton.value?.focus()
          void restoreLesson()
        },
      }
    },
  )
  if (version === pageVersion && (hadFocus || !document.activeElement || document.activeElement === document.body)) {
    await restoreFocusIfDropped(
      () => (restored ? (archiveLessonButton.value ?? statusRef.value) : restoreLessonButton.value),
      () => version === pageVersion,
    )
  }
}

// Undo of a deleted question (A3.36)

function offerQuestionUndo(question: EditorQuestion, quizId: number): void {
  const id = lessonId.value
  if (id === null) return
  const version = pageVersion
  const targetQuiz = quiz.value?.id ?? quizId
  const payload = { ...questionPayload(question), position: question.number }
  const submission = retryableSubmission()
  const restore = () => {
    if (version !== pageVersion || writePending.value) return
    void runPageAction(
      'restoreQuestion',
      async (isCurrent) => {
        const next = await submission.send([id, targetQuiz, payload], (key) =>
          lessonEditorApi.addQuestion(id, targetQuiz, payload, key),
        )
        if (isCurrent()) applyEditor(next)
      },
      (reason) => {
        failure.value = {
          message: () => resolveApiError(reason, t('lessonEditor.question.error')),
          retry: restore,
        }
      },
    )
  }
  showToast(t('lessonEditor.question.deleted', { number: question.number }), {
    label: t('common.undo'),
    run: restore,
  })
}

watch(
  lessonContext,
  () => {
    pageVersion++
    contentConflict.value = false
    reviewedContent.value = null
    pendingAction.value = null
    dialog.value = null
    hideToast()
    failure.value = null
    justPublished.value = false
    pendingQuizDraft.value = false
    panelSaving.value = false
  },
  { flush: 'sync' },
)

onBeforeUnmount(() => {
  pageVersion++
  removeTabGuard()
})
</script>
