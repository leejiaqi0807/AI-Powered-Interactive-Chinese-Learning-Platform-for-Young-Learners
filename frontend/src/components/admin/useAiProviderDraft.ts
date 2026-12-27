import { computed, reactive, watch } from 'vue'

import { appLocale, type Translate } from '@/plugins/i18n'
import {
  AI_PHOTO_PROVIDERS,
  AI_TEXT_PROVIDERS,
  type AdminAiFeatureConfig,
  type AdminAiFeatureUpdate,
  type AiProviderSource,
} from '@/types/ai'
import { BASE_URL_TOO_LONG, INVALID_SECRET_ID } from '@/utils/serverMessageRows/ai'
import { localizeServerMessage } from '@/utils/serverMessages'
import { parseWebUrl } from '@/utils/webUrl'

const MAX_URL_LENGTH = 500
const MAX_MODEL_LENGTH = 120
const MAX_SECRET_ID_LENGTH = 200
export const MAX_KEY_LENGTH = 400

/** Providers without a default model (the model name is required). */
const MODEL_REQUIRED = new Set(['deepseek', 'openai-compatible'])
/** Each provider's own endpoint, used when the base URL is empty (as the server does; openai-compatible has none). */
const DEFAULT_BASE_URLS: Readonly<Record<string, string>> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  deepseek: 'https://api.deepseek.com',
}
/** The effort a new Anthropic card starts with: the server default's (`AI_EFFORT`, low). */
const DEFAULT_ANTHROPIC_EFFORT = 'low'
const PRINTABLE_TOKEN = /^[\x21-\x7E]+$/
const DEPLOYMENT_PATTERN = /^[A-Za-z0-9_-]{1,100}$/
const APP_ID_PATTERN = /^\d{1,20}$/
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export const FIELD_ORDER = [
  'provider',
  'modelName',
  'apiBaseUrl',
  'effort',
  'apiKey',
  'secretId',
  'appId',
  'secretKey',
  'deploymentId',
] as const satisfies readonly (keyof AdminAiFeatureUpdate)[]
export type FieldName = (typeof FIELD_ORDER)[number]
type Draft = { source: AiProviderSource } & Record<FieldName, string>

function draftFrom(config: AdminAiFeatureConfig): Draft {
  return {
    source: config.source,
    provider: config.provider ?? '',
    apiBaseUrl: config.apiBaseUrl ?? '',
    modelName: config.modelName ?? '',
    effort: config.effort ?? '',
    apiKey: '',
    secretId: config.secretId ?? '',
    secretKey: '',
    appId: config.appId ?? '',
    deploymentId: config.deploymentId ?? '',
  }
}

/** Where a key is really sent: the base URL (no trailing slash), or the provider's own endpoint when it is empty. */
function effectiveBaseUrl(provider: string, url: string): string {
  return url.trim().replace(/\/+$/, '') || DEFAULT_BASE_URLS[provider] || ''
}

