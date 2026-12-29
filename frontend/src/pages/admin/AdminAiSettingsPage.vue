<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('adminAi.settingsTitle') }}</h1>
    <AdminAiTabs />
    <DataNotice :error="conflict ? (settingsResource.error.value ?? t('adminAi.editConflict')) : actionError">
      <template v-if="conflict" #actions>
        <button
          ref="loadSavedButton"
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="settingsResource.pending.value"
          @click="loadSaved"
        >
          {{ t('adminAi.loadSaved') }}
        </button>
      </template>
    </DataNotice>

    <ResourcePanel
      v-if="!settings"
      class="admin-ai-settings-loading"
      heading-tag="h2"
      :resource="settingsResource"
      :loading-title="t('adminAi.settingsLoading')"
      :loading-message="t('adminAi.settingsLoadingHint')"
      :error-title="t('adminAi.settingsError')"
    />

    <form v-else class="panel admin-detail" :aria-labelledby="`${baseId}-title`" novalidate @submit.prevent="save">
      <h2 :id="`${baseId}-title`" class="card-title">{{ t('adminAi.settingsTitle') }}</h2>

      <div class="field">
        <label class="field-label" :for="`${baseId}-notice`">
          {{ t('adminAi.noticeText') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <textarea
          :id="`${baseId}-notice`"
          ref="noticeField"
          v-model="form.aiNoticeText"
          class="textarea"
          rows="3"
          :disabled="saving || settingsResource.pending.value"
          required
          :maxlength="MAX_NOTICE"
          :aria-invalid="noticeError ? 'true' : undefined"
          :aria-describedby="noticeError ? `${baseId}-notice-error ${baseId}-notice-hint` : `${baseId}-notice-hint`"
          @blur="validateNotice"
        />
        <div class="field-foot">
          <p :id="`${baseId}-notice-hint`" class="field-hint">
            {{ t('adminAi.noticeHint', { text: aiSafetyMessages.en.disclaimer }) }}
          </p>
          <p class="field-hint field-counter">{{ form.aiNoticeText.length }} / {{ MAX_NOTICE }}</p>
        </div>
        <p v-if="noticeError" :id="`${baseId}-notice-error`" class="field-error" role="alert">{{ noticeError }}</p>
      </div>

      <div class="admin-ai-settings-grid">
        <section class="admin-section" :aria-labelledby="`${baseId}-safety-title`">
          <h3 :id="`${baseId}-safety-title`" class="page-eyebrow">{{ t('adminAi.safety') }}</h3>
          <ul class="row-list is-flush">
            <li v-for="option in SAFETY_SWITCHES" :key="option.field">
              <label class="row-list-copy" :for="`${baseId}-${option.field}`">
                <span class="row-list-title">{{ t(option.label) }}</span>
                <span class="row-list-meta">{{ t(option.hint) }}</span>
              </label>
              <span class="row-list-actions">
                <span class="type-caption" aria-hidden="true">
                  {{ form[option.field] ? t('adminAi.on') : t('adminAi.off') }}
                </span>
                <input
                  :id="`${baseId}-${option.field}`"
                  v-model="form[option.field]"
                  class="switch"
                  type="checkbox"
                  role="switch"
                  :disabled="saving || settingsResource.pending.value"
                />
              </span>
            </li>
          </ul>
        </section>

        <section class="admin-section" :aria-labelledby="`${baseId}-limits-title`">
          <h3 :id="`${baseId}-limits-title`" class="page-eyebrow">{{ t('adminAi.limits') }}</h3>
          <div class="callout">
            <IconGlyph name="info" :size="18" />
            <span>
              <strong class="row-list-title">
                {{
                  t('adminAi.limitsValue', {
                    perMinute: formatNumber(settings.requestsPerMinute),
                    perDay: formatNumber(settings.requestsPerDay),
                  })
                }}
              </strong>
              <span class="admin-meta">{{ t('adminAi.limitsHint') }}</span>
            </span>
          </div>
        </section>
      </div>

      <footer class="card-footer admin-ai-settings-foot">
        <p class="admin-meta">
          <button v-if="history.error.value" type="button" class="btn btn-ghost btn-sm" @click="history.reload">
            {{ t('adminAi.retryLastChange') }}
          </button>
          <template v-else-if="lastChange?.lastChangedAt">
            {{
              lastChange.lastChangedBy
                ? t('adminAi.lastChanged', {
                    time: formatDateTime(lastChange.lastChangedAt),
                    name: lastChange.lastChangedBy,
                  })
                : t('adminAi.lastChangedNoActor', {
                    time: formatDateTime(lastChange.lastChangedAt),
                  })
            }}
          </template>
          <template v-else>{{ t('adminAi.neverChanged') }}</template>
        </p>
        <RouterLink
          class="btn btn-ghost btn-sm"
          :to="{ name: 'admin-audit-log', query: { action: 'ADMIN_PLATFORM_SETTINGS_UPDATED' } }"
        >
          {{ t('adminAi.viewAuditLog') }}
          <IconGlyph name="chevronRight" :size="16" />
        </RouterLink>
        <button
          ref="saveButton"
          class="btn btn-primary admin-ai-save"
          type="submit"
          :disabled="!changed || saving || conflict || Boolean(noticeError)"
          :aria-busy="saving"
          @mousedown.prevent
        >
          {{ t('adminAi.saveSettings') }}
        </button>
      </footer>
    </form>
    <AdminHintRules @dirty="hintsDirty = $event" @saving="trackSave" @saved="hintsSaved" />
    <ConfirmDialog v-bind="leaveDialog" :message="t('adminAi.leaveMessage')" />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { adminAiApi } from '@/api/ai'
import AdminAiTabs from '@/components/admin/AdminAiTabs.vue'
import AdminHintRules from '@/components/admin/AdminHintRules.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { adminAiMessages } from '@/plugins/adminAiMessages'
import { aiSafetyMessages, normalizeEditableAiNotice } from '@/plugins/aiSafetyMessages'
import type { AdminAiSettings, AdminAiSettingsUpdate } from '@/types/ai'
import { resolveApiError } from '@/utils/apiError'
import { hasControlFocus, restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { formatDateTime, formatNumber } from '@/utils/format'
import { holdsFields, versionedSave } from '@/utils/versionedSave'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

/**
 * Admin AI settings: the AI notice shown with every AI answer, the sensitive-word filter, the AI safety check, the
 * request limits from the server configuration (read-only) and who changed the settings last.
 */
const MAX_NOTICE = 200
const SAFETY_SWITCHES = [
  { field: 'sensitiveWordFilter', label: 'adminAi.sensitiveFilter', hint: 'adminAi.sensitiveFilterHint' },
  { field: 'aiSafetyCheck', label: 'adminAi.safetyCheck', hint: 'adminAi.safetyCheckHint' },
] as const

const { t } = useLocalMessages({ adminAi: adminAiMessages })
const baseId = useId()
const {
  failure: actionFailure,
  error: actionError,
  errorStatus,
} = useRequestFailure((reason) => resolveApiError(reason, t('adminAi.saveError')))
const conflict = computed(() => errorStatus.value === 409)
const { toast, showToast } = useToast()

let hintsChanged = false
const settingsResource = useResource(() => {
  hintsChanged = false
  return adminAiApi.settings()
})
const settings = settingsResource.data
// Both forms write the same audit history. Refreshing it must preserve the editable snapshot and its revision.
const history = useResource(adminAiApi.settings, false)
const lastChange = history.data
const form = reactive<AdminAiSettingsUpdate>({ aiNoticeText: '', sensitiveWordFilter: true, aiSafetyCheck: true })
const noticeField = ref<HTMLTextAreaElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const loadSavedButton = ref<HTMLButtonElement | null>(null)
const saving = ref(false)
const { isUnmounted, guardRequest } = useStaleGuard()
const cleanNotice = computed(() => formText(form.aiNoticeText))
const { error: noticeError, validate: validateNotice } = useFieldCheck(cleanNotice, (text) =>
  text ? null : t('adminAi.noticeRequired'),
)

const update = versionedSave<AdminAiSettings, AdminAiSettingsUpdate>(adminAiApi.settings, holdsFields)
watch(settings, (value) => {
  if (!value) return
  update.reset()
  // A hint save can supersede the audit entry of an overlapping GET or PUT.
  if (hintsChanged) void history.reload()
  else history.replace(value)
  actionFailure.value = null
  form.aiNoticeText = normalizeEditableAiNotice(value.aiNoticeText)
  form.sensitiveWordFilter = value.sensitiveWordFilter
  form.aiSafetyCheck = value.aiSafetyCheck
})

const changed = computed(() => {
  const saved = settings.value
  return (
    saved !== null &&
    (update.unconfirmed.value ||
      cleanNotice.value !== normalizeEditableAiNotice(saved.aiNoticeText) ||
      form.sensitiveWordFilter !== saved.sensitiveWordFilter ||
      form.aiSafetyCheck !== saved.aiSafetyCheck)
  )
})

const hintsDirty = ref(false)
const { leaveDialog, trackSave } = useEditorLeaveGuard(
  (route) => route.name === 'admin-ai-settings',
  computed(() => changed.value || hintsDirty.value),
)

function hintsSaved(message: string): void {
  hintsChanged = true
  showToast(message)
  void history.reload()
}

async function loadSaved(): Promise<void> {
  await settingsResource.reload()
  void restoreFocusIfDropped(
    () => [loadSavedButton.value, noticeField.value],
    () => !isUnmounted(),
  )
}

function save(): void {
  const original = settings.value
  if (!original || saving.value || conflict.value || !changed.value) return
  if (!validateNotice()) {
    noticeField.value?.focus()
    return
  }
  void trackSave(saveSettings(original.revision))
}

async function saveSettings(revision: string): Promise<boolean> {
  const isStale = guardRequest()
  const hadFocus = hasControlFocus()
  hintsChanged = false
  saving.value = true
  actionFailure.value = null
  try {
    const payload = { ...form, aiNoticeText: cleanNotice.value }
    const updated = await update.send(payload, (own) => adminAiApi.updateSettings(payload, own?.revision ?? revision))
    if (isStale()) return false
    settingsResource.replace(updated)
    showToast(t('adminAi.saved'))
    return true
  } catch (reason) {
    if (!isStale()) actionFailure.value = { reason }
    return false
  } finally {
    if (!isStale()) {
      saving.value = false
      if (hadFocus) {
        void restoreFocusIfDropped(
          () => [saveButton.value, noticeField.value],
          () => !isStale(),
        )
      }
    }
  }
}
</script>
