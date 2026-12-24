<template>
  <div class="practice-player">
    <div class="practice-trace">
      <div class="practice-trace-model">
        <p class="practice-trace-tiles" lang="zh-CN">
          <span v-for="(glyph, position) in glyphs" :key="position" class="hanzi-tile">{{ glyph }}</span>
        </p>
        <p class="practice-trace-word">
          <span v-if="item.pinyin">{{ item.pinyin }}</span>
          <template v-if="item.pinyin && item.meaning"> · </template>
          <span v-if="item.meaning">{{ item.meaning }}</span>
        </p>
        <p class="practice-counter" aria-live="polite" data-testid="stroke-count">
          {{
            byCharacter
              ? t('practice.characterStrokes', byCharacter, byCharacter.total)
              : t('practice.strokesOf', { drawn: strokes.length, total: required }, required)
          }}
        </p>
        <p class="field-hint tracing-keys" aria-hidden="true">{{ t('tracingPad.keyboard') }}</p>
      </div>

      <div class="practice-trace-board">
        <div class="practice-trace-pad" :class="{ 'is-scrollable': scrollable }" :style="padFrameStyle">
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

    <PracticeHint :hint="hint" type="TRACING" :report-context="hintReportContext(set, item)" />
    <p v-if="run.error.value" class="field-error" role="alert">{{ run.error.value }}</p>

    <div class="practice-footer">
      <div class="practice-footer-end">
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!ready || run.locked.value"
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
import { computed, shallowRef, watch } from 'vue'

import { practiceApi } from '@/api/learn'
import IconGlyph from '@/components/common/IconGlyph.vue'
import TracingPad from '@/components/learning/TracingPad.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyOtherTabs } from '@/composables/useProgressRefresh'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeSet } from '@/types/learn'
import { tracingGlyphs, type StrokePoint } from '@/utils/tracing'

import PracticeHint from './PracticeHint.vue'
import type { PracticeCompletion } from './practiceTypes'
import { usePracticeRun } from './usePracticeRun'
import { hintReportContext, useStuckHint } from './useStuckHint'

/**
 * Character tracing: the model (tile, pinyin and meaning, and the strokes drawn so far, as text) beside a 田字格 pad,
 * one square per character, with Undo and Clear. Draw every stroke by mouse or keyboard, then Done. Guided sets show
 * the faint glyph on the pad. An independent set reveals it when the learner opens the hint.
 */
const props = defineProps<{ set: PracticeSet }>()
const emit = defineEmits<{ finished: [completion: PracticeCompletion] }>()

const PAD_CELL = 300
const MIN_MULTI_CELL = 180

const { t } = useLocalMessages({ practice: practiceMessages })
const run = usePracticeRun(props.set, t)

// The server only keeps a traced set with its characters and at least one stroke, as one item.
const item = props.set.items[0]!
const glyphs = tracingGlyphs(item.hanzi!)
const characters = glyphs.join('')
const required = props.set.strokeCount!
const strokes = shallowRef<StrokePoint[][]>([])
defineExpose(run.navigation(() => strokes.value.length > 0))
const locked = computed(() => run.locked.value || run.unconfirmedCompletion.value)

// Leave long phrases scrollable instead of shrinking each writing cell.
const scrollable = glyphs.length > 2
const aspectRatio = String(glyphs.length)
const padFrameStyle = { maxWidth: `${glyphs.length * PAD_CELL}px`, aspectRatio: scrollable ? undefined : aspectRatio }
const canvasStyle = scrollable
  ? { minWidth: `${glyphs.length * MIN_MULTI_CELL}px`, aspectRatio, height: 'auto' }
  : undefined

/**
 * A word of several characters counts its strokes per character ("Character 1 of 2 · 0 of 4 strokes") when the set
 * says how many strokes each has: a stroke belongs to the square it starts in, and the character on the way is the
 * first one not finished yet. Without that the line counts the strokes of the whole word.
 */
const byCharacter = computed(() => {
  const counts = props.set.characterStrokes
  if (!counts || glyphs.length < 2 || counts.length !== glyphs.length) return null
  const cells = counts.map((total) => ({ total, drawn: 0 }))
  for (const [first] of strokes.value) {
    if (!first) continue
    const index = Math.min(cells.length - 1, Math.max(0, Math.floor(first.x / PAD_CELL)))
    cells[index]!.drawn++
  }
  const open = cells.findIndex(({ drawn, total }) => drawn < total)
  const at = open < 0 ? counts.length - 1 : open
  const { drawn, total } = cells[at]!
  return {
    complete: open < 0,
    character: at + 1,
    characters: counts.length,
    drawn: Math.min(drawn, total),
    total,
  }
})

const ready = computed(() => byCharacter.value?.complete ?? strokes.value.length >= required)

const hint = useStuckHint({
  itemKey: computed(() => `${props.set.id}:${item.key}`),
  open: computed(() => !run.busy.value && !ready.value),
  perSetBudget: false,
  load: () => practiceApi.hint('TRACING', props.set.id, item.key, props.set),
})

// A stroke is progress: the student is not stuck.
watch(() => strokes.value.length, hint.poke)
// Tracing is the only activity whose hints count before a graded answer.
watch(hint.used, (used) => {
  if (used) notifyOtherTabs('answers')
})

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
  if (!ready.value || run.locked.value) return
  const result = await run.complete([], strokes.value.length)
  if (!result) return
  const recap = [item.pinyin, item.meaning].filter(Boolean).join(' · ')
  emit('finished', { result, recap })
}
</script>
