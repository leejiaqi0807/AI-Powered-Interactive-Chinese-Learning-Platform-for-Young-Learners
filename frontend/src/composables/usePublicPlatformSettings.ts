import { computed, readonly, ref } from 'vue'

import { publicApi } from '@/api/services'
import { useResource } from '@/composables/useResource'
import { formatList } from '@/utils/format'

/**
 * What the privacy and responsible-AI pages may say about the AI providers. `unknown` until the public settings answer
 * (or when they cannot be loaded): only what is true for every provider may be said then. `off`: no AI text or photo
 * request can reach a provider. `on`: the providers that the working text and photo features send to (each feature is
 * configured on its own, so there can be several): `openai` is the OpenAI Responses API (store=false), `anthropic`
 * Anthropic's Claude API, and any other a text-only Chat Completions provider. Handwriting photos go only to the
 * handwriting check's provider (`handwritingProvider`). Pronunciation uses a separately configured speech service.
 */
export type PublicAiProviders = { kind: 'unknown' } | { kind: 'off' } | { kind: 'on'; providers: string[] }

/** Providers that can read a handwriting photo. */
const PHOTO_PROVIDERS = new Set(['openai', 'anthropic'])

/**
 * Xiaomei offers a typed exchange or a live call (when the server names a live video deployment: the composable's
 * `liveVideoDeploymentId`).
 */
export function canTalkWithXiaomei(textConversationAvailable: boolean, liveVideoDeploymentId: string | null): boolean {
  return textConversationAvailable || liveVideoDeploymentId !== null
}

/** The public settings, asked a second time when the first request fails (a network blip or a restarting server). */
async function loadPlatformSettings() {
  try {
    return await publicApi.platformSettings()
  } catch {
    return await publicApi.platformSettings()
  }
}

/**
 * The public platform settings (`GET /public/platform-settings`), loaded once the page is mounted: the AI providers in
 * use, the provider of handwriting photos and the Tavus deployment of the live call (null until loaded, or while live
 * video is off). `answered` turns true once the first load has succeeded or failed; `reload` asks again (a failed
 * reload keeps what was loaded before).
 */
export function usePublicPlatformSettings() {
  const answered = ref(false)
  const { data: settings, reload } = useResource(async () => {
    try {
      return await loadPlatformSettings()
    } finally {
      answered.value = true
    }
  })

  const aiProviders = computed<PublicAiProviders>(() => {
    const loaded = settings.value
    if (!loaded) return { kind: 'unknown' }
    const providers = [
      ...new Set((loaded.aiProviders ?? []).map((provider) => provider.trim().toLowerCase()).filter(Boolean)),
    ].sort()
    return providers.length ? { kind: 'on', providers } : { kind: 'off' }
  })

  const liveVideoDeploymentId = computed(() => settings.value?.liveVideoDeploymentId?.trim() || null)

  /** Where handwriting photos go while the handwriting check works (only a provider that reads photos), else null. */
  const handwritingProvider = computed(() => {
    const provider = settings.value?.handwritingProvider?.trim().toLowerCase()
    return provider && PHOTO_PROVIDERS.has(provider) ? provider : null
  })

  /** False only once the server says pronunciation checks are unavailable. */
  const pronunciationMayRun = computed(() => settings.value?.pronunciationAvailable !== false)

  return {
    settings: readonly(settings),
    answered: readonly(answered),
    reload,
    aiProviders,
    handwritingProvider,
    liveVideoDeploymentId,
    pronunciationMayRun,
  }
}

/**
 * Where the text features' requests go, for the disclosures: one provider by name, or several as "A, B or C" (each
 * feature uses one of them, never all), with `byFeature` true then.
 */
export function aiProviderTargets(
  providers: readonly string[],
  t: Translate,
  locale: string,
): { target: string; byFeature: boolean } {
  return {
    target: formatList(
      providers.map((provider) => aiProviderTarget(provider, t)),
      locale,
      'disjunction',
    ),
    byFeature: providers.length > 1,
  }
}

/** Localised display name of a named provider inside `aiDisclosureMessages`, or the configured identifier. */
function resolveAiProviderLabel(provider: string, t: Translate): string {
  if (provider === 'deepseek') return t('aiDisclosure.providerDeepseek')
  if (provider === 'anthropic') return t('aiDisclosure.providerAnthropic')
  return provider
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Where a provider's requests go ("the OpenAI Responses API"), with the `aiDisclosure` messages. */
export function aiProviderTarget(provider: string, t: Translate): string {
  if (provider === 'openai') return t('aiDisclosure.targetOpenAi')
  if (provider === 'anthropic') return t('aiDisclosure.targetAnthropic')
  if (provider === 'openai-compatible') return t('aiDisclosure.targetCompatible')
  return t('aiDisclosure.targetOther', { provider: resolveAiProviderLabel(provider, t) })
}

/** What a provider does with the requests (OpenAI's store=false, or its own terms). */
export function aiProviderPolicy(provider: string, t: Translate): string {
  if (provider === 'openai') return t('aiDisclosure.openAi')
  if (provider === 'openai-compatible') return t('aiDisclosure.otherCompatible')
  return t('aiDisclosure.other', { provider: resolveAiProviderLabel(provider, t) })
}
