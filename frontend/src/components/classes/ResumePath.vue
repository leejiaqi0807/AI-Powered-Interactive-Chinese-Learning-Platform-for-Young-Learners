<template>
  <RouterLink
    class="btn btn-primary btn-wrap"
    :to="next ? { name: 'student-learn-lesson', params: { lessonId: next.id } } : { name: 'student-learn' }"
  >
    {{ t('bridge.backPath') }}<span v-if="next"> · {{ next.title }}</span>
  </RouterLink>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { learnApi } from '@/api/learn'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { bridgeMessages } from '@/plugins/bridgeMessages'

const { t } = useLocalMessages({ bridge: bridgeMessages })
const path = useResource(() => learnApi.path())
const next = computed(() => {
  const levels = path.data.value?.levels ?? []
  for (const level of levels) {
    for (const unit of level.units) {
      const stop = unit.lessons.find((item) => item.current && item.state === 'AVAILABLE')
      if (stop) return stop
    }
    if (level.checkpoint?.state === 'AVAILABLE' && !level.optionalReview) return null
  }
  return null
})
</script>
