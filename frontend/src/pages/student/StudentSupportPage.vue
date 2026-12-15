<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.support') }}</h1>
    <AppToast :message="toast" />
    <div class="support-layout">
      <section class="panel support-panel" aria-labelledby="requests-heading">
        <div class="support-heading">
          <h2 id="requests-heading" class="card-title">{{ t('inbox.history') }}</h2>
          <button class="btn btn-secondary btn-sm" type="button" :disabled="busy" @click="refresh">
            {{ t('inbox.refresh') }}
          </button>
        </div>
        <RouterLink class="btn btn-primary" :to="{ name: 'student-support' }" data-testid="new-ticket">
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
                class="support-link"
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

      <section class="panel support-panel" :aria-label="t('nav.support')">
        <ResourcePanel
          v-if="selected && (thread.loading.value || thread.error.value)"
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
          <ol class="support-messages">
            <li v-for="entry in conversation.messages" :key="entry.id" :class="{ 'from-support': entry.fromSupport }">
              <div class="support-heading">
                <strong>{{ t(entry.fromSupport ? 'nav.support' : 'inbox.you') }}</strong>
                <time class="field-hint" :datetime="entry.createdAt">{{
                  formatDateTime(entry.createdAt, locale)
                }}</time>
              </div>
              <p>{{ entry.body }}</p>
            </li>
          </ol>
          <p v-if="conversation.request.status === 'SOLVED'" class="field-hint">{{ t('inbox.closed') }}</p>
          <p v-else-if="conversation.request.closesAt" class="field-hint">
            {{ t('inbox.deadline', { time: formatDateTime(conversation.request.closesAt, locale) }) }}
          </p>
        </template>
        <template v-else-if="!selected">
          <h2 class="card-title">{{ t('inbox.newRequest') }}</h2>
          <p class="field-hint">{{ t('inbox.intro') }}</p>
        </template>
        <form
          v-show="!selected || conversation?.request.status === 'ANSWERED'"
          class="form-grid"
          @submit.prevent="submit"
        >
          <fieldset v-show="!selected" class="form-grid" :disabled="!!selected || sending">
            <div class="field">
              <label for="ticket-topic" class="field-label">{{ t('inbox.topic') }}</label>
              <select id="ticket-topic" v-model="topic" class="select">
                <option v-for="option in SUPPORT_TOPICS" :key="option" :value="option">
                  {{ t(SUPPORT_TOPIC_KEYS[option]) }}
                </option>
              </select>
            </div>
            <div class="field">
              <label for="ticket-subject" class="field-label">{{ t('inbox.subject') }}</label>
              <input id="ticket-subject" v-model="subject" class="input" required maxlength="150" />
            </div>
          </fieldset>
          <div class="field">
            <label for="ticket-body" class="field-label">{{ t('inbox.message') }}</label>
            <textarea
              id="ticket-body"
              v-model="body"
              class="textarea"
              required
              rows="5"
              maxlength="4000"
              :readonly="sending"
              aria-describedby="ticket-privacy"
            />
          </div>
          <div v-show="!selected" class="field">
            <label for="ticket-file" class="field-label">{{ t('inbox.screenshot') }}</label>
            <input
              id="ticket-file"
              ref="upload"
              class="input"
              type="file"
              accept="image/png,image/jpeg"
              :disabled="sending || !!selected"
              @change="creation.reset()"
            />
          </div>
          <p id="ticket-privacy" class="field-hint">{{ t('inbox.privacy') }}</p>
          <div class="form-actions">
            <button
              type="submit"
              class="btn btn-primary"
              data-testid="ticket-send"
              :disabled="sending || !body.trim() || (selected ? !canReply : !subject.trim())"
            >
              {{ t(sending ? 'common.sending' : selected ? 'inbox.followUp' : 'inbox.send') }}
            </button>
          </div>
        </form>
        <div v-if="conversation && conversation.request.status !== 'ANSWERED' && body.trim()" class="field">
          <label class="field-label" for="ticket-draft">{{ t('inbox.savedDraft') }}</label>
          <textarea id="ticket-draft" rows="4" class="textarea" :value="body" readonly />
        </div>
        <div v-if="canClose" class="form-actions">
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            data-testid="ticket-close"
            :disabled="busy"
            @click="confirming = true"
          >
            {{ t('inbox.close') }}
          </button>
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
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, useTemplateRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { supportApi } from '@/api/ops'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageActive, usePageNavigation } from '@/composables/usePageNavigation'
import { useRecordById, useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import { studentSupportMessages } from '@/plugins/studentSupportMessages'
import type { SupportStatus, SupportTopic } from '@/types/ops'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { formatDate, formatDateTime } from '@/utils/format'
import { QUEUE_STATUS_KEYS, SUPPORT_TOPICS, SUPPORT_TOPIC_KEYS } from '@/utils/opsLabels'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'

const { t, locale } = useLocalMessages({ inbox: studentSupportMessages, opsLabels: opsLabelMessages })
const route = useRoute()
const active = usePageActive()
const { toast, showToast, openPage } = usePageNavigation()
const { guardRequest } = useStaleGuard()
const page = ref(0)
const list = useResource(() => supportApi.list(page.value))
const { items, displayedPage, totalPages, goToPage } = useServerPage(list, page, { stepBackFromEmpty: true })
const selected = computed(() => parseRecordId(route.query.request))
const thread = useRecordById(selected, supportApi.get)
const conversation = thread.data
const topic = ref<SupportTopic>('ACCOUNT')
const subject = ref('')
const upload = useTemplateRef<HTMLInputElement>('upload')
// Drafts are private to this mounted page. Key zero belongs to the new request form.
const drafts = reactive(new Map<number, string>())
const body = computed({
  get: () => drafts.get(selected.value ?? 0) ?? '',
  set: (value: string) => drafts.set(selected.value ?? 0, value),
})
const creation = retryableSubmission()
const closure = retryableSubmission()
const confirming = ref(false)
const lastMessageId = computed(() => conversation.value?.messages.at(-1)?.id)
const readable = computed(() => !thread.pending.value && !thread.error.value && !!lastMessageId.value)
const canReply = computed(() => readable.value && conversation.value?.request.status === 'ANSWERED')
const canClose = computed(() => readable.value && conversation.value?.request.status !== 'SOLVED')
const followUps = retryableSubmission()
const sending = ref(false)
const busy = computed(() => sending.value || list.pending.value || thread.pending.value)
const { failure, error } = useRequestFailure((reason, fallback) =>
  isWriteOutcomeUnknown(reason) ? (fallback ?? t('inbox.retry')) : resolveApiError(reason),
)
watch(selected, () => {
  confirming.value = false
  failure.value = null
})
// A read can confirm a lost close response. Closing again after a staff reopen is a new operation.
watch(conversation, (current) => {
  if (current?.request.status === 'SOLVED') closure.reset(current.request.number)
})

function tone(status: SupportStatus) {
  return status === 'SOLVED' ? 'neutral' : status === 'ANSWERED' ? 'success' : 'info'
}
function statusText(status: SupportStatus) {
  return t(status === 'OPEN' ? 'inbox.waiting' : QUEUE_STATUS_KEYS[status])
}

function refresh() {
  void list.reload()
  if (selected.value) void thread.reload()
}

async function closeRequest() {
  const target = selected.value
  const messageId = lastMessageId.value
  if (!target || !messageId || !canClose.value || busy.value) return
  const stale = guardRequest()
  sending.value = true
  failure.value = null
  try {
    const updated = await closure.send(messageId, (id) => supportApi.solve(target, messageId, id), target)
    if (stale()) return
    if (selected.value === target) thread.replace(updated)
    void list.reload()
  } catch (reason) {
    if (stale() || selected.value !== target) return
    if (apiErrorStatus(reason) === 409 || isWriteOutcomeUnknown(reason)) {
      void list.reload()
      await thread.reload()
      if (stale() || selected.value !== target || conversation.value?.request.status === 'SOLVED') return
    }
    failure.value = { reason, fallback: () => t('inbox.closeError') }
  } finally {
    if (!stale()) {
      confirming.value = false
      sending.value = false
    }
  }
}

async function submit() {
  const target = selected.value
  const message = body.value.trim()
  if (sending.value || !message || (target ? !canReply.value : !subject.value.trim())) return
  const stale = guardRequest()
  sending.value = true
  failure.value = null
  try {
    if (target) {
      const messageId = lastMessageId.value
      if (!messageId) return
      const updated = await followUps.send(message, (id) => supportApi.followUp(target, message, messageId, id), target)
      if (stale()) return
      drafts.delete(target)
      if (selected.value === target) thread.replace(updated)
      showToast(t('inbox.sent'))
    } else {
      const payload = {
        topic: topic.value,
        subject: subject.value.trim(),
        message,
        screenshot: upload.value?.files?.[0] ?? null,
      }
      const result = await creation.send(payload, (id) => supportApi.create(payload, id))
      if (stale()) return
      drafts.delete(0)
      subject.value = ''
      if (upload.value) upload.value.value = ''
      page.value = 0
      showToast(t('inbox.received', { number: result.number }))
      if (active.value && !selected.value) openPage({ name: 'student-support', query: { request: result.number } })
    }
    void list.reload()
  } catch (reason) {
    if (stale() || selected.value !== target) return
    failure.value = { reason }
    if (target && apiErrorStatus(reason) === 409) refresh()
  } finally {
    if (!stale()) sending.value = false
  }
}
</script>

<style scoped>
.support-layout {
  display: grid;
  grid-template-columns: minmax(280px, 1fr) minmax(0, 2fr);
  gap: var(--space-5);
  align-items: start;
}
.support-panel,
.support-tickets,
.support-messages,
.support-link {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
  overflow-wrap: anywhere;
}
.support-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.support-tickets,
.support-messages,
fieldset {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 0;
  min-width: 0;
}
.support-tickets,
.support-link {
  gap: var(--space-2);
}
.support-link,
.support-messages li {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: var(--space-3);
  color: inherit;
  text-decoration: none;
  justify-items: start;
}
.support-link:hover,
.support-messages .from-support {
  background: var(--surface-sunken);
}
.support-link[aria-current] {
  background: var(--surface-hover);
  border-color: var(--color-primary-500);
}
.support-messages p {
  white-space: pre-wrap;
  margin: var(--space-2) 0 0;
}
</style>
