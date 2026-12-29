<template>
  <div class="learn-page">
    <h1 class="sr-only">{{ t('nav.learn') }}</h1>
    <DataNotice v-if="path.data.value" :error="path.error.value" @retry="reloadAll" />

    <!-- Loading: the map's own skeleton, so the page keeps its shape when the path arrives. -->
    <div v-if="path.loading.value && !path.data.value" class="learn-layout" data-testid="learn-loading">
      <p class="sr-only" role="status">{{ t('learn.pathLoading') }}</p>
      <div class="learn-path" aria-hidden="true">
        <header class="learn-path-header">
          <span class="skeleton learn-skeleton-band" />
          <span class="skeleton learn-skeleton-banner" />
        </header>
        <div class="learn-path-scroll">
          <div class="learn-path-road">
            <LearnMapSkeleton />
          </div>
        </div>
      </div>
      <div class="panel learn-rail is-loading" aria-hidden="true">
        <span class="skeleton skeleton-line is-short" />
        <span class="skeleton learn-skeleton-title" />
        <span class="skeleton skeleton-line" />
        <span class="skeleton skeleton-line is-short" />
        <span class="skeleton learn-skeleton-bar" />
      </div>
    </div>

    <StatePanel
      v-else-if="path.error.value && !path.data.value"
      heading-tag="h2"
      tone="error"
      spacious
      :title="t('common.errorTitle')"
      :message="path.error.value"
      @retry="reloadAll"
    />

    <StatePanel
      v-else-if="path.data.value && !pinned"
      heading-tag="h2"
      tone="empty"
      icon="route"
      spacious
      :title="t('learn.emptyPathTitle')"
      :message="t('learn.emptyPathMessage')"
    />

    <div v-else-if="path.data.value && pinned" class="learn-layout">
      <div class="learn-path">
        <!-- Pinned: the level and the unit the learner is on. Only the map below scrolls. -->
        <header class="learn-path-header">
          <h2 class="learn-overline learn-level-title">
            {{ hskLevelName(t, pinned.level.hskLevel) }}
            <span v-if="pinned.level.optionalReview" class="tag" data-testid="optional-review">{{
              t('learn.optionalReview')
            }}</span>
          </h2>
          <LearnUnitBanner
            :unit="pinned.unit"
            :here="!pinned.level.optionalReview"
            @guidebook="guidebookUnit = $event"
          />
        </header>

        <div
          ref="scroller"
          class="learn-path-scroll"
          role="region"
          tabindex="0"
          :aria-label="t('learn.pathScrollLabel')"
        >
          <div class="learn-path-road">
            <template v-for="{ level, levelIndex, nextLevel } in levelRows" :key="level.level">
              <h2 v-if="levelIndex > 0 || level !== pinned.level" class="learn-overline learn-level-title">
                {{ hskLevelName(t, level.hskLevel) }}
                <span v-if="level.optionalReview" class="tag" data-testid="optional-review">{{
                  t('learn.optionalReview')
                }}</span>
              </h2>

              <!-- A level behind its checkpoint: what it holds (published units only), each with its lock. -->
              <ul v-if="level.locked" class="learn-level-overview" data-testid="locked-level">
                <li v-for="unit in level.units" :key="unit.id">
                  <IconGlyph name="lock" :size="14" />
                  <span class="learn-level-overview-title">
                    {{ t('learn.unitShort', { number: unit.number, title: unit.title }) }} ·
                    <span lang="zh-CN">{{ unit.titleZh }}</span>
                  </span>
                </li>
              </ul>
              <template v-else>
                <section
                  v-for="(unit, unitIndex) in level.units"
                  :id="`learn-unit-${unit.number}`"
                  :key="unit.id"
                  class="learn-unit"
                  :aria-labelledby="`learn-unit-${unit.number}-title`"
                >
                  <!-- The pinned banner stands right above the first unit, so its heading only speaks to assistive
                       technology. -->
                  <h3
                    v-if="unit.id === pinned.unit.id && levelIndex === 0 && unitIndex === 0"
                    :id="`learn-unit-${unit.number}-title`"
                    class="sr-only"
                  >
                    {{ unit.title }} · <span lang="zh-CN">{{ unit.titleZh }}</span>
                  </h3>
                  <LearnUnitBanner
                    v-else
                    :unit="unit"
                    :title-id="`learn-unit-${unit.number}-title`"
                    :show-guidebook="unit.id !== pinned.unit.id"
                    @guidebook="guidebookUnit = $event"
                  />
                  <p class="sr-only">{{ t('learn.xOfY', { done: unit.completedCount, total: unit.lessonCount }) }}</p>
                  <LearnLevelMap :unit="unit" :newly-unlocked="newlyUnlocked" />
                </section>
              </template>

              <section
                v-if="level.checkpoint"
                class="learn-checkpoint"
                :class="[`is-${level.checkpoint.state.toLowerCase()}`, { 'is-review': level.optionalReview }]"
                :aria-labelledby="`learn-checkpoint-${level.level}`"
                data-testid="checkpoint"
              >
                <span class="learn-checkpoint-tile" aria-hidden="true"><IconGlyph name="trophy" :size="22" /></span>
                <div class="learn-checkpoint-copy">
                  <!-- With the Chinese word for it, unless the page already speaks Chinese. -->
                  <p class="learn-overline learn-checkpoint-overline">
                    {{ t('learn.checkpointOverline', { hsk: level.hskLevel })
                    }}<span v-if="locale !== 'zh-CN'"> · <span lang="zh-CN">关卡</span></span>
                  </p>
                  <h3 :id="`learn-checkpoint-${level.level}`" class="learn-checkpoint-title">
                    {{
                      level.optionalReview
                        ? t('learn.optionalReview')
                        : nextLevel
                          ? t('learn.checkpointTitle', { hsk: nextLevel.hskLevel })
                          : t('learn.checkpointTitleLast')
                    }}
                  </h3>
                  <p class="type-caption">
                    {{
                      t('learn.checkpointMeta', {
                        count: level.checkpoint.questionCount,
                        xp: level.checkpoint.xpReward,
                      })
                    }}
                  </p>
                </div>
                <p v-if="level.checkpoint.state === 'LOCKED'" class="learn-banner-note">
                  {{ checkpointRequirement(level) }}
                </p>
                <StatusPill
                  v-else-if="level.checkpoint.state === 'DONE'"
                  :label="t('learn.passed')"
                  tone="success"
                  icon="check"
                />
                <RouterLink
                  v-else-if="level.checkpoint.state === 'AVAILABLE'"
                  class="btn btn-accent"
                  :to="{ name: 'student-learn-lesson', params: { lessonId: level.checkpoint.id } }"
                  data-testid="checkpoint-start"
                >
                  {{ t('learn.startWithXp', { xp: level.checkpoint.xpReward }) }}
                </RouterLink>
              </section>
            </template>
          </div>
        </div>
      </div>

      <LearnPathRail
        :path="path.data.value"
        :today="today.data.value"
        :today-error="today.error.value"
        @retry-today="today.reload"
      />
    </div>

    <GuidebookDrawer v-if="guidebookUnit" :unit="guidebookUnit" @close="guidebookUnit = null" />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { learnApi, xpApi } from '@/api/learn'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import GuidebookDrawer from '@/components/learn/GuidebookDrawer.vue'
