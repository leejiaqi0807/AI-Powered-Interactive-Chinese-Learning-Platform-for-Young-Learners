<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('notifications.pageTitle') }}</h1>
    <AppToast :message="toast" :action="toastAction" />

    <DataNotice :error="actionError" />

    <!-- Nothing has ever arrived: the page is one empty card with the way back to the role's start page. The button
         only leaves an empty page, so it is a secondary one. -->
    <section v-if="hasNoNotifications" class="panel notifications-empty">
      <StatePanel
        heading-tag="h2"
        tone="empty"
        icon="bell"
        spacious
        :title="t('notifications.emptyAllTitle')"
        :message="emptyMessage"
      >
        <template #actions>
          <RouterLink class="btn btn-secondary" :to="startPage.to" data-testid="notifications-start-page">
            {{ startPage.label }}
          </RouterLink>
        </template>
      </StatePanel>
    </section>

    <section v-else v-hold-height="loadingList" class="panel notifications-feed" aria-labelledby="notifications-title">
      <h2 id="notifications-title" class="sr-only">{{ t('notifications.allNotifications') }}</h2>
      <div ref="toolbar" class="notifications-toolbar">
        <FilterChips
          :model-value="filter"
          :label="t('notifications.filterLabel')"
          :options="filterOptions"
          @update:model-value="selectFilter"
        />
        <button
          v-if="unreadTotal > 0 && filter !== 'READ'"
          ref="markAllButton"
          class="btn btn-secondary"
          type="button"
          data-testid="notifications-mark-all"
          :disabled="markAllBusy"
          :aria-busy="markingAll"
          @click="markAllRead"
        >
          <IconGlyph name="status" :size="16" />
          {{ t('notifications.markAllRead') }}
        </button>
      </div>

      <StatePanel
        v-if="loadingList"
        tone="loading"
        :title="t('notifications.loadingTitle')"
        :message="t('notifications.loadingHint')"
      />
      <StatePanel
        v-else-if="resource.error.value"
        tone="error"
        :title="t('notifications.loadErrorTitle')"
        :message="resource.error.value"
        @retry="resource.reload"
      />
      <!-- By the day they arrived; a coloured mark says what each is about while it is unread. -->
      <template v-else-if="rows.length">
        <div class="notifications-days">
          <section
            v-for="day in days"
            :key="day.key"
            class="notifications-day"
            :aria-labelledby="`notifications-day-${day.key}`"
            :data-testid="`notifications-day-${day.key}`"
          >
            <h3 :id="`notifications-day-${day.key}`" class="notifications-day-title">{{ day.label }}</h3>
            <ul class="row-list is-flush notifications-list">
              <li
                v-for="item in day.rows"
                :key="item.id"
                :class="{ 'is-unread': item.status === 'UNREAD' }"
                :aria-busy="markingIds.has(item.id)"
                tabindex="-1"
                data-testid="notification-item"
              >
                <span class="notifications-type" :class="`tint-${item.kind.tone}`" aria-hidden="true">
                  <IconGlyph :name="item.kind.icon" :size="18" />
                </span>
                <div class="row-list-copy notifications-item-copy">
                  <div class="notifications-item-head">
                    <p class="row-list-title">{{ item.title }}</p>
                    <StatusPill v-if="item.status === 'UNREAD'" :label="t('notifications.unread')" tone="strong" />
                  </div>
                  <p class="notifications-item-message">{{ item.message }}</p>
                  <p class="row-list-meta">
                    <time :datetime="item.createdAt">{{ formatDateTime(item.createdAt, appLocale) }}</time>
                  </p>
                </div>
                <div class="row-list-actions">
                  <button
                    v-if="item.status === 'UNREAD'"
                    class="btn btn-ghost btn-sm"
                    type="button"
                    :disabled="markReadBusy(item.id)"
                    :aria-label="t('notifications.markReadLabel', { title: item.title })"
                    data-testid="notification-mark-read"
                    @click="markReadInRow(item, $event)"
                  >
                    {{ t('notifications.markRead') }}
                  </button>
                  <button
                    v-if="item.target"
                    class="btn btn-secondary btn-sm"
                    type="button"
                    :disabled="item.status === 'UNREAD' && markReadBusy(item.id)"
                    :aria-label="t('notifications.openLabel', { title: item.title })"
                    data-testid="notification-open"
                    @click="openNotification(item, item.target)"
                  >
                    {{ t('common.open') }}
                    <IconGlyph name="chevronRight" :size="16" />
                  </button>
                </div>
              </li>
            </ul>
          </section>
        </div>

        <PaginationBar
          :page="displayedPage"
          :total-pages="totalPages"
          :label="t('notifications.pagination')"
          @update:page="selectPage"
        />
      </template>
      <!-- An empty filter says why and offers the way out. -->
      <StatePanel
        v-else
        tone="empty"
        :icon="emptyFilter.icon"
        :title="emptyFilter.title"
        :message="emptyFilter.message"
        data-testid="notifications-filter-empty"
      >
        <template #actions>
          <RouterLink class="btn btn-secondary" :to="startPage.to" data-testid="notifications-start-page">
            {{ startPage.label }}
          </RouterLink>
        </template>
      </StatePanel>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { notificationsApi } from '@/api/services'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph, { type IconName } from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { unreadNotificationsKey } from '@/composables/navigationCounts'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageActive, useQuerySync } from '@/composables/usePageNavigation'
