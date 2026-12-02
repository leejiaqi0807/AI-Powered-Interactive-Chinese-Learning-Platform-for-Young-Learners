<template>
  <LegalDocument class="document-ai" :title="title" :sections="sections" :updated="RESPONSIBLE_AI_UPDATED">
    <template #meta>
      <a class="btn btn-secondary" href="#responsible-ai-limits"
        ><IconGlyph name="shield" :size="16" />{{
          sections.find((section) => section.id === 'responsible-ai-limits')?.title
        }}</a
      >
    </template>
  </LegalDocument>
</template>

<script setup lang="ts">
import IconGlyph from '@/components/common/IconGlyph.vue'
import LegalDocument from '@/components/public/LegalDocument.vue'
import { RESPONSIBLE_AI_UPDATED, useResponsibleAiGuidance } from '@/composables/useResponsibleAiGuidance'

const { title, sections } = useResponsibleAiGuidance()
</script>
