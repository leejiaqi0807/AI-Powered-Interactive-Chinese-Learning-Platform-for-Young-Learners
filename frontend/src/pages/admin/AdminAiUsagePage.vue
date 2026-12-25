<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('adminAi.usageTitle') }}</h1>
    <AdminAiTabs />
    <DataNotice :error="exportError" />

    <!-- Cards as high as the figures, so that the log under them does not move when they have loaded. -->
    <div v-if="summaryResource.loading.value" class="admin-ai-totals is-loading" role="status">
      <span class="sr-only">{{ t('adminAi.usageLoading') }}</span>
      <div v-for="figure in 4" :key="figure" class="panel admin-figure" aria-hidden="true">
        <span class="skeleton skeleton-line is-short" />
        <span class="skeleton skeleton-line" />
      </div>
    </div>
    <StatePanel
      v-else-if="summaryResource.error.value"
      heading-tag="h2"
      tone="error"
      :title="t('adminAi.usageError')"
      :message="summaryResource.error.value"
      @retry="summaryResource.reload"
    />
    <dl v-else-if="summary" class="admin-ai-totals" :aria-label="t('adminAi.totalsLabel')">
      <div v-for="figure in figures" :key="figure.key" class="panel admin-figure">
        <dt>{{ figure.label }}</dt>
        <dd>
          <strong class="admin-figure-value">{{ formatNumber(figure.value) }}</strong>
          <span class="admin-meta">{{ figure.note }}</span>
        </dd>
      </div>
    </dl>

    <div class="admin-ai-usage" :class="{ 'has-summary': summary || summaryResource.loading.value }">
      <section class="panel admin-table-card">
        <div class="section-header">
          <h2 :id="`${baseId}-log`" class="card-title">{{ t('adminAi.requestLog') }}</h2>
          <button
            class="btn btn-secondary"
            type="button"
            :disabled="exporting"
            :aria-describedby="totalItems > EXPORT_LIMIT ? `${baseId}-export-limit` : undefined"
            :aria-busy="exporting"
            @click="exportCsv"
          >
            <IconGlyph name="download" :size="16" />
            <span>{{ t('common.exportCsv') }}</span>
          </button>
        </div>

        <p v-if="totalItems > EXPORT_LIMIT" :id="`${baseId}-export-limit`" class="admin-meta">
          {{ t('common.csvLimit', { limit: formatNumber(EXPORT_LIMIT) }) }}
        </p>
        <div class="admin-filters">
          <div class="field">
            <label class="field-label" :for="`${baseId}-feature`">{{ t('adminAi.feature') }}</label>
            <select :id="`${baseId}-feature`" ref="firstFilter" v-model="featureType" class="select">
              <option value="">{{ t('adminAi.allFeatures') }}</option>
              <option v-for="feature in AI_USAGE_FEATURES" :key="feature" :value="feature">
                {{ aiFeatureLabel(feature, t) }}
              </option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" :for="`${baseId}-result`">{{ t('adminAi.result') }}</label>
            <select :id="`${baseId}-result`" v-model="status" class="select">
              <option value="">{{ t('adminAi.allResults') }}</option>
              <option v-for="(meta, result) in RESULT_META" :key="result" :value="result">
                {{ t(meta.labelKey) }}
              </option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" :for="`${baseId}-role`">{{ t('adminAi.role') }}</label>
            <select :id="`${baseId}-role`" v-model="userRole" class="select">
              <option value="">{{ t('adminAi.allRoles') }}</option>
              <option v-for="role in USER_ROLES" :key="role" :value="role">{{ t(`roles.${role}`) }}</option>
            </select>
          </div>
        </div>

        <ResourcePanel
          v-if="logResource.loading.value || logResource.error.value"
          class="admin-ai-log-loading"
          :resource="logResource"
          :loading-title="t('adminAi.logLoading')"
          :loading-message="t('adminAi.logLoadingHint')"
          :error-title="t('adminAi.logError')"
        />
        <template v-else-if="rows.length">
          <div class="data-table-wrap admin-table-wrap" role="region" :aria-labelledby="`${baseId}-log`" tabindex="0">
            <table class="data-table admin-table admin-table-static admin-ai-log">
              <thead>
                <tr>
                  <th scope="col">{{ t('adminAi.time') }}</th>
                  <th scope="col">{{ t('adminAi.user') }}</th>
                  <th scope="col">{{ t('adminAi.role') }}</th>
                  <th scope="col">{{ t('adminAi.feature') }}</th>
                  <th scope="col">{{ t('adminAi.result') }}</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="row in rows" :key="row.id">
                  <tr>
                    <td class="admin-cell-date">{{ formatDateTime(row.createdAt) }}</td>
                    <td class="admin-cell-strong">{{ accountName(t, row.userName) }}</td>
                    <td>
                      <span class="tag is-outline">{{ t(`roles.${row.userRole}`) }}</span>
                    </td>
                    <td class="admin-cell-muted">{{ aiFeatureLabel(row.featureKey, t) }}</td>
                    <td :title="errorDetail(row)">
                      <span class="admin-ai-result-cell">
                        <StatusPill :label="t(RESULT_META[row.status].labelKey)" :tone="RESULT_META[row.status].tone" />
                        <button
                          v-if="row.errorSummary"
                          class="btn btn-ghost btn-icon btn-sm"
                          type="button"
                          :aria-label="t('adminAi.errorDetail')"
                          :title="t('adminAi.errorDetail')"
                          :aria-expanded="openErrors.has(row.id)"
                          :aria-controls="openErrors.has(row.id) ? `${baseId}-err-${row.id}` : undefined"
                          :data-testid="`admin-ai-error-toggle-${row.id}`"
                          @click="toggleError(row.id)"
                        >
                          <IconGlyph name="info" :size="14" />
                        </button>
                      </span>
                    </td>
                  </tr>
                  <tr
                    v-if="row.errorSummary && openErrors.has(row.id)"
                    :id="`${baseId}-err-${row.id}`"
                    class="admin-ai-log-detail"
                  >
                    <td colspan="5">{{ errorDetail(row) }}</td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <PaginationBar
            icon-only
            :page="displayedPage"
            :total-pages="totalPages"
            :label="t('adminAi.requestLog')"
            @update:page="goToPage"
          />
        </template>
        <StatePanel
          v-else
          tone="empty"
          icon="search"
          :title="t('adminAi.noRequests')"
          :message="hasFilters ? t('adminAi.noRequestsHint') : t('adminAi.noRequestsEmpty')"
        >
          <template v-if="hasFilters" #actions>
            <button class="btn btn-secondary" type="button" data-testid="admin-ai-usage-clear" @click="clearFilters">
              {{ t('common.clearFilters') }}
            </button>
          </template>
        </StatePanel>
        <p class="callout is-compact">
          <IconGlyph name="shield" :size="16" />
          <span>{{ t('adminAi.logNote') }}</span>
        </p>
      </section>

      <section v-if="summary" class="panel admin-list" :aria-labelledby="`${baseId}-features`">
        <header class="admin-list-head">
          <h2 :id="`${baseId}-features`" class="card-title">{{ t('adminAi.byFeature') }}</h2>
        </header>
        <AdminShares :rows="featureShares" :total="summary.totalRequests" />
      </section>
    </div>
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useRoute } from 'vue-router'

