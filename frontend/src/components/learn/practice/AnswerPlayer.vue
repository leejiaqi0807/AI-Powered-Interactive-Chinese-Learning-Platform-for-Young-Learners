<template>
  <div class="practice-player" :data-testid="`${set.type.toLowerCase()}-player`">
    <p class="practice-counter" aria-live="polite" data-testid="practice-counter">{{ counterLabel }}</p>

    <div v-if="isAgain" class="practice-combo">
      <span class="tag is-outline" data-testid="once-more">
        <IconGlyph name="retry" :size="12" />{{ t('answer.onceMore') }}
      </span>
    </div>

    <TypingStage
      v-if="isTyping && item"
      ref="typingStage"
      v-model="answer"
      v-model:typed="typed"
      :set-id="set.id"
      :revision="set.revision"
      :item-key="item.key"
      :meaning="item.meaning"
      :locked="locked"
      :check="check"
      @poke="hint.poke"
    />

    <QuestionStage
      v-else-if="question"
      v-model="answer"
      v-model:audio-failed="audioFailed"
      :question="question"
      :locked="locked"
      :check="check"
      :draggable-tiles="isSentence"
      :ruled-out="hint.ruledOut.value"
    />

    <PracticeHint
      :active="!check"
      :hint="hint"
      :type="set.type"
      :options="question?.options.map((option) => option.text)"
      :report-context="hintReportContext(set, item ?? undefined)"
    />

    <PracticeVerdict
      v-if="check"
      :id="`${baseId}-verdict`"
      :check="check"
      :skipped="answer === null"
      :audio-failed="check.audioFailed"
      :comes-back="comesBack"
    />
    <p v-if="run.error.value" class="field-error" role="alert">{{ run.error.value }}</p>

    <div class="practice-footer">
      <div v-if="!check" class="btn-group">
        <button
          v-if="isSentence || isTyping"
          class="btn btn-secondary"
          type="button"
          :disabled="run.busy.value"
          :aria-disabled="!hasAnswer"
          data-testid="reset"
          @click="resetAnswer"
        >
          {{ t('practice.reset') }}
        </button>
        <button
          class="btn btn-secondary"
          type="button"
          :disabled="run.busy.value"
          data-testid="skip"
          @click="submit(null, null)"
        >
          {{ t('common.skip') }}
        </button>
      </div>
      <div class="practice-footer-end">
        <button
          v-if="check"
          ref="nextButton"
          class="btn btn-primary"
          type="button"
          :disabled="run.locked.value"
          :aria-busy="run.busy.value"
          :aria-describedby="`${baseId}-verdict`"
          data-testid="continue"
          @click="next"
        >
          {{ isLast ? t('common.seeResult') : t('practice.nextItem') }}
        </button>
        <div v-else class="form-actions" role="group" :aria-labelledby="`${baseId}-confidence`">
          <span :id="`${baseId}-confidence`" class="practice-confidence-label">
            {{ hint.used.value && answer !== null ? t('answer.hintUsedGuess') : t('answer.howSure') }}
          </span>
          <div class="btn-group">
            <button
              class="btn btn-secondary"
              type="button"
              :disabled="answerDisabled"
              :aria-busy="run.busy.value && submittingConfidence === 'GUESS'"
              data-testid="answer-guess"
              @click="submit(answer, 'GUESS')"
            >
              {{ t('answer.guessing') }}
            </button>
            <button
              class="btn btn-secondary"
              type="button"
              :disabled="answerDisabled || hint.used.value"
              :aria-busy="run.busy.value && submittingConfidence === 'SURE'"
              data-testid="answer-sure"
              @click="submit(answer, 'SURE')"
            >
              {{ t('answer.sure') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowReactive, shallowRef, useId, useTemplateRef, watch } from 'vue'

import { practiceApi } from '@/api/learn'
import IconGlyph from '@/components/common/IconGlyph.vue'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { practiceAnswerMessages } from '@/plugins/practiceAnswerMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { AnswerCheck, AnswerConfidence, PracticeItemAnswer, PracticeSet, QuestionView } from '@/types/learn'
import { focusStayedOrDropped } from '@/utils/focus'
import { useAnswerKeys } from '@/utils/questionShortcut'

import PracticeHint from './PracticeHint.vue'
import PracticeVerdict from './PracticeVerdict.vue'
import TypingStage from './TypingStage.vue'
import type { PracticeCompletion } from './practiceTypes'
import { usePracticeRun } from './usePracticeRun'
import { hintReportContext, useStuckHint } from './useStuckHint'

/**
 * Listening, sentence building and pinyin typing share grading, hints and the retry queue. A Listening item whose audio
 * did not play can be skipped without counting: the server only shows its answer. The finished run goes out with its
 * tally (no recap: the done card says instead whether anything went to Revision).
 */
const props = defineProps<{ set: PracticeSet }>()
const emit = defineEmits<{ finished: [completion: PracticeCompletion] }>()

const { t } = useLocalMessages({ practice: practiceMessages, answer: practiceAnswerMessages })
const baseId = useId()
// Each signed run mounts a fresh player.
const isListening = props.set.type === 'LISTENING'
const isSentence = props.set.type === 'DRAG_DROP'
const isTyping = props.set.type === 'TYPING'
const run = usePracticeRun(props.set, t)
const queue = shallowReactive([...props.set.items])
const firstRetry = queue.length
const position = ref(0)
const item = computed(() => queue[position.value] ?? null)
const isLast = computed(() => position.value >= queue.length - 1)
const isAgain = computed(() => item.value !== null && position.value >= firstRetry)

const answers: PracticeItemAnswer[] = []
const tally = { answered: 0, revisionItems: 0, unsure: false }
/** The answer whose check was sent but not confirmed; sending the same one again gets its receipt. */
let unconfirmed: PracticeItemAnswer | null = null
const answer = ref<string | null>(null)
const typed = ref('')
const check = shallowRef<(AnswerCheck & { audioFailed: boolean }) | null>(null)
const submittingConfidence = ref<AnswerConfidence | null>(null)
const audioFailed = ref(false)
const nextButton = useTemplateRef<HTMLButtonElement>('nextButton')
const typingStage = useTemplateRef<InstanceType<typeof TypingStage>>('typingStage')
const locked = computed(() => check.value !== null || run.busy.value)
const comesBack = computed(
  () => check.value?.correct === true && check.value.effectiveConfidence === 'GUESS' && !isAgain.value,
)
const hint = useStuckHint({
  itemKey: computed(() => (item.value ? position.value + ':' + item.value.key : null)),
  budgetKey: computed(() => item.value?.key ?? null),
  open: computed(() => !locked.value && item.value !== null),
  load: () => practiceApi.hint(props.set.type, props.set.id, item.value?.key ?? '', props.set),
})
const answerDisabled = computed(() => answer.value === null || run.busy.value || hint.loading.value)

watch(answer, hint.poke)

const counterLabel = computed(() => {
  const values = { current: position.value + 1, total: queue.length }
  if (isTyping) return t('answer.wordOf', values)
  return t(isSentence ? 'practice.sentenceOf' : 'practice.questionOf', values)
})

const question = computed<QuestionView | null>(() => {
  const current = item.value
  if (!current || isTyping) return null
  return {
    ...current,
    id: position.value,
    answerKind: isSentence ? 'BUILD' : 'CHOICE',
    type: isSentence ? 'TRANSLATE_BUILD' : null,
  }
})

useAnswerKeys({ question, answer, check, ruledOut: hint.ruledOut, blocked: () => run.locked.value, next })

const hasAnswer = computed(() => answer.value !== null || (isTyping && typed.value !== ''))
defineExpose(run.navigation(() => position.value > 0 || check.value !== null || hasAnswer.value))

function clearAnswer(): void {
  answer.value = null
  if (isTyping) {
    typed.value = ''
    typingStage.value?.focusInput()
  }
}

function resetAnswer(): void {
  if (locked.value || !hasAnswer.value) return
  run.clearError()
  clearAnswer()
}

async function submit(value: string | null, confidence: AnswerConfidence | null): Promise<void> {
  const current = item.value
  if (!current || locked.value) return
  const skipAudio = value === null && isListening && audioFailed.value
  const sent = { itemKey: current.key, answer: value, confidence, ...(skipAudio && { audioFailed: true }) }
  const focusAtSubmit = document.activeElement
  submittingConfidence.value = confidence
  // run.check never rejects: a failure resolves to null and shows in run.error.
  const verdict = await run.check(sent)
  submittingConfidence.value = null
  if (!verdict) {
    if (run.outcomeUnknown.value) unconfirmed = sent
    return
  }
  if (unconfirmed && JSON.stringify(unconfirmed) !== JSON.stringify(sent)) tally.unsure = true
  unconfirmed = null
  answer.value = value
  // Retrying playback after a skip cannot change the verdict.
  check.value = { ...verdict, audioFailed: skipAudio }
  if (!verdict.correct && !skipAudio) tally.revisionItems += 1
  if (!isAgain.value) {
    answers.push({ itemKey: current.key, answer: value })
    if (value !== null) tally.answered += 1
    if (comesBack.value) queue.push(current)
  }
  await nextTick()
  if (focusStayedOrDropped(focusAtSubmit)) nextButton.value?.focus()
}

async function next(): Promise<void> {
  if (!check.value || run.locked.value) return
  if (!isLast.value) {
    position.value += 1
    check.value = null
    audioFailed.value = false
    clearAnswer()
    return
  }
  const result = await run.complete(answers)
  if (result) emit('finished', { result, tally })
}
</script>
