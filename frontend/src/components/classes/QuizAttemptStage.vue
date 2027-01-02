<template>
  <div class="focus-stage">
    <h1 class="sr-only">{{ t('classPlayer.quiz.title', { lesson: session.quiz.lessonTitle }) }}</h1>
    <DataNotice :error="error || (submitConflict ? submitError : null)">
      <template v-if="conflict || submitConflict" #actions>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          data-testid="quiz-reload"
          :disabled="busy"
          @click="emit('reload')"
        >
          {{ t('classPlayer.quiz.reload') }}
        </button>
      </template>
    </DataNotice>

    <!-- Keyed with its answers, so the next question rises in instead of changing its words in place. -->
    <div :key="`q-${question.id}`" class="class-quiz-question">
      <div class="class-player-row">
        <p class="page-eyebrow" data-testid="quiz-position">
          {{ t('classPlayer.quiz.position', { number: index + 1, total: session.questions.length }) }}
        </p>
        <button
          v-if="!isTypedQuestion(question.type)"
          type="button"
          class="btn btn-link btn-sm"
          data-testid="quiz-clear"
          :disabled="busy || (!answered && unconfirmedClear === null)"
          @click="choose(question.id, null)"
        >
          {{ t('classPlayer.quiz.clear') }}
        </button>
      </div>
      <h2 ref="questionHeading" class="focus-title" tabindex="-1"><CjkText :text="questionParts.title" /></h2>
      <div v-if="questionParts.aside || instruction || question.audioUrl" class="class-player-row">
        <p v-if="questionParts.aside || instruction" class="class-focus-sub">
          <template v-if="questionParts.aside"><CjkText :text="questionParts.aside" />&nbsp;</template>
          {{ instruction }}
        </p>
        <button
          v-if="question.audioUrl"
          type="button"
          class="btn btn-secondary btn-sm"
          @click="playAudio(question.audioUrl)"
        >
          <IconGlyph name="audio" :size="16" />{{ t('classPlayer.quiz.playAudio') }}
        </button>
      </div>
    </div>

    <DataNotice v-if="failedUrl" :error="t('classPlayer.quiz.audioError')" />
    <img
      v-if="question.imageUrl && !pictureFailed"
      :key="question.id"
      ref="questionPicture"
      class="class-quiz-image"
      :src="question.imageUrl"
      :alt="t('classPlayer.quiz.imageAlt')"
      @error="onPictureError"
    />
    <DataNotice v-else-if="question.imageUrl" :error="t('classPlayer.quiz.imageError')" @retry="retryPicture" />

    <div v-if="isTypedQuestion(question.type)" :key="`a-${question.id}`" class="field class-quiz-typed">
      <label class="field-label" :for="`answer-${question.id}`">{{ t('classPlayer.quiz.answerLabel') }}</label>
      <input
        :id="`answer-${question.id}`"
        v-model="currentTypedAnswer"
        class="input cjk-text"
        maxlength="1000"
        autocomplete="off"
        :disabled="locked"
        @compositionstart="offer.poke()"
        @compositionupdate="offer.poke()"
        @blur="onTypedBlur"
        @keydown.enter="onTypedEnter"
      />
      <CharacterPicker v-model="currentTypedAnswer" :disabled="locked" :limit="1000" />
    </div>
    <div
      v-else
      :key="`o-${question.id}`"
      class="class-quiz-options"
      role="radiogroup"
      :aria-label="question.text"
      @keydown="onOptionGroupKeydown"
    >
      <button
        v-for="(option, optionIndex) in optionDisplay"
        :key="option.id"
        type="button"
        role="radio"
        class="option-row"
        :aria-checked="chosen[question.id] === option.id"
        :aria-disabled="savingOption || undefined"
        :tabindex="optionIndex === tabStop ? 0 : -1"
        :data-testid="`quiz-option-${option.id}`"
        :disabled="locked"
        @click="choose(question.id, option.id)"
      >
        <span class="option-keycap" aria-hidden="true">{{ optionIndex + 1 }}</span>
        <span class="class-quiz-option-copy">
          <span class="class-quiz-option-text"><CjkText :text="option.main" /></span>
          <span v-if="option.sub" class="type-caption">{{ option.sub }}</span>
        </span>
      </button>
    </div>

    <FocusFooter>
      <template #start>
        <button
          type="button"
          class="btn btn-secondary btn-lg"
          :disabled="index === 0 || busy || unconfirmedClear !== null"
          @click="goTo(index - 1)"
        >
          {{ t('classPlayer.quiz.previous') }}
        </button>
      </template>
      <!-- A submit that failed says so here, beside the button that tries again. -->
      <template v-if="submitError && !submitConflict" #default>
        <span class="focus-footer-error" role="alert" data-testid="quiz-submit-error">{{ submitError }}</span>
      </template>
      <template v-else-if="settings && question.hasHint && (offer.offered.value || hints[question.id])" #middle>
        <HintPanel
          variant="class"
          :hint-key="question.id"
          :offered="offer.offered.value"
          :text="hints[question.id] ?? null"
          :loading="hintLoadingIds.has(question.id)"
          :error="hintError"
          :footnote="t('classPlayer.hint.changeInAccount')"
          :report-context="hintContext"
          :reported="reportedHintIds.has(question.id)"
          :own-toast="false"
          @show="showHint(question.id)"
          @reported="onHintReported(question.id)"
        />
      </template>
      <template v-else-if="isLast && remaining === 0" #default>
        <span role="status">{{ t('classPlayer.quiz.allAnswered') }}</span>
      </template>
      <template #end>
        <!-- Each question is answered before the next one: Next waits for the answer (and its save). -->
        <button
          v-if="!isLast"
          type="button"
          class="btn btn-primary btn-lg"
          :disabled="!canGoOn"
          data-testid="quiz-next"
          @click="goTo(index + 1)"
        >
          {{ t('classPlayer.quiz.next') }}
        </button>
        <button
          v-else
          ref="submitButton"
          type="button"
          class="btn btn-primary btn-lg"
          :disabled="remaining > 0 || busy"
          :aria-busy="submitting"
          data-testid="quiz-submit"
          @click="submit"
        >
          {{ t('classPlayer.quiz.submit') }}
        </button>
      </template>
    </FocusFooter>
  </div>
