<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('adminAi.reportsTitle') }}</h1>
    <AdminAiTabs />
    <DataNotice :error="decisionError" />
    <DataNotice
      v-if="reportsResource.data.value"
      :error="reportsResource.error.value"
      :error-title="t('adminAi.reportsError')"
      @retry="refreshQueue"
    />

    <ResourcePanel
      v-if="!reportsResource.data.value"
      heading-tag="h2"
      spacious
      :resource="reportsResource"
      :loading-title="t('adminAi.reportsLoading')"
      :loading-message="t('adminAi.reportsLoadingHint')"
      :error-title="t('adminAi.reportsError')"
    />
    <div v-else-if="!items.length && selectedId === null" class="panel">
      <StatePanel
        heading-tag="h2"
        tone="empty"
        icon="check"
        spacious
        :title="t('adminAi.noReports')"
        :message="t('adminAi.noReportsHint')"
      />
    </div>
    <div v-else class="list-detail">
      <section class="panel admin-list" :aria-labelledby="`${baseId}-list`">
        <header class="admin-list-head">
          <h2 :id="`${baseId}-list`" class="card-title">{{ t('adminAi.reports') }}</h2>
          <p class="admin-meta">{{ t('adminAi.openFirst') }}</p>
        </header>
        <template v-if="items.length">
          <ul class="admin-select-list">
            <li v-for="report in items" :key="report.id">
              <button
                class="select-card"
                type="button"
                :aria-current="report.id === selected?.id ? 'true' : undefined"
                :data-testid="`admin-ai-report-${report.id}`"
                @click="select(report.id, { userInitiated: true })"
              >
                <span class="admin-select-row">
                  <strong class="admin-select-title">{{ t(AI_REPORT_REASON_KEYS[report.reasonCategory]) }}</strong>
                  <StatusPill :label="t(AI_REPORT_STATUS_KEYS[report.status])" :tone="adminReportTone(report.status)" />
                </span>
                <span class="admin-meta"
                  >{{ aiFeatureLabel(t, report.featureKey) }} · {{ accountName(t, report.studentName) }}</span
                >
                <span class="admin-meta">{{ formatDateTime(report.createdAt) }}</span>
              </button>
            </li>
          </ul>
          <PaginationBar
            icon-only
            :page="displayedPage"
            :total-pages="totalPages"
            :label="t('adminAi.reports')"
            @update:page="goToReportPage"
          />
        </template>
        <StatePanel
          v-else
          heading-tag="h3"
          tone="empty"
          icon="check"
          :title="t('adminAi.noReports')"
          :message="t('adminAi.noReportsHint')"
        />
      </section>

      <div class="admin-detail-slot">
        <section
          v-if="selected"
          ref="detailPanel"
          class="panel admin-detail"
          tabindex="-1"
          :aria-labelledby="`${baseId}-detail`"
          data-testid="admin-ai-report-detail"
        >
          <header class="admin-detail-head">
            <div class="admin-detail-heading">
              <h2 :id="`${baseId}-detail`" class="admin-detail-title">
                {{ t(AI_REPORT_REASON_KEYS[selected.reasonCategory]) }}
              </h2>
              <p class="admin-meta">
                #{{ selected.id }} · {{ t('adminAi.reportedAt', { time: formatDateTime(selected.createdAt) }) }}
              </p>
            </div>
            <StatusPill :label="t(AI_REPORT_STATUS_KEYS[selected.status])" :tone="adminReportTone(selected.status)" />
          </header>

          <DataNotice
            v-if="offPageId !== null"
            :error="detail.error.value"
            :error-title="t('adminAi.reportsError')"
            @retry="detail.reload"
          />
          <dl class="kv-list admin-ai-facts">
            <dt>{{ t('roles.STUDENT') }}</dt>
            <dd v-if="selected.studentDeleted">{{ t('common.deletedAccount') }}</dd>
            <dd v-else>{{ selected.studentName }} · {{ selected.studentEmail }}</dd>
            <dt>{{ t('adminAi.feature') }}</dt>
            <dd>{{ aiFeatureLabel(t, selected.featureKey) }}</dd>
          </dl>

          <section class="admin-ai-exchange" :aria-label="t('adminAi.exchangeLabel')">
            <div class="admin-ai-said admin-ruled">
              <h3 class="admin-meta">{{ t(snapshotLabels.prompt) }}</h3>
              <p class="is-strong">
                {{
                  reportPrompt(selected) ||
                  t(selected.studentDeleted ? 'adminAi.removedWithAccount' : 'adminAi.notAttached')
                }}
              </p>
            </div>
            <div class="admin-ai-said admin-ruled">
              <h3 class="admin-meta">{{ t(snapshotLabels.answer) }}</h3>
              <p>{{ reportAnswer(selected) || t('adminAi.notAttached') }}</p>
            </div>
            <div v-if="selected.description" class="admin-ai-said admin-ruled">
              <h3 class="admin-meta">{{ t('adminAi.studentNote') }}</h3>
              <p>{{ selected.description }}</p>
            </div>
          </section>

          <form v-if="selected.status === 'PENDING_REVIEW'" class="form-grid admin-ruled" @submit.prevent>
            <div class="field">
              <label class="field-label" :for="`${baseId}-note`">
                {{ noteLabel }}<span class="required-mark" aria-hidden="true">*</span>
              </label>
              <textarea
                :id="`${baseId}-note`"
                ref="noteField"
                v-model="note"
                class="textarea"
                rows="4"
                required
                :disabled="isDecidingSelected"
                :maxlength="MAX_NOTE"
                :placeholder="t('adminAi.notePlaceholder')"
                :aria-describedby="noteError ? `${baseId}-note-error ${baseId}-note-hint` : `${baseId}-note-hint`"
                :aria-invalid="noteError ? 'true' : undefined"
                @blur="validateNote"
              />
              <p :id="`${baseId}-note-hint`" class="field-hint">
                {{
                  selected.studentDeleted
                    ? t('adminAi.noteHintDeleted')
                    : t('adminAi.noteHint', { name: selected.studentName })
                }}
              </p>
              <p v-if="noteError" :id="`${baseId}-note-error`" class="field-error" role="alert">{{ noteError }}</p>
            </div>
            <div class="form-actions admin-ai-decision">
              <p class="admin-meta">{{ t('adminAi.decisionHint') }}</p>
              <!-- A press on a decision leaves focus in the note: its check on blur would move these buttons mid-click. -->
              <div class="btn-group">
                <button
                  class="btn btn-secondary"
                  type="button"
                  :disabled="isDecidingSelected || Boolean(noteError)"
                  :aria-busy="selectedDecision === 'DISMISSED'"
                  @mousedown.prevent
                  @click="decide('DISMISSED')"
                >
                  <IconGlyph name="close" :size="16" />
                  <span>{{ t('adminAi.dismiss') }}</span>
                </button>
                <button
                  class="btn btn-primary"
                  type="button"
                  :disabled="isDecidingSelected || Boolean(noteError)"
                  :aria-busy="selectedDecision === 'RESOLVED'"
                  @mousedown.prevent
                  @click="decide('RESOLVED')"
                >
                  <IconGlyph name="check" :size="16" />
                  <span>{{ t('adminAi.resolve') }}</span>
                </button>
              </div>
            </div>
          </form>
          <section v-else class="admin-ai-said admin-ruled" :aria-labelledby="`${baseId}-decided`">
            <h3 :id="`${baseId}-decided`" class="admin-meta">{{ noteLabel }}</h3>
            <p v-if="selected.reviewerNote">{{ selected.reviewerNote }}</p>
            <p class="admin-meta">{{ decisionLine }}</p>
            <div v-if="cleanNote" class="field">
              <label :for="`${baseId}-draft`" class="field-label">{{ t('opsLabels.unsentDraft') }}</label>
              <textarea :id="`${baseId}-draft`" class="textarea" readonly rows="3" :value="note" />
            </div>
          </section>
        </section>
        <ResourcePanel
          v-else-if="offPageId !== null && (detail.loading.value || detail.error.value)"
          class="panel"
          heading-tag="h2"
          :resource="detail"
          :loading-title="t('adminAi.reportsLoading')"
          :loading-message="t('adminAi.reportsLoadingHint')"
          :error-title="t('adminAi.reportsError')"
        />
      </div>
    </div>
    <AppToast :message="toast" />
    <ConfirmDialog v-bind="leaveDialog" :message="t('opsLabels.leaveDrafts')" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { adminAiApi } from '@/api/ai'
