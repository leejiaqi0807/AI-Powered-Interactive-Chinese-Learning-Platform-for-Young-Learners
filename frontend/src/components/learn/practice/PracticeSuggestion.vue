<template>
  <DataNotice v-if="error && !isStale()" :error="error" @retry="reload" />
  <span v-else-if="loading" class="sr-only" role="status">{{ t('common.loadingTitle') }}</span>
  <RouterLink v-else-if="action" v-bind="$attrs" :to="action.to">{{ action.label }}</RouterLink>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import { practiceApi } from '@/api/learn'
import DataNotice from '@/components/common/DataNotice.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { nextPracticeType, PRACTICE_ACTIVITIES } from '@/config/practiceActivities'
import { practiceMessages } from '@/plugins/practiceMessages'
import { PRACTICE_TYPES, type PracticeType } from '@/types/learn'

defineOptions({ inheritAttrs: false })
const props = defineProps<
  { from: 'receipt' | 'empty'; after: PracticeType } | { from: 'revision' | 'progress'; after?: never }
>()
const { t } = useLocalMessages({ practice: practiceMessages })
const { isStale } = useStaleGuard().captureSession()

// Mount only when a suggestion is needed. Follow the tab order, stopping at the first playable type.
// A failed read must stay retryable and cannot be treated as an empty category.
const { data, error, loading, reload } = useResource(async () => {
  let type = props.after ? nextPracticeType(props.after) : PRACTICE_TYPES[0]
  const limit = PRACTICE_TYPES.length - (props.after ? 1 : 0)
  for (let i = 0; i < limit; i++) {
    if (isStale()) return null
    const sets = await practiceApi.sets(type)
    if (isStale()) return null
    if (sets.length) return { type }
    type = nextPracticeType(type)
  }
  return { type: null }
})

const action = computed<{ to: RouteLocationRaw; label: string } | null>(() => {
  if (!data.value) return null
  const { type } = data.value
  if (!type) {
    if (props.from === 'empty') return null
    return props.from === 'receipt'
      ? { to: '/student/progress', label: t('nav.progress') }
      : { to: '/student/learn', label: t('nav.learn') }
  }
  const to = { name: 'student-practice', params: { type: PRACTICE_ACTIVITIES[type].slug } }
  if (props.from === 'progress')
    return { to: type === 'FLASHCARDS' ? '/student/practice' : to, label: t('nav.practice') }
  const label =
    props.from === 'revision' && type === 'FLASHCARDS'
      ? t('practice.startWithFlashcards')
      : t('practice.tryType', { type: t('practiceType.' + type) })
  return { to, label }
})
</script>
