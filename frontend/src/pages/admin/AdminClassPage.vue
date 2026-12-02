<template>
  <div class="page-stack workspace-page studio-course">
    <AppToast :message="toast" />

    <template v-if="page">
      <PageHeaderBlock
        class="course-studio-heading"
        :style="classCoverStyle(page.title)"
        :title="page.title"
        :description="meta"
      >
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
          <button type="button" class="btn btn-secondary btn-sm" :disabled="saving" @click="reviewSavedDetails">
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
        <IconGlyph name="archive" :size="18" /><span>{{ t('adminClasses.page.archivedNotice') }}</span>
      </p>

      <RouteTabs :tabs="tabs" :label="t('adminClasses.page.tabsLabel')" />

      <AdminClassUnits
        v-if="tab === 'lessons'"
        :key="page.id"
        :class-id="page.id"
        :units="page.units"
        :editable="editable"
        @updated="showPage"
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
        :message="t('nav.classes')"
      />
      <ClassLoadError
        v-else
        :title="t('adminClasses.page.loadErrorTitle')"
        :message="resource.error.value"
        :back-to="{ name: 'admin-classes' }"
        :back-label="t('adminClasses.page.goToClasses')"
        @retry="resource.reload"
      />
    </template>

    <AppOverlay
      theme="study"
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
          @click="publish"
        >
          {{ t('adminClasses.page.publish') }}
        </button>
      </template>
    </AppOverlay>

    <ConfirmDialog
      theme="study"
      :open="dialog === 'archive'"
      :title="t('adminClasses.archive.title', { title: pendingTitle })"
      :message="archiveMessage"
      :confirm-label="t('adminClasses.archive.confirm')"
      :cancel-label="t('adminClasses.keepClass')"
      tone="danger"
      :busy="saving"
      :error="dialogError"
      @cancel="dialog = null"
      @confirm="archive"
    />
    <ConfirmDialog
      theme="study"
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
    <ConfirmDialog
      theme="study"
      :open="leaveTarget !== null"
      :title="t('adminClasses.details.leaveTitle')"
      :message="t('adminClasses.details.leaveMessage')"
      :confirm-label="t('adminClasses.details.leaveConfirm')"
      :cancel-label="t('adminClasses.details.leaveKeep')"
      @cancel="leaveTarget = null"
      @confirm="leaveWithoutSaving"
    />
  </div>
</template>

<script setup lang="ts">
import { classCoverStyle } from '@/utils/classCover'
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { adminClassesApi } from '@/api/adminClasses'
import AdminClassUnits from '@/components/admin/AdminClassUnits.vue'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import { useClassFormOptions } from '@/components/admin/useClassFormOptions'
import ClassLoadError from '@/components/classes/ClassLoadError.vue'
import ClassDetailsFields from '@/components/classes/ClassDetailsFields.vue'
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
import { useToast } from '@/composables/useToast'
import { adminClassesMessages } from '@/plugins/adminClassesMessages'
import type { AdminClassPage, AdminUnit, ClassDetailsPayload } from '@/types/adminClasses'
import { apiErrorStatus, resolveApiError } from '@/utils/apiError'
import { classDetailsForm, classDetailsPayload } from '@/utils/classes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { parseRecordId } from '@/utils/recordId'
import '@/styles/class-authoring.css'

const { t } = useLocalMessages({ adminClasses: adminClassesMessages })
const route = useRoute()
const router = useRouter()
const { toast, showToast, hideToast } = useToast()
const noticeId = useId()

/** One write at a time (see `run`); its error shows under the header, or in the dialog that started it. */
const saving = ref(false)
const detailsConflict = ref(false)
const { failure: actionFailure, error: actionError } = useRequestFailure(describeFailure)
function describeFailure(reason: unknown, fallback?: string): string {
  return detailsConflict.value && apiErrorStatus(reason) === 409
    ? t('adminClasses.details.conflict')
    : resolveApiError(reason, fallback)
}
const dialogError = ref<string | null>(null)
const dialog = ref<'publish' | 'archive' | 'delete' | null>(null)

