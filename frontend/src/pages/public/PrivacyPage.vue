<template>
  <LegalDocument class="document-privacy" :title="t('legal.privacy.title')" :sections="sections" :updated="UPDATED">
    <template #privacy-contact>
      <I18nT keypath="legal.privacy.contactCopy" :i18n="sentenceScope">
        <template #link>
          <RouterLink to="/help#contact">{{ t('legal.privacy.contactLink') }}</RouterLink>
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
import {
  configuredTavusDeploymentId,
  resolveAiProviderLabel,
  usePublicPlatformSettings,
} from '@/composables/usePublicPlatformSettings'
import { aiDisclosureMessages } from '@/plugins/aiDisclosureMessages'
import { legalMessages } from '@/plugins/legalMessages'

const i18n = useLocalMessages({ legal: legalMessages, aiDisclosure: aiDisclosureMessages })
const { t } = i18n
const sentenceScope = i18n as unknown as Composer
const { aiProvider } = usePublicPlatformSettings()
const hasLiveVideo = Boolean(configuredTavusDeploymentId())

/** The day this notice last changed. */
const UPDATED = '2026-11-19'

/** `ai-provider` says what really leaves the server, by the provider the server reports (aiParagraphs). */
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

/** OpenAI-specific handling only for OpenAI; nothing certain before the server has answered. */
const aiCopy = computed(() => {
  const ai = aiProvider.value
  switch (ai.kind) {
    case 'openai':
      return t('legal.privacy.aiOpenAi')
    case 'other':
      return t('legal.privacy.aiOther', { provider: resolveAiProviderLabel(ai.provider, t) })
    case 'off':
      return t('aiDisclosure.off')
    default:
      return t('legal.privacy.aiUnknown')
  }
})

/** Pronunciation scoring and configured live calls have their own providers and can work without the text service. */
const aiParagraphs = computed(() => [
  aiCopy.value,
  t('aiDisclosure.pronunciation'),
  ...(hasLiveVideo ? [t('aiDisclosure.liveVideo')] : []),
  ...(aiProvider.value.kind === 'off' ? [] : [t('legal.privacy.aiXiaomei')]),
])

const sections = computed<LegalSection[]>(() =>
  SECTIONS.map(({ id, key }) => ({
    id,
    title: t(`legal.privacy.${key}Title`),
    paragraphs:
      key === 'ai'
        ? aiParagraphs.value
        : key === 'contact'
          ? [{ slot: 'privacy-contact' }]
          : [t(`legal.privacy.${key}Copy`)],
  })),
)
</script>
