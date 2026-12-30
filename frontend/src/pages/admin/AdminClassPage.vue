<template>
  <div class="page-stack">
    <AppToast :message="toast" />

    <template v-if="page">
      <PageHeaderBlock :title="page.title" :description="meta">
        <template #before>
          <AppBreadcrumb :items="[{ label: t('nav.classes'), to: { name: 'admin-classes' } }, { label: page.title }]" />
        </template>
        <template #badge>
          <StatusPill :label="t(`adminClasses.statuses.${page.status}`)" :tone="contentStatusTone(page.status)" />
        </template>
        <template #actions>
          <template v-if="page.status === 'DRAFT'">
            <button
              ref="deleteClassButton"
              type="button"
              class="btn btn-ghost"
              :disabled="saving"
              data-testid="delete-class"
              @click="dialog = 'delete'"
            >
              <IconGlyph name="trash" :size="16" />{{ t('adminClasses.page.delete') }}
            </button>
            <button
              ref="publishClassButton"
              type="button"
              class="btn btn-primary"
              :disabled="!page.canPublish || saving"
              :aria-describedby="page.canPublish ? undefined : noticeId"
              data-testid="publish-class"
              @click="dialog = 'publish'"
            >
              {{ t('adminClasses.page.publish') }}
            </button>
          </template>
          <button
            v-else-if="page.status === 'PUBLISHED'"
            ref="archiveClassButton"
            type="button"
            class="btn btn-ghost"
            :disabled="saving"
            data-testid="archive-class"
            @click="dialog = 'archive'"
          >
            <IconGlyph name="archive" :size="16" />{{ t('adminClasses.page.archive') }}
          </button>
          <button
            v-else
            ref="restoreClassButton"
            type="button"
            class="btn btn-secondary"
            :disabled="saving"
            :aria-busy="saving"
            data-testid="restore-class"
            @click="restore"
          >
            <IconGlyph name="archive" :size="16" />{{ t('adminClasses.page.restore') }}
          </button>
        </template>
      </PageHeaderBlock>

      <DataNotice v-if="detailsConflict" :error="actionError ?? t('adminClasses.details.conflict')">
        <template #actions>
          <button
            ref="reviewSavedButton"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="saving"
            @click="reviewSavedDetails"
          >
            {{ t('adminClasses.details.reviewSaved') }}
          </button>
        </template>
      </DataNotice>
      <DataNotice
        v-else
        :error="actionError ?? resource.error.value"
        :on-retry="actionError ? undefined : resource.reload"
      />
      <p v-if="page.status === 'DRAFT'" :id="noticeId" class="callout" role="note" data-testid="class-notice">
        <IconGlyph name="info" :size="18" />
        <span>
          {{ t('adminClasses.page.draftNotice') }}
          <template v-if="!page.canPublish"> {{ t('adminClasses.page.publishCondition') }}</template>
        </span>
      </p>
      <p v-else-if="page.status === 'ARCHIVED'" class="callout" role="note" data-testid="class-notice">
        <IconGlyph name="archive" :size="18" />
        <span>
          {{ t('adminClasses.page.archivedNotice') }}
          <strong v-if="detailsDirty">{{ t('adminClasses.details.archivedDraft') }}</strong>
        </span>
      </p>

      <RouteTabs :tabs="tabs" :label="t('adminClasses.page.tabsLabel')" :disabled="unitsSaving" />

      <AdminClassUnits
        v-if="tab === 'lessons'"
        ref="unitsPanel"
        :key="page.id"
        :class-id="page.id"
        :units="page.units"
        :updated-at="page.updatedAt"
        :editable="editable"
        :class-saving="classSaving"
        :show-latest="showLatest"
        @reload="resource.reload"
        @updated="showUnits"
        @lesson-created="openCreatedLesson"
        @notice="showToast"
      />

      <section v-else class="panel authoring-card" aria-labelledby="admin-class-details-title">
        <h2 id="admin-class-details-title" class="card-title">{{ t('adminClasses.details.title') }}</h2>
        <DataNotice :error="topicsError" @retry="reloadTopics" />
        <form :id="formId" novalidate @submit.prevent="saveDetails">
          <ClassDetailsFields
            ref="detailsFields"
            v-model="form"
            :themes="themeOptions"
            :learn-units="learnUnits"
            :disabled="!editable || saving"
            :title-error="titleError"
            @title-blur="validateTitle"
          />
        </form>
        <div v-if="editable" class="class-details-actions">
          <button
            ref="saveDetailsButton"
            type="submit"
            class="btn btn-primary"
            :form="formId"
            :disabled="saving || detailsConflict || !detailsDirty || Boolean(titleError)"
            :aria-busy="saving"
            data-testid="save-details"
            @mousedown.prevent
          >
            {{ t('adminClasses.details.save') }}
          </button>
        </div>
      </section>
    </template>

    <template v-else>
      <h1 class="sr-only">{{ t('nav.classes') }}</h1>
      <StatePanel
        v-if="resource.loading.value"
        heading-tag="h2"
        tone="loading"
        spacious
        :title="t('adminClasses.page.loading')"
        :message="t('common.loadingMessage')"
      />
      <ClassLoadError
        v-else
        :title="
          deletedTitle ? t('adminClasses.list.deleted', { title: deletedTitle }) : t('adminClasses.page.loadErrorTitle')
        "
        :message="deletedTitle ? t('common.openPageError') : resource.error.value"
        :reason="resource.errorReason.value"
        :back-to="{ name: 'admin-classes' }"
        :back-label="t('adminClasses.page.goToClasses')"
        :on-retry="deletedTitle ? undefined : resource.reload"
      />
    </template>

    <AppOverlay
      :open="dialog === 'publish'"
      :title="t('adminClasses.publish.title', { title: pendingTitle })"
      :busy="saving"
      test-id="publish-class-dialog"
      @close="dialog = null"
    >
      <ul class="row-list authoring-checklist">
        <li v-for="item in publishChecklist" :key="item.label">
          <span class="authoring-tile" :class="{ 'is-filled': item.ready }" aria-hidden="true">
            <IconGlyph :name="item.ready ? 'check' : 'info'" :size="16" />
          </span>
          <strong class="row-list-title">{{ item.label }}</strong>
        </li>
      </ul>
      <p v-if="detailsDirty" class="overlay-message">{{ t('adminClasses.details.saveFirst') }}</p>
      <p class="overlay-message">{{ t('adminClasses.publish.message') }}</p>
      <p v-if="dialogError" class="field-error" role="alert">{{ dialogError }}</p>
      <template #footer>
        <button type="button" class="btn btn-secondary" :disabled="saving" data-autofocus @click="dialog = null">
          {{ t('common.cancel') }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="saving"
          :aria-busy="saving"
          data-testid="publish-class-confirm"
          @click="changeStatus('publish')"
        >
          {{ t('adminClasses.page.publish') }}
        </button>
      </template>
    </AppOverlay>

    <ConfirmDialog
      :open="dialog === 'archive'"
      :title="t('adminClasses.archive.title', { title: pendingTitle })"
      :message="archiveMessage"
      :confirm-label="t('adminClasses.archive.confirm')"
      :cancel-label="t('adminClasses.keepClass')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="changeStatus('archive')"
    />
    <ConfirmDialog
      :open="dialog === 'delete'"
      :title="t('adminClasses.remove.title', { title: page?.title ?? '' })"
      :message="deleteMessage"
      :confirm-label="t('adminClasses.page.delete')"
      :cancel-label="t('adminClasses.keepClass')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="remove"
    />
    <ConfirmDialog v-bind="leaveDialog" :message="t('adminClasses.details.leaveMessage')" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'

import { adminClassesApi } from '@/api/adminClasses'
import AdminClassUnits from '@/components/admin/AdminClassUnits.vue'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import { useClassForm } from '@/components/admin/useClassForm'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import ClassDetailsFields from '@/components/classes/admin/ClassDetailsFields.vue'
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
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRecordById, useRequestFailure } from '@/composables/useResource'
import { useRecordGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { adminClassesMessages } from '@/plugins/adminClassesMessages'
import type { AdminClassPage, AdminUnit, ClassDetailsForm } from '@/types/adminClasses'
import { apiErrorStatus, resolveApiError } from '@/utils/apiError'
import { classDetailsForm, classDetailsPayload } from '@/utils/classes'
import { classThemeLabel } from '@/utils/classThemes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatNumber } from '@/utils/format'
import { parseRecordId } from '@/utils/recordId'
import { versionedSave } from '@/utils/versionedSave'
import '@/styles/class-authoring.css'

const { t } = useLocalMessages({ adminClasses: adminClassesMessages })
const route = useRoute()
const router = useRouter()
const { toast, showToast, hideToast } = useToast()
const noticeId = useId()

/** Class actions and unit edits both replace the same class snapshot. */
const classSaving = ref(false)
const unitsPanel = ref<InstanceType<typeof AdminClassUnits> | null>(null)
const unitsSaving = computed(() => unitsPanel.value?.busy ?? false)
const saving = computed(() => classSaving.value || unitsSaving.value)
const deletedTitle = ref<string | null>(null)
const detailsConflict = ref(false)
const { failure: actionFailure, error: actionError } = useRequestFailure(describeFailure)
function describeFailure(reason: unknown, fallback?: string): string {
  return detailsConflict.value && apiErrorStatus(reason) === 409
    ? t('adminClasses.details.conflict')
    : resolveApiError(reason, fallback)
}
const { failure: dialogFailure, error: dialogError } = useRequestFailure(describeFailure)
const dialog = ref<'publish' | 'archive' | 'delete' | null>(null)

const classId = computed(() => parseRecordId(route.params.classId))
const tab = computed(() => (route.params.tab === 'details' ? 'details' : 'lessons'))

const resource = useRecordById(classId, adminClassesApi.classPage)
const page = resource.data
const {
  form,
  payload: detailsPayload,
  reset: resetForm,
  titleError,
  validateTitle,
  themes,
  topicsError,
  reloadTopics,
  learnUnits,
  load: loadFormOptions,
} = useClassForm(() => t('adminClasses.form.titleMissing'))
const themeOptions = computed(() => {
  const current = page.value?.category
  if (!current || themes.value.some((topic) => topic.id === current.id)) return themes.value
  return [current, ...themes.value]
})

let detailsBase: AdminClassPage | undefined
/** Details saved from here, on a class that is otherwise as this page shows it: nothing unseen is published with them. */
const detailsSave = versionedSave<AdminClassPage, string>(
  () => adminClassesApi.classPage(classId.value!),
  (stored, sent) =>
    detailsSnapshotOf(stored) === sent &&
    stored.status === page.value?.status &&
    JSON.stringify(stored.units) === JSON.stringify(page.value.units),
)
const guardClass = useRecordGuard(classId, () => {
  detailsBase = undefined
  detailsSave.reset()
  deletedTitle.value = null
  detailsConflict.value = false
  classSaving.value = false
  dialog.value = null
  actionFailure.value = null
  hideToast()
})
watch(
  tab,
  (current) => {
    if (current === 'details') loadFormOptions()
  },
  { immediate: true },
)
watch(dialog, () => {
  dialogFailure.value = null
})

/** An archived class is read-only: Restore it first. */
const editable = computed(() => page.value !== null && page.value.status !== 'ARCHIVED')

/**
 * "Study or exchange · 5 lessons · 12 learners joined"; a class without lessons yet shows its theme alone, and a draft not
 * given a theme yet says so. Nobody can join a draft.
 */
const meta = computed(() => {
  const current = page.value
  if (!current) return ''
  const theme = current.category
    ? classThemeLabel(current.category.name)
    : current.status === 'DRAFT'
      ? t('adminClasses.page.noTheme')
      : null
  return [
    theme,
    current.lessonCount ? t('common.lessonCount', current.lessonCount) : null,
    current.status !== 'DRAFT'
      ? t('adminClasses.page.learnersJoined', { count: formatNumber(current.learnersJoined) }, current.learnersJoined)
      : null,
  ]
    .filter(Boolean)
    .join(' · ')
})

const tabs = computed<RouteTab[]>(() => [
  {
    label: t('adminClasses.page.tabLessons'),
    to: { name: 'admin-class', params: { classId: classId.value } },
    icon: 'checklist',
  },
  {
    label: t('adminClasses.page.tabDetails'),
    to: { name: 'admin-class', params: { classId: classId.value, tab: 'details' } },
    icon: 'file',
  },
])

// Details

const formId = useId()
const detailsFields = ref<InstanceType<typeof ClassDetailsFields> | null>(null)
const saveDetailsButton = ref<HTMLButtonElement | null>(null)
const reviewSavedButton = ref<HTMLButtonElement | null>(null)
const archiveClassButton = ref<HTMLButtonElement | null>(null)
const publishClassButton = ref<HTMLButtonElement | null>(null)
const deleteClassButton = ref<HTMLButtonElement | null>(null)
const restoreClassButton = ref<HTMLButtonElement | null>(null)
function fillDetails(current: AdminClassPage): void {
  detailsSave.reset()
  detailsBase = current
  detailsConflict.value = false
  resetForm(current)
}

function detailsSnapshotOf(current: AdminClassPage): string {
  return JSON.stringify(classDetailsPayload(classDetailsForm(current)))
}

/** Details typed but not saved, compared as the server stores them: trimmed, an empty description is none. */
const detailsSnapshot = computed(() => JSON.stringify(detailsPayload.value))
const savedDetailsSnapshot = computed(() => (page.value ? detailsSnapshotOf(page.value) : null))
const detailsDirty = computed(
  () => page.value !== null && (detailsSave.unconfirmed.value || detailsSnapshot.value !== savedDetailsSnapshot.value),
)
const pendingTitle = computed(() => detailsPayload.value.title || page.value?.title || '')
const archiveMessage = computed(() => {
  const message = t('adminClasses.archive.message')
  return detailsDirty.value
    ? t('adminClasses.details.saveFirstThen', { saveFirst: t('adminClasses.details.saveFirst'), message })
    : message
})

function replaceFromDetailsSave(saved: AdminClassPage, syncForm: boolean): void {
  detailsBase = saved
  resource.replace(saved)
  if (syncForm) fillDetails(saved)
}

/**
 * A class opened fills the form. Same-class refreshes (adding/renaming a unit, reload, restore) sync the form whenever
 * it had no local edits relative to the previous snapshot, while keeping genuine unsaved edits intact.
 */
watch(page, (current, previous) => {
  if (!current || current === detailsBase) return
  // A late readback after an unconfirmed edit can change what the open dialog would act on.
  if (dialog.value && previous?.id === current.id && previous.updatedAt !== current.updatedAt) requireClassReview()
  if (
    previous?.id !== current.id ||
    (!detailsSave.unconfirmed.value && detailsSnapshot.value === detailsSnapshotOf(previous))
  ) {
    fillDetails(current)
  }
})

/** A details conflict has its own review. */
function overtakenElsewhere(reason: unknown): boolean {
  const status = apiErrorStatus(reason)
  return status === 404 || (status === 409 && !detailsConflict.value)
}

/** The class a write answered with, on the page; the details typed but not saved stay in the form. */
function showPage(next: AdminClassPage): void {
  if (next.id !== classId.value) return
  resource.replace(next)
}

/** Units and lessons changed from the list below: what an earlier refusal said is settled. */
function showUnits(next: AdminClassPage): void {
  actionFailure.value = null
  showPage(next)
}

function requireClassReview(): void {
  dialog.value = null
  actionFailure.value = { reason: null, fallback: () => t('adminClasses.page.classChanged') }
}

/**
 * Reads the class again after a refusal. True when it was changed elsewhere, and the page shows and says that; a 409 on
 * an unchanged class has a specific reason, which stays where it is. A class deleted elsewhere leaves nothing to act on:
 * the page says so, unless it still holds typed details that the admin may want to copy.
 */
async function showLatest(): Promise<boolean> {
  const id = classId.value
  if (id === null) return false
  const isCurrent = guardClass()
  let latest: AdminClassPage
  try {
    latest = await adminClassesApi.classPage(id)
  } catch (reason) {
    if (!isCurrent() || apiErrorStatus(reason) !== 404 || detailsDirty.value) return false
    dialog.value = null
    await resource.clearAndReload()
    return true
  }
  if (!isCurrent() || latest.updatedAt === page.value?.updatedAt) return false
  showPage(latest)
  requireClassReview()
  return true
}

async function openCreatedLesson(lessonId: number): Promise<void> {
  const ownerClassId = classId.value
  if (ownerClassId === null) return
  const isCurrent = guardClass()
  actionFailure.value = null
  try {
    const failure = await router.push({
      name: 'admin-lesson',
      params: { classId: ownerClassId, lessonId },
      query: { created: '1' },
    })
    if (!failure) return
  } catch (reason) {
    if (isCurrent()) actionFailure.value = { reason }
  }
  // Unsaved class details can keep the admin here after the lesson has already been created.
  if (isCurrent()) await resource.reload()
}

function isCurrentClass(target: RouteLocationNormalized): boolean {
  return (
    target.name === 'admin-class' && classId.value !== null && parseRecordId(target.params.classId) === classId.value
  )
}

// Keep the panel mounted for its receipt or error, including when using browser history.
const removeTabGuard = router.beforeEach(
  (to) => !unitsSaving.value || !isCurrentClass(to) || to.params.tab !== 'details',
)
onBeforeUnmount(removeTabGuard)
const { leaveDialog, leaveTo, trackSave } = useEditorLeaveGuard(isCurrentClass, detailsDirty)

/**
 * Runs one write transaction of the open class; only the class still open may apply UI effects. A write from a dialog
 * shows its error in the dialog; any other one under the header.
 */
async function run(
  errorKey: string,
  action: (opened: AdminClassPage, isCurrent: () => boolean) => Promise<void>,
): Promise<boolean> {
  const opened = page.value
  if (saving.value || !opened || opened.id !== classId.value) return false
  const isCurrent = guardClass()
  const fromDialog = dialog.value !== null
  classSaving.value = true
  actionFailure.value = null
  dialogFailure.value = null
  try {
    await action(opened, isCurrent)
    return isCurrent()
  } catch (reason) {
    if (!isCurrent()) return false
    if (overtakenElsewhere(reason) && (await showLatest())) return false
    if (!isCurrent()) return false
    const failure = fromDialog && dialog.value !== null ? dialogFailure : actionFailure
    failure.value = { reason, fallback: () => t(errorKey) }
    return false
  } finally {
    if (isCurrent()) classSaving.value = false
  }
}

/** Keep the revision the form was filled from even when a separate unit or lesson refreshes the page. */
async function writeDetails(id: number, isCurrent: () => boolean, expectedUpdatedAt?: string): Promise<void> {
  const submitted = detailsSnapshot.value
  const payload = detailsPayload.value
  try {
    const saved = await detailsSave.send(submitted, (own) =>
      adminClassesApi.saveDetails(
        id,
        payload,
        (own ?? detailsBase)?.detailsRevision ?? '',
        expectedUpdatedAt && (own?.updatedAt ?? expectedUpdatedAt),
      ),
    )
    if (isCurrent()) replaceFromDetailsSave(saved, detailsSnapshot.value === submitted)
  } catch (reason) {
    if (isCurrent() && apiErrorStatus(reason) === 409) {
      detailsConflict.value = true
      dialog.value = null
    }
    throw reason
  }
}

async function reviewSavedDetails(): Promise<void> {
  const canRestoreFocus = guardClass()
  await run('adminClasses.details.error', async ({ id }, isCurrent) => {
    const latest = await adminClassesApi.classPage(id)
    if (!isCurrent()) return
    const before = classDetailsForm(detailsBase)
    const draft = form.value
    const saved = classDetailsForm(latest)
    replaceFromDetailsSave(latest, true)
    // Preserve edits to fields untouched by the other editor. Show their saved value where edits overlap.
    const merged = <K extends keyof ClassDetailsForm>(key: K) => (saved[key] === before[key] ? draft[key] : saved[key])
    form.value = {
      title: merged('title'),
      description: merged('description'),
      categoryId: merged('categoryId'),
      bestAfterUnit: merged('bestAfterUnit'),
    }
  })
  void restoreFocusIfDropped(() => [reviewSavedButton.value, () => detailsFields.value?.focusTitle()], canRestoreFocus)
}

/** Saved at once, also on a published class: learners see the new details right away. */
async function saveDetails(): Promise<void> {
  if (!editable.value || saving.value || detailsConflict.value || !detailsDirty.value) return
  if (!validateTitle()) {
    detailsFields.value?.focusTitle()
    return
  }
  const canRestoreFocus = guardClass()
  const submittedSnapshot = detailsSnapshot.value
  const save = run('adminClasses.details.error', async ({ id }, isCurrent) => {
    await writeDetails(id, isCurrent)
    if (isCurrent()) showToast(t('adminClasses.details.saved'))
  })
  await trackSave(save, () => detailsSnapshot.value === submittedSnapshot)
  void restoreFocusIfDropped(() => [saveDetailsButton.value, () => detailsFields.value?.focusTitle()], canRestoreFocus)
}

// Publish, archive, restore, delete

/** What the publish dialog confirms (the format of a lesson's publish checklist). */
const publishChecklist = computed(() => {
  const units = page.value?.units ?? []
  const lessons = units.flatMap((unit) => unit.lessons)
  const published = lessons.filter((lesson) => lesson.status === 'PUBLISHED').length
  const drafts = lessons.filter((lesson) => lesson.status === 'DRAFT').length
  return [
    { label: t('adminClasses.publish.units', units.length), ready: true },
    { label: t('adminClasses.publish.lessons', published), ready: true },
    ...(drafts ? [{ label: t('adminClasses.publish.draftLessons', drafts), ready: false }] : []),
  ]
})

async function saveDirtyDetails(id: number, isCurrent: () => boolean): Promise<boolean> {
  if (!detailsDirty.value) return true
  if (detailsConflict.value) {
    dialog.value = null
    return false
  }
  if (!validateTitle()) {
    dialogFailure.value = { reason: null, fallback: () => t('adminClasses.form.titleMissing') }
    return false
  }
  try {
    await writeDetails(id, isCurrent, page.value?.updatedAt)
    if (!isCurrent()) return false
    if (detailsDirty.value) dialogFailure.value = { reason: null, fallback: () => t('adminClasses.details.saveFirst') }
    return !detailsDirty.value
  } catch (reason) {
    if (isCurrent()) dialogFailure.value = { reason, fallback: () => t('adminClasses.details.error') }
    return false
  }
}

async function changeStatus(action: 'publish' | 'archive'): Promise<void> {
  const publishing = action === 'publish'
  await run(publishing ? 'adminClasses.publish.error' : 'adminClasses.archive.error', async ({ id }, isCurrent) => {
    if (!(await saveDirtyDetails(id, isCurrent)) || !isCurrent()) return
    if (!page.value || dialog.value !== action) return
    const updated = await adminClassesApi[action](id, page.value.updatedAt)
    if (!isCurrent()) return
    resource.replace(updated)
    dialog.value = null
    showToast(publishing ? t('adminClasses.publish.done', { title: updated.title }) : t('adminClasses.archive.done'))
  })
}

/**
 * Restoring is undone by archiving again, so it runs at once. The class comes back published; one archived
 * as a draft before classes were authored here comes back a draft, and the toast says which.
 */
async function restore(): Promise<void> {
  const hadFocus = document.activeElement === restoreClassButton.value
  const canRestoreFocus = guardClass()
  await run('adminClasses.page.restoreError', async ({ id, updatedAt }, isCurrent) => {
    const restored = await adminClassesApi.restore(id, updatedAt)
    if (!isCurrent()) return
    resource.replace(restored)
    const asDraft = restored.status === 'DRAFT'
    showToast(t(asDraft ? 'adminClasses.page.restoredDraft' : 'adminClasses.page.restored', { title: restored.title }))
  })
  if (hadFocus) {
    void restoreFocusIfDropped(
      () => [archiveClassButton.value, publishClassButton.value, deleteClassButton.value, restoreClassButton.value],
      canRestoreFocus,
    )
  }
}

function removedContentMessage(units: AdminUnit[]): string {
  if (!units.length) return t('adminClasses.remove.message')
  const unitsText = t('adminClasses.remove.units', units.length)
  const lessons = units.flatMap((unit) => unit.lessons)
  if (!lessons.length) return t('adminClasses.remove.messageUnits', { units: unitsText })
  const allDrafts = lessons.every((lesson) => lesson.status === 'DRAFT')
  return t('adminClasses.remove.messageUnitsLessons', {
    units: unitsText,
    lessons: t(allDrafts ? 'adminClasses.remove.draftLessons' : 'common.lessonCount', lessons.length),
  })
}

const deleteMessage = computed(() => removedContentMessage(page.value?.units ?? []))

async function remove(): Promise<void> {
  await run('adminClasses.remove.error', async ({ id, title, updatedAt }, isCurrent) => {
    await adminClassesApi.remove(id, updatedAt)
    if (!isCurrent()) return
    const failed = await leaveTo({ name: 'admin-classes', query: { deleted: title } }).catch(() => true)
    if (failed && isCurrent()) {
      // The deletion succeeded. Only navigation to the list can be retried.
      dialog.value = null
      deletedTitle.value = title
      resource.replace(null)
    }
  })
}
</script>
