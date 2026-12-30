<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.support') }}</h1>

    <DataNotice :error="actionError" :error-title="t('adminSupport.noticeFailed')" />

    <div class="list-detail">
      <section v-hold-height="queue.loading.value" class="panel admin-list" aria-labelledby="admin-support-queue-title">
        <h2 id="admin-support-queue-title" class="sr-only">{{ t('adminSupport.queueLabel') }}</h2>
        <div class="admin-support-find">
          <form role="search" @submit.prevent="applySearch()">
            <label class="sr-only" for="admin-support-search">{{ t('adminSupport.searchLabel') }}</label>
            <div class="input-with-icon">
              <IconGlyph class="input-icon" name="search" :size="16" />
              <input
                id="admin-support-search"
                v-model="searchTerm"
                class="input"
                type="search"
                maxlength="150"
                autocomplete="off"
                :placeholder="t('adminSupport.searchPlaceholder')"
                data-testid="admin-support-search"
              />
            </div>
          </form>
          <button
            ref="refreshButton"
            class="btn btn-ghost btn-icon"
            type="button"
            :disabled="queue.pending.value"
            :aria-label="t('adminSupport.refresh')"
            :title="t('adminSupport.refresh')"
            data-testid="admin-support-refresh"
            @click="refresh"
          >
            <IconGlyph name="retry" :size="16" />
          </button>
        </div>
        <FilterChips
          :model-value="status"
          :label="t('adminSupport.queueLabel')"
          :options="filterOptions"
          @update:model-value="selectTab"
        />

        <ResourcePanel
          v-if="queue.loading.value || queue.error.value"
          :resource="queue"
          :skeleton="false"
          :loading-title="t('adminSupport.listLoading')"
          :loading-message="t('adminSupport.listLoadingHint')"
          :error-title="t('adminSupport.listError')"
        />
        <template v-else-if="requests.length">
          <ul class="admin-select-list" :aria-label="t('adminSupport.requestsLabel')">
            <li v-for="request in requests" :key="request.id">
              <button
                class="select-card"
                type="button"
                :aria-current="request.id === selectedId ? 'true' : undefined"
                data-testid="admin-support-item"
                @click="selectRequest(request.id)"
              >
                <span class="admin-meta">{{ requestLead(request) }}</span>
                <strong class="admin-select-title">{{ request.subject }}</strong>
                <span class="admin-meta">{{ requestMeta(request) }}</span>
              </button>
            </li>
          </ul>
          <PaginationBar
            :page="displayedPage"
            :total-pages="totalPages"
            :label="t('adminSupport.pagination')"
            icon-only
            @update:page="goToPage"
          />
        </template>
        <StatePanel
          v-else
          tone="empty"
          icon="inbox"
          :title="t(emptyKeys.title, { term: keyword })"
          :message="t(emptyKeys.hint)"
        />
      </section>

      <div
        ref="detailRef"
        v-hold-height="selectedId === null ? queue.loading.value : detail.loading.value"
        class="admin-detail-slot"
        tabindex="-1"
      >
        <StatePanel
          v-if="selectedId === null && !queue.loading.value && !requests.length"
          class="panel"
          heading-tag="h2"
          tone="empty"
          icon="support"
          spacious
          :title="t('adminSupport.chooseRequest')"
          :message="t('adminSupport.chooseRequestHint')"
        />
        <StatePanel
          v-else-if="(detail.loading.value && !current) || selectedId === null"
          class="panel"
          heading-tag="h2"
          tone="loading"
          spacious
          :title="t('adminSupport.detailLoading')"
          :message="t('adminSupport.detailLoadingHint')"
        />
        <StatePanel
          v-else-if="!current"
          class="panel"
          heading-tag="h2"
          tone="error"
          spacious
          :title="t('adminSupport.detailError')"
          :message="detail.error.value"
          @retry="detail.reload"
        />
        <article
          v-else
          class="panel admin-detail"
          aria-labelledby="admin-support-title"
          data-testid="admin-support-detail"
        >
          <header class="admin-detail-head">
            <div class="admin-detail-heading">
              <div class="page-title-row">
                <h2 id="admin-support-title" class="admin-detail-title">
                  {{
                    t('adminSupport.detailTitle', { number: current.request.number, subject: current.request.subject })
                  }}
                </h2>
                <StatusPill
                  :label="t(QUEUE_STATUS_KEYS[current.request.status])"
                  :tone="adminSupportTone(current.request.status)"
                />
              </div>
              <p class="admin-meta">{{ fromLine }}</p>
            </div>
            <RouterLink
              v-if="current.requesterUserId"
              class="btn btn-ghost btn-sm admin-link-action"
              :to="{ name: 'admin-users', query: { user: current.requesterUserId } }"
              :aria-label="
                t('adminSupport.viewUserLabel', {
                  name: current.request.requesterName ?? current.request.requesterEmail,
                })
              "
            >
              {{ t('adminSupport.viewUser') }}
              <IconGlyph name="chevronRight" :size="16" />
            </RouterLink>
          </header>

          <!-- A failed update keeps what was read, and the reply being written, on the page. -->
          <DataNotice
            :error="detail.error.value"
            :error-title="t('adminSupport.detailError')"
            :on-retry="detail.reload"
          />

          <ol class="admin-support-thread" :aria-label="t('adminSupport.threadLabel')">
            <li
              v-for="message in messages"
              :key="message.id"
              class="admin-support-message"
              :class="{ 'is-support': message.fromSupport }"
            >
              <p class="admin-meta">
                <strong>{{ authorLabel(message) }}</strong> · {{ formatDateTime(message.createdAt) }}
              </p>
              <p class="admin-support-message-body">{{ message.body }}</p>
              <template v-if="message.deliveryStatus">
                <p class="admin-meta">{{ t(DELIVERY_STATUS_KEYS[message.deliveryStatus]) }}</p>
                <button
                  v-if="message.deliveryStatus === 'PENDING'"
                  class="btn btn-secondary btn-sm"
                  type="button"
                  :disabled="actionBusy"
                  @click="refreshDelivery"
                >
                  {{ t('adminSupport.refreshDelivery') }}
                </button>
                <div v-if="message.recoverable" class="btn-group">
                  <button
                    v-if="!cleanReply"
                    class="btn btn-secondary btn-sm"
                    type="button"
                    :disabled="actionBusy"
                    @click="reuseReply(message.body)"
                  >
                    {{ t('adminSupport.reuseReply') }}
                  </button>
                  <!-- The mail did not get through, but the learner can still read the answer after signing in. -->
                  <button
                    v-if="
                      message.deliveryStatus === 'UNCONFIRMED' && message.id === lastMessageId && current.readsInbox
                    "
                    class="btn btn-secondary btn-sm"
                    type="button"
                    :disabled="actionBusy"
                    :aria-busy="pendingAction === 'publish'"
                    :data-testid="`admin-support-publish-${message.id}`"
                    @click="changeRequest(current.request.id, { action: 'publish', messageId: message.id })"
                  >
                    {{ t('adminSupport.publishReply') }}
                  </button>
                </div>
              </template>
              <button
                v-if="message.attachment"
                class="btn btn-secondary btn-sm admin-support-attachment"
                type="button"
                :aria-label="
                  t('adminSupport.attachmentLabel', {
                    name: message.attachment.fileName,
                    size: message.attachmentSize,
                  })
                "
                :disabled="openingAttachments.has(message.id)"
                :aria-busy="openingAttachments.has(message.id)"
                @click="openAttachment(message.id, $event)"
              >
                <IconGlyph name="attach" :size="14" />
                <span>{{ message.attachment.fileName }} · {{ message.attachmentSize }}</span>
              </button>
            </li>
          </ol>

          <p v-if="statusNote" class="admin-meta">{{ statusNote }}</p>

          <!-- A solved request takes no reply. -->
          <form v-if="current.request.status !== 'SOLVED'" class="form-grid" novalidate @submit.prevent="sendReply">
            <EmailPausedNotice
              v-if="replyPaused"
              id="support-email-paused"
              :checking="checkingMail"
              :message="
                t(
                  current.request.requesterRole === 'VISITOR'
                    ? 'adminSupport.visitorPaused'
                    : 'adminSupport.deactivatedPaused',
                )
              "
              @check="checkReplies"
            />
            <div class="field">
              <label class="field-label" for="admin-support-reply">{{ t('adminSupport.yourReply') }}</label>
              <textarea
                id="admin-support-reply"
                ref="replyEditor"
                v-model="reply"
                class="textarea"
                rows="4"
                maxlength="4000"
                :disabled="changingRequest || choosingRecipient"
                :placeholder="current.request.status === 'ANSWERED' ? t('adminSupport.replyPlaceholder') : undefined"
                data-testid="admin-support-reply"
              />
            </div>
            <div class="form-actions">
              <button
                class="btn btn-secondary"
                type="button"
                :disabled="actionBusy"
                :aria-busy="pendingAction === 'solve'"
                data-testid="admin-support-solve"
                @click="changeRequest(current.request.id, { action: 'solve' })"
              >
                {{ t(cleanReply ? 'adminSupport.solveWithoutSending' : 'adminSupport.markSolved') }}
              </button>
              <button
                class="btn btn-primary"
                type="submit"
                :disabled="actionBusy || replyPaused || !cleanReply"
                :aria-describedby="replyPaused ? 'support-email-paused' : undefined"
                :aria-busy="pendingAction === 'reply'"
                data-testid="admin-support-send"
              >
                {{ t('adminSupport.sendReply') }}
              </button>
            </div>
          </form>
          <div v-else class="form-actions">
            <button
              ref="reopenButton"
              class="btn btn-secondary"
              type="button"
              :disabled="actionBusy"
              :aria-busy="pendingAction === 'reopen'"
              data-testid="admin-support-reopen"
              @click="changeRequest(current.request.id, { action: 'reopen' })"
            >
              {{ t('adminSupport.reopen') }}
            </button>
          </div>
          <div v-if="current.request.status === 'SOLVED' && cleanReply" class="field">
            <label for="admin-support-draft" class="field-label">{{ t('opsLabels.unsentDraft') }}</label>
            <textarea id="admin-support-draft" class="textarea" readonly rows="3" :value="reply" />
          </div>
        </article>
      </div>
    </div>

    <AppToast :message="toast" :action="toastAction" />
    <ConfirmDialog v-bind="leaveDialog" :message="t('opsLabels.leaveDrafts')" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, type LocationQueryRaw } from 'vue-router'

