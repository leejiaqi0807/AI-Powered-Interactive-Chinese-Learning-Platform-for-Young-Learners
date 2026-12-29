<template>
  <div class="practice-player">
    <p class="practice-counter" aria-live="polite" data-testid="practice-counter">
      {{ t('practice.pairedOf', { paired: matches.size, total: set.items.length }) }}
      <template v-if="!allMatched"> · {{ instruction }}</template>
    </p>

    <div ref="board" class="practice-match" :style="{ '--pair-count': set.items.length }" :aria-busy="run.busy.value">
      <ul ref="words" class="practice-match-column" :aria-label="t('practice.words')">
        <li v-for="{ item, pair } in wordRows" :key="item.key">
          <button
            class="practice-match-tile"
            :class="pair ? tileClass(pair) : { 'is-selected': selected?.key === item.key }"
            type="button"
            :aria-pressed="selected?.key === item.key"
            :disabled="locked || matches.has(item.key)"
            :data-testid="`word-${item.key}`"
            @click="selectWord(item)"
          >
            <span class="practice-match-index" aria-hidden="true">{{ pair?.number }}</span>
            <span class="practice-match-word">
              <span class="hanzi practice-match-hanzi" lang="zh-CN">{{ item.hanzi }}</span>
              <span class="practice-match-pinyin" lang="zh-Latn">{{ item.pinyin }}</span>
              <span v-if="pair" class="sr-only">
                — {{ t('practice.wordPairedWith', { meaning: pair.meaning }) }}{{ verdictLabel(pair) }}
              </span>
            </span>
            <IconGlyph
              v-if="pair && pair.state !== 'pending'"
              class="practice-match-mark"
              :name="pairIcon(pair)"
              :size="16"
            />
          </button>
        </li>
      </ul>
      <ul ref="meanings" class="practice-match-column" :aria-label="t('practice.meanings')">
        <li v-for="{ meaning, pair } in meaningRows" :key="meaning">
          <button
            class="practice-match-tile"
            :class="pair && tileClass(pair)"
            type="button"
            :disabled="locked || !selected || !!pair"
            :aria-label="
              pair ? t('practice.pairedWith', { meaning, word: pair.word.hanzi }) + verdictLabel(pair) : meaning
            "
            :data-testid="`meaning-${meaning}`"
            @click="pairWith(meaning)"
          >
            <span class="practice-match-index" aria-hidden="true">{{ pair?.number }}</span>
            <span class="practice-match-word">{{ meaning }}</span>
            <IconGlyph
              v-if="pair && pair.state !== 'pending'"
              class="practice-match-mark"
              :name="pairIcon(pair)"
              :size="16"
            />
          </button>
        </li>
      </ul>
    </div>

    <div
      v-if="attempt?.state === 'revealed'"
      :id="`${baseId}-verdict`"
      class="callout is-warning is-compact"
      role="status"
      data-testid="check-bar"
    >
      <IconGlyph name="hint" :size="16" />
      <span>
        <strong
          >{{ t('practice.answerShown') }} · <span lang="zh-CN">{{ attempt.word.hanzi }}</span> —
          {{ attempt.meaning }}</strong
        >
        {{ t('practice.savedToRevision') }}
      </span>
    </div>
    <PracticeFeedback
      v-else-if="attempt && attempt.state !== 'pending'"
      :id="`${baseId}-verdict`"
      :correct="attempt.state === 'correct'"
      :title="feedback"
    >
      <span v-if="attempt.state === 'wrong'">{{ t('practice.savedToRevision') }}</span>
    </PracticeFeedback>
    <PracticeHint :active="hintActive" :hint="hint" type="MATCHING" :report-context="hintReportContext(set)" />
    <p v-if="run.error.value" class="field-error" role="alert">{{ run.error.value }}</p>

    <div v-if="allMatched || (pending && run.error.value)" class="practice-footer">
      <div class="practice-footer-end">
        <button
          v-if="allMatched"
          ref="resultButton"
          class="btn btn-primary"
          type="button"
          :disabled="run.locked.value"
          :aria-busy="run.busy.value"
          :aria-describedby="`${baseId}-verdict`"
          data-testid="continue"
          @click="finish"
        >
          {{ t('common.seeResult') }}
        </button>
        <button
          v-else
          ref="retryButton"
          class="btn btn-primary"
          type="button"
          :disabled="run.locked.value"
          data-testid="retry-pair"
          @click="retryPair"
        >
          {{ t('common.retry') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, shallowReactive, shallowRef, useId, useTemplateRef } from 'vue'

import { practiceApi } from '@/api/learn'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeItem, PracticeItemAnswer, PracticeSet } from '@/types/learn'
import { focusStayedOrDropped } from '@/utils/focus'