</template>

<script setup lang="ts">
import CharacterPicker from '@/components/learn/CharacterPicker.vue'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'

import { studentClassesApi } from '@/api/classes'
import { useQuizAudio } from '@/components/classes/useQuizAudio'
import { attemptOutdated, attemptOver, useQuizAttempt } from '@/components/classes/useQuizAttempt'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import CjkText from '@/components/learning/CjkText.vue'
import HintPanel from '@/components/learning/HintPanel.vue'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useHintOffer } from '@/composables/useHintOffer'
import { usePlayerHintSettings } from '@/composables/useHintSettings'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, type RequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import type { QuizResult, QuizSession } from '@/types/classes'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { isTypedQuestion, verifyQuizAttempt } from '@/utils/classes'
import { focusStayedOrDropped, hasControlFocus, restoreFocusIfDropped } from '@/utils/focus'
import { ratioPercent } from '@/utils/format'
import { isPlainKey, useQuestionShortcuts } from '@/utils/questionShortcut'

/** A question that already says what to do ("Listen, then choose the phrase you hear.") needs no second line. */
const SAYS_WHAT_TO_DO = /\b(choose|pick|select|type|write)\b/i
/** Arrow keys move through the answers: down and right to the next one, up and left to the one before. */
const ARROW_STEPS: ReadonlyMap<string, 1 | -1> = new Map<string, 1 | -1>([
  ['ArrowDown', 1],
  ['ArrowRight', 1],
  ['ArrowUp', -1],
  ['ArrowLeft', -1],
])

const props = defineProps<{
  session: QuizSession
  /** The place of the question that opens first. */
  startAt: number
  error: string | null
  conflict: boolean
  leaveOpen: boolean
  leaving: boolean
}>()

const emit = defineEmits<{
  failure: [failure: RequestFailure | null]
  saved: [updatedAt: string]
  reload: []
  progress: [percent: number]
  submitting: [busy: boolean]
  submitted: [result: QuizResult]
  toast: [message: string]
}>()

const { t } = useLocalMessages({ classPlayer: classPlayerMessages })

const index = ref(props.startAt)
const hints = ref<Record<number, string>>({})
const navigating = ref(false)
const submitting = ref(false)
const submitButton = ref<HTMLButtonElement | null>(null)
const hintLoadingIds = reactive(new Set<number>())
const reportedHintIds = reactive(new Set<number>())
const { failure: hintFailure, error: hintError } = useRequestFailure()
const { failure: submitFailure, error: submitError, errorStatus: submitStatus } = useRequestFailure()
const submitConflict = computed(() => attemptOutdated(submitStatus.value))
const { session: account, isStale } = useStaleGuard().captureSession()
const ownsAttempt = () => !isStale()

// The page opens only a quiz with questions, and the index stays within them.
const question = computed(() => props.session.questions[index.value]!)
const isLast = computed(() => index.value >= props.session.questions.length - 1)
const questionHeading = ref<HTMLHeadingElement | null>(null)
const questionPicture = ref<HTMLImageElement | null>(null)
const pictureFailed = ref(false)
const { failedUrl, play: playAudio, stop: stopAudio } = useQuizAudio()
watch(question, () => {
  pictureFailed.value = false
})

