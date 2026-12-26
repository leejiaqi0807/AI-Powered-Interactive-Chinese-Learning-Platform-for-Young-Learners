<template>
  <ul v-if="memory.length" ref="list" class="row-list">
    <li v-for="(note, index) in memory" :key="note.id" data-testid="ai-memory-note">
      <span class="row-list-copy">{{ noteText(note) }}</span>
      <span class="row-list-actions">
        <button
          class="btn btn-secondary btn-sm"
          type="button"
          :aria-label="t('aiHelper.memoryForgetLabel', { note: noteText(note) })"
          @click="forget(note, index)"
        >
          {{ t('aiHelper.memoryForget') }}
        </button>
      </span>
    </li>
  </ul>
  <p v-else ref="emptyText" class="field-hint" tabindex="-1">{{ t('aiHelper.memoryEmpty') }}</p>
  <p v-if="error" class="field-error" role="alert">{{ error }}</p>
  <p class="field-hint">{{ t('aiHelper.memoryFootnote') }}</p>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue'

import { goalTitle } from '@/components/plan/planFormat'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { aiTalkBundle } from '@/plugins/aiTalkMessages'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import type { XiaomeiMemoryNote } from '@/types/ai'

/** What Xiaomei remembers, each note with "Forget": in Talk's rail at any time and in the summary of a chat. */
defineProps<{
  memory: readonly XiaomeiMemoryNote[]
  /** Why the last "Forget" or its Undo did not work. */
  error: string | null
}>()
const emit = defineEmits<{ forget: [note: XiaomeiMemoryNote] }>()

const { t } = useLocalMessages({ aiHelper: aiTalkBundle, plan: planSummaryMessages })
const list = ref<HTMLElement | null>(null)
const emptyText = ref<HTMLElement | null>(null)

/** A note as the learner reads it: the plan's goal named as on the plan pages, "(your plan)" after it. */
function noteText(note: XiaomeiMemoryNote): string {
  if (!note.planReason) return note.text ?? ''
  return t('aiHelper.memoryPlanNote', { goal: goalTitle(t, note.text, note.planReason) })
}

/** The forgotten note takes its button along: the focus goes on to the note in its place. */
function forget(note: XiaomeiMemoryNote, index: number): void {
  emit('forget', note)
  void nextTick(() => {
    const remaining = list.value?.querySelectorAll<HTMLButtonElement>('button') ?? []
    const next = remaining[Math.min(index, remaining.length - 1)] ?? emptyText.value
    next?.focus({ preventScroll: true })
  })
}
</script>
