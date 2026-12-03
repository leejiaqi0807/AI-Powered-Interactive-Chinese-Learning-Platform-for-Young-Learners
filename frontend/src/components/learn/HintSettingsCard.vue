<template>
  <section class="panel account-card" aria-labelledby="account-hints-title" data-testid="account-hints">
    <h2 id="account-hints-title" class="card-title">{{ t('account.hintsTitle') }}</h2>

    <template v-if="settings">
      <p class="account-hints-intro">{{ intro }}</p>
      <FilterChips
        ref="chipsRef"
        :model-value="settings.mode"
        :label="t('account.hintsModeLabel')"
        :options="modes"
        :disabled="saving"
        :aria-busy="saving || undefined"
        @update:model-value="change"
      />
      <p class="field-hint" data-testid="hint-rule">{{ ruleText }}</p>
      <p v-if="saveError" class="field-error" role="alert">{{ saveError }}</p>
    </template>
    <template v-else-if="loadFailed">
      <p class="field-error" role="alert">{{ t('account.hintsLoadFailed') }}</p>
      <div class="btn-group">
        <button
          ref="retryButton"
          class="btn btn-secondary btn-sm"
          type="button"
          data-testid="hints-retry"
          @click="retryLoad"
        >
          {{ t('common.retry') }}
        </button>
      </div>
    </template>
    <div v-else class="account-hints-loading" role="status" aria-live="polite">
      <span class="sr-only">{{ t('common.loadingTitle') }}</span>
      <span class="skeleton skeleton-line" aria-hidden="true" />
      <span class="skeleton skeleton-line is-short" aria-hidden="true" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { hintApi } from '@/api/learn'
import FilterChips, { type FilterChipOption, type FilterChipsHandle } from '@/components/common/FilterChips.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useHintSettings } from '@/composables/useHintSettings'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import type { ToastActionOptions } from '@/composables/useToast'
import { accountMessages } from '@/plugins/accountMessages'
import type { HintMode, HintTier } from '@/types/learn'
import { isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'

/**
 * The learner's AI hints on the Account page: Automatic (after being stuck a while), Only when I ask, or Off, with what
 * the rule of their level means. A change saves straight away and says what hints do now, with Undo (S14.14, S14.15).
 */
const emit = defineEmits<{ saved: [message: string, undo?: ToastActionOptions] }>()

/** The level of a hint rule, as the short HSK code a sentence uses ("At your level (HSK 1)"). */
const TIER_CODES: Readonly<Record<HintTier, string>> = { HSK1: 'HSK 1', HSK2: 'HSK 2', HSK3: 'HSK 3' }

const { t } = useLocalMessages({ account: accountMessages })
const { settings, failed: loadFailed, remember, reload } = useHintSettings()

const chipsRef = ref<FilterChipsHandle | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)
const saving = ref(false)
const { failure: saveFailure, error: saveError } = useRequestFailure()
const isUnmounted = useIsUnmounted()

async function retryLoad(): Promise<void> {
  const hadFocus = document.activeElement === retryButton.value
  await reload()
  if (!hadFocus || isUnmounted()) return
  await restoreFocusIfDropped(
    () => (settings.value ? () => chipsRef.value?.focusSelected() : retryButton.value),
    () => !isUnmounted(),
    { preventScroll: true },
  )
}

const modes = computed<FilterChipOption<HintMode>[]>(() => [
  { value: 'AUTOMATIC', label: t('account.hintsAutomatic'), testId: 'hint-mode-automatic' },
  { value: 'ON_REQUEST', label: t('account.hintsOnRequest'), testId: 'hint-mode-on-request' },
  { value: 'OFF', label: t('account.hintsOff'), testId: 'hint-mode-off' },
])

const intro = computed(() => {
  switch (settings.value?.mode) {
    case 'ON_REQUEST':
      return t('account.hintsIntroOnRequest')
    case 'OFF':
      return t('account.hintsIntroOff')
    default:
      return t('account.hintsIntroAutomatic')
  }
})

/** What the chosen mode means at the learner's level, and that it saves at once. */
const ruleText = computed(() => {
  const current = settings.value
  if (!current) return ''
  if (current.mode === 'OFF') return [t('account.hintsRuleOff'), t('account.hintsSaveNote')].join(' ')
  return [
    current.mode === 'ON_REQUEST'
      ? t('account.hintsRuleOnRequest')
      : t('account.hintsRuleAutomatic', { level: TIER_CODES[current.tier], seconds: current.delaySeconds }),
    current.perSet > 0 ? t('account.hintsPerSet', { count: current.perSet }, current.perSet) : '',
    t('account.hintsNoLevelCheck'),
    t('account.hintsSaveNote'),
  ]
    .filter(Boolean)
    .join(' ')
})

/** Saves `mode`; the toast offers to go back to the mode before it, except when it is itself an Undo. */
async function change(mode: HintMode, undoable = true): Promise<void> {
  const before = settings.value?.mode
  if (saving.value || before === undefined || (before === mode && !saveError.value)) return
  const hadChipFocus = Boolean(chipsRef.value?.$el?.contains(document.activeElement))
  const version = getAuthSessionVersion()
  saving.value = true
  saveFailure.value = null
  try {
    const saved = await hintApi.setMode(mode).catch(async (reason) => {
      if (isUnmounted() || version !== getAuthSessionVersion()) throw reason
      const confirmed = await hintApi.settings().catch(() => null)
      if (!confirmed || confirmed.mode !== mode || !isWriteOutcomeUnknown(reason)) {
        if (confirmed) remember(confirmed, version)
        throw reason
      }
      return confirmed
    })
    if (!remember(saved, version) || isUnmounted()) return
    const undo = undoable
      ? {
          label: t('common.undo'),
          run: () => {
            if (!isUnmounted() && getAuthSessionVersion() === version) void change(before, false)
          },
        }
      : undefined
    emit('saved', t(`account.hintsSaved${saved.mode}`), undo)
  } catch (reason) {
    if (!isUnmounted() && version === getAuthSessionVersion()) {
      saveFailure.value = { reason, fallback: () => t('account.hintsSaveFailed') }
    }
  } finally {
    if (!isUnmounted()) {
      saving.value = false
      if (hadChipFocus) {
        await restoreFocusIfDropped(
          () => () => chipsRef.value?.focusSelected(),
          () => !isUnmounted(),
        )
      }
    }
  }
}
</script>
