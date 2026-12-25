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
        <p v-if="draft.source !== 'CUSTOM'" class="field-hint" data-testid="ai-provider-source-hint">
          {{ t(sourceHint) }}
          <template v-if="keySaved && !keyUnreadable">{{
            t('adminAi.providers.keyKept', { hint: savedHint })
          }}</template>
        </p>
      </fieldset>

      <div v-if="draft.source === 'CUSTOM'" :class="{ 'form-grid two': config.kind !== 'VIDEO' }">
        <div v-if="textLike" class="field">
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

        <div v-for="field in inputFields" :key="field.key" class="field">
          <label class="field-label" :for="fieldId(field.key)">
            {{ t(field.label) }}<span v-if="field.required" class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            v-model="draft[field.key]"
            class="input"
            :type="field.key === 'apiBaseUrl' ? 'url' : 'text'"
            :maxlength="field.maxlength"
            :inputmode="field.key === 'appId' ? 'numeric' : undefined"
            autocomplete="off"
            spellcheck="false"
            :placeholder="field.key === 'apiBaseUrl' ? 'https://' : undefined"
            :required="field.required"
            v-bind="fieldAttrs(field.key, Boolean(field.hint))"
          />
          <p v-if="field.hint" :id="`${fieldId(field.key)}-hint`" class="field-hint">
            {{ t(field.hint) }}
          </p>
          <p v-if="fieldError(field.key)" :id="`${fieldId(field.key)}-error`" class="field-error" role="alert">
            {{ fieldError(field.key) }}
          </p>
        </div>

        <div v-if="textLike && draft.provider === 'anthropic'" class="field">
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
        <div v-if="config.kind !== 'VIDEO'" class="field admin-ai-provider-wide">
          <label class="field-label" :for="fieldId(keyField)">
            {{ t(textLike ? 'adminAi.providers.apiKey' : 'adminAi.providers.secretKey') }}
            <span v-if="keyNeeded" class="required-mark" aria-hidden="true">*</span>
          </label>
          <!-- Keep the admin's sign-in password out of provider credentials. -->
          <PasswordInput
            v-model="draft[keyField]"
            :name="textLike ? 'ai-api-key' : 'ai-secret-key'"
            autocomplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            maxlength="400"
            :required="keyNeeded"
            :toggle-label="t('adminAi.providers.showKey')"
            v-bind="fieldAttrs(keyField, true)"
          />
          <p :id="`${fieldId(keyField)}-hint`" class="field-hint" data-testid="ai-provider-key-hint">
            {{ keyHint }}
          </p>
          <p v-if="fieldError(keyField)" :id="`${fieldId(keyField)}-error`" class="field-error" role="alert">
            {{ fieldError(keyField) }}
          </p>
        </div>
      </div>
    </fieldset>

    <DataNotice v-if="conflict && !saving" :error="t('adminAi.editConflict')">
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
      <p v-if="lastSaved" class="admin-meta">{{ lastSaved }}</p>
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
        class="btn btn-primary btn-sm admin-ai-save"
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
import DataNotice from '@/components/common/DataNotice.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import StatusPill, { type PillTone } from '@/components/common/StatusPill.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyDataChanged } from '@/composables/useProgressRefresh'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { adminAiMessages, adminAiProviderLabel } from '@/plugins/adminAiMessages'
import { appLocale } from '@/plugins/i18n'
import {
  AI_EFFORTS,
  AI_PHOTO_PROVIDERS,
  AI_TEXT_PROVIDERS,
  type AdminAiFeatureConfig,
  type AdminAiFeatureUpdate,
  type AdminAiProviders,
  type AdminAiProviderTestResult,
  type AiProviderFeature,
  type AiProviderSource,
} from '@/types/ai'
import { apiErrorStatus, apiFieldErrors, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'
import { INVALID_SECRET_ID } from '@/utils/serverMessageRows/ai'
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
  reload: [onLoaded: () => void]
  applyAll: [config: AdminAiFeatureConfig]
}>()

const SOURCES = [
  { value: 'DEFAULT', label: 'adminAi.providers.sourceDefault' },
  { value: 'CUSTOM', label: 'adminAi.providers.sourceCustom' },
  { value: 'OFF', label: 'adminAi.providers.sourceOff' },
] as const satisfies readonly { value: AiProviderSource; label: string }[]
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