import { adminReportTone, aiFeatureLabel } from '@/components/admin/adminDisplay'
import AdminAiTabs from '@/components/admin/AdminAiTabs.vue'
import { focusRecordPanel } from '@/components/admin/useSelectedRecord'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { pauseDuringNavigation, useQuerySync } from '@/composables/usePageNavigation'
import { useRecordDrafts } from '@/composables/useRecordDrafts'
import { usePageFilters, useRecordById, useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { adminAiMessages } from '@/plugins/adminAiMessages'
import { AI_REPORT_REASON_KEYS, AI_REPORT_STATUS_KEYS } from '@/plugins/aiSafetyMessages'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import type { AdminAiResponseReportResponse } from '@/types/ai'
import type { AiFeatureKey } from '@/types/api'
import { accountName } from '@/utils/accountName'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'
import { parseRecordId } from '@/utils/recordId'
import { reportAnswer, reportPrompt } from '@/utils/reportSnapshot'
import { pageFromQuery, pageQuery } from '@/utils/routeQuery'
import { isNewerVersion } from '@/utils/versionedSave'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

/**
 * Admin AI reports: open reports first; the detail shows who reported which feature, what was asked and answered and
 * the student's note. The admin resolves (the answer was wrong and they acted) or dismisses (no change needed: the
 * answer was fine or is already fixed) with a note the student reads in My reports; the student is notified and the
 * decision is audited.
 */
const SNAPSHOT_LABELS: Readonly<Partial<Record<AiFeatureKey, { prompt: string; answer: string }>>> = {
  CHAT_TUTOR: { prompt: 'adminAi.snapshotQuestion', answer: 'adminAi.snapshotAnswer' },
  XIAOMEI_CONVERSATION: { prompt: 'adminAi.snapshotConversation', answer: 'adminAi.snapshotReply' },
  QUIZ_GENERATOR: { prompt: 'adminAi.snapshotTopic', answer: 'adminAi.snapshotQuiz' },
  STORY_GENERATOR: { prompt: 'adminAi.snapshotTopic', answer: 'adminAi.snapshotStory' },
  PRACTICE_CHECK: { prompt: 'adminAi.snapshotChecked', answer: 'adminAi.snapshotScore' },
}
const DEFAULT_SNAPSHOT_LABELS = { prompt: 'adminAi.snapshotRequest', answer: 'adminAi.snapshotAnswer' }
const PAGE_SIZE = 10
const MAX_NOTE = 1000

type Decision = 'RESOLVED' | 'DISMISSED'

const { t } = useLocalMessages({
  adminAi: adminAiMessages,
  opsLabels: opsLabelMessages,
})
const baseId = useId()
const route = useRoute()
const router = useRouter()
const syncQuery = useQuerySync()
const { toast, showToast } = useToast()

const page = ref(pageFromQuery(route.query.page))
const reportsResource = useResource(() => adminAiApi.reports({ page: page.value, size: PAGE_SIZE }))
const { items, displayedPage, totalPages, goToPage } = useServerPage(reportsResource, page, {
  onPageChange: () => syncQuery({ query: { ...route.query, page: pageQuery(page.value) } }),
})
// The queue has no filter. Its page follows the address: "Reports" in the menu opens the first one again.
usePageFilters([], page, reportsResource)
const detailPanel = ref<HTMLElement | null>(null)
const linkedId = computed(() => (route.name === 'admin-ai-reports' ? parseRecordId(route.query.report) : null))
const selectedId = ref<number | null>(null)
const decisionReceipt = shallowRef<AdminAiResponseReportResponse | null>(null)
let pendingPageSwitch = false
const selectedRow = computed(() => items.value.find((report) => report.id === selectedId.value))
// Queue rows already have the full detail. Only a link outside the current page needs another request.
const offPageId = computed(() => {
  if (!reportsResource.data.value || selectedId.value !== linkedId.value || selectedRow.value) return null
  if (decisionReceipt.value?.id === selectedId.value) return null
  return linkedId.value
})
const detail = useRecordById(offPageId, adminAiApi.report)
// A receipt bridges the first readback only. A later refresh can move the closed row off the page.
function refreshQueue(): void {
  if (selectedRow.value?.status !== 'PENDING_REVIEW') decisionReceipt.value = null
  void reportsResource.reload()
}
onDataChange(['progress', 'resume'], () => {
  if (offPageId.value !== null) void detail.reload()
  refreshQueue()
})
watch(selectedRow, (row) => {
  const receipt = decisionReceipt.value
  if (!receipt || !row || row === receipt || row.status === 'PENDING_REVIEW') return
  // The queue has caught up. Never fall back to an earlier identity if the row moves to another page.
  decisionReceipt.value = null
})
const selected = computed(() => {
  const row = selectedRow.value
  // A closed row may carry fresher, anonymised account details. A stale pending row cannot undo a decision.
  if (row && row.status !== 'PENDING_REVIEW') return row
  if (decisionReceipt.value?.id === selectedId.value) return decisionReceipt.value
  if (row) return row
  const linked = detail.data.value
  return linked?.id === offPageId.value ? linked : null
})
const snapshotLabels = computed(
  () => (selected.value && SNAPSHOT_LABELS[selected.value.featureKey]) ?? DEFAULT_SNAPSHOT_LABELS,
)
/** Who decided a reviewed report, and when: "Resolved by Olivia · 18 May, 2:00 PM". */
const decisionLine = computed(() => {
  const report = selected.value
  if (!report?.reviewedAt) return ''
  return t(report.status === 'RESOLVED' ? 'adminAi.resolvedBy' : 'adminAi.dismissedBy', {
    name: report.reviewerName ?? t('roles.ADMIN'),
    time: formatDateTime(report.reviewedAt),
  })
})
const {
  draft,
  cleanDraft: cleanNote,
  clearDraft: discardText,
  leaveDialog,
  trackSend,
} = useRecordDrafts('admin-ai-reports', () => selectedId.value)
// A background read can replace the learner's explanation while the admin is writing.
// Bind each draft to the reviewed version, including when moving between reports.
const draftVersions = new Map<number, string>()
const note = computed({
  get: () => draft.value,
  set: (value: string) => {
    const report = selected.value
    if (!report) return
    draft.value = value
    if (!cleanNote.value) draftVersions.delete(report.id)
    else if (!draftVersions.has(report.id)) draftVersions.set(report.id, report.updatedAt)
  },
})
function clearDraft(id: number) {
  discardText(id)
  draftVersions.delete(id)
}
watch(detail.errorStatus, (status) => {
  const id = offPageId.value
  if (status !== 404 || id === null) return
  // Keep the error and retry action. Retrying must not bring a removed report back on screen.
  detail.data.value = null
  clearDraft(id)
})
const noteField = ref<HTMLTextAreaElement | null>(null)
/** Both decisions need the note, so its missing-note message names both, whichever was pressed. */
const {
  error: noteError,
  validate: validateNote,
  reset: resetNoteError,
} = useFieldCheck(cleanNote, (text) =>
  text ? null : t(selected.value?.studentDeleted ? 'adminAi.noteForReportRequired' : 'adminAi.noteRequired'),
)
/** Nobody reads the note of a deleted learner's report but the admins. */
const noteLabel = computed(() => t(selected.value?.studentDeleted ? 'adminAi.noteForReport' : 'adminAi.noteToStudent'))
const deciding = reactive(new Map<number, Decision>())
const selectedDecision = computed<Decision | null>(() =>
  selected.value === null ? null : (deciding.get(selected.value.id) ?? null),
)
const isDecidingSelected = computed(() => selectedDecision.value !== null)
const { failure: decisionFailure, error: decisionError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason) ? t('adminAi.decisionError') : resolveApiError(reason),
)
let expectedQueryId: number | null | undefined
const { isUnmounted, captureSession } = useStaleGuard()