import { adminSupportApi } from '@/api/ops'
import { adminSupportTone } from '@/components/admin/adminDisplay'
import { focusRecordPanel, useSelectedRecord } from '@/components/admin/useSelectedRecord'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import EmailPausedNotice from '@/components/common/EmailPausedNotice.vue'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { notifyDataChanged, notifyProgressChanged, onDataChange } from '@/composables/dataChanges'
import { pauseDuringNavigation, useQuerySync } from '@/composables/usePageNavigation'
import { useDebouncedSearch } from '@/composables/useDebouncedSearch'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { useRecordDrafts } from '@/composables/useRecordDrafts'
import { useDeferredReload, useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useSupportSync } from '@/composables/useSupportSync'
import { useToast } from '@/composables/useToast'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { adminSupportMessages } from '@/plugins/adminSupportMessages'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import {
  SUPPORT_STATUSES,
  type SupportMessage,
  type SupportRequestDetail,
  type SupportRequestSummary,
  type SupportStatus,
} from '@/types/ops'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatDate, formatDateTime, formatFileSize, formatRelativeTime } from '@/utils/format'
import { vHoldHeight } from '@/utils/holdHeight'
import { openFileDownload } from '@/utils/download'
import { QUEUE_STATUS_KEYS, SUPPORT_TOPIC_KEYS } from '@/utils/opsLabels'
import { firstQueryText, pageFromQuery, pageQuery, queryOption } from '@/utils/routeQuery'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

