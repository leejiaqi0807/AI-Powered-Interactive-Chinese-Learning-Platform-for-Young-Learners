<template>
  <section ref="sectionEl" class="panel ai-checks" :aria-labelledby="`${baseId}-recent`">
    <h2 :id="`${baseId}-recent`" ref="heading" class="card-title" tabindex="-1">{{ t('aiHelper.recentChecks') }}</h2>
    <StatePanel
      v-if="listLoading"
      tone="loading"
      :title="t('aiHelper.checksLoading')"
      :message="t('aiHelper.checksLoadingHint')"
      :skeleton="false"
    />
    <StatePanel
      v-else-if="checksResource.error.value"
      tone="error"
      :title="t('aiHelper.checksError')"
      :message="checksResource.error.value"
    >
      <template #actions>
        <button class="btn btn-secondary btn-sm" type="button" @click="checksResource.reload">
          {{ t('common.retry') }}
        </button>
      </template>
    </StatePanel>
    <ul v-else-if="checks.length" class="row-list is-flush">
      <li v-for="check in checks" :key="check.id" class="ai-check-item">
        <div class="row-list-copy">
          <span class="row-list-title">
            {{ kindLabel(check.type) }} · <span lang="zh-CN">{{ check.targetText }}</span>
          </span>
          <span class="row-list-meta">{{ formatDateTime(check.checkedAt) }}</span>
        </div>
        <div class="row-list-actions">
          <span class="tag is-outline">{{ t('aiHelper.outOf100', { score: check.score }) }}</span>
          <span v-if="viewingCheckId === check.id" class="tag">
            {{ t('aiHelper.viewing') }}
          </span>
          <button
            v-else
            class="btn btn-secondary btn-sm"
            type="button"
            :aria-label="t('aiHelper.openCheck', { kind: kindLabel(check.type), target: check.targetText })"
            @click="openCheck = check"
          >
            {{ t('common.open') }}
          </button>
        </div>
      </li>
    </ul>
    <StatePanel v-else tone="empty" icon="mic" :title="t('aiHelper.noChecks')" :message="t('aiHelper.noChecksHint')" />
    <PaginationBar
      v-if="!listLoading && !checksResource.error.value"
      :page="displayedPage"
      :total-pages="totalPages"
      :label="t('aiHelper.recentChecks')"
      @update:page="goToPage"
    />
  </section>

  <AppOverlay
    v-if="openCheck"
    variant="drawer"
    :busy="deleting"
    :title="t('aiHelper.checkDetailTitle', { kind: kindLabel(openCheck.type), target: openCheck.targetText })"
    :subtitle="formatPracticeCheckMeta(openCheck, t)"
    @close="openCheck = null"
  >
    <dl class="kv-list">
      <dt>{{ t('aiHelper.lesson') }}</dt>
      <dd>{{ openCheck.lessonTitle || t('aiHelper.noLesson') }}</dd>
      <dt>{{ t('aiHelper.checkType') }}</dt>
      <dd>{{ kindLabel(openCheck.type) }}</dd>
      <dt>{{ t('aiHelper.target') }}</dt>
      <dd lang="zh-CN">{{ openCheck.targetText }}</dd>
      <dt>{{ t('aiHelper.checked') }}</dt>
      <dd>{{ formatDateTime(openCheck.checkedAt) }}</dd>
      <dt>{{ t('aiHelper.score') }}</dt>
      <dd>
        <StatusPill :label="t('aiHelper.scorePill', { score: openCheck.score })" tone="outline" />
      </dd>
    </dl>
    <section class="ai-check-detail" :aria-labelledby="`${baseId}-detail`">
      <header class="ai-check-detail-head">
        <h3 :id="`${baseId}-detail`" class="card-title">
          {{ t(openCheck.pronunciation ? 'aiHelper.pronunciationResult' : 'aiHelper.sparkbotScore') }}
        </h3>
        <span class="tag">
          <IconGlyph name="ai" :size="14" />
          {{ t('aiHelper.practiceOnly') }}
        </span>
      </header>
      <AiCheckScore :check="openCheck" heading-tag="h4" />
      <p class="field-hint">{{ t('aiHelper.practiceScoreNote', { notice: aiNotice }) }}</p>
      <button
        v-if="!openCheck.reported && !reportedIds.has(openCheck.id)"
        class="btn btn-ghost btn-sm ai-check-report"
        type="button"
        :disabled="deleting"
        @click="emit('report', openCheck)"
      >
        <IconGlyph name="flag" :size="16" />
        {{ t('aiHelper.reportScore') }}
      </button>
      <span v-else class="ai-reported"><IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}</span>
    </section>
    <!-- Delete takes the check away at once: the toast's Undo brings it back, so nothing asks first. -->
    <template #footer>
      <p v-if="detailError" class="field-error" role="alert">{{ detailError }}</p>
      <button
        class="btn btn-danger-soft is-far-left"
        type="button"
        :disabled="deleting"
        :aria-busy="deleting"
        @click="deleteCheck(openCheck)"
      >
        <IconGlyph v-if="!deleting" name="trash" :size="16" />
        {{ t('aiHelper.delete') }}
      </button>
      <button class="btn btn-secondary" type="button" :disabled="deleting" @click="openCheck = null">
        {{ t('common.close') }}
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'

