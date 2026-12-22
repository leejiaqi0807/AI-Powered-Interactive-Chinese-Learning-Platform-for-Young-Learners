<template>
  <header class="recovery-intro">
    <span class="recovery-lock" aria-hidden="true"><IconGlyph :name="icon" :size="24" /></span>
    <h1 class="auth-title">{{ title }}</h1>
    <slot />
  </header>
</template>

<script setup lang="ts">
import IconGlyph, { type IconName } from '@/components/common/IconGlyph.vue'

/** The top of a forgotten-password, reset or invite form: its mark, the page's h1 and a line of explanation. */
withDefaults(defineProps<{ title: string; icon?: IconName }>(), { icon: 'lock' })
</script>
