<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('adminAi.providers.title') }}</h1>
    <AdminAiTabs />

    <!-- Only before the first answer: a later reload keeps every card (and its unsaved draft) on screen. -->
    <ResourcePanel
      v-if="!providers"
      heading-tag="h2"
      :resource="resource"
      :loading-title="t('adminAi.providers.loading')"
      :loading-message="t('adminAi.providers.loadingHint')"
      :error-title="t('adminAi.providers.loadError')"
    />

    <template v-else>
      <!-- A reload that fails keeps every card and its draft on screen. -->
      <DataNotice :error="resource.error.value" :on-retry="retryLoad" />

      <section class="panel admin-detail" :aria-labelledby="`${baseId}-title`">
        <div class="admin-detail-heading">
          <h2 :id="`${baseId}-title`" class="card-title">{{ t('adminAi.providers.title') }}</h2>
          <p class="admin-meta">{{ t('adminAi.providers.intro') }}</p>
        </div>
        <div v-if="!providers.masterSwitchOn" class="callout is-warning" data-testid="ai-master-switch-off">
          <IconGlyph name="alert" :size="18" />
          <span>
            <strong class="row-list-title">{{ t('adminAi.providers.masterOffTitle') }}</strong>
            <span class="admin-meta">{{ t('adminAi.providers.masterOffHint') }}</span>
          </span>
        </div>
        <section class="admin-section" :aria-labelledby="`${baseId}-defaults`">
          <h3 :id="`${baseId}-defaults`" class="admin-section-title">{{ t('adminAi.providers.serverDefaults') }}</h3>
          <p class="admin-meta">{{ t('adminAi.providers.serverDefaultsHint') }}</p>
          <dl class="admin-ai-defaults" data-testid="ai-server-defaults">
            <div v-for="row in defaultRows" :key="row.label">
              <dt class="admin-meta">{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
        </section>
        <footer class="card-footer admin-ai-settings-foot">
          <p class="admin-meta">{{ t('adminAi.providers.keyNote') }}</p>
          <!-- Both provider actions (a change and "use for all"): the search matches the start of their codes. -->
          <RouterLink
            class="btn btn-ghost btn-sm admin-link-action"
            :to="{ name: 'admin-audit-log', query: { q: 'ADMIN_AI_PROVIDER' } }"
            data-testid="ai-providers-audit-link"
          >
            {{ t('adminAi.viewAuditLog') }}
            <IconGlyph name="chevronRight" :size="16" />
          </RouterLink>
        </footer>
      </section>

      <section v-for="group in groups" :key="group.id" class="admin-section" :aria-labelledby="`${baseId}-${group.id}`">
        <h2 :id="`${baseId}-${group.id}`" class="admin-section-title">{{ t(group.title) }}</h2>
        <div class="admin-ai-provider-grid">
          <AdminAiFeatureCard
            v-for="config in group.features"
            :key="config.feature"
            :config="config"
            :busy="applying"
            @saved="saved"
            @saving="trackSave"
            @dirty="markDirty"
            @reload="reloadProviders"
            @apply-all="openApplyAll"
          />
        </div>
      </section>
    </template>

    <ConfirmDialog
      :open="applyFrom !== null"
      :title="t('adminAi.providers.applyAllTitle', { feature: applyFromName })"
      :message="t('adminAi.providers.applyAllMessage')"
      :confirm-label="t('adminAi.providers.applyAllConfirm')"
      :busy="applying"
      :error="applyError"
      @cancel="applyFrom = null"
      @confirm="trackSave(applyAll())"
    />
    <ConfirmDialog v-bind="leaveDialog" :message="t('adminAi.providers.leaveMessage')" />
    <AppToast :message="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useId } from 'vue'
import { RouterLink } from 'vue-router'

import { adminAiApi } from '@/api/ai'
import AdminAiFeatureCard from '@/components/admin/AdminAiFeatureCard.vue'
import AdminAiTabs from '@/components/admin/AdminAiTabs.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast, type ToastMessage } from '@/composables/useToast'
import { adminAiMessages, adminAiProviderLabel } from '@/plugins/adminAiMessages'
import type { AdminAiFeatureConfig, AdminAiProviders, AiProviderFeature } from '@/types/ai'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import '@/styles/admin-shared.css'
import '@/styles/ops-admin.css'

/**
 * Admin › AI › Providers: for every AI feature, whether it uses the server configuration, settings saved here or is
 * off, and the provider, model and key it uses then. Each card saves on its own; leaving with an unsaved card asks
 * first. The master switch (AI_ENABLE_REAL_PROVIDER) and the server defaults are shown above the cards.
 */
const GROUPS = [
  {
    id: 'learner',
    title: 'adminAi.providers.groupLearner',
    features: ['CHAT_TUTOR', 'XIAOMEI_CONVERSATION', 'QUIZ_GENERATOR', 'STORY_GENERATOR', 'LEARNING_PLAN'],
  },
  { id: 'admin', title: 'adminAi.providers.groupAdmin', features: ['QUIZ_DRAFT'] },
  { id: 'checks', title: 'adminAi.providers.groupChecks', features: ['HANDWRITING_CHECK', 'PRONUNCIATION_CHECK'] },
  { id: 'video', title: 'adminAi.providers.groupVideo', features: ['LIVE_VIDEO'] },
] as const satisfies readonly { id: string; title: string; features: readonly AiProviderFeature[] }[]

const { t } = useLocalMessages({ adminAi: adminAiMessages })
const baseId = useId()
const { toast, showToast } = useToast()
const { captureSession } = useStaleGuard()

const resource = useResource(adminAiApi.providers)
const providers = resource.data
const byFeature = computed(() => new Map(providers.value?.features.map((config) => [config.feature, config])))

// Retry only the requested reload. A later save must never complete an earlier request to discard a draft.
const retryLoad = shallowRef<() => void>()
async function reloadProviders(onLoaded?: () => void): Promise<void> {
  const retry = () => void reloadProviders(onLoaded)
  retryLoad.value = retry
  await resource.reload()
  if (retryLoad.value !== retry || resource.error.value) return
  retryLoad.value = undefined
  onLoaded?.()
}

/**
 * Takes a save or "use for all" answer. Each was built in its own transaction, so an answer that arrives late can hold
 * older versions of features saved meanwhile: per feature the higher revision wins (a tie takes the answer), the master
 * switch and server defaults come from the answer.
 */
function saved(updated: AdminAiProviders, message: ToastMessage): void {
  showToast(message)
  retryLoad.value = undefined
  resource.replace({
    ...updated,
    features: updated.features.map((next) => {
      const kept = byFeature.value.get(next.feature)
      return kept && kept.revision > next.revision ? kept : next
    }),
  })
}

const groups = computed(() => {
  return GROUPS.map((group) => ({
    ...group,
    features: group.features.flatMap((feature) => byFeature.value.get(feature) ?? []),
  }))
})

const defaultRows = computed(() => {
  const defaults = providers.value?.serverDefaults
  if (!defaults) return []
  const { text } = defaults
  const textValue = text.configured
    ? [
        text.provider ? adminAiProviderLabel(t, text.provider) : null,
        text.model,
        t(text.imageCapable ? 'adminAi.providers.readsPhotos' : 'adminAi.providers.textOnly'),
      ]
        .filter(Boolean)
        .join(' · ')
    : t('adminAi.providers.notSetUp')
  const setUp = (configured: boolean) => t(configured ? 'adminAi.providers.setUp' : 'adminAi.providers.notSetUp')
  return [
    { label: t('adminAi.providers.defaultText'), value: textValue },
    { label: t('adminAi.providers.defaultSpeech'), value: setUp(defaults.speech.configured) },
    { label: t('adminAi.providers.defaultVideo'), value: setUp(defaults.video.configured) },
  ]
})

// Unsaved cards keep the admin here until they choose to leave.
const dirtyFeatures = reactive(new Set<AiProviderFeature>())
const dirty = computed(() => dirtyFeatures.size > 0)
function markDirty(feature: AiProviderFeature, isDirty: boolean): void {
  if (isDirty) dirtyFeatures.add(feature)
  else dirtyFeatures.delete(feature)
}
const { leaveDialog, trackSave } = useEditorLeaveGuard((route) => route.name === 'admin-ai-providers', dirty)

// "Use these settings for all text features", after a confirmation.
const applyFrom = shallowRef<{
  feature: AiProviderFeature
  revision: number
  targets: Partial<Record<AiProviderFeature, number>>
  unconfirmed: boolean
} | null>(null)
const applying = ref(false)
const { failure: applyFailure, error: applyError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason)
    ? t('adminAi.providers.applyAllUnconfirmed')
    : resolveApiError(reason, t('adminAi.providers.applyAllError')),
)
const applyFromName = computed(() => (applyFrom.value ? t(`adminAi.providers.feature.${applyFrom.value.feature}`) : ''))