const PAGE_SIZE = 20
const NO_BREAK_SPACE = '\u00a0'
const EMPTY_KEYS: Record<SupportStatus, { title: string; hint: string }> = {
  OPEN: { title: 'adminSupport.emptyOpenTitle', hint: 'adminSupport.emptyOpen' },
  ANSWERED: { title: 'adminSupport.emptyAnsweredTitle', hint: 'adminSupport.emptyAnswered' },
  SOLVED: { title: 'adminSupport.emptySolvedTitle', hint: 'adminSupport.emptySolved' },
}
/** Delivery status shown under a staff reply. */
const DELIVERY_STATUS_KEYS: Readonly<Record<NonNullable<SupportMessage['deliveryStatus']>, string>> = {
  PENDING: 'adminSupport.deliveryPending',
  ACCEPTED: 'adminSupport.deliveryAccepted',
  IN_APP: 'adminSupport.deliveryInApp',
  UNCONFIRMED: 'adminSupport.deliveryUnconfirmed',
}

const { t, locale } = useLocalMessages({ adminSupport: adminSupportMessages, opsLabels: opsLabelMessages })
const { failure: actionFailure, error: actionError } = useRequestFailure()
const { toast, toastAction, showToast, hideToast } = useToast()
const detailRef = ref<HTMLElement | null>(null)

