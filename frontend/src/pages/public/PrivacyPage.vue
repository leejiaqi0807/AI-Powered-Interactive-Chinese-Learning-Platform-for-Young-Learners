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
import {
  aiProviderPolicy,
  aiProviderTarget,
  aiProviderTargets,
  usePublicPlatformSettings,
} from '@/composables/usePublicPlatformSettings'
import { aiDisclosureMessages } from '@/plugins/aiDisclosureMessages'
import { legalMessages } from '@/plugins/legalMessages'

const { t, locale } = useLocalMessages({ legal: legalMessages, aiDisclosure: aiDisclosureMessages })
const { aiProviders, handwritingProvider, liveVideoDeploymentId, pronunciationMayRun } = usePublicPlatformSettings()

/** The day this notice last changed. */
const UPDATED = '2026-12-14'

/** `ai-provider` says what really leaves the server, by the providers the server reports (aiParagraphs). */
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

/**
 * Where requests go (several providers: one of them depending on the feature; handwriting photos only to the
 * handwriting check's provider), then what each does with requests (OpenAI-specific handling only for OpenAI); nothing
 * certain before the server has answered.
 */
const aiCopy = computed<string[]>(() => {
  const ai = aiProviders.value
  if (ai.kind === 'off') return [t('aiDisclosure.off')]
  if (ai.kind === 'unknown') return [t('legal.privacy.aiUnknown')]
  const photo = handwritingProvider.value
  const { target, byFeature } = aiProviderTargets(ai.providers, t, locale.value)
  const sent =
    !byFeature && photo === ai.providers[0]
      ? [t('legal.privacy.aiSent', { target })]
      : [
          t(byFeature ? 'legal.privacy.aiSentByFeature' : 'legal.privacy.aiSentText', { target }),
          ...(photo ? [t('legal.privacy.aiSentPhoto', { target: aiProviderTarget(photo, t) })] : []),
        ]
  return [...sent, ...ai.providers.map((provider) => aiProviderPolicy(provider, t))]
})

/** Pronunciation scoring and live calls have their own providers and can work without the text service. */
const aiParagraphs = computed(() => [
  ...aiCopy.value,
  ...(pronunciationMayRun.value ? [t('aiDisclosure.pronunciation')] : []),
  ...(liveVideoDeploymentId.value ? [t('aiDisclosure.liveVideo')] : []),
  ...(aiProviders.value.kind === 'off' ? [] : [t('legal.privacy.aiXiaomei')]),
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
