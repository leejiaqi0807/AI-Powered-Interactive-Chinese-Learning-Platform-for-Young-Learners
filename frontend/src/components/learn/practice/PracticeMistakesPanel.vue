<template>
  <section class="practice-stage practice-mistakes" :aria-labelledby="counts.all > 0 ? titleId : undefined">
    <StatePanel
      v-if="mistakes.loading.value && !mistakes.data.value"
      class="practice-stage-state"
      heading-tag="h2"
      tone="loading"
      :title="t('practice.mistakesLoading')"
      :message="t('practice.mistakesLoadingHint')"
    />
    <StatePanel
      v-else-if="mistakes.error.value && !mistakes.data.value"
      class="practice-stage-state"
      heading-tag="h2"
      tone="error"
      :title="t('practice.mistakesError')"
      :message="mistakes.error.value"
      @retry="mistakes.reload"
    />

    <template v-else-if="counts.all === 0">
      <StatePanel
        class="practice-stage-state"
        heading-tag="h2"
        tone="empty"
        icon="correct"
        :title="t('practice.noMistakesYet')"
        :message="t('practice.noMistakesHint')"
      />
      <div class="practice-footer">
        <div class="practice-footer-end">
          <RouterLink class="btn btn-primary" :to="{ name: 'student-practice', params: { type: 'flashcards' } }">
            {{ t('practice.startWithFlashcards') }}
          </RouterLink>
        </div>
      </div>
    </template>

    <template v-else>
      <header class="practice-mistakes-head">
        <div class="practice-mistakes-intro">
          <h2 :id="titleId" class="practice-mistakes-heading">
            <span class="practice-mistakes-icon"><IconGlyph name="pen" :size="19" /></span
            >{{ t('practice.mistakesToFix', { count: counts.all }, counts.all) }}
          </h2>
          <p class="practice-mistakes-call">{{ reviewLine }}</p>
        </div>
        <RouterLink class="btn btn-primary" :to="{ name: 'student-practice-review' }" data-testid="start-review">
          {{ t('practice.startReview') }}<IconGlyph name="arrowRight" :size="16" />
        </RouterLink>
      </header>
      <FilterChips
        :model-value="source"
        :label="t('practice.mistakeFilter')"
        :options="filters"
        @update:model-value="setSource"
      />

      <StatePanel
        v-if="mistakes.error.value"
        class="practice-stage-state"
        tone="error"
        :title="t('practice.mistakesError')"
        :message="mistakes.error.value"
        @retry="mistakes.reload"
      />
      <p v-else-if="mistakes.loading.value || changingSource" class="type-caption" role="status">
        {{ t('practice.mistakesLoading') }}
      </p>
      <template v-else>
        <ul v-if="rows.length" class="practice-mistake-list">
          <li v-for="row in rows" :key="row.id" class="practice-mistake" data-testid="mistake-row">
            <div class="practice-mistake-copy">
              <p class="practice-mistake-question"><CjkText :text="questionOf(row)" /></p>
              <p v-if="row.stillLearning" class="practice-mistake-answers">
                <CjkText
                  :text="t('practice.stillLearningRow', { hanzi: row.hanzi ?? '', meaning: row.correctAnswer })"
                />
              </p>
              <p v-else class="practice-mistake-answers">
                <CjkText
                  :text="
                    row.yourAnswer ? t('practice.youAnswered', { answer: row.yourAnswer }) : t('practice.youSkipped')
                  "
                />
                ·
                <span class="practice-mistake-correction"
                  ><CjkText :text="t('practice.correctWas', { answer: row.correctAnswer })"
                /></span>
              </p>
            </div>
            <span class="practice-mistake-tags">
              <span v-if="row.sureWrong" class="tag is-strong">{{ t('practice.youWereSure') }}</span>
              <span class="tag is-outline practice-mistake-source">
                <IconGlyph :name="row.source === 'LEARN' ? 'learn' : 'practice'" :size="13" />
                {{ row.source === 'LEARN' ? t('nav.learn') : t('nav.practice') }}
              </span>
            </span>
          </li>
        </ul>
        <StatePanel
          v-else
          class="practice-stage-state"
          tone="empty"
          icon="correct"
          :title="t('practice.noneFromSource')"
          :message="t('practice.noneFromSourceHint')"
        />
        <p v-if="moreCount > 0" class="practice-mistakes-more">
          {{ t('practice.moreMistakes', { more: moreCount }) }}
        </p>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { RouterLink } from 'vue-router'

import { mistakesApi } from '@/api/learn'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { MISTAKES_REVIEW_SIZE, mistakesReview } from '@/config/practiceActivities'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { MistakeRow, MistakeSource } from '@/types/learn'

/**
 * The Mistakes tab: the waiting mistakes filtered by where they came from (All · Learn · Practice, each with its
 * count), each with what was asked and either what was answered and the right answer, or the flashcard marked "Still
 * learning" (reviewed as a multiple-choice question). Reviews cover up to MISTAKES_REVIEW_SIZE across all filters.
 */
const VISIBLE_ROWS = 6

const { t } = useLocalMessages({ practice: practiceMessages })
const titleId = useId()

const source = ref<MistakeSource | null>(null)
const mistakes = useResource(async () => {
  const requestedSource = source.value
  return { ...(await mistakesApi.list(requestedSource, VISIBLE_ROWS)), source: requestedSource }
})

const changingSource = computed(() => mistakes.data.value?.source !== source.value)
const rows = computed(() => mistakes.data.value?.page.items ?? [])
const moreCount = computed(() => Math.max(0, (mistakes.data.value?.page.totalItems ?? 0) - rows.value.length))

const counts = computed(() => ({
  all: mistakes.data.value?.all ?? 0,
  learn: mistakes.data.value?.learn ?? 0,
  practice: mistakes.data.value?.practice ?? 0,
}))

/** The next review covers the whole waiting list or the first batch. */
const reviewLine = computed(() => {
  const total = counts.value.all
  const review = mistakesReview(total)
  const values = { ...review, total, reward: t('common.mistakeReward', { xp: review.xp }) }
  return total <= MISTAKES_REVIEW_SIZE
    ? t('practice.reviewAll', values, review.count)
    : t('practice.reviewSome', values)
})

const filters = computed(() => [
  { value: null, label: t('practice.filterAll'), count: counts.value.all },
  { value: 'LEARN' as const, label: t('nav.learn'), count: counts.value.learn, testId: 'filter-learn' },
  {
    value: 'PRACTICE' as const,
    label: t('nav.practice'),
    count: counts.value.practice,
    testId: 'filter-practice',
  },
])

function setSource(value: MistakeSource | null): void {
  if (value === source.value) return
  source.value = value
  void mistakes.reload()
}

function questionOf(row: MistakeRow): string {
  switch (row.type) {
    case 'MEANING':
      return t('practice.askMeaning', { hanzi: row.hanzi ?? '' })
    case 'PINYIN':
      return t('practice.askPinyin', { hanzi: row.hanzi ?? '' })
    case 'HANZI':
      return t('practice.askHanzi', { meaning: row.meaning ?? '' })
    case 'LISTEN_CHOOSE':
      return t('practice.askListenChoose')
    case 'LISTEN_BUILD':
      return t('practice.askListenBuild', { hanzi: row.hanzi ?? '' })
    case 'TRANSLATE_BUILD':
      return t('practice.askTranslate', { meaning: row.meaning ?? '' })
    default:
      return row.prompt || t('practice.askListenChoose')
  }
}
</script>