// The queue: its tab is kept in the address (`?status=ANSWERED`); Open, the default, is left out.

const route = useRoute()
const syncQuery = useQuerySync()
function queryStatus(): SupportStatus {
  return queryOption(route.query.status, SUPPORT_STATUSES) ?? 'OPEN'
}

const status = ref<SupportStatus>(queryStatus())
const page = ref(pageFromQuery(route.query.page))
const {
  searchTerm,
  keyword,
  apply: applySearch,
  restore: restoreSearch,
} = useDebouncedSearch(firstQueryText(route.query.q))
const queue = useResource(() => adminSupportApi.queue(status.value, page.value, PAGE_SIZE, keyword.value))
const queuePage = computed(() => queue.data.value?.requests ?? null)

function listQuery(): LocationQueryRaw {
  return {
    status: status.value === 'OPEN' ? undefined : status.value,
    q: keyword.value || undefined,
    page: pageQuery(page.value),
  }
}

function writeAddress(): void {
  syncQuery({ query: { ...route.query, ...listQuery() } })
}

const {
  items: requests,
  displayedPage,
  totalPages,
  goToPage,
} = useServerPage({ data: queuePage, reload: queue.reload }, page, { onPageChange: writeAddress })

const counts = computed<Record<SupportStatus, number> | undefined>((previous) => queue.data.value?.counts ?? previous)
const filterOptions = computed(() =>
  SUPPORT_STATUSES.map((value) => ({
    value,
    label: t(QUEUE_STATUS_KEYS[value]),
    count: counts.value?.[value],
    testId: `admin-support-tab-${value.toLowerCase()}`,
  })),
)

/** A search can have its matches in another tab, for example once the request it found was answered. */
const emptyKeys = computed(() => {
  if (!keyword.value) return EMPTY_KEYS[status.value]
  const elsewhere = SUPPORT_STATUSES.some((value) => (counts.value?.[value] ?? 0) > 0)
  return elsewhere
    ? { title: 'adminSupport.emptyTabTitle', hint: 'adminSupport.emptyTab' }
    : { title: 'adminSupport.emptySearchTitle', hint: 'adminSupport.emptySearch' }
})

function showTab(next: SupportStatus, nextPage: number, searched = false): void {
  if (!searched && status.value === next && page.value === nextPage) return
  preserveErrorOnSelectionChange = false
  if (selectedId.value === null) actionFailure.value = null
  status.value = next
  page.value = nextPage
  void queue.clearAndReload()
}

function selectTab(next: SupportStatus): void {
  showTab(next, 0)
  writeAddress()
}

/** An address with a search names its tab and page too, so nothing is looked for and the address stays. */
let searchFromAddress = false
// The address can also change under the page (the sidebar's Support link opens it with no tab): the queue follows it.
watch([() => route.query.status, () => route.query.page, () => firstQueryText(route.query.q)], ([, , search]) => {
  if (route.name !== 'admin-support') return
  searchFromAddress = search !== keyword.value
  restoreSearch(search)
  showTab(queryStatus(), pageFromQuery(route.query.page), searchFromAddress)
})

const { selectedId, detail, select } = useSelectedRecord(
  'request',
  adminSupportApi.get,
  listQuery,
  () => requests.value[0]?.id,
)

// A number or address can belong to any tab. Search across tabs first, then select the matching request.
const lookingFor = ref<'tab' | 'request' | null>(null)
const choosingRecipient = computed(() => searchTerm.value.trim() !== keyword.value || lookingFor.value !== null)
watch(keyword, () => {
  if (searchFromAddress) {
    searchFromAddress = false
    lookingFor.value = null
    return
  }
  lookingFor.value = keyword.value ? 'tab' : null
  page.value = 0
  void queue.clearAndReload()
  writeAddress()
})
const followSearch = watch([queue.data, selectedId], ([found, id]) => {
  if (!found || !lookingFor.value) return
  const tab = SUPPORT_STATUSES.find((value) => found.counts[value] > 0)
  if (lookingFor.value === 'tab' && tab && !found.counts[status.value]) {
    lookingFor.value = 'request'
    selectTab(tab)
    return
  }
  const matches = found.requests.items
  // Keep the previous thread read-only until the router has actually changed the recipient.
  // When none is selected, useSelectedRecord opens the first match.
  if (id !== null && !matches.some((request) => request.id === id)) void select(matches[0]?.id ?? null)
  else lookingFor.value = null
})
pauseDuringNavigation(followSearch)

