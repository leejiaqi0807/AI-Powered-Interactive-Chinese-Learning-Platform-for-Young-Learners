<template>
  <ol class="home-timeline" :aria-label="label">
    <li v-for="item in items" :key="item.key" class="home-timeline-item">
      <span class="home-timeline-when">{{ item.when }}</span>
      <span class="home-timeline-node" aria-hidden="true" />
      <div class="home-timeline-body">
        <p class="home-timeline-title">{{ item.title }}</p>
        <p class="type-caption">{{ item.meta }}</p>
        <RouterLink class="btn btn-secondary btn-sm" :to="item.action.to">{{ item.action.label }}</RouterLink>
      </div>
    </li>
  </ol>
</template>

<script setup lang="ts">
import { RouterLink } from 'vue-router'

import type { TimelineItem } from './timelineItems'

defineProps<{ items: readonly TimelineItem[]; label: string }>()
</script>
