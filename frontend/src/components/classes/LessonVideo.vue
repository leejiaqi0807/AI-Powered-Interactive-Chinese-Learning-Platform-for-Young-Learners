<template>
  <div class="lesson-video">
    <!-- Open: the player with its own bar (play or pause, where it is, close); a video that did not load says so. -->
    <template v-if="state !== 'closed'">
      <div class="lesson-video-stage" :class="{ 'is-error': state === 'error' }">
        <div
          v-if="youtubeId && state !== 'error'"
          ref="embed"
          class="lesson-video-embed"
          :class="{ 'is-loading': state === 'loading' }"
        />
        <video
          v-if="url"
          ref="player"
          class="lesson-video-player"
          :src="url"
          :aria-label="video.title"
          @click="togglePlay"
          @play="onPlayback"
          @pause="onPlayback"
          @ended="onPlayback"
          @timeupdate="readTime"
          @loadedmetadata="readTime"
          @error="onPlayback"
        />
        <p v-else-if="state === 'loading'" class="lesson-video-message" role="status">
          <span class="spinner is-sm" aria-hidden="true" />{{ t('studentClasses.lesson.videoLoading') }}
          <!-- For the eye: a screen reader is not told every percent. -->
          <span v-if="loadedPercent" class="lesson-video-percent" aria-hidden="true">{{ loadedPercent }}%</span>
        </p>
        <p v-else-if="state === 'error'" class="lesson-video-message" role="alert" data-testid="video-error">
          <IconGlyph name="alert" :size="20" />{{
            interruptedAt
              ? t('studentClasses.lesson.videoInterrupted', { time: formatClock(interruptedAt) })
              : t('studentClasses.lesson.videoError')
          }}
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
          <IconGlyph name="retry" :size="16" /> {{ t('studentClasses.lesson.retry') }}
        </button>
        <button
          v-else-if="!youtubeId"
          ref="primaryButton"
          type="button"
          class="btn btn-primary btn-sm lesson-video-toggle"
          :disabled="state === 'loading'"
          data-testid="video-toggle"
          @click="togglePlay"
        >
          {{ state === 'playing' ? t('studentClasses.lesson.pause') : t('studentClasses.lesson.play') }}
        </button>
        <template v-if="!youtubeId">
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
        </template>
        <button ref="closeButton" type="button" class="btn btn-ghost btn-sm" data-testid="video-close" @click="close">
          <IconGlyph name="close" :size="16" />{{ t('studentClasses.lesson.closeVideo') }}
        </button>
      </div>
      <p v-if="state === 'error' && !preview" class="lesson-video-help">
        {{ t(youtubeId ? 'studentClasses.lesson.keepLearning' : 'studentClasses.lesson.stillNotLoading') }}
        <button type="button" class="btn btn-link" data-testid="video-report" @click="emit('report')">
          {{ t('studentClasses.report.title') }}<IconGlyph name="chevronRight" :size="14" />
        </button>
      </p>
      <strong class="row-list-title">{{ video.title }}</strong>
    </template>

    <!-- Closed: the video's row, with what opens it. A lesson of an archived class shows the row without a way to play. -->
    <div v-else class="lesson-video-row">
      <span v-if="!video.externalUrl || youtubeId" class="lesson-video-thumb" aria-hidden="true"
        ><IconGlyph name="play" :size="24"
      /></span>
      <span class="row-list-copy">
        <strong class="row-list-title">{{ video.title }}</strong>
        <span v-if="rowMeta" class="row-list-meta">{{ rowMeta }}</span>
      </span>
      <button
        v-if="video.streamPath || youtubeId"
        ref="primaryButton"
        type="button"
        class="btn btn-secondary btn-sm"
        data-testid="video-play"
        @click="load"
      >
        <IconGlyph name="play" :size="16" />{{ t('studentClasses.lesson.playVideo') }}
      </button>
      <div v-else-if="linkUrl" class="btn-group is-sm">
        <a class="btn btn-secondary btn-sm" :href="linkUrl" target="_blank" rel="noopener noreferrer">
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
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'

import { videoBlob } from '@/api/classes'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import type { StudentLesson } from '@/types/classes'
import { apiErrorStatus } from '@/utils/apiError'
import { isWebLink } from '@/utils/classes'
import { focusStayedOrDropped } from '@/utils/focus'
import { formatClock } from '@/utils/format'
import { playYoutube, youtubeVideoId } from '@/utils/youtube'

type Video = Omit<NonNullable<StudentLesson['video']>, 'watched'> & { watched?: boolean }
type PlayerState = 'closed' | 'loading' | 'playing' | 'paused' | 'error'

/**
 * Uploaded recordings and embedded videos report completion. Other links require learner confirmation. An admin's
 * preview only plays: there is nothing to mark as watched or to report.
 */
