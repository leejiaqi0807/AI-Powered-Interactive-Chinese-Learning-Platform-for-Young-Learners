<template>
  <div class="page-stack" data-testid="home-loading">
    <p class="sr-only" role="status">{{ t('studentHome.loading') }}</p>
    <div class="panel home-strip" aria-hidden="true">
      <span class="skeleton home-skeleton-icon" />
      <div class="home-strip-progress">
        <span class="skeleton skeleton-line is-short" />
        <span class="skeleton skeleton-line" />
      </div>
      <span class="skeleton home-skeleton-bar" />
      <span class="skeleton home-skeleton-button" />
    </div>
    <div class="home-desk" aria-hidden="true">
      <div class="panel home-next">
        <div class="home-next-body is-loading">
          <span class="skeleton skeleton-line is-short" />
          <span class="skeleton home-skeleton-title" />
          <span class="skeleton home-skeleton-steps" />
          <span class="skeleton home-skeleton-action" />
        </div>
        <!-- The practice paper is there from the start, with an empty square for the lesson's character. -->
        <div class="home-next-show"><span class="hanzi-tile home-next-tile" /></div>
      </div>
      <div class="panel home-rail">
        <span class="skeleton home-skeleton-heading" />
        <span class="skeleton home-skeleton-bar" />
        <div v-for="row in 2" :key="row" class="home-strip-progress">
          <span class="skeleton skeleton-line is-short" />
          <span class="skeleton skeleton-line" />
          <span class="skeleton home-skeleton-button" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useLocalMessages } from '@/composables/useLocalMessages'
import { studentHomeMessages } from '@/plugins/studentHomeMessages'

/** Home while today is read: the goal strip, the next lesson and the rail in outline, so nothing jumps when it arrives. */
const { t } = useLocalMessages({ studentHome: studentHomeMessages })
</script>
