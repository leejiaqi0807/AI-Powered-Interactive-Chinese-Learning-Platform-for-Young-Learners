<template>
  <div class="class-player">
    <AppToast :message="toast" />
    <header class="class-focus-head">
      <p class="page-eyebrow">{{ t('practiceType.MATCHING') }}</p>
      <h1 class="focus-title"><CjkText :text="title" /></h1>
      <div class="class-player-row class-focus-sub">
        <span>{{
          answersInChinese ? t('classPlayer.matching.instructionAnswers') : t('classPlayer.matching.instruction')
        }}</span>
        <strong class="class-player-count" aria-live="polite">
          {{ t('classPlayer.matching.paired', { paired: pairedCount, total: words.length }) }}
        </strong>
      </div>
    </header>

    <div ref="board" class="class-matching" :style="{ '--pair-count': words.length }">
      <div class="class-matching-column">
        <h2 class="page-eyebrow">
          {{ answersInChinese ? t('classPlayer.matching.question') : t('classPlayer.matching.chinese') }}
        </h2>
        <button
          v-for="word in words"
          :key="word.id"
          :ref="(el) => setWordButton(word.id, el as HTMLButtonElement | null)"
          type="button"
          class="class-matching-item"
          :class="itemClass(word.id)"
          :aria-pressed="selectedWord === word.id"
          :disabled="done || busy"
          :data-testid="`match-word-${word.id}`"
          @click="pickWord(word.id)"
        >
          <span class="class-matching-copy">
            <span class="hanzi class-matching-chinese" lang="zh-CN">{{ word.chinese }}</span>
            <span v-if="word.pinyin" class="type-caption">{{ word.pinyin }}</span>
          </span>
          <span v-if="pairs[word.id]" class="class-matching-pair">
            <IconGlyph :name="markIcon(word.id)" :size="14" />
            <CjkText :text="pairs[word.id]" />
            <span v-if="results[word.id] !== undefined" class="sr-only">{{
              t(results[word.id] ? 'classPlayer.matching.rightPair' : 'classPlayer.matching.wrongPair')
            }}</span>
          </span>
        </button>
      </div>
      <div class="class-matching-column">
        <h2 class="page-eyebrow">
          {{ answersInChinese ? t('classPlayer.matching.answer') : t('classPlayer.matching.meaning') }}
        </h2>
        <button
          v-for="{ text, word } in meaningRows"
          :key="text"
          type="button"
          class="class-matching-item"
          :class="word ? itemClass(word.id) : undefined"
          :disabled="done || busy || (selectedWord === null && !word)"
          @click="pickMeaning(text)"
        >
          <span class="class-matching-copy">
            <span class="class-matching-meaning"><CjkText :text="text" /></span>
          </span>
          <span v-if="word" class="class-matching-pair">
            <IconGlyph :name="markIcon(word.id)" :size="14" />
            <span class="cjk-text" lang="zh-CN">{{ word.chinese }}</span>
            <span v-if="results[word.id] !== undefined" class="sr-only">{{
              t(results[word.id] ? 'classPlayer.matching.rightPair' : 'classPlayer.matching.wrongPair')
            }}</span>
          </span>
        </button>
      </div>
    </div>

    <FocusFooter v-if="!done" :tone="wrongCount ? 'wrong' : null">
      <template #start>
        <!-- One button, Try again while a pair is wrong and Reset after: the focus stays on it. A double click on Try
             again must not reset the pairs that are right. -->
        <button
          type="button"
          class="btn btn-secondary btn-lg"
          :disabled="busy"
          :aria-disabled="busy || (!wrongCount && !pairedCount)"
          @click="wrongCount ? tryAgain() : $event.detail !== 2 && reset()"
        >
          {{ wrongCount ? t('classPlayer.matching.tryAgain') : t('classPlayer.matching.reset') }}
        </button>
      </template>
      <template #middle>
        <!-- Some pairs are wrong: a band that says how many, and how to fix them. -->
        <div v-if="wrongCount" class="class-focus-band" role="status">
          <span class="class-focus-band-mark is-wrong" aria-hidden="true"><IconGlyph name="close" :size="24" /></span>
          <div class="class-focus-band-copy">
            <p class="class-focus-band-title">
              {{ t('classPlayer.matching.wrongTitle', { count: wrongCount, total: words.length }, wrongCount) }}
            </p>
            <p class="class-focus-sub">{{ t('classPlayer.matching.wrongHint') }}</p>
          </div>
        </div>
        <HintPanel
          v-else-if="hintsAllowed"
          variant="class"
          :offered="offer.offered.value"
          :hint-key="hint?.wordId ?? null"
          :text="hintText"
          :loading="hintLoading"
          :error="hintError"
          :footnote="t('classPlayer.hint.changeInAccount')"
          :report-context="hintContext"
          :reported="hint !== null && reportedHintIds.has(hint.wordId)"
          :own-toast="false"
          @show="hintRequest.reload"
          @reported="onHintReported"
        />
      </template>
      <!-- The board checks itself once every pair is made (S11.08); only a check that failed to reach the server needs a
           button, to send the same pairs again. -->
      <template v-if="checkFailed" #end>
        <button
          ref="checkAgainButton"
          type="button"
          class="btn btn-primary btn-lg"
          :disabled="busy"
          :aria-busy="busy"
          data-testid="matching-check-again"
          @click="check"
        >
          {{ t('classPlayer.matching.checkAgain') }}
        </button>
      </template>
    </FocusFooter>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import AppToast from '@/components/common/AppToast.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import CjkText from '@/components/learning/CjkText.vue'
