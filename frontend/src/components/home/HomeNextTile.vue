<template>
  <section class="home-next" :class="{ 'is-done': !tile }" aria-labelledby="home-next-title" data-testid="home-next">
    <template v-if="tile">
      <div class="home-next-body">
        <div class="home-next-copy">
          <p class="page-eyebrow" :title="tile.eyebrow">
            <span class="home-book-icon"><IconGlyph name="learn" :size="15" /></span>
            <template v-if="tile.inPlan && !tile.checkpoint">
              {{ t('learn.unitNumber', { number: tile.next.unitNumber }) }} /
              {{ tile.unitIntro ? tile.next.unitTitleZh : tile.next.unitTitle }}
            </template>
            <template v-else>{{ tile.eyebrow }}</template>
          </p>
          <h2 id="home-next-title" class="home-next-title">
            {{ tile.unitIntro ? tile.next.unitTitle : tile.next.title }}
          </h2>
          <ul v-if="tile.showTones" class="home-tone-sample" :aria-label="t('studentHome.fourTones')">
            <li v-for="tone in MANDARIN_TONES" :key="tone.pinyin">
              <svg viewBox="0 0 40 32" aria-hidden="true"><path :d="tone.contour" /></svg>
              <span lang="zh-Latn-pinyin">{{ tone.pinyin }}</span>
            </li>
          </ul>
          <p v-else-if="tile.next.phrase && tile.next.phrase.hanzi !== tile.word?.hanzi" class="home-next-example">
            <span lang="zh-CN">{{ tile.next.phrase.hanzi }}</span
            ><span>{{ tile.next.phrase.meaning }}</span>
          </p>
          <p class="home-next-meta"><IconGlyph name="clock" :size="15" />{{ tile.metaLine }}</p>
        </div>
        <!-- Home's one next-step action: amber, like Start on Learn. -->
        <RouterLink
          class="btn btn-accent btn-lg"
          :to="{ name: 'student-learn-lesson', params: { lessonId: tile.next.lessonId } }"
          data-testid="home-continue"
        >
          {{ tile.actionLabel }}
          <IconGlyph name="arrowRight" :size="18" />
        </RouterLink>
      </div>
      <div class="home-next-show">
        <figure class="home-word-card">
          <div class="home-card-sheet">
            <span class="home-card-hanzi" lang="zh-CN">{{ tile.next.character ?? '学' }}</span>
            <span v-if="tile.word" class="home-card-reading">
              <b v-if="tile.word.pinyin" lang="zh-Latn-pinyin">{{ tile.word.pinyin }}</b
              ><span>{{ tile.word.meaning }}</span>
            </span>
          </div>
        </figure>
      </div>
      <div v-if="tile.stops.length" class="home-lesson-progress">
        <span>{{ t(tile.checkpoint ? 'studentHome.levelProgress' : 'studentHome.unitProgress') }}</span>
        <ol class="home-steps" :aria-label="tile.stepsLabel">
          <li
            v-for="stop in tile.stops"
            :key="stop.id"
            :class="{ 'is-done': stop.state === 'DONE', 'is-current': stop.current }"
            :aria-current="stop.current ? 'step' : undefined"
          >
            <span class="sr-only">{{ stop.label }}</span>
            <span class="home-step" aria-hidden="true">
              <IconGlyph v-if="stop.state === 'DONE'" name="check" :size="16" />
              <template v-else>{{ stop.position }}</template>
            </span>
          </li>
        </ol>
      </div>
    </template>
    <div v-else class="home-next-body">
      <span class="plan-icon-tile is-lg" aria-hidden="true"
        ><IconGlyph :name="hasPublishedLessons ? 'celebrate' : 'route'" :size="28"
      /></span>
      <div class="home-next-copy">
        <h2 id="home-next-title" class="home-next-title">
          {{ t(hasPublishedLessons ? 'studentHome.pathDoneTitle' : 'learn.emptyPathTitle') }}
        </h2>
        <p class="home-next-meta">
          {{ t(hasPublishedLessons ? 'studentHome.pathDoneText' : 'learn.emptyPathMessage') }}
        </p>
      </div>
      <RouterLink class="btn btn-primary" to="/student/practice">
        {{ t('studentHome.openPractice') }}
      </RouterLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { MANDARIN_TONES } from '@/config/mandarinTones'
