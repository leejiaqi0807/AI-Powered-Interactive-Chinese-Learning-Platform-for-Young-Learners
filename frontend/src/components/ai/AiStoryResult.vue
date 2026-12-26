<template>
  <h3 class="ai-story-title">
    <span lang="zh-CN">{{ story.title }}</span>
    <!-- For Chinese readers the translation can be the title itself. -->
    <span v-if="story.titleTranslation !== story.title" class="ai-story-title-gloss">{{
      ` · ${story.titleTranslation}`
    }}</span>
  </h3>

  <div class="ai-story-columns">
    <section class="ai-story-text" :aria-labelledby="`${baseId}-story`">
      <div class="ai-story-bar">
        <h4 :id="`${baseId}-story`" class="page-eyebrow">{{ t('aiHelper.storyText') }}</h4>
        <div class="ai-story-show" role="group" :aria-label="t('aiHelper.show')">
          <span aria-hidden="true">{{ t('aiHelper.show') }}</span>
          <label class="choice is-centered">
            <input v-model="showPinyin" type="checkbox" />{{ t('aiHelper.pinyin') }}
          </label>
          <label class="choice is-centered">
            <input v-model="showTranslation" type="checkbox" />{{ t('aiHelper.translation') }}
          </label>
        </div>
      </div>
      <ol class="ai-story-lines">
        <li v-for="(line, index) in story.lines" :key="index" :class="{ 'is-reading': readingIndex === index }">
          <p class="ai-story-line" lang="zh-CN">{{ line.chinese }}</p>
          <p v-if="showPinyin" class="type-caption" lang="zh-Latn">{{ line.pinyin }}</p>
          <p v-if="showTranslation" class="type-caption">{{ line.translation }}</p>
        </li>
      </ol>
      <button
        v-if="speech.canSpeak.value"
        class="btn btn-ghost btn-sm ai-story-read"
        type="button"
        @click="toggleReading"
      >
        <IconGlyph :name="readingIndex === null ? 'audio' : 'stop'" :size="16" />
        {{ readingIndex === null ? t('aiHelper.readAloud') : t('aiHelper.stopReading') }}
      </button>
    </section>

    <section class="ai-story-words" :aria-labelledby="`${baseId}-words`">
      <h4 :id="`${baseId}-words`" class="page-eyebrow">{{ t('aiHelper.keyWords') }}</h4>
      <ul class="row-list ai-key-words">
        <li v-for="(word, index) in words" :key="index">
          <component
            :is="speech.canSpeak.value ? 'button' : 'div'"
            class="ai-key-word"
            :type="speech.canSpeak.value ? 'button' : undefined"
            @click="speech.canSpeak.value ? readText(word.chinese, readingIndex) : undefined"
          >
            <strong lang="zh-CN">{{ word.chinese }}</strong>
            <span class="ai-key-word-pinyin" lang="zh-Latn">{{ word.pinyin }}</span>
            <span>{{ word.meaning }}</span>
            <template v-if="speech.canSpeak.value">
              <IconGlyph name="audio" :size="16" />
              <span class="sr-only">{{ ` ${t('aiHelper.listen')}` }}</span>
            </template>
          </component>
        </li>
      </ul>
    </section>
  </div>

  <section class="ai-story-check" :aria-labelledby="`${baseId}-check`">
    <h4 :id="`${baseId}-check`" class="page-eyebrow">{{ t('aiHelper.checkUnderstanding') }}</h4>
    <AiChoiceQuestions :questions="story.comprehensionQuestions" side-by-side />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useMandarinReadAloud } from '@/composables/useMandarinSpeech'
import { aiGeneratorBundle } from '@/plugins/aiGeneratorMessages'
import { appLocale } from '@/plugins/i18n'
import type { AiStoryGeneratorResponse } from '@/types/ai'

import AiChoiceQuestions from './AiChoiceQuestions.vue'
import { storyWords } from './aiHelper'

const props = defineProps<{ story: AiStoryGeneratorResponse }>()

const { t } = useLocalMessages({ aiHelper: aiGeneratorBundle })
const baseId = useId()
const speech = useMandarinReadAloud()

const showPinyin = ref(true)
const showTranslation = ref(false)
const readingIndex = ref<number | null>(null)
const words = computed(() => storyWords(props.story, appLocale.value))

/** A key word can interrupt a story line and resume at the next line once the word finishes. */
function readText(text: string, storyIndex: number | null): void {
  speech.stopSpeaking()
  readingIndex.value = storyIndex
  const accepted = speech.speak(text, false, (_playing, reason) => {
    if (reason === 'ended' && storyIndex !== null) readFrom(storyIndex + 1)
    else if (reason !== 'started') readingIndex.value = null
  })
  if (!accepted) readingIndex.value = null
}

function readFrom(index: number): void {
  const line = props.story.lines[index]
  if (line) readText(line.chinese, index)
  else readingIndex.value = null
}

function toggleReading(): void {
  if (readingIndex.value === null) readFrom(0)
  else speech.stopSpeaking()
}

watch(() => props.story, speech.stopSpeaking)

defineExpose({ stopReading: speech.stopSpeaking })
</script>
