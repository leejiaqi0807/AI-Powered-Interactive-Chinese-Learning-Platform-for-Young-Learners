<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.practiceLibrary') }}</h1>
    <AdminContentTabs :skip="hasFilters ? undefined : 'practice'">
      <button class="btn btn-primary" type="button" data-testid="new-activity" @click="openEditor(null)">
        <IconGlyph name="plus" :size="16" />
        <span>{{ t('adminLearning.newActivity') }}</span>
      </button>
    </AdminContentTabs>
    <DataNotice :error="actionError" />

    <section v-hold-height="library.loading.value" class="panel admin-table-card">
      <h2 id="library-title" class="sr-only">{{ t('nav.practiceLibrary') }}</h2>
      <form class="admin-filters" role="search" @submit.prevent>
        <div class="field is-search">
          <label class="field-label" for="library-search">{{ t('common.search') }}</label>
          <div class="input-with-icon">
            <IconGlyph class="input-icon" name="search" :size="16" />
            <input
              id="library-search"
              ref="searchField"
              v-model="searchTerm"
              class="input"
              type="search"
              maxlength="200"
              autocomplete="off"
              :placeholder="t('adminLearning.searchPlaceholder')"
              data-testid="library-search"
            />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="library-type">{{ t('adminLearning.type') }}</label>
          <select id="library-type" v-model="typeFilter" class="select">
            <option value="">{{ t('adminLearning.allTypes') }}</option>
            <option v-for="option in PRACTICE_TYPES" :key="option" :value="option">
              {{ t(`practiceType.${option}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="library-status">{{ t('adminLearning.status') }}</label>
          <select id="library-status" v-model="statusFilter" class="select">
            <option value="">{{ t('adminLearning.statusAll') }}</option>
            <option v-for="status in CONTENT_STATUSES" :key="status" :value="status">
              {{ t(setStatusKey(status)) }}
            </option>
          </select>
        </div>
      </form>

      <ResourcePanel
        v-if="library.loading.value || library.error.value"
        :resource="library"
        :loading-title="t('adminLearning.libraryLoading')"
        :loading-message="t('adminLearning.libraryLoadingHint')"
        :error-title="t('adminLearning.libraryError')"
      />
      <template v-else-if="rows.length">
        <div
          ref="tableWrapRef"
          class="data-table-wrap admin-table-wrap"
          role="region"
          aria-labelledby="library-title"
          tabindex="0"
        >
          <table class="data-table admin-table admin-table-fixed admin-library-table">
            <thead>
              <tr>
                <th scope="col">{{ t('adminLearning.title') }}</th>
                <th scope="col" class="admin-library-col-type">{{ t('adminLearning.type') }}</th>
                <th scope="col" class="admin-library-col-level">{{ t('adminLearning.level') }}</th>
                <th scope="col" class="admin-library-col-status">{{ t('adminLearning.status') }}</th>
                <th scope="col" class="admin-library-col-updated">{{ t('adminLearning.updated') }}</th>
                <th scope="col" class="col-actions admin-library-col-open">
                  <span class="sr-only">{{ t('adminLearning.actions') }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows"
                :key="setKeyString(row)"
                :class="{ 'is-selected': inDrawer(row) }"
                :data-set-key="setKeyString(row)"
                data-testid="library-row"
                @click="onRowClick(row)"
              >
                <td class="admin-cell-strong">
                  <!-- Like a button, it reacts to the space bar when that is let go, and once to an Enter key held down. -->
                  <span
                    v-if="row.status === 'ARCHIVED'"
                    role="button"
                    tabindex="0"
                    :aria-label="t('adminLearning.openActivity', { title: row.title })"
                    @keydown.enter.prevent="$event.repeat || openDetails(row)"
                    @keydown.space.prevent
                    @keyup.space="openDetails(row)"
                  >
                    <CjkText :text="row.title" />
                  </span>
                  <CjkText v-else :text="row.title" />
                </td>
                <td>
                  <span class="tag is-outline">{{ t(`practiceType.${row.type}`) }}</span>
                </td>
                <td class="admin-cell-muted admin-cell-level">
                  {{ row.hskLevel ? t('hsk.number', { level: row.hskLevel }) : '—' }}
                </td>
                <td><StatusPill :label="t(setStatusKey(row.status))" :tone="contentStatusTone(row.status)" /></td>
                <td class="admin-cell-date">{{ formatShortDate(row.updatedAt) }}</td>
                <td class="col-actions">
                  <!-- An archived set is brought back from its row (A4.14, A4.19); every other row opens. -->
                  <button
                    v-if="row.status === 'ARCHIVED'"
                    class="btn btn-secondary btn-sm"
                    type="button"
                    :disabled="busyKeys.has(setKeyString(row))"
                    :aria-busy="busyKeys.has(setKeyString(row)) || undefined"
                    :aria-label="t('adminLearning.restoreActivity', { title: row.title })"
                    data-testid="library-restore"
                    @click.stop="runAction('restore', row)"
                  >
                    {{ t('adminLearning.restore') }}
                  </button>
                  <button
                    v-else
                    class="btn btn-secondary btn-sm"
                    type="button"
                    :aria-label="t('adminLearning.openActivity', { title: row.title })"
                    @click.stop="openDetails(row)"
                  >
                    {{ t('common.open') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <PaginationBar
          :page="displayedPage"
          :total-pages="totalPages"
          :label="t('adminLearning.libraryPages')"
          icon-only
          @update:page="goToPage"
        />
      </template>
      <StatePanel
        v-else-if="hasFilters"
        tone="empty"
        icon="search"
        spacious
        :title="keyword ? t('adminLearning.noActivitiesSearch', { term: keyword }) : t('adminLearning.noActivities')"
        :message="searchOnly ? t('adminLearning.noActivitiesSearchHint') : t('adminLearning.noActivitiesHint')"
      >
        <template #actions>
          <button class="btn btn-secondary" type="button" data-testid="library-clear" @click="clearFilters">
            {{ searchOnly ? t('common.clearSearch') : t('common.clearFilters') }}
          </button>
        </template>
      </StatePanel>
      <StatePanel
        v-else
        tone="empty"
        icon="layers"
        spacious
        :title="t('adminLearning.libraryEmpty')"
        :message="t('adminLearning.libraryEmptyHint')"
      >
        <template #actions>
          <button class="btn btn-primary" type="button" @click="openEditor(null)">
            <IconGlyph name="plus" :size="16" />
            <span>{{ t('adminLearning.newActivity') }}</span>
          </button>
        </template>
      </StatePanel>
    </section>

    <PracticeSetDetails
      v-if="openRow !== null"
      :set="details.data.value"
      :loading="details.loading.value"
      :error="details.error.value"
      :busy="busyKeys.has(setKeyString(openRow))"
      :action-error="detailsActionError"
      :saved="savedInDrawer"
      @close="closeDetails()"
      @retry="details.reload"
      @edit="openEditor(details.data.value)"
      @action="onDetailsAction"
    />
    <PracticeSetEditor
      v-if="editor"
      :existing="editor.existing"
      :save-set="saveSet"
      @close="closeEditor"
      @inspect="inspectSavedVersion"
      @saved="onSaved"
    />
    <AppToast :message="toast" :action="toastAction" />
  </div>
</template>

<script setup lang="ts">
import { nextTick, reactive, ref, shallowRef } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { adminLearningApi } from '@/api/learn'
import AdminContentTabs from '@/components/admin/AdminContentTabs.vue'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import { useAdminContentList } from '@/components/admin/useAdminContentList'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import PracticeSetDetails from '@/components/learn/admin/PracticeSetDetails.vue'
import PracticeSetEditor from '@/components/learn/admin/PracticeSetEditor.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { adminPracticeLibraryBundle } from '@/plugins/adminPracticeLibraryMessages'
import { CONTENT_STATUSES } from '@/types/api'
import {
  PRACTICE_TYPES,
  type AdminPracticeSetDetail,
  type AdminPracticeSetRow,
  type PracticeSetAction,
  type PracticeSetPayload,
  type PracticeType,
} from '@/types/learn'
import { practiceTiles, typingDistractors } from '@/utils/answerText'
import { apiErrorStatus, isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { tracingGlyphs } from '@/utils/tracing'
import { holdsFields, versionedSave } from '@/utils/versionedSave'
import { formatShortDate } from '@/utils/format'
import { vHoldHeight } from '@/utils/holdHeight'
import { setStatusKey } from '@/utils/learnLabels'
import '@/styles/admin-shared.css'
import '@/styles/learn-admin.css'

/** A set by its type and id: each type keeps its sets in a table of its own, so an id alone is not unique. */
type SetKey = Pick<AdminPracticeSetRow, 'type' | 'id'>

/**
 * The change an Undo in the toast runs to take one back. Archive has its own inverse on the server.
 */
const UNDO_ACTIONS: Readonly<Partial<Record<PracticeSetAction, PracticeSetAction>>> = {
  publish: 'unpublish',
  unpublish: 'publish',
  archive: 'unarchive',
  restore: 'archive',
}

const { t } = useLocalMessages({ adminLearning: adminPracticeLibraryBundle })
const { failure: actionFailure, error: actionError } = useRequestFailure()
const tableWrapRef = ref<HTMLElement | null>(null)
const { toast, toastAction, showToast, hideToast } = useToast()

// The list, kept in the address (q, type, status and page).
const {
  resource: library,
  reloadAfterCreation,
  items: rows,
  displayedPage,
  totalPages,
  goToPage,
  searchTerm,
  keyword,
  type: typeFilter,
  status: statusFilter,
  filtered: hasFilters,
  searchOnly,
  clearFilters,
} = useAdminContentList<PracticeType, AdminPracticeSetRow>({
  types: PRACTICE_TYPES,
  statuses: CONTENT_STATUSES,
  tabKey: 'practice',
  load: ({ keyword, ...filters }) => adminLearningApi.practiceSets({ q: keyword, ...filters }),
})

function onRowClick(row: AdminPracticeSetRow): void {
  if (window.getSelection()?.toString()) return
  openDetails(row)
}

// The details drawer

const openRow = ref<SetKey | null>(null)
const details = useResource(async () => {
  const row = openRow.value
  return row ? adminLearningApi.practiceSet(row.type, row.id) : null
}, false)
/** A failed action on the set in the open drawer, shown there: the drawer's scrim covers the page notice. */
const { failure: detailsActionFailure, error: detailsActionError } = useRequestFailure()
/** The drawer opened on a set that was just saved, and says so: its scrim covers the toast too. */
const savedInDrawer = ref(false)
/** The drawer is open on this set. */
function inDrawer(set: SetKey): boolean {
  return openRow.value?.type === set.type && openRow.value.id === set.id
}

function showActionFailure(set: SetKey, reason: unknown): void {
  const target = inDrawer(set) ? detailsActionFailure : actionFailure
  target.value = { reason, fallback: () => t('adminLearning.saveFailed') }
}

/** Closes the details drawer and invalidates any in-flight detail fetch. */
function closeDetails(): void {
  openRow.value = null
  details.replace(null)
  detailsActionFailure.value = null
  savedInDrawer.value = false
}

/** Opens the drawer on a set; details already at hand (a save's answer, with its History) are not loaded again. */
function openDetails(set: SetKey, loaded: AdminPracticeSetDetail | null = null): void {
  if (!loaded && toastAction.value) hideToast()
  openRow.value = { type: set.type, id: set.id }
  details.replace(loaded)
  detailsActionFailure.value = null
  savedInDrawer.value = false
  if (!loaded) void details.reload()
}

// The editor

const { isUnmounted, guardRequest } = useStaleGuard()
type EditorSession = {
  /** A save with a missing receipt requires refreshing the library when the editor closes. */
  unconfirmed: boolean
} & (
  | { existing: null; creation: ReturnType<typeof retryableSubmission> }
  | {
      existing: AdminPracticeSetDetail
      update: ReturnType<typeof versionedSave<AdminPracticeSetDetail, PracticeSetPayload>>
    }
)
const editor = shallowRef<EditorSession | null>(null)

/** Only the fields that PracticeCatalog.editableFields normalizes need special handling on readback. */
function storedPayload(type: PracticeType, sent: PracticeSetPayload): PracticeSetPayload {
  if (type === 'TRACING' && sent.strokeCount !== null && tracingGlyphs(sent.items[0]?.hanzi ?? '').length === 1) {
    return { ...sent, characterStrokes: [sent.strokeCount] }
  }
  if (type !== 'DRAG_DROP' && type !== 'TYPING') return sent
  const items = sent.items.map((item) => {
    if (type === 'TYPING') return { ...item, distractors: [...typingDistractors(item.distractors).values()].join(' ') }
    return {
      ...item,
      hanzi: practiceTiles(item.hanzi).join(' '),
      distractors: practiceTiles(item.distractors).join(' '),
    }
  })
  return { ...sent, items }
}

function openEditor(existing: AdminPracticeSetDetail | null): void {
  if (toastAction.value) hideToast()
  if (existing) {
    const { type, id, status } = existing
    const update = versionedSave(
      () => adminLearningApi.practiceSet(type, id),
      (stored, sent: PracticeSetPayload) => holdsFields(stored, { type, id, status, ...storedPayload(type, sent) }),
    )
    editor.value = { existing, update, unconfirmed: false }
  } else {
    editor.value = { existing, creation: retryableSubmission(), unconfirmed: false }
  }
  closeDetails()
}

function closeEditor(): void {
  if (editor.value?.unconfirmed) {
    if (editor.value.existing) void library.reload()
    else void reloadAfterCreation()
  }
  editor.value = null
}

function inspectSavedVersion(set: AdminPracticeSetDetail): void {
  closeEditor()
  openDetails(set, set)
}

/** A committed save refreshes the library even if its answer comes after the page was left. The editor shows a refusal. */
const saveSet: typeof adminLearningApi.savePracticeSet = async (type, id, payload) => {
  const session = editor.value
  if (!session || (session.existing?.id ?? null) !== id || (session.existing && session.existing.type !== type)) {
    throw new Error('The practice editor has changed.')
  }
  const authSession = getAuthSessionVersion()
  const key = id === null ? null : setKeyString({ type, id })
  if (key !== null) busyKeys.add(key)
  try {
    const set =
      session.existing === null
        ? await session.creation.send([type, payload], (operationId) =>
            adminLearningApi.savePracticeSet(type, null, payload, { operationId }),
          )
        : await session.update.send(payload, (own) =>
            adminLearningApi.savePracticeSet(type, id, payload, {
              expectedRevision: (own ?? session.existing).revision,
            }),
          )
    if (authSession !== getAuthSessionVersion()) return set
    if (id === null) void reloadAfterCreation()
    else void library.reload()
    if (!isUnmounted() && inDrawer(set)) details.replace(set)
    return set
  } catch (reason) {
    if (authSession === getAuthSessionVersion() && isWriteOutcomeUnknown(reason)) {
      session.unconfirmed = true
      if (id === null && isUnmounted()) void reloadAfterCreation()
    }
    throw reason
  } finally {
    if (key !== null) busyKeys.delete(key)
  }
}

/** Keep the current list position. A new draft can be outside the current filters or page. */
async function onSaved(set: AdminPracticeSetDetail): Promise<void> {
  const wasEditing = editor.value?.existing
  editor.value = null
  actionFailure.value = null
  if (!wasEditing && !hasFilters.value && displayedPage.value === 0) {
    showToast(t('adminLearning.activitySaved'))
    return
  }
  openDetails(set, set)
  // Its live region has to be on the page first, or the sentence is not announced.
  await nextTick()
  savedInDrawer.value = inDrawer(set)
}

// Status changes run at once per set, without a question: each is easy to take back with the Undo in its toast.

const busyKeys = reactive(new Set<string>())
function setKeyString(set: SetKey): string {
  return `${set.type}:${set.id}`
}

/** What became of the set, as its toast says it (A4.13, A4.14, A4.18, A4.19). */
function outcome(action: PracticeSetAction, set: AdminPracticeSetDetail): string {
  const title = set.title
  switch (action) {
    case 'publish':
      return t('adminLearning.publishedNotice', { title })
    case 'unpublish':
      return t('adminLearning.unpublishedNotice', { title })
    case 'archive':
      return t('adminLearning.archivedNotice', { title })
    case 'restore':
    case 'unarchive':
      // The server decides where the set goes back to: the drafts, or published again.
      return t(set.status === 'DRAFT' ? 'adminLearning.restoredDraftNotice' : 'adminLearning.restoredNotice', { title })
  }
}

function onDetailsAction(action: PracticeSetAction): void {
  if (details.data.value) void runAction(action, details.data.value, { fromDrawer: true })
}

/** A concurrent edit can reach the list or a newly opened drawer before the status receipt. */
function hasAnotherRevision(before: AdminPracticeSetRow, after: AdminPracticeSetRow): boolean {
  const listed = rows.value.find((row) => row.id === after.id && row.type === after.type)
  const displayed = inDrawer(after) ? details.data.value : null
  return [listed, displayed].some(
    (set) => set && set.updatedAt !== before.updatedAt && set.updatedAt !== after.updatedAt,
  )
}

/**
 * Runs a status change of a set from its drawer or its row. Run from the drawer, the drawer then closes on the list,
 * which shows the new status; a drawer opened on the set meanwhile shows it instead. The toast's Undo runs the reverse
 * change, whose own toast offers none. A failure is said in the drawer while it shows the set, otherwise on the page.
 */
async function runAction(
  action: PracticeSetAction,
  target: AdminPracticeSetRow,
  { undoable = true, fromDrawer = false }: { undoable?: boolean; fromDrawer?: boolean } = {},
): Promise<void> {
  const key = setKeyString(target)
  if (busyKeys.has(key)) return
  const isStale = guardRequest()
  const active = document.activeElement
  const hadRowFocus = !fromDrawer && Boolean(active && tableWrapRef.value?.contains(active))
  hideToast()
  const drawer = fromDrawer ? openRow.value : null
  busyKeys.add(key)
  actionFailure.value = null
  if (fromDrawer) {
    detailsActionFailure.value = null
    savedInDrawer.value = false
  }
  try {
    const updated = await adminLearningApi.changePracticeSet(target.type, target.id, action, target.updatedAt)
    if (isStale()) return
    if (drawer && drawer === openRow.value) closeDetails()
    await library.reload()
    if (isStale()) return
    const changedAgain = hasAnotherRevision(target, updated)
    if (inDrawer(target)) {
      detailsActionFailure.value = null
      if (changedAgain) void details.clearAndReload()
      else details.replace(updated)
    }
    const undo = undoable && !updated.fromReadback && !changedAgain ? UNDO_ACTIONS[action] : undefined
    showToast(
      outcome(action, updated),
      undo ? { label: t('common.undo'), run: () => void runAction(undo, updated, { undoable: false }) } : undefined,
    )
  } catch (reason) {
    if (isStale()) return
    showActionFailure(target, reason)
    if (apiErrorStatus(reason) === 409) {
      if (inDrawer(target)) void details.clearAndReload()
      await library.reload()
    }
  } finally {
    busyKeys.delete(key)
  }
  if (isStale()) return
  if (hadRowFocus) {
    await restoreFocusIfDropped(
      () =>
        tableWrapRef.value?.querySelector<HTMLButtonElement>(
          `tr[data-set-key="${key}"] .col-actions button:not(:disabled)`,
        ) ?? tableWrapRef.value,
      () => !isStale(),
    )
  }
}
</script>