import { learnMessages } from '@/plugins/learnMessages'
import { studentHomeMessages } from '@/plugins/studentHomeMessages'
import type { HomeNextLesson } from '@/types/plan'

/**
 * Home's one big action: the next lesson (in the plan, or the next open Learn lesson without one, past it or once the
 * plan has ended) with its key character on a 田字格 tile and what it means, the unit's lessons as numbered steps (a
 * check when done) and Start lesson. On the first day it introduces the whole first unit ("Pinyin and tones · 拼音")
 * with its Start button instead (a quick review after a head start). A level checkpoint, the gate of its level, is
 * shown with the level: the level's units as the steps.
 */
const props = defineProps<{
  next: HomeNextLesson | null
  /** The learner has a plan that is still running (its date has not passed). */
  hasPlan: boolean
  firstTime: boolean
  hasPublishedLessons: boolean
}>()

const { t } = useLocalMessages({ studentHome: studentHomeMessages, learn: learnMessages })

function stopLabel(stop: HomeNextLesson['stops'][number], isCheckpoint: boolean): string {
  if (isCheckpoint) {
    return t(stop.state === 'DONE' ? 'studentHome.unitStopDone' : 'studentHome.unitStopOpen', { number: stop.position })
  }
  if (stop.state === 'DONE') return t('studentHome.stopDone', { position: stop.position })
  if (stop.current) return t('studentHome.stopCurrent', { position: stop.position })
  return t('studentHome.stopLocked', { position: stop.position })
}

const tile = computed(() => {
  const next = props.next
  if (!next) return null
  const isCheckpoint = next.kind === 'CHECKPOINT'
  const unitIntro = props.firstTime && !isCheckpoint
  const inPlan = props.hasPlan && next.inPlan

  const stepsLabel = isCheckpoint
    ? t('studentHome.levelPathLabel', { level: next.level })
    : t('studentHome.unitPathLabel', { number: next.unitNumber })
  const stops = next.stops.map((stop) => ({ ...stop, label: stopLabel(stop, isCheckpoint) }))

  const eyebrow = unitIntro
    ? t(inPlan ? 'studentHome.firstInPlan' : 'studentHome.startHere', { number: next.unitNumber })
    : isCheckpoint
      ? t(inPlan ? 'studentHome.checkpointInPlan' : 'studentHome.checkpointInLearn', { level: next.level })
      : t(inPlan ? 'studentHome.nextInPlan' : 'studentHome.nextInLearn', {
          number: next.unitNumber,
          title: next.unitTitle,
        })

  return {
    next,
    unitIntro,
    inPlan,
    checkpoint: isCheckpoint,
    showTones: unitIntro && next.unitTitleZh?.trim() === '拼音',
    word: next.characterWord ?? (next.phrase?.hanzi === next.character ? next.phrase : null),
    eyebrow,
    stepsLabel,
    metaLine: unitIntro
      ? t(
          next.quickReview ? 'studentHome.reviewUnit' : 'studentHome.startUnitCopy',
          { count: next.stops.length, minutes: next.unitMinutesLeft },
          next.stops.length,
        )
      : t(isCheckpoint ? 'studentHome.checkpointMeta' : 'studentHome.lessonMeta', {
          minutes: next.minutes,
          xp: next.xpReward,
        }),
    actionLabel: unitIntro
      ? t('studentHome.startUnit', { number: next.unitNumber })
      : t(isCheckpoint ? 'studentHome.takeCheckpoint' : 'studentHome.startLesson'),
    stops,
  }
})
</script>
