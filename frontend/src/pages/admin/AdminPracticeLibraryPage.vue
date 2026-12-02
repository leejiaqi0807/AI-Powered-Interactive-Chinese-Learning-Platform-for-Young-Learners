<template>
  <div class="page-stack workspace-page studio-practice">
    <WorkspaceHeading :title="t('nav.practiceLibrary')" icon="practice" />
    <AdminContentTabs :skip="hasFilters ? undefined : 'practice'">
      <button class="btn btn-primary" type="button" data-testid="new-activity" @click="openEditor(null)">
        <IconGlyph name="plus" :size="16" />
        <span>{{ t('adminLearning.newActivity') }}</span>
      </button>
    </AdminContentTabs>
    <DataNotice :error="actionError" />

    <section class="panel admin-table-card">
      <h2 id="library-title" class="sr-only">{{ t('nav.practiceLibrary') }}</h2>
      <form class="admin-filters" role="search" @submit.prevent>
        <div class="field is-search">
          <label class="field-label" for="library-search">{{ t('common.search') }}</label>
          <div class="input-with-icon">
            <IconGlyph class="input-icon" name="search" :size="16" />
            <input
              id="library-search"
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

      <StatePanel
        v-if="library.loading.value"
        tone="loading"
        :title="t('adminLearning.libraryLoading')"
        :message="t('adminLearning.libraryLoadingHint')"
      />
      <StatePanel
        v-else-if="library.error.value"
        tone="error"
        :title="t('adminLearning.libraryError')"
        :message="library.error.value"
        @retry="library.reload"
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
                :key="`${row.type}-${row.id}`"
                :class="{ 'is-selected': inDrawer(row) }"
                :data-set-key="setKeyString(row)"
                data-testid="library-row"
                @click="onRowClick(row)"
              >
                <td class="admin-cell-strong">
                  <span
                    v-if="row.status === 'ARCHIVED'"
                    role="button"
                    tabindex="0"
                    :aria-label="t('adminLearning.openActivity', { title: row.title })"
                    @keydown.enter.prevent="openDetails(row)"
                    @keydown.space.prevent="openDetails(row)"
                  >
                    <CjkText :text="row.title" />
                  </span>
                  <button
                    v-else
                    class="library-title-link"
                    type="button"
                    :aria-label="t('adminLearning.openActivity', { title: row.title })"
                    @click.stop="openDetails(row)"
                  >
                    <CjkText :text="row.title" />
                  </button>
                </td>
                <td>
                  <span class="tag studio-type-tag" :data-type="row.type"
                    ><IconGlyph :name="PRACTICE_ACTIVITIES[row.type].icon" :size="14" />{{
                      t(`practiceType.${row.type}`)
                    }}</span
                  >
                </td>
                <td class="admin-cell-muted">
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
                    :aria-label="t('common.edit') + ' · ' + row.title"
                    @click.stop="editFromList(row)"
                  >
                    <IconGlyph name="edit" :size="14" />{{ t('common.edit') }}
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
      @close="closeDetails()"
      @retry="details.reload"
      @edit="openEditor(details.data.value)"
      @action="onDetailsAction"
    />
    <PracticeSetEditor
      v-if="editing !== undefined"
      :existing="editing"
      :save-set="saveSet"
      @close="closeEditor"
      @inspect="inspectSavedVersion"
      @saved="onSaved"
    />
    <AppToast :message="toast" :action="toastAction" />
  </div>
</template>

<script setup lang="ts">
import WorkspaceHeading from '@/components/layout/WorkspaceHeading.vue'
import { reactive, ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { adminLearningApi } from '@/api/learn'
import AdminContentTabs from '@/components/admin/AdminContentTabs.vue'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import { reloadContentCounts } from '@/components/admin/adminContentCounts'
import { useAdminContentList } from '@/components/admin/useAdminContentList'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import PracticeSetDetails from '@/components/learn/admin/PracticeSetDetails.vue'
import PracticeSetEditor from '@/components/learn/admin/PracticeSetEditor.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { PRACTICE_ACTIVITIES, PRACTICE_TYPES } from '@/config/practiceActivities'
import { adminLearningSharedMessages } from '@/plugins/adminLearningSharedMessages'
import { adminPracticeLibraryMessages } from '@/plugins/adminPracticeLibraryMessages'
import { CONTENT_STATUSES } from '@/types/api'
import type { AdminPracticeSetDetail, AdminPracticeSetRow, PracticeSetAction, PracticeType } from '@/types/learn'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatShortDate } from '@/utils/format'
import { setStatusKey } from '@/utils/learnLabels'
import '@/styles/admin-shared.css'
import '@/styles/learn-admin.css'

