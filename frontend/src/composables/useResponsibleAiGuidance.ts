import { computed, toValue, type MaybeRefOrGetter } from 'vue'

import type { LegalSection } from '@/components/public/LegalDocument.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { aiDisclosureMessages, aiDisclosureParagraphs } from '@/plugins/aiDisclosureMessages'
import { aiSafetyMessages, shownAiNotice } from '@/plugins/aiSafetyMessages'
import { responsibleAiMessages } from '@/plugins/responsibleAiMessages'

/** The day the guidance last changed (`yyyy-MM-dd`), shown under the title of the public page. */
export const RESPONSIBLE_AI_UPDATED = '2026-12-23'

const BUNDLES = {
  responsibleAi: responsibleAiMessages,
  aiDisclosure: aiDisclosureMessages,
  aiSafety: aiSafetyMessages,
}

/**
 * The public /responsible-ai page and the learner's AI Helper drawer share these seven sections.
 * The data section names every AI provider reported by the server (each AI feature can use its own). Call this in a
 * component's setup to load the public platform settings on mount. Live video is disclosed when `hasLiveVideo` says so,
 * or (when it is undefined) when the server names a live video deployment.
 *
 * Its messages live in their own (isolated) i18n scope, so the component that shows the guidance can keep its own
 * `useLocalMessages` (vue-i18n keeps one local scope per component).
 */
export function useResponsibleAiGuidance(hasLiveVideo?: MaybeRefOrGetter<boolean | undefined>) {
  const { t, locale } = useLocalMessages(BUNDLES, 'isolated')
  const { settings } = usePublicPlatformSettings()

  /** The notice learners really see with every AI answer, by the same rule as the AI Helper (see `shownAiNotice`). */
  const shownNotice = computed(() => shownAiNotice(settings.value?.aiDisclaimerText, t))

  const title = computed(() => t('responsibleAi.title'))

  const sections = computed<LegalSection[]>(() => [
    { id: 'responsible-ai-role', title: t('responsibleAi.roleTitle'), paragraphs: [t('responsibleAi.roleCopy')] },
    {
      id: 'responsible-ai-limits',
      title: t('responsibleAi.limitsTitle'),
      note: { label: t('responsibleAi.disclaimerLabel'), text: shownNotice.value },
      paragraphs: [t('responsibleAi.limitsCopy')],
    },
    { id: 'responsible-ai-bounds', title: t('responsibleAi.boundsTitle'), paragraphs: [t('responsibleAi.boundsCopy')] },
    { id: 'responsible-ai-voice', title: t('responsibleAi.voiceTitle'), paragraphs: [t('responsibleAi.voiceCopy')] },
    {
      id: 'responsible-ai-data',
      title: t('responsibleAi.dataTitle'),
      paragraphs: aiDisclosureParagraphs('guidance', settings.value, t, locale.value, toValue(hasLiveVideo)),
    },
    {
      id: 'responsible-ai-safety',
      title: t('responsibleAi.safetyTitle'),
      paragraphs: [
        t('responsibleAi.safetyCopy'),
        ...((toValue(hasLiveVideo) ?? Boolean(settings.value?.liveVideoDeploymentId))
          ? [t('responsibleAi.safetyLiveCalls')]
          : []),
      ],
    },
    { id: 'responsible-ai-report', title: t('responsibleAi.reportTitle'), paragraphs: [t('responsibleAi.reportCopy')] },
  ])

  return { title, sections }
}
