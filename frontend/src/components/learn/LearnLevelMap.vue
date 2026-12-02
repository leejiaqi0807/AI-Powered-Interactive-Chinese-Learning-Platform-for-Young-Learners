<template>
  <div class="learn-map" :style="{ height: `${height}px` }">
    <!-- The ground and its road are a drawing; only the levels on it can be pressed. -->
    <div class="learn-map-ground" aria-hidden="true">
      <svg class="learn-map-road" :height="height">
        <path class="learn-map-road-edge" :d="road" />
        <path class="learn-map-road-surface" :d="road" />
        <path v-if="walked" class="learn-map-progress" :d="walked" />
      </svg>
      <span v-if="locked" class="learn-map-fog" />
    </div>

    <ol class="learn-map-levels" :aria-label="t('learn.unitLessons', { number: unit.number })">
      <li
        v-for="{ stop, point, name, detail } in levels"
        :key="stop.id"
        class="learn-level"
        :class="levelClass(stop)"
        :style="{ '--x': `${point.x}px`, '--y': `${point.y}px` }"
        @keydown.esc="onEscape(stop.id, $event)"
        @focusout="onFocusOut(stop.id, $event)"
      >
        <LearnPanda v-if="stop.current" class="learn-level-panda" />

        <button
          :ref="(element) => setButton(stop.id, element)"
          class="learn-level-button"
          type="button"
          :aria-label="levelLabel(stop)"
          aria-haspopup="dialog"
          :aria-expanded="openId === stop.id"
          :aria-controls="openId === stop.id ? `${baseId}-card-${stop.id}` : undefined"
          :data-testid="`level-${stop.id}`"
          @click="toggle(stop.id)"
        >
          <span class="learn-level-disc" aria-hidden="true">
            <IconGlyph v-if="stop.kind === 'BONUS'" class="learn-level-glyph" name="star" :size="22" />
            <IconGlyph v-else-if="stop.kind === 'REVIEW'" name="crown" :size="26" />
            <template v-else>{{ stop.position }}</template>
            <span v-if="stop.state !== 'AVAILABLE'" class="learn-disc-mark">
              <IconGlyph :name="stop.state === 'DONE' ? 'check' : 'lock'" :size="11" />
            </span>
          </span>
          <span v-if="openId !== stop.id" class="learn-level-label">
            <small v-if="stop.current" class="learn-current-label">{{ t('learn.currentLesson') }}</small>
            <strong>{{ name }}</strong>
            <span v-if="detail">{{ detail }}</span>
          </span>
        </button>

        <div
          v-if="openId === stop.id"
          :id="`${baseId}-card-${stop.id}`"
          class="learn-level-card"
          role="dialog"
          tabindex="-1"
          :aria-label="stop.title"
          :aria-describedby="stop.state === 'LOCKED' ? baseId + '-detail-' + stop.id : undefined"
        >
          <div class="learn-card-head">
            <span class="learn-card-kicker">{{
              stop.current ? t('learn.currentLesson') : t(STATE_KEYS[stop.state])
            }}</span>
            <span v-if="stop.state !== 'LOCKED'" class="learn-card-time">
              <IconGlyph name="clock" :size="13" />{{ t('learn.minutesShort', { minutes: stop.minutes }) }}
            </span>
          </div>
          <h4 class="learn-level-card-title">{{ name }}</h4>
          <p v-if="stop.state === 'LOCKED'" :id="baseId + '-detail-' + stop.id" class="learn-level-card-meta">
            {{ lockedMessage(stop) }}
          </p>
          <template v-else>
            <div v-if="stop.current && examples?.length" class="learn-word-pair">
              <span v-for="word in examples" :key="word.hanzi + word.pinyin">
                <b class="hanzi" lang="zh-CN">{{ word.hanzi }}</b>
                <small lang="zh-Latn">{{ word.pinyin }}</small>
              </span>
            </div>
            <p v-else-if="stop.kind === 'BONUS' || detail" class="learn-level-card-meta">
              {{ stop.kind === 'BONUS' ? t('learn.bonusMinutes', { minutes: stop.minutes }) : detail }}
            </p>
            <div class="learn-card-foot">
              <RouterLink
                class="btn btn-sm"
                :class="stop.state === 'DONE' ? 'btn-secondary' : 'btn-accent'"
                :to="{ name: 'student-learn-lesson', params: { lessonId: stop.id } }"
                :data-testid="'start-' + stop.id"
              >
                {{ stop.state === 'DONE' ? t('common.practiseAgain') : t('learn.startLesson') }}
                <IconGlyph name="arrowRight" :size="14" />
              </RouterLink>
              <span v-if="stop.state !== 'DONE'" class="learn-card-reward"
                ><IconGlyph name="sparkles" :size="13" />+{{ stop.xpReward }} XP</span
              >
            </div>
          </template>
        </div>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch, type ComponentPublicInstance } from 'vue'