function openApplyAll({ feature, revision }: AdminAiFeatureConfig): void {
  applyFailure.value = null
  // Freeze the displayed versions before any pending save can update cards behind the dialog.
  const targets: Partial<Record<AiProviderFeature, number>> = {}
  for (const target of byFeature.value.values()) {
    if (target.feature !== feature && (target.kind === 'TEXT' || target.kind === 'IMAGE')) {
      targets[target.feature] = target.revision
    }
  }
  applyFrom.value = { feature, revision, targets, unconfirmed: false }
}

function copyMessage(count: number | undefined, unconfirmed: boolean): ToastMessage {
  // A peer can save identical settings. Only the server knows which changes this request made.
  if (count !== undefined && count > 0) return t('adminAi.providers.applyAllDone')
  // A lost reply may have covered a committed copy. A retry with no further work confirms the
  // saved state. The same wording also works with older servers that do not return a count.
  if (unconfirmed || count !== 0) return { text: t('adminAi.providers.applyAllConfirmed'), tone: 'info' }
  return { text: t('adminAi.providers.applyAllNothing'), tone: 'info' }
}

async function applyAll(): Promise<boolean> {
  const from = applyFrom.value
  if (!from || applying.value) return false
  const { session, isStale } = captureSession()
  applying.value = true
  applyFailure.value = null
  try {
    const { copiedFeatureCount, ...updated } = await adminAiApi.applyProviderToAll(
      from.feature,
      from.revision,
      from.targets,
    )
    notifyDataChanged('progress', session, { current: !isStale() })
    if (isStale()) return false
    saved(updated, copyMessage(copiedFeatureCount, from.unconfirmed))
    applyFrom.value = null
    return true
  } catch (reason) {
    if (isWriteOutcomeUnknown(reason)) {
      from.unconfirmed = true
      notifyDataChanged('progress', session, { current: !isStale() })
    }
    if (isStale()) return false
    if (apiErrorStatus(reason) === 409) {
      // A source or target changed. Reload the cards and preserve any unsaved drafts.
      applyFrom.value = null
      showToast({ text: t('adminAi.providers.applyAllConflict'), tone: 'error' })
      void reloadProviders()
    } else {
      applyFailure.value = { reason }
    }
    return false
  } finally {
    if (!isStale()) applying.value = false
  }
}
</script>
