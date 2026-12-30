<template>
  <div class="daily-review" data-testid="daily-review">
    <strong>{{ t('learn.dailyReviewTitle', { title: review.title }) }}</strong>
    <p class="field-hint">{{ t('learn.dailyReviewRule', { xp: review.xp, limit: review.dailyLimit }) }}</p>
    <RouterLink
      class="btn btn-secondary btn-sm"
      :to="{ name: 'student-learn-lesson', params: { lessonId: review.lessonId } }"
    >
      {{ t('common.practiseAgain') }}
    </RouterLink>
  </div>
</template>

<script setup lang="ts">
import { RouterLink } from 'vue-router'

import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnMessages } from '@/plugins/learnMessages'
import type { DailyReview } from '@/types/learn'

defineProps<{ review: DailyReview }>()
const { t } = useLocalMessages({ learn: learnMessages })
</script>

<style scoped>
.daily-review {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  overflow-wrap: anywhere;
}
</style>
