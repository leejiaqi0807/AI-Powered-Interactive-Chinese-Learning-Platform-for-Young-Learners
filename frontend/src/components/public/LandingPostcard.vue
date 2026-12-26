<template>
  <figure class="landing-word" :class="{ 'is-speaking': speaking }" @focusin="pauseForKeyboard">
    <div class="postcard-picture">
      <Transition name="postcard-swap">
        <img
          :key="city.id"
          :src="city.image"
          :alt="t(`landing.cities.${city.id}.scene`)"
          width="1056"
          height="704"
          fetchpriority="high"
        />
      </Transition>
      <div class="postcard-origin" :aria-live="paused ? 'polite' : 'off'" aria-atomic="true">
        <span>{{ t('landing.postcardFrom') }}</span>
        <strong lang="en">{{ city.name }}</strong>
      </div>
      <div class="postcard-controls" role="group" :aria-label="t('landing.postcardControls')">
        <button
          type="button"
          :aria-label="t('landing.previousCity')"
          :title="t('landing.previousCity')"
          @click="turn(-1)"
        >
          <IconGlyph name="chevronLeft" :size="15" />
        </button>
        <span class="postcard-count" aria-hidden="true">{{ index + 1 }} / {{ cities.length }}</span>
        <button type="button" :aria-label="t('landing.nextCity')" :title="t('landing.nextCity')" @click="turn(1)">
          <IconGlyph name="chevronRight" :size="15" />
        </button>
        <button type="button" :aria-label="playbackLabel" :title="playbackLabel" @click="paused = !paused">
          <IconGlyph :name="paused ? 'play' : 'pause'" :size="15" />
        </button>
      </div>
    </div>
    <figcaption class="postcard-message">
      <div class="postcard-greeting">
        <strong class="postcard-hanzi" lang="zh-CN">{{ GREETING }}</strong>
        <span class="landing-word-gloss"
          ><span lang="zh-Latn-pinyin">nǐ hǎo</span> · {{ t('common.helloMeaning') }}</span
        >
      </div>
      <span class="postcard-postmark" aria-hidden="true" lang="zh-CN">
        <svg viewBox="0 0 32 16" focusable="false">
          <path d="M1 4q7-4 15 0t15 0m-30 5q7-4 15 0t15 0m-30 5q7-4 15 0t15 0" />
        </svg>
        {{ city.stamp }}
      </span>
      <p class="postcard-note" lang="zh-CN">{{ city.note }}你今天好吗？</p>
      <p class="postcard-translation" :lang="locale === 'zh-CN' ? 'zh-Latn-pinyin' : locale">
        <span>{{ t(`landing.cities.${city.id}.gloss`) }}</span> <span>{{ t('landing.postcardQuestionGloss') }}</span>
      </p>
      <button
        v-if="canHear"
        class="btn btn-secondary btn-sm landing-listen"
        type="button"
        :aria-label="t('landing.listenGreeting')"
        data-testid="landing-listen"
        @click="sayGreeting"
      >
        <IconGlyph name="audio" :size="16" />
        {{ t('landing.listen') }}
      </button>
    </figcaption>
  </figure>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import beijing from '@/assets/beijing-postcard.webp'
import chengdu from '@/assets/chengdu-postcard.webp'
import hangzhou from '@/assets/hangzhou-postcard.webp'
import shanghai from '@/assets/shanghai-postcard.webp'
import xian from '@/assets/xian-postcard.webp'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useMandarinReadAloud } from '@/composables/useMandarinSpeech'
import { reducedMotionQuery } from '@/utils/pageScroll'

const cities = [
  { id: 'shanghai', name: 'Shanghai', stamp: '上海', image: shanghai, note: '我在上海看船。' },
  { id: 'beijing', name: 'Beijing', stamp: '北京', image: beijing, note: '我在北京逛天坛。' },
  { id: 'hangzhou', name: 'Hangzhou', stamp: '杭州', image: hangzhou, note: '我在杭州游西湖。' },
  { id: 'chengdu', name: 'Chengdu', stamp: '成都', image: chengdu, note: '我在成都看熊猫。' },
  { id: 'xian', name: 'Xi’an', stamp: '西安', image: xian, note: '我在西安逛城墙。' },
] as const
const GREETING = '你好'
/** How long each postcard stays before the next one turns in. */
const POSTCARD_TURN_MS = 6000
const { t, locale } = useI18n({ useScope: 'parent' })
const index = ref(0)
const city = computed(() => cities[index.value]!)
const paused = ref(false)
const visible = ref(false)
const playbackLabel = computed(() => t(paused.value ? 'landing.playPostcards' : 'landing.pausePostcards'))

function turn(offset: number): void {
  index.value = (index.value + offset + cities.length) % cities.length
}

function pauseForKeyboard(event: FocusEvent): void {
  // A pointer click on Pause also moves focus before it toggles playback.
  if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) paused.value = true
}

/** The device has a Mandarin voice: Listen is offered only where the word will really be heard. */
const { hasInstalledVoice: canHear, speak, speaking: reading } = useMandarinReadAloud()
/** True while the greeting is heard. `reading` holds the city already while the browser prepares to speak. */
const speaking = ref(false)

function sayGreeting(): void {
  speak(GREETING, false, (value) => {
    speaking.value = value
  })
}
watch([index, paused, visible, reading], ([, isPaused, isVisible, isSpeaking], _previous, onCleanup) => {
  if (isPaused || !isVisible || isSpeaking) return
  const timer = window.setTimeout(() => turn(1), POSTCARD_TURN_MS)
  onCleanup(() => window.clearTimeout(timer))
})

// Fetch a second scene only when the carousel can actually advance.
watch([index, paused, visible], () => {
  if (paused.value || !visible.value) return
  const image = new Image()
  image.src = cities[(index.value + 1) % cities.length]!.image
})

function updateVisibility(): void {
  visible.value = !document.hidden
}
function updateMotion(event: MediaQueryListEvent): void {
  // A change in system settings can pause rotation. Only the visitor can restart it.
  if (event.matches) paused.value = true
}
const motion = reducedMotionQuery()
onMounted(() => {
  paused.value = motion.matches
  motion.addEventListener('change', updateMotion)
  document.addEventListener('visibilitychange', updateVisibility)
  updateVisibility()
})
onUnmounted(() => {
  motion.removeEventListener('change', updateMotion)
  document.removeEventListener('visibilitychange', updateVisibility)
})
</script>
