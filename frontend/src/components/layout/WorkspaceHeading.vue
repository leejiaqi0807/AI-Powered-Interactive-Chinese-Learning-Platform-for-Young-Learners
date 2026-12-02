<template>
  <header class="workspace-heading">
    <span class="workspace-heading-icon" aria-hidden="true"><IconGlyph :name="icon" :size="26" /></span>
    <div class="workspace-heading-copy">
      <h1>{{ title }}</h1>
      <p v-if="description">{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="workspace-heading-actions"><slot name="actions" /></div>
  </header>
</template>

<script setup lang="ts">
import IconGlyph, { type IconName } from '@/components/common/IconGlyph.vue'

defineProps<{ title: string; icon: IconName; description?: string }>()
</script>
