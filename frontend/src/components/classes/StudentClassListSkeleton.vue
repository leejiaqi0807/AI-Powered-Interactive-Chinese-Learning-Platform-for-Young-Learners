<template>
  <div class="student-classes-list" aria-busy="true">
    <span class="sr-only" role="status">{{ label }}</span>
    <div
      v-for="row in 2"
      :key="row"
      class="student-classes-card is-skeleton"
      :class="{ 'is-featured': row === 1 }"
      aria-hidden="true"
    >
      <span class="skeleton" :class="row === 1 ? 'student-classes-skeleton-avatar' : 'student-classes-cover'" />
      <div class="student-classes-copy">
        <span class="skeleton skeleton-line student-classes-skeleton-title" />
        <span class="skeleton skeleton-line" />
      </div>
      <div class="student-classes-actions">
        <span class="skeleton student-classes-skeleton-button" />
        <span class="skeleton student-classes-skeleton-button" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ label: string }>()
</script>