import { aiHelperApi } from '@/api/ai'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyDataChanged, onDataChange } from '@/composables/useProgressRefresh'
import { useDeferredReload, useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { ToastEvent } from '@/composables/useToast'
import { aiVoiceMessages } from '@/plugins/aiVoiceMessages'
import type { PracticeCheck } from '@/types/ai'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { formatDateTime } from '@/utils/format'

import AiCheckScore from './AiCheckScore.vue'
import { formatPracticeCheckMeta, practiceCheckKindKey } from './aiHelper'

const PAGE_SIZE = 5

const props = defineProps<{
  viewingCheckId: number | null
  /** The checks reported on this visit; `check.reported` covers the ones before it. */
  reportedIds: ReadonlySet<number>
  aiNotice: string
}>()
const emit = defineEmits<{
  report: [check: PracticeCheck]
  toast: ToastEvent
}>()

const { t } = useLocalMessages({ aiHelper: aiVoiceMessages })
const baseId = useId()
const { isUnmounted, captureSession } = useStaleGuard()
const { session, isStale } = captureSession()

const sectionEl = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const checksPage = ref(0)
const openCheck = ref<PracticeCheck | null>(null)
const deleting = ref(false)
const { failure, error: detailError } = useRequestFailure()

const checksResource = useResource(() => aiHelperApi.practiceChecks(checksPage.value, PAGE_SIZE))
const refreshChecks = useDeferredReload(
  checksResource,
  computed(() => openCheck.value !== null),
)
onDataChange(['checks', 'reports', 'resume'], refreshChecks)

const listLoading = computed(
  () =>
    checksResource.loading.value ||
    (!checksResource.error.value && checksResource.data.value?.page !== checksPage.value),
)
const {
  items: checks,
  displayedPage,
  totalPages,
  goToPage,
} = useServerPage(checksResource, checksPage, { stepBackFromEmpty: true })

function kindLabel(kind: PracticeCheck['type']): string {
  return t(practiceCheckKindKey(kind))
}

function showNewest(): void {
  goToPage(0)
}

defineExpose({ showNewest })

/** The deleted check took its Open button along. From the next one it is not far to Undo either. */
async function focusRow(index: number): Promise<void> {
  await nextTick()
  const buttons = sectionEl.value?.querySelectorAll<HTMLButtonElement>('.row-list-actions button') ?? []
  const next = buttons[Math.min(index, buttons.length - 1)] ?? heading.value
  next?.focus({ preventScroll: true })
}

function notifyChecksChanged(): void {
  notifyDataChanged('checks', session, { current: !isStale() })
}

/** Remove the row immediately. A last row on a later page goes straight to the previous page. */
function removeFromList(checkId: number): void {
  const loaded = checksResource.data.value
  const index = checks.value.filter((item) => item.id !== props.viewingCheckId).findIndex((item) => item.id === checkId)
  const remaining = checks.value.filter((item) => item.id !== checkId)
  const stepBack = !remaining.length && checksPage.value > 0
  if (loaded && !stepBack && remaining.length < loaded.items.length) {
    const totalItems = Math.max(0, loaded.totalItems - 1)
    checksResource.replace({
      ...loaded,
      items: remaining,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / PAGE_SIZE)),
    })
  }
  openCheck.value = null
  goToPage(stepBack ? checksPage.value - 1 : checksPage.value)
  void focusRow(Math.max(0, index))
}

async function deleteCheck(check: PracticeCheck): Promise<void> {
  if (deleting.value || isStale()) return
  const undo = { label: t('common.undo'), run: () => void restoreCheck(check.id) }
  deleting.value = true
  failure.value = null
  try {
    await aiHelperApi.deletePracticeCheck(check.id)
    notifyChecksChanged()
    if (isStale()) return
    removeFromList(check.id)
    emit('toast', t('aiHelper.checkDeleted'), undo)
  } catch (reason) {
    const unknown = isWriteOutcomeUnknown(reason)
    if (unknown) notifyChecksChanged()
    if (isStale()) return
    if (unknown) {
      openCheck.value = null
      void checksResource.reload()
      emit('toast', { text: t('aiHelper.checkDeleteUnconfirmed'), tone: 'info' }, undo)
    } else if (apiErrorStatus(reason) === 404) {
      // Deleted in another tab or on another device already.
      removeFromList(check.id)
      emit('toast', t('aiHelper.checkDeleted'))
    } else {
      failure.value = { reason, fallback: () => t('aiHelper.deleteError') }
    }
  } finally {
    if (!isUnmounted()) deleting.value = false
  }
}

async function restoreCheck(checkId: number): Promise<void> {
  if (isStale()) return
  try {
    await aiHelperApi.restorePracticeCheck(checkId)
    notifyChecksChanged()
    if (!isStale()) void checksResource.reload()
  } catch (reason) {
    const unknown = isWriteOutcomeUnknown(reason)
    if (unknown) notifyChecksChanged()
    if (isStale()) return
    if (!unknown) {
      emit('toast', { text: resolveApiError(reason, t('aiHelper.restoreCheckError')), tone: 'error' })
      return
    }

    await checksResource.reload()
    if (isStale()) return
    if (!checksResource.error.value && checks.value.some((item) => item.id === checkId)) return
    emit(
      'toast',
      { text: t('aiHelper.checkRestoreUnconfirmed'), tone: 'info' },
      {
        label: t('common.retry'),
        run: () => void restoreCheck(checkId),
      },
    )
  }
}

watch(openCheck, () => {
  failure.value = null
})
</script>