import LearnLevelMap from '@/components/learn/LearnLevelMap.vue'
import LearnMapSkeleton from '@/components/learn/LearnMapSkeleton.vue'
import LearnPathRail from '@/components/learn/LearnPathRail.vue'
import LearnUnitBanner from '@/components/learn/LearnUnitBanner.vue'
import { onDataChange } from '@/composables/dataChanges'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { learnBundle } from '@/plugins/learnMessages'
import type { PathLevel, PathUnit } from '@/types/learn'
import { hskLevelName } from '@/utils/hsk'
import '@/styles/learn-shared.css'
import '@/styles/learn.css'
import { takeFinishedLesson } from './finishedLesson'

/**
 * The Learn path as a level map: the level and the unit the learner is on stay pinned, the units' maps scroll under
 * them (with each level's checkpoint and the overview of the locked level after it), and the side column stays beside
 * them. Back from a lesson, a toast says what it earned and unlocked, and the map shows the new level open.
 */
const { t, locale } = useLocalMessages({ learn: learnBundle, badges: learnBadgeMessages })
const { toast, showToast } = useToast()

const path = useResource(learnApi.path)
const today = useResource(xpApi.today)
onDataChange(['progress', 'study', 'day', 'resume'], path.reload, today.reload)
const guidebookUnit = shallowRef<PathUnit | null>(null)
watch(path.data, (latest) => {
  const open = guidebookUnit.value
  if (!open) return
  const unit = latest?.levels.flatMap((level) => level.units).find((item) => item.id === open.id)
  guidebookUnit.value = unit && unit.state !== 'LOCKED' ? unit : null
})
const scroller = ref<HTMLElement | null>(null)