const classId = computed(() => parseRecordId(route.params.classId))
const tab = computed(() => (route.params.tab === 'details' ? 'details' : 'lessons'))

const resource = useRecordById(classId, adminClassesApi.classPage)
const page = resource.data
const { themes, topicsError, reloadTopics, learnUnits, load: loadFormOptions } = useClassFormOptions()
const themeOptions = computed(() => {
  const current = page.value?.category
  if (!current || themes.value.some((topic) => topic.id === current.id)) return themes.value
  return [current, ...themes.value]
})

let pageVersion = 0
onBeforeUnmount(() => pageVersion++)
watch(
  classId,
  () => {
    pageVersion++
    detailsConflict.value = false
    saving.value = false
    dialog.value = null
    actionFailure.value = null
    hideToast()
  },
  { flush: 'sync' },
)
watch(
  tab,
  (current) => {
    if (current === 'details') loadFormOptions()
  },
  { immediate: true },
)
watch(dialog, () => {
  dialogError.value = null
})

/** An archived class is read-only: Restore it first. */
const editable = computed(() => page.value !== null && page.value.status !== 'ARCHIVED')

/**
 * "Study or exchange · 5 lessons"; a class without lessons yet shows its theme alone, and a draft not given a theme yet
 * says so (A3.47).
 */
