<template>
  <div class="practice-player" data-testid="set-done">
    <p class="practice-counter" aria-live="polite" data-testid="practice-counter">{{ counterLabel }}</p>

    <section class="practice-done" aria-live="polite" :aria-labelledby="titleId">
      <span class="practice-done-stamp" :class="{ 'is-open': !complete }" aria-hidden="true">
        <IconGlyph :name="complete ? 'check' : 'retry'" :size="28" />
      </span>
      <h2 :id="titleId" ref="heading" class="practice-done-title" tabindex="-1"><CjkText :text="title" /></h2>
      <p v-if="subtitle" class="practice-done-sub"><CjkText :text="subtitle" /></p>
      <strong v-if="earned > 0" class="tag is-strong">{{ t('practice.xpTag', { xp: earned }) }}</strong>
      <p v-else class="practice-done-sub">{{ xpNote }}</p>
      <p v-if="result.xp.bonusXp > 0" class="practice-done-sub">
        {{ t('badges.goalBonusIncluded', { xp: result.xp.bonusXp }) }}
      </p>
      <NewBadges :badges="result.xp.newBadges" />
    </section>

    <div class="practice-footer">
      <div v-if="available" class="btn-group">
        <button
          class="btn btn-secondary"
          type="button"
          :disabled="busy"
          :aria-busy="busy"
          data-testid="practise-again"
          @click="emit('again')"
        >
          <IconGlyph name="retry" :size="16" />{{ t('common.practiseAgain') }}
        </button>
      </div>
      <p v-else class="field-hint">{{ t('practice.setUnavailable') }}</p>
      <div class="practice-footer-end">
        <RouterLink
          v-if="result.nextSet"
          class="btn btn-primary btn-wrap"
          :to="practiceSetRoute(result.type, result.nextSet.id)"
          data-testid="next-set"
        >
          <span><CjkText :text="t('practice.nextSet', { title: result.nextSet.title })" /></span>
        </RouterLink>
        <RouterLink
          v-else
          class="btn btn-primary"
          :to="{ name: 'student-practice', params: { type: PRACTICE_ACTIVITIES[nextType].slug } }"
          data-testid="next-type"
        >
          {{ t('practice.tryType', { type: t(`practiceType.${nextType}`) }) }}
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { RouterLink } from 'vue-router'

import IconGlyph from '@/components/common/IconGlyph.vue'
import NewBadges from '@/components/learn/NewBadges.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { nextPracticeType, PRACTICE_ACTIVITIES, practiceSetRoute } from '@/config/practiceActivities'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeResult, PracticeSet } from '@/types/learn'
import { focusStayedOrDropped } from '@/utils/focus'
import { tracingGlyphs } from '@/utils/tracing'

import type { PracticeCompletion } from './practiceTypes'

/**
 * A finished set, in the place of its player: the stage's counter complete, the Complete card (a check stamp when every
 * item was right, an open one otherwise, how it went and the XP it earned or why none), then Practise again and the next
 * set the server offers (the next one not done yet; with all done, the one after this), or the next activity when it
 * offers none (every set done and this the last). Today's goal is in the strip above the stage. A run of answered items
 * (Listening, Drag & Drop, Typing) counts the items answered and, when nothing went to Revision, the items correct.
 */
const props = defineProps<
  PracticeCompletion & {
    available: boolean
    /**
     * The set as played: its XP, whether it is done (every item right once, also in another tab meanwhile), so its XP
     * was paid then, and a traced set's characters and strokes.
     */
    set: PracticeSet
    /** Practise again is reading the set again. */
    busy?: boolean
  }
>()
const emit = defineEmits<{ again: [] }>()

const { t } = useLocalMessages({ practice: practiceMessages, badges: learnBadgeMessages })
const titleId = useId()
const heading = ref<HTMLHeadingElement | null>(null)

onMounted(() => {
  if (focusStayedOrDropped(null)) heading.value?.focus({ preventScroll: true })
})

/** Every item right; a reviewed flashcard set is complete whatever the ratings (cards still learned go to Revision). */
const complete = computed(() => props.result.allCorrect || props.result.type === 'FLASHCARDS')
const earned = computed(() => props.result.xp.xpEarned + props.result.xp.bonusXp)
const nextType = computed(() => nextPracticeType(props.result.type))
/** What the run put on the Revision list: the player's count, else every item not right. */
const revisionItemsAdded = computed(
  () => props.tally?.revisionItems ?? props.result.itemCount - props.result.correctCount,
)

/** "6 of 6 cards", "8 of 8 strokes", "4 of 4 paired", "5 of 5 answered": the counter of the stage, now complete. */
const counterLabel = computed(() => {
  const { type, itemCount: total } = props.result
  if (type === 'TRACING') {
    const strokes = props.set.strokeCount ?? total
    return t('practice.strokesOf', { drawn: strokes, total: strokes }, strokes)
  }
  if (type === 'MATCHING') return t('practice.pairedOf', { paired: total, total })
  if (type === 'FLASHCARDS') return t('practice.cardsOf', total)
  // A skipped item is not answered.
  return t('practice.answeredOf', { answered: props.tally?.answered ?? total, total })
})

/** "5 of 5 correct", "4 of 4 sentences correct", "6 of 6 words correct". */
function correctLine(result: PracticeResult): string {
  const values = { correct: result.correctCount, total: result.itemCount }
  if (result.type === 'DRAG_DROP') return t('practice.sentencesCorrect', values, result.itemCount)
  if (result.type === 'TYPING') return t('practice.wordsCorrect', values, result.itemCount)
  return t('practice.correctOf', values)
}

const title = computed(() => {
  const result = props.result
  if (result.type === 'FLASHCARDS') return t('practice.doneFlashcards')
  if (result.type === 'TRACING') {
    const raw = props.set.items[0]?.hanzi ?? ''
    const characters = tracingGlyphs(raw).join('') || raw
    return result.allCorrect ? t('practice.doneTracing', { characters }) : t('practice.notFinished')
  }
  if (result.type === 'MATCHING') {
    return result.allCorrect
      ? t('practice.doneMatching', { total: result.itemCount })
      : t('practice.firstTryPairs', { right: result.correctCount, total: result.itemCount })
  }
  // Answered sets show how many first answers were right (never "All correct" when a retry added a Revision item).
  return revisionItemsAdded.value === 0 || result.allCorrect
    ? correctLine(result)
    : t('practice.rightOf', { right: result.correctCount, total: result.itemCount })
})

const subtitle = computed(() => {
  const result = props.result
  if (result.type === 'FLASHCARDS') {
    // "5 got it · 1 added to Revision": the cards rated Still learning wait there.
    const again = result.itemCount - result.correctCount
    const known = t('practice.cardsKnown', { count: result.correctCount })
    return again > 0 ? `${known} · ${t('practice.cardsAddedToRevision', { count: again })}` : known
  }
  if (result.type === 'TRACING') return result.allCorrect ? (props.recap ?? '') : ''
  if (result.type === 'MATCHING' && result.allCorrect) return props.recap ?? ''
  if (revisionItemsAdded.value === 0 && props.tally?.unsure) return ''
  return revisionItemsAdded.value === 0
    ? t('practice.noNewRevisionItems')
    : t('practice.revisionItemsSaved', { count: revisionItemsAdded.value }, revisionItemsAdded.value)
})

/** Why the run earned nothing: the set's XP was earned before, or comes with every item right (once only). */
const xpNote = computed(() =>
  props.set.done || complete.value
    ? t('practice.xpAlreadyEarned')
    : t('practice.xpWhenAllRight', { xp: props.set.xpReward }),
)
</script>
