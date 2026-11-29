<template>
  <RouterLink :to="to" class="brand">
    <img class="brand-mark" :src="brandMarkUrl" alt="" width="32" height="32" />
    <div class="brand-copy">
      <p class="brand-title">Mandarin<span class="accent">Spark</span></p>
      <p v-if="$slots.subtitle" class="brand-subtitle"><slot name="subtitle" /></p>
    </div>
  </RouterLink>
</template>

<script setup lang="ts">
import { RouterLink } from 'vue-router'

const brandMarkUrl = `${import.meta.env.BASE_URL}favicon.svg?v=starbook`

/** The brand links home: the public landing page, or the role's home in the sidebar. */
defineProps<{ to: string }>()
</script>
