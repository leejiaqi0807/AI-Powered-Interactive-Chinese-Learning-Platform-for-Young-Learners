<template>
  <FocusFooter class="learn-checkbar" :tone="tone" data-testid="check-bar">
    <template #start>
      <div v-if="check" :id="feedbackId" class="learn-checkbar-feedback" role="status" aria-live="polite">
        <span class="learn-checkbar-icon" aria-hidden="true">
          <IconGlyph :name="check.correct ? 'check' : tone === 'done' ? 'hint' : 'close'" :size="26" />
        </span>
        <div class="learn-checkbar-copy">
          <p class="learn-checkbar-title">{{ title }}</p>
          <p v-if="!check.correct && answerLine" class="learn-checkbar-answer">
            <span :lang="hasHan(check.correctAnswer) ? 'zh-CN' : undefined">{{ check.correctAnswer }}</span>
            <span v-if="showPinyin" lang="zh-Latn"> · {{ check.pinyin }}</span>
            <span v-if="check.meaning && check.meaning !== check.correctAnswer"> · {{ check.meaning }}</span>
          </p>
          <p v-if="check.explanation" class="learn-checkbar-explanation"><CjkText :text="check.explanation" /></p>
          <p v-if="note" class="learn-checkbar-explanation" data-testid="answer-note">{{ note }}</p>
        </div>
      </div>
      <button
        v-else
        ref="skipButton"
        class="btn btn-secondary btn-lg"
        type="button"
        :disabled="checking"
        data-testid="skip"
        @click="emit('skip')"
      >
        {{ skipLabel || t('common.skip') }}
      </button>
    </template>

    <!-- While answering, the middle holds the question's hint (a block) or a short note. -->
    <template v-if="$slots.middle && !check" #middle><slot name="middle" /></template>
    <template v-else-if="hint && !check" #default>{{ hint }}</template>

    <template #end>
      <button
        v-if="!check"
        ref="checkButton"
        class="btn btn-primary btn-lg"
        type="button"
        :disabled="!canCheck || checking"
        :aria-busy="checking"
        data-testid="check"
        @click="emit('check')"
      >
        {{ t('common.checkAnswer') }}
      </button>
      <button
        v-else
        ref="continueButton"
        class="btn btn-primary btn-lg"
        type="button"
        :disabled="checking"
        :aria-busy="checking"
        :aria-describedby="feedbackId"
        data-testid="continue"
        @click="emit('continue')"
      >
        {{ continueLabel || t('learn.continue') }}
      </button>
    </template>
  </FocusFooter>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnSharedMessages } from '@/plugins/learnSharedMessages'
import type { AnswerCheck } from '@/types/learn'
import { hasHan } from '@/utils/cjkText'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'

/**
 * The footer under a question of a lesson, Revision and the level check: [Skip] left and [Check] right while answering,
 * then a band with the verdict and why on the left and [Continue] on the right. The right option is marked in place on
 * the question, so the band does not repeat it; only an answer that cannot be marked there (a sentence built from
 * tiles, `answerLine`) is written under the title. The verdict is announced; Continue takes the focus unless the
 * learner moved it, so Enter moves on. The `middle` slot keeps keyboard instructions or an offered hint in the footer
 * while answering.
 */
interface Props {
  check: AnswerCheck | null
  canCheck: boolean
  checking: boolean
  /** A short line between the buttons while answering, without a `middle` slot: the keys, or a checkpoint's rule. */
  hint?: string
  continueLabel?: string
  /** The verdict line of a right answer ("Correct!" in Revision); by default "Nice!". */
  correctTitle?: string
  /** The verdict line of a wrong answer ("Almost!" in the level check); by default "Not quite.". */
  wrongTitle?: string
  /** The skip button ("I don’t know yet" in the level check). */
  skipLabel?: string
  /** The answer was skipped: the verdict says "Skipped". */
  skipped?: boolean
  /** Nothing was answered and nothing is held against the learner ("I don’t know yet"): a neutral band, without a cross. */
  neutral?: boolean
  /** Writes the right answer under the title ("Correct answer: …"): for an answer the question cannot mark in place. */
  answerLine?: boolean
  /** A line after the explanation: what happens to the question now ("It stays on your Revision list."). */
  note?: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  check: []
  skip: []
  continue: []
}>()

const { t } = useLocalMessages({ learn: learnSharedMessages })
const feedbackId = `${useId()}-feedback`
const skipButton = ref<HTMLButtonElement | null>(null)
const checkButton = ref<HTMLButtonElement | null>(null)
const continueButton = ref<HTMLButtonElement | null>(null)
const actionButtons = [skipButton, checkButton, continueButton] as const
let focusAtRequest: Element | null = null

const tone = computed(() => {
  if (!props.check) return null
  if (props.check.correct) return 'correct'
  return props.neutral ? 'done' : 'wrong'
})

const title = computed(() => {
  if (props.check?.correct) return props.correctTitle || t('learn.nice')
  if (props.skipped) return t('learn.skipped')
  if (props.wrongTitle) return props.wrongTitle
  return props.answerLine ? t('learn.correctAnswer') : t('learn.notQuite')
})

/** The pinyin on the answer line, unless the answer is the pinyin itself. */
const showPinyin = computed(() => Boolean(props.check?.pinyin && props.check.pinyin !== props.check.correctAnswer))

watch(
  () => props.checking,
  (checking) => {
    if (checking) {
      focusAtRequest = document.activeElement
      return
    }
    const target = actionButtons.find((button) => button.value && button.value === focusAtRequest)
    if (target && (!props.check || target.value === continueButton.value))
      void restoreFocusIfDropped(() => target.value)
  },
  { flush: 'sync' },
)

watch(
  () => props.check,
  (check) => {
    if (!check) return
    // Keep the learner's place if they tabbed elsewhere while the answer was being graded.
    if (focusStayedOrDropped(focusAtRequest)) continueButton.value?.focus()
  },
  { flush: 'post' },
)
</script>