import HintPanel from '@/components/learning/HintPanel.vue'
import { useHintOffer } from '@/composables/useHintOffer'
import { useHintSettings } from '@/composables/useHintSettings'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyOtherTabs, receiveProgressChange } from '@/composables/useProgressRefresh'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import type { ActivityOutcome, MatchWord } from '@/types/classes'
import { resolveApiError } from '@/utils/apiError'
import { activityOutdated } from '@/utils/classes'
import { hasHan } from '@/utils/cjkText'
import { focusStayedOrDropped } from '@/utils/focus'
import { retryableSubmission } from '@/utils/retryableSubmission'

/**
 * Match each Chinese word with its meaning, or each question with its answer when the right column is Chinese too. The
 * board is checked by the server as soon as every pair is made, with no Check button (S11.08): wrong pairs stay marked
 * until the learner changes them, right ones stay, and the board is checked again once it is full with no pair marked
 * wrong. A check that could not reach the server offers "Check again". Once all are right (`done`) the page's result
 * band replaces the footer. When the lesson allows hints, the learner's setting controls when to offer the meaning
 * of the chosen word, or of the first one not paired yet. `error` reports a failed
 * check, and null when the next check starts, so the page never keeps an old failure beside a newer answer.
 */
const props = defineProps<{
  title: string
  activityId: number
  revision: string
  lessonTitle: string
  words: readonly MatchWord[]
  meanings: readonly string[]
  hintsAllowed: boolean
  done: boolean
}>()
const emit = defineEmits<{
  outcome: [outcome: ActivityOutcome]
  error: [message: string | null]
  busy: [busy: boolean]
  stale: [reason: unknown]
}>()

const { t } = useLocalMessages({ classPlayer: classPlayerMessages })
const { toast, showToast } = useToast()
const session = getAuthSessionVersion()
const isUnmounted = useIsUnmounted()
const isStale = () => isUnmounted() || session !== getAuthSessionVersion()

const board = ref<HTMLDivElement | null>(null)
const submission = retryableSubmission()
const checkAgainButton = ref<HTMLButtonElement | null>(null)
const pairs = ref<Record<number, string>>({})
const selectedWord = ref<number | null>(null)
const results = ref<Record<number, boolean>>({})
const busy = ref(false)
watch(busy, (value) => emit('busy', value), { flush: 'sync' })
const reportedHintIds = reactive(new Set<number>())
function onHintReported(): void {
  if (hint.value) reportedHintIds.add(hint.value.wordId)
  showToast(t('aiSafety.reportSent'))
}
/** The last check of a full board did not reach the server: the same pairs can be sent again. */
const { failure: checkFailed, error: checkError } = useRequestFailure((reason) =>
  resolveApiError(reason, t('classPlayer.matching.checkError')),
)
watch(checkError, (message) => {
  if (message) emit('error', message)
})
const hintWordId = computed(() => selectedWord.value ?? props.words.find((word) => !pairs.value[word.id])?.id)
const hintRequest = useResource(async () => {
  const wordId = hintWordId.value
  if (wordId === undefined || isStale()) return null
  const answer = await studentClassesApi.matchingHint(props.activityId, wordId, props.revision)
  return isStale() ? null : answer
}, false)
watch(hintRequest.errorReason, (reason) => {
  if (activityOutdated(reason)) emit('stale', reason)
})
const { data: hint, loading: hintLoading } = hintRequest
const hintError = computed(() =>
  hintRequest.error.value ? resolveApiError(hintRequest.errorReason.value, t('classPlayer.hint.error')) : null,
)
const wordButtons = new Map<number, HTMLButtonElement>()
function setWordButton(wordId: number, element: HTMLButtonElement | null): void {
  if (element) wordButtons.set(wordId, element)
  else wordButtons.delete(wordId)
}
onBeforeUnmount(() => {
  if (busy.value) emit('busy', false)
})

// A meaning may name one Chinese word ("polite form of 你") and still be a meaning.
const answersInChinese = computed(() => props.meanings.every(hasHan))
const hintText = computed(() => {
  const answer = hint.value
  if (!answer) return null
  const word = props.words.find((item) => item.id === answer.wordId)
  if (!word) return null
  return t(answersInChinese.value ? 'classPlayer.matching.hintAnswer' : 'classPlayer.matching.hintMeaning', {
    word: word.chinese,
    meaning: answer.meaning,
  })
})
const pairedCount = computed(() => Object.keys(pairs.value).length)
// Selecting a different word can invalidate an in-flight hint without changing the pair count.
watch([hintWordId, pairedCount], () => hintRequest.replace(null))
const wrongCount = computed(() => Object.values(results.value).filter((correct) => !correct).length)

