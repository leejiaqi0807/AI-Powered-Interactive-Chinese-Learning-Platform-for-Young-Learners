<template>
  <header class="class-activity-heading">
    <p class="page-eyebrow">{{ typeLabel }}</p>
    <h1 class="focus-title"><CjkText :text="title" /></h1>
    <strong v-if="position" class="class-player-count" aria-live="polite" :data-testid="positionTestId">{{
      position
    }}</strong>
    <div class="class-focus-sub"><slot /></div>
  </header>
</template>
<script setup lang="ts">
import CjkText from '@/components/learning/CjkText.vue'
defineProps<{ title: string; typeLabel: string; position?: string; positionTestId?: string }>()
</script>
