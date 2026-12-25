<template>
  <AppOverlay
    variant="drawer"
    size="lg"
    :title="t('aiHelper.history')"
    :subtitle="t('aiHelper.historyHint')"
    :loading="pending"
    test-id="chat-history"
    @close="emit('close')"
  >
    <StatePanel v-if="pending" tone="loading" :title="t('common.loadingTitle')" />
    <StatePanel v-else-if="error" tone="error" :title="t('aiHelper.historyError')" :message="error" @retry="reload" />
    <StatePanel v-else-if="!items.length" tone="empty" icon="history" :title="t('aiHelper.historyEmpty')" />
    <template v-else>
      <p v-if="clearError && !confirmingId" class="field-error" role="alert">{{ t('aiHelper.historyChanged') }}</p>
      <ol class="row-list ai-history-list">
        <li v-for="turn in items" :key="turn.chatMessageId">
          <details>
            <summary>
              <span class="row-list-copy">
                <time class="type-caption" :datetime="turn.createdAt">{{ formatDateTime(turn.createdAt) }}</time>
                <strong>{{ turn.question || t('aiHelper.missingQuestion') }}</strong>
              </span>
              <IconGlyph name="chevronDown" :size="16" />
            </summary>
            <div class="ai-message is-bot">
              <p class="ai-message-who">SparkBot <AiResultLabel /></p>
              <p class="ai-answer">{{ turn.answer || t('aiHelper.missingAnswer') }}</p>
              <span v-if="turn.reported || reported.has(turn.chatMessageId)" class="ai-reported"
                ><IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}</span
              >
              <button v-else class="btn btn-ghost btn-sm" type="button" @click="emit('report', turn.chatMessageId)">
                <IconGlyph name="flag" :size="16" />{{ t('aiSafety.report') }}
              </button>
            </div>
          </details>
        </li>
      </ol>
      <PaginationBar
        :page="displayedPage"
        :total-pages="totalPages"
        :label="t('aiHelper.history')"
        @update:page="goToPage"
      />
      <button
        v-if="displayedPage === 0"
        class="btn btn-ghost btn-sm ai-history-clear"
        type="button"
        data-testid="clear-chats"
        @click="confirmClear"
      >
        <IconGlyph name="trash" :size="16" />{{ t('aiHelper.clearChats') }}
      </button>
    </template>
  </AppOverlay>
  <ConfirmDialog
    v-if="confirmingId"
    tone="danger"
    :title="t('aiHelper.clearTitle')"
    :message="t('aiHelper.clearMessage')"
    :confirm-label="t('aiHelper.clearChats')"
    :busy="clearing"
    :error="clearError"
    @cancel="cancelClear"
    @confirm="clear"
  />
</template>

<script setup lang="ts">
import { ref } from 'vue'

import { aiHelperApi } from '@/api/ai'
import AppOverlay from '@/components/common/AppOverlay.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource, useServerPage } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { aiAskBundle } from '@/plugins/aiAskMessages'
import { apiErrorStatus } from '@/utils/apiError'
import { formatDateTime } from '@/utils/format'
import AiResultLabel from './AiResultLabel.vue'

/** `reported`: the answers reported on this visit; `turn.reported` covers the ones before it. */
defineProps<{ reported: ReadonlySet<number> }>()
const emit = defineEmits<{ close: []; report: [id: number]; cleared: [] }>()
const { t } = useLocalMessages({ aiHelper: aiAskBundle })
const page = ref(0)
const history = useResource(() => aiHelperApi.chatHistory(page.value))
const { pending, error, reload } = history
const { items, displayedPage, totalPages, goToPage } = useServerPage(history, page, { stepBackFromEmpty: true })
const { guardRequest } = useStaleGuard()
const confirmingId = ref<number | null>(null)
const clearing = ref(false)
const { failure, error: clearError } = useRequestFailure()

function confirmClear(): void {
  if (pending.value || displayedPage.value !== 0) return
  failure.value = null
  confirmingId.value = items.value[0]?.chatMessageId ?? null
}

function cancelClear(): void {
  confirmingId.value = null
  failure.value = null
}

async function clear(): Promise<void> {
  if (clearing.value || !confirmingId.value) return
  const isStale = guardRequest()
  clearing.value = true
  failure.value = null
  try {
    await aiHelperApi.clearChats(confirmingId.value)
    if (!isStale()) emit('cleared')
  } catch (reason) {
    if (isStale()) return
    failure.value = { reason }
    if (apiErrorStatus(reason) === 409) {
      confirmingId.value = null
      void reload()
    }
  } finally {
    clearing.value = false
  }
}
</script>
