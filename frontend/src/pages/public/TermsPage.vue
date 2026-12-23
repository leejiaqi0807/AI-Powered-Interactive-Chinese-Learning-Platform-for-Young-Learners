<template>
  <LegalDocument :title="t('legal.terms.title')" :sections="sections" :updated="UPDATED">
    <template #terms-support>
      <I18nT keypath="legal.terms.supportCopy">
        <template #link>
          <RouterLink to="/help#contact">{{ t('legal.terms.supportLink') }}</RouterLink>
        </template>
      </I18nT>
    </template>
  </LegalDocument>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { I18nT } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import LegalDocument, { type LegalSection } from '@/components/public/LegalDocument.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { legalMessages } from '@/plugins/legalMessages'

const { t } = useLocalMessages({ legal: legalMessages })

/** The day these terms last changed. */
const UPDATED = '2026-11-28'

const SECTIONS = ['accounts', 'learning', 'free', 'safety', 'support'] as const

const sections = computed<LegalSection[]>(() =>
  SECTIONS.map((key) => ({
    id: `terms-${key}`,
    title: t(`legal.terms.${key}Title`),
    paragraphs: key === 'support' ? [{ slot: 'terms-support' }] : [t(`legal.terms.${key}Copy`)],
  })),
)
</script>
