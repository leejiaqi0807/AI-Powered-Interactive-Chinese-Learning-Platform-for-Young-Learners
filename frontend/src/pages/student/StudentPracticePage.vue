<template>
  <div class="page-stack practice-page">
    <h1 class="sr-only">{{ view === 'revision' ? t('practice.revisionTitle') : t('nav.practice') }}</h1>
    <RouteTabs :tabs="tabs" :label="t('practice.tabsLabel')" />
    <!-- Holds its line while today's numbers load, so the stage does not jump. -->
    <div class="practice-goal-line">
      <DailyGoalMeter v-if="today.data.value" strip :today="today.data.value" />
      <span v-else-if="today.loading.value" class="skeleton practice-goal-skeleton" aria-hidden="true" />
      <DataNotice :error="today.error.value" @retry="today.reload" />
    </div>
    <PracticeRevisionPanel v-if="view === 'revision'" @total="revisionCount = $event" />
    <PracticeTypeView v-else :key="view" :type="view" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { xpApi } from '@/api/learn'
import DataNotice from '@/components/common/DataNotice.vue'
import RouteTabs, { type RouteTab } from '@/components/common/RouteTabs.vue'
import DailyGoalMeter from '@/components/learn/DailyGoalMeter.vue'
import PracticeRevisionPanel from '@/components/learn/practice/PracticeRevisionPanel.vue'
import PracticeTypeView from '@/components/learn/practice/PracticeTypeView.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { progressVersion } from '@/composables/useProgressRefresh'
import { useResource } from '@/composables/useResource'
import { PRACTICE_ACTIVITIES, PRACTICE_TYPES } from '@/config/practiceActivities'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeType } from '@/types/learn'
import '@/styles/learn-shared.css'
import '@/styles/learn-practice.css'

/**
 * Practice: the seven tabs (six activities and Revision), today's goal ("X / Y XP", then "Goal reached"), and one
 * stage for the open tab. There is no hub: `/student/practice` opens the first tab.
 */
const FIRST_TAB = PRACTICE_TYPES[0]

const route = useRoute()
const { t } = useLocalMessages({ practice: practiceMessages })

const today = useResource(xpApi.today)
// The filtered list includes its own account-wide total. A slower goal response may predate it.
const revisionCount = ref<number>()

const view = computed<'revision' | PracticeType>(() => {
  const slug = route.params.type
  if (slug === 'revision') return slug
  return PRACTICE_TYPES.find((type) => PRACTICE_ACTIVITIES[type].slug === slug) ?? FIRST_TAB
})

const tabs = computed<RouteTab[]>(() => [
  ...PRACTICE_TYPES.map((type) => {
    const { slug, icon } = PRACTICE_ACTIVITIES[type]
    return {
      label: t(`practiceType.${type}`),
      to: { name: 'student-practice', params: { type: slug } },
      icon,
      testId: `type-${slug}`,
    }
  }),
  {
    label: t('practice.revisionTitle'),
    to: { name: 'student-practice', params: { type: 'revision' } },
    icon: 'retry',
    count: revisionCount.value ?? today.data.value?.mistakesWaiting,
  },
])

// Practice here (a finished set or a recorded mistake) changes today's goal, the streak and the Revision count.
watch(progressVersion, () => {
  revisionCount.value = undefined
  void today.reload()
})
watch(view, (next) => {
  if (next === 'revision' || today.error.value !== null) void today.reload()
})
</script>