/** "learner": the role a signed-in requester has. */
function learnerLabel(): string {
  return t('roles.STUDENT').toLowerCase()
}

/** "#1047 · Safety concern": what the request is about helps to decide which one to open first. */
function requestLead(request: SupportRequestSummary): string {
  return `#${request.number}${NO_BREAK_SPACE}· ${t(SUPPORT_TOPIC_KEYS[request.topic])}`
}

function requestMeta(request: SupportRequestSummary): string {
  // "2 hr. ago" never breaks, and each "·" stays with the part before it, so no line starts with a separator.
  const time = formatRelativeTime(request.waitingSince ?? request.updatedAt).replaceAll(' ', NO_BREAK_SPACE)
  const name = request.requesterName ?? request.requesterEmail
  const meta =
    request.requesterRole === 'VISITOR'
      ? t('adminSupport.itemVisitor', { email: request.requesterEmail, time })
      : t('adminSupport.itemMeta', { name, role: learnerLabel(), time })
  return meta.replaceAll(' · ', `${NO_BREAK_SPACE}· `)
}

// The selected request (`?request=<id>`). Only Undo can reopen a request that is no longer selected.
type RequestChange =
  | { action: 'reply'; body: string }
  | { action: 'solve' }
  | { action: 'publish'; messageId: number }
  | { action: 'reopen'; undoVersion?: string }
type SupportAction = RequestChange['action']
const replyEditor = ref<HTMLTextAreaElement | null>(null)
const reopenButton = ref<HTMLButtonElement | null>(null)
const replyAttempts = retryableSubmission<{ body: string; after?: number; updatedAt: string }>('session', {
  keyOf: (request) => request.body,
  resetOnError: (reason) => apiErrorStatus(reason) === 409,
})

function reuseReply(body: string) {
  if (selectedId.value === null) return
  // Reusing a recorded message starts a new delivery, even if its first acknowledgement was lost.
  replyAttempts.reset(selectedId.value)
  reply.value = body
  replyEditor.value?.focus()
}

const pendingActions = reactive(new Map<number, SupportAction>())
const { captureSession } = useStaleGuard()
let selectionVersion = 0

const current = detail.data
const { mailPaused, pending: checkingMail, reload: checkMail } = usePublicPlatformSettings()
/** A visitor and a deactivated learner have no inbox to read a reply in while mail is off. */
const replyPaused = computed(() => mailPaused.value && current.value?.readsInbox === false)
const {
  draft: reply,
  cleanDraft: cleanReply,
  clearDraft,
  leaveDialog,
  trackSend,
} = useRecordDrafts('admin-support', () => selectedId.value)
const pendingAction = computed<SupportAction | null>(() =>
  selectedId.value === null ? null : (pendingActions.get(selectedId.value) ?? null),
)
const changingRequest = computed(() => pendingAction.value !== null)
const actionBusy = computed(() => changingRequest.value || choosingRecipient.value || detail.pending.value)
// An automatic read must not advance the version being answered, even if typing starts during the read.
const refreshDetail = useDeferredReload(
  detail,
  computed(() => changingRequest.value || Boolean(cleanReply.value)),
)
onDataChange(['progress', 'resume'], queue.reload, () => {
  if (selectedId.value !== null) refreshDetail()
})
const messages = computed(() =>
  (current.value?.messages ?? []).map((message) => ({
    ...message,
    /** Its email may not have arrived, and the request still takes replies. */
    recoverable:
      (message.deliveryStatus === 'PENDING' || message.deliveryStatus === 'UNCONFIRMED') &&
      current.value?.request.status !== 'SOLVED',
    attachmentSize: message.attachment ? formatFileSize(message.attachment.fileSize, locale.value) : '',
  })),
)

