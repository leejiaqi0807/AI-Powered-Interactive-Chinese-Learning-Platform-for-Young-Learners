<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.progress') }}</h1>

    <PlanProgressCard />

    <TransferCoach />
    <div class="progress-row">
      <!-- Am I improving? Each skill, what changed in the last seven days, and what to do next. -->
      <section class="panel progress-skills" aria-labelledby="progress-skills-title" data-testid="skills">
        <div class="progress-card-head">
          <h2 id="progress-skills-title" class="card-title">{{ t('progress.skills') }}</h2>
          <p v-if="hasActivities" class="type-caption">
            {{ t('progress.skillsCounted') }}<template v-if="weakest"> · {{ t('progress.skillsChange') }}</template>
          </p>
        </div>
        <DataNotice v-if="skills.data.value" :error="skills.error.value" @retry="skills.reload" />
        <!-- The four skills in outline, so that the answers under them stay where they are. -->
        <template v-if="skills.loading.value && !skills.data.value">
          <p class="sr-only" role="status">{{ t('common.loadingTitle') }}</p>
          <div class="progress-skill-grid" aria-hidden="true">
            <div v-for="row in 4" :key="row" class="progress-skill-loading">
              <span class="skeleton skeleton-line is-short" />
              <span class="skeleton progress-skeleton-bar" />
            </div>
          </div>
        </template>
        <StatePanel
          v-else-if="skills.error.value && !skills.data.value"
          tone="error"
          spacious
          :title="t('common.errorTitle')"
          :message="skills.error.value"
          @retry="skills.reload"
        />
        <ul v-else class="progress-skill-grid">
          <li v-for="row in skillRows" :key="row.skill" class="progress-skill">
            <span class="progress-skill-name">{{ row.label }}</span>
            <span class="type-caption progress-skill-change">{{ row.change }}</span>
            <strong class="progress-skill-percent">{{ row.available ? `${row.percent}%` : '—' }}</strong>
            <ProgressBar
              v-if="row.available"
              class="is-sm progress-skill-bar"
              :progress="row.percent"
              :label="row.label"
            />
          </li>
        </ul>
        <ProgressAnswers />
        <div v-if="skills.data.value" class="progress-skills-foot">
          <p v-if="!hasActivities">{{ t('progress.noActivities') }}</p>
          <template v-else-if="skillsComplete">
            <p>{{ t('progress.skillsComplete') }}</p>
            <PracticeSuggestion from="progress" class="btn btn-secondary btn-sm" />
          </template>
          <template v-else>
            <p v-if="weakest">{{ t('progress.weakest', { skill: t(SKILLS[weakest].label) }) }}</p>
            <RouterLink
              v-if="nextPractice"
              class="btn btn-secondary btn-sm"
              :to="{ name: 'student-practice', params: { type: PRACTICE_ACTIVITIES[nextPractice].slug } }"
            >
              {{ weakest ? t(SKILLS[weakest].action) : t('common.openPractice') }}
            </RouterLink>
            <RouterLink v-else class="btn btn-secondary btn-sm" :to="{ name: 'student-learn' }">
              {{ t('progress.openPath') }}
            </RouterLink>
          </template>
        </div>
      </section>

      <!-- The rank, kept small: progress is about skills first. -->
      <div v-if="overview.loading.value && !data" class="panel progress-level">
        <p class="sr-only" role="status">{{ t('common.loadingTitle') }}</p>
        <span class="skeleton skeleton-line is-short" aria-hidden="true" />
        <div class="progress-level-head" aria-hidden="true">
          <span class="skeleton progress-skeleton-medal" />
          <span class="skeleton skeleton-line is-short" />
        </div>
        <div class="progress-level-foot" aria-hidden="true">
          <span class="skeleton progress-skeleton-bar" />
          <span class="skeleton skeleton-line" />
        </div>
      </div>
      <StatePanel
        v-else-if="overview.error.value && !data"
        class="panel"
        heading-tag="h2"
        tone="error"
        spacious
        :title="t('common.errorTitle')"
        :message="overview.error.value"
        @retry="overview.reload"
      />
      <section
        v-else-if="data"
        class="panel progress-level"
        aria-labelledby="progress-level-title"
        data-testid="xp-level"
      >
        <h2 id="progress-level-title" class="card-title">{{ t('progress.yourRank') }}</h2>
        <div class="progress-level-head">
          <strong class="rank-medal progress-level-medal" aria-hidden="true">{{ data.level }}</strong>
          <p class="progress-level-title">
            <span class="sr-only">{{ t('progress.rankN', { rank: data.level }) }} · </span
            >{{ t(xpLevelTitleKey(data.level)) }}
          </p>
        </div>
        <div class="progress-level-foot">
          <ProgressBar :progress="data.xpIntoLevel" :label="t('progress.toNextRank')" />
          <p class="progress-level-next">
            {{
              t('progress.xpToRank', {
                xp: data.nextLevelXp - data.totalXp,
                rank: data.level + 1,
                title: t(xpLevelTitleKey(data.level + 1)),
              })
            }}
          </p>
        </div>
      </section>
    </div>

    <div v-if="data" class="progress-row">
      <!-- The streak: the number, then the month with every day the daily goal was reached. -->
      <section
        class="panel progress-streak"
        aria-labelledby="progress-streak-title"
        :aria-busy="overview.pending.value || undefined"
        data-testid="streak"
      >
        <DataNotice :error="overview.error.value" @retry="overview.reload" />
        <StreakCalendar :calendar="data.calendar" @month="showMonth">
          <div class="progress-streak-head">
            <strong class="progress-stat-figure" aria-hidden="true">{{ data.currentStreak }}</strong>
            <div>
              <h2 id="progress-streak-title" class="card-title">
                <span class="sr-only">{{ data.currentStreak }} </span>{{ t('progress.dayStreak') }}
              </h2>
              <p class="type-caption">{{ streakHint }}</p>
            </div>
          </div>
        </StreakCalendar>
      </section>

      <!-- Badges: earned ones are filled, the rest wait dashed with how to earn them. -->
      <section class="panel progress-badges" aria-labelledby="progress-badges-title" data-testid="badges">
        <h2 id="progress-badges-title" class="card-title">{{ t('progress.badges') }}</h2>
        <ul class="progress-badge-grid">
          <li v-for="badge in data.badges" :key="badge.key">
            <button
              class="progress-badge"
              :class="{ 'is-earned': badge.earned }"
              type="button"
              :data-testid="`badge-${badge.key}`"
              @click="badgeKey = badge.key"
            >
              <span class="progress-badge-icon" aria-hidden="true">
                <IconGlyph :name="BADGES[badge.key].icon" :size="24" />
              </span>
              <span class="progress-badge-name">{{ t(BADGES[badge.key].nameKey) }}</span>
              <span v-if="!badge.earned" class="progress-badge-when">{{ t(BADGES[badge.key].ruleKey) }}</span>
              <span class="sr-only">{{ badge.earned ? t('progress.earned') : t('progress.notEarned') }}</span>
            </button>
          </li>
        </ul>
      </section>
    </div>

    <!-- A badge: when it was earned (or that it is not yet) and how it is earned. -->
    <AppOverlay
      v-if="openBadge"
      :title="t(BADGES[openBadge.key].nameKey)"
      :subtitle="
        openBadge.earned
          ? t('progress.badgeEarnedOn', { date: formatDate(openBadge.earnedAt) })
          : t('progress.notEarned')
      "
      test-id="badge-detail"
      @close="badgeKey = null"
    >
      <div class="progress-badge-rule" :class="{ 'is-earned': openBadge.earned }">
        <span class="progress-badge-icon is-lg" aria-hidden="true">
          <IconGlyph :name="BADGES[openBadge.key].icon" :size="32" />
        </span>
        <div class="progress-badge-rule-copy">
          <p class="card-title">{{ openBadge.earned ? t('progress.howYouEarnedIt') : t('progress.howToEarnIt') }}</p>
          <p>{{ t(BADGES[openBadge.key].ruleKey) }}</p>
        </div>
      </div>
      <template #footer>
        <button class="btn btn-secondary" type="button" @click="badgeKey = null">{{ t('common.close') }}</button>
      </template>
    </AppOverlay>
  </div>