watch(
  linkedId,
  (id) => {
    if (route.name !== 'admin-ai-reports') return
    if (expectedQueryId !== undefined) {
      if (id !== expectedQueryId) return
      expectedQueryId = undefined
      return
    }
    pendingPageSwitch = false
    select(id ?? items.value[0]?.id ?? null, { writeQuery: false })
  },
  { immediate: true },
)
const selectFromPage = watch(items, (list) => {
  if (pendingPageSwitch) {
    // Updating a row after a decision can change the old page before the requested one arrives.
    if (displayedPage.value !== page.value) return
    pendingPageSwitch = false
    select(list[0]?.id ?? null)
    return
  }
  if (selectedId.value !== null && (selectedId.value === linkedId.value || selectedRow.value)) return
  // Keep any active decision error if a failed decision's reload shifted the closed report off this page.
  select(list[0]?.id ?? null, { writeQuery: false, keepError: decisionError.value !== null })
})
pauseDuringNavigation(selectFromPage)

/** Each report has its own draft. Validation errors only apply to the active editor. */
function select(id: number | null, { writeQuery = true, keepError = false, userInitiated = false } = {}): void {
  // Selecting the automatic first row must also keep its id when the queue order changes on reload.
  if (id !== selectedId.value) {
    selectedId.value = id
    decisionReceipt.value = null
    resetNoteError()
    if (!keepError) decisionFailure.value = null
  } else if (!userInitiated) {
    return
  }
  if (
    writeQuery &&
    (userInitiated || route.query.report !== undefined) &&
    (id !== linkedId.value || expectedQueryId !== undefined)
  ) {
    expectedQueryId = id
    void router
      .replace({
        query: { ...route.query, page: pageQuery(page.value), report: id === null ? undefined : String(id) },
      })
      .catch(() => undefined)
      .finally(() => {
        if (expectedQueryId !== id) return
        expectedQueryId = undefined
        if (!isUnmounted() && route.name === 'admin-ai-reports' && linkedId.value !== selectedId.value) {
          select(linkedId.value ?? items.value[0]?.id ?? null, { writeQuery: false })
        }
      })
  }
  if (userInitiated) focusDetail()
}