const meta = computed(() => {
  const current = page.value
  if (!current) return ''
  const theme = current.category?.name ?? (current.status === 'DRAFT' ? t('adminClasses.page.noTheme') : null)
  return [theme, current.lessonCount ? t('adminClasses.page.lessons', current.lessonCount) : null]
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
const archiveClassButton = ref<HTMLButtonElement | null>(null)
const publishClassButton = ref<HTMLButtonElement | null>(null)
const deleteClassButton = ref<HTMLButtonElement | null>(null)
const restoreClassButton = ref<HTMLButtonElement | null>(null)
const form = ref(classDetailsForm())
let detailsBase: AdminClassPage | undefined
const formTitle = computed(() => form.value.title)
const {
  error: titleError,
  validate: validateTitle,
  reset: resetTitleError,
} = useFieldCheck(formTitle, (value) => (value.trim() ? null : t('adminClasses.form.titleMissing')))

function fillDetails(current: AdminClassPage): void {
  detailsBase = current
  detailsConflict.value = false
  form.value = classDetailsForm(current)
  resetTitleError()
}

function detailsSnapshotOf(current: AdminClassPage): string {
  return JSON.stringify(classDetailsPayload(classDetailsForm(current)))
}

/** Details typed but not saved, compared as the server stores them: trimmed, an empty description is none. */
const detailsPayload = computed(() => classDetailsPayload(form.value))
const detailsSnapshot = computed(() => JSON.stringify(detailsPayload.value))
const savedDetailsSnapshot = computed(() => (page.value ? detailsSnapshotOf(page.value) : null))
const detailsDirty = computed(() => editable.value && detailsSnapshot.value !== savedDetailsSnapshot.value)
const pendingTitle = computed(() => detailsPayload.value.title || page.value?.title || '')
const archiveMessage = computed(() => {
  const message = t('adminClasses.archive.message')
  return detailsDirty.value
    ? t('adminClasses.details.saveFirstThen', { saveFirst: t('adminClasses.details.saveFirst'), message })
    : message
})

let selfSyncedPage: AdminClassPage | null = null

function replaceFromDetailsSave(saved: AdminClassPage, syncForm: boolean): void {
  selfSyncedPage = saved
  detailsBase = saved
  resource.replace(saved)
  if (syncForm) fillDetails(saved)
}

/**
 * A class opened fills the form. Same-class refreshes (adding/renaming a unit, reload, restore) sync the form whenever
 * it had no local edits relative to the previous snapshot, while keeping genuine unsaved edits intact.
 */
watch(page, (current, previous) => {
  const skipped = current === selfSyncedPage
  selfSyncedPage = null
  if (!current || skipped) return
  if (previous?.id !== current.id || (previous != null && detailsSnapshot.value === detailsSnapshotOf(previous))) {
    fillDetails(current)
  }
})

/** The class a write answered with, on the page; the details typed but not saved stay in the form. */
function showPage(next: AdminClassPage): void {
  if (next.id !== classId.value) return
  resource.replace(next)
}

async function openCreatedLesson(lessonId: number): Promise<void> {
  const ownerClassId = classId.value
  if (ownerClassId === null) return
  const version = pageVersion
  actionFailure.value = null
  try {
    const failure = await router.push({
      name: 'admin-lesson',
      params: { classId: ownerClassId, lessonId },
      query: { created: '1' },
    })
    if (!failure) return
  } catch (reason) {
    if (version === pageVersion) actionFailure.value = { reason }
  }
  // Unsaved class details can keep the admin here after the lesson has already been created.
  if (version === pageVersion) await resource.reload()
}

const { leaveTarget, leaveTo, leaveWithoutSaving, trackSave } = useEditorLeaveGuard(
  (target) =>
    target.name === 'admin-class' && classId.value !== null && parseRecordId(target.params.classId) === classId.value,
  detailsDirty,
)

/**
 * Runs one write transaction of the open class; only the class still open may apply UI effects. A write from a dialog
 * shows its error in the dialog; any other one under the header.
 */
async function run(
  errorKey: string,
  action: (id: number, isCurrent: () => boolean) => Promise<void>,
): Promise<boolean> {
  if (saving.value || !page.value || classId.value === null || page.value.id !== classId.value) return false
  const id = classId.value
  const version = pageVersion
  const fromDialog = dialog.value !== null
  saving.value = true
  actionFailure.value = null
  dialogError.value = null
  try {
    await action(id, () => version === pageVersion)
    return version === pageVersion
  } catch (reason) {
    if (version !== pageVersion) return false
    if (fromDialog && dialog.value !== null) dialogError.value = describeFailure(reason, t(errorKey))
    else actionFailure.value = { reason, fallback: () => t(errorKey) }
    return false
  } finally {
    if (version === pageVersion) saving.value = false
  }
}

/** Keep the revision the form was filled from even when a separate unit or lesson refreshes the page. */
async function writeDetails(
  id: number,
  payload: ClassDetailsPayload,
  isCurrent: () => boolean,
): Promise<AdminClassPage> {
  try {
    return await adminClassesApi.saveDetails(id, payload, detailsBase?.detailsRevision ?? '')
  } catch (reason) {
    if (isCurrent() && apiErrorStatus(reason) === 409) {
      detailsConflict.value = true
      dialog.value = null
    }
    throw reason
  }
}

async function reviewSavedDetails(): Promise<void> {
  await run('adminClasses.details.error', async (id, isCurrent) => {
    const latest = await adminClassesApi.classPage(id)
    if (!isCurrent()) return
    const before = classDetailsForm(detailsBase)
    const draft = form.value
    replaceFromDetailsSave(latest, true)
    // Preserve edits to fields untouched by the other editor. Show their saved value where edits overlap.
    for (const key of ['title', 'description'] as const) {
      if (form.value[key] === before[key]) form.value[key] = draft[key]
    }
    for (const key of ['categoryId', 'bestAfterUnit'] as const) {
      if (form.value[key] === before[key]) form.value[key] = draft[key]
    }
  })
}

/** Saved at once, also on a published class: learners see the new details right away (X1.01). */
async function saveDetails(): Promise<void> {
  if (saving.value || detailsConflict.value || !detailsDirty.value) return
  if (!validateTitle()) {
    detailsFields.value?.focusTitle()
    return
  }
  const hadFocus = document.activeElement === saveDetailsButton.value
  const version = pageVersion
  const submittedSnapshot = detailsSnapshot.value
  const payload = detailsPayload.value
  const save = run('adminClasses.details.error', async (id, isCurrent) => {
    const saved = await writeDetails(id, payload, isCurrent)
    if (!isCurrent()) return
    // Preserve newer edits while applying the server's saved details.
    replaceFromDetailsSave(saved, detailsSnapshot.value === submittedSnapshot)
    showToast(t('adminClasses.details.saved'))
  })
  await trackSave(save, () => detailsSnapshot.value === submittedSnapshot)
  if (hadFocus && version === pageVersion) {
    void restoreFocusIfDropped(
      () =>
        saveDetailsButton.value && !saveDetailsButton.value.disabled
          ? saveDetailsButton.value
          : () => detailsFields.value?.focusTitle(),
      () => version === pageVersion,
    )
  }
}

// Publish, archive, restore, delete

/** What the publish dialog confirms (the format of a lesson's publish checklist, A3.33). */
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
    dialogError.value = titleError.value
    return false
  }
  try {
    const saved = await writeDetails(id, detailsPayload.value, isCurrent)
    if (!isCurrent()) return false
    replaceFromDetailsSave(saved, true)
    return true
  } catch (reason) {
    if (isCurrent()) dialogError.value = resolveApiError(reason, t('adminClasses.details.error'))
    return false
  }
}