useSupportSync({
  listed: () => requests.value.find((request) => request.id === selectedId.value),
  opened: () => current.value?.request,
  writing: changingRequest,
  reloadList: queue.reload,
  refreshThread: refreshDetail,
})

const refreshButton = ref<HTMLButtonElement | null>(null)

/** What came in since: the queue, the open conversation and the sidebar's badge. */
async function refresh(): Promise<void> {
  const queueRead = queue.reload()
  refreshOpenRequest()
  notifyProgressChanged()
  await queueRead
  await restoreFocusIfDropped(() => refreshButton.value)
}

/** An action and a load that are out already bring the latest request. */
function refreshOpenRequest(): void {
  if (current.value && !actionBusy.value) void detail.reload()
}

/** The notice goes with its button once e-mail works. */
async function checkReplies(): Promise<void> {
  await checkMail()
  if (!replyPaused.value) await restoreFocusIfDropped(() => replyEditor.value)
}

/** The button is disabled while the request is read, and goes once its email has an outcome. */
async function refreshDelivery(event: MouseEvent): Promise<void> {
  const button = event.currentTarget as HTMLElement
  const version = selectionVersion
  await detail.reload()
  await restoreFocusIfDropped(
    () => [button, reopenButton.value, replyEditor.value],
    () => version === selectionVersion,
    { preventScroll: true },
  )
}

let preserveErrorOnSelectionChange = false
watch(selectedId, (next) => {
  selectionVersion += 1
  if (preserveErrorOnSelectionChange) {
    if (next !== null) preserveErrorOnSelectionChange = false
  } else {
    actionFailure.value = null
  }
})

async function selectRequest(id: number): Promise<void> {
  preserveErrorOnSelectionChange = false
  if (id === selectedId.value) refreshOpenRequest()
  await select(id)
  await nextTick()
  focusRecordPanel(detailRef.value)
}

const fromLine = computed(() => {
  const request = current.value?.request
  if (!request) return ''
  const shared = {
    email: request.requesterEmail,
    topic: t(SUPPORT_TOPIC_KEYS[request.topic]),
    date: formatDateTime(request.createdAt),
  }
  if (request.requesterRole === 'VISITOR') return t('adminSupport.fromVisitor', shared)
  const name = request.requesterName ?? request.requesterEmail
  return t('adminSupport.from', { ...shared, name, role: learnerLabel() })
})

const statusNote = computed(() => {
  const request = current.value?.request
  if (!request) return ''
  if (request.status === 'ANSWERED' && request.closesAt) {
    return t('adminSupport.closesOn', { date: formatDate(request.closesAt) })
  }
  if (request.status === 'SOLVED' && request.solvedAt) {
    const date = formatDate(request.solvedAt)
    if (request.closedBy === 'AUTO') return t('adminSupport.closedAuto', { date })
    if (request.closedBy === 'REQUESTER') return t('adminSupport.closedRequester', { date })
    return t('adminSupport.closedSupport', { date })
  }
  return ''
})

/** Support's replies name who wrote them; only a visitor's message (or a deleted admin) has no author. */
function authorLabel(message: SupportMessage): string {
  if (message.fromSupport) {
    return message.authorName
      ? t('adminSupport.supportAuthor', { name: message.authorName })
      : t('adminSupport.supportFallback')
  }
  return message.authorName ?? t('adminSupport.visitorAuthor')
}

// Reply, solve, attachments.

// Discard a deleted record immediately, but don't change the address while the admin is navigating away.
const removedSelection = ref<number | null>(null)
const clearSelection = watch(removedSelection, (id) => {
  if (id === null) return
  removedSelection.value = null
  if (selectedId.value !== id) return
  preserveErrorOnSelectionChange = true
  void select(null)
})
pauseDuringNavigation(clearSelection)

function reconcileStateDrift(targetId: number, reason: unknown): void {
  // A missing reply still leaves the request and its unsent draft intact.
  const removed = apiErrorStatus(reason) === 404 && !hasServerMessage(reason, SERVER_MESSAGE.REPLY_NOT_FOUND)
  if (removed) {
    clearDraft(targetId)
    replyAttempts.reset(targetId)
    const loaded = queue.data.value
    if (loaded) {
      const items = loaded.requests.items.filter((item) => item.id !== targetId)
      queue.data.value = { ...loaded, requests: { ...loaded.requests, items } }
    }
  }
  void queue.reload()
  if (selectedId.value !== targetId) return
  if (removed) {
    detail.replace(null)
    removedSelection.value = targetId
  } else {
    void detail.reload()
  }
}