import { adminAiApi } from '@/api/ai'
import { aiFeatureLabel } from '@/components/admin/adminDisplay'
import AdminAiTabs from '@/components/admin/AdminAiTabs.vue'
import AdminShares from '@/components/admin/AdminShares.vue'
import { useCsvExport } from '@/components/admin/useCsvExport'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill, { type PillTone } from '@/components/common/StatusPill.vue'
import { useQuerySync } from '@/composables/usePageNavigation'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageFilters, useResource, useServerPage } from '@/composables/useResource'
import { adminAiMessages } from '@/plugins/adminAiMessages'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import type { AdminAiUsageFilters, AdminAiUsageLogResponse } from '@/types/ai'
import { AI_RESULT_STATUSES, AI_USAGE_FEATURES, USER_ROLES, type AiResultStatus, type UserRole } from '@/types/api'
import { accountName } from '@/utils/accountName'
import { formatDateTime, formatNumber, formatPercent, ratioPercent } from '@/utils/format'
import { pageFromQuery, pageQuery, queryOption } from '@/utils/routeQuery'
import { localizeServerMessage } from '@/utils/serverMessages'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

/**
 * Admin AI usage: all-time totals by result, requests by feature, and the request log (who, when, which feature,
 * the result) with filters, paging and a CSV export. Message text is never logged.
 */
const RESULT_META: Readonly<Record<AiResultStatus, { labelKey: string; tone: PillTone }>> = {
  SUCCESS: { labelKey: 'adminAi.successful', tone: 'success' },
  UNAVAILABLE: { labelKey: 'adminAi.unavailable', tone: 'warning' },
  FAILED: { labelKey: 'adminAi.failed', tone: 'danger' },
}
const PAGE_SIZE = 10
const EXPORT_LIMIT = 10_000 // AiLogService.MAX_EXPORT_ROWS