async function publish(): Promise<void> {
  await run('adminClasses.publish.error', async (id, isCurrent) => {
    if (!(await saveDirtyDetails(id, isCurrent))) return
    const published = await adminClassesApi.publish(id)
    if (!isCurrent()) return
    resource.replace(published)
    dialog.value = null
    showToast(t('adminClasses.publish.done', { title: published.title }))
  })
}

async function archive(): Promise<void> {
  await run('adminClasses.archive.error', async (id, isCurrent) => {
    if (!(await saveDirtyDetails(id, isCurrent))) return
    const archived = await adminClassesApi.archive(id)
    if (!isCurrent()) return
    resource.replace(archived)
    dialog.value = null
    showToast(t('adminClasses.archive.done'))
  })
}

/**
 * Restoring is undone by archiving again, so it runs at once (X1.14). The class comes back published; one archived
 * as a draft before classes were authored here comes back a draft, and the toast says which.
 */
async function restore(): Promise<void> {
  const hadFocus = document.activeElement === restoreClassButton.value
  const version = pageVersion
  await run('adminClasses.page.restoreError', async (id, isCurrent) => {
    const restored = await adminClassesApi.restore(id)
    if (!isCurrent()) return
    resource.replace(restored)
    const asDraft = restored.status === 'DRAFT'
    showToast(t(asDraft ? 'adminClasses.page.restoredDraft' : 'adminClasses.page.restored', { title: restored.title }))
  })
  if (hadFocus && version === pageVersion) {
    void restoreFocusIfDropped(
      () =>
        archiveClassButton.value ??
        (publishClassButton.value && !publishClassButton.value.disabled ? publishClassButton.value : null) ??
        deleteClassButton.value ??
        restoreClassButton.value,
      () => version === pageVersion,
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
    lessons: t(allDrafts ? 'adminClasses.remove.draftLessons' : 'adminClasses.page.lessons', lessons.length),
  })
}

const deleteMessage = computed(() => {
  const units = page.value?.units ?? []
  const exclusive = units.filter((unit) => !unit.shared)
  const removed = removedContentMessage(exclusive)
  return exclusive.length === units.length ? removed : [removed, t('adminClasses.remove.sharedPreserved')].join(' ')
})

async function remove(): Promise<void> {
  await run('adminClasses.remove.error', async (id, isCurrent) => {
    const title = page.value?.title ?? ''
    const revision = page.value?.deletionRevision
    if (!revision) return
    try {
      await adminClassesApi.remove(id, revision)
    } catch (reason) {
      if (apiErrorStatus(reason) === 409 && isCurrent()) {
        const latest = await adminClassesApi.classPage(id).catch(() => null)
        if (latest && isCurrent()) {
          showPage(latest)
          dialog.value = null
        }
      }
      throw reason
    }
    if (!isCurrent()) return
    try {
      await leaveTo({ name: 'admin-classes', query: { deleted: title } })
    } catch (reason) {
      if (isCurrent()) {
        dialog.value = null
        actionFailure.value = { reason }
      }
    }
  })
}
</script>