function onPictureError(event: Event): void {
  if (event.currentTarget === questionPicture.value) pictureFailed.value = true
}

function retryPicture(): void {
  // The error panel and its Retry button leave the page when the new image is requested.
  questionHeading.value?.focus({ preventScroll: true })
  pictureFailed.value = false
}

function focusQuestion(): void {
  questionHeading.value?.focus()
}

// A question takes the focus over from the control that opened it, which also brings its text into view. Next still
// holds the focus at this point, although it is disabled until the question is answered: the browser drops it later.
let openedFrom: Element | null = null
watch(
  question,
  () => {
    if (focusStayedOrDropped(openedFrom)) focusQuestion()
  },
  { flush: 'post' },
)

const pausing = ref(false)
const locked = computed(() => navigating.value || submitting.value || props.leaving || pausing.value)

const {
  chosen,
  typed,
  savingOption,
  unconfirmedClear,
  hasUnsaved,
  saveForLater,
  isAnswered,
  answeredCount,
  remaining,
  stopTypingTimer,
  choose,
  typeAnswer,
  saveTyped,
  flushTypedAnswers,
  expectedAnswers,
} = useQuizAttempt({
  session: props.session,
  locked,
  leaving: computed(() => props.leaving),
  ownsAttempt,
  onPoke: () => offer.poke(),
  onSaved: (updatedAt) => emit('saved', updatedAt),
  onClearSubmitError: () => {
    submitFailure.value = null
  },
  onActionError: (failure) => {
    if (!submitting.value) emit('failure', failure)
  },
  saveErrorMessage: () => t('classPlayer.quiz.saveError'),
})

const busy = computed(() => locked.value || savingOption.value)

async function pause(): Promise<boolean> {
  if (locked.value || isStale()) return false
  pausing.value = true
  try {
    return await saveForLater()
  } finally {
    pausing.value = false
  }
}

function warnBeforeUnload(event: BeforeUnloadEvent): void {
  if (isStale() || (!hasUnsaved.value && !submitting.value)) return
  event.preventDefault()
  event.returnValue = true
}
window.addEventListener('beforeunload', warnBeforeUnload)
defineExpose({ pause, hasUnsaved, pausing, focusQuestion })

const currentTypedAnswer = computed({
  get: () => typed.value[question.value.id] ?? '',
  set: (value: string) => typeAnswer(question.value.id, value),
})

/** Chromium also blurs a focused field while removing it, when the next question is already the current one. */
function onTypedBlur(): void {
  if (isTypedQuestion(question.value.type)) void saveTyped(question.value.id)
}

watch(
  answeredCount,
  (count) => {
    emit('progress', ratioPercent(count, props.session.questions.length))
  },
  { immediate: true },
)

const answered = computed(() => isAnswered(question.value.id))
const canGoOn = computed(() => answered.value && !busy.value)

const questionParts = computed(() => {
  const { text } = question.value
  const match = /^(.+?)\s*\(([^()]+)\)$/.exec(text)
  return match ? { title: match[1]!, aside: match[2]! } : { title: text, aside: '' }
})

const instruction = computed(() => {
  if (isTypedQuestion(question.value.type)) return t('classPlayer.quiz.typeAnswer')
  return SAYS_WHAT_TO_DO.test(questionParts.value.title) ? '' : t('classPlayer.quiz.chooseBest')
})

const optionDisplay = computed(() =>
  question.value.options.map(({ id, text }) => {
    const [main = '', ...rest] = text.split('\n')
    return { id, main, sub: rest.join(' ') }
  }),
)

const settings = usePlayerHintSettings(() => props.session.questions.some((item) => item.hasHint))
const offer = useHintOffer({
  settings,
  itemKey: computed(() => question.value.id),
  open: computed(() => {
    const { id, hasHint } = question.value
    return hasHint && !answered.value && !hints.value[id] && !submitting.value
  }),
})

const hintContext = computed(() => `${props.session.quiz.lessonTitle} · ${question.value.text}`)

function stopTimersAndAudio(): void {
  stopTypingTimer()
  stopAudio()
}

watch(
  () => props.leaving,
  (leaving) => {
    if (leaving) {
      stopTimersAndAudio()
      emit('failure', null)
    }
  },
  { flush: 'sync' },
)

watch(answered, (done) => {
  if (done) hintFailure.value = null
})

