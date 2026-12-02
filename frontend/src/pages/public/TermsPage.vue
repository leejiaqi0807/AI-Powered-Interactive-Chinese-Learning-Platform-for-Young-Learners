<template>
  <LegalDocument class="document-terms" :title="t('legal.terms.title')" :sections="sections" :updated="UPDATED">
    <template #terms-support>
      <I18nT keypath="legal.terms.supportCopy" :i18n="sentenceScope">
        <template #link>
          <RouterLink to="/help#contact">{{ t('legal.terms.supportLink') }}</RouterLink>
        </template>
      </I18nT>
    </template>
  </LegalDocument>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { I18nT, type Composer } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import LegalDocument, { type LegalSection } from '@/components/public/LegalDocument.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { legalMessages } from '@/plugins/legalMessages'

const i18n = useLocalMessages({ legal: legalMessages })
const { t } = i18n
const sentenceScope = i18n as unknown as Composer

/** The day these terms last changed. */
const UPDATED = '2026-05-01'

const SECTIONS = ['accounts', 'learning', 'free', 'safety', 'support'] as const

const sections = computed<LegalSection[]>(() =>
  SECTIONS.map((key) => ({
    id: `terms-${key}`,
    title: t(`legal.terms.${key}Title`),
    paragraphs: key === 'support' ? [{ slot: 'terms-support' }] : [t(`legal.terms.${key}Copy`)],
  })),
)
</script>
