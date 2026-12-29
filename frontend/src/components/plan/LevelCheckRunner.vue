<template>
  <div class="focus-stage plan-check" :class="layoutClass">
    <StatePanel
      v-if="error && !question"
      heading-tag="h2"
      tone="error"
      :title="t('plan.check.loadError')"
      :message="error"
      spacious
      @retry="restart"
    />
    <StatePanel
      v-else-if="!question"
      heading-tag="h2"
      tone="loading"
      :title="t('plan.check.loading')"
      :message="t('plan.check.loadingHint')"
      spacious
    />
    <template v-else>
      <p v-if="eyebrow" class="page-eyebrow"><CjkText :text="eyebrow" /></p>
      <QuestionStage
        v-model="choice"
        v-model:audio-failed="audioFailed"
        :question="question"
        :locked="pending || restartable || verdict !== null"
        :check="verdict"
      />
    </template>

    <div v-if="error && question" class="callout is-danger" role="alert">
      <IconGlyph name="alert" :size="18" />
      <span>{{ error }}</span>
      <button v-if="restartable" ref="restartButton" class="btn btn-secondary btn-sm" type="button" @click="restart">
        {{ t('plan.retake.startAgain') }}
      </button>
    </div>
    <slot />
  </div>

  <CheckBar
    v-if="question && !restartable"
    :check="verdict"
    :can-check="choice !== null"
    :checking="pending"
    :hint="t('common.choiceKeysHint', { count: question.options.length })"
    :skip-label="t('plan.check.dontKnow')"
    :wrong-title="wrongTitle"
    :neutral="after?.feedback?.skipped"
    :note="answers.at(-1)?.audioFailed && verdict ? t('learn.audioNotCounted') : ''"
    @check="answer(selectedOptionId)"
    @skip="answer(null)"
    @continue="next"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'

import { levelCheckApi } from '@/api/learn'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CheckBar from '@/components/learn/CheckBar.vue'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { learnSharedMessages } from '@/plugins/learnSharedMessages'
import { planSetupMessages } from '@/plugins/planSetupMessages'
import type {
  AnswerCheck,
  LevelCheckAnswer,
  LevelCheckResult,
  LevelCheckStep,
  MandarinLevel,
  QuestionView,
} from '@/types/learn'
import { hasServerMessage, resolveApiError } from '@/utils/apiError'
import { focusStayedOrDropped } from '@/utils/focus'
import { useAnswerKeys } from '@/utils/questionShortcut'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/**
 * The level check (in the setup, and the retake from My learning plan): one question per skill. After an answer, and
 * after "I don't know yet" on any question, the right option is marked in place (dark, with a white tick; a wrong pick
 * keeps a cross) with "No problem!" or "Almost!" and why, until the server says it is done. Number keys pick an answer and
 * Enter checks or goes on. The server signs each mark so saving a plan uses the same result as the check.
 */
const props = defineProps<{
  /** A retake starts at the plan's level. Without one the server picks the start. */
  startLevel?: MandarinLevel
  /** A dialog is open over the check: the keys belong to it. */
  paused?: boolean
}>()

const emit = defineEmits<{
  /** The question on screen: how many are answered and the most there can be, for the page's progress bar. */
  progress: [question: { answered: number; max: number }]
  unavailable: []
  finished: [answers: LevelCheckAnswer[], result: LevelCheckResult, runToken: string]
}>()

const { t } = useLocalMessages({ plan: planSetupMessages, learn: learnSharedMessages })

const answers = shallowRef<LevelCheckAnswer[]>([])
const audioFailed = ref(false)
const current = shallowRef<LevelCheckStep | null>(null)
const after = shallowRef<LevelCheckStep | null>(null)
const choice = ref<string | null>(null)
const pending = ref(false)
// Protect a first selection or a submitted skip even before the server returns feedback.
const hasProgress = computed(
  () => answers.value.length > 0 || choice.value !== null || (pending.value && !!current.value),
)
defineExpose({ hasProgress })
const { error, errorStatus, failure } = useRequestFailure((reason, fallback) =>
  hasServerMessage(reason, SERVER_MESSAGE.RESTART_LEVEL_CHECK)
    ? t('plan.check.outdated')
    : resolveApiError(reason, fallback),
)
const restartable = computed(() => current.value !== null && errorStatus.value === 400)
const restartButton = ref<HTMLButtonElement | null>(null)
const isStale = useStaleGuard().guardRequest()

