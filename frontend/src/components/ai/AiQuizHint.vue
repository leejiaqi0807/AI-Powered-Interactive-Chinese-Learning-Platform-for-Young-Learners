<template>
  <div v-if="settings && settings.mode !== 'OFF' && target && (revealed || offered)" class="ai-hint">
    <div
      v-if="revealed"
      ref="card"
      class="ai-hint-card"
      role="status"
      aria-live="polite"
      tabindex="-1"
      data-testid="ai-quiz-hint"
    >
      <p class="ai-hint-title"><IconGlyph name="hint" :size="16" />{{ t('hintChrome.hintTitle') }}</p>
      <p class="ai-hint-text">{{ t('aiHelper.hintRuleOut', { number: target.index + 1, option: target.option }) }}</p>
    </div>
    <div v-else class="ai-hint-offer" role="status" data-testid="ai-quiz-hint-offer">
      <IconGlyph name="hint" :size="16" />
      <span>{{ settings.mode === 'ON_REQUEST' ? t('hintChrome.hintOfferAsk') : t('hintChrome.hintOffer') }}</span>
      <button
        ref="showButton"
        class="btn btn-secondary btn-sm"
        type="button"
        data-testid="ai-quiz-hint-show"
        @click="requestHint(target.index, target.optionIndex)"
      >
        {{ t('hintChrome.showHint') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, watch } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useHintOffer } from '@/composables/useHintOffer'
import { useHintSettings } from '@/composables/useHintSettings'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { aiGeneratorMessages } from '@/plugins/aiGeneratorMessages'
import { hintChromeMessages } from '@/plugins/hintChromeMessages'
import type { ChoiceQuestion } from '@/types/ai'

const props = defineProps<{
  questions: readonly ChoiceQuestion[]
  answers: readonly (number | null)[]
  ruledOut: Readonly<Partial<Record<number, number>>>
  checked: boolean
  paused?: boolean
}>()
const emit = defineEmits<{ ruleOut: [index: number, optionIndex: number] }>()

const { t } = useLocalMessages({ aiHelper: aiGeneratorMessages, hintChrome: hintChromeMessages })
const { settings } = useHintSettings()
const card = ref<HTMLElement | null>(null)
const showButton = ref<HTMLButtonElement | null>(null)

function requestHint(index: number, optionIndex: number): void {
  const hadFocus = document.activeElement === showButton.value
  emit('ruleOut', index, optionIndex)
  if (hadFocus) {
    void nextTick(() => {
      if (revealed.value) card.value?.focus({ preventScroll: true })
    })
  }
}

/** The first question still to answer, -1 when there is none. Answers to later questions leave it, and its offer, alone. */
const openIndex = computed(() => (props.checked ? -1 : props.answers.indexOf(null)))
/** A wrong option of that question to rule out: with three options, another wrong one is left. */
const target = computed(() => {
  const index = openIndex.value
  const question = props.questions[index]
  if (!question) return null
  const optionIndex = question.options.findIndex((option) => option !== question.answer)
  return { index, optionIndex, option: question.options[optionIndex]! }
})

const active = ref(true)
onActivated(() => {
  active.value = true
})
onDeactivated(() => {
  active.value = false
})

const revealed = computed(() => target.value !== null && props.ruledOut[target.value.index] !== undefined)
const { offered, poke } = useHintOffer({
  settings,
  // Each new quiz computes a fresh target even if its first unanswered index is unchanged.
  itemKey: target,
  open: computed(() => {
    const limit = settings.value?.perSet
    return (
      active.value &&
      !props.paused &&
      target.value !== null &&
      !revealed.value &&
      (!limit || Object.keys(props.ruledOut).length < limit)
    )
  }),
})

// An answer is progress: the learner is not stuck, so an automatic offer waits again.
watch(() => [...props.answers], poke)
</script>