import PracticeFeedback from './PracticeFeedback.vue'
import PracticeHint from './PracticeHint.vue'
import type { PracticeCompletion } from './practiceTypes'
import { usePracticeRun } from './usePracticeRun'
import { hintReportContext, useStuckHint } from './useStuckHint'

const MAX_TRIES = 3

interface Pair {
  word: PracticeItem
  meaning: string
  state: 'pending' | 'correct' | 'wrong' | 'revealed'
  number?: number
}

/**
 * Matching: choose a word, then its meaning, and the pair is checked at once. A wrong pair can be tried again, and the
 * third miss shows the answer. Each word is scored by its first try: See result sends those once every word is paired.
 * A pair whose check was not confirmed stays until Retry sends it again.
 */
const props = defineProps<{ set: PracticeSet }>()
const emit = defineEmits<{ finished: [completion: PracticeCompletion] }>()
const { t } = useLocalMessages({ practice: practiceMessages })
const baseId = useId()
const run = usePracticeRun(props.set, t)

const board = useTemplateRef<HTMLDivElement>('board')
const words = useTemplateRef<HTMLUListElement>('words')
const meanings = useTemplateRef<HTMLUListElement>('meanings')
const retryButton = useTemplateRef<HTMLButtonElement>('retryButton')
const resultButton = useTemplateRef<HTMLButtonElement>('resultButton')
const selected = shallowRef<PracticeItem | null>(null)
const attempt = shallowRef<Pair | null>(null)
// A revealed pair also occupies its two tiles, but never replaces a learner's first answer for scoring.
const matches = shallowReactive(new Map<string, Pair>())
const firstAnswers = shallowReactive(new Map<string, PracticeItemAnswer>())
const misses = shallowReactive(new Map<string, number>())
const allMatched = computed(() => matches.size === props.set.items.length)
const pending = computed(() => attempt.value?.state === 'pending')
const unpaired = computed(() => props.set.items.find((item) => !matches.has(item.key)))
const navigation = run.navigation(() => firstAnswers.size > 0 || pending.value)
// A catalogue refresh must not remove the retry button while a pair still needs its receipt.
defineExpose({ ...navigation, keepRun: computed(() => pending.value || navigation.keepRun.value) })

const wordRows = computed(() =>
  props.set.items.map((item) => ({
    item,
    pair: attempt.value?.word.key === item.key ? attempt.value : matches.get(item.key),
  })),
)
const meaningRows = computed(() => {
  const pairs = new Map<string, Pair>()
  for (const { pair } of wordRows.value) {
    if (pair) pairs.set(pair.meaning, pair)
  }
  return props.set.matchingChoices.map((meaning) => ({ meaning, pair: pairs.get(meaning) }))
})

/** The word the board's one hint was asked for. */
const hintWordKey = shallowRef<string | null>(null)
const hint = useStuckHint({
  itemKey: computed(() => `board-${props.set.id}`),
  open: computed(() => !allMatched.value && !pending.value && !run.locked.value),
  perSetBudget: false,
  load: () => {
    // The server gives the hint again only for the word it was given for, so a lost answer is asked for there.
    const word =
      props.set.items.find((item) => item.key === hintWordKey.value && !matches.has(item.key)) ??
      selected.value ??
      unpaired.value!
    hintWordKey.value = word.key
    if (selected.value && selected.value.key !== word.key) {
      // A meaning ruled out on the other word can be the right one here.
      selected.value = word
      attempt.value = null
    }
    return practiceApi.hint('MATCHING', props.set.id, word.key, props.set)
  },
})
// Keep the board's one hint spent, but only show its answer while working on that word.
const hintActive = computed(() => {
  if (allMatched.value || pending.value) return false
  if (!hint.used.value) return true
  const key = hintWordKey.value
  return key !== null && !matches.has(key) && (!selected.value || selected.value.key === key)
})
const locked = computed(() => run.locked.value || pending.value || hint.loading.value || allMatched.value)

