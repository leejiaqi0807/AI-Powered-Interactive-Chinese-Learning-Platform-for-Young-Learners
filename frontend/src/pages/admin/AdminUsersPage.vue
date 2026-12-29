<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.users') }}</h1>

    <RouteTabs :tabs="tabs" :label="t('adminUsers.tabsLabel')">
      <button
        ref="inviteButton"
        class="btn btn-secondary"
        type="button"
        data-testid="admin-users-invite"
        :disabled="mailPaused"
        :aria-describedby="mailPaused ? 'invites-paused' : undefined"
        @click="openInvite"
      >
        <IconGlyph name="mail" :size="16" />
        <span>{{ t('adminUsers.inviteAdmin') }}</span>
      </button>
    </RouteTabs>

    <EmailPausedNotice
      v-if="mailPaused"
      id="invites-paused"
      :checking="checkingMail"
      :message="t('adminUsers.invitesPaused')"
      @check="checkInvites"
    />

    <div class="admin-users" :class="{ 'has-detail': showDetail }">
      <section v-hold-height="listLoading" class="panel admin-table-card">
        <h2 id="admin-users-list-title" class="sr-only">{{ t('nav.users') }}</h2>
        <form class="admin-filters" role="search" @submit.prevent>
          <AdminSearchField
            id="admin-users-search"
            ref="searchField"
            v-model="searchTerm"
            :placeholder="t('adminUsers.searchPlaceholder')"
            data-testid="admin-users-search"
          />
          <div class="field">
            <label class="field-label" for="admin-users-role">{{ t('adminUsers.roleLabel') }}</label>
            <select id="admin-users-role" v-model="role" class="select" data-testid="admin-users-role">
              <option value="">{{ t('adminUsers.roleAll') }}</option>
              <option v-for="option in USER_ROLES" :key="option" :value="option">{{ t(`roles.${option}`) }}</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="admin-users-account">{{ t('adminUsers.accountLabel') }}</label>
            <select id="admin-users-account" v-model="account" class="select" data-testid="admin-users-account">
              <option value="">{{ t('adminUsers.accountAll') }}</option>
              <option value="ACTIVE">{{ t('adminUsers.accountActive') }}</option>
              <option value="DEACTIVATED">{{ t('adminUsers.accountDeactivated') }}</option>
            </select>
          </div>
        </form>

        <AdminPendingInvitesStrip
          ref="invitesStripRef"
          :mail-paused="mailPaused"
          @toast="showToast"
          @hide-toast="hideToast"
          @accepted="onInviteAccepted"
        />

        <StatePanel
          v-if="listLoading"
          tone="loading"
          :title="t('adminUsers.loadingTitle')"
          :message="t('adminUsers.loadingHint')"
        />
        <StatePanel
          v-else-if="users.error.value"
          tone="error"
          :title="t('adminUsers.loadErrorTitle')"
          :message="users.error.value"
          @retry="retryUsers"
        />
        <template v-else-if="items.length">
          <div
            class="data-table-wrap admin-table-wrap"
            role="region"
            aria-labelledby="admin-users-list-title"
            tabindex="0"
          >
            <table class="data-table admin-table admin-users-table">
              <thead>
                <tr>
                  <th scope="col" class="admin-users-col-user">{{ t('adminUsers.colUser') }}</th>
                  <th scope="col">{{ t('adminUsers.roleLabel') }}</th>
                  <th scope="col">{{ t('adminUsers.accountLabel') }}</th>
                  <th scope="col" class="admin-users-col-joined">{{ t('adminUsers.joined') }}</th>
                  <th scope="col" class="col-actions admin-col-chevron">
                    <span class="sr-only">{{ t('adminUsers.colDetails') }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="user in items"
                  :key="user.id"
                  :class="{ 'is-selected': user.id === selectedId }"
                  data-testid="admin-users-row"
                  @click="onUserRowClick(user.id)"
                >
                  <td>
                    <span class="admin-cell-person">
                      <PortraitAvatar :size="36" :name="user.fullName" />
                      <span class="admin-cell-title">
                        <strong>{{ user.fullName }}</strong>
                        <span>{{ user.email }}</span>
                      </span>
                    </span>
                  </td>
                  <td>
                    <span class="tag is-outline">{{ t(`roles.${user.role}`) }}</span>
                  </td>
                  <td>
                    <StatusPill
                      :label="user.active ? t('adminUsers.accountActive') : t('adminUsers.accountDeactivated')"
                      :tone="accountTone(user.active)"
                    />
                  </td>
                  <td class="admin-cell-date admin-users-col-joined">{{ formatShortDate(user.joinedAt) }}</td>
                  <td class="col-actions">
                    <button
                      class="btn btn-ghost btn-icon btn-sm"
                      type="button"
                      :aria-label="t('adminUsers.openUser', { name: user.fullName })"
                      :title="t('adminUsers.openUser', { name: user.fullName })"
                      :aria-current="user.id === selectedId ? 'true' : undefined"
                      @click.stop="selectUser(user.id)"
                    >
                      <IconGlyph name="chevronRight" :size="16" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <PaginationBar
            :page="displayedPage"
            :total-pages="totalPages"
            :label="t('adminUsers.pagination')"
            icon-only
            @update:page="goToPage"
          />
        </template>
        <StatePanel
          v-else
          tone="empty"
          icon="search"
          spacious
          :title="keyword ? t('adminUsers.emptyTitleSearch', { term: keyword }) : t('adminUsers.emptyTitle')"
          :message="searchOnly ? t('adminUsers.emptyHintSearch') : t('adminUsers.emptyHint')"
        >
          <template v-if="hasFilters" #actions>
            <button class="btn btn-secondary" type="button" data-testid="admin-users-clear" @click="clearFilters">
              {{ searchOnly ? t('common.clearSearch') : t('common.clearFilters') }}
            </button>
          </template>
        </StatePanel>
      </section>

      <AdminUserDetailPanel
        v-if="showDetail"
        ref="detailPanelRef"
        :selected-id="selectedId"
        :user="selectedUser"
        :loading="searchPending || detail.loading.value"
        :error="detail.error.value"
        :saving="saving"
        :access-error="deactivateOpen ? null : accessError"
        @retry="detail.reload"
        @deactivate="openDeactivate"
        @reactivate="changeAccess()"
      />
    </div>

    <DeactivateUserDialog
      v-if="deactivateOpen && selectedUser"
      :user="selectedUser"
      :busy="saving"
      :error="accessError"
      @cancel="closeDeactivate"
      @clear-error="accessFailure = null"
      @confirm="changeAccess"
    />

    <AdminInviteDialog
      v-if="inviteOpen"
      :mail-paused="mailPaused"
      :checking-mail="checkingMail"
      @check-mail="checkMail"
      @close="inviteOpen = false"
      @sent="onInviteSent"
      @conflict="invitesStripRef?.reloadAfterInvite()"
    />

    <AppToast :message="toast" :action="toastAction" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, useTemplateRef, watch } from 'vue'
