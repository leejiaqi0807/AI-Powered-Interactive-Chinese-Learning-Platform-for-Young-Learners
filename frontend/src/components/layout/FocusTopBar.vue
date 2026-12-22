<template>
  <header class="focus-topbar">
    <button
      type="button"
      class="btn btn-ghost"
      :class="{ 'btn-icon': !closeText }"
      :aria-label="closeText ? undefined : closeLabel"
      :title="closeText ? undefined : closeLabel"
      :disabled="closeDisabled"
      data-testid="focus-close"
      @click="emit('close')"
    >
      <IconGlyph name="close" :size="closeText ? 18 : 22" />
      {{ closeText }}
    </button>
    <div v-if="progress !== null" class="focus-topbar-progress">
      <ProgressBar class="is-lg" :progress="progress" :label="progressLabel || label" />
    </div>
    <span v-else aria-hidden="true" />
    <span class="focus-topbar-label">{{ label }}</span>
  </header>
</template>

<script setup lang="ts">
import IconGlyph from '@/components/common/IconGlyph.vue'
import ProgressBar from '@/components/common/ProgressBar.vue'

/**
 * The one top bar of focus-mode learning tasks (lesson player, Revision, setup, class activities, lesson
 * quiz): close, a progress bar and a short label. The page decides what close does (usually a "Leave?" dialog).
 */
interface Props {
  /** Short location label, e.g. "Revision · 1 of 6". */
  label: string
  /** Accessible name and tooltip when only the icon is shown. */
  closeLabel: string
  /** Visible action next to the ×, also used as the button's accessible name. */
  closeText?: string
  closeDisabled?: boolean
  /** 0–100, or null for no bar. */
  progress?: number | null
  progressLabel?: string
}

withDefaults(defineProps<Props>(), { closeText: '', progress: null, progressLabel: '' })

const emit = defineEmits<{
  close: []
}>()
</script>