const wordsByMeaning = computed(() => {
  const paired = new Map<string, MatchWord>()
  for (const word of props.words) {
    const meaning = pairs.value[word.id]
    if (meaning !== undefined) paired.set(meaning, word)
  }
  return paired
})
const meaningRows = computed(() => props.meanings.map((text) => ({ text, word: wordsByMeaning.value.get(text) })))

// A full board with no pair marked wrong is checked at once. A board that still has a wrong pair waits for it to change:
// checking the same pairs again would only mark them again.
watch(pairedCount, (count) => {
  if (checkFailed.value) {
    checkFailed.value = null
    emit('error', null)
  }
  if (count === props.words.length && count > 0 && wrongCount.value === 0 && !props.done) void check()
})

const offer = useHintOffer({
  settings: props.hintsAllowed ? useHintSettings().settings : ref(null),
  itemKey: pairedCount,
  open: computed(
    () =>
      props.hintsAllowed &&
      !props.done &&
      !busy.value &&
      !hint.value &&
      wrongCount.value === 0 &&
      pairedCount.value < props.words.length,
  ),
})

/** What a report of the hint is about: the lesson and the activity. */
const hintContext = computed(() => `${props.lessonTitle} · ${props.title}`)

function itemClass(wordId: number): string | undefined {
  const verdict = results.value[wordId]
  if (verdict !== undefined) return verdict ? 'is-right' : 'is-wrong'
  if (selectedWord.value === wordId) return 'is-selected'
  return pairs.value[wordId] ? 'is-paired' : undefined
}

function markIcon(wordId: number): string {
  if (results.value[wordId] === false) return 'close'
  return results.value[wordId] === true ? 'check' : 'link'
}

function pickWord(wordId: number): void {
  if (pairs.value[wordId]) {
    // Clicking a paired word undoes the pair.
    delete pairs.value[wordId]
    delete results.value[wordId]
    selectedWord.value = null
    return
  }
  selectedWord.value = selectedWord.value === wordId ? null : wordId
}

function pickMeaning(meaning: string): void {
  const pairedWord = wordsByMeaning.value.get(meaning)
  if (pairedWord) {
    pickWord(pairedWord.id)
    // Unpairing disables the meaning button when no word is selected; move keyboard focus to the unpaired word.
    void nextTick(() => {
      if (!isStale()) wordButtons.get(pairedWord.id)?.focus({ preventScroll: true })
    })
    return
  }
  const wordId = selectedWord.value
  if (wordId === null) return
  pairs.value[wordId] = meaning
  selectedWord.value = null
}

/** With no pair made, Reset stays focusable (aria-disabled) and does nothing. */
function reset(): void {
  if (!pairedCount.value) return
  pairs.value = {}
  results.value = {}
  selectedWord.value = null
}

/** Takes the wrong pairs apart; the right ones stay. */
function tryAgain(): void {
  for (const [wordId, correct] of Object.entries(results.value)) {
    if (correct) continue
    delete pairs.value[Number(wordId)]
    delete results.value[Number(wordId)]
  }
}

async function check(): Promise<void> {
  if (busy.value || isStale()) return
  const focused = document.activeElement
  const hadBoardFocus = board.value?.contains(focused) || focused === checkAgainButton.value
  busy.value = true
  checkFailed.value = null
  emit('error', null)
  try {
    const answers = Object.entries(pairs.value).map(([wordId, meaning]) => ({ wordId: Number(wordId), meaning }))
    const outcome = await submission.send(answers, (id) =>
      studentClassesApi.checkMatching(props.activityId, answers, props.revision, id),
    )
    if (session !== getAuthSessionVersion()) return
    if (outcome.done) {
      notifyOtherTabs('study')
      // Left while it was saving: the page now open may have loaded before the save.
      if (isUnmounted()) receiveProgressChange('study')
    }
    if (isUnmounted()) return
    results.value = Object.fromEntries(outcome.pairs.map((pair) => [pair.wordId, pair.correct]))
    if (outcome.done) emit('outcome', outcome)
  } catch (reason) {
    if (isStale()) return
    if (activityOutdated(reason)) {
      emit('stale', reason)
      return
    }
    checkFailed.value = { reason }
  } finally {
    busy.value = false
  }
  if (!hadBoardFocus || isStale()) return
  await nextTick()
  if (isStale() || props.done || !focusStayedOrDropped(focused)) return
  const firstWrong = props.words.find((word) => results.value[word.id] === false)
  const target = firstWrong ? wordButtons.get(firstWrong.id) : checkAgainButton.value
  target?.focus({ preventScroll: true })
}
</script>