function focusDetail(): void {
  void nextTick(() => focusRecordPanel(detailPanel.value))
}

function goToReportPage(next: number): void {
  // Keep the current detail visible until the next page loads; watch(items) selects the first row on arrival.
  pendingPageSwitch = true
  goToPage(next)
}

/** A deleted report has no recipient. Remove it even when the subsequent queue read fails. */
function forgetReport(id: number): void {
  clearDraft(id)
  if (offPageId.value === id) detail.replace(null)
  const list = reportsResource.data.value
  if (list?.items.some((row) => row.id === id)) {
    reportsResource.data.value = { ...list, items: list.items.filter((row) => row.id !== id) }
  }
}

/** Reading back another admin's decision updates the report but cannot confirm this note. */
async function storeDecision(
  { id, updatedAt }: AdminAiResponseReportResponse,
  decision: Decision,
  isStale: () => boolean,
) {
  const reviewerNote = cleanNote.value
  try {
    const report = await adminAiApi.reviewReport(id, decision, reviewerNote, draftVersions.get(id) ?? updatedAt)
    return { report, confirmed: true }
  } catch (reason) {
    let failure = reason
    let report: AdminAiResponseReportResponse | null = null
    if (!isStale() && isWriteOutcomeUnknown(reason)) {
      const saved = await adminAiApi.report(id).catch((error: unknown) => {
        if (apiErrorStatus(error) === 404) failure = error
        return null
      })
      if (saved?.id === id) report = saved
      if (report?.status === decision && report.reviewerNote === reviewerNote) return { report, confirmed: true }
    }
    if (!isStale()) {
      if (apiErrorStatus(failure) === 404) forgetReport(id)
      // The next explicit decision uses the version read back after this conflict. Keep the text.
      if (apiErrorStatus(failure) === 409) draftVersions.delete(id)
      if (selectedId.value === id) decisionFailure.value = { reason: failure }
    }
    return { report, confirmed: false }
  }
}

