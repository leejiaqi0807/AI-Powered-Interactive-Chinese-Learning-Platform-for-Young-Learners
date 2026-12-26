<template>
  <section :key="itemKey" class="practice-typing" :aria-labelledby="`${baseId}-meaning`" @keydown="onKey">
    <p class="practice-typing-label">{{ t('answer.typeItIn') }}</p>
    <p :id="`${baseId}-meaning`" class="practice-typing-meaning">“{{ meaning }}”</p>

    <label class="sr-only" :for="`${baseId}-input`">{{ t('answer.typeLabel') }}</label>
    <input
      :id="`${baseId}-input`"
      ref="input"
      v-model="typed"
      class="input practice-typing-input"
      type="text"
      autocomplete="off"
      spellcheck="false"
      maxlength="200"
      :placeholder="t('answer.typePlaceholder')"
      :disabled="locked"
      :aria-describedby="`${baseId}-help`"
      data-testid="typing-input"
    />

    <p class="sr-only" role="status" aria-live="polite">
      {{ candidates.length ? t('answer.candidates', { pinyin }) : '' }}
    </p>
    <div
      v-if="candidates.length"
      class="practice-candidates"
      role="group"
      :aria-label="t('answer.candidates', { pinyin })"
      data-testid="candidates"
    >
      <button
        v-for="(word, index) in candidates"
        :key="word"
        class="practice-candidate"
        :class="candidateClass(word)"
        type="button"
        lang="zh-CN"
        :aria-pressed="model === word"
        :disabled="locked"
        :data-testid="`candidate-${index}`"
        @click="choose(word)"
      >
        <span v-if="index < 9" class="practice-candidate-key" aria-hidden="true">{{ index + 1 }}</span>
        <span class="hanzi">{{ word }}</span>
      </button>
    </div>
    <p v-else-if="noMatch" class="practice-typing-nomatch" role="status">
      {{ t('answer.noCandidates', { pinyin }) }}
    </p>
    <div v-else-if="candidateError" class="btn-group">
      <span class="field-error" role="alert">{{ candidateError }}</span>
      <button class="btn btn-secondary btn-sm" type="button" :disabled="locked" @click="retryCandidates">
        {{ t('common.retry') }}
      </button>
    </div>
    <p :id="`${baseId}-help`" class="practice-typing-help">{{ t('answer.typeHelp') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef, watch } from 'vue'

import { practiceApi } from '@/api/learn'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { practiceAnswerMessages } from '@/plugins/practiceAnswerMessages'
import type { AnswerCheck } from '@/types/learn'
import { pinyinLetterCount } from '@/utils/answerText'
import { resolveApiError } from '@/utils/apiError'
import { hasHan } from '@/utils/cjkText'
import { isPlainKey } from '@/utils/questionShortcut'

import { watchPracticeError } from './usePracticeRun'

const CANDIDATE_DELAY_MS = 250

const model = defineModel<string | null>({ required: true })
const typed = defineModel<string>('typed', { required: true })

/**
 * Pinyin typing: the meaning to write, a field for its pinyin and the words that pinyin spells, as a keyboard offers
 * them. A click or a number key makes one of them the answer. The words are looked up once the typing pauses, and a new
 * spelling drops the words and the answer of the one before.
 */
const props = defineProps<{
  setId: number
  revision: string
  itemKey: string
  meaning: string | null
  locked: boolean
  check: AnswerCheck | null
}>()

const { t } = useLocalMessages({ answer: practiceAnswerMessages })
const baseId = useId()
const input = useTemplateRef<HTMLInputElement>('input')

const pinyin = computed(() => typed.value.trim())
const isStale = useStaleGuard().guardRequest()
const lookup = useResource(async () => {
  if (isStale()) return null
  try {
    const words = await practiceApi.candidates(props.setId, props.itemKey, pinyin.value, props.revision)
    return isStale() ? null : words
  } catch (reason) {
    if (isStale()) return null
    throw reason
  }
}, false)
watchPracticeError(lookup.errorReason)
const candidates = computed(() => lookup.data.value ?? [])
const candidateError = computed(
  () => lookup.error.value && resolveApiError(lookup.errorReason.value, t('answer.candidatesFailed')),
)
const noMatch = computed(() => {
  if (lookup.data.value?.length !== 0) return false
  // A short prefix may still become a valid spelling. Han characters need an immediate pinyin prompt.
  return hasHan(pinyin.value) || pinyinLetterCount(pinyin.value) >= 3
})

watch([typed, () => props.itemKey, () => props.locked], ([text, key, locked], [previous, lastKey], cleanup) => {
  const changed = text !== previous || key !== lastKey
  if (changed) {
    model.value = null
    lookup.replace(null)
  }
  if (locked) {
    // A skip may arrive before the lookup. Keep settled words for feedback.
    if (lookup.loading.value) lookup.replace(null)
    return
  }
  if (!pinyin.value || lookup.data.value !== null || lookup.error.value) return
  if (!changed) return void lookup.reload()
  const timer = setTimeout(lookup.reload, CANDIDATE_DELAY_MS)
  cleanup(() => clearTimeout(timer))
})

function retryCandidates(): void {
  focusInput()
  void lookup.reload()
}

function choose(word: string): void {
  if (!props.locked) model.value = word
}

function onKey(event: KeyboardEvent): void {
  if (event.repeat || !isPlainKey(event) || isStale()) return
  if (!/^[1-9]$/.test(event.key) || !candidates.value.length) return
  event.preventDefault()
  const word = candidates.value[Number(event.key) - 1]
  if (word) choose(word)
}

function candidateClass(word: string): Record<string, boolean> {
  const verdict = props.check
  return {
    'is-correct': verdict !== null && word === verdict.correctAnswer,
    'is-wrong': verdict !== null && !verdict.correct && word === model.value,
  }
}

function focusInput(): void {
  void nextTick(() => input.value?.focus())
}

defineExpose({ focusInput })
</script>
