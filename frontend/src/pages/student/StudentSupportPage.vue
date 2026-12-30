<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.support') }}</h1>
    <AppToast :message="toast" />
    <div class="list-detail">
      <section class="panel support-panel" aria-labelledby="requests-heading">
        <div class="support-heading">
          <h2 id="requests-heading" class="card-title">{{ t('inbox.history') }}</h2>
          <button
            ref="refreshButton"
            class="btn btn-ghost btn-sm support-refresh"
            type="button"
            :disabled="busy"
            @click="refreshAll"
          >
            {{ t('inbox.refresh') }}
          </button>
        </div>
        <!-- While the form is open, Send is the page's main action. -->
        <RouterLink
          class="btn"
          :class="selected ? 'btn-primary' : 'btn-secondary'"
          :to="{ name: 'student-support' }"
          data-testid="new-ticket"
        >
          <IconGlyph name="plus" :size="16" />
          {{ t('inbox.newRequest') }}
        </RouterLink>
        <ResourcePanel
          v-if="list.loading.value || list.error.value"
          :resource="list"
          :loading-title="t('common.loadingTitle')"
          :error-title="t('inbox.loadError')"
        />
        <template v-else-if="items.length">
          <ul class="support-tickets">
            <li v-for="ticket in items" :key="ticket.number">
              <RouterLink
                :to="{ name: 'student-support', query: { request: ticket.number } }"
                :aria-current="ticket.number === selected ? 'true' : undefined"
                class="select-card support-link"
              >
                <span class="field-hint"
                  >#{{ ticket.number }} · {{ formatDate(ticket.createdAt, undefined, locale) }}</span
                >
                <strong>{{ ticket.subject }}</strong>
                <StatusPill :label="statusText(ticket.status)" :tone="tone(ticket.status)" />
              </RouterLink>
            </li>
          </ul>
          <PaginationBar
            :page="displayedPage"
            :total-pages="totalPages"
            :label="t('inbox.history')"
            icon-only
            @update:page="goToPage"
          />
        </template>
        <p v-else class="field-hint">{{ t('inbox.empty') }}</p>
      </section>

      <section v-hold-height="thread.loading.value" class="panel support-panel" :aria-label="t('nav.support')">
        <ResourcePanel
          v-if="!conversation && (thread.loading.value || thread.error.value)"
          :resource="thread"
          :loading-title="t('common.loadingTitle')"
          :error-title="t('inbox.loadError')"
        />
        <template v-else-if="conversation">
          <div class="support-heading">
            <h2 class="card-title" data-testid="ticket-title">
              #{{ conversation.request.number }} · {{ conversation.request.subject }}
            </h2>
            <StatusPill :label="statusText(conversation.request.status)" :tone="tone(conversation.request.status)" />
          </div>
          <!-- A failed update keeps what was read, and the message being written, on the page. -->
          <DataNotice :error="thread.error.value" :error-title="t('inbox.loadError')" @retry="thread.reload" />
          <ol class="support-messages">
            <li v-for="entry in conversation.messages" :key="entry.id" :class="{ 'from-support': entry.fromSupport }">
              <div class="support-heading">
                <strong>{{ t(entry.fromSupport ? 'nav.support' : 'inbox.you') }}</strong>
                <time class="field-hint" :datetime="entry.createdAt">{{
                  formatDateTime(entry.createdAt, locale)
                }}</time>
              </div>
              <p>{{ entry.body }}</p>
              <button
                v-if="entry.hasScreenshot"
                class="btn btn-secondary btn-sm"
                type="button"
                :disabled="opening.has(entry.id)"
                :aria-busy="opening.has(entry.id)"
                data-testid="ticket-screenshot"
                @click="openScreenshot(entry.id, $event)"
              >
                {{ t('inbox.openScreenshot') }}
              </button>
              <p v-if="screenshotError === entry.id" class="field-error" role="alert">
                {{ t('inbox.screenshotError') }}
              </p>
            </li>
          </ol>
          <p v-if="solved" class="field-hint">{{ t('inbox.closed') }}</p>
          <p v-else-if="conversation.request.closesAt" class="field-hint">
            {{ t('inbox.deadline', { time: formatDateTime(conversation.request.closesAt, locale) }) }}
          </p>
        </template>
        <template v-else-if="!selected">
          <h2 class="card-title">{{ t('inbox.newRequest') }}</h2>
          <p class="field-hint">
            {{ t('inbox.intro') }}
            <RouterLink class="btn btn-link" :to="{ name: 'help' }" data-testid="support-help">{{
              t('inbox.helpLink')
            }}</RouterLink>
          </p>
        </template>
        <form v-show="!selected || (conversation && !solved)" class="form-grid" @submit.prevent="submit">
          <p class="row-list-meta">
            {{ privacyText.support }} <RouterLink to="/privacy">{{ routeTitle({ name: 'privacy' }) }}</RouterLink>
          </p>
          <fieldset v-show="!selected" class="form-grid" :disabled="!!selected || sending">
            <div class="field">
              <label for="ticket-topic" class="field-label">
                {{ t('inbox.topic') }}<span class="required-mark" aria-hidden="true">*</span>
              </label>
              <select id="ticket-topic" v-model="topic" class="select" required>
                <option v-for="option in SUPPORT_TOPICS" :key="option" :value="option">
                  {{ t(SUPPORT_TOPIC_KEYS[option]) }}
                </option>
              </select>
            </div>
            <div class="field">
              <label for="ticket-subject" class="field-label">
                {{ t('inbox.subject') }}<span class="required-mark" aria-hidden="true">*</span>
              </label>
              <input id="ticket-subject" v-model="subject" class="input" required maxlength="150" />
            </div>
          </fieldset>
          <div class="field">
            <label for="ticket-body" class="field-label">
              {{ t('inbox.message') }}<span class="required-mark" aria-hidden="true">*</span>
            </label>
            <textarea
              id="ticket-body"
              ref="messageField"
              v-model="body"
              class="textarea"
              required
              rows="5"
              maxlength="4000"
              :readonly="sending"
              aria-describedby="ticket-privacy"
            />
          </div>
          <div class="field">
            <label id="ticket-file-label" for="ticket-file" class="field-label">{{
              screenshotMax === undefined
                ? t('inbox.screenshot')
                : t('inbox.screenshotLimit', { max: formatFileSize(screenshotMax, locale) })
            }}</label>
            <div class="file-field-row">
              <FileField
                id="ticket-file"
                ref="upload"
                labelled-by="ticket-file-label"
                :file-label="screenshot?.name"
                :accept="uploadAccept('image')"
                :disabled="sending"
                :invalid="!!fileError"
                :aria-describedby="fileError ? 'ticket-file-error' : undefined"
                @change="updateScreenshot()"
              />
              <button
                v-if="screenshot"
                type="button"
                class="btn btn-ghost btn-icon btn-sm"
                :aria-label="t('inbox.removeScreenshot')"
                :title="t('inbox.removeScreenshot')"
                :disabled="sending"
                data-testid="ticket-file-remove"
                @click="removeScreenshot"
              >
                <IconGlyph name="close" :size="16" />
              </button>
            </div>
            <p v-if="fileError" id="ticket-file-error" class="field-error" role="alert">{{ fileError }}</p>
          </div>
          <p id="ticket-privacy" class="field-hint">{{ t('inbox.privacy') }}</p>
          <div class="form-actions">
            <button
              v-if="conversation && !solved"
              type="button"
              class="btn btn-secondary"
              data-testid="ticket-close"
              :disabled="busy || !canReply"
              @click="confirming = true"
            >
              {{ t('inbox.close') }}
            </button>
            <button
              type="submit"
              class="btn btn-primary"
              data-testid="ticket-send"
              :disabled="sending || !cleanBody || (selected ? !canReply : !cleanSubject)"
              :aria-busy="sending"
            >
              {{ t(sending ? 'common.sending' : selected ? 'inbox.followUp' : 'inbox.send') }}
            </button>
          </div>
        </form>
        <div v-if="solved && cleanBody" class="field">
          <label class="field-label" for="ticket-draft">{{ t('inbox.savedDraft') }}</label>
          <textarea id="ticket-draft" rows="4" class="textarea" :value="body" readonly />
        </div>
        <ConfirmDialog
          :open="confirming"
          :title="t('inbox.closeTitle', { number: selected })"
          :message="t('inbox.closeHint')"
          :confirm-label="t('inbox.close')"
          :busy="sending"
          @cancel="confirming = false"
          @confirm="closeRequest"
        />
        <p v-if="error" class="field-error" role="alert">{{ error }}</p>
      </section>
    </div>
    <ConfirmDialog v-bind="leaveDialog" :message="t('opsLabels.leaveDrafts')" />
  </div>