function decisionMessage(report: AdminAiResponseReportResponse): string {
  const notice = `adminAi.${report.status === 'RESOLVED' ? 'resolvedNotice' : 'dismissedNotice'}`
  return report.studentDeleted ? t(`${notice}Deleted`) : t(notice, { name: report.studentName })
}

// The notice can outlive the selection and its receipt. Remove the name without restarting the timer.
let announcedId: number | null = null
watch([items, detail.data], ([rows, linked]) => {
  if (!toast.value || announcedId === null) return
  const report = rows.find((row) => row.id === announcedId) ?? (linked?.id === announcedId ? linked : null)
  if (report?.studentDeleted) {
    toast.value = decisionMessage(report)
    announcedId = null
  }
})

/** A decision and an account deletion are both final, even when the readbacks arrive out of order. */
function applyDecision(report: AdminAiResponseReportResponse, confirmed: boolean): void {
  const { id } = report
  if (offPageId.value === id && detail.errorStatus.value === 404) return
  const list = reportsResource.data.value
  const row = list?.items.find((item) => item.id === id)
  const current = row ?? (detail.data.value?.id === id ? detail.data.value : null)
  if (current && report.status === 'PENDING_REVIEW') {
    if (current.status !== 'PENDING_REVIEW' || isNewerVersion(current.updatedAt, report.updatedAt)) return
  }
  const latest = current?.studentDeleted && !report.studentDeleted ? current : report

  if (confirmed) {
    clearDraft(id)
    announcedId = latest.studentDeleted ? null : id
    showToast(decisionMessage(latest))
    if (selectedId.value === id) decisionReceipt.value = latest
  } else if (offPageId.value === id && latest !== current) {
    detail.replace(latest)
  }

  if (list && row && row !== latest) {
    reportsResource.data.value = { ...list, items: list.items.map((item) => (item.id === id ? latest : item)) }
  }
}

