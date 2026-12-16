<template>
  <section class="panel practice-stage" :aria-labelledby="counts.all > 0 ? titleId : undefined">
    <ResourcePanel
      v-if="(mistakes.loading.value || mistakes.error.value) && !counts.all"
      class="practice-stage-state"
      heading-tag="h2"
      :resource="mistakes"
      :loading-title="t('practice.mistakesLoading')"
      :loading-message="t('practice.mistakesLoadingHint')"
      :error-title="t('practice.mistakesError')"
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
      <!-- The chips carry the counts; the heading names the stage for assistive technology. -->
      <h2 :id="titleId" class="sr-only">{{ t('practice.mistakesToFix', { count: counts.all }, counts.all) }}</h2>
      <div class="practice-review-actions">
        <FilterChips
          :model-value="source"
          :label="t('practice.mistakeFilter')"
          :options="filters"
          @update:model-value="setSource"
        />
        <div v-if="reviewTotal && !changingSource && !mistakes.error.value" class="practice-footer-end">
          <p class="practice-mistakes-call">{{ reviewLine }}</p>
          <RouterLink class="btn btn-primary" :to="reviewRoute()" data-testid="start-review">
            <IconGlyph name="retry" :size="16" />{{ t('practice.startReview') }}
          </RouterLink>
        </div>
      </div>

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
              <p :id="`${titleId}-question-${row.id}`" class="practice-mistake-question">
                <CjkText :text="questionOf(row)" />
              </p>
              <p class="practice-mistake-answers"><CjkText :text="detailOf(row)" /></p>
            </div>
            <span class="practice-mistake-tags">
              <span v-if="row.sureWrong" class="tag is-strong">{{ t('practice.youWereSure') }}</span>
              <span class="tag is-outline">
                {{ row.source === 'LEARN' ? t('nav.learn') : t('nav.practice') }}
              </span>
            </span>
            <RouterLink
              class="btn btn-secondary btn-sm"
              :to="reviewRoute(row.id)"
              :aria-describedby="`${titleId}-question-${row.id}`"
              data-testid="review-one"
            >
              {{ t('practice.reviewOne') }}
            </RouterLink>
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
        <PaginationBar
          :label="t('practice.mistakesTitle')"
          :page="displayedPage"
          :total-pages="totalPages"
          @update:page="goToPage"
        />
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { mistakesApi } from '@/api/learn'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useQuerySync } from '@/composables/usePageNavigation'
import { useResource, useServerPage } from '@/composables/useResource'
import { onDataChange } from '@/composables/useProgressRefresh'
import { MISTAKES_REVIEW_SIZE, mistakeSource, mistakesReview } from '@/config/practiceActivities'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { MistakeRow, MistakeSource } from '@/types/learn'
import { pageFromQuery, pageQuery } from '@/utils/routeQuery'

/**
 * The Mistakes tab: the waiting mistakes filtered by where they came from (All · Learn · Practice, each with its
 * count), each with what was asked and either what was answered and the right answer, or the flashcard marked "Still
 * learning" (reviewed as a multiple-choice question). A review covers the selected source across pages.
 */
const VISIBLE_ROWS = 6

const { t } = useLocalMessages({ practice: practiceMessages })
const titleId = useId()
const emit = defineEmits<{ total: [count: number] }>()

const route = useRoute()
const sync = useQuerySync()
const source = ref(mistakeSource(route.query.source))
const page = ref(pageFromQuery(route.query.page))
const mistakes = useResource(async () => {
  const requestedSource = source.value
  return { ...(await mistakesApi.list(requestedSource, VISIBLE_ROWS, page.value)), source: requestedSource }
})
function syncAddress() {
  sync({ query: { source: source.value ?? undefined, page: pageQuery(page.value) } })
}
onDataChange(['progress', 'resume'], mistakes.reload)
const {
  items: rows,
  displayedPage,
  totalItems: reviewTotal,
  totalPages,
  goToPage,
} = useServerPage({ data: computed(() => mistakes.data.value?.page ?? null), reload: mistakes.reload }, page, {
  stepBackFromEmpty: true,
  onPageChange: syncAddress,
})

watch(
  () => route.query,
  (query) => {
    if (route.name !== 'student-practice' || route.params.type !== 'mistakes') return
    const next = mistakeSource(query.source)
    const index = pageFromQuery(query.page)
    if (source.value === next && page.value === index) return
    source.value = next
    page.value = index
    void mistakes.reload()
  },
)

watch(mistakes.data, (list) => {
  if (list) emit('total', list.all)
})

const changingSource = computed(() => mistakes.data.value?.source !== source.value)

function reviewRoute(id?: number) {
  return {
    name: 'student-practice-review',
    query: { source: source.value ?? undefined, page: pageQuery(displayedPage.value), mistakeId: id },
  }
}

const counts = computed(() => mistakes.data.value ?? { all: 0, learn: 0, practice: 0 })

/** The next review covers the selected source or its first batch. */
const reviewLine = computed(() => {
  const total = reviewTotal.value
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
  page.value = 0
  syncAddress()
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

/** "You answered 晚上好 · correct: 早上好", or for a flashcard: "Flashcards · marked “Still learning” · 你好 = Hello". */
function detailOf(row: MistakeRow): string {
  if (row.stillLearning) {
    return t('practice.stillLearningRow', { hanzi: row.hanzi ?? '', meaning: row.correctAnswer })
  }
  const answered = row.yourAnswer ? t('practice.youAnswered', { answer: row.yourAnswer }) : t('practice.youSkipped')
  return `${answered} · ${t('practice.correctWas', { answer: row.correctAnswer })}`
}
</script>
