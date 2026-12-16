<template>
  <LegalDocument :title="t('legal.privacy.title')" :sections="sections" :updated="UPDATED">
    <template #privacy-contact>
      <I18nT keypath="legal.privacy.contactCopy">
        <template #link>
          <RouterLink to="/help#contact">{{ t('legal.privacy.contactLink') }}</RouterLink>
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
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { aiDisclosureMessages, aiDisclosureParagraphs } from '@/plugins/aiDisclosureMessages'
import { legalMessages } from '@/plugins/legalMessages'

const { t, locale } = useLocalMessages({ legal: legalMessages, aiDisclosure: aiDisclosureMessages })
const { settings } = usePublicPlatformSettings()

/** The day this notice last changed. */
const UPDATED = '2026-12-17'

/** `ai-provider` says what really leaves the server, by the providers the server reports. */
const SECTIONS = [
  { id: 'privacy-data', key: 'data' },
  { id: 'privacy-purpose', key: 'purpose' },
  { id: 'ai-provider', key: 'ai' },
  { id: 'privacy-minimisation', key: 'minimisation' },
  { id: 'privacy-retention', key: 'retention' },
  { id: 'privacy-rights', key: 'rights' },
  { id: 'privacy-law', key: 'law' },
  { id: 'privacy-third-parties', key: 'thirdParties' },
  { id: 'privacy-contact', key: 'contact' },
] as const

const sections = computed<LegalSection[]>(() =>
  SECTIONS.map(({ id, key }) => ({
    id,
    title: t(`legal.privacy.${key}Title`),
    paragraphs:
      key === 'ai'
        ? aiDisclosureParagraphs('privacy', settings.value, t, locale.value)
        : key === 'contact'
          ? [{ slot: 'privacy-contact' }]
          : [t(`legal.privacy.${key}Copy`)],
  })),
)
</script>
