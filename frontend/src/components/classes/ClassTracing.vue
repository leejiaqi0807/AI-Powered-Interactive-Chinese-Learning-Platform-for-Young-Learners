<template>
  <div class="class-player">
    <header class="class-focus-head">
      <p class="page-eyebrow">{{ t('classPlayer.tracing.title') }}</p>
      <h1 class="focus-title"><CjkText :text="title" /></h1>
      <div class="class-player-row">
        <p class="class-focus-sub">
          {{ done ? t('classPlayer.tracing.compare') : t('classPlayer.tracing.instruction') }}
        </p>
        <!-- Where the learner is, once: the character (when there are several) and the strokes drawn on it. -->
        <strong v-if="!done && current" class="class-player-count" aria-live="polite" data-testid="tracing-progress">
          {{ progressText }}
        </strong>
      </div>
    </header>

    <p v-if="!characters.length" class="class-focus-sub">{{ t('classPlayer.tracing.empty') }}</p>
    <div v-else-if="current" class="class-tracing">
      <div class="class-tracing-model">
        <span class="page-eyebrow">{{ t('classPlayer.tracing.model') }}</span>
        <!-- Keyed: the next character comes in like the next flashcard. -->
        <template v-if="guide.length">
          <svg class="stroke-model" role="img" :aria-label="current.character" viewBox="0 0 1024 1024">
            <g
              transform="translate(0 900) scale(1 -1)"
              fill="none"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="48"
            >
              <path
                v-for="(line, i) in guide"
                :key="i"
                :d="line"
                :stroke="i < strokes.length ? '#18254b' : '#cbd1df'"
              />
              <path
                v-if="guide[strokes.length]"
                :key="current.character + strokes.length"
                class="stroke-current"
                :d="guide[strokes.length]"
                stroke="#6546e7"
                pathLength="100"
              />
            </g>
          </svg>
          <b v-if="!ready">{{ t('bridge.trace', { n: strokes.length + 1, total: guide.length }) }}</b>
          <span class="type-caption">{{ t(ready ? 'bridge.traceDone' : 'bridge.traceStep') }}</span>
        </template>
        <strong v-else class="hanzi class-tracing-glyph" lang="zh-CN">{{ current.character }}</strong>
        <span :key="`meaning-${index}`" class="class-tracing-meaning">
          <span v-if="current.pinyin" lang="zh-Latn">{{ current.pinyin }}</span>
          <template v-if="current.pinyin && current.meaning"> · </template>{{ current.meaning }}
        </span>
        <!-- Keyed by position: a word such as 谢谢 traces the same character twice. -->
        <span v-for="(character, position) in traced" :key="position" class="type-caption class-tracing-done">
          {{ t('classPlayer.tracing.traced', { character }) }}<IconGlyph name="check" :size="12" />
        </span>
        <span class="field-hint tracing-keys" aria-hidden="true">{{ t('tracingPad.keyboard') }}</span>
      </div>
      <div class="class-tracing-pad">
        <TracingPad
          v-model:strokes="strokes"
          class="class-tracing-canvas"
          :characters="current.character"
          :show-model="true"
          :cell-size="PAD_SIZE"
          :disabled="done || busy"
          :label="t('classPlayer.tracing.padLabel', { character: current.character })"
          data-testid="tracing-pad"
        />
      </div>
    </div>

    <details v-if="guide.length" class="stroke-notice type-caption">
      <summary>Hanzi Writer Data · Arphic Public License</summary>
      <p>{{ strokeData.notice }}</p>
      <pre>{{ license }}</pre>
    </details>
    <FocusFooter v-if="!done && characters.length">
      <template #start>
        <button
          type="button"
          class="btn btn-secondary btn-lg"
          :disabled="busy"
          :aria-disabled="busy || !strokes.length"
          @click="clear"
        >
          {{ t('classPlayer.tracing.clear') }}
        </button>
      </template>
      <template #end>
        <button
          type="button"
          class="btn btn-primary btn-lg"
          :disabled="busy"
          :aria-disabled="busy || !ready"
          :aria-busy="busy"
          data-testid="activity-finish"
          @click="next"
        >
          {{ index < characters.length - 1 ? t('classPlayer.tracing.nextCharacter') : t('classPlayer.tracing.done') }}
        </button>
      </template>
    </FocusFooter>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import CjkText from '@/components/learning/CjkText.vue'
import TracingPad from '@/components/learning/TracingPad.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import strokeData from '@/config/strokeOrder.json'
import license from '../../../ARPHICPL.TXT?raw'
import { bridgeMessages } from '@/plugins/bridgeMessages'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import type { TraceCharacter } from '@/types/classes'
import type { StrokePoint } from '@/utils/tracing'

/**
 * Character tracing on a 田字格 pad (not graded), the model beside it and faintly under the strokes. Each character
 * uses the model stroke count when available. Custom characters can be copied freehand. Once finished (`done`) the last tracing stays to compare, and the page's result band replaces the footer.
 */
const props = defineProps<{ title: string; characters: readonly TraceCharacter[]; busy: boolean; done: boolean }>()
const emit = defineEmits<{ finish: [] }>()

const { t } = useLocalMessages({ classPlayer: classPlayerMessages, bridge: bridgeMessages })

const PAD_SIZE = 280
const index = ref(0)
const strokes = shallowRef<StrokePoint[][]>([])
const traced = computed(() => props.characters.slice(0, index.value).map((item) => item.character))
const current = computed(() => props.characters[index.value] ?? null)

const order: Readonly<Record<string, string[]>> = strokeData.paths
const guide = computed(() => order[current.value?.character ?? ''] ?? [])
const ready = computed(() => strokes.value.length >= Math.max(guide.value.length, 1))

/** "Character 1 of 2 · 3 strokes", or only the strokes when there is one character. */
const progressText = computed(() => {
  const drawn = t('classPlayer.tracing.strokes', strokes.value.length)
  if (props.characters.length < 2) return drawn
  return t('classPlayer.tracing.characterProgress', {
    number: index.value + 1,
    total: props.characters.length,
    strokes: drawn,
  })
})

// Without strokes, Clear and Next character (or Done) stay focusable (aria-disabled), and do nothing: going on to the
// next character keeps the focus on its button.
function clear(): void {
  if (!strokes.value.length) return
  strokes.value = []
}

function next(): void {
  if (!ready.value || props.busy || props.done) return
  if (index.value < props.characters.length - 1) {
    index.value++
    clear()
  } else {
    emit('finish')
  }
}
</script>

<style scoped>
.stroke-model {
  height: 135px;
  width: 135px;
}
.stroke-current {
  stroke-dasharray: 100;
  animation: trace-show 1.8s ease-in-out infinite;
}
@keyframes trace-show {
  0% {
    stroke-dashoffset: 97;
  }
  70%,
  100% {
    stroke-dashoffset: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .stroke-current {
    animation: none;
  }
}
.stroke-notice {
  max-width: 630px;
  margin: 10px auto 0;
}
.stroke-notice summary {
  cursor: pointer;
}
.stroke-notice pre {
  max-height: 150px;
  overflow: auto;
  white-space: pre-wrap;
}
</style>
