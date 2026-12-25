<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.classes') }}</h1>
    <!-- New class sits at the right end of the tab row, like New activity and Invite admin (A3.01). -->
    <AdminContentTabs :skip="filtered ? undefined : 'classes'">
      <button class="btn btn-primary" type="button" data-testid="admin-classes-new" @click="openNewClass">
        <IconGlyph name="plus" :size="16" />{{ t('adminClasses.newClass.title') }}
      </button>
    </AdminContentTabs>
    <DataNotice
      v-if="unopenedClass"
      :error-title="t('adminClasses.newClass.created', { title: unopenedClass.title })"
      :error="t('common.openPageError')"
      @retry="openPage(classRoute(unopenedClass.id))"
    />

    <section v-hold-height="resource.loading.value" class="panel admin-table-card">
      <h2 id="admin-classes-list-title" class="sr-only">{{ t('adminClasses.list.tableLabel') }}</h2>
      <form class="admin-filters" role="search" @submit.prevent>
        <div class="field is-search">
          <label class="field-label" for="admin-classes-search">{{ t('common.search') }}</label>
          <span class="input-with-icon">
            <IconGlyph class="input-icon" name="search" :size="16" />
            <input
              id="admin-classes-search"
              ref="searchField"
              v-model="searchTerm"
              class="input"
              type="search"
              maxlength="200"
              autocomplete="off"
              :placeholder="t('adminClasses.list.searchPlaceholder')"
            />
          </span>
        </div>
        <div class="field">
          <label class="field-label" for="admin-classes-type">{{ t('adminClasses.list.type') }}</label>
          <select id="admin-classes-type" v-model="type" class="select" data-testid="admin-classes-type">
            <option value="">{{ t('adminClasses.list.allTypes') }}</option>
            <option v-for="value in TYPES" :key="value" :value="value">{{ t(`adminClasses.types.${value}`) }}</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="admin-classes-status">{{ t('adminClasses.list.status') }}</label>
          <select id="admin-classes-status" v-model="status" class="select" data-testid="admin-classes-status">
            <option value="">{{ t('adminClasses.list.allStatuses') }}</option>
            <option v-for="value in CONTENT_STATUSES" :key="value" :value="value">
              {{ t(`adminClasses.statuses.${value}`) }}
            </option>
          </select>
        </div>
      </form>

      <ResourcePanel
        v-if="resource.loading.value || resource.error.value"
        :resource="resource"
        :loading-title="t('adminClasses.list.loadingTitle')"
        :loading-message="t('adminClasses.list.loadingHint')"
        :error-title="t('adminClasses.list.loadErrorTitle')"
      />
      <template v-else-if="items.length">
        <div
          class="data-table-wrap admin-table-wrap"
          role="region"
          aria-labelledby="admin-classes-list-title"
          tabindex="0"
        >
          <table class="data-table admin-table admin-table-fixed admin-classes-table">
            <thead>
              <tr>
                <th scope="col">{{ t('adminClasses.list.colTitle') }}</th>
                <th scope="col" class="admin-classes-col-type">{{ t('adminClasses.list.type') }}</th>
                <th scope="col" class="admin-classes-col-class">{{ t('adminClasses.list.colClass') }}</th>
                <th scope="col" class="admin-classes-col-status">{{ t('adminClasses.list.status') }}</th>
                <th scope="col" class="admin-classes-col-updated">{{ t('adminClasses.list.colUpdated') }}</th>
                <th scope="col" class="col-actions admin-classes-col-open">
                  <span class="sr-only">{{ t('adminClasses.list.colActions') }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in items"
                :key="`${row.classId}-${row.type}-${row.id}`"
                data-testid="admin-classes-row"
                @click="openRow(row)"
              >
                <td class="admin-cell-strong admin-cell-line" :title="row.title">{{ row.title }}</td>
                <td>
                  <span class="tag is-outline">{{ t(`adminClasses.types.${row.type}`) }}</span>
                </td>
                <td class="admin-cell-muted admin-cell-line" :title="row.classTitle ?? undefined">
                  <template v-if="row.classTitle">{{ row.classTitle }}</template>
                  <span v-else aria-hidden="true">—</span>
                </td>
                <td>
                  <StatusPill :label="t(`adminClasses.statuses.${row.status}`)" :tone="contentStatusTone(row.status)" />
                  <p v-if="row.hasUnpublishedChanges" class="admin-meta">
                    {{ t('adminClasses.units.unpublishedChanges') }}
                  </p>
                </td>
                <td class="admin-cell-date">{{ formatShortDate(row.updatedAt) }}</td>
                <td class="col-actions">
                  <RouterLink
                    class="btn btn-secondary btn-sm"
                    :to="rowRoute(row)"
                    :aria-label="t('adminClasses.list.openLabel', { title: row.title })"
                    @click.stop
                  >
                    {{ t('common.open') }}<IconGlyph name="chevronRight" :size="16" />
                  </RouterLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <PaginationBar
          :page="displayedPage"
          :total-pages="totalPages"
          :label="t('adminClasses.list.pagination')"
          icon-only
          @update:page="goToPage"
        />
      </template>
      <StatePanel
        v-else-if="filtered"
        tone="empty"
        icon="search"
        spacious
        :title="
          keyword
            ? t('adminClasses.list.emptyTitleSearch', { term: keyword })
            : t('adminClasses.list.emptyTitleFiltered')
        "
        :message="searchOnly ? t('adminClasses.list.emptyMessageSearch') : t('adminClasses.list.emptyMessageFiltered')"
      >
        <template #actions>
          <button class="btn btn-secondary" type="button" data-testid="admin-classes-clear" @click="clearFilters">
            {{ searchOnly ? t('common.clearSearch') : t('common.clearFilters') }}
          </button>
        </template>
      </StatePanel>
      <StatePanel
        v-else
        tone="empty"
        icon="classes"
        spacious
        :title="t('adminClasses.list.emptyTitle')"
        :message="t('adminClasses.list.emptyMessage')"
      >
        <template #actions>
          <button class="btn btn-primary" type="button" @click="openNewClass">
            <IconGlyph name="plus" :size="16" />{{ t('adminClasses.newClass.title') }}
          </button>
        </template>
      </StatePanel>
    </section>

    <AppOverlay
      :open="newClassOpen"
      :title="t('adminClasses.newClass.title')"
      :subtitle="t('adminClasses.newClass.subtitle')"
      :busy="creating"
      test-id="new-class-dialog"
      @close="closeNewClass"
    >
      <form :id="newClassFormId" class="form-grid" novalidate @submit.prevent="createClass">
        <DataNotice :error="topicsError" @retry="reloadTopics" />
        <ClassDetailsFields
          ref="newClassFields"
          v-model="form"
          :themes="themes"
          :learn-units="learnUnits"
          :disabled="creating"
          :title-error="titleError"
          autofocus
          @title-blur="validateTitle"
        />
        <p v-if="createError" class="field-error" role="alert">{{ createError }}</p>
      </form>
      <template #footer>
        <!-- A press on a footer button keeps the focus in the title: its check on blur would move the footer mid-click. -->
        <button class="btn btn-secondary" type="button" :disabled="creating" @mousedown.prevent @click="closeNewClass">
          {{ t('common.cancel') }}
        </button>
        <button
          class="btn btn-primary"
          type="submit"
          :form="newClassFormId"
          :disabled="creating || Boolean(titleError)"
          :aria-busy="creating"
          data-testid="new-class-create"
          @mousedown.prevent
        >
          {{ t('adminClasses.newClass.create') }}
        </button>
      </template>
    </AppOverlay>
    <ConfirmDialog v-bind="leaveDialog" tone="danger" />

    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { adminClassesApi } from '@/api/adminClasses'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { getAuthSessionVersion } from '@/api/http'
import AdminContentTabs from '@/components/admin/AdminContentTabs.vue'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import { useAdminContentList } from '@/components/admin/useAdminContentList'
import { useClassForm } from '@/components/admin/useClassForm'
import ClassDetailsFields from '@/components/classes/ClassDetailsFields.vue'
import AppOverlay from '@/components/common/AppOverlay.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageNavigation, useQuerySync } from '@/composables/usePageNavigation'
import { useRequestFailure } from '@/composables/useResource'
import { adminClassesMessages } from '@/plugins/adminClassesMessages'
import type { AdminClassPage, AdminContentRow, AdminContentType } from '@/types/adminClasses'
import { CONTENT_STATUSES } from '@/types/api'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { formatShortDate } from '@/utils/format'
import { vHoldHeight } from '@/utils/holdHeight'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

const TYPES: readonly AdminContentType[] = ['CLASS', 'LESSON']

const { t } = useLocalMessages({ adminClasses: adminClassesMessages })
const route = useRoute()
const router = useRouter()
const syncQuery = useQuerySync()
const { toast, showToast, openPage } = usePageNavigation()
const isUnmounted = useIsUnmounted()

// The list, kept in the address (q, type, status and page) so that Back from a class or a reload keeps it.
const {
  resource,
  reloadAfterCreation,
  items,
  displayedPage,
  totalPages,
  goToPage,
  searchTerm,
  keyword,
  type,
  status,
  filtered,
  searchOnly,
  clearFilters,
} = useAdminContentList<AdminContentType, AdminContentRow>({
  types: TYPES,
  statuses: CONTENT_STATUSES,
  tabKey: 'classes',
  load: adminClassesApi.list,
})

function openRow(row: AdminContentRow): void {
  if (window.getSelection()?.toString()) return
  openPage(rowRoute(row))
}

function classRoute(classId: number): RouteLocationRaw {
  return { name: 'admin-class', params: { classId } }
}

/** A class row opens its class page; a lesson row opens the lesson in its editor. Drafts open the same pages. */
function rowRoute(row: AdminContentRow): RouteLocationRaw {
  return row.type === 'CLASS'
    ? classRoute(row.id)
    : { name: 'admin-lesson', params: { classId: row.classId, lessonId: row.id } }
}

// A class deleted on its page comes back here with `?deleted=<title>`: said once, then taken out of the address.
onMounted(() => {
  const deleted = route.query.deleted
  if (typeof deleted !== 'string' || !deleted) return
  showToast(t('adminClasses.list.deleted', { title: deleted }))
  syncQuery({ query: { ...route.query, deleted: undefined } })
})

// New class: a draft with its details, then its page.

const submission = retryableSubmission()
const newClassFormId = useId()
const newClassFields = ref<InstanceType<typeof ClassDetailsFields> | null>(null)
const newClassOpen = ref(false)
const creating = ref(false)
const { failure: createFailure, error: createError } = useRequestFailure()
const unopenedClass = ref<Pick<AdminClassPage, 'id' | 'title'> | null>(null)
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
watch(form, () => {
  createFailure.value = null
})

// Esc, a click beside the dialog or Back must not drop a long description without a question.
const newClassDirty = computed(
  () => newClassOpen.value && Object.values(form.value).some((value) => value !== null && value !== ''),
)
const { leaveDialog, askToLeave } = useEditorLeaveGuard((to) => to.name === 'admin-classes', newClassDirty, creating)

let unconfirmed = false
/** A class whose answer was lost may be stored all the same: the list behind the dialog then shows it. */
function closeNewClass(): void {
  const close = () => {
    newClassOpen.value = false
    if (unconfirmed) void reloadAfterCreation()
  }
  if (newClassDirty.value) askToLeave(close)
  else close()
}

function openNewClass(): void {
  submission.reset()
  unconfirmed = false
  resetForm()
  createFailure.value = null
  loadFormOptions()
  newClassOpen.value = true
}

async function createClass(): Promise<void> {
  if (creating.value) return
  if (!validateTitle()) {
    newClassFields.value?.focusTitle()
    return
  }
  const payload = detailsPayload.value
  const authSession = getAuthSessionVersion()
  const sameSession = () => authSession === getAuthSessionVersion()
  creating.value = true
  createFailure.value = null
  let created
  try {
    created = await submission.send(payload, (id) => adminClassesApi.create(payload, id))
  } catch (reason) {
    if (!sameSession()) return
    if (isWriteOutcomeUnknown(reason)) unconfirmed = true
    if (isUnmounted()) {
      if (unconfirmed) void reloadAfterCreation()
    } else {
      createFailure.value = { reason, fallback: () => t('adminClasses.newClass.error') }
    }
    return
  } finally {
    if (!isUnmounted()) creating.value = false
  }
  if (!sameSession()) return
  if (isUnmounted()) {
    void reloadAfterCreation()
    return
  }
  newClassOpen.value = false
  const failed = await router.push(classRoute(created.id)).catch(() => true)
  if (!failed || isUnmounted() || !sameSession()) return
  unopenedClass.value = { id: created.id, title: created.title }
  await reloadAfterCreation()
}
</script>