const { t, locale } = useLocalMessages({ adminAi: adminAiMessages, opsLabels: opsLabelMessages })
const route = useRoute()
const syncQuery = useQuerySync()

const baseId = useId()

const summaryResource = useResource(adminAiApi.usageSummary)
const summary = summaryResource.data
const featureType = ref<(typeof AI_USAGE_FEATURES)[number] | ''>(
  queryOption(route.query.feature, AI_USAGE_FEATURES) ?? '',
)
const status = ref<AiResultStatus | ''>(queryOption(route.query.status, AI_RESULT_STATUSES) ?? '')
const userRole = ref<UserRole | ''>(queryOption(route.query.role, USER_ROLES) ?? '')
const page = ref(pageFromQuery(route.query.page))
/** Each row opens on its own: closing one further up would move the button away from under the pointer. */
const openErrors = ref(new Set<number>())

const currentFilters = computed<Required<AdminAiUsageFilters>>(() => ({
  featureType: featureType.value,
  status: status.value,
  userRole: userRole.value,
}))
const hasFilters = computed(() => Boolean(featureType.value || status.value || userRole.value))

const logResource = useResource(() => adminAiApi.usageLogs(currentFilters.value, page.value, PAGE_SIZE))

function writeAddress(): void {
  syncQuery({
    query: {
      feature: featureType.value || undefined,
      status: status.value || undefined,
      role: userRole.value || undefined,
      page: pageQuery(page.value),
    },
  })
}

const {
  items: rows,
  displayedPage,
  totalItems,
  totalPages,
  goToPage,
} = useServerPage(logResource, page, {
  stepBackFromEmpty: true,
  onPageChange: writeAddress,
})
usePageFilters([featureType, status, userRole], page, logResource, {
  keys: ['feature', 'status', 'role'],
  onEdit: () => {
    openErrors.value.clear()
    writeAddress()
  },
  restore() {
    featureType.value = queryOption(route.query.feature, AI_USAGE_FEATURES) ?? ''
    status.value = queryOption(route.query.status, AI_RESULT_STATUSES) ?? ''
    userRole.value = queryOption(route.query.role, USER_ROLES) ?? ''
  },
})

const firstFilter = ref<HTMLSelectElement | null>(null)
/** The button goes with the empty state, so the focus goes back to the filters. */
function clearFilters(): void {
  featureType.value = ''
  status.value = ''
  userRole.value = ''
  firstFilter.value?.focus()
}

function errorDetail(row: AdminAiUsageLogResponse): string | undefined {
  if (!row.errorSummary) return undefined
  const status = /^Provider answered with HTTP (\d+)\.$/.exec(row.errorSummary)?.[1]
  return status ? t('adminAi.providerHttpError', { status }) : localizeServerMessage(row.errorSummary, locale.value)
}

function toggleError(id: number): void {
  if (!openErrors.value.delete(id)) openErrors.value.add(id)
}

const { exporting, exportError, toast, exportCsv } = useCsvExport({
  load: () => adminAiApi.exportUsageLogs(currentFilters.value),
  fileName: 'ai-usage-log.csv',
  successMessage: () => t('adminAi.csvDownloaded'),
  failureMessage: () => t('adminAi.csvError'),
})

const featureShares = computed(() =>
  (summary.value?.byFeature ?? []).map(({ featureKey, requests }) => ({
    key: featureKey,
    label: aiFeatureLabel(featureKey, t),
    count: requests,
  })),
)

/** The all-time totals: each figure with what it means (A5.04); Successful is its share of all requests. */
const figures = computed(() => {
  const totals = summary.value
  if (!totals) return []
  const successfulShare = ratioPercent(totals.successful, totals.totalRequests, { digits: 1 })
  return [
    { key: 'requests', label: t('adminAi.requests'), value: totals.totalRequests, note: t('adminAi.allTime') },
    {
      key: 'successful',
      label: t('adminAi.successful'),
      value: totals.successful,
      note: formatPercent(successfulShare, { digits: 1 }),
    },
    {
      key: 'unavailable',
      label: t('adminAi.unavailable'),
      value: totals.unavailable,
      note: t('adminAi.unavailableHint'),
    },
    { key: 'failed', label: t('adminAi.failed'), value: totals.failed, note: t('adminAi.failedHint') },
  ]
})
</script>
