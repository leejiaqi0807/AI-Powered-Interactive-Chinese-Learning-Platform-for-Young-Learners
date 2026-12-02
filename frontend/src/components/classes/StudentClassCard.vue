<template>
  <article
    class="student-classes-card"
    :style="classCoverStyle(summary.title)"
    :class="{ 'is-featured': featured, 'is-archived': archived }"
    :aria-labelledby="`study-class-${summary.id}`"
  >
    <div v-if="featured" class="student-classes-coverline">
      <ClassAvatar :title="summary.title" :size="48" />
      <slot name="badge" />
    </div>
    <img v-else-if="archived" class="student-classes-cover" :src="notebookCover" alt="" width="178" height="150" />
    <div
      v-else
      class="student-classes-cover student-classes-book"
      :class="`tint-${nameTint(summary.title)}`"
      aria-hidden="true"
    >
      <ClassAvatar :title="summary.title" :size="48" />
    </div>

    <div class="student-classes-copy">
      <div class="student-classes-head">
        <h2 :id="`study-class-${summary.id}`" class="student-classes-title"><CjkText :text="summary.title" /></h2>
        <slot v-if="!featured" name="badge" />
      </div>
      <p v-if="!archived && summary.description" class="student-classes-description">
        <CjkText :text="summary.description" />
      </p>
      <slot />
    </div>
    <div class="student-classes-actions"><slot name="actions" /></div>
  </article>
</template>

<script setup lang="ts">
import { classCoverStyle } from '@/utils/classCover'
import notebookCover from '@/assets/class-notebook.webp'
import ClassAvatar from '@/components/classes/ClassAvatar.vue'
import CjkText from '@/components/learning/CjkText.vue'
import type { ClassCard } from '@/types/classes'
import { nameTint } from '@/utils/nameTint'

defineProps<{ summary: ClassCard; featured?: boolean; archived?: boolean }>()
</script>