async function goTo(next: number): Promise<void> {
  if (busy.value || (next > index.value && !canGoOn.value)) return
  const current = question.value
  const hadFocus = hasControlFocus()
  openedFrom = document.activeElement
  navigating.value = true
  try {
    if (isTypedQuestion(current.type) && !(await saveTyped(current.id)).ok) {
      if (hadFocus && ownsAttempt()) {
        void restoreFocusIfDropped(() => document.getElementById(`answer-${current.id}`), ownsAttempt)
      }
      return
    }
    if (isStale()) return
    stopAudio()
    index.value = next
    emit('failure', null)
    hintFailure.value = null
    submitFailure.value = null
  } finally {
    if (ownsAttempt()) navigating.value = false
  }
}

async function showHint(questionId: number): Promise<void> {
  if (isStale() || locked.value || hintLoadingIds.has(questionId) || hints.value[questionId]) return
  hintLoadingIds.add(questionId)
  hintFailure.value = null
  try {
    const hint = await studentClassesApi.hint(props.session.attemptId, questionId)
    if (isStale() || props.leaving) return
    hints.value[questionId] = hint.hint
  } catch (reason) {
    if (isStale() || props.leaving) return
    if (attemptOver(reason)) emit('failure', { reason })
    else if (question.value.id === questionId && !isAnswered(questionId)) {
      hintFailure.value = { reason, fallback: () => t('classPlayer.hint.error') }
    }
  } finally {
    if (ownsAttempt()) hintLoadingIds.delete(questionId)
  }
}

function onHintReported(hintId: number): void {
  reportedHintIds.add(hintId)
  emit('toast', t('aiSafety.reportSent'))
}

/** An attempt that is over has nothing left to submit: the page closes it. */
function showSubmitFailure(failure: RequestFailure): void {
  if (attemptOver(failure.reason)) emit('failure', failure)
  else submitFailure.value = failure
}

async function submit(): Promise<void> {
  if (busy.value || remaining.value > 0 || isStale()) return
  const hadFocus = hasControlFocus()
  submitting.value = true
  emit('submitting', true)
  emit('failure', null)
  submitFailure.value = null
  let submitted = false
  try {
    const flushed = await flushTypedAnswers()
    if (isStale()) return
    if (!flushed.ok) {
      showSubmitFailure(flushed.failure ?? { reason: null, fallback: () => t('classPlayer.quiz.saveError') })
      return
    }
    const next = await studentClassesApi.submitQuiz(props.session.attemptId, expectedAnswers())
    verifyQuizAttempt(next, props.session)
    notifyDataChanged('study', account, { current: ownsAttempt() })
    if (isStale()) return
    submitted = true
    stopTimersAndAudio()
    emit('submitted', next)
  } catch (reason) {
    if (isWriteOutcomeUnknown(reason)) notifyDataChanged('study', account, { current: ownsAttempt() })
    if (ownsAttempt()) showSubmitFailure({ reason, fallback: () => t('classPlayer.quiz.submitError') })
  } finally {
    if (ownsAttempt()) {
      submitting.value = false
      emit('submitting', false)
      if (!submitted && hadFocus) {
        void restoreFocusIfDropped(() => submitButton.value, ownsAttempt)
      }
    }
  }
}

// Keyboard: 1–9 picks an answer, Arrow keys roam radio options, Enter goes on (Next, or Submit once every answer is in).

function goOn(): void {
  if (isLast.value) void submit()
  else void goTo(index.value + 1)
}

const tabStop = computed(() => {
  const { id, options } = question.value
  return Math.max(
    0,
    options.findIndex((option) => option.id === chosen.value[id]),
  )
})

function onTypedEnter(event: KeyboardEvent): void {
  if (event.repeat || props.leaveOpen || !isPlainKey(event)) return
  event.preventDefault()
  goOn()
}

function onOptionGroupKeydown(event: KeyboardEvent): void {
  if (props.leaveOpen || busy.value || !isPlainKey(event)) return
  const step = ARROW_STEPS.get(event.key)
  if (!step) return
  event.preventDefault()
  const { id, options } = question.value
  const group = event.currentTarget as HTMLElement
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('button[role="radio"]'))
  const focused = buttons.findIndex((button) => button === document.activeElement)
  const next = ((focused < 0 ? tabStop.value : focused) + step + options.length) % options.length
  buttons[next]!.focus()
  void choose(id, options[next]!.id)
}

useQuestionShortcuts((action, event) => {
  const current = question.value
  if (props.leaveOpen) return
  if (typeof action === 'number' && !isTypedQuestion(current.type)) {
    const option = current.options[action]
    if (!option) return
    event.preventDefault()
    void choose(current.id, option.id)
  } else if (action === 'enter') {
    event.preventDefault()
    goOn()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', warnBeforeUnload)
  stopTimersAndAudio()
  if (submitting.value) emit('submitting', false)
})
</script>
