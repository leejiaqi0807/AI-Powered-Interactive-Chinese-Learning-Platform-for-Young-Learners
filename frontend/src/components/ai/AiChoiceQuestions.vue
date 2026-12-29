<template>
  <ol class="ai-questions" :class="{ 'is-two': sideBySide }">
    <li v-for="(question, index) in questions" :key="index" class="ai-question">
      <fieldset>
        <legend class="ai-question-text">{{ index + 1 }}. {{ question.question }}</legend>
        <div class="ai-options">
          <label
            v-for="(option, optionIndex) in question.options"
            :key="optionIndex"
            class="ai-option"
            :class="marks[index]?.[optionIndex]"
          >
            <input
              v-model="answers[index]"
              class="sr-only"
              type="radio"
              :name="`${baseId}-q${index}`"
              :value="optionIndex"
              :disabled="checked || marks[index]?.[optionIndex] === 'is-ruled-out'"
            />
            <!-- One marking everywhere: the right answer has the tick, the learner's wrong pick the cross. -->
            <template v-if="marks[index]?.[optionIndex] === 'is-correct'">
              <IconGlyph name="check" :size="14" />
              <span class="sr-only">{{ `${t('aiHelper.markCorrectAnswer')} ` }}</span>
            </template>
            <template v-else-if="marks[index]?.[optionIndex] === 'is-incorrect'">
              <IconGlyph name="close" :size="14" />
              <span class="sr-only">{{ `${t('aiHelper.markYourAnswer')} ` }}</span>
            </template>
            <span>{{ option }}</span>
            <span v-if="marks[index]?.[optionIndex] === 'is-ruled-out'" class="sr-only">{{
              ` ${t('aiHelper.hintRuledOut')}`
            }}</span>
          </label>
        </div>
        <p v-if="checked && question.note" class="ai-question-note">{{ question.note }}</p>
      </fieldset>
    </li>
  </ol>

  <AiQuizHint
    v-if="hints"
    :settings="settings"
    :questions="questions"
    :answers="answers"
    :ruled-out="ruledOut"
    :checked="checked"
    :paused="paused"
    @rule-out="(index, option) => (ruledOut[index] = option)"
  />

  <footer class="ai-result-foot">
    <p ref="footStatus" :class="{ 'is-checked': checked }" role="status" aria-live="polite" tabindex="-1">
      {{ footText }}
    </p>
    <button class="btn btn-primary btn-sm" type="button" :disabled="checked || !allAnswered" @click="check">
      <IconGlyph name="check" :size="16" />
      {{ t('aiHelper.checkAnswers') }}
    </button>
  </footer>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { usePlayerHintSettings } from '@/composables/useHintSettings'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { aiGeneratorMessages } from '@/plugins/aiGeneratorMessages'
import type { ChoiceQuestion } from '@/types/ai'

import AiQuizHint from './AiQuizHint.vue'

/**
 * SparkBot's multiple-choice questions (Quick quiz, the Story's check), checked in the browser once every question has
 * an answer. Checking marks every question at once and ends the quiz: the right answer has a tick, a wrong pick a
 * cross, and each question shows its note. The Quick quiz also offers one hint per question, within the learner's hint
 * budget. Checking and ruling out options both happen locally.
 */
const props = defineProps<{
  questions: readonly ChoiceQuestion[]
  /** The Story sets its questions side by side. */
  sideBySide?: boolean
  /** Enable the Quick quiz's optional hints. */
  hints?: boolean
  /** Pause the hint timer while the parent regenerates a new quiz. */
  paused?: boolean
}>()

const { t } = useLocalMessages({ aiHelper: aiGeneratorMessages })
const baseId = useId()

const answers = ref<(number | null)[]>([])
/** Each question can have one hint, which rules out one option. */
const ruledOut = ref<Partial<Record<number, number>>>({})
const settings = usePlayerHintSettings(() => !!props.hints)
const checked = ref(false)
const footStatus = ref<HTMLElement | null>(null)

// The icon, screen reader text and colour must always describe the same choice.
const marks = computed(() =>
  props.questions.map((question, index) =>
    question.options.map((text, option) => {
      const picked = answers.value[index] === option
      if (checked.value) {
        if (text === question.answer) return 'is-correct'
        return picked ? 'is-incorrect' : null
      }
      // Keep an answer chosen while hints were off when the learner turns them back on.
      if (picked) return 'is-selected'
      return settings.value && ruledOut.value[index] === option ? 'is-ruled-out' : null
    }),
  ),
)

const answeredCount = computed(() => answers.value.filter((answer) => answer !== null).length)
const allAnswered = computed(() => answeredCount.value === props.questions.length)
const correctCount = computed(
  () => props.questions.filter(({ options, answer }, index) => answers.value[index] === options.indexOf(answer)).length,
)
const footText = computed(() => {
  const total = props.questions.length
  if (!checked.value) return t('aiHelper.answered', { done: answeredCount.value, total })
  return correctCount.value === total
    ? t('aiHelper.quizAllCorrect', { correct: total, total })
    : t('aiHelper.quizScore', { correct: correctCount.value, total })
})

watch(
  () => props.questions,
  (questions) => {
    answers.value = questions.map(() => null)
    ruledOut.value = {}
    checked.value = false
  },
  { immediate: true },
)

function check(): void {
  checked.value = true
  void nextTick(() => footStatus.value?.focus({ preventScroll: true }))
}
</script>
