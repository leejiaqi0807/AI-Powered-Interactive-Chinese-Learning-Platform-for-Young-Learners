<template>
  <header class="focus-topbar">
    <button
      type="button"
      class="btn btn-ghost btn-icon"
      :aria-label="closeLabel"
      :title="closeLabel"
      :disabled="closeDisabled"
      data-testid="focus-close"
      @click="emit('close')"
    >
      <IconGlyph name="close" :size="22" />
    </button>
    <div v-if="progress !== null" class="focus-topbar-progress">
      <ProgressBar class="is-lg" :progress="progress" :label="progressLabel || label" />
      <span class="focus-progress-value" aria-hidden="true">{{ formatPercent(progress, {}, locale) }}</span>
    </div>
    <span v-else aria-hidden="true" />
    <span class="focus-topbar-label" :title="label">{{ label }}</span>
  </header>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'
import { formatPercent } from '@/utils/format'

/**
 * The one top bar of focus-mode learning tasks (lesson player, mistakes review, setup, class activities, lesson
 * quiz): close, a progress bar and a short label. The page decides what close does (usually a "Leave?" dialog).
 */
interface Props {
  /** Short location label, e.g. "Mistakes review · 1 of 6". */
  label: string
  /** Accessible name of the close button, e.g. "Leave the lesson". */
  closeLabel: string
  closeDisabled?: boolean
  /** 0–100, or null for no bar. */
  progress?: number | null
  progressLabel?: string
}

withDefaults(defineProps<Props>(), { progress: null, progressLabel: '' })

const { locale } = useI18n({ useScope: 'global' })
const emit = defineEmits<{
  close: []
}>()
</script>