</template>

<script setup lang="ts">
import { routeTitle } from '@/router/pageTitle'
import { privacyText } from '@/api/privacy'
import { computed, reactive, ref, shallowReactive, shallowRef, useTemplateRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { supportApi } from '@/api/ops'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import FileField from '@/components/common/FileField.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageActive, usePageNavigation } from '@/composables/usePageNavigation'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { useRecordDrafts } from '@/composables/useRecordDrafts'
import {
  useDeferredReload,
  useRecordById,
  useRequestFailure,
  useResource,
  useServerPage,
} from '@/composables/useResource'
import { useRecordGuard, useStaleGuard } from '@/composables/useStaleGuard'
import { useSupportSync } from '@/composables/useSupportSync'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import { studentSupportMessages } from '@/plugins/studentSupportMessages'
import type { LearnerConversation, SupportStatus, SupportTopic } from '@/types/ops'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { openFileDownload } from '@/utils/download'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { formatDate, formatDateTime, formatFileSize, formatOversize } from '@/utils/format'
import { vHoldHeight } from '@/utils/holdHeight'
import { QUEUE_STATUS_KEYS, SUPPORT_TOPICS, SUPPORT_TOPIC_KEYS } from '@/utils/opsLabels'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { uploadAccept, uploadFileIssue } from '@/utils/uploadFormat'

const { t, locale } = useLocalMessages({ inbox: studentSupportMessages, opsLabels: opsLabelMessages })
const route = useRoute()
const active = usePageActive()
const { toast, showToast, openPage } = usePageNavigation()
const { session, isStale } = useStaleGuard().captureSession()
const page = ref(0)
const list = useResource(() => supportApi.list(page.value))
const { items, displayedPage, totalPages, goToPage } = useServerPage(list, page)
const selected = computed(() => parseRecordId(route.query.request))
const thread = useRecordById(selected, supportApi.get)
const conversation = thread.data
const topic = ref<SupportTopic>('ACCOUNT')
const subject = ref('')
const cleanSubject = computed(() => formText(subject.value).replace(/\s+/gu, ' '))
const upload = useTemplateRef<InstanceType<typeof FileField>>('upload')
/** The chosen screenshots, like the messages written with them: one per request, so none is sent with another. */
const screenshots = shallowReactive(new Map<number, File>())
// Key zero belongs to the new request form.
const draftKey = computed(() => selected.value ?? 0)
const screenshot = computed(() => screenshots.get(draftKey.value) ?? null)
const {
  draft: body,
  cleanDraft: cleanBody,
  clearDraft,
  leaveDialog,
  trackSend,
} = useRecordDrafts(
  'student-support',
  () => draftKey.value,
  () => Boolean(cleanSubject.value) || screenshots.size > 0,
)
const creation = retryableSubmission()
const { settings, reload: reloadSettings } = usePublicPlatformSettings()
const screenshotMax = computed(() => settings.value?.supportScreenshotMaxBytes)
/** A file the server would refuse is not kept, so the message written with it can still be sent. */
const refusedFile = shallowRef<{ size: number; tooLarge: boolean } | null>(null)
const fileError = computed(() => {
  const file = refusedFile.value
  if (!file) return null
  if (!file.tooLarge) return t('inbox.screenshotRefused')
  // Only a limit that is known can be exceeded.
  const max = screenshotMax.value!
  return t('inbox.screenshotTooLarge', {
    size: formatOversize(file.size, max, locale.value),
    max: formatFileSize(max, locale.value),
  })
})
function updateScreenshot(file = upload.value?.input?.files?.[0]) {
  const issue = file ? uploadFileIssue(file, 'image', screenshotMax.value) : null
  refusedFile.value = file && issue ? { size: file.size, tooLarge: issue === 'fileTooLarge' } : null
  if (issue && upload.value?.input) upload.value.input.value = ''
  keepScreenshot(issue ? undefined : file)
}
/** Another file is another message, even with the same words. */
function keepScreenshot(file?: File) {
  if (file) screenshots.set(draftKey.value, file)
  else screenshots.delete(draftKey.value)
  if (selected.value) followUps.reset(selected.value)
  else creation.reset()
}
/** The native field holds one file only: it is emptied, and the label goes on naming the file of the open form. */
function emptyFileField() {
  if (upload.value?.input) upload.value.input.value = ''
  refusedFile.value = null
}
/** The field goes on with the focus of the button, which goes with the file. */
function removeScreenshot() {
  emptyFileField()
  keepScreenshot()
  upload.value?.input?.focus({ preventScroll: true })
}
const closure = retryableSubmission()
const confirming = ref(false)
const lastMessageId = computed(() => conversation.value?.messages.at(-1)?.id)
const solved = computed(() => conversation.value?.request.status === 'SOLVED')
/** Until the request is closed the learner can add to it, waiting or answered, or close it, from its latest version. */
const canReply = computed(() => !solved.value && !!lastMessageId.value && !thread.pending.value && !thread.error.value)
const followUps = retryableSubmission<{ body: string; after: number; updatedAt: string }>('session', {
  keyOf: (request) => request.body,
  resetOnError: (reason) => apiErrorStatus(reason) === 409,
})
const sending = ref(false)
const opening = reactive(new Set<number>())
const screenshotError = ref<number | null>(null)
const busy = computed(() => sending.value || list.pending.value || thread.pending.value)
const refreshButton = useTemplateRef<HTMLButtonElement>('refreshButton')
const messageField = useTemplateRef<HTMLTextAreaElement>('messageField')
/**
 * Where the focus goes on after a button that was disabled while it worked: once everything is read, because a new
 * request first has to open.
 */
let nextFocus: (() => HTMLElement | null) | null = null
watch(
  busy,
  (isBusy) => {
    if (isBusy || !nextFocus) return
    void restoreFocusIfDropped(nextFocus, () => active.value, { preventScroll: true })
    nextFocus = null
  },
  { flush: 'post' },
)
const changingRequest = computed(() => sending.value || confirming.value)
const refreshList = useDeferredReload(list, changingRequest)
// Pin the version being answered even if typing or file selection starts during a background read.
const refreshThread = useDeferredReload(
  thread,
  computed(() => changingRequest.value || Boolean(cleanBody.value || screenshot.value)),
)
onDataChange(['support', 'resume'], () => {
  refreshList()
  if (selected.value) refreshThread()
})
const failureText = (reason: unknown, fallback?: string) =>
  isWriteOutcomeUnknown(reason) ? (fallback ?? t('inbox.sendUnconfirmed')) : resolveApiError(reason)
const { failure, error } = useRequestFailure(failureText)
const guardSelection = useRecordGuard(selected, () => {
  emptyFileField()
  screenshotError.value = null
  confirming.value = false
  failure.value = null
})
// A read can confirm a lost close response. Closing again after a staff reopen is a new operation.
watch(conversation, (current) => {
  if (current?.request.status !== 'SOLVED') return
  closure.reset(current.request.number)
  // A closed request takes no file, and its form no longer shows the one chosen for it. A typed message stays to copy.
  if (screenshots.delete(current.request.number)) followUps.reset(current.request.number)
  emptyFileField()
  // The page says that the request is closed, which is why a message to it was refused.
  failure.value = null
})
useSupportSync({
  listed: () => items.value.find((ticket) => ticket.number === selected.value),
  opened: () => conversation.value?.request,
  writing: sending,
  reloadList: list.reload,
  refreshThread,
})

function tone(status: SupportStatus) {
  return status === 'SOLVED' ? 'neutral' : status === 'ANSWERED' ? 'success' : 'info'
}
function statusText(status: SupportStatus) {
  return t(status === 'OPEN' ? 'inbox.waiting' : QUEUE_STATUS_KEYS[status])
}

function refreshAll() {
  failure.value = null
  nextFocus = () => refreshButton.value
  void list.reload()
  if (selected.value) void thread.reload()
}

async function openScreenshot(messageId: number, event: MouseEvent) {
  const target = selected.value
  if (isStale() || !target || opening.has(messageId)) return
  const button = event.currentTarget as HTMLElement
  const current = guardSelection()
  opening.add(messageId)
  screenshotError.value = null
  try {
    await openFileDownload(
      () => supportApi.screenshot(target, messageId),
      'screenshot',
      () => !current(),
    )
  } catch {
    if (current()) screenshotError.value = messageId
  } finally {
    opening.delete(messageId)
  }
  await restoreFocusIfDropped(() => button, current, { preventScroll: true })
}

function applyReceipt(updated: LearnerConversation, current: () => boolean) {
  if (selected.value !== updated.request.number) return
  if (current()) thread.replace(updated)
  else void thread.reload()
}

/** The list and unread count follow the write even if the learner opens another ticket before it settles. */
function captureInboxWrite(target: number | null) {
  const current = guardSelection()
  function refreshInbox() {
    notifyDataChanged('support', session, { current: !isStale(), notificationsChanged: target !== null })
    if (!isStale()) void list.reload()
  }
  return { current, refreshInbox }
}

async function closeRequest() {
  const target = selected.value
  const messageId = lastMessageId.value
  const version = conversation.value?.request.updatedAt
  if (isStale() || !target || !messageId || !version || !canReply.value || busy.value) return
  const { current, refreshInbox } = captureInboxWrite(target)
  sending.value = true
  failure.value = null
  try {
    const updated = await closure.send(
      [messageId, version],
      (id) => supportApi.solve(target, messageId, id, version),
      target,
    )
    refreshInbox()
    if (!isStale()) applyReceipt(updated, current)
  } catch (reason) {
    if (apiErrorStatus(reason) === 409 || isWriteOutcomeUnknown(reason)) {
      refreshInbox()
      if (isStale() || selected.value !== target) return
      await thread.reload()
      if (solved.value) return
    }
    if (current()) failure.value = { reason, fallback: () => t('inbox.closeError') }
  } finally {
    if (!isStale()) {
      confirming.value = false
      sending.value = false
    }
  }
}

function submitMessage(target: number | null, message: string, file: File | null) {
  if (target === null) {
    const payload = { topic: topic.value, subject: cleanSubject.value, message, screenshot: file }
    return creation.send(payload, (id) => supportApi.create(payload, id))
  }
  const after = lastMessageId.value
  const updatedAt = conversation.value?.request.updatedAt
  if (!after || !updatedAt) return null
  return followUps.send(
    { body: message, after, updatedAt },
    (id, original) =>
      supportApi.followUp(target, { body: original.body, screenshot: file }, original.after, id, original.updatedAt),
    target,
  )
}

const submit = () => trackSend(draftKey.value, send())

/** False when the message is still to be sent. */
async function send(): Promise<boolean> {
  const target = selected.value
  const message = cleanBody.value
  if (isStale() || sending.value || !message || (target ? !canReply.value : !cleanSubject.value)) return false
  const { current, refreshInbox } = captureInboxWrite(target)
  sending.value = true
  nextFocus = () => messageField.value
  failure.value = null
  try {
    const file = screenshot.value
    if (file && screenshotMax.value === undefined) {
      await reloadSettings()
      if (!current()) return false
    }
    // The limit may have arrived after the learner chose this file, even on another request.
    if (file && uploadFileIssue(file, 'image', screenshotMax.value)) {
      updateScreenshot(file)
      return false
    }
    const receipt = await submitMessage(target, message, file)
    if (!receipt) return false
    if (target === null && !isStale()) page.value = 0
    refreshInbox()
    if (isStale()) return true

    const key = target ?? 0
    clearDraft(key)
    screenshots.delete(key)
    if (current()) emptyFileField()
    if ('request' in receipt) {
      applyReceipt(receipt, current)
      showToast(t('inbox.followUpSent'))
    } else {
      subject.value = ''
      showToast(t('inbox.requestSent', { number: receipt.number }))
      if (active.value && current()) openPage({ name: 'student-support', query: { request: receipt.number } })
    }
    return true
  } catch (reason) {
    const conflict = target !== null && apiErrorStatus(reason) === 409
    if (conflict || isWriteOutcomeUnknown(reason)) refreshInbox()
    if (isStale()) return false
    if (selected.value !== target) {
      // The form is no longer on screen: say which message did not go out, and that it waits there.
      showToast({
        text: t('inbox.notSent', {
          request: target ? '#' + target : t('inbox.newRequest'),
          reason: failureText(reason),
        }),
        tone: 'error',
      })
      return false
    }
    failure.value = { reason }
    if (conflict) void thread.reload()
    return false
  } finally {
    if (!isStale()) sending.value = false
  }
}
</script>

<style scoped>
.support-panel {
  display: grid;
  align-content: start;
  gap: var(--space-4);
  overflow-wrap: anywhere;
}
/* As high as the head with Refresh beside it, so the two titles share a line. */
.support-panel > .support-heading,
.support-panel > .card-title {
  min-height: var(--control-height-sm);
}
.support-panel > .card-title {
  align-content: center;
}
.support-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
}
/* A quiet action: its words, not its hover fill, end on the card's padding. */
.support-refresh {
  max-width: none;
  margin-inline-end: calc(-1 * var(--space-2) - 1px);
}
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}
.support-tickets,
.support-messages {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
.support-link {
  gap: var(--space-1-5);
  justify-items: start;
}
.support-messages li {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  box-shadow: inset 0 0 0 1px var(--border-default);
}
.support-messages .from-support {
  background: var(--surface-sunken);
  box-shadow: none;
}
.support-messages p {
  white-space: pre-wrap;
  margin: var(--space-2) 0 0;
}
.support-messages button {
  margin-top: var(--space-2);
}
@media (forced-colors: active) {
  .support-messages li {
    border: 1px solid CanvasText;
  }
}
</style>