// The requester can delete the account, and with it the request, while it is open here.
watch(detail.errorStatus, (status) => {
  const id = selectedId.value
  if (status !== 404 || id === null || (!current.value && !reply.value)) return
  actionFailure.value = { reason: detail.errorReason.value }
  reconcileStateDrift(id, detail.errorReason.value)
})

const lastMessageId = computed(() => current.value?.messages.at(-1)?.id)
/** Marking as solved has a toast of its own, with Undo. */
const ACTION_TOASTS = { reply: 'replyRecorded', publish: 'replyPublished', reopen: 'reopenedToast' } as const

function sendReply(): void {
  const id = selectedId.value
  const body = cleanReply.value
  if (id === null || !body || replyPaused.value) return
  void trackSend(id, changeRequest(id, { action: 'reply', body }))
}

interface ChangeReceipt {
  updated: SupportRequestDetail
  outcome: 'saved' | 'readBack' | 'undelivered'
}

function solvedBySupport({ status, closedBy }: SupportRequestSummary): boolean {
  return status === 'SOLVED' && closedBy === 'SUPPORT'
}

async function submitChange(
  id: number,
  change: RequestChange,
  expectedUpdatedAt: string,
  isStale: () => boolean,
): Promise<ChangeReceipt> {
  if (change.action === 'publish') {
    return { updated: await adminSupportApi.publishReply(id, change.messageId), outcome: 'saved' }
  }
  if (change.action !== 'reply') return updateStatus(id, change.action, expectedUpdatedAt, isStale)

  // The server checks this cursor under lock. A new staff reply follows it directly, even when
  // more messages arrive while the mail server is responding.
  return replyAttempts.send(
    { body: change.body, after: lastMessageId.value, updatedAt: expectedUpdatedAt },
    async (key, { body, after, updatedAt }) => {
      const updated = await adminSupportApi.reply(id, body, key, after, updatedAt)
      const sent = updated.messages.find((message) => message.id > (after ?? 0))
      return { updated, outcome: sent?.deliveryStatus === 'UNCONFIRMED' ? 'undelivered' : 'saved' }
    },
    id,
  )
}

/** True once it is done. A reply that the server has but could not deliver still needs the admin. */
async function changeRequest(targetId: number, change: RequestChange): Promise<boolean> {
  const { action } = change
  const undoVersion = action === 'reopen' ? change.undoVersion : undefined
  const expectedUpdatedAt = undoVersion ?? current.value?.request.updatedAt
  if (!expectedUpdatedAt) return false
  if (pendingActions.has(targetId)) return false
  // Undo names its own version, so it does not wait for the open request or its refresh.
  if (!undoVersion && (actionBusy.value || current.value?.request.id !== targetId)) return false
  const trigger =
    document.activeElement instanceof HTMLElement && detailRef.value?.contains(document.activeElement)
      ? document.activeElement
      : null
  hideToast()
  const version = selectionVersion
  const { session, isStale } = captureSession()
  const sameSelection = () => selectedId.value === targetId && version === selectionVersion
  const refreshCounts = () => notifyDataChanged('progress', session, { current: !isStale() })
  const number = [current.value?.request, ...requests.value].find((request) => request?.id === targetId)?.number
  pendingActions.set(targetId, action)
  preserveErrorOnSelectionChange = false
  if (selectedId.value === targetId || action === 'reopen') actionFailure.value = null
  let changed = false
  try {
    const receipt = await submitChange(targetId, change, expectedUpdatedAt, isStale)
    changed = receipt.outcome !== 'undelivered'
    // The sidebar badge counts outlive this page: they catch up even when the admin has already moved on.
    refreshCounts()
    if (isStale()) return changed
    // A reopened thread may already include messages sent after this receipt.
    if (selectedId.value === targetId && version !== selectionVersion) {
      void detail.reload()
    } else {
      if (selectedId.value === targetId) detail.replace(receipt.updated)
      announce(action, receipt, Boolean(undoVersion))
    }
    void queue.reload()
    // The server may have closed the request automatically while the admin was writing.
    const solved = action === 'solve' && solvedBySupport(receipt.updated.request)
    if (action === 'reply' || solved) clearDraft(targetId)
    if (solved) replyAttempts.reset(targetId)
  } catch (failure) {
    const httpStatus = apiErrorStatus(failure)
    const stateDrift = httpStatus === 400 || httpStatus === 404 || httpStatus === 409
    if (stateDrift || isWriteOutcomeUnknown(failure)) refreshCounts()
    if (isStale()) return changed
    if (sameSelection() || (action === 'reopen' && version === selectionVersion)) {
      actionFailure.value = { reason: failure, fallback: () => t(`adminSupport.${action}Failed`) }
    } else if (number !== undefined) {
      // The request is no longer on screen: name it, or its requester would go on waiting without anyone knowing.
      const reason = resolveApiError(failure, t(`adminSupport.${action}Failed`))
      showToast({ text: t('adminSupport.failedElsewhere', { number, reason }), tone: 'error' })
    }
    if (stateDrift) reconcileStateDrift(targetId, failure)
  } finally {
    pendingActions.delete(targetId)
  }
  if (trigger) {
    await restoreFocusIfDropped(
      () => [trigger, reopenButton.value, replyEditor.value, detailRef.value],
      () => !isStale() && sameSelection(),
      { preventScroll: true },
    )
  }
  return changed
}