const props = defineProps<{ video: Video; preview?: boolean }>()
const emit = defineEmits<{
  watched: []
  report: []
  /** The server no longer serves this recording to the learner: it was replaced, or its lesson or class withdrawn. */
  unavailable: []
}>()

const { t } = useLocalMessages({ studentClasses: studentClassesMessages })

const youtubeId = computed(() => (props.video.streamPath ? null : youtubeVideoId(props.video.externalUrl)))
const embed = ref<HTMLDivElement | null>(null)
const interruptedAt = ref(0)
const videoSearch = computed(() => props.video.externalUrl?.startsWith('https://www.youtube.com/results?') === true)
/** A link that opens in its own tab. Its button says when the video is watched. */
const linkUrl = computed(() => {
  const { streamPath, externalUrl } = props.video
  return !streamPath && !youtubeId.value && externalUrl && isWebLink(externalUrl) ? externalUrl : null
})
const rowMeta = computed(() =>
  [
    props.video.durationSeconds && !videoSearch.value ? formatClock(props.video.durationSeconds) : null,
    props.video.watched && !linkUrl.value ? t('studentClasses.lesson.watched') : null,
  ]
    .filter(Boolean)
    .join(' · '),
)
const state = ref<PlayerState>('closed')
const url = ref<string | null>(null)
/** How much of a recording is here: it starts once it is complete, which can take minutes on a slow line. */
const loadedPercent = ref(0)
const player = ref<HTMLVideoElement | null>(null)
const primaryButton = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
function normalizedDuration(seconds: number | null | undefined): number {
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.max(1, Math.round(seconds)) : 0
}

const current = ref(0)
const measured = ref(0)
const length = computed(() => measured.value || normalizedDuration(props.video.durationSeconds))
const durationLabel = computed(() => (length.value > 0 ? formatClock(length.value) : '--:--'))
const seekProgress = computed(() =>
  length.value > 0 ? Math.min(100, Math.max(0, (current.value / length.value) * 100)) : 0,
)
let download: AbortController | null = null

function release(): void {
  download?.abort()
  download = null
  player.value?.pause()
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = null
  loadedPercent.value = 0
  measured.value = 0
  current.value = 0
}

function shouldRestoreToPrimary(openingFromButton: boolean): boolean {
  return openingFromButton && focusStayedOrDropped(closeButton.value)
}

/** Start a fresh player on every open or retry. */
async function load(): Promise<void> {
  const path = props.video.streamPath
  const id = youtubeId.value
  if (!path && !id) return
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
    if (path) await openRecording(path, mine, openingFromButton)
    else if (id) await openYoutube(id, mine, openingFromButton)
  } catch (reason) {
    if (download !== mine) return
    fail(openingFromButton)
    const status = apiErrorStatus(reason)
    if (status === 404 || status === 409) emit('unavailable')
  }
}

async function openRecording(path: string, mine: AbortController, openingFromButton: boolean): Promise<void> {
  const blob = await videoBlob(path, mine.signal, (percent) => {
    if (download === mine) loadedPercent.value = percent
  })
  if (download !== mine) return
  url.value = URL.createObjectURL(blob)
  state.value = 'paused'
  await nextTick()
  if (download !== mine) return
  if (shouldRestoreToPrimary(openingFromButton)) primaryButton.value?.focus({ preventScroll: true })
  await play(true)
}

async function openYoutube(id: string, mine: AbortController, openingFromButton: boolean): Promise<void> {
  await nextTick()
  if (download !== mine || !embed.value) return
  await playYoutube(
    embed.value,
    id,
    mine.signal,
    () => {
      state.value = 'playing'
    },
    () => {
      interruptedAt.value = 0
      emit('watched')
    },
    (position) => {
      if (position) interruptedAt.value = position
      fail(openingFromButton)
    },
    Math.max(0, interruptedAt.value - 2),
  )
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

function onPlayback(event: Event): void {
  // Media events can arrive after close or retry. Only the current player can report a watch or a failure.
  if (event.currentTarget !== player.value || !url.value) return
  switch (event.type) {
    case 'play':
      state.value = 'playing'
      break
    case 'pause':
      state.value = 'paused'
      break
    case 'ended':
      if (length.value > 0) current.value = length.value
      state.value = 'paused'
      emit('watched')
      break
    case 'error':
      fail()
  }
}

function readTime(): void {
  const element = player.value
  if (!element) return
  current.value = Math.floor(element.currentTime)
  measured.value = normalizedDuration(element.duration)
}

function seek(seconds: number): void {
  const clamped = Math.min(Math.max(0, seconds), length.value)
  current.value = clamped
  if (player.value) player.value.currentTime = clamped
}

function close(): void {
  interruptedAt.value = 0
  release()
  state.value = 'closed'
  void nextTick(() => primaryButton.value?.focus())
}

onBeforeUnmount(release)
</script>