import { RouterLink } from 'vue-router'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnMessages } from '@/plugins/learnMessages'
import type { LessonExample, PathStop, PathUnit, StopState } from '@/types/learn'

import LearnPanda from './LearnPanda.vue'
import { levelPoint, mapHeight, roadPath } from './learnMap'

interface Props {
  unit: PathUnit
  examples?: readonly LessonExample[]
  /** The level the lesson just finished unlocked: it pops in once. */
  newlyUnlocked?: string | null
}

const props = withDefaults(defineProps<Props>(), { newlyUnlocked: null, examples: undefined })

const { t } = useLocalMessages({ learn: learnMessages })
const baseId = useId()

const locked = computed(() => props.unit.state === 'LOCKED')
const height = computed(() => mapHeight(props.unit.lessons.length))
/** Each level of the unit with the point where it sits on the board. */
const levels = computed(() =>
  props.unit.lessons.map((stop, index) => {
    const [name, ...parts] = stop.title.split(' · ')
    return { stop, point: levelPoint(index), name, detail: parts.join(' · ') }
  }),
)
const road = computed(() => roadPath(props.unit.lessons.length - 1))

const walked = computed(() => {
  if (locked.value) return null
  const lessons = props.unit.lessons
  if (props.unit.state === 'DONE') return road.value
  const current = lessons.findIndex((stop) => stop.current)
  if (current >= 0) return roadPath(current)
  const lastDone = lessons.reduce((last, stop, index) => (stop.state === 'DONE' ? index : last), -1)
  return lastDone >= 0 ? roadPath(lastDone) : null
})

function levelClass(stop: PathStop): Record<string, boolean> {
  return {
    [`is-${stop.state.toLowerCase()}`]: true,
    'is-current': stop.current,
    'is-review': stop.kind === 'REVIEW',
    'is-new': stop.current && stop.title === props.newlyUnlocked,
  }
}

const STATE_KEYS: Readonly<Record<StopState, string>> = {
  DONE: 'learn.stateDone',
  AVAILABLE: 'learn.stateOpen',
  LOCKED: 'learn.stateLocked',
}

/** "Level 3, Initials 1, current"; a bonus chest or a unit review is not a numbered level. */
function levelLabel(stop: PathStop): string {
  const state = t(stop.current ? 'learn.stateCurrent' : STATE_KEYS[stop.state])
  if (stop.kind === 'BONUS') return t('learn.levelLabelBonus', { title: stop.title, state })
  if (stop.kind === 'REVIEW') return t('learn.levelLabelReview', { title: stop.title, state })
  return t('learn.levelLabel', { number: stop.position, title: stop.title, state })
}

function lockedMessage(stop: PathStop): string {
  if (stop.unlockAfter) return t('learn.finishToUnlock', { title: stop.unlockAfter })
  return props.unit.unlockAfterUnit !== null
    ? t('learn.finishUnitToUnlock', { number: props.unit.unlockAfterUnit })
    : t('learn.stateLocked')
}

// A level's card, one open at a time.

const openId = ref<number | null>(null)
const buttons = new Map<number, HTMLElement>()

function setButton(id: number, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLElement) buttons.set(id, element)
  else buttons.delete(id)
}

async function toggle(id: number): Promise<void> {
  openId.value = openId.value === id ? null : id
  if (openId.value === null) return
  await nextTick()
  const card = buttons.get(id)?.parentElement?.querySelector<HTMLElement>('.learn-level-card')
  card?.focus({ preventScroll: true })
  card?.scrollIntoView?.({ block: 'nearest' })
}

function onFocusOut(id: number, event: FocusEvent): void {
  const next = event.relatedTarget
  if (openId.value === id && next instanceof Node && !(event.currentTarget as HTMLElement).contains(next)) {
    openId.value = null
  }
}

function onEscape(id: number, event: KeyboardEvent): void {
  if (openId.value !== id) return
  event.stopPropagation()
  openId.value = null
  buttons.get(id)?.focus()
}

function onDocumentClick(event: MouseEvent): void {
  if (openId.value === null) return
  const open = buttons.get(openId.value)?.parentElement
  if (!open || !event.composedPath().includes(open)) openId.value = null
}

watch(
  () => openId.value !== null,
  (open, _previous, onCleanup) => {
    if (!open) return
    document.addEventListener('click', onDocumentClick)
    onCleanup(() => document.removeEventListener('click', onDocumentClick))
  },
)
</script>