/** A set by its type and id: each type keeps its sets in a table of its own, so an id alone is not unique. */
type SetKey = Pick<AdminPracticeSetRow, 'type' | 'id'>

const PAGE_SIZE = 10
/**
 * The change an Undo in the toast runs to take one back. Archive has its own inverse on the server.
 */
const UNDO_ACTIONS: Readonly<Partial<Record<PracticeSetAction, PracticeSetAction>>> = {
  publish: 'unpublish',
  unpublish: 'publish',
  archive: 'unarchive',
  restore: 'archive',
}

const { t } = useLocalMessages({ adminLearning: [adminLearningSharedMessages, adminPracticeLibraryMessages] })
const { failure: actionFailure, error: actionError } = useRequestFailure()
const tableWrapRef = ref<HTMLElement | null>(null)
const { toast, toastAction, showToast, hideToast } = useToast()

// The list, kept in the address (q, type, status and page).
const {
  resource: library,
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
  routeName: 'admin-practice-library',
  types: PRACTICE_TYPES,
  tabKey: 'practice',
  load: (query) =>
    adminLearningApi.practiceSets({
      q: query.keyword,
      type: query.type || null,
      status: query.status || null,
      page: query.page,
      size: PAGE_SIZE,
    }),
})

function onRowClick(row: AdminPracticeSetRow): void {
  if (window.getSelection()?.toString()) return
  openDetails(row)
}

// The details drawer

const openRow = ref<SetKey | null>(null)
const details = useResource(() => adminLearningApi.practiceSet(openRow.value!.type, openRow.value!.id), false)
/** A failed action on the set in the open drawer, shown there: the drawer's scrim covers the page notice. */
const { failure: detailsActionFailure, error: detailsActionError } = useRequestFailure()
/** Counts the drawer's openings: a change that ends after the drawer was opened again leaves that drawer open. */
let detailsVersion = 0

/** The drawer is open on this set. */
function inDrawer(set: SetKey): boolean {
  return openRow.value?.type === set.type && openRow.value.id === set.id
}

function showActionFailure(set: SetKey | null, reason: unknown): void {
  const target = set && inDrawer(set) ? detailsActionFailure : actionFailure
  target.value = { reason, fallback: () => t('adminLearning.saveFailed') }
}

/** Closes the details drawer and invalidates any in-flight detail fetch. */
function closeDetails(): void {
  openRow.value = null
  details.replace(null)
  detailsActionFailure.value = null
}

/** Opens the drawer on a set; details already at hand (a save's answer, with its History) are not loaded again. */
function openDetails(set: SetKey, loaded: AdminPracticeSetDetail | null = null) {
  if (!loaded && toastAction.value) hideToast()
  detailsVersion += 1
  openRow.value = { type: set.type, id: set.id }
  details.replace(loaded)
  detailsActionFailure.value = null
  if (!loaded) return details.reload()
}

async function editFromList(row: AdminPracticeSetRow): Promise<void> {
  const pending = openDetails(row)
  const version = detailsVersion
  await pending
  const set = details.data.value
  if (version === detailsVersion && inDrawer(row) && set && set.status !== 'ARCHIVED') openEditor(set)
}

// The editor

const isUnmounted = useIsUnmounted()
const creation = retryableSubmission()
const editing = ref<AdminPracticeSetDetail | null>()
/** Counts editor sessions so a background save from a closed editor reports its outcome on the page. */
let editorSession = 0

function openEditor(set: AdminPracticeSetDetail | null): void {
  creation.reset()
  if (toastAction.value) hideToast()
  editorSession += 1
  editing.value = set
  closeDetails()
}

