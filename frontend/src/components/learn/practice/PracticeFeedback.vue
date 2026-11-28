<template>
  <div
    :id="id"
    class="practice-feedback"
    :class="correct ? 'is-correct' : 'is-wrong'"
    role="status"
    aria-live="polite"
    data-testid="check-bar"
  >
    <IconGlyph class="practice-feedback-icon" :name="correct ? 'correct' : 'incorrect'" :size="18" />
    <div class="practice-feedback-copy">
      <p>
        <strong class="practice-feedback-title">{{ title }}</strong>
        <slot />
      </p>
      <p v-if="note" class="practice-feedback-note"><CjkText :text="note" /></p>
    </div>
  </div>
</template>

<script setup lang="ts">
import IconGlyph from '@/components/common/IconGlyph.vue'
import CjkText from '@/components/learning/CjkText.vue'

/** Shows the answer check. The completion receipt supplies the reward on the result screen. */
withDefaults(defineProps<{ id?: string; correct: boolean; title: string; note?: string }>(), {
  id: undefined,
  note: '',
})
</script>
