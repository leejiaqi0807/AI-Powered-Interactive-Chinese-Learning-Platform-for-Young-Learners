<template>
  <form
    ref="formRef"
    class="panel admin-detail admin-ai-provider"
    :aria-labelledby="`${baseId}-title`"
    novalidate
    :data-testid="`ai-provider-${config.feature}`"
    @submit.prevent="save"
  >
    <header class="admin-ai-provider-head">
      <div class="admin-detail-heading">
        <h3 :id="`${baseId}-title`" class="card-title">{{ name }}</h3>
        <p class="admin-meta">{{ t(`adminAi.providers.featureHint.${config.feature}`) }}</p>
      </div>
      <StatusPill :label="statusView.label" :tone="statusView.tone" data-testid="ai-provider-status" />
    </header>
    <p v-if="usesLine" class="admin-meta" data-testid="ai-provider-uses">{{ usesLine }}</p>

    <fieldset class="field-set admin-ai-provider-body" :disabled="locked">
      <fieldset class="field-set">
        <legend class="field-label">{{ t('adminAi.providers.source') }}</legend>
        <div class="admin-ai-provider-sources">
          <label v-for="option in SOURCES" :key="option.value" class="choice">
            <input
              v-model="draft.source"
              type="radio"
              :name="`${baseId}-source`"
              :value="option.value"
              :data-testid="`ai-provider-source-${option.value}`"
            />
            {{ t(option.label) }}
          </label>
        </div>
        <p v-if="draft.source !== 'CUSTOM'" class="field-hint">{{ t(sourceHint) }}</p>
      </fieldset>

      <div v-if="draft.source === 'CUSTOM' && textLike" class="form-grid two">
        <div class="field">
          <label class="field-label" :for="fieldId('provider')">
            {{ t('adminAi.providers.provider') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <select
            v-model="draft.provider"
            class="select"
            required
            v-bind="fieldAttrs('provider', config.kind === 'IMAGE')"
            @change="onProviderChange"
          >
            <option value="" disabled>{{ t('adminAi.providers.chooseProvider') }}</option>
            <option v-for="provider in providerOptions" :key="provider" :value="provider">
              {{ providerLabel(provider) }}
            </option>
          </select>
          <p v-if="config.kind === 'IMAGE'" :id="`${fieldId('provider')}-hint`" class="field-hint">
            {{ t('adminAi.providers.photoProviderHint') }}
          </p>
          <p v-if="fieldError('provider')" :id="`${fieldId('provider')}-error`" class="field-error" role="alert">
            {{ fieldError('provider') }}
          </p>
        </div>

        <div class="field">
          <label class="field-label" :for="fieldId('modelName')">
            {{ t('adminAi.providers.model')
            }}<span v-if="modelRequired" class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            v-model="draft.modelName"
            class="input"
            type="text"
            maxlength="120"
            autocomplete="off"
            spellcheck="false"
            :required="modelRequired"
            v-bind="fieldAttrs('modelName', !modelRequired)"
          />
          <p v-if="!modelRequired" :id="`${fieldId('modelName')}-hint`" class="field-hint">
            {{ t('adminAi.providers.modelOptionalHint') }}
          </p>
          <p v-if="fieldError('modelName')" :id="`${fieldId('modelName')}-error`" class="field-error" role="alert">
            {{ fieldError('modelName') }}
          </p>
        </div>

        <div class="field">
          <label class="field-label" :for="fieldId('apiBaseUrl')">
            {{ t('adminAi.providers.baseUrl')
            }}<span v-if="baseUrlRequired" class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            v-model="draft.apiBaseUrl"
            class="input"
            type="url"
            maxlength="500"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://"
            :required="baseUrlRequired"
            v-bind="fieldAttrs('apiBaseUrl', true)"
          />
          <p :id="`${fieldId('apiBaseUrl')}-hint`" class="field-hint">
            {{ t(baseUrlRequired ? 'adminAi.providers.baseUrlRequiredHint' : 'adminAi.providers.baseUrlHint') }}
          </p>
          <p v-if="fieldError('apiBaseUrl')" :id="`${fieldId('apiBaseUrl')}-error`" class="field-error" role="alert">
            {{ fieldError('apiBaseUrl') }}
          </p>
        </div>

        <div v-if="draft.provider === 'anthropic'" class="field">
          <label class="field-label" :for="fieldId('effort')">{{ t('adminAi.providers.effort') }}</label>
          <select v-model="draft.effort" class="select" v-bind="fieldAttrs('effort', true)">
            <option value="">{{ t('adminAi.providers.effortDefault') }}</option>
            <option v-for="effort in AI_EFFORTS" :key="effort" :value="effort">
              {{ t(`adminAi.providers.effortLevel.${effort}`) }}
            </option>
          </select>
          <p :id="`${fieldId('effort')}-hint`" class="field-hint">{{ t('adminAi.providers.effortHint') }}</p>
          <p v-if="fieldError('effort')" :id="`${fieldId('effort')}-error`" class="field-error" role="alert">
            {{ fieldError('effort') }}
          </p>
        </div>

        <div class="field admin-ai-provider-wide">
          <label class="field-label" :for="fieldId('apiKey')">
            {{ t('adminAi.providers.apiKey') }}<span v-if="keyNeeded" class="required-mark" aria-hidden="true">*</span>
          </label>
          <!-- Not a sign-in password: browsers and password managers must not fill the admin's own password here. -->
          <PasswordInput
            v-model="draft.apiKey"
            name="ai-api-key"
            autocomplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            maxlength="400"
            :required="keyNeeded"
            :toggle-label="t('adminAi.providers.showKey')"
            v-bind="fieldAttrs('apiKey', true)"
          />
          <p :id="`${fieldId('apiKey')}-hint`" class="field-hint" data-testid="ai-provider-key-hint">
            {{ keyHint }}
          </p>
          <p v-if="fieldError('apiKey')" :id="`${fieldId('apiKey')}-error`" class="field-error" role="alert">
            {{ fieldError('apiKey') }}
          </p>
        </div>
      </div>

      <div v-else-if="draft.source === 'CUSTOM' && config.kind === 'SPEECH'" class="form-grid two">
        <div class="field">
          <label class="field-label" :for="fieldId('secretId')">
            {{ t('adminAi.providers.secretId') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            v-model="draft.secretId"
            class="input"
            type="text"
            maxlength="200"
            autocomplete="off"
            spellcheck="false"
            required
            v-bind="fieldAttrs('secretId')"
          />
          <p v-if="fieldError('secretId')" :id="`${fieldId('secretId')}-error`" class="field-error" role="alert">
            {{ fieldError('secretId') }}
          </p>
        </div>
        <div class="field">
          <label class="field-label" :for="fieldId('appId')">
            {{ t('adminAi.providers.appId') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            v-model="draft.appId"
            class="input"
            type="text"
            inputmode="numeric"
            maxlength="20"
            autocomplete="off"
            required
            v-bind="fieldAttrs('appId', true)"
          />
          <p :id="`${fieldId('appId')}-hint`" class="field-hint">{{ t('adminAi.providers.appIdHint') }}</p>
          <p v-if="fieldError('appId')" :id="`${fieldId('appId')}-error`" class="field-error" role="alert">
            {{ fieldError('appId') }}
          </p>
        </div>
        <div class="field admin-ai-provider-wide">
          <label class="field-label" :for="fieldId('secretKey')">
            {{ t('adminAi.providers.secretKey')
            }}<span v-if="secretKeyNeeded" class="required-mark" aria-hidden="true">*</span>
          </label>
          <PasswordInput
            v-model="draft.secretKey"
            name="ai-secret-key"
            autocomplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            maxlength="400"
            :required="secretKeyNeeded"
            :toggle-label="t('adminAi.providers.showKey')"
            v-bind="fieldAttrs('secretKey', true)"
          />
          <p :id="`${fieldId('secretKey')}-hint`" class="field-hint" data-testid="ai-provider-key-hint">
            {{ secretKeyHint }}
          </p>
          <p v-if="fieldError('secretKey')" :id="`${fieldId('secretKey')}-error`" class="field-error" role="alert">
            {{ fieldError('secretKey') }}
          </p>
        </div>
      </div>

      <div v-else-if="draft.source === 'CUSTOM' && config.kind === 'VIDEO'" class="field">
        <label class="field-label" :for="fieldId('deploymentId')">
          {{ t('adminAi.providers.deploymentId') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          v-model="draft.deploymentId"
          class="input"
          type="text"
          maxlength="100"
          autocomplete="off"
          spellcheck="false"
          required
          v-bind="fieldAttrs('deploymentId', true)"
        />
        <p :id="`${fieldId('deploymentId')}-hint`" class="field-hint">
          {{ t('adminAi.providers.deploymentHint') }}
        </p>
        <p v-if="fieldError('deploymentId')" :id="`${fieldId('deploymentId')}-error`" class="field-error" role="alert">
          {{ fieldError('deploymentId') }}
        </p>
      </div>
    </fieldset>

    <DataNotice v-if="conflict" :error="t('adminAi.editConflict')">
      <template #actions>
        <button type="button" class="btn btn-secondary btn-sm" data-testid="ai-provider-load-saved" @click="loadSaved">
          {{ t('adminAi.loadSaved') }}
        </button>
      </template>
    </DataNotice>
    <p v-else-if="saveError || unplacedError" class="field-error" role="alert" data-testid="ai-provider-error">
      {{ saveError || unplacedError }}
    </p>

    <footer class="card-footer admin-ai-provider-foot">
      <p class="admin-meta">{{ lastSaved }}</p>
      <template v-if="textLike">
        <button
          ref="testButton"
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="testing || locked"
          :aria-busy="testing || undefined"
          :aria-describedby="dirty ? `${baseId}-test-note` : undefined"
          data-testid="ai-provider-test"
          @click="runTest"
        >
          {{ t('adminAi.providers.test') }}
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="!canApplyAll"
          :aria-describedby="canApplyAll ? undefined : `${baseId}-apply-note`"
          data-testid="ai-provider-apply-all"
          @click="emit('applyAll', config)"
        >
          {{ t('adminAi.providers.applyAll') }}
        </button>
      </template>
      <button
        ref="saveButton"
        class="btn btn-primary admin-ai-save"
        type="submit"
        :disabled="!dirty || locked || conflict"
        :aria-busy="saving || undefined"
        data-testid="ai-provider-save"
        @mousedown.prevent
      >
        {{ t('adminAi.providers.save') }}
      </button>
    </footer>
    <template v-if="textLike">
      <p v-if="dirty" :id="`${baseId}-test-note`" class="field-hint">{{ t('adminAi.providers.testSavedOnly') }}</p>
      <p v-if="!canApplyAll" :id="`${baseId}-apply-note`" class="sr-only">
        {{ t('adminAi.providers.applyAllNeedsSaved') }}
      </p>
      <!-- No white space around the line (an empty live region must stay :empty); a failed test adds the provider's
           own summary, in English, on its own line. -->
      <p
        class="field-hint admin-ai-provider-test"
        :class="{ 'is-ok': testOutcome?.ok, 'is-failed': testOutcome && !testOutcome.ok }"
        role="status"
        data-testid="ai-provider-test-result"
      >
        {{ testLine
        }}<template v-if="testDetail"
          >{{ ' '
          }}<I18nT keypath="adminAi.providers.testDetail" tag="span" class="admin-ai-provider-test-detail"
            ><template #detail
              ><span lang="en" data-testid="ai-provider-test-detail">{{ testDetail }}</span></template
            ></I18nT
          ></template
        >
      </p>
    </template>
  </form>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, useId, watch } from 'vue'
import { I18nT } from 'vue-i18n'

import { adminAiApi } from '@/api/ai'
import { getAuthSessionVersion } from '@/api/http'
import DataNotice from '@/components/common/DataNotice.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import StatusPill, { type PillTone } from '@/components/common/StatusPill.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { adminAiMessages, adminAiProviderLabel } from '@/plugins/adminAiMessages'
import { appLocale } from '@/plugins/i18n'
import {
  AI_EFFORTS,
  AI_TEXT_PROVIDERS,
  type AdminAiFeatureConfig,
  type AdminAiFeatureUpdate,
  type AdminAiProviders,
  type AdminAiProviderTestResult,
  type AiProviderSource,
} from '@/types/ai'
import { apiErrorStatus, apiFieldErrors, resolveApiError } from '@/utils/apiError'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'
import { cleanServerMessage, localizeServerMessage } from '@/utils/serverMessages'

/**
 * One AI feature on Admin › AI › Providers: where its requests go now (status badge), its source (server default,
 * custom or off) and, for custom, the fields of its kind. A secret is never shown: the field stays empty and says
 * which saved key it keeps. Saving sends only this feature (with its revision); the page merges the answer into every
 * card. A newer saved version from elsewhere replaces a clean card; under unsaved changes it keeps the draft and says
 * the saved values changed. Text and photo features can test the saved settings and copy them to every text feature.
 */
const props = defineProps<{ config: AdminAiFeatureConfig; busy?: boolean }>()
const emit = defineEmits<{
  saved: [providers: AdminAiProviders, message: string]
  saving: [result: Promise<boolean>, matchesDraft: () => boolean]
  dirty: [feature: AdminAiFeatureConfig['feature'], dirty: boolean]
  reload: []
  applyAll: [config: AdminAiFeatureConfig]
}>()

const SOURCES = [
  { value: 'DEFAULT', label: 'adminAi.providers.sourceDefault' },
  { value: 'CUSTOM', label: 'adminAi.providers.sourceCustom' },
  { value: 'OFF', label: 'adminAi.providers.sourceOff' },
] as const satisfies readonly { value: AiProviderSource; label: string }[]
/** Providers without a default model (the model name is required). */
const MODEL_REQUIRED = new Set(['deepseek', 'openai-compatible'])
const PHOTO_PROVIDERS = ['openai', 'anthropic'] as const
/** Each provider's own endpoint, used when the base URL is empty (as the server does; openai-compatible has none). */
const DEFAULT_BASE_URLS: Readonly<Record<string, string>> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  deepseek: 'https://api.deepseek.com',
}
/** The effort a new Anthropic card starts with: the server default's (`AI_EFFORT`, low). */
const DEFAULT_ANTHROPIC_EFFORT = 'low'
/** Printable ASCII without spaces, as the server accepts a key. */
const SECRET_PATTERN = /^[\x21-\x7E]{1,400}$/
const MODEL_PATTERN = /^[\x21-\x7E]{1,120}$/
const DEPLOYMENT_PATTERN = /^[A-Za-z0-9_-]{1,100}$/
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

type FieldName =
  | 'provider'
  | 'apiBaseUrl'
  | 'modelName'
  | 'effort'
  | 'apiKey'
  | 'secretId'
  | 'secretKey'
  | 'appId'
  | 'deploymentId'

interface Draft {
  source: AiProviderSource
  provider: string
  apiBaseUrl: string
  modelName: string
  effort: string
  apiKey: string
  secretId: string
  secretKey: string
  appId: string
  deploymentId: string
}

const { t } = useLocalMessages({ adminAi: adminAiMessages })
const baseId = useId()
const formRef = ref<HTMLFormElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const testButton = ref<HTMLButtonElement | null>(null)
const isUnmounted = useIsUnmounted()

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

const draft = reactive<Draft>(draftFrom(props.config))
const name = computed(() => t(`adminAi.providers.feature.${props.config.feature}`))
const textLike = computed(() => props.config.kind === 'TEXT' || props.config.kind === 'IMAGE')
const providerOptions = computed<readonly string[]>(() =>
  props.config.kind === 'IMAGE' ? PHOTO_PROVIDERS : AI_TEXT_PROVIDERS,
)
const modelRequired = computed(() => MODEL_REQUIRED.has(draft.provider))
const baseUrlRequired = computed(() => draft.provider === 'openai-compatible')

/** Where a key is really sent: the base URL (no trailing slash), or the provider's own endpoint when it is empty. */
function effectiveBaseUrl(provider: string, url: string): string {
  return url.trim().replace(/\/+$/, '') || DEFAULT_BASE_URLS[provider] || ''
}

/** The server can no longer decrypt the saved secret (JWT_SECRET changed): it must be entered again. */
const keyUnreadable = computed(() => props.config.status.problem === 'KEY_UNREADABLE')

/** The saved key is only ever sent where it was entered for: a new provider or address needs the key again. */
const keyMustChange = computed(
  () =>
    props.config.apiKeySet &&
    (draft.provider !== (props.config.provider ?? '') ||
      effectiveBaseUrl(draft.provider, draft.apiBaseUrl) !==
        effectiveBaseUrl(props.config.provider ?? '', props.config.apiBaseUrl ?? '')),
)
const keyNeeded = computed(() => !props.config.apiKeySet || keyUnreadable.value || keyMustChange.value)
const keyHint = computed(() => {
  if (props.config.apiKeySet && keyUnreadable.value) return t('adminAi.providers.keyUnreadable')
  if (keyMustChange.value) return t('adminAi.providers.keyAgain')
  if (props.config.apiKeySet) return t('adminAi.providers.keySavedHint', { hint: props.config.apiKeyHint ?? '' })
  return t('adminAi.providers.keyNewHint')
})
const secretKeyNeeded = computed(() => !props.config.secretKeySet || keyUnreadable.value)
const secretKeyHint = computed(() => {
  if (props.config.secretKeySet && keyUnreadable.value) return t('adminAi.providers.keyUnreadable')
  if (props.config.secretKeySet) {
    return t('adminAi.providers.keySavedHint', { hint: props.config.secretKeyHint ?? '' })
  }
  return t('adminAi.providers.keyNewHint')
})

const sourceHint = computed(() =>
  draft.source === 'OFF' ? 'adminAi.providers.sourceOffHint' : 'adminAi.providers.sourceDefaultHint',
)

const providerLabel = (provider: string) => adminAiProviderLabel(provider, t)

/** A card that switches to Anthropic starts with the server default's effort; a saved Anthropic effort stays. */
function onProviderChange(): void {
  checkField('provider')
  if (draft.provider === 'anthropic' && !draft.effort && props.config.provider !== 'anthropic') {
    draft.effort = DEFAULT_ANTHROPIC_EFFORT
  }
}

const statusView = computed<{ label: string; tone: PillTone }>(() => {
  const { status, source } = props.config
  if (status.available) {
    return {
      label: t(source === 'CUSTOM' ? 'adminAi.providers.statusCustom' : 'adminAi.providers.statusDefault'),
      tone: 'success',
    }
  }
  const problem = status.problem ?? 'NOT_CONFIGURED'
  const label = t(`adminAi.providers.problem.${problem}`)
  if (problem === 'OFF') return { label, tone: 'outline' }
  return { label, tone: problem === 'MASTER_SWITCH_OFF' || problem === 'NOT_CONFIGURED' ? 'warning' : 'danger' }
})

/** Where requests go: only while the feature can send them (the status pill names the problem otherwise). */
const usesLine = computed(() => {
  const { provider, model, available } = props.config.status
  if (!provider || !available) return null
  const shown = providerLabel(provider)
  return model
    ? t('adminAi.providers.uses', { provider: shown, model })
    : t('adminAi.providers.usesNoModel', { provider: shown })
})

const lastSaved = computed(() => {
  const { updatedAt, updatedBy } = props.config
  if (!updatedAt) return ''
  const time = formatDateTime(updatedAt)
  return updatedBy
    ? t('adminAi.providers.lastSaved', { time, name: updatedBy })
    : t('adminAi.providers.lastSavedNoActor', { time })
})

/**
 * Whether the draft differs from these saved settings: the source, or (for custom) any field or a newly typed secret.
 * Default and off keep the saved values.
 */
function differsFrom(config: AdminAiFeatureConfig): boolean {
  const saved = draftFrom(config)
  if (draft.source !== saved.source) return true
  if (draft.source !== 'CUSTOM') return false
  return (
    draft.provider !== saved.provider ||
    draft.apiBaseUrl.trim() !== saved.apiBaseUrl ||
    draft.modelName.trim() !== saved.modelName ||
    (draft.provider === 'anthropic' && draft.effort !== saved.effort) ||
    draft.apiKey.trim() !== '' ||
    draft.secretId.trim() !== saved.secretId ||
    draft.secretKey.trim() !== '' ||
    draft.appId.trim() !== saved.appId ||
    draft.deploymentId.trim() !== saved.deploymentId
  )
}
const dirty = computed(() => differsFrom(props.config))
watch(dirty, (value) => emit('dirty', props.config.feature, value), { immediate: true })

function isAllowedBaseUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.username || url.password || url.search || url.hash || value.includes('#') || value.includes('?')) {
    return false
  }
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
}

/** What is wrong with each field of a custom feature now; a field shows its issue once it was left or sent. */
const issues = computed<Partial<Record<FieldName, string>>>(() => {
  if (draft.source !== 'CUSTOM') return {}
  const found: Partial<Record<FieldName, string>> = {}
  const kind = props.config.kind
  if (kind === 'TEXT' || kind === 'IMAGE') {
    if (!providerOptions.value.includes(draft.provider)) found.provider = t('adminAi.providers.providerRequired')
    const url = draft.apiBaseUrl.trim()
    if (url && !isAllowedBaseUrl(url)) found.apiBaseUrl = t('adminAi.providers.baseUrlInvalid')
    else if (!url && baseUrlRequired.value) found.apiBaseUrl = t('adminAi.providers.baseUrlRequired')
    const model = draft.modelName.trim()
    if (model && !MODEL_PATTERN.test(model)) found.modelName = t('adminAi.providers.modelInvalid')
    else if (!model && modelRequired.value) found.modelName = t('adminAi.providers.modelRequired')
    const key = draft.apiKey.trim()
    if (key && !SECRET_PATTERN.test(key)) found.apiKey = t('adminAi.providers.keyInvalid')
    else if (!key && keyNeeded.value)
      found.apiKey = props.config.apiKeySet ? keyHint.value : t('adminAi.providers.keyRequired')
  } else if (kind === 'SPEECH') {
    if (!draft.secretId.trim()) found.secretId = t('adminAi.providers.secretIdRequired')
    const secret = draft.secretKey.trim()
    if (secret && !SECRET_PATTERN.test(secret)) found.secretKey = t('adminAi.providers.keyInvalid')
    else if (!secret && secretKeyNeeded.value) {
      found.secretKey = props.config.secretKeySet ? secretKeyHint.value : t('adminAi.providers.secretKeyRequired')
    }
    if (!/^\d{1,20}$/.test(draft.appId.trim())) found.appId = t('adminAi.providers.appIdInvalid')
  } else {
    const deployment = draft.deploymentId.trim()
    if (!deployment) found.deploymentId = t('adminAi.providers.deploymentRequired')
    else if (!DEPLOYMENT_PATTERN.test(deployment)) found.deploymentId = t('adminAi.providers.deploymentInvalid')
  }
  return found
})
const checked = reactive(new Set<FieldName>())
const FIELD_ORDER: readonly FieldName[] = [
  'provider',
  'modelName',
  'apiBaseUrl',
  'effort',
  'apiKey',
  'secretId',
  'appId',
  'secretKey',
  'deploymentId',
]

function fieldId(field: FieldName): string {
  return `${baseId}-${field}`
}

/**
 * What the server said about each field of the last save, kept while the field still holds the value it was sent
 * with (English as sent; shown in the page language).
 */
const serverErrors = shallowRef<{ messages: Partial<Record<FieldName, string>>; sent: Draft } | null>(null)

function serverError(field: FieldName): string | null {
  const current = serverErrors.value
  const message = current?.messages[field]
  if (!current || !message || draft[field] !== current.sent[field]) return null
  void appLocale.value
  return localizeServerMessage(message)
}

function fieldError(field: FieldName): string | null {
  return (checked.has(field) ? issues.value[field] : null) ?? serverError(field)
}

function checkField(field: FieldName): void {
  checked.add(field)
}

function fieldAttrs(field: FieldName, hasHint = false) {
  const error = fieldError(field)
  const describedBy = [error ? `${fieldId(field)}-error` : null, hasHint ? `${fieldId(field)}-hint` : null]
    .filter(Boolean)
    .join(' ')
  return {
    id: fieldId(field),
    'aria-invalid': error ? ('true' as const) : undefined,
    'aria-describedby': describedBy || undefined,
    onBlur: () => checkField(field),
  }
}

function fieldElement(field: FieldName): HTMLElement | null {
  return formRef.value?.querySelector<HTMLElement>(`[id="${fieldId(field)}"]`) ?? null
}

function focusField(field: FieldName): void {
  fieldElement(field)?.focus()
}

/** Marks every field checked; answers the first one to fix, or null. */
function validateAll(): FieldName | null {
  for (const field of FIELD_ORDER) checked.add(field)
  return FIELD_ORDER.find((field) => issues.value[field]) ?? null
}

/**
 * Field messages of a rejected save: the fields on screen show theirs, any other goes to the card's error line.
 * Answers false when the answer had no field messages, else the first field on screen to fix (or null).
 */
function showServerErrors(reason: unknown, sent: Draft): FieldName | null | false {
  const byField = apiFieldErrors(reason)
  const messages: Partial<Record<FieldName, string>> = {}
  const others: string[] = []
  for (const [field, message] of Object.entries(byField)) {
    if ((FIELD_ORDER as readonly string[]).includes(field)) messages[field as FieldName] = message
    else others.push(message)
  }
  if (!Object.keys(byField).length) return false
  serverErrors.value = { messages, sent }
  const first = FIELD_ORDER.find((field) => messages[field] && fieldElement(field)) ?? null
  unplacedErrors.value = first ? others : [...others, ...Object.values(messages)]
  return first
}
const unplacedErrors = ref<string[]>([])
const unplacedError = computed(() => {
  void appLocale.value
  return unplacedErrors.value.map((message) => localizeServerMessage(message)).join(' ') || null
})

const blank = (value: string) => value.trim() || null

/** The PUT body: fields of the feature's kind (saved values when not custom), every other field null. */
function payload(): AdminAiFeatureUpdate {
  const custom = draft.source === 'CUSTOM'
  const base = custom ? draft : draftFrom(props.config)
  const kind = props.config.kind
  const text = kind === 'TEXT' || kind === 'IMAGE'
  return {
    source: draft.source,
    provider: text ? blank(base.provider) : null,
    apiBaseUrl: text ? blank(base.apiBaseUrl) : null,
    modelName: text ? blank(base.modelName) : null,
    effort: text && base.provider === 'anthropic' ? blank(base.effort) : null,
    apiKey: text && custom ? blank(draft.apiKey) : null,
    secretId: kind === 'SPEECH' ? blank(base.secretId) : null,
    secretKey: kind === 'SPEECH' && custom ? blank(draft.secretKey) : null,
    appId: kind === 'SPEECH' ? blank(base.appId) : null,
    deploymentId: kind === 'VIDEO' ? blank(base.deploymentId) : null,
  }
}

const saving = ref(false)
const conflict = ref(false)
const locked = computed(() => saving.value || Boolean(props.busy))
const { failure: saveFailure, error: saveError } = useRequestFailure((reason) =>
  resolveApiError(reason, t('adminAi.saveError')),
)

// Test connection: the saved settings, never the draft.
const testing = ref(false)
const testOutcome = shallowRef<AdminAiProviderTestResult | null>(null)
const { failure: testFailure, error: testError } = useRequestFailure((reason) =>
  resolveApiError(reason, t('adminAi.providers.testError')),
)

/** The draft becomes these saved settings; every message about the old draft goes. */
function resetDraft(config: AdminAiFeatureConfig, revisionChanged: boolean): void {
  Object.assign(draft, draftFrom(config))
  conflict.value = false
  saveFailure.value = null
  serverErrors.value = null
  unplacedErrors.value = []
  checked.clear()
  if (revisionChanged) {
    testOutcome.value = null
    testFailure.value = null
  }
}

/** The card's first control, where focus goes when the control that had it disappears. */
function firstControl(): HTMLElement | null {
  return formRef.value?.querySelector<HTMLElement>('input[type="radio"]:checked') ?? null
}

/** This card's own save or "Load saved values" is landing: the next settings replace the draft whatever it holds. */
let ownUpdate = false
/** "Load saved values" removes its own button: the focus then goes back into the card. */
let focusAfterLoad = false

watch(
  () => props.config,
  (next, previous) => {
    const own = ownUpdate
    ownUpdate = false
    if (own || !differsFrom(previous)) {
      resetDraft(next, next.revision !== previous.revision)
      if (own && focusAfterLoad) {
        focusAfterLoad = false
        void restoreFocusIfDropped(firstControl, () => !isUnmounted())
      }
      return
    }
    // Someone else saved this feature under an unsaved draft: keep the draft and say so (the leave guard stays on).
    if (next.revision !== previous.revision) conflict.value = true
  },
)

function loadSaved(): void {
  ownUpdate = true
  focusAfterLoad = true
  emit('reload')
}

async function save(): Promise<void> {
  if (locked.value || conflict.value || !dirty.value) return
  const invalid = validateAll()
  if (invalid) {
    focusField(invalid)
    return
  }
  const authSession = getAuthSessionVersion()
  const isStale = () => isUnmounted() || authSession !== getAuthSessionVersion()
  const sent = { ...draft }
  const submitted = JSON.stringify(sent)
  const feature = props.config.feature
  const focusedBefore = document.activeElement
  let invalidField: FieldName | null = null
  saving.value = true
  saveFailure.value = null
  serverErrors.value = null
  unplacedErrors.value = []
  const result = (async () => {
    try {
      const updated = await adminAiApi.saveProvider(feature, payload(), props.config.revision)
      if (isStale()) return false
      // The answer replaces the draft even when nothing changed (same revision): the key field empties.
      ownUpdate = true
      emit('saved', updated, t('adminAi.providers.saved', { feature: name.value }))
      return true
    } catch (reason) {
      if (isStale()) return false
      conflict.value = apiErrorStatus(reason) === 409
      if (!conflict.value) {
        const shown = showServerErrors(reason, sent)
        if (shown === false) saveFailure.value = { reason }
        else invalidField = shown
      }
      return false
    }
  })()
  emit('saving', result, () => JSON.stringify(draft) === submitted)
  const ok = await result
  if (isStale()) return
  saving.value = false
  await nextTick()
  if (isStale()) return
  if (ok && ownUpdate) {
    // The page kept a newer version of this feature than the answer: the draft still becomes the saved settings.
    ownUpdate = false
    resetDraft(props.config, false)
  }
  // The fields are enabled again: the first one the server rejected gets the focus (unless the admin moved on).
  if (invalidField) {
    if (focusStayedOrDropped(focusedBefore)) focusField(invalidField)
    return
  }
  void restoreFocusIfDropped(
    () => (saveButton.value && !saveButton.value.disabled ? saveButton.value : firstControl()),
    () => !isStale(),
  )
}

const testLine = computed(() => {
  if (testing.value) return t('adminAi.providers.testRunning')
  if (testError.value) return testError.value
  const outcome = testOutcome.value
  if (!outcome) return ''
  void appLocale.value
  // The server's fixed sentence ("The provider answered. …"), or ours when it sent none.
  const message = cleanServerMessage(outcome.message)
  if (message) return localizeServerMessage(message)
  return t(outcome.ok ? 'adminAi.providers.testOk' : 'adminAi.providers.testFailed')
})
/** The provider's technical summary of a failed test ("Provider answered with HTTP 401."), shown as sent. */
const testDetail = computed(() => {
  const outcome = testOutcome.value
  if (testing.value || !outcome || outcome.ok) return null
  return cleanServerMessage(outcome.detail)
})

async function runTest(): Promise<void> {
  if (testing.value) return
  const authSession = getAuthSessionVersion()
  const isStale = () => isUnmounted() || authSession !== getAuthSessionVersion()
  testing.value = true
  testOutcome.value = null
  testFailure.value = null
  try {
    const outcome = await adminAiApi.testProvider(props.config.feature)
    if (isStale()) return
    testOutcome.value = outcome
  } catch (reason) {
    if (isStale()) return
    testFailure.value = { reason }
  } finally {
    if (!isUnmounted()) testing.value = false
  }
  // The button was disabled while testing, which drops the focus in browsers.
  void restoreFocusIfDropped(
    () => (testButton.value && !testButton.value.disabled ? testButton.value : firstControl()),
    () => !isStale(),
  )
}

const canApplyAll = computed(() => props.config.source === 'CUSTOM' && !dirty.value && !locked.value)
</script>