function inspectSavedVersion(): void {
  const set = editing.value
  if (!set) return
  closeEditor()
  openDetails(set)
}

function closeEditor(): void {
  editorSession += 1
  editing.value = undefined
}

/** A committed save refreshes the library even if its editor was closed while the request was pending. */
const saveSet: typeof adminLearningApi.savePracticeSet = async (type, id, payload) => {
  const session = editorSession
  const authSession = getAuthSessionVersion()
  const key = id === null ? null : setKeyString({ type, id })
  if (key !== null) busyKeys.add(key)
  try {
    const set =
      id === null
        ? await creation.send([type, payload], (operationId) =>
            adminLearningApi.savePracticeSet(type, null, payload, { operationId }),
          )
        : await adminLearningApi.savePracticeSet(type, id, payload, { expectedRevision: editing.value?.revision })
    if (id === null && authSession === getAuthSessionVersion() && (isUnmounted() || hasFilters.value)) {
      void reloadContentCounts({ only: 'practice' })
    }
    if (isUnmounted()) return set
    void library.reload()
    if (inDrawer(set)) details.replace(set)
    if (session !== editorSession && editing.value === undefined) {
      actionFailure.value = null
      showToast(t('adminLearning.activitySaved'))
    }
    return set
  } catch (reason) {
    if (!isUnmounted() && session !== editorSession) {
      showActionFailure(id === null ? null : { type, id }, reason)
    }
    throw reason
  } finally {
    if (key !== null) busyKeys.delete(key)
  }
}

/** "Activity saved.", for a new set or an edit (draft or published); an edited set's details open again. */
function onSaved(set: AdminPracticeSetDetail): void {
  const wasEditing = Boolean(editing.value)
  closeEditor()
  actionFailure.value = null
  showToast(t('adminLearning.activitySaved'))
  if (wasEditing) openDetails(set, set)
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

/**
 * Runs a status change of a set from its drawer or its row. Run from the drawer, the drawer then closes on the list,
 * which shows the new status; a drawer opened on the set meanwhile shows it instead. The toast's Undo runs the reverse
 * change, whose own toast offers none. A failure is said in the drawer while it shows the set, otherwise on the page.
 */
async function runAction(
  action: PracticeSetAction,
  target: SetKey,
  { undoable = true, fromDrawer = false }: { undoable?: boolean; fromDrawer?: boolean } = {},
): Promise<void> {
  const key = setKeyString(target)
  if (busyKeys.has(key)) return
  const active = document.activeElement
  const hadRowFocus = !fromDrawer && Boolean(active && tableWrapRef.value?.contains(active))
  hideToast()
  const version = detailsVersion
  const undo = undoable ? UNDO_ACTIONS[action] : undefined
  busyKeys.add(key)
  actionFailure.value = null
  if (fromDrawer) detailsActionFailure.value = null
  let completed: AdminPracticeSetDetail | null = null
  try {
    const updated = await adminLearningApi.changePracticeSet(target.type, target.id, action)
    if (isUnmounted()) return
    if (inDrawer(target)) {
      if (fromDrawer && version === detailsVersion) closeDetails()
      else {
        details.replace(updated)
        detailsActionFailure.value = null
      }
    }
    await library.reload()
    if (isUnmounted()) return
    completed = updated
  } catch (reason) {
    if (!isUnmounted()) {
      showActionFailure(target, reason)
    }
  } finally {
    busyKeys.delete(key)
  }
  if (isUnmounted()) return
  if (completed) {
    const done = completed
    showToast(
      outcome(action, done),
      undo
        ? { label: t('common.undo'), run: () => void runAction(undo, done, { undoable: false, fromDrawer: false }) }
        : undefined,
    )
  }
  if (hadRowFocus) {
    await restoreFocusIfDropped(
      () =>
        tableWrapRef.value?.querySelector<HTMLButtonElement>(
          `tr[data-set-key="${key}"] .col-actions button:not(:disabled)`,
        ) ?? tableWrapRef.value,
      () => !isUnmounted(),
    )
  }
}
</script>
