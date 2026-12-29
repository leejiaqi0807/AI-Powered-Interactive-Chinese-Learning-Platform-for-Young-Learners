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
          {{ keptKeyHint }}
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
            {{ t(textLike ? 'adminAi.providers.apiKey' : 'adminAi.providers.secretKey')
            }}<span v-if="keyNeeded" class="required-mark" aria-hidden="true">*</span>
          </label>
          <!-- Keep the admin's sign-in password out of provider credentials. -->
          <PasswordInput
            v-model="draft[keyField]"
            :name="textLike ? 'ai-api-key' : 'ai-secret-key'"
            autocomplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            :maxlength="MAX_KEY_LENGTH"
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
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { I18nT } from 'vue-i18n'

import { adminAiApi } from '@/api/ai'
import DataNotice from '@/components/common/DataNotice.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import StatusPill, { type PillTone } from '@/components/common/StatusPill.vue'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { adminAiMessages, adminAiProviderLabel } from '@/plugins/adminAiMessages'
import { appLocale } from '@/plugins/i18n'
import {
  AI_EFFORTS,
  type AdminAiFeatureConfig,
  type AdminAiProviders,
  type AdminAiProviderTestResult,
  type AiProviderFeature,
  type AiProviderSource,
} from '@/types/ai'
import { apiErrorStatus, apiFieldErrors, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'
import { cleanServerMessage, localizeServerMessage } from '@/utils/serverMessages'

import { FIELD_ORDER, MAX_KEY_LENGTH, useAiProviderDraft, type FieldName } from './useAiProviderDraft'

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

const { t } = useLocalMessages({ adminAi: adminAiMessages })
const baseId = useId()
const formRef = ref<HTMLFormElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const testButton = ref<HTMLButtonElement | null>(null)
const { isUnmounted, guardRequest, captureSession } = useStaleGuard()

const {
  draft,
  textLike,
  providerOptions,
  inputFields,
  keyField,
  keyNeeded,
  keyHint,
  keptKeyHint,
  onProviderChange,
  checked,
  issues,
  validateAll,
  differsFrom,
  payload,
  resetFields,
} = useAiProviderDraft(props, t)

const name = computed(() => t(`adminAi.providers.feature.${props.config.feature}`))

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

const providerLabel = (provider: string) => adminAiProviderLabel(t, provider)

const statusView = computed<{ label: string; tone: PillTone }>(() => {
  const {
    status: { problem },
    source,
  } = props.config
  if (!problem) {
    return {
      label: t(source === 'CUSTOM' ? 'adminAi.providers.statusCustom' : 'adminAi.providers.statusDefault'),
      tone: 'success',
    }
  }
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

// A lost receipt leaves the saved source uncertain. Do not keep a second copy of the submitted key.
const unconfirmed = ref(false)
const dirty = computed(() => unconfirmed.value || differsFrom(props.config))
watch(dirty, (value) => emit('dirty', props.config.feature, value))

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

const unplacedError = computed(() =>
  serverErrors.value?.unplaced.map((message) => localizeServerMessage(message, appLocale.value)).join(' '),
)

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
  resetFields()
  unconfirmed.value = false
  conflict.value = false
  saveFailure.value = null
  serverErrors.value = null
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
    if (!unconfirmed.value && !differsFrom(previous)) resetDraft()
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
  unconfirmed.value ||= isWriteOutcomeUnknown(reason)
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
    () => [saveButton.value, firstControl()],
    () => !isStale(),
  )
}

const testLine = computed(() => {
  if (testing.value) return t('adminAi.providers.testRunning')
  if (testError.value) return testError.value
  // One of the server's fixed sentences ("The provider answered. …").
  return testOutcome.value ? localizeServerMessage(testOutcome.value.message, appLocale.value) : ''
})
/** The provider's technical summary of a failed test ("Provider answered with HTTP 401."), shown as sent. */
const testDetail = computed(() => cleanServerMessage(testOutcome.value?.detail))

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
    () => [testButton.value, firstControl()],
    () => !isStale(),
  )
}

const canApplyAll = computed(() => props.config.source === 'CUSTOM' && !dirty.value && !locked.value && !conflict.value)
</script>
