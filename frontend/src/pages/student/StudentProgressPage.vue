<template>
  <div class="page-stack student-progress-page">
    <h1>{{ t('nav.progress') }}</h1>
    <PlanProgressCard />

    <div class="progress-layout">
      <div class="progress-column">
        <section class="panel progress-skills" aria-labelledby="progress-skills-title" data-testid="skills">
          <h2 id="progress-skills-title">{{ t('progress.skills') }}</h2>
          <StatePanel
            v-if="loadingSkills"
            tone="loading"
            spacious
            :title="t('common.loadingTitle')"
            :message="t('common.loadingMessage')"
          />
          <StatePanel
            v-else-if="skillsError"
            tone="error"
            spacious
            :title="t('common.errorTitle')"
            :message="skillsError"
            @retry="reloadSkills"
          />
          <template v-else>
            <div class="progress-skill-head" aria-hidden="true">
              <span>{{ t('progress.mastery') }}</span>
              <span :title="t('progress.skillsChange')">{{ t('progress.weeklyGain') }}</span>
            </div>
            <p class="sr-only">{{ t('progress.skillsChange') }}</p>
            <ul class="progress-skill-grid">
              <li
                v-for="row in skillRows"
                :key="row.skill"
                class="progress-skill"
                :class="{ 'is-focus': row.skill === weakest }"
              >
                <div class="progress-skill-label">
                  <span class="progress-skill-icon" aria-hidden="true"
                    ><span v-if="row.skill === 'CHARACTERS'" lang="zh">汉</span
                    ><IconGlyph v-else :name="SKILLS[row.skill].icon" :size="23"
                  /></span>
                  <strong>{{ row.label }}</strong>
                  <RouterLink
                    v-if="row.skill === weakest"
                    class="progress-practise"
                    :aria-label="t(SKILLS[row.skill].action)"
                    :to="{
                      name: 'student-practice',
                      params: { type: PRACTICE_ACTIVITIES[SKILLS[row.skill].practice].slug },
                    }"
                  >
                    {{ t('progress.practise') }}<IconGlyph name="arrowRight" :size="15" />
                  </RouterLink>
                </div>
                <ProgressBar class="progress-skill-bar" :progress="row.percent" :label="row.label" />
                <strong class="progress-skill-percent">{{ row.percent }}%</strong>
                <span class="progress-skill-change" :class="{ 'is-neutral': row.weeklyChange <= 0 }">{{
                  row.change
                }}</span>
              </li>
            </ul>
            <RouterLink v-if="!weakest" class="progress-start" :to="{ name: 'student-learn' }"
              >{{ t('progress.startUnit') }} <IconGlyph name="arrowRight" :size="16"
            /></RouterLink>
          </template>
          <details class="progress-disclosure">
            <summary><IconGlyph name="chevronDown" :size="16" />{{ t('progress.answersHints') }}</summary>
            <ProgressAnswers />
          </details>
        </section>

        <section v-if="data" class="panel progress-badges" aria-labelledby="progress-badges-title" data-testid="badges">
          <div class="progress-card-head">
            <h2 id="progress-badges-title">{{ t('progress.badges') }}</h2>
            <button
              v-if="data.badges.length > 4"
              class="progress-text-link"
              type="button"
              :aria-expanded="badgesExpanded"
              aria-controls="progress-badge-list"
              @click="badgesExpanded = !badgesExpanded"
            >
              {{ badgesExpanded ? t('progress.showLess') : t('progress.allBadges', { count: data.badges.length }) }}
              <IconGlyph :name="badgesExpanded ? 'chevronUp' : 'arrowRight'" :size="16" />
            </button>
          </div>
          <ul id="progress-badge-list" class="progress-badge-grid">
            <li v-for="badge in visibleBadges" :key="badge.key">
              <button
                class="progress-badge"
                :class="{ 'is-earned': badge.earned }"
                :data-badge="badge.key"
                type="button"
                :data-testid="`badge-${badge.key}`"
                @click="openBadge = badge"
              >
                <span class="progress-badge-icon"><IconGlyph :name="medalIcon(badge)" :size="24" /></span>
                <span class="progress-badge-name">{{ t(BADGES[badge.key].nameKey) }}</span>
                <span class="sr-only">{{ badge.earned ? t('progress.earned') : t('progress.notEarned') }}</span>
              </button>
            </li>
          </ul>
        </section>
      </div>

      <div class="progress-column">
        <StatePanel
          v-if="loadingOverview && !data"
          heading-tag="h2"
          tone="loading"
          spacious
          :title="t('common.loadingTitle')"
          :message="t('common.loadingMessage')"
        />
        <StatePanel
          v-else-if="overviewError && !data"
          heading-tag="h2"
          tone="error"
          spacious
          :title="t('common.errorTitle')"
          :message="overviewError"
          @retry="reloadOverview"
        />
        <template v-else-if="data">
          <section class="panel progress-level" aria-labelledby="progress-level-title" data-testid="xp-level">
            <h2 id="progress-level-title">{{ t('progress.yourXpLevel') }}</h2>
            <div class="progress-level-head">
              <div
                class="progress-ring"
                role="progressbar"
                :aria-label="t('progress.toNextLevel')"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="data.xpIntoLevel"
              >
                <svg viewBox="0 0 100 100" aria-hidden="true">
                  <circle cx="50" cy="50" r="44" />
                  <circle
                    v-if="data.xpIntoLevel > 0"
                    class="progress-ring-fill"
                    cx="50"
                    cy="50"
                    r="44"
                    pathLength="100"
                    :stroke-dasharray="`${data.xpIntoLevel} 100`"
                  />
                </svg>
                <strong class="progress-stat-figure" aria-hidden="true">{{ data.level }}</strong>
              </div>
              <div class="progress-level-copy">
                <p class="progress-level-title">
                  <span class="sr-only">{{ t('progress.levelN', { level: data.level }) }} · </span
                  >{{ t(xpLevelTitleKey(data.level)) }}
                </p>
                <strong>{{ data.totalXp }} XP</strong>
                <p class="progress-level-next">
                  {{
                    t('progress.xpToLevel', {
                      xp: data.nextLevelXp - data.totalXp,
                      level: data.level + 1,
                      title: t(xpLevelTitleKey(data.level + 1)),
                    })
                  }}
                </p>
              </div>
            </div>
          </section>
          <section
            class="panel progress-streak"
            aria-labelledby="progress-streak-title"
            :aria-busy="pendingMonth !== null || undefined"
            data-testid="streak"
          >
            <DataNotice :error="overviewError" @retry="retryMonth" />
            <div class="progress-card-head">
              <h2 id="progress-streak-title">{{ t('progress.studyStreak') }}</h2>
              <strong class="progress-streak-count"
                ><IconGlyph name="streak" :size="22" />{{ t('progress.streakDays', data.currentStreak) }}</strong
              >
            </div>
            <StreakCalendar :calendar="data.calendar" @month="showMonth" />
            <p class="progress-streak-foot">
              <span class="progress-legend-dot" />{{ t('progress.legendLearned') }} <span>{{ streakHint }}</span>
            </p>
          </section>
        </template>
      </div>
    </div>

    <!-- A badge: when it was earned (or that it is not yet) and how it is earned. -->
    <AppOverlay
      theme="path"
      :open="openBadge !== null"
      :title="openBadge ? t(BADGES[openBadge.key].nameKey) : ''"
      :subtitle="
        openBadge?.earned
          ? t('progress.badgeEarnedOn', { date: formatDate(openBadge.earnedAt) })
          : t('progress.notEarned')
      "
      test-id="badge-detail"
      @close="openBadge = null"
    >
      <div
        v-if="openBadge"
        class="progress-badge-rule"
        :class="{ 'is-earned': openBadge.earned }"
        :data-badge="openBadge.key"
      >
        <span class="progress-badge-icon is-lg" aria-hidden="true">
          <IconGlyph :name="medalIcon(openBadge)" :size="32" />
        </span>
        <div class="progress-badge-rule-copy">
          <p class="card-title">{{ openBadge.earned ? t('progress.howYouEarnedIt') : t('progress.howToEarnIt') }}</p>
          <p>{{ t(BADGES[openBadge.key].ruleKey) }}</p>
        </div>
      </div>
      <template #footer>
        <button class="btn btn-secondary" type="button" @click="openBadge = null">{{ t('common.close') }}</button>
      </template>
    </AppOverlay>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'

