<template>
  <article class="class-catalogue-card" :style="classCoverStyle(card.title)">
    <div class="class-catalogue-heading" :class="`tint-${nameTint(card.title)}`">
      <ClassAvatar :title="card.title" :size="40" />
      <span v-if="card.topicName" class="tag">{{ card.topicName }}</span>
    </div>
    <h3 class="class-catalogue-card-title">
      <RouterLink :to="to" class="class-catalogue-card-link">
        <CjkText :text="card.title" />
      </RouterLink>
    </h3>
    <p v-if="card.description" class="class-catalogue-card-description" data-testid="class-card-description">
      <CjkText :text="card.description" />
    </p>
    <p class="class-catalogue-card-meta"><IconGlyph name="learn" :size="15" />{{ meta }}</p>
  </article>
</template>

<script setup lang="ts">
import { classCoverStyle } from '@/utils/classCover'
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import IconGlyph from '@/components/common/IconGlyph.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { classCatalogueMessages } from '@/plugins/classCatalogueMessages'
import type { ClassCard } from '@/types/classes'
import { nameTint } from '@/utils/nameTint'

import ClassAvatar from './ClassAvatar.vue'

const props = defineProps<{ card: ClassCard; to: RouteLocationRaw }>()

const { t } = useLocalMessages({ classCatalogue: classCatalogueMessages })

const meta = computed(() => {
  const unit = props.card.bestAfterUnit
  return [
    t('classCatalogue.lessons', props.card.lessonCount),
    unit ? t('classCatalogue.bestAfterInline', { unit }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>