</template>

<script setup lang="ts">
import TransferCoach from '@/components/learn/TransferCoach.vue'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'

import { xpApi } from '@/api/learn'
import AppOverlay from '@/components/common/AppOverlay.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import ProgressAnswers from '@/components/learn/ProgressAnswers.vue'
import PracticeSuggestion from '@/components/learn/practice/PracticeSuggestion.vue'
import StreakCalendar from '@/components/learn/StreakCalendar.vue'
import PlanProgressCard from '@/components/plan/PlanProgressCard.vue'
import { onDataChange } from '@/composables/dataChanges'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { PRACTICE_ACTIVITIES } from '@/config/practiceActivities'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { progressMessages } from '@/plugins/progressMessages'
import type { BadgeKey, ProgressSkill } from '@/types/learn'
import { formatDate } from '@/utils/format'
import { BADGES } from '@/utils/learnBadges'
import { xpLevelTitleKey } from '@/utils/xpLevel'
import '@/styles/learn-progress.css'

/**
 * Progress answers "Am I improving?": the plan across the top, the skills with gains over the last seven days and the
 * weakest one to practise (with recent answers and hints), the rank beside them, then the streak calendar and the
 * badges.
 */

const SKILLS: Readonly<Record<ProgressSkill, { label: string; action: string }>> = {
  VOCABULARY: { label: 'progress.skillVocabulary', action: 'progress.practiseVocabulary' },
  LISTENING: { label: 'progress.skillListening', action: 'progress.practiseListening' },
  CHARACTERS: { label: 'progress.skillCharacters', action: 'progress.practiseCharacters' },
  SENTENCES: { label: 'progress.skillSentences', action: 'progress.practiseSentences' },
}

