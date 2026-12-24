<template>
  <section
    ref="rootEl"
    class="panel ai-check-result"
    :aria-labelledby="`${baseId}-result`"
    data-testid="ai-check-result"
  >
    <header class="section-header">
      <h2 :id="`${baseId}-result`" ref="heading" class="card-title" tabindex="-1">
        {{ t('aiHelper.yourScore') }} ·
        {{ check.type === 'RECORDING' && fileName ? t('aiHelper.audioFile') : t(practiceCheckKindKey(check.type)) }} ·
        <span lang="zh-CN">{{ check.targetText }}</span>
      </h2>
      <AiResultLabel v-if="!check.pronunciation" />
    </header>
    <AiCheckScore :check="check" :meta="formatPracticeCheckMeta(check, t, fileName)" :photo="photo" />
    <div class="form-actions">
      <button v-if="!reported" class="btn btn-secondary" type="button" @click="emit('report', check)">
        <IconGlyph name="flag" :size="16" />
        {{ t('aiHelper.reportScore') }}
      </button>
      <span v-else class="ai-reported"><IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}</span>
      <button class="btn btn-primary" type="button" @click="emit('tryAgain')">{{ t('aiHelper.tryAgain') }}</button>
    </div>
    <AiNotice :text="t('aiHelper.practiceScoreNote', { notice: aiNotice })" />
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, useId } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { aiVoiceMessages } from '@/plugins/aiVoiceMessages'
import type { PracticeCheck } from '@/types/ai'
import { restoreFocusIfDropped } from '@/utils/focus'

import AiCheckScore from './AiCheckScore.vue'
import AiNotice from './AiNotice.vue'
import AiResultLabel from './AiResultLabel.vue'
import { formatPracticeCheckMeta, practiceCheckKindKey, revealResult } from './aiHelper'

defineProps<{
  check: PracticeCheck
  photo: string | null
  fileName: string | null
  reported: boolean
  aiNotice: string
}>()
const emit = defineEmits<{
  report: [check: PracticeCheck]
  tryAgain: []
}>()

const { t } = useLocalMessages({ aiHelper: aiVoiceMessages })
const baseId = useId()
const rootEl = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)

/** The form it replaces had the focus. The heading says the score is there. */
onMounted(() => {
  revealResult(rootEl.value)
  void restoreFocusIfDropped(() => heading.value, undefined, { preventScroll: true })
})
</script>