const FIELD_ORDER = [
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
type FieldName = (typeof FIELD_ORDER)[number]
type Draft = { source: AiProviderSource } & Record<FieldName, string>

const { t } = useLocalMessages({ adminAi: adminAiMessages })
const baseId = useId()
const formRef = ref<HTMLFormElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const testButton = ref<HTMLButtonElement | null>(null)
const { isUnmounted, guardRequest, captureSession } = useStaleGuard()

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
      { key: 'secretId', label: 'adminAi.providers.secretId', maxlength: 200, required: true, hint: null },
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
      maxlength: 120,
      required: modelRequired.value,
      hint: modelRequired.value ? null : 'adminAi.providers.modelOptionalHint',
    },
    {
      key: 'apiBaseUrl',
      label: 'adminAi.providers.baseUrl',
      maxlength: 500,
      required: baseUrlRequired.value,
      hint: baseUrlRequired.value ? 'adminAi.providers.baseUrlRequiredHint' : 'adminAi.providers.baseUrlHint',
    },
  ] as const
})

/** Where a key is really sent: the base URL (no trailing slash), or the provider's own endpoint when it is empty. */
function effectiveBaseUrl(provider: string, url: string): string {
  return url.trim().replace(/\/+$/, '') || DEFAULT_BASE_URLS[provider] || ''
}

/** The server can no longer decrypt the saved secret (JWT_SECRET changed): it must be entered again. */
const keyUnreadable = computed(() => props.config.secretUnreadable)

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
const keyNeeded = computed(() => !keySaved.value || keyUnreadable.value || keyMustChange.value)
const keyHint = computed(() => {
  if (!keySaved.value) return t('adminAi.providers.keyNewHint')
  if (keyUnreadable.value) return t('adminAi.providers.keyUnreadable')
  if (keyMustChange.value) return t('adminAi.providers.keyAgain')
  return t('adminAi.providers.keySavedHint', { hint: savedHint.value })
})

/** What learners get instead: nothing for most features, but plans and talking with Xiaomei go on without theirs. */
const OFF_HINTS: Partial<Record<AiProviderFeature, string>> = {
  LEARNING_PLAN: 'adminAi.providers.sourceOffPlanHint',
  LIVE_VIDEO: 'adminAi.providers.sourceOffCallHint',
}
const sourceHint = computed(() =>
  draft.source === 'OFF'
    ? (OFF_HINTS[props.config.feature] ?? 'adminAi.providers.sourceOffHint')
    : 'adminAi.providers.sourceDefaultHint',
)

const providerLabel = (provider: string) => adminAiProviderLabel(provider, t)

/** A card that switches to Anthropic starts with the server default's effort; a saved Anthropic effort stays. */
function onProviderChange(): void {
  checked.add('provider')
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
  return FIELD_ORDER.some((field) => {
    if (field === 'effort' && draft.provider !== 'anthropic') return false
    return draft[field].trim() !== saved[field]
  })
}
const dirty = computed(() => differsFrom(props.config))
watch(dirty, (value) => emit('dirty', props.config.feature, value), { immediate: true })

