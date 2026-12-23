<template>
  <ul v-if="badges.length" class="new-badges" data-testid="new-badges">
    <li v-for="badge in badges" :key="badge">
      <IconGlyph :name="BADGES[badge].icon" :size="16" />
      {{ t('badges.newBadge', { badge: t(BADGES[badge].nameKey) }) }}
    </li>
  </ul>
</template>

<script setup lang="ts">
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import type { BadgeKey } from '@/types/learn'
import { BADGES } from '@/utils/learnBadges'

/** The badges a finished lesson, practice set or Revision session has just earned. */
defineProps<{ badges: readonly BadgeKey[] }>()

const { t } = useLocalMessages({ badges: learnBadgeMessages })
</script>

<style scoped>
.new-badges {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2) var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}

.new-badges li {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  font-size: var(--type-label-size);
  font-weight: var(--font-weight-strong);
}

.new-badges .icon-glyph {
  color: var(--text-brand);
}
</style>