function isAllowedBaseUrl(value: string): boolean {
  // Even an empty query or fragment is rejected by the server.
  if (/[?#]/.test(value)) return false
  const url = parseWebUrl(value)
  return !!url && (url.protocol === 'https:' || LOOPBACK_HOSTS.has(url.hostname))
}

const trimmedOrNull = (value: string) => value.trim() || null

/** The editable values and validation rules for one feature. The card owns requests, conflicts and focus. */
export function useAiProviderDraft(props: { readonly config: AdminAiFeatureConfig }, t: Translate) {
  const draft = reactive(draftFrom(props.config))
  const textLike = computed(() => props.config.kind === 'TEXT' || props.config.kind === 'IMAGE')
  const providerOptions = computed<readonly string[]>(() =>
    props.config.kind === 'IMAGE' ? AI_PHOTO_PROVIDERS : AI_TEXT_PROVIDERS,
  )
  const modelRequired = computed(() => MODEL_REQUIRED.has(draft.provider))
  const baseUrlRequired = computed(() => draft.provider === 'openai-compatible')

  const inputFields = computed(() => {
    if (props.config.kind === 'VIDEO') {
      return [
        {
          key: 'deploymentId',
          label: 'adminAi.providers.deploymentId',
          maxlength: 100,
          required: true,
          hint: 'adminAi.providers.deploymentHint',
        },
      ] as const
    }
    if (props.config.kind === 'SPEECH') {
      return [
        {
          key: 'secretId',
          label: 'adminAi.providers.secretId',
          maxlength: MAX_SECRET_ID_LENGTH,
          required: true,
          hint: null,
        },
        {
          key: 'appId',
          label: 'adminAi.providers.appId',
          maxlength: 20,
          required: true,
          hint: 'adminAi.providers.appIdHint',
        },
      ] as const
    }
    return [
      {
        key: 'modelName',
        label: 'adminAi.providers.model',
        maxlength: MAX_MODEL_LENGTH,
        required: modelRequired.value,
        hint: modelRequired.value ? null : 'adminAi.providers.modelOptionalHint',
      },
      {
        key: 'apiBaseUrl',
        label: 'adminAi.providers.baseUrl',
        maxlength: MAX_URL_LENGTH,
        required: baseUrlRequired.value,
        hint: baseUrlRequired.value ? 'adminAi.providers.baseUrlRequiredHint' : 'adminAi.providers.baseUrlHint',
      },
    ] as const
  })

  // Bind a newly typed key to its destination just as the server does for saved keys.
  const draftBaseUrl = computed(() => effectiveBaseUrl(draft.provider, draft.apiBaseUrl))
  watch(
    [() => draft.provider, draftBaseUrl],
    () => {
      draft.apiKey = ''
    },
    { flush: 'sync' },
  )

  const keyMustChange = computed(
    () =>
      props.config.apiKeySet &&
      (draft.provider !== (props.config.provider ?? '') ||
        draftBaseUrl.value !== effectiveBaseUrl(props.config.provider ?? '', props.config.apiBaseUrl ?? '')),
  )
  const keyField = computed(() => (textLike.value ? 'apiKey' : 'secretKey'))
  const keySaved = computed(() => (textLike.value ? props.config.apiKeySet : props.config.secretKeySet))
  const savedHint = computed(() => (textLike.value ? props.config.apiKeyHint : props.config.secretKeyHint) ?? '')
  const keyNeeded = computed(() => !keySaved.value || props.config.secretUnreadable || keyMustChange.value)
  const keyHint = computed(() => {
    if (!keySaved.value) return t('adminAi.providers.keyNewHint')
    if (props.config.secretUnreadable) return t('adminAi.providers.keyUnreadable')
    if (keyMustChange.value) return t('adminAi.providers.keyAgain')
    return t('adminAi.providers.keySavedHint', { hint: savedHint.value })
  })

  const checked = reactive(new Set<FieldName>())

  /** A card that switches to Anthropic starts with the server default's effort; a saved Anthropic effort stays. */
  function onProviderChange(): void {
    checked.add('provider')
    if (draft.provider === 'anthropic' && !draft.effort && props.config.provider !== 'anthropic') {
      draft.effort = DEFAULT_ANTHROPIC_EFFORT
    }
  }

  /**
   * Whether the draft differs from these saved settings: the source, or (for custom) any field or a newly typed secret.
   * Default and off keep the saved values.
   */
  function differsFrom(config: AdminAiFeatureConfig): boolean {
    if (draft.source !== config.source) return true
    if (draft.source !== 'CUSTOM') return false
    const saved = draftFrom(config)
    return FIELD_ORDER.some((field) => {
      if (field === 'effort' && draft.provider !== 'anthropic') return false
      return draft[field].trim() !== saved[field]
    })
  }

  /** Show validation errors after the field loses focus or the form is submitted. */
  const issues = computed<Partial<Record<FieldName, string>>>(() => {
    if (draft.source !== 'CUSTOM') return {}
    const found: Partial<Record<FieldName, string>> = {}
    const kind = props.config.kind
    if (textLike.value) {
      if (!providerOptions.value.includes(draft.provider)) found.provider = t('adminAi.providers.providerRequired')
      const url = draft.apiBaseUrl.trim()
      if (url.length > MAX_URL_LENGTH) found.apiBaseUrl = localizeServerMessage(BASE_URL_TOO_LONG, appLocale.value)
      else if (url && !isAllowedBaseUrl(url)) found.apiBaseUrl = t('adminAi.providers.baseUrlInvalid')
      else if (!url && baseUrlRequired.value) found.apiBaseUrl = t('adminAi.providers.baseUrlRequired')
      const model = draft.modelName.trim()
      if (model && (model.length > MAX_MODEL_LENGTH || !PRINTABLE_TOKEN.test(model))) {
        found.modelName = t('adminAi.providers.modelInvalid')
      } else if (!model && modelRequired.value) {
        found.modelName = t('adminAi.providers.modelRequired')
      }
    } else if (kind === 'SPEECH') {
      const id = draft.secretId.trim()
      if (!id) found.secretId = t('adminAi.providers.secretIdRequired')
      else if (id.length > MAX_SECRET_ID_LENGTH || !PRINTABLE_TOKEN.test(id)) {
        found.secretId = localizeServerMessage(INVALID_SECRET_ID, appLocale.value)
      }
      if (!APP_ID_PATTERN.test(draft.appId.trim())) found.appId = t('adminAi.providers.appIdInvalid')
    } else {
      const deployment = draft.deploymentId.trim()
      if (!deployment) found.deploymentId = t('adminAi.providers.deploymentRequired')
      else if (!DEPLOYMENT_PATTERN.test(deployment)) found.deploymentId = t('adminAi.providers.deploymentInvalid')
    }
    if (kind !== 'VIDEO') {
      const field = keyField.value
      const key = draft[field].trim()
      if (key && (key.length > MAX_KEY_LENGTH || !PRINTABLE_TOKEN.test(key))) {
        found[field] = t('adminAi.providers.keyInvalid')
      } else if (!key && keyNeeded.value) {
        found[field] = keySaved.value
          ? keyHint.value
          : t(textLike.value ? 'adminAi.providers.keyRequired' : 'adminAi.providers.secretKeyRequired')
      }
    }
    return found
  })

  /** Reveal all errors and return the first field to focus. */
  function validateAll(): FieldName | null {
    for (const field of FIELD_ORDER) checked.add(field)
    return FIELD_ORDER.find((field) => issues.value[field]) ?? null
  }

  /** The PUT body: fields of the feature's kind (saved values when not custom), every other field null. */
  function payload(): AdminAiFeatureUpdate {
    const base = draft.source === 'CUSTOM' ? draft : draftFrom(props.config)
    const kind = props.config.kind
    const text = textLike.value
    return {
      source: draft.source,
      provider: text ? trimmedOrNull(base.provider) : null,
      apiBaseUrl: text ? trimmedOrNull(base.apiBaseUrl) : null,
      modelName: text ? trimmedOrNull(base.modelName) : null,
      effort: text && base.provider === 'anthropic' ? trimmedOrNull(base.effort) : null,
      apiKey: text ? trimmedOrNull(base.apiKey) : null,
      secretId: kind === 'SPEECH' ? trimmedOrNull(base.secretId) : null,
      secretKey: kind === 'SPEECH' ? trimmedOrNull(base.secretKey) : null,
      appId: kind === 'SPEECH' ? trimmedOrNull(base.appId) : null,
      deploymentId: kind === 'VIDEO' ? trimmedOrNull(base.deploymentId) : null,
    }
  }

  function resetFields(): void {
    Object.assign(draft, draftFrom(props.config))
    checked.clear()
  }

  return {
    draft,
    textLike,
    providerOptions,
    inputFields,
    keyField,
    keyNeeded,
    keyHint,
    keptKeyHint: computed(() =>
      keySaved.value && !props.config.secretUnreadable ? t('adminAi.providers.keyKept', { hint: savedHint.value }) : '',
    ),
    onProviderChange,
    checked,
    issues,
    validateAll,
    differsFrom,
    payload,
    resetFields,
  }
}
