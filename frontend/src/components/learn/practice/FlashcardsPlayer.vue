<template>
  <div class="practice-player" data-testid="flashcards-player">
    <PracticeStageHeader
      :summary="summary"
      :label="t('practice.cardOf', { current: index + 1, total: set.items.length })"
      :current="index + 1"
      :total="set.items.length"
    />

    <!-- A click anywhere on the card turns it; Show meaning in the footer does the same for the keyboard. -->
    <div
      v-if="card"
      class="practice-card"
      :class="{ 'is-flipped': flipped }"
      data-testid="flashcard"
      @click="flipFromCard"
    >
      <div class="practice-card-sheet">
        <div class="practice-card-stage" aria-live="polite" aria-atomic="true">
          <Transition name="practice-flip" mode="out-in">
            <div :key="`${index}-${flipped}`" class="practice-card-face">
              <p class="sr-only">{{ t(flipped ? 'practice.meaning' : 'practice.word') }}</p>
              <template v-if="!flipped">
                <p v-if="gridCharacters.length" class="practice-card-glyphs" lang="zh-CN">
                  <span class="sr-only">{{ card.hanzi }}</span
                  ><span v-for="(character, i) in gridCharacters" :key="i" class="practice-glyph" aria-hidden="true">{{
                    character
                  }}</span>
                </p>
                <p v-else class="practice-card-hanzi hanzi" lang="zh-CN">{{ card.hanzi }}</p>
                <p v-if="card.pinyin" class="practice-card-pinyin" lang="zh-Latn">{{ card.pinyin }}</p>
              </template>
              <template v-else>
                <p class="practice-card-meaning">{{ card.meaning }}</p>
                <p class="practice-card-word">
                  <span class="hanzi" lang="zh-CN">{{ card.hanzi }}</span>
                  <span v-if="card.pinyin">{{ card.pinyin }}</span>
                </p>
                <p v-if="card.example" class="practice-card-example">
                  <span class="cjk-text" lang="zh-CN">{{ card.example }}</span>
                  <span v-if="card.exampleMeaning">{{ card.exampleMeaning }}</span>
                </p>
              </template>
            </div>
          </Transition>
        </div>
        <!-- Outside the turning face, so the focus stays where it is while the face changes. -->
        <div class="btn-group is-sm practice-card-tools">
          <ListenButtons v-if="card.hanzi" :text="card.hanzi" />
          <button
            v-if="flipped"
            class="btn btn-secondary btn-sm"
            type="button"
            :disabled="locked"
            data-testid="flip-back"
            @click="flip"
          >
            <IconGlyph name="retry" :size="16" />{{ t('practice.flipBack') }}
          </button>
        </div>
      </div>
    </div>

    <p v-if="run.error.value" class="field-error" role="alert">{{ run.error.value }}</p>

    <div class="practice-footer">
      <div class="btn-group">
        <button
          class="btn btn-secondary"
          type="button"
          :disabled="locked"
          :aria-disabled="index === 0"
          data-testid="previous-card"
          @click="back"
        >
          <IconGlyph name="arrowLeft" :size="16" />{{ t('practice.previous') }}
        </button>
      </div>
      <div class="practice-footer-end">
        <!-- The back asks how well the learner knows the card; the two buttons look the same, as neither is wrong. -->
        <div
          v-if="flipped"
          ref="ratingGroup"
          class="btn-group"
          role="group"
          :aria-label="t('practice.rateCard')"
          data-testid="rate-card"
        >
          <button
            class="btn btn-secondary"
            type="button"
            :disabled="locked"
            :aria-busy="run.busy.value && rated === 'STILL_LEARNING'"
            data-testid="rate-learning"
            @click="rate('STILL_LEARNING')"
          >
            <IconGlyph name="retry" :size="15" />{{ t('practice.stillLearning') }}
          </button>
          <button
            class="btn btn-secondary"
            type="button"
            :disabled="locked"
            :aria-busy="run.busy.value && rated === 'GOT_IT'"
            data-testid="rate-known"
            @click="rate('GOT_IT')"
          >
            <IconGlyph name="check" :size="16" />{{ t('practice.gotIt') }}
          </button>
        </div>
        <button
          v-else
          ref="flipButton"
          class="btn btn-primary"
          type="button"
          :disabled="locked"
          data-testid="flip"
          @click="flip"
        >
          <IconGlyph name="refresh" :size="16" />{{ t('practice.showMeaning') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import ListenButtons from '@/components/learn/ListenButtons.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { FlashcardRating, PracticeSet, PracticeSetSummary } from '@/types/learn'

import PracticeStageHeader from './PracticeStageHeader.vue'
import type { PracticeCompletion } from './practiceTypes'
import { usePracticeRun } from './usePracticeRun'

/**
 * Flashcards: the word and its pinyin; Show meaning (or a click on the card) turns it to the meaning and an example,
 * with Listen on both sides. The back asks the learner to rate themselves, Still learning or Got it, and moves on to
 * the next card; Previous goes back to look again (a new rating replaces the old one). Rating the last card finishes
 * the set: the ratings are sent with it, and the cards still being learned wait in Mistakes as multiple-choice
 * questions.
 */
const props = withDefaults(defineProps<{ set: PracticeSet; summary?: PracticeSetSummary }>(), { summary: undefined })
const emit = defineEmits<{ finished: [completion: PracticeCompletion] }>()

const { t } = useLocalMessages({ practice: practiceMessages })
const run = usePracticeRun(() => props.set, t)

const index = ref(0)
const flipped = ref(false)
const completed = ref(false)
const locked = computed(() => run.busy.value || completed.value)
const ratings = new Map<string, FlashcardRating>()
/** The rating being sent with the finished set (its button shows it is busy). */
const rated = ref<FlashcardRating | null>(null)
const flipButton = ref<HTMLButtonElement | null>(null)
const ratingGroup = ref<HTMLElement | null>(null)

const card = computed(() => props.set.items[index.value] ?? null)
const gridCharacters = computed(() => {
  const word = card.value?.hanzi ?? ''
  return /^\p{Script=Han}{1,6}$/u.test(word) ? Array.from(word) : []
})

/**
 * Turns the card. The footer's buttons change with the side, so the focus follows: to the ratings on the back, to Show
 * meaning on the front.
 */
async function flip(): Promise<void> {
  if (locked.value) return
  flipped.value = !flipped.value
  await nextTick()
  if (flipped.value) ratingGroup.value?.querySelector('button')?.focus()
  else flipButton.value?.focus()
}

/** The buttons inside the card do their own thing, and selecting text to copy does not flip the card. */
function flipFromCard(event: MouseEvent): void {
  if (event.target instanceof Element && event.target.closest('button, a')) return
  if (window.getSelection?.()?.toString()) return
  void flip()
}

async function rate(rating: FlashcardRating): Promise<void> {
  if (!card.value || !flipped.value || locked.value) return
  ratings.set(card.value.key, rating)
  if (index.value >= props.set.items.length - 1) {
    rated.value = rating
    await finish()
    return
  }
  index.value += 1
  flipped.value = false
  await nextTick()
  flipButton.value?.focus()
}

function back(): void {
  if (index.value === 0 || locked.value) return
  run.clearError()
  index.value -= 1
  flipped.value = false
}

async function finish(): Promise<void> {
  const answers = Array.from(ratings, ([itemKey, answer]) => ({ itemKey, answer }))
  const result = await run.complete(answers)
  rated.value = null
  if (result) {
    completed.value = true
    emit('finished', { result })
  }
}
</script>
