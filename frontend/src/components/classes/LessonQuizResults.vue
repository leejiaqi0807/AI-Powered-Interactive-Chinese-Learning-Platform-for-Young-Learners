<template>
  <div class="quiz-results-links">
    <RouterLink
      class="btn btn-link student-lesson-best-link"
      :to="attemptRoute(quiz.bestAttemptId)"
      data-testid="quiz-best"
    >
      <IconGlyph name="history" :size="16" />{{ t('studentClasses.lesson.bestResult') }}
      <IconGlyph name="chevronRight" :size="16" />
    </RouterLink>
    <button
      v-if="quiz.attemptCount > 1"
      class="btn btn-link btn-sm"
      type="button"
      data-testid="quiz-history"
      :aria-expanded="expanded"
      @click="toggle"
    >
      {{ label }} <IconGlyph :name="expanded ? 'chevronUp' : 'chevronDown'" :size="16" />
    </button>
  </div>
  <div v-if="expanded" :aria-busy="history.pending.value">
    <DataNotice v-if="history.error.value" :error="history.error.value" :on-retry="history.reload" />
    <p v-else-if="history.loading.value" role="status" class="type-caption">{{ t('classes.loading') }}</p>
    <ol v-else class="row-list" :aria-label="label" data-testid="quiz-history-list">
      <li v-for="(attempt, index) in items" :key="attempt.attemptId">
        <RouterLink class="quiz-history-row" :to="attemptRoute(attempt.attemptId)">
          <span class="row-list-copy">
            <strong class="row-list-title">{{
              t('studentClasses.lesson.attempt', {
                number: totalItems - displayedPage * (history.data.value?.size ?? 0) - index,
              })
            }}</strong>
            <time class="row-list-meta" :datetime="attempt.submittedAt">{{
              formatFullDateTime(attempt.submittedAt)
            }}</time>
          </span>
          <strong>{{ attempt.percent }}%</strong>
          <IconGlyph name="chevronRight" :size="16" />
        </RouterLink>
      </li>
    </ol>
    <PaginationBar :label="label" :page="displayedPage" :total-pages="totalPages" icon-only @update:page="goToPage" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource, useServerPage } from '@/composables/useResource'
import { classesMessages } from '@/plugins/classesMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import type { StudentLesson } from '@/types/classes'
import { formatFullDateTime } from '@/utils/format'

const props = defineProps<{ quiz: NonNullable<StudentLesson['quiz']> }>()
const { t } = useLocalMessages({ studentClasses: studentClassesMessages, classes: classesMessages })
const expanded = ref(false)
const page = ref(0)
const history = useResource(() => studentClassesApi.quizHistory(props.quiz.id, page.value), false)
const { items, displayedPage, totalPages, totalItems, goToPage } = useServerPage(history, page, {
  stepBackFromEmpty: true,
})
const label = computed(() =>
  t('studentClasses.lesson.history', { count: history.data.value?.totalItems ?? props.quiz.attemptCount }),
)

watch(
  () => props.quiz.attemptCount,
  (count) => {
    history.replace(null)
    if (count < 2) expanded.value = false
    if (expanded.value) goToPage(0)
  },
)

function toggle(): void {
  expanded.value = !expanded.value
  if (expanded.value) goToPage(0)
}

function attemptRoute(attemptId: number | null) {
  return { name: 'student-quiz-attempt', params: { quizId: props.quiz.id, attemptId } }
}
</script>
