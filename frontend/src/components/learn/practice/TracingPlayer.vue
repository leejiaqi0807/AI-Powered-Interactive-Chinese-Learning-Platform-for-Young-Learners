<template>
  <div class="practice-player">
    <PracticeStageHeader
      :summary="summary"
      counter-test-id="stroke-count"
      :label="
        byCharacter
          ? t('practice.characterStrokes', byCharacter, byCharacter.total)
          : t('practice.strokesOf', { drawn: strokes.length, total: required }, required)
      "
      :current="strokes.length"
      :total="required"
    />
    <div class="practice-trace">
      <div class="practice-trace-model">
        <p class="practice-trace-tiles" lang="zh-CN">
          <span
            v-for="(glyph, position) in glyphs"
            :key="position"
            class="hanzi-tile"
            :class="{ 'is-current': !ready && byCharacter?.character === position + 1 }"
            >{{ glyph }}</span
          >
        </p>
        <p class="practice-trace-word">
          <span v-if="item.pinyin" lang="zh-Latn">{{ item.pinyin }}</span>
          <span v-if="item.meaning" class="practice-trace-meaning">{{ item.meaning }}</span>
        </p>
      </div>

      <div class="practice-trace-board">
        <div class="practice-trace-pad" :class="{ 'is-scrollable': glyphs.length > 2 }" :style="padFrameStyle">
          <TracingPad
            v-model:strokes="strokes"
            class="practice-trace-canvas"
            :style="canvasStyle"
            :characters="characters"
            :show-model="showModel"
            :cell-size="PAD_CELL"
            :disabled="locked"
            :label="t('practice.tracePadLabel', { characters })"
          />
        </div>
        <div class="btn-group is-sm">
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            :disabled="locked"
            :aria-disabled="!strokes.length"
            @click="undo"
          >
            <IconGlyph name="undo" :size="16" />{{ t('common.undo') }}
          </button>
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            :disabled="locked"
            :aria-disabled="!strokes.length"
            @click="clear"
          >
            {{ t('practice.clear') }}
          </button>
        </div>
      </div>
    </div>

    <PracticeHint :hint="hint" type="TRACING" :report-context="hintReportContext(set, item.key)" />
    <p v-if="run.error.value" class="field-error" role="alert">{{ run.error.value }}</p>

    <div class="practice-footer">
      <div class="practice-footer-end">
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!ready || locked"
          :aria-busy="run.busy.value"
          data-testid="tracing-done"
          @click="finish"
        >
          <IconGlyph name="check" :size="16" />{{ t('practice.done') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { practiceApi } from '@/api/learn'
import IconGlyph from '@/components/common/IconGlyph.vue'
import TracingPad from '@/components/learning/TracingPad.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeSet, PracticeSetSummary } from '@/types/learn'
import { tracingGlyphs, type StrokePoint } from '@/utils/tracing'

import PracticeHint from './PracticeHint.vue'
import PracticeStageHeader from './PracticeStageHeader.vue'
import type { PracticeCompletion } from './practiceTypes'
import { usePracticeRun } from './usePracticeRun'
import { hintReportContext, useStuckHint } from './useStuckHint'

/**
 * Character tracing: the model (tile, pinyin and meaning, and the strokes drawn so far, as text) beside a 田字格 pad,
 * one square per character, with Undo and Clear. Draw every stroke by mouse or keyboard, then Done. Guided sets show
 * the faint glyph on the pad. An independent set reveals it when the learner opens the hint.
 */
const props = withDefaults(defineProps<{ set: PracticeSet; summary?: PracticeSetSummary }>(), { summary: undefined })
const emit = defineEmits<{ finished: [completion: PracticeCompletion] }>()

const PAD_CELL = 300
const MIN_MULTI_CELL = 180

const { t } = useLocalMessages({ practice: practiceMessages })
const run = usePracticeRun(() => props.set, t)

// The server only keeps a traced set with its characters and at least one stroke, as one item.
const item = computed(() => props.set.items[0]!)
const glyphs = computed(() => tracingGlyphs(item.value.hanzi!))
const characters = computed(() => glyphs.value.join(''))
const required = computed(() => props.set.strokeCount!)
const strokes = ref<StrokePoint[][]>([])
const completed = ref(false)
const locked = computed(() => run.busy.value || completed.value)

// Keep multi-character sets (3–10 glyphs) at a usable writing size by scrolling horizontally instead of shrinking cells.
const padFrameStyle = computed(() =>
  glyphs.value.length > 2
    ? { maxWidth: `${glyphs.value.length * PAD_CELL}px` }
    : { aspectRatio: `${glyphs.value.length} / 1`, maxWidth: `${glyphs.value.length * PAD_CELL}px` },
)
const canvasStyle = computed(() =>
  glyphs.value.length > 2
    ? {
        minWidth: `${glyphs.value.length * MIN_MULTI_CELL}px`,
        aspectRatio: `${glyphs.value.length} / 1`,
        height: 'auto',
      }
    : undefined,
)

/**
 * A word of several characters counts its strokes per character ("Character 1 of 2 · 0 of 4 strokes") when the set
 * says how many strokes each has: a stroke belongs to the square it starts in, and the character on the way is the
 * first one not finished yet. Without that the line counts the strokes of the whole word.
 */
const byCharacter = computed(() => {
  const counts = props.set.characterStrokes
  if (!counts || glyphs.value.length < 2 || counts.length !== glyphs.value.length) return null
  const drawn = counts.map(() => 0)
  for (const [first] of strokes.value) {
    if (first) drawn[Math.min(counts.length - 1, Math.max(0, Math.floor(first.x / PAD_CELL)))] += 1
  }
  const open = counts.findIndex((needed, at) => drawn[at] < needed)
  const at = open < 0 ? counts.length - 1 : open
  return { character: at + 1, characters: counts.length, drawn: Math.min(drawn[at], counts[at]), total: counts[at] }
})

const ready = computed(() => {
  const progress = byCharacter.value
  return progress
    ? progress.character === progress.characters && progress.drawn === progress.total
    : strokes.value.length >= required.value
})

const hint = useStuckHint({
  itemKey: computed(() => `${props.set.id}:${item.value.key}`),
  open: computed(() => !run.busy.value && !ready.value),
  perSetBudget: false,
  load: () => practiceApi.hint('TRACING', props.set.id, item.value.key, props.set),
})

// A stroke is progress: the student is not stuck.
watch(
  () => strokes.value.length,
  () => hint.poke(),
)

// With no stroke to take back, Undo and Clear stay focusable (aria-disabled) and do nothing.
function undo(): void {
  if (!locked.value && strokes.value.length) strokes.value = strokes.value.slice(0, -1)
}

function clear(): void {
  if (!locked.value && strokes.value.length) strokes.value = []
}

/** The faint glyph on the pad: an independent set shows it only once a hint was opened. */
const showModel = computed(() => props.set.stage !== 'INDEPENDENT' || hint.used.value)

async function finish(): Promise<void> {
  if (!ready.value || locked.value) return
  const result = await run.complete([], strokes.value.length)
  if (!result) return
  completed.value = true
  const recap = [item.value.pinyin, item.value.meaning].filter(Boolean).join(' · ')
  emit('finished', { result, recap })
}
</script>
