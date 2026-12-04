<template>
  <div class="focus-stage plan-check" :class="layoutClass">
    <StatePanel
      v-if="error && !question"
      heading-tag="h2"
      tone="error"
      :title="t('plan.check.loadError')"
      :message="error"
      spacious
      @retry="load"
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
  </div>

  <CheckBar
    v-if="question && !restartable"
    :check="verdict"
    :can-check="choice !== null"
    :checking="pending"
    :hint="t('common.choiceKeysHint', { count: question.options.length })"
    :skip-label="t('plan.check.dontKnow')"
    :wrong-title="wrongTitle"
    @check="answer(selectedOptionId)"
    @skip="answer(null)"
    @continue="next"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

import { levelCheckApi } from '@/api/learn'
import { getAuthSessionVersion } from '@/api/http'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CheckBar from '@/components/learn/CheckBar.vue'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { planSetupMessages } from '@/plugins/planSetupMessages'
import type { AnswerCheck, LevelCheckAnswer, LevelCheckStep, MandarinLevel, QuestionView } from '@/types/learn'
import { apiErrorStatus, resolveApiError } from '@/utils/apiError'
import { focusStayedOrDropped } from '@/utils/focus'
import { questionShortcut } from '@/utils/questionShortcut'

/**
 * The level check (setup step 4 and the retake from My learning plan): one question per skill. After an answer, and
 * after "I don't know yet" on any question, the right option is marked in place (dark, with a white tick; a wrong pick
 * keeps a cross) with "No problem!" or "Almost!" and why, until the server says it is done. Number keys pick an answer and
 * Enter checks or goes on. The server grades every answer and grades them all again when the plan is saved, so nothing
 * here decides the level. The idioms question is the stretch one.
 */
const props = defineProps<{
  startLevel: MandarinLevel
  /** A dialog is open over the check: the keys belong to it. */
  paused?: boolean
}>()

const emit = defineEmits<{
  /** The question on screen: how many are answered and the most there can be, for the page's progress bar. */
  progress: [answered: number, max: number]
  finished: [answers: LevelCheckAnswer[], result: NonNullable<LevelCheckStep['result']>, runToken: string | null]
}>()

const { t } = useLocalMessages({ plan: planSetupMessages })

const answers = ref<LevelCheckAnswer[]>([])
const current = ref<LevelCheckStep | null>(null)
const after = ref<LevelCheckStep | null>(null)
const choice = ref<string | null>(null)
const pending = ref(false)
const error = ref<string | null>(null)
const restartable = ref(false)
const restartButton = ref<HTMLButtonElement | null>(null)
const sessionVersion = getAuthSessionVersion()
let requestVersion = 0

function isCurrent(version: number): boolean {
  return version === requestVersion && sessionVersion === getAuthSessionVersion()
}

const question = computed<QuestionView | null>(() => {
  const next = current.value?.next
  if (!next) return null
  const listening = next.skill === 'LISTENING'
  return {
    id: next.id,
    answerKind: 'CHOICE',
    type: null,
    prompt: next.prompt,
    hanzi: listening ? null : next.hanzi,
    pinyin: listening ? null : next.pinyin,
    meaning: null,
    audioText: next.audioText,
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
  if (!options.length) return undefined
  if (options.every((option) => /^\p{Script=Han}$/u.test(option.text))) return 'has-tiles'
  return options.every((option) => /^\p{Script=Han}+$/u.test(option.text)) ? 'has-pairs' : undefined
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
  }
})

/**
 * Puts `step`'s question on screen, or ends the check when the server says it is done (also before the first question,
 * when none is published). The progress bar moves on with the next question, not while the answer to this one is shown.
 */
function show(step: LevelCheckStep): void {
  if (step.done && step.result) {
    emit('finished', answers.value, step.result, step.runToken ?? null)
    return
  }
  if (!step.next) {
    error.value = t('plan.check.loadError')
    return
  }
  current.value = step
  after.value = null
  choice.value = null
  restartable.value = false
  emit('progress', step.answeredCount, step.maxQuestions)
}

async function load(): Promise<void> {
  const version = ++requestVersion
  error.value = null
  restartable.value = false
  try {
    const step = await levelCheckApi.next(props.startLevel, [])
    if (isCurrent(version)) show(step)
  } catch (reason) {
    if (isCurrent(version)) error.value = resolveApiError(reason, t('plan.check.loadError'))
  }
}

function restart(): void {
  answers.value = []
  current.value = null
  after.value = null
  choice.value = null
  void load()
}

/** Checks the chosen option, or sends "I don't know yet" (`null`): either way the feedback comes back first. */
async function answer(optionId: number | null): Promise<void> {
  const next = current.value?.next
  if (!next || pending.value || after.value) return
  const focusAtSubmit = document.activeElement
  const version = ++requestVersion
  pending.value = true
  error.value = null
  restartable.value = false
  const sent = [...answers.value, { questionId: next.id, optionId }]
  try {
    const step = await levelCheckApi.next(props.startLevel, sent, current.value?.runToken ?? null)
    if (!isCurrent(version)) return
    after.value = step
    if (optionId === null) choice.value = null
    answers.value = sent
  } catch (reason) {
    if (isCurrent(version)) {
      restartable.value = apiErrorStatus(reason) === 400
      error.value = resolveApiError(reason, t('plan.check.loadError'))
      if (restartable.value) {
        void nextTick(() => {
          if (isCurrent(version) && restartable.value && focusStayedOrDropped(focusAtSubmit))
            restartButton.value?.focus()
        })
      }
    }
  } finally {
    if (isCurrent(version)) pending.value = false
  }
}

function next(): void {
  if (after.value) show(after.value)
}

/** Number keys select an option; Enter checks it or continues after feedback. */
function onKeydown(event: KeyboardEvent): void {
  if (props.paused || pending.value || restartable.value || !question.value) return
  const shortcut = questionShortcut(event)
  if (shortcut === null) return
  if (shortcut === 'enter') {
    if (after.value) {
      event.preventDefault()
      next()
    } else if (choice.value !== null) {
      event.preventDefault()
      void answer(selectedOptionId.value)
    }
    return
  }
  if (after.value) return
  const option = question.value.options[shortcut]
  if (option) choice.value = option.text
}

onMounted(() => {
  void load()
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  requestVersion += 1
  document.removeEventListener('keydown', onKeydown)
})
</script>