import { notifyOtherTabs, onDataChange, refreshNotifications } from '@/composables/useProgressRefresh'
import { usePageFilters, useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { useWorkspaceRole } from '@/composables/useWorkspaceRole'
import { appLocale } from '@/plugins/i18n'
import { notificationsMessages } from '@/plugins/notificationsMessages'
import type { NotificationResponse, NotificationStatus } from '@/types/api'
import { apiErrorStatus } from '@/utils/apiError'
import { normalizeAppRoute } from '@/utils/appRoute'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'
import { vHoldHeight } from '@/utils/holdHeight'
import { defaultRouteForRole } from '@/utils/role'
import { localizeNotificationMessage } from '@/utils/notificationMessages'
import { pageFromQuery, pageQuery, queryOption } from '@/utils/routeQuery'
import '@/styles/ops-account.css'

/**
 * The notifications of a learner or an admin: All · Unread · Read with their counts, the rows by day (Today, Yesterday,
 * Earlier), each with a mark of what it is about (coloured while unread), [Mark as read] and [Open ›]. Marking one, or
 * all, as read happens at once and the toast offers Undo; opening a notification reads it on the way. The bell in the
 * header follows every change. The address keeps the filter and the page, for the way back from an opened notification.
 */
type NotificationFilter = 'ALL' | NotificationStatus

const FILTERS: readonly NotificationFilter[] = ['ALL', 'UNREAD', 'READ']
const PAGE_SIZE = 20
const UNREAD_BATCH_SIZE = 1000 // Maximum ids accepted by PATCH /notifications/unread.
const DAY_KEYS = ['today', 'yesterday', 'earlier'] as const
type DayKey = (typeof DAY_KEYS)[number]

/** What a notification is about, as a mark beside it: an icon and its tint (tokens.css `--tint-*`). */
interface NotificationKind {
  readonly icon: IconName
  readonly tone: 'violet' | 'blue' | 'teal' | 'green' | 'amber' | 'rose' | 'neutral'
}

const NOTIFICATION_KINDS: Readonly<Record<string, NotificationKind>> = {
  DAILY_GOAL_REMINDER: { icon: 'target', tone: 'amber' },
  NEW_PRACTICE_SET: { icon: 'practice', tone: 'teal' },
  MISTAKES_TO_REVIEW: { icon: 'retry', tone: 'rose' },
  RANK_REACHED: { icon: 'trophy', tone: 'violet' },
  AI_REPORT_REVIEW: { icon: 'flag', tone: 'blue' },
  LESSON_UPDATED: { icon: 'classes', tone: 'green' },
  ADMIN_TASK: { icon: 'checklist', tone: 'amber' },
  SUPPORT_REQUEST: { icon: 'support', tone: 'blue' },
}
/** New lessons on the path have the type of those in a class; where the notice leads says which they are. */
const LEARN_KIND: NotificationKind = { icon: 'learn', tone: 'green' }
const OTHER_KIND: NotificationKind = { icon: 'bell', tone: 'neutral' }

function kindOf({ type, targetPath }: NotificationResponse): NotificationKind {
  if (type === 'LESSON_UPDATED' && targetPath === '/student/learn') return LEARN_KIND
  return Object.hasOwn(NOTIFICATION_KINDS, type) ? NOTIFICATION_KINDS[type]! : OTHER_KIND
}

const { t } = useLocalMessages({ notifications: notificationsMessages })
const role = useWorkspaceRole()
const route = useRoute()
const router = useRouter()
const syncQuery = useQuerySync()
const pageActive = usePageActive()
const isUnmounted = useIsUnmounted()
const { toast, toastAction, showToast, hideToast } = useToast()

const addressFilter = (): NotificationFilter => queryOption(route.query.status, FILTERS) ?? 'ALL'
const filter = ref(addressFilter())
const page = ref(pageFromQuery(route.query.page))
// A newer Open, filter or page selection supersedes the destination of an unfinished read.
let navigationSequence = 0
/** The notifications being marked as read: each row waits for its own request only. */
const markingIds = reactive(new Set<number>())
const markingAll = ref(false)
const pendingUndos = ref(0)
const batchBusy = computed(() => markingAll.value || pendingUndos.value > 0)
const markAllBusy = computed(() => batchBusy.value || markingIds.size > 0)

function markReadBusy(id: number): boolean {
  return batchBusy.value || markingIds.has(id)
}
const { failure: actionFailure, error: actionError } = useRequestFailure()
const toolbar = ref<HTMLElement | null>(null)
const markAllButton = ref<HTMLButtonElement | null>(null)

/** The pressed filter chip, where focus goes when the control it was on is gone. */
function selectedFilterChip(): HTMLElement | null | undefined {
  return toolbar.value?.querySelector<HTMLElement>('[aria-pressed="true"]')
}

const resource = useResource(() =>
  notificationsApi.page({
    status: filter.value === 'ALL' ? undefined : filter.value,
    page: page.value,
    size: PAGE_SIZE,
  }),
)
const { data: unread, replace: setUnread, reload: reloadUnread } = inject(unreadNotificationsKey)!

// Keep filters and pagination. Defer a foreign receipt until our own read or undo has settled.
const syncPending = ref(false)
onDataChange(['notifications', 'progress', 'resume'], () => {
  syncPending.value = true
})
watch([syncPending, markAllBusy], ([needed, busy]) => {
  if (!needed || busy) return
  syncPending.value = false
  void resource.reload()
})

/** Marking all as read can still be answered while another page is opening: that address is not this page's to change. */
function writeAddress(): void {
  if (!pageActive.value) return
  syncQuery({ query: { status: filter.value === 'ALL' ? undefined : filter.value, page: pageQuery(page.value) } })
}
// Reading the last item of a later Unread page leaves that page empty: it steps back a page.
const { items, displayedPage, totalPages, goToPage } = useServerPage(resource, page, {
  stepBackFromEmpty: true,
  onPageChange: writeAddress,
})
usePageFilters([filter], page, resource, {
  keys: ['status'],
  onEdit: writeAddress,
  restore() {
    navigationSequence++
    filter.value = addressFilter()
  },
})
const unreadTotal = computed(() => unread.value?.unreadCount ?? 0)
const rows = computed(() =>
  items.value.map((item) => ({
    ...item,
    title: localizeNotificationMessage(item.title, appLocale.value),
    message: localizeNotificationMessage(item.message, appLocale.value),
    target: normalizeAppRoute(item.targetPath),
    kind: kindOf(item),
  })),
)

const localDate = ref(new Date())
let dayTimer: number | undefined
function followLocalDate(): void {
  const now = new Date()
  localDate.value = now
  const nextMidnight = new Date(now)
  nextMidnight.setHours(24, 0, 0, 0)
  dayTimer = window.setTimeout(followLocalDate, nextMidnight.getTime() - now.getTime())
}
onMounted(followLocalDate)
onBeforeUnmount(() => window.clearTimeout(dayTimer))

/**
 * The rows by the day they arrived (Today, Yesterday, Earlier), newest first as the server sends them. A day is the
 * browser's, like the times on the rows.
 */
const days = computed(() => {
  const today = new Date(localDate.value)
  today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const byDay: Record<DayKey, typeof rows.value> = { today: [], yesterday: [], earlier: [] }
  for (const row of rows.value) {
    const arrived = new Date(row.createdAt)
    const key: DayKey = arrived >= today ? 'today' : arrived >= yesterday ? 'yesterday' : 'earlier'
    byDay[key].push(row)
  }
  return DAY_KEYS.filter((key) => byDay[key].length).map((key) => ({
    key,
    label: t(`notifications.${key}`),
    rows: byDay[key],
  }))
})

const readTotal = ref<number>()
watch(
  () => resource.data.value?.counts,
  (totals) => {
    if (totals) {
      readTotal.value = totals.read
      setUnread({ unreadCount: totals.unread })
    }
  },
)

// If the feed fails, the bell can still recover independently.
watch(
  () => Boolean(resource.error.value),
  (failed) => {
    if (failed) void reloadUnread()
  },
)

const counts = computed(() => {
  const unreadCount = unread.value?.unreadCount
  const read = readTotal.value
  const all = read !== undefined && unreadCount !== undefined ? read + unreadCount : undefined
  return { all, unread: unreadCount, read }
})

const hasNoNotifications = computed(() => !rows.value.length && !resource.error.value && counts.value.all === 0)

const filterOptions = computed(() => [
  {
    value: 'ALL' as const,
    label: t('notifications.filterAll'),
    count: counts.value.all,
    testId: 'notifications-filter-all',
  },
  {
    value: 'UNREAD' as const,
    label: t('notifications.unread'),
    count: counts.value.unread,
    testId: 'notifications-filter-unread',
  },
  {
    value: 'READ' as const,
    label: t('notifications.filterRead'),
    count: counts.value.read,
    testId: 'notifications-filter-read',
  },
])

const emptyMessage = computed(() =>
  role.value === 'ADMIN' ? t('notifications.emptyAllAdmin') : t('notifications.emptyAllLearner'),
)

const loadingList = computed(
  () =>
    !resource.error.value &&
    !rows.value.length &&
    (resource.loading.value || (resource.data.value?.page ?? 0) > page.value),
)

const emptyFilter = computed<{ icon: IconName; title: string; message: string }>(() => {
  switch (filter.value) {
    case 'UNREAD':
      return {
        icon: 'check',
        title: t('notifications.emptyUnreadTitle'),
        message: t('notifications.emptyUnreadMessage'),
      }
    case 'READ':
      return {
        icon: 'bell',
        title: t('notifications.emptyReadTitle'),
        message: t('notifications.emptyReadMessage'),
      }
    default:
      return {
        icon: 'bell',
        title: t('notifications.emptyAllTitle'),
        message: emptyMessage.value,
      }
  }
})

/** The way out of an empty list: the role's start page. */
const startPage = computed(() => ({
  to: defaultRouteForRole(role.value),
  label: role.value === 'ADMIN' ? t('notifications.goToDashboard') : t('notifications.goToHome'),
}))

function selectPage(next: number): void {
  navigationSequence++
  // Rows read on Unread have left the server's list, so as many of the next ones moved up to this page. Going on, it is
  // read again: the page after it would pass over them.
  const movedUp = filter.value === 'UNREAD' && items.value.some((row) => row.status === 'READ')
  goToPage(movedUp && next > page.value ? page.value : next)
}

function selectFilter(value: NotificationFilter): void {
  if (filter.value === value) return
  navigationSequence++
  actionFailure.value = null
  filter.value = value
}

/**
 * Shows `ids` as read (or unread again) at once, and the counts follow. The rows stay where they are, even on Unread:
 * a row read there loses its badge and button but leaves the list only when the list is read again, on another tab or
 * page (S3.18), so nothing jumps under the pointer and Undo has its row to come back to.
 */
function showStatus(ids: readonly number[], status: NotificationStatus): void {
  const data = resource.data.value
  if (data) {
    const selected = new Set(ids)
    // Patch visible rows in place without calling resource.replace(), which would cancel an in-flight page load.
    resource.data.value = {
      ...data,
      items: data.items.map((row) => (selected.has(row.id) ? { ...row, status } : row)),
    }
  }
  const readDelta = status === 'READ' ? ids.length : -ids.length
  if (readTotal.value !== undefined) {
    readTotal.value = Math.max(0, readTotal.value + readDelta)
  }
  if (unread.value) {
    setUnread({ unreadCount: Math.max(0, unread.value.unreadCount - readDelta) })
  }
}

function finishWrite(version: number): void {
  if (version !== getAuthSessionVersion()) return
  notifyOtherTabs('notifications')
  // A different page or a reopened feed now owns the bell. Let it read its own rows and totals.
  if (isUnmounted()) refreshNotifications()
}

function refreshFeed(): Promise<void> {
  // This read includes earlier changes. A receipt arriving during the read still queues another refresh.
  syncPending.value = false
  return resource.reload()
}

/**
 * Undo: the notifications are unread again, in place. Rows the list no longer shows (Unread read again after "Mark all
 * as read") come back with a fresh read of the list; a failed undo reads everything again to show the truth.
 */
async function markUnread(ids: readonly number[], version: number): Promise<void> {
  if (version !== getAuthSessionVersion()) return
  pendingUndos.value += 1
  actionFailure.value = null
  let start = 0
  try {
    let refreshList = false
    for (; start < ids.length; start += UNREAD_BATCH_SIZE) {
      const batch = ids.slice(start, start + UNREAD_BATCH_SIZE)
      const restored = await notificationsApi.markUnread(batch)
      if (version !== getAuthSessionVersion()) return
      if (isUnmounted()) continue // Finish the remaining batches without patching the new page's count.
      // A partial result can mean another tab already restored a row. Read the authoritative totals once.
      refreshList ||=
        resource.pending.value ||
        filter.value === 'READ' ||
        restored.length !== batch.length ||
        restored.some((id) => !items.value.some((row) => row.id === id && row.status === 'READ'))
      if (!refreshList) showStatus(restored, 'UNREAD')
    }
    if (!isUnmounted()) await (refreshList ? refreshFeed() : reloadUnread())
  } catch (reason) {
    if (version !== getAuthSessionVersion()) return
    await refreshFeed()
    if (version !== getAuthSessionVersion()) return
    // Earlier batches were acknowledged. The refreshed page can confirm the remaining rows it actually contains.
    const confirmedUnread = new Set(
      resource.data.value?.items.filter((row) => row.status === 'UNREAD').map((row) => row.id),
    )
    if (resource.loading.value || resource.error.value || !ids.slice(start).every((id) => confirmedUnread.has(id))) {
      actionFailure.value = { reason, fallback: () => t('notifications.undoError') }
    }
  } finally {
    pendingUndos.value -= 1
    finishWrite(version)
  }
}

async function markRead(item: NotificationResponse, quiet = false): Promise<boolean> {
  if (markReadBusy(item.id)) return false
  const version = getAuthSessionVersion()
  markingIds.add(item.id)
  actionFailure.value = null
  try {
    const { changed } = await notificationsApi.markAsRead(item.id)
    if (version !== getAuthSessionVersion() || isUnmounted()) return false
    if (!changed) {
      // Another tab already read this item. Refresh the counts without offering to undo its change.
      await refreshFeed()
      return version === getAuthSessionVersion()
    }
    // A filter or page request started before the write may still return its old rows and totals.
    if (resource.pending.value || !items.value.some((row) => row.id === item.id && row.status === 'UNREAD')) {
      void refreshFeed()
    } else {
      showStatus([item.id], 'READ')
      void reloadUnread()
    }
    if (!quiet) {
      showToast(t('notifications.markedRead'), {
        label: t('common.undo'),
        run: () => void markUnread([item.id], version),
      })
    }
    return true
  } catch (reason) {
    if (version !== getAuthSessionVersion()) return false
    await refreshFeed()
    if (version !== getAuthSessionVersion()) return false
    // Read in another tab, taken back because what it asked for is done, or read here with the answer lost: the list of
    // unread notices no longer has it. Either way nothing is left to mark.
    const row = resource.data.value?.items.find(({ id }) => id === item.id)
    const gone = filter.value === 'UNREAD' || apiErrorStatus(reason) === 404
    if (!resource.error.value && (row ? row.status === 'READ' : gone)) return true
    actionFailure.value = { reason, fallback: () => t('notifications.markReadError') }
    return false
  } finally {
    markingIds.delete(item.id)
    finishWrite(version)
  }
}

/** If the active control disappears, continue at Open or, for a notice without a destination, the row itself. */
async function markReadInRow(item: NotificationResponse, event: Event): Promise<void> {
  const button = event.currentTarget as HTMLButtonElement
  const row = button.closest('li')
  const succeeded = await markRead(item)
  await restoreFocusIfDropped(() => {
    if (!succeeded && button.isConnected) return button
    if (row?.isConnected) return row.querySelector<HTMLElement>('button') ?? row
    return selectedFilterChip()
  })
}

async function markAllRead(): Promise<void> {
  if (markAllBusy.value) return
  const version = getAuthSessionVersion()
  markingAll.value = true
  hideToast()
  actionFailure.value = null
  try {
    const ids = await notificationsApi.markAllRead()
    if (version !== getAuthSessionVersion() || isUnmounted()) return
    showStatus(ids, 'READ')
    if (filter.value === 'UNREAD') {
      page.value = 0
      writeAddress()
    }
    await refreshFeed()
    if (version !== getAuthSessionVersion()) return
    showToast(
      t('notifications.markedAllRead'),
      ids.length ? { label: t('common.undo'), run: () => void markUnread(ids, version) } : undefined,
    )
  } catch (reason) {
    if (version !== getAuthSessionVersion()) return
    await refreshFeed()
    if (version === getAuthSessionVersion() && (resource.error.value || unread.value?.unreadCount !== 0)) {
      actionFailure.value = { reason, fallback: () => t('notifications.markAllError') }
    }
  } finally {
    markingAll.value = false
    finishWrite(version)
  }
  await restoreFocusIfDropped(() => (unreadTotal.value === 0 ? selectedFilterChip() : markAllButton.value))
}

/** Opening a notification also reads it. An unknown or unsafe path gets no Open button. */
async function openNotification(item: NotificationResponse, target: string): Promise<void> {
  const sequence = ++navigationSequence
  const version = getAuthSessionVersion()
  if (item.status === 'UNREAD') await markRead(item, true)
  const current = () =>
    !isUnmounted() && pageActive.value && sequence === navigationSequence && version === getAuthSessionVersion()
  if (!current()) return
  try {
    await router.push(target)
  } catch (reason) {
    if (current()) {
      actionFailure.value = { reason, fallback: () => t('common.errorTitle') }
    }
  }
}
</script>