import { xpApi } from '@/api/learn'
import AppOverlay from '@/components/common/AppOverlay.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import ProgressAnswers from '@/components/learn/ProgressAnswers.vue'
import StreakCalendar from '@/components/learn/StreakCalendar.vue'
import PlanProgressCard from '@/components/plan/PlanProgressCard.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { PRACTICE_ACTIVITIES } from '@/config/practiceActivities'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { progressMessages } from '@/plugins/progressMessages'
import type { BadgeKey, PracticeType, ProgressOverview, ProgressSkill } from '@/types/learn'
import { formatDate } from '@/utils/format'
import { BADGES } from '@/utils/learnBadges'
import { xpLevelTitleKey } from '@/utils/xpLevel'
import '@/styles/learn-progress.css'

/**
 * Progress answers "Am I improving?": the plan across the top, the skills with gains over the last seven days and the weakest one to
 * practise (with recent answers and hints), the rank beside them, then the streak calendar and the badges.
 */

/** Each skill, how to practise it, and the Practice tab that does. */
const SKILLS: Readonly<Record<ProgressSkill, { label: string; icon: string; action: string; practice: PracticeType }>> =
  {
    VOCABULARY: {
      label: 'progress.skillVocabulary',
      icon: 'learn',
      action: 'progress.practiseVocabulary',
      practice: 'FLASHCARDS',
    },
    LISTENING: {
      label: 'progress.skillListening',
      icon: 'listening',
      action: 'progress.practiseListening',
      practice: 'LISTENING',
    },
    CHARACTERS: {
      label: 'progress.skillCharacters',
      icon: 'brush',
      action: 'progress.practiseCharacters',
      practice: 'TRACING',
    },
    SENTENCES: {
      label: 'progress.skillSentences',
      icon: 'chat',
      action: 'progress.practiseSentences',
      practice: 'DRAG_DROP',
    },
  }

