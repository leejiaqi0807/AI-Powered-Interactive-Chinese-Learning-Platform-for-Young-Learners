<template>
  <section class="panel practice-stage" :aria-labelledby="counts.all > 0 ? titleId : undefined">
    <ResourcePanel
      v-if="(revisionList.loading.value || revisionList.error.value) && !counts.all"
      class="practice-stage-state"
      heading-tag="h2"
      :resource="revisionList"
      :loading-title="t('practice.revisionLoading')"
      :loading-message="t('learn.reviewLoadingHint')"
      :error-title="t('practice.revisionError')"
    />

    <StatePanel
      v-else-if="counts.all === 0"
      class="practice-stage-state"
      heading-tag="h2"
      tone="empty"
      icon="correct"
      :title="t('practice.emptyRevisionTitle')"
      :message="t('learn.nothingToReviewHint')"
    >
      <template #actions>
        <PracticeSuggestion from="revision" class="btn btn-primary" />
      </template>
    </StatePanel>

    <template v-else>
      <!-- The chips carry the counts; the heading names the stage for assistive technology. -->
      <h2 :id="titleId" class="sr-only">{{ t('practice.revisionItemCount', counts.all) }}</h2>
      <div class="practice-review-actions">
        <FilterChips
          :model-value="source"
          :label="t('practice.revisionFilter')"
          :options="filters"
          @update:model-value="setSource"
        />
        <div v-if="reviewTotal && !changingSource && !revisionList.error.value" class="practice-footer-end">
          <p class="practice-revision-call">{{ reviewLine }}</p>
          <RouterLink class="btn btn-primary" :to="reviewRoute()" data-testid="start-review">
            <IconGlyph name="retry" :size="16" />{{ t('practice.startReview') }}
          </RouterLink>
        </div>
      </div>

      <StatePanel
        v-if="revisionList.error.value"
        class="practice-stage-state"
        tone="error"
        :title="t('practice.revisionError')"
        :message="revisionList.error.value"
        @retry="revisionList.reload"
      />
      <StatePanel
        v-else-if="revisionList.loading.value || changingSource"
        class="practice-stage-state"
        tone="loading"
        :title="t('practice.revisionLoading')"
        :message="t('learn.reviewLoadingHint')"
      />
      <template v-else>
        <ul v-if="rows.length" class="practice-revision-list">
          <li v-for="row in rows" :key="row.id" class="practice-revision-item" data-testid="revision-row">
            <div class="practice-revision-item-copy">
              <p :id="`${titleId}-question-${row.id}`" class="practice-revision-item-question">
                <CjkText :text="questionOf(row)" />
              </p>
              <p class="practice-revision-item-answers"><CjkText :text="detailOf(row)" /></p>
            </div>
            <span class="practice-revision-item-tags">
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
          :label="t('practice.revisionTitle')"
          :page="displayedPage"
          :total-pages="totalPages"
          @update:page="goToPage"
        />
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { reviewOrigin } from '@/utils/reviewOrigin'
import { computed, ref, useId, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { revisionApi } from '@/api/learn'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { onDataChange } from '@/composables/dataChanges'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useQuerySync } from '@/composables/usePageNavigation'
import { useResource, useServerPage } from '@/composables/useResource'
import { REVISION_SESSION_SIZE, revisionSource, revisionSessionInfo } from '@/config/practiceActivities'
import { learnSharedMessages } from '@/plugins/learnSharedMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { RevisionItem, RevisionSource } from '@/types/learn'
import { pageFromQuery, pageQuery } from '@/utils/routeQuery'

import PracticeSuggestion from './PracticeSuggestion.vue'

/**
 * The Revision tab: saved items filtered by where they came from (All · Learn · Practice, each with its
 * count), each with what was asked and either what was answered and the right answer, or the flashcard marked "Still
 * learning" (reviewed as a multiple-choice question). A review covers the selected source across pages.
 */
const VISIBLE_ROWS = 6

const { t } = useLocalMessages({ practice: practiceMessages, learn: learnSharedMessages })
const titleId = useId()
const emit = defineEmits<{ total: [count: number] }>()

const route = useRoute()
const sync = useQuerySync()
const source = ref(revisionSource(route.query.source) ?? null)
const page = ref(pageFromQuery(route.query.page))
const revisionList = useResource(async () => {
  const requestedSource = source.value
  return { ...(await revisionApi.list(requestedSource, VISIBLE_ROWS, page.value)), source: requestedSource }
})
function syncAddress() {
  sync({ query: { ...reviewOrigin(route.query), source: source.value ?? undefined, page: pageQuery(page.value) } })
}
onDataChange(['progress', 'resume'], revisionList.reload)
const {
  items: rows,
  displayedPage,
  totalItems: reviewTotal,
  totalPages,
  goToPage,
} = useServerPage({ data: computed(() => revisionList.data.value?.page ?? null), reload: revisionList.reload }, page, {
  onPageChange: syncAddress,
})

watch(
  () => route.query,
  (query) => {
    if (route.name !== 'student-practice' || route.params.type !== 'revision') return
    const next = revisionSource(query.source) ?? null
    const index = pageFromQuery(query.page)
    if (source.value === next && page.value === index) return
    source.value = next
    page.value = index
    void revisionList.reload()
  },
)

watch(revisionList.data, (list) => {
  if (list) emit('total', list.all)
})

const changingSource = computed(() => revisionList.data.value?.source !== source.value)

function reviewRoute(id?: number) {
  return {
    name: 'student-practice-review',
    query: {
      ...reviewOrigin(route.query),
      source: source.value ?? undefined,
      page: pageQuery(displayedPage.value),
      revisionItemId: id,
    },
  }
}

const counts = computed(() => revisionList.data.value ?? { all: 0, learn: 0, practice: 0 })

/** The next review covers the selected source or its first batch. */
const reviewLine = computed(() => {
  const total = reviewTotal.value
  const review = revisionSessionInfo(total)
  const values = { ...review, total, reward: t('common.revisionReward', { xp: review.xp }) }
  return t(total <= REVISION_SESSION_SIZE ? 'practice.reviewAll' : 'practice.reviewSome', values)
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

function setSource(value: RevisionSource | null): void {
  if (value === source.value) return
  source.value = value
  page.value = 0
  syncAddress()
  void revisionList.reload()
}

function questionOf(row: RevisionItem): string {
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
function detailOf(row: RevisionItem): string {
  if (row.stillLearning) {
    return t('practice.stillLearningRow', { hanzi: row.hanzi ?? '', meaning: row.correctAnswer })
  }
  const answered = row.yourAnswer ? t('practice.youAnswered', { answer: row.yourAnswer }) : t('practice.youSkipped')
  return `${answered} · ${t('practice.correctWas', { answer: row.correctAnswer })}`
}
</script>