const { t } = useLocalMessages({ progress: progressMessages, badges: learnBadgeMessages })

let month: string | null = null
const overview = useResource(() => xpApi.progress(month))
const skills = useResource(xpApi.progressSkills)
onDataChange(['progress', 'study', 'day', 'resume'], overview.reload, skills.reload)
const data = overview.data

const weakest = computed(() => skills.data.value?.weakest ?? null)
const nextPractice = computed(() => skills.data.value?.nextPractice)
const hasActivities = computed(() => skillRows.value.some((row) => row.available))
// The API chooses the minimum only among skills with published activities.
const skillsComplete = computed(() => skillRows.value.some((row) => row.skill === weakest.value && row.percent === 100))

const skillRows = computed(() =>
  (skills.data.value?.skills ?? []).map(({ skill, percent, weeklyChange, total }) => {
    const available = total !== 0
    let change = ''
    if (!available) change = t('progress.unavailable')
    else if (percent === 0) change = t('progress.noneCompleted')
    else if (weeklyChange > 0) change = `+${weeklyChange}`
    return { skill, available, label: t(SKILLS[skill].label), percent, change }
  }),
)

const badgeKey = ref<BadgeKey | null>(null)
const openBadge = computed(() => data.value?.badges.find((badge) => badge.key === badgeKey.value))

const streakHint = computed(() => {
  const value = data.value
  if (!value) return ''
  if (value.bestStreak === 0) return t('progress.startStreak')
  return t(
    value.currentStreak ? 'progress.best' : 'progress.restartStreak',
    { days: value.bestStreak },
    value.bestStreak,
  )
})

function showMonth(next: string): void {
  if (overview.pending.value ? next === month : next === data.value?.calendar.month && !overview.error.value) return
  month = next
  void overview.reload()
}
</script>