function isAllowedBaseUrl(value: string): boolean {
  // URL repairs missing slashes and escapes spaces, but the server expects an absolute URI.
  if (!/^https?:\/\/[^/]/i.test(value) || /[\s\\?#]/.test(value)) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.username || url.password || url.port === '0') return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
}

/** What is wrong with each field of a custom feature now; a field shows its issue once it was left or sent. */
const issues = computed<Partial<Record<FieldName, string>>>(() => {
  if (draft.source !== 'CUSTOM') return {}
  const found: Partial<Record<FieldName, string>> = {}
  const kind = props.config.kind
  if (textLike.value) {
    if (!providerOptions.value.includes(draft.provider)) found.provider = t('adminAi.providers.providerRequired')
    const url = draft.apiBaseUrl.trim()
    if (url && !isAllowedBaseUrl(url)) found.apiBaseUrl = t('adminAi.providers.baseUrlInvalid')
    else if (!url && baseUrlRequired.value) found.apiBaseUrl = t('adminAi.providers.baseUrlRequired')
    const model = draft.modelName.trim()
    if (model && (model.length > 120 || !PRINTABLE_TOKEN.test(model)))
      found.modelName = t('adminAi.providers.modelInvalid')
    else if (!model && modelRequired.value) found.modelName = t('adminAi.providers.modelRequired')
  } else if (kind === 'SPEECH') {
    const id = draft.secretId.trim()
    if (!id) found.secretId = t('adminAi.providers.secretIdRequired')
    else if (id.length > 200 || !PRINTABLE_TOKEN.test(id))
      found.secretId = localizeServerMessage(INVALID_SECRET_ID, appLocale.value)
    if (!APP_ID_PATTERN.test(draft.appId.trim())) found.appId = t('adminAi.providers.appIdInvalid')
  } else {
    const deployment = draft.deploymentId.trim()
    if (!deployment) found.deploymentId = t('adminAi.providers.deploymentRequired')
    else if (!DEPLOYMENT_PATTERN.test(deployment)) found.deploymentId = t('adminAi.providers.deploymentInvalid')
  }
  if (kind !== 'VIDEO') {
    const field = keyField.value
    const key = draft[field].trim()
    if (key && (key.length > 400 || !PRINTABLE_TOKEN.test(key))) found[field] = t('adminAi.providers.keyInvalid')
    else if (!key && keyNeeded.value) {
      found[field] = keySaved.value
        ? keyHint.value
        : t(textLike.value ? 'adminAi.providers.keyRequired' : 'adminAi.providers.secretKeyRequired')
    }
  }
  return found
})
const checked = reactive(new Set<FieldName>())
function fieldId(field: FieldName): string {
  return `${baseId}-${field}`
}

// Keep only the server's messages. Neither a failed save nor a pending reload needs a copy of the secret.
const serverErrors = ref<{ messages: Record<string, string>; unplaced: string[] } | null>(null)

function fieldError(field: FieldName): string | null {
  const issue = checked.has(field) && issues.value[field]
  if (issue) return issue
  const message = serverErrors.value?.messages[field]
  return message ? localizeServerMessage(message, appLocale.value) : null
}

function fieldAttrs(field: FieldName, hasHint: boolean) {
  const error = fieldError(field)
  const describedBy = [error ? `${fieldId(field)}-error` : null, hasHint ? `${fieldId(field)}-hint` : null]
    .filter(Boolean)
    .join(' ')
  return {
    id: fieldId(field),
    'aria-invalid': error ? ('true' as const) : undefined,
    'aria-describedby': describedBy || undefined,
    onBlur: () => checked.add(field),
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

const unplacedError = computed(() =>
  serverErrors.value?.unplaced.map((message) => localizeServerMessage(message, appLocale.value)).join(' '),
)

const trimmedOrNull = (value: string) => value.trim() || null

/** The PUT body: fields of the feature's kind (saved values when not custom), every other field null. */
function payload(): AdminAiFeatureUpdate {
  const custom = draft.source === 'CUSTOM'
  const base = custom ? draft : draftFrom(props.config)
  const kind = props.config.kind
  const text = textLike.value
  return {
    source: draft.source,
    provider: text ? trimmedOrNull(base.provider) : null,
    apiBaseUrl: text ? trimmedOrNull(base.apiBaseUrl) : null,
    modelName: text ? trimmedOrNull(base.modelName) : null,
    effort: text && base.provider === 'anthropic' ? trimmedOrNull(base.effort) : null,
    apiKey: text && custom ? trimmedOrNull(draft.apiKey) : null,
    secretId: kind === 'SPEECH' ? trimmedOrNull(base.secretId) : null,
    secretKey: kind === 'SPEECH' && custom ? trimmedOrNull(draft.secretKey) : null,
    appId: kind === 'SPEECH' ? trimmedOrNull(base.appId) : null,
    deploymentId: kind === 'VIDEO' ? trimmedOrNull(base.deploymentId) : null,
  }
}

const saving = ref(false)
const conflict = ref(false)
const locked = computed(() => saving.value || props.busy)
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
function resetDraft(): void {
  Object.assign(draft, draftFrom(props.config))
  conflict.value = false
  saveFailure.value = null
  serverErrors.value = null
  checked.clear()
}

/** The card's first control, where focus goes when the control that had it disappears. */
function firstControl(): HTMLElement | null {
  return formRef.value?.querySelector<HTMLElement>('input[type="radio"]:checked') ?? null
}

watch(
  () => props.config,
  (next, previous) => {
    const changed = next.revision !== previous.revision
    if (changed) {
      testOutcome.value = null
      testFailure.value = null
    }
    if (!differsFrom(previous)) resetDraft()
    else if (changed) conflict.value = true
  },
)

let draftVersion = 0
watch(
  () => ({ ...draft }),
  (current, previous) => {
    draftVersion++
    saveFailure.value = null
    if (current.source !== previous.source) serverErrors.value = null
    if (!serverErrors.value) return
    for (const field of FIELD_ORDER) {
      if (current[field] !== previous[field]) delete serverErrors.value.messages[field]
    }
  },
  { flush: 'sync' },
)

function loadSaved(): void {
  const version = draftVersion
  emit('reload', () => {
    if (isUnmounted() || version !== draftVersion) return
    resetDraft()
    void restoreFocusIfDropped(firstControl, () => !isUnmounted())
  })
}

/** Show visible field errors inline and collect the others in the form's notice. */
function showSaveFailure(reason: unknown): FieldName | null {
  // A concurrent save on another card may already have supplied a newer revision.
  conflict.value ||= apiErrorStatus(reason) === 409
  if (conflict.value) return null

  const messages = apiFieldErrors(reason)
  if (!Object.keys(messages).length) {
    saveFailure.value = { reason }
    return null
  }

  let first: FieldName | null = null
  const unplaced = { ...messages }
  for (const field of FIELD_ORDER) {
    if (!messages[field] || !fieldElement(field)) continue
    first ??= field
    delete unplaced[field]
  }
  serverErrors.value = { messages, unplaced: Object.values(unplaced) }
  return first
}

async function save(): Promise<void> {
  if (locked.value || conflict.value || !dirty.value) return
  const invalid = validateAll()
  if (invalid) {
    focusField(invalid)
    return
  }
  const { session, isStale } = captureSession()
  const version = draftVersion
  const feature = props.config.feature
  const focusedBefore = document.activeElement
  let invalidField: FieldName | null = null
  saving.value = true
  saveFailure.value = null
  serverErrors.value = null
  async function submit(): Promise<boolean> {
    try {
      const updated = await adminAiApi.saveProvider(feature, payload(), props.config.revision)
      notifyDataChanged('progress', session, { current: !isStale() })
      if (isStale()) return false
      emit('saved', updated, t('adminAi.providers.saved', { feature: name.value }))
      // Use the page's merged revision, including a newer answer from a concurrent save.
      await nextTick()
      if (isStale()) return false
      resetDraft()
      return true
    } catch (reason) {
      if (isWriteOutcomeUnknown(reason)) notifyDataChanged('progress', session, { current: !isStale() })
      if (!isStale()) invalidField = showSaveFailure(reason)
      return false
    }
  }

  const result = submit()
  emit('saving', result, () => version === draftVersion)
  await result
  if (isStale()) return
  saving.value = false
  await nextTick()
  if (isStale()) return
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
  // The server's fixed sentence ("The provider answered. …"), or ours when it sent none.
  const message = cleanServerMessage(outcome.message)
  if (message) return localizeServerMessage(message, appLocale.value)
  return t(outcome.ok ? 'adminAi.providers.testOk' : 'adminAi.providers.testFailed')
})
/** The provider's technical summary of a failed test ("Provider answered with HTTP 401."), shown as sent. */
const testDetail = computed(() => {
  const outcome = testOutcome.value
  if (testing.value || !outcome || outcome.ok) return null
  return cleanServerMessage(outcome.detail)
})

async function runTest(): Promise<void> {
  if (testing.value || locked.value) return
  const isStale = guardRequest()
  const { feature, revision } = props.config
  testing.value = true
  testOutcome.value = null
  testFailure.value = null
  try {
    const outcome = await adminAiApi.testProvider(feature)
    if (isStale() || props.config.revision !== revision) return
    testOutcome.value = outcome
  } catch (reason) {
    if (isStale() || props.config.revision !== revision) return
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

const canApplyAll = computed(() => props.config.source === 'CUSTOM' && !dirty.value && !locked.value && !conflict.value)
</script>
