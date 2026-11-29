<template>
  <footer class="public-footer">
    <div class="public-footer-inner">
      <p class="public-footer-bye">
        <span class="hanzi" lang="zh-CN">再见</span>
        <span>{{ t('shell.footerBye') }}</span>
      </p>

      <nav :aria-label="t('shell.footerNavigation')">
        <ul class="public-footer-links">
          <li v-for="link in links" :key="link.to">
            <RouterLink class="public-footer-link" :to="link.to">{{ link.label }}</RouterLink>
          </li>
        </ul>
      </nav>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import { routeTitle } from '@/router/pageTitle'

const { t } = useI18n()

/** A page is named as its own title names it (the browser tab and the page's h1), so a link says where it leads. */
const links = computed(() => [
  { label: t('shell.footerContact'), to: '/help#contact' },
  { label: routeTitle({ name: 'safety' }), to: '/safety' },
  { label: routeTitle({ name: 'terms' }), to: '/terms' },
  { label: routeTitle({ name: 'privacy' }), to: '/privacy' },
  { label: routeTitle({ name: 'responsible-ai' }), to: '/responsible-ai' },
])
</script>
