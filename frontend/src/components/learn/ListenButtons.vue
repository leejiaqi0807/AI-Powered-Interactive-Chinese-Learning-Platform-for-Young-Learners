<template>
  <!-- The audio of a listening question did not play: it says so, with Retry while the browser can speak at all. -->
  <div
    v-if="large && playbackFailed"
    class="learn-listen is-large is-failed"
    :class="{ 'is-strip': audioStrip }"
    data-testid="audio-failed"
  >
    <p class="learn-listen-failed" role="alert"><IconGlyph name="alert" :size="20" />{{ t('learn.audioFailed') }}</p>
    <button
      v-if="supportsRetry && hasText"
      ref="retryButton"
      class="btn btn-secondary"
      type="button"
      data-testid="audio-retry"
      @click="play()"
    >
      <IconGlyph name="retry" :size="16" />{{ t('learn.retryAudio') }}
    </button>
  </div>
  <div
    v-else-if="speechAvailable && hasText"
    class="learn-listen"
    :class="{ 'is-large': large, 'is-prompt': prompt, 'is-strip': audioStrip }"
  >
    <button
      ref="playButton"
      class="btn learn-listen-play"
      :class="large || prompt ? 'btn-primary' : 'btn-secondary btn-sm'"
      type="button"
      :aria-label="t('learn.listenTo', { text: name })"
      @click="play()"
    >
      <IconGlyph name="audio" :size="audioStrip ? 21 : large ? 30 : prompt ? 22 : 16" />
      <span v-if="audioStrip || (!large && !prompt)">{{ t('learn.listen') }}</span>
    </button>
    <span v-if="audioStrip" class="listen-wave" :class="{ 'is-playing': speaking }" aria-hidden="true">
      <i v-for="(height, index) in waveHeights" :key="index" :style="{ height: height + '%' }" />
    </span>
    <button
      v-if="large"
      ref="slowButton"
      class="btn btn-secondary learn-listen-slow"
      type="button"
      :aria-label="t('learn.listenSlowlyTo', { text: name })"
      @click="play(true)"
    >
      {{ t('learn.slow') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useMandarinReadAloud } from '@/composables/useMandarinSpeech'
import { learnSharedMessages } from '@/plugins/learnSharedMessages'
import { supportsSpeechSynthesis } from '@/utils/speech'

/**
 * Listen for a Chinese word or sentence; hidden where the browser cannot speak. `prompt` is the 56 speaker beside a
 * question's word, `large` the 84 speaker of a listening question with Slow beside it, and the default a small Listen
 * for rows. A listening question cannot be answered without its audio, so the large player says when the audio did not
 * play ("Audio didn't load", with Retry): in a browser that cannot speak at all, or when its speech fails before it
 * starts. `v-model:failed` tells the question's player, which may then not count a skip.
 */
interface Props {
  text: string
  /** The big speaker of a listening question, with Slow beside it. */
  large?: boolean
  /** Compact player with visual playback feedback in the Practice workspace. */
  audioStrip?: boolean
  /** The speaker beside the word of a question. */
  prompt?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ play: [] }>()
/** A skipped listening question is exempt only if the learner could not hear this item. */
const failed = defineModel<boolean>('failed', { default: false })
const playbackFailed = ref(false)
const playButton = ref<HTMLButtonElement | null>(null)
const slowButton = ref<HTMLButtonElement | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)
let heard = false

const { t } = useLocalMessages({ learn: learnSharedMessages })
const { canSpeak: speechAvailable, speaking, speak, stopSpeaking } = useMandarinReadAloud()
const waveHeights = [
  14, 22, 38, 24, 48, 69, 43, 30, 54, 82, 100, 68, 40, 25, 44, 60, 34, 19, 32, 57, 78, 53, 32, 20, 38, 62, 45, 28, 17,
]
const supportsRetry = supportsSpeechSynthesis()
const hasText = computed(() => Boolean(props.text.trim()))
/** What the accessible name says is played. The audio of a listening question is its answer, so it is not spelt out. */
const name = computed(() => (props.large ? t('learn.theAudio') : props.text))

function reportPlaybackFailure(): void {
  const active = document.activeElement
  const keepFocus = active === playButton.value || active === slowButton.value
  playbackFailed.value = true
  failed.value = !heard
  if (keepFocus) void nextTick(() => retryButton.value?.focus())
}

function clearPlaybackFailure(): void {
  const keepFocus = playbackFailed.value && document.activeElement === retryButton.value
  playbackFailed.value = false
  failed.value = false
  if (keepFocus) void nextTick(() => playButton.value?.focus())
}

function play(slow = false): void {
  if (!hasText.value) {
    if (props.large) reportPlaybackFailure()
    return
  }
  emit('play')
  if (!props.large) {
    speak(props.text, slow)
    return
  }
  let started = false
  const asked = speak(props.text, slow, (speaking, reason) => {
    if (speaking) {
      started = true
      heard = true
      clearPlaybackFailure()
    } else if (!started && reason !== 'cancelled') {
      // It ended without ever starting: the browser's speech failed.
      reportPlaybackFailure()
    }
  })
  if (!asked) reportPlaybackFailure()
}

/** An unavailable Mandarin voice or blank text gives a listening question skip protection. */
function expectAudio(): void {
  heard = false
  playbackFailed.value = Boolean(props.large) && (!speechAvailable.value || !hasText.value)
  failed.value = playbackFailed.value
}

onMounted(expectAudio)
watch(speechAvailable, (available) => {
  if (!props.large) return
  if (!available) {
    stopSpeaking()
    reportPlaybackFailure()
  } else if (playbackFailed.value && hasText.value) {
    clearPlaybackFailure()
  }
})
// A new text is another question: what the last one's audio did no longer counts.
watch(
  () => props.text,
  () => {
    stopSpeaking()
    expectAudio()
  },
)
</script>

<style scoped>
.learn-listen.is-strip {
  width: 100%;
  min-height: 76px;
  padding: 12px 15px;
  gap: clamp(8px, 2vw, 24px);
  border: 1px solid #e0d7e8;
  border-radius: 14px;
  background: #f7f3fa;
}
.learn-listen.is-strip:not(.is-failed) {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
}
.learn-listen.is-strip .learn-listen-play,
.learn-listen.is-strip .learn-listen-slow {
  width: auto;
  height: auto;
  min-height: 42px;
  padding-inline: 15px;
  border-radius: 10px;
}
.listen-wave {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  height: 30px;
  gap: 3px;
  overflow: hidden;
  color: #a58ab6;
}
.listen-wave::before,
.listen-wave::after {
  content: '';
  flex: 1;
  border-top: 1px solid #d7cadd;
}
.listen-wave i {
  flex: 0 1 3px;
  border-radius: 4px;
  background: currentColor;
}
.listen-wave.is-playing {
  color: #704e87;
}
@media (prefers-reduced-motion: no-preference) {
  .listen-wave.is-playing i {
    animation: listen-beat 650ms ease-in-out infinite alternate;
  }
  .listen-wave.is-playing i:nth-child(3n) {
    animation-delay: -180ms;
  }
  .listen-wave.is-playing i:nth-child(3n + 1) {
    animation-delay: -410ms;
  }
  @keyframes listen-beat {
    to {
      transform: scaleY(0.4);
    }
  }
}
</style>