const instruction = computed(() => {
  if (!selected.value) return t('practice.matchingHint')
  const count = MAX_TRIES - (misses.get(selected.value.key) ?? 0)
  return t('practice.triesLeft', { word: selected.value.hanzi, count })
})

const feedback = computed(() => {
  const pair = attempt.value
  if (!pair || pair.state === 'pending') return ''
  if (pair.state === 'wrong') return t('practice.tryAnotherMeaning', { word: pair.word.hanzi })
  if (!allMatched.value) return t('practice.pairCorrect', { word: pair.word.hanzi, meaning: pair.meaning })
  const total = matches.size
  const right = total - misses.size
  return t(right === total ? 'practice.pairsRight' : 'practice.firstTryPairs', { right, total })
})

function tileClass(pair: Pair): string {
  return pair.state === 'pending' ? 'is-paired' : `is-${pair.state}`
}

function pairIcon(pair: Pair) {
  if (pair.state === 'revealed') return 'hint'
  return pair.state === 'correct' ? 'correct' : 'incorrect'
}

function verdictLabel(pair: Pair): string {
  if (pair.state === 'pending') return ''
  if (pair.state === 'revealed') return ` — ${t('practice.answerShown')}`
  return ` — ${t(pair.state === 'correct' ? 'practice.rightPair' : 'practice.wrongPair')}`
}

function selectWord(word: PracticeItem): void {
  if (locked.value) return
  selected.value = selected.value?.key === word.key && attempt.value?.state !== 'wrong' ? null : word
  attempt.value = null
}

function pairWith(meaning: string): void {
  if (!locked.value && selected.value) void checkPair(selected.value, meaning)
}

function retryPair(): void {
  const pair = attempt.value
  if (pair?.state === 'pending' && !run.locked.value) void checkPair(pair.word, pair.meaning)
}

// Prefer a visible choice so grading a pair near the end of a long set doesn't scroll back to the top.
function focusChoice(column: HTMLUListElement | null): void {
  if (!column || !board.value) return
  const choices = Array.from(column.querySelectorAll<HTMLButtonElement>('button:enabled'))
  const bounds = board.value.getBoundingClientRect()
  const visible = choices.find((button) => {
    const rect = button.getBoundingClientRect()
    return rect.top >= bounds.top && rect.bottom <= bounds.bottom
  })
  const next = visible ?? choices[0]
  next?.focus()
}

async function checkPair(word: PracticeItem, meaning: string): Promise<void> {
  const focusAtSubmit = document.activeElement
  const answer = { itemKey: word.key, answer: meaning }
  attempt.value = { word, meaning, state: 'pending' }
  const verdict = await run.check(answer)
  // Leave an unconfirmed pair fixed so retry sends the same payload and operation ID.
  if (verdict) {
    if (!firstAnswers.has(word.key)) firstAnswers.set(word.key, answer)
    // Each confirmed miss is already saved to Revision by /check. Never submit a revealed answer as a new guess.
    if (!verdict.correct) misses.set(word.key, (misses.get(word.key) ?? 0) + 1)
    if (verdict.correct || misses.get(word.key) === MAX_TRIES) {
      const match: Pair = {
        word,
        meaning: verdict.correct ? meaning : verdict.correctAnswer,
        state: verdict.correct ? 'correct' : 'revealed',
        number: matches.size + 1,
      }
      matches.set(word.key, match)
      attempt.value = match
      selected.value = null
    } else {
      attempt.value = { word, meaning, state: 'wrong' }
    }
    hint.poke()
  }

  await nextTick()
  if (!focusStayedOrDropped(focusAtSubmit)) return
  if (!verdict) retryButton.value?.focus()
  else if (allMatched.value) resultButton.value?.focus()
  else focusChoice(matches.has(word.key) ? words.value : meanings.value)
}

async function finish(): Promise<void> {
  if (!allMatched.value || run.locked.value) return
  const result = await run.complete(props.set.items.map((item) => firstAnswers.get(item.key)!))
  if (!result) return
  const recap = props.set.items.map((item) => `${item.hanzi} ${matches.get(item.key)!.meaning}`).join(' · ')
  emit('finished', { result, recap })
}
</script>
