<template>
  <div
    :id="id"
    class="practice-feedback"
    :class="skipped ? 'is-skipped' : correct ? 'is-correct' : 'is-wrong'"
    role="status"
    aria-live="polite"
    data-testid="check-bar"
  >
    <span class="practice-feedback-icon">
      <IconGlyph :name="skipped ? 'arrowRight' : correct ? 'check' : 'close'" :size="18" />
    </span>
    <div class="practice-feedback-copy">
      <strong class="practice-feedback-title">{{ title }}</strong>
      <p v-if="$slots.default" class="practice-feedback-answer"><slot /></p>
      <p v-if="note" class="practice-feedback-note"><CjkText :text="note" /></p>
    </div>
  </div>
</template>

<script setup lang="ts">
import IconGlyph from '@/components/common/IconGlyph.vue'
import CjkText from '@/components/learning/CjkText.vue'

/** Shows the answer check. The completion receipt supplies the reward on the result screen. */
withDefaults(defineProps<{ id?: string; correct: boolean; title: string; note?: string; skipped?: boolean }>(), {
  id: undefined,
  note: '',
})
</script>