import { useRoute, type LocationQueryRaw } from 'vue-router'

import { adminUsersApi } from '@/api/ops'
import AdminInviteDialog from '@/components/admin/AdminInviteDialog.vue'
import AdminPendingInvitesStrip from '@/components/admin/AdminPendingInvitesStrip.vue'
import AdminSearchField from '@/components/admin/AdminSearchField.vue'
import AdminUserDetailPanel from '@/components/admin/AdminUserDetailPanel.vue'
import DeactivateUserDialog from '@/components/admin/DeactivateUserDialog.vue'
import { accountTone } from '@/components/admin/adminDisplay'
import { useSelectedRecord } from '@/components/admin/useSelectedRecord'
import AppToast from '@/components/common/AppToast.vue'
import EmailPausedNotice from '@/components/common/EmailPausedNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import PortraitAvatar from '@/components/common/PortraitAvatar.vue'
import RouteTabs, { type RouteTab } from '@/components/common/RouteTabs.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useQuerySync } from '@/composables/usePageNavigation'
import { useDebouncedSearch } from '@/composables/useDebouncedSearch'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { usePageFilters, useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { adminUsersMessages } from '@/plugins/adminUsersMessages'
import { USER_ROLES, type UserRole } from '@/types/api'
import { hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { formatShortDate } from '@/utils/format'
import { vHoldHeight } from '@/utils/holdHeight'
import { hasMarkedText } from '@/utils/plainClick'
import { firstQueryText, pageFromQuery, pageQuery, queryOption } from '@/utils/routeQuery'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

const PAGE_SIZE = 10
const ACCOUNT_OPTIONS = ['ACTIVE', 'DEACTIVATED'] as const
type AccountFilter = (typeof ACCOUNT_OPTIONS)[number]

const { t } = useLocalMessages({ adminUsers: adminUsersMessages })
const { mailPaused, pending: checkingMail, reload: checkMail } = usePublicPlatformSettings()
const route = useRoute()
const syncQuery = useQuerySync()
const { toast, toastAction, showToast, hideToast } = useToast()

const detailPanelRef = useTemplateRef<InstanceType<typeof AdminUserDetailPanel>>('detailPanelRef')
const invitesStripRef = useTemplateRef<InstanceType<typeof AdminPendingInvitesStrip>>('invitesStripRef')

// The list, kept in the address (q, role, account and page) so that a reload or a link back keeps it.

const { searchTerm, keyword, clear: clearSearch, restore: restoreSearch } = useDebouncedSearch('')
// A pending search replaces the selected account. Do not offer status changes on the previous selection.
const searchPending = computed(() => searchTerm.value.trim() !== keyword.value)
const listLoading = computed(() => searchPending.value || users.loading.value)
const role = ref<UserRole | ''>('')
const account = ref<AccountFilter | ''>('')
const page = ref(pageFromQuery(route.query.page))
/** Takes the filters from the address: when the page opens, and when the address changes under it. */
function readFilters(): void {
  restoreSearch(firstQueryText(route.query.q))
  role.value = queryOption(route.query.role, USER_ROLES) ?? ''
  account.value = queryOption(route.query.account, ACCOUNT_OPTIONS) ?? ''
}
readFilters()
const hasFilters = computed(() => Boolean(keyword.value || role.value || account.value))

// When the initial page is unfiltered, the main list response already carries the total account count.
const accounts = useResource(async () => (await adminUsersApi.list({ page: 0, size: 1 })).totalItems, hasFilters.value)
const tabs = computed<RouteTab[]>(() => [
  {
    label: t('adminUsers.tabAllUsers'),
    to: { name: 'admin-users' },
    icon: 'users',
    count: accounts.data.value,
    testId: 'admin-users-tab-all',
  },
])

function listQuery(): LocationQueryRaw {
  return {
    q: keyword.value || undefined,
    role: role.value || undefined,
    account: account.value || undefined,
    page: pageQuery(page.value),
  }
}

const users = useResource(() =>
  adminUsersApi.list({
    keyword: keyword.value || undefined,
    role: role.value || undefined,
    active: account.value ? account.value === 'ACTIVE' : undefined,
    page: page.value,
    size: PAGE_SIZE,
  }),
)

watch(users.data, (loaded) => {
  if (loaded && !hasFilters.value) accounts.replace(loaded.totalItems)
})
function loadMissingAccountCount(): void {
  if (hasFilters.value && accounts.data.value === null && !accounts.loading.value) void accounts.reload()
}

watch(hasFilters, loadMissingAccountCount)

function retryUsers(): void {
  void users.reload()
  loadMissingAccountCount()
}

const { items, displayedPage, totalPages, goToPage } = useServerPage(users, page, { onPageChange: writeAddress })

function writeAddress(): void {
  syncQuery({ query: { ...route.query, ...listQuery() } })
}

usePageFilters([keyword, role, account], page, users, {
  keys: ['q', 'role', 'account'],
  onEdit: () => void select(null),
  restore: readFilters,
})

const searchField = useTemplateRef<InstanceType<typeof AdminSearchField>>('searchField')
/** The button goes with the empty state it stands in, so the focus goes back to the search field. */
function clearFilters(): void {
  clearSearch()
  role.value = ''
  account.value = ''
  searchField.value?.focus()
}

/** Only the search box narrows the list: the empty state then offers "Clear search", not "Clear filters". */
const searchOnly = computed(() => Boolean(keyword.value) && !role.value && !account.value)

// The selected user (`?user=<id>`), shown in the side column.

const { selectedId, detail, select } = useSelectedRecord('user', adminUsersApi.get, listQuery, () =>
  users.data.value?.page === page.value ? items.value[0]?.id : undefined,
)
const selectedUser = detail.data
const showDetail = computed(() => selectedId.value !== null || items.value.length > 0 || users.loading.value)

function onUserRowClick(id: number): void {
  if (!hasMarkedText()) void selectUser(id)
}

async function selectUser(id: number): Promise<void> {
  await select(id)
  await nextTick()
  detailPanelRef.value?.focus()
}

// Deactivate (asks for a reason) and reactivate (runs at once: it is easy to take back).

const deactivateOpen = ref(false)
const { failure: accessFailure, error: accessError } = useRequestFailure((reason, fallback) =>
  isWriteOutcomeUnknown(reason) ? t('adminUsers.accessUnconfirmed') : resolveApiError(reason, fallback),
)
const pendingAccess = reactive(new Set<number>())
const saving = computed(() => selectedId.value !== null && pendingAccess.has(selectedId.value))
const { guardRequest } = useStaleGuard()

function closeDeactivate(): void {
  deactivateOpen.value = false
  accessFailure.value = null
}
watch(selectedId, closeDeactivate)

function openInvite(): void {
  if (toastAction.value) hideToast()
  inviteOpen.value = true
}

function openDeactivate(): void {
  if (saving.value) return
  if (toastAction.value) hideToast()
  accessFailure.value = null
  deactivateOpen.value = true
}

// After an ambiguous response, check the current account state without repeating a write.
async function updateAccess(id: number, updatedAt: string, reason: string | undefined, isStale: () => boolean) {
  const activate = reason === undefined
  try {
    return activate
      ? await adminUsersApi.reactivate(id, updatedAt)
      : await adminUsersApi.deactivate(id, reason, updatedAt)
  } catch (failure) {
    if (isStale() || !isWriteOutcomeUnknown(failure)) throw failure
    const latest = await adminUsersApi.get(id).catch(() => null)
    if (latest?.id !== id || (!latest.deleted && latest.active !== activate)) throw failure
    return latest
  }
}

// Only deactivation comes from the reason dialog. Each account has its own pending operation.
async function changeAccess(reason?: string): Promise<void> {
  const user = selectedUser.value
  const deactivate = reason !== undefined
  if (!user || user.active !== deactivate || pendingAccess.has(user.id)) return
  accessFailure.value = null
  pendingAccess.add(user.id)
  const isStale = guardRequest()
  try {
    const updated = await updateAccess(user.id, user.updatedAt, reason, isStale)
    if (isStale()) return
    void users.reload()
    if (deactivate && user.role === 'ADMIN') invitesStripRef.value?.reloadAfterInvite()
    if (selectedId.value !== user.id) return
    // The same account may have been reopened with newer details while the write was in flight.
    if (selectedUser.value !== user) {
      void detail.reload()
      return
    }
    detail.replace(updated)
    if (!updated.deleted)
      showToast(t(deactivate ? 'adminUsers.deactivated' : 'adminUsers.reactivated', { name: updated.fullName }))
  } catch (failure) {
    if (!isStale() && selectedUser.value === user) {
      if (hasServerMessage(failure, SERVER_MESSAGE.ACCOUNT_CHANGED)) {
        closeDeactivate()
        void users.reload()
        void detail.clearAndReload()
      }
      accessFailure.value = {
        reason: failure,
        fallback: () => t(deactivate ? 'adminUsers.deactivateFailed' : 'adminUsers.reactivateFailed'),
      }
    }
    return
  } finally {
    pendingAccess.delete(user.id)
  }
  if (deactivate && deactivateOpen.value) {
    closeDeactivate()
    await nextTick()
    if (!isStale() && selectedId.value === user.id && focusStayedOrDropped(document.getElementById('main-content'))) {
      detailPanelRef.value?.focus()
    }
  }
}

// Admin invites

const inviteOpen = ref(false)
const inviteButton = useTemplateRef<HTMLButtonElement>('inviteButton')

/** The notice goes with its button once e-mail works, which turns the invite button on again. */
async function checkInvites(): Promise<void> {
  await checkMail()
  await restoreFocusIfDropped(() => inviteButton.value)
}

function onInviteSent(email: string): void {
  showToast(t('adminUsers.inviteSent', { email }))
  inviteOpen.value = false
  invitesStripRef.value?.reloadAfterInvite()
}

function onInviteAccepted(): void {
  void users.reload()
  if (hasFilters.value) void accounts.reload()
}
</script>