const { t } = useLocalMessages({ progress: progressMessages, learn: learnBadgeMessages })

const month = ref<string | null>(null)
const pendingMonth = ref<string | null>(null)
const {
  data,
  loading: loadingOverview,
  error: overviewError,
  reload: reloadOverview,
} = useResource(() => xpApi.progress(month.value))
const {
  data: skills,
  loading: loadingSkills,
  error: skillsError,
  reload: reloadSkills,
} = useResource(xpApi.progressSkills)

const weakest = computed(() => skills.value?.weakest ?? null)

const skillRows = computed(() =>
  (skills.value?.skills ?? []).map(({ skill, percent, weeklyChange }) => ({
    skill,
    label: t(SKILLS[skill].label),
    percent,
    weeklyChange,
    change:
      percent === 0
        ? t('progress.notStarted')
        : t('progress.gainPoints', { value: weeklyChange > 0 ? `+${weeklyChange}` : weeklyChange }),
  })),
)

const previewKeys: BadgeKey[] = ['FIRST_STEPS', 'XP_STARTER', 'QUIZ_STAR', 'XP_300']
function medalIcon(badge: ProgressOverview['badges'][number]): string {
  if (!badge.earned) return 'lock'
  return badge.key === 'FIRST_STEPS' ? 'sprout' : BADGES[badge.key].icon
}
const badgesExpanded = ref(false)
const visibleBadges = computed(() => {
  const badges = data.value?.badges ?? []
  const featured = previewKeys.flatMap((key) => badges.filter((badge) => badge.key === key))
  const ordered = [...featured, ...badges.filter((badge) => !previewKeys.includes(badge.key))]
  return badgesExpanded.value ? ordered : ordered.slice(0, 4)
})

const openBadge = ref<ProgressOverview['badges'][number] | null>(null)

const streakHint = computed(() => {
  const value = data.value
  if (!value) return ''
  return value.currentStreak === 0
    ? t('progress.startStreak')
    : t('progress.best', { days: value.bestStreak }, value.bestStreak)
})

let monthRequest = 0

async function reloadMonth(target: string): Promise<void> {
  const request = ++monthRequest
  pendingMonth.value = target
  try {
    await reloadOverview()
  } finally {
    if (request === monthRequest) pendingMonth.value = null
  }
}

async function showMonth(next: string): Promise<void> {
  if (next === pendingMonth.value) return
  if (next === data.value?.calendar.month && !overviewError.value && pendingMonth.value === null) return
  month.value = next
  await reloadMonth(next)
}

async function retryMonth(): Promise<void> {
  if (pendingMonth.value !== null) return
  await reloadMonth(month.value ?? data.value?.calendar.month ?? '')
}
</script>