const question = computed<QuestionView | null>(() => {
  const next = current.value?.next
  if (!next) return null
  return {
    ...next,
    answerKind: 'CHOICE',
    type: null,
    meaning: null,
    options: next.options.map((option) => ({ text: option.text, pinyin: null })),
    tiles: [],
  }
})

/** "Question 2 of 8 · Listening · 听力": the bar shows the progress, the eyebrow says it once more in words. */
const eyebrow = computed(() => {
  const step = current.value
  const skill = step?.next?.skill
  if (!step || !skill) return ''
  const label = t(`plan.skillEyebrow.${skill}`)
  return t('plan.check.question', {
    current: step.answeredCount + 1,
    total: step.maxQuestions,
    skill: skill === 'IDIOMS' ? t('plan.check.stretch', { skill: label }) : label,
  })
})

/** Single characters sit on four tiles, short Chinese answers in two columns, everything else in rows. */
const layoutClass = computed(() => {
  const options = current.value?.next?.options ?? []
  if (!options.length || !options.every((option) => /^\p{Script=Han}+$/u.test(option.text))) return undefined
  return options.every((option) => [...option.text].length === 1) ? 'has-tiles' : 'has-pairs'
})

const selectedOptionId = computed(
  () => current.value?.next?.options.find((option) => option.text === choice.value)?.id ?? null,
)

/** "No problem!" after I don't know yet, "Tricky one!" after a missed stretch question, "Almost!" otherwise. */
const wrongTitle = computed(() => {
  if (after.value?.feedback?.skipped) return t('plan.check.noProblem')
  return current.value?.next?.skill === 'IDIOMS' ? t('plan.check.tricky') : t('plan.check.almost')
})

/** The server's feedback in the shape of the shared check bar: the right answer and why. */
const verdict = computed<AnswerCheck | null>(() => {
  const feedback = after.value?.feedback
  if (!feedback) return null
  return {
    correct: feedback.correct,
    correctAnswer: feedback.correctAnswer ?? '',
    pinyin: null,
    meaning: null,
    explanation: feedback.explanation,
    effectiveConfidence: null,
  }
})

/**
 * Puts `step`'s question on screen, or ends the check when the server says it is done (also before the first question,
 * when none is published). The progress bar moves on with the next question, not while the answer to this one is shown.
 */
function show(step: LevelCheckStep): void {
  if (step.done) {
    if (!step.result || !answers.value.length || !step.runToken) emit('unavailable')
    else emit('finished', answers.value, step.result, step.runToken)
    return
  }
  current.value = step
  after.value = null
  choice.value = null
  audioFailed.value = false
  emit('progress', { answered: step.answeredCount, max: step.maxQuestions })
}

function restart(): void {
  if (pending.value) return
  answers.value = []
  current.value = after.value = null
  choice.value = null
  void request([])
}

function answer(optionId: number | null): void {
  const next = current.value?.next
  if (!next || after.value || restartable.value) return
  const unheard = optionId === null && audioFailed.value
  void request([...answers.value, { questionId: next.id, optionId, ...(unheard && { audioFailed: true }) }])
}

/** Keep the old question visible until Continue, even when this answer completes the run. */
async function request(sent: LevelCheckAnswer[]): Promise<void> {
  if (pending.value || isStale()) return
  const focusAtSubmit = document.activeElement
  pending.value = true
  failure.value = null
  try {
    const step = await levelCheckApi.next(props.startLevel, sent, current.value?.runToken)
    if (isStale()) return
    // Retain the previous signed step until the learner can see the verdict and continue or save.
    const missingSignature = (!step.done || step.result) && !step.runToken?.trim()
    if (missingSignature || (!step.done && !step.next?.options.length) || (current.value && !step.feedback)) {
      failure.value = { reason: null, fallback: () => t('plan.check.loadError') }
      return
    }
    answers.value = sent
    if (!current.value) show(step)
    else {
      after.value = step
      if (sent.at(-1)?.optionId === null) choice.value = null
    }
  } catch (reason) {
    if (isStale()) return
    failure.value = { reason, fallback: () => t('plan.check.loadError') }
    if (restartable.value) {
      await nextTick()
      if (!isStale() && focusStayedOrDropped(focusAtSubmit)) restartButton.value?.focus()
    }
  } finally {
    pending.value = false
  }
}

function next(): void {
  if (after.value) show(after.value)
}

useAnswerKeys({
  question,
  answer: choice,
  check: verdict,
  blocked: () => props.paused || pending.value || restartable.value || isStale(),
  submit: () => answer(selectedOptionId.value),
  next,
})

onMounted(restart)
</script>