function reloadAll(): void {
  void path.reload()
  if (today.error.value) void today.reload()
}

const finished = takeFinishedLesson()

/** The level the finished lesson opened: it pops in once on the map. */
const newlyUnlocked = finished?.nextLesson?.unlockedNow ? finished.nextLesson.title : null

if (finished) {
  const xp = finished.xp.xpEarned + finished.xp.bonusXp
  const checkpoint = finished.kind === 'CHECKPOINT'
  const parts = [
    xp > 0
      ? t(checkpoint ? 'learn.toastCheckpointXp' : 'learn.toastLessonXp', { xp })
      : t(checkpoint ? 'learn.toastCheckpoint' : 'learn.toastLesson'),
  ]
  if (finished.xp.bonusXp > 0) parts.push(t('badges.goalBonusIncluded', { xp: finished.xp.bonusXp }))
  if (newlyUnlocked) parts.push(t('learn.toastUnlocked', { title: newlyUnlocked }))
  // A toast over the page, not a banner above it: the map keeps its height.
  showToast(parts.join(' '))
}

// Follow the highlighted stop, including an optional chest left after the required lessons.

const pinned = computed(() => {
  const data = path.data.value
  if (!data) return null
  let fallback: { unit: PathUnit; level: PathLevel } | null = null
  for (const level of data.levels) {
    for (const unit of level.units) {
      if (data.nextLesson ? unit.id === data.nextLesson.unitId : unit.lessons.some((stop) => stop.current)) {
        return { unit, level }
      }
      // If only review is published, keep its first unit aligned with the top of the map.
      if (!fallback || (!level.optionalReview && unit.state !== 'LOCKED')) fallback = { unit, level }
    }
    // A newly published checkpoint can block progress before previously completed levels.
    if (!level.optionalReview && level.checkpoint?.state === 'AVAILABLE') return fallback
  }
  return fallback
})

/** The path lists only levels with published units, so the level a checkpoint opens may not be the next number. */
const levelRows = computed(() =>
  (path.data.value?.levels ?? []).map((level, levelIndex, levels) => ({
    level,
    levelIndex,
    nextLevel: levels[levelIndex + 1],
  })),
)

function checkpointRequirement(level: PathLevel): string {
  // Its own level's last open unit, else one of an earlier level that joined the path after this level was done.
  const last = level.units.filter((unit) => unit.state !== 'DONE' && unit.lessonCount > 0).at(-1)
  const number = last?.number ?? level.checkpoint?.unlockAfterUnit
  return number ? t('learn.finishUnitToUnlock', { number }) : t('learn.passEarlierCheckpoint')
}

// Bring the current level (or the open checkpoint) into view when it is further down the map.

watch(
  path.data,
  (_, previous) => {
    if (previous) return
    const map = scroller.value
    if (!map) return
    const target = map.querySelector(
      '.learn-level.is-current .learn-level-button, .learn-checkpoint.is-available:not(.is-review)',
    )
    if (
      target &&
      target.getBoundingClientRect().bottom > Math.min(map.getBoundingClientRect().bottom, window.innerHeight)
    ) {
      target.scrollIntoView({ block: 'center' })
    }
  },
  { flush: 'post' },
)
</script>
