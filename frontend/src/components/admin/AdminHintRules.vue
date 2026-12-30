<template>
  <section class="panel admin-detail">
    <div class="admin-detail-heading">
      <h2 :id="`${baseId}-title`" class="card-title">{{ t('adminAi.hintsTitle') }}</h2>
      <p class="admin-meta">{{ t('adminAi.hintsIntro') }}</p>
    </div>

    <ResourcePanel
      v-if="!resource.data.value"
      :resource="resource"
      :loading-title="t('common.loadingTitle')"
      :error-title="t('adminAi.hintsLoadFailed')"
    />

    <form v-else class="admin-detail" novalidate @submit.prevent="save" @change="!conflict && (saveFailure = null)">
      <div
        ref="tableRegionRef"
        class="data-table-wrap admin-table-wrap"
        role="region"
        :aria-labelledby="`${baseId}-title`"
        tabindex="0"
      >
        <table class="data-table admin-table admin-table-static admin-hint-table">
          <thead>
            <tr>
              <th scope="col">{{ t('adminAi.hintsColLevel') }}</th>
              <th scope="col">{{ t('adminAi.hintsColAfter') }}</th>
              <th scope="col">{{ t('adminAi.hintsColPerSet') }}</th>
              <th scope="col">{{ t('adminAi.hintsColGives') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.tier" :data-testid="`hint-rule-${row.tier}`">
              <th scope="row">{{ tierLabels[row.tier] }}</th>
              <td>
                <select
                  v-model.number="row.delaySeconds"
                  class="select"
                  :aria-label="`${tierLabels[row.tier]} · ${t('adminAi.hintsColAfter')}`"
                  :disabled="saving || resource.pending.value"
                >
                  <option v-for="seconds in delayOptions" :key="seconds" :value="seconds">
                    {{ seconds }}
                  </option>
                </select>
              </td>
              <td>
                <select
                  v-model.number="row.perSet"
                  class="select"
                  :aria-label="`${tierLabels[row.tier]} · ${t('adminAi.hintsColPerSet')}`"
                  :disabled="saving || resource.pending.value"
                >
                  <option :value="0">{{ t('adminAi.hintsEveryQuestion') }}</option>
                  <option v-for="count in 10" :key="count" :value="count">
                    {{ t('adminAi.hintsPerSetOption', count) }}
                  </option>
                </select>
              </td>
              <td class="admin-meta">{{ t(`adminAi.hintsGives${row.tier}`) }}</td>
            </tr>
            <tr>
              <th scope="row">{{ t('adminAi.hintsLevelCheckRow') }}</th>
              <td colspan="3" class="admin-meta">{{ t('adminAi.hintsNever') }}</td>
            </tr>
            <tr data-testid="hint-rule-stories">
              <th scope="row">{{ t('adminAi.hintsStoriesRow') }}</th>
              <td colspan="3" class="admin-meta">{{ t('adminAi.hintsNever') }}</td>
            </tr>
            <tr data-testid="hint-rule-class-quizzes">
              <th scope="row">{{ t('adminAi.hintsClassQuizRow') }}</th>
              <td colspan="3" class="admin-meta">{{ t('adminAi.hintsClassQuizNote') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer class="card-footer">
        <button
          ref="saveButtonRef"
          class="btn btn-primary"
          type="submit"
          :disabled="!changed || saving || conflict"
          :aria-busy="saving"
          data-testid="save-hint-rules"
        >
          {{ t('adminAi.hintsSave') }}
        </button>
      </footer>
      <DataNotice v-if="conflict" :error="resource.error.value ?? t('adminAi.editConflict')">
        <template #actions>
          <button
            ref="loadSavedButtonRef"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="resource.pending.value"
            @click="loadSaved"
          >
            {{ t('adminAi.loadSaved') }}
          </button>
        </template>
      </DataNotice>
      <p v-else-if="saveError" class="field-error" role="alert">{{ saveError }}</p>
    </form>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import { adminAiApi } from '@/api/ai'
import DataNotice from '@/components/common/DataNotice.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { adminAiMessages } from '@/plugins/adminAiMessages'
import type { HintPolicyLevel, HintTier } from '@/types/learn'
import { resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { holdsFields, versionedSave } from '@/utils/versionedSave'

type EditableHintRule = { -readonly [K in keyof HintPolicyLevel]: HintPolicyLevel[K] }

/**
 * AI Settings, "Hints for learners": per level, how long a learner is stuck before a hint is offered and how
 * many hints a set may use. A hint is one step; what it gives follows the level and is not a setting, so that column
 * only describes it. Three rows under the levels say where the rules do not reach: level checks and AI Helper stories
 * never have hints, and a class lesson quiz has none until an admin allows SparkBot hints for that lesson (the lesson
 * editor's Quiz tab). Saved on its own.
 */
const emit = defineEmits<{
  dirty: [value: boolean]
  saving: [result: Promise<boolean>]
  saved: [message: string]
}>()

const SUGGESTED_DELAYS = [10, 15, 20, 30, 45, 60, 90, 120]

const { t } = useLocalMessages({ adminAi: adminAiMessages })
const tierLabels = computed<Record<HintTier, string>>(() => ({
  HSK1: t('hsk.level1'),
  HSK2: t('hsk.level2'),
  HSK3: 'HSK 3+',
}))
const baseId = useId()

const resource = useResource(adminAiApi.hintPolicy)
// Existing rules can use any whole number from 5 to 120 seconds.
const delayOptions = computed(() => {
  const saved = resource.data.value?.levels.map((level) => level.delaySeconds) ?? []
  return [...new Set([...SUGGESTED_DELAYS, ...saved])].sort((a, b) => a - b)
})
const rows = ref<EditableHintRule[]>([])
const saving = ref(false)
const {
  failure: saveFailure,
  error: saveError,
  errorStatus,
} = useRequestFailure((reason) => resolveApiError(reason, t('adminAi.hintsSaveFailed')))
const conflict = computed(() => errorStatus.value === 409)
const tableRegionRef = ref<HTMLElement | null>(null)
const saveButtonRef = ref<HTMLButtonElement | null>(null)
const loadSavedButtonRef = ref<HTMLButtonElement | null>(null)
const { isUnmounted, guardRequest } = useStaleGuard()

const update = versionedSave(adminAiApi.hintPolicy, (stored, levels: readonly HintPolicyLevel[]) =>
  holdsFields(stored, { levels }),
)
watch(resource.data, (policy) => {
  if (!policy) return
  update.reset()
  saveFailure.value = null
  rows.value = policy.levels.map((level) => ({ ...level }))
})

const changed = computed(() => {
  if (update.unconfirmed.value) return true
  const saved = resource.data.value?.levels
  return rows.value.some((row, index) => {
    const before = saved?.[index]
    return !before || row.delaySeconds !== before.delaySeconds || row.perSet !== before.perSet
  })
})

watch(changed, (dirty) => emit('dirty', dirty))

async function loadSaved(): Promise<void> {
  await resource.reload()
  void restoreFocusIfDropped(
    () => [loadSavedButtonRef.value, tableRegionRef.value],
    () => !isUnmounted(),
  )
}

function save(): void {
  const original = resource.data.value
  if (!original || saving.value || conflict.value || !changed.value) return
  emit('saving', saveRules(original.revision))
}

async function saveRules(revision: string): Promise<boolean> {
  const isStale = guardRequest()
  saving.value = true
  saveFailure.value = null
  try {
    const saved = await update.send(rows.value, (own) =>
      adminAiApi.saveHintPolicy(rows.value, own?.revision ?? revision),
    )
    if (isStale()) return false
    resource.replace(saved)
    emit('saved', t('adminAi.hintsSaved'))
    return true
  } catch (reason) {
    if (!isStale()) saveFailure.value = { reason }
    return false
  } finally {
    if (!isUnmounted()) {
      saving.value = false
      void restoreFocusIfDropped(() => [saveButtonRef.value, tableRegionRef.value])
    }
  }
}
</script>
