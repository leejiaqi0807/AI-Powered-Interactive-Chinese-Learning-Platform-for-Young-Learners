<template>
  <li :class="{ 'is-student': entry.speaker === 'STUDENT' }">
    <span v-if="entry.speaker === 'XIAOMEI'" class="ai-transcript-heading">
      <span class="ai-transcript-who" lang="zh-CN">小美</span>
      <template v-if="entry.ai && !onStage">
        <span v-if="entry.reported" class="ai-reported">
          <IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}
        </span>
        <button
          v-else
          class="btn btn-ghost btn-icon btn-sm"
          type="button"
          :disabled="disabled"
          :aria-label="t('aiHelper.reportReplyTitle')"
          :aria-describedby="lineId"
          :title="t('aiHelper.reportReplyTitle')"
          data-testid="ai-transcript-report"
          @click="emit('report', entry.id)"
        >
          <IconGlyph name="flag" :size="16" />
        </button>
      </template>
    </span>
    <span v-else class="ai-transcript-who is-you">{{ t('aiHelper.you') }}</span>
    <span :id="lineId" class="ai-transcript-line" lang="zh-CN">{{ entry.chinese }}</span>
    <I18nT v-if="showTip && entry.natural" keypath="aiHelper.transcriptTip" tag="span" class="ai-transcript-tip">
      <template #text>
        <span lang="zh-CN">{{ entry.natural }}</span>
      </template>
    </I18nT>
  </li>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { I18nT } from 'vue-i18n'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { aiTalkBundle } from '@/plugins/aiTalkMessages'

import type { TalkEntry } from './xiaomeiTalk'

defineProps<{ entry: TalkEntry; onStage?: boolean; showTip?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ report: [id: number] }>()
const { t } = useLocalMessages({ aiHelper: aiTalkBundle })
const lineId = useId()
</script>

<style scoped>
.ai-transcript-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
</style>