async function decide(decision: Decision): Promise<void> {
  const report = selected.value
  if (report?.status !== 'PENDING_REVIEW' || deciding.has(report.id)) return
  const { session, isStale } = captureSession()
  const active = document.activeElement
  const trigger = active instanceof HTMLElement && detailPanel.value?.contains(active) ? active : null
  decisionFailure.value = null
  if (!validateNote()) {
    noteField.value?.focus()
    return
  }
  deciding.set(report.id, decision)
  try {
    const stored = storeDecision(report, decision, isStale)
    // Leaving waits for the decision, not for the queue that is read after it.
    void trackSend(
      report.id,
      stored.then(({ confirmed }) => confirmed),
    )
    const result = await stored
    // Another admin might have closed the report. Even after navigation, refresh the current session's badges.
    notifyDataChanged('progress', session, { current: !isStale() })
    if (isStale()) return
    const wasOffPage = offPageId.value === report.id
    if (result.report) applyDecision(result.report, result.confirmed)

    await reportsResource.reload()
    if (!isStale() && wasOffPage && !result.report && offPageId.value === report.id) await detail.reload()
  } finally {
    deciding.delete(report.id)
    if (trigger) {
      const sameReport = selectedId.value === report.id
      void restoreFocusIfDropped(
        () => [sameReport ? trigger : null, detailPanel.value],
        () => !isStale() && selectedId.value !== null && !isDecidingSelected.value,
      )
    }
  }
}
</script>