/** Says what an action did, by the request's number: the admin may have opened another one while it was sent. */
function announce(action: SupportAction, { updated, outcome }: ChangeReceipt, undo: boolean): void {
  const { id, number, updatedAt } = updated.request
  if (action === 'solve') {
    if (outcome !== 'saved' || !solvedBySupport(updated.request)) return
    showToast(t('adminSupport.solvedToast', { number }), {
      label: t('common.undo'),
      run: () => void changeRequest(id, { action: 'reopen', undoVersion: updatedAt }),
    })
  } else if (selectedId.value !== id && outcome === 'undelivered') {
    // Its status stands under the message, but that request is no longer on screen.
    showToast({ text: t('adminSupport.replyUnconfirmed', { number }), tone: 'error' })
  } else if (!undo) {
    showToast(t(`adminSupport.${ACTION_TOASTS[action]}`, { number }))
  }
}

async function updateStatus(
  id: number,
  action: 'solve' | 'reopen',
  expectedUpdatedAt: string,
  isStale: () => boolean,
): Promise<ChangeReceipt> {
  try {
    const updated =
      action === 'solve'
        ? await adminSupportApi.solve(id, lastMessageId.value, expectedUpdatedAt)
        : await adminSupportApi.reopen(id, expectedUpdatedAt)
    return { updated, outcome: 'saved' }
  } catch (failure) {
    if (!isWriteOutcomeUnknown(failure) || isStale()) throw failure
    const version = selectionVersion
    const latest = await adminSupportApi.get(id).catch((reason: unknown) => {
      throw apiErrorStatus(reason) === 404 ? reason : failure
    })
    if (isStale()) throw failure
    const request = latest.request
    const applied = action === 'solve' ? solvedBySupport(request) : request.status !== 'SOLVED'
    // A readback confirms the status, but another staff member may have made that change.
    if (applied) return { updated: latest, outcome: 'readBack' }

    // A new message may have changed the version without changing the status.
    const previous = current.value?.request
    if (selectedId.value === id && (previous?.status !== request.status || previous.updatedAt !== request.updatedAt)) {
      if (version === selectionVersion) detail.replace(latest)
      else void detail.reload()
      void queue.reload()
    }
    throw failure
  }
}

const openingAttachments = reactive(new Set<number>())

async function openAttachment(messageId: number, event: MouseEvent): Promise<void> {
  if (openingAttachments.has(messageId)) return
  const button = event.currentTarget as HTMLElement
  openingAttachments.add(messageId)
  const { sessionEnded, isStale } = captureSession()
  const version = selectionVersion
  actionFailure.value = null
  try {
    await openFileDownload(() => adminSupportApi.attachment(messageId), 'screenshot', sessionEnded)
  } catch (failure) {
    if (!isStale() && version === selectionVersion)
      actionFailure.value = { reason: failure, fallback: () => t('adminSupport.attachmentFailed') }
  } finally {
    openingAttachments.delete(messageId)
  }
  await restoreFocusIfDropped(
    () => button,
    () => !isStale(),
    { preventScroll: true },
  )
}
</script>
