<template>
  <footer ref="footer" class="focus-footer" :class="tone ? `is-${tone}` : undefined">
    <div class="focus-footer-inner" :class="{ 'has-middle': $slots.middle }">
      <div class="focus-footer-start"><slot name="start" /></div>
      <div v-if="$slots.middle" class="focus-footer-middle"><slot name="middle" /></div>
      <p v-else-if="$slots.default" class="focus-footer-note"><slot /></p>
      <span v-else aria-hidden="true" />
      <div class="focus-footer-end"><slot name="end" /></div>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

/**
 * The footer of every focus flow (setup, level check, lesson player, review, class activity and quiz): a rule, then a
 * split row of large buttons, [Back / Skip] in `start` and [Continue / Check] in `end`, with an optional short note in
 * the middle. `middle` takes a block instead of the note (the hint of a lesson question: it appears here, so the
 * question above never moves). `tone` turns the footer into the result band shown after an answer or at the end of an
 * activity.
 */
defineProps<{ tone?: 'correct' | 'wrong' | 'done' | null }>()

// The last answer must scroll clear of a wrapped explanation, a retry message or an expanded hint.
// The document's scroll padding and the focus page's bottom space use the same measured height.
const footer = useTemplateRef('footer')
let observer: ResizeObserver | undefined
onMounted(() => {
  if (!footer.value || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(([entry]) => {
    if (!entry || !entry.target.isConnected) return
    document.documentElement.style.setProperty(
      '--focus-footer-clearance',
      `${entry.target.getBoundingClientRect().height}px`,
    )
  })
  observer.observe(footer.value, { box: 'border-box' })
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.documentElement.style.removeProperty('--focus-footer-clearance')
})
</script>
