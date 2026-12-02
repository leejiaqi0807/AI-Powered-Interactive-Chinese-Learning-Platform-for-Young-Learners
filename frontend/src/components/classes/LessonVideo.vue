<template>
  <div class="lesson-video">
    <!-- Open: the player with its own bar (play or pause, where it is, close); a video that did not load says so. -->
    <template v-if="state !== 'closed'">
      <div class="lesson-video-stage" :class="{ 'is-error': state === 'error' }">
        <video
          v-if="url"
          ref="player"
          class="lesson-video-player"
          playsinline
          :src="url"
          :aria-label="video.title"
          @click="togglePlay"
          @play="state = 'playing'"
          @pause="onPause"
          @ended="onEnded"
          @timeupdate="readTime"
          @loadedmetadata="readTime"
          @error="fail()"
        />
        <div v-else-if="state === 'loading'" class="lesson-video-message">
          <span v-if="downloadPercent === null" class="spinner is-sm" aria-hidden="true" />
          <span role="status">{{ t('studentClasses.lesson.videoLoading') }}</span>
          <progress
            v-if="downloadPercent !== null"
            :value="downloadPercent"
            max="100"
            :aria-label="t('studentClasses.lesson.videoLoading')"
          />
        </div>
        <p v-else class="lesson-video-message" role="alert" data-testid="video-error">
          <IconGlyph name="alert" :size="20" />{{ t('studentClasses.lesson.videoError') }}
        </p>
      </div>
      <div class="lesson-video-bar">
        <button
          v-if="state === 'error'"
          ref="primaryButton"
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="video-retry"
          @click="load"
        >
          <IconGlyph name="retry" :size="16" />{{ t('studentClasses.lesson.retry') }}
        </button>
        <button
          v-else
          ref="primaryButton"
          type="button"
          class="btn btn-primary btn-sm lesson-video-toggle"
          :disabled="state === 'loading'"
          data-testid="video-toggle"
          @click="togglePlay"
        >
          {{ state === 'playing' ? t('studentClasses.lesson.pause') : t('studentClasses.lesson.play') }}
        </button>
        <span class="lesson-video-time">{{ formatClock(current) }}</span>
        <input
          class="lesson-video-seek"
          type="range"
          min="0"
          :max="Math.max(length, 1)"
          step="1"
          :value="current"
          :disabled="state === 'loading' || state === 'error' || length <= 0"
          :aria-label="t('studentClasses.lesson.position', { title: video.title })"
          :aria-valuetext="`${formatClock(current)} / ${durationLabel}`"
          :style="{ '--seek-progress': `${seekProgress}%` }"
          @input="seek(Number(($event.target as HTMLInputElement).value))"
        />
        <span class="lesson-video-time">{{ durationLabel }}</span>
        <button ref="closeButton" type="button" class="btn btn-ghost btn-sm" data-testid="video-close" @click="close">
          <IconGlyph name="close" :size="16" />{{ t('studentClasses.lesson.closeVideo') }}
        </button>
      </div>
      <p v-if="state === 'error' && !preview" class="lesson-video-help">
        {{ t('studentClasses.lesson.stillNotLoading') }}
        <button type="button" class="btn btn-link" data-testid="video-report" @click="emit('report')">
          {{ t('studentClasses.report.title') }}<IconGlyph name="chevronRight" :size="14" />
        </button>
      </p>
      <strong class="row-list-title">{{ video.title }}</strong>
    </template>

    <!-- Closed: the video's row, with what opens it. A lesson of an archived class shows the row without a way to play. -->
    <div v-else class="lesson-video-row">
      <span v-if="!video.externalUrl" class="lesson-video-thumb" aria-hidden="true"
        ><IconGlyph name="play" :size="24"
      /></span>
      <span class="row-list-copy">
        <strong class="row-list-title">{{ video.title }}</strong>
        <span v-if="video.durationSeconds && !videoSearch" class="row-list-meta">{{
          formatClock(video.durationSeconds)
        }}</span>
      </span>
      <button
        v-if="video.streamPath"
        ref="primaryButton"
        type="button"
        class="btn btn-secondary btn-sm"
        data-testid="video-play"
        @click="load"
      >
        <IconGlyph name="play" :size="16" />{{ t('studentClasses.lesson.playVideo') }}
      </button>
      <div v-else-if="video.externalUrl && isWebLink(video.externalUrl)" class="btn-group is-sm">
        <a class="btn btn-secondary btn-sm" :href="video.externalUrl" target="_blank" rel="noopener noreferrer">
          <IconGlyph name="external" :size="16" />{{
            t(videoSearch ? 'studentClasses.lesson.findVideos' : 'studentClasses.lesson.openVideo')
          }}
          <span class="sr-only">{{ t('common.opensInNewTab') }}</span>
        </a>
        <button
          v-if="!preview"
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="video.watched"
          @click="emit('watched')"
        >
          {{ t(video.watched ? 'studentClasses.lesson.watched' : 'studentClasses.lesson.markWatched') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

import { videoBlob } from '@/api/classes'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import type { StudentLesson } from '@/types/classes'
import { isWebLink } from '@/utils/classes'
import { formatClock } from '@/utils/format'

type Video = NonNullable<StudentLesson['video']>
type PlayerState = 'closed' | 'loading' | 'playing' | 'paused' | 'error'

/** Uploaded recordings report playback completion. External viewing is confirmed by the learner. */
const props = defineProps<{ video: Video; preview?: boolean }>()
const emit = defineEmits<{ watched: []; report: [] }>()

const { t } = useLocalMessages({ studentClasses: studentClassesMessages })

const videoSearch = computed(() => props.video.externalUrl?.startsWith('https://www.youtube.com/results?') === true)
const state = ref<PlayerState>('closed')
const url = ref<string | null>(null)
const player = ref<HTMLVideoElement | null>(null)
const primaryButton = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
function normalizedDuration(seconds: number | null | undefined): number {
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.max(1, Math.round(seconds)) : 0
}

const current = ref(0)
const length = ref(normalizedDuration(props.video.durationSeconds))
const durationLabel = computed(() => (length.value > 0 ? formatClock(length.value) : '--:--'))
const seekProgress = computed(() =>
  length.value > 0 ? Math.min(100, Math.max(0, (current.value / length.value) * 100)) : 0,
)
let download: AbortController | null = null
const downloadPercent = ref<number | null>(null)

watch(
  () => [props.video.streamPath, props.video.durationSeconds] as const,
  ([nextStream, nextDuration], [prevStream]) => {
    if (nextStream !== prevStream) {
      release()
      state.value = 'closed'
    }
    if (state.value === 'closed' || !player.value || !Number.isFinite(player.value.duration)) {
      length.value = normalizedDuration(nextDuration)
    }
  },
)

function release(): void {
  download?.abort()
  download = null
  downloadPercent.value = null
  player.value?.pause()
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = null
  current.value = 0
}

function shouldRestoreToPrimary(openingFromButton: boolean): boolean {
  const active = document.activeElement
  return (
    openingFromButton && (active === closeButton.value || !active || active === document.body || !active.isConnected)
  )
}

/** Downloads the file (again, after a failure) and starts it. */
async function load(): Promise<void> {
  const path = props.video.streamPath
  if (!path) return
  const openingFromButton = document.activeElement === primaryButton.value
  release()
  state.value = 'loading'
  const mine = new AbortController()
  download = mine
  // Close stays available while the button that started the download is replaced.
  if (openingFromButton) {
    void nextTick(() => {
      if (download === mine && state.value === 'loading') closeButton.value?.focus()
    })
  }
  try {
    const blob = await videoBlob(path, mine.signal, (percent) => {
      if (download === mine) downloadPercent.value = percent
    })
    if (download !== mine) return
    url.value = URL.createObjectURL(blob)
    state.value = 'paused'
    await nextTick()
    if (download === mine) {
      if (shouldRestoreToPrimary(openingFromButton)) {
        primaryButton.value?.focus({ preventScroll: true })
      }
      await play(true)
    }
  } catch {
    if (download === mine) fail(openingFromButton)
  }
}

function fail(openingFromButton = false): void {
  const restoreToPrimary = document.activeElement === primaryButton.value || shouldRestoreToPrimary(openingFromButton)
  release()
  state.value = 'error'
  if (restoreToPrimary) void nextTick(() => primaryButton.value?.focus({ preventScroll: true }))
}

function togglePlay(): void {
  const element = player.value
  if (!element) return
  if (element.paused) void play()
  else element.pause()
}

async function play(automatic = false): Promise<void> {
  const element = player.value
  if (!element) return
  try {
    await element.play()
  } catch (reason) {
    if (player.value !== element || !url.value) return
    const name = reason instanceof DOMException ? reason.name : ''
    // Closing or pausing interrupts play; browsers may also require a click for the initial playback.
    if (name === 'AbortError' || (automatic && name === 'NotAllowedError')) return
    fail()
  }
}

function onPause(): void {
  if (state.value === 'playing') state.value = 'paused'
}

function onEnded(): void {
  if (length.value > 0) current.value = length.value
  state.value = 'paused'
  if (!props.preview) emit('watched')
}

function readTime(): void {
  const element = player.value
  if (!element) return
  current.value = Math.floor(element.currentTime)
  const measured = normalizedDuration(element.duration)
  if (measured > 0) length.value = measured
}

function seek(seconds: number): void {
  const clamped = Math.min(Math.max(0, seconds), length.value)
  current.value = clamped
  if (player.value) player.value.currentTime = clamped
}

function close(): void {
  release()
  state.value = 'closed'
  void nextTick(() => primaryButton.value?.focus())
}

onBeforeUnmount(release)
</script>
