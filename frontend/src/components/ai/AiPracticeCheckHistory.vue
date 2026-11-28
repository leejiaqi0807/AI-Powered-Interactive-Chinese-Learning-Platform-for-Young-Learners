<template>
  <section class="panel ai-checks" :aria-labelledby="`${baseId}-recent`">
    <h2 :id="`${baseId}-recent`" class="card-title">{{ t('aiHelper.recentChecks') }}</h2>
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
        v-if="!reportedIds.has(openCheck.id)"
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
import { computed, ref, useId, watch } from 'vue'

import { aiHelperApi } from '@/api/ai'
import { getAuthSessionVersion } from '@/api/http'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource, useServerPage } from '@/composables/useResource'
import type { ToastMessage } from '@/composables/useToast'
import { aiVoiceMessages } from '@/plugins/aiVoiceMessages'
import type { PracticeCheck } from '@/types/ai'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { formatDateTime } from '@/utils/format'

import AiCheckScore from './AiCheckScore.vue'
import { formatPracticeCheckMeta, practiceCheckKindKey } from './aiHelper'

const PAGE_SIZE = 5

defineProps<{
  viewingCheckId: number | null
  reportedIds: ReadonlySet<number>
  aiNotice: string
}>()
const emit = defineEmits<{
  report: [check: PracticeCheck]
  toast: [message: ToastMessage, action?: { label: string; run: () => void }]
}>()

const { t } = useLocalMessages({ aiHelper: aiVoiceMessages })
const baseId = useId()
const isUnmounted = useIsUnmounted()

const checksPage = ref(0)
const openCheck = ref<PracticeCheck | null>(null)
const deleting = ref(false)
const detailError = ref<string | null>(null)

const checksResource = useResource(() => aiHelperApi.practiceChecks(checksPage.value, PAGE_SIZE))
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

async function deleteCheck(check: PracticeCheck): Promise<void> {
  if (deleting.value) return
  const sessionVersion = getAuthSessionVersion()
  const undo = { label: t('common.undo'), run: () => void restoreCheck(check, sessionVersion) }
  deleting.value = true
  detailError.value = null
  try {
    await aiHelperApi.deletePracticeCheck(check.id)
    if (isUnmounted() || sessionVersion !== getAuthSessionVersion()) return
    const loaded = checksResource.data.value
    const remaining = loaded ? loaded.items.filter((item) => item.id !== check.id) : []
    const steppingBack = remaining.length === 0 && checksPage.value > 0
    const nextPage = steppingBack ? checksPage.value - 1 : checksPage.value
    if (loaded && !steppingBack) {
      const totalItems = Math.max(0, loaded.totalItems - 1)
      checksResource.replace({
        ...loaded,
        items: remaining,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / PAGE_SIZE)),
      })
    }
    openCheck.value = null
    goToPage(nextPage)
    emit('toast', t('aiHelper.checkDeleted'), undo)
  } catch (reason) {
    if (isUnmounted() || sessionVersion !== getAuthSessionVersion()) return
    if (isWriteOutcomeUnknown(reason)) {
      openCheck.value = null
      void checksResource.reload()
      emit('toast', { text: t('aiHelper.checkDeleteUnconfirmed'), tone: 'info' }, undo)
    } else {
      detailError.value = resolveApiError(reason, t('aiHelper.deleteError'))
    }
  } finally {
    if (!isUnmounted()) deleting.value = false
  }
}

async function restoreCheck(check: PracticeCheck, sessionVersion: number): Promise<void> {
  const stillActive = () => !isUnmounted() && sessionVersion === getAuthSessionVersion()
  if (!stillActive()) return
  try {
    await aiHelperApi.restorePracticeCheck(check.id)
    if (stillActive()) void checksResource.reload()
  } catch (reason) {
    if (!stillActive()) return
    if (!isWriteOutcomeUnknown(reason)) {
      emit('toast', { text: resolveApiError(reason, t('aiHelper.restoreCheckError')), tone: 'error' })
      return
    }

    await checksResource.reload()
    if (!stillActive()) return
    if (!checksResource.error.value && checks.value.some((item) => item.id === check.id)) return
    emit(
      'toast',
      { text: t('aiHelper.checkRestoreUnconfirmed'), tone: 'info' },
      {
        label: t('common.retry'),
        run: () => void restoreCheck(check, sessionVersion),
      },
    )
  }
}

watch(openCheck, () => {
  detailError.value = null
})
</script>
