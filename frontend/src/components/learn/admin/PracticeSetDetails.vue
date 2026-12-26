<template>
  <AppOverlay
    variant="drawer"
    :title="set?.title ?? t('adminLearning.activity')"
    :subtitle="set ? t('adminLearning.practiceActivityOf', { type: t(`practiceType.${set.type}`) }) : ''"
    :busy="busy"
    :loading="loading"
    test-id="set-details"
    @close="emit('close')"
  >
    <StatePanel
      v-if="loading"
      tone="loading"
      :title="t('adminLearning.activityLoading')"
      :message="t('adminLearning.activityLoadingHint')"
    />
    <StatePanel
      v-else-if="error"
      tone="error"
      :title="t('adminLearning.activityError')"
      :message="error"
      @retry="emit('retry')"
    />
    <template v-else-if="set">
      <StatusPill :label="t(STATUS_KEYS[set.status])" :tone="contentStatusTone(set.status)" />

      <section class="admin-section" :aria-labelledby="`${baseId}-preview`">
        <h3 :id="`${baseId}-preview`" class="admin-section-title">{{ t('adminLearning.preview') }}</h3>
        <dl class="kv-list">
          <dt>{{ t('adminLearning.level') }}</dt>
          <dd>{{ set.hskLevel ? t('hsk.number', { level: set.hskLevel }) : '—' }}</dd>
          <dt>{{ t(ITEM_LABEL_KEYS[set.type]) }}</dt>
          <dd>{{ set.type === 'TRACING' ? (set.strokeCount ?? 0) : set.items.length }}</dd>
          <template v-if="set.type === 'TRACING'">
            <dt>{{ t('adminLearning.faintCharacter') }}</dt>
            <dd>
              {{ t(set.stage === 'INDEPENDENT' ? 'adminLearning.faintAfterHint' : 'adminLearning.faintFromStart') }}
            </dd>
          </template>
          <!-- Nobody plays a draft: it has no "Played by" (A4.17). -->
          <template v-if="set.status !== 'DRAFT'">
            <dt>{{ t('adminLearning.playedBy') }}</dt>
            <dd>{{ t('adminLearning.learnersCount', { count: formatNumber(set.playedBy) }, set.playedBy) }}</dd>
          </template>
        </dl>
      </section>

      <section class="admin-section" :aria-labelledby="`${baseId}-history`" data-testid="set-details-history">
        <h3 :id="`${baseId}-history`" class="admin-section-title">{{ t('adminLearning.history') }}</h3>
        <ol class="row-list is-flush">
          <li v-for="(entry, index) in set.history" :key="index">
            <span class="row-list-copy">
              <strong class="row-list-title">{{ t(HISTORY_KEYS[entry.action]) }}</strong>
              <span class="row-list-meta">
                {{ entry.actor ?? t('adminLearning.platformTeam') }} · {{ formatDateTime(entry.at) }}
              </span>
            </span>
          </li>
        </ol>
      </section>
    </template>
    <template v-if="set && !loading && !error" #footer>
      <!-- By the buttons, not on the page under the drawer's scrim, nor below a long history. -->
      <p v-if="actionError" class="field-error" role="alert">{{ actionError }}</p>
      <p class="overlay-done" role="status">{{ saved ? t('adminLearning.activitySaved') : '' }}</p>
      <button
        v-for="(action, index) in ACTIONS[set.status]"
        :key="action"
        class="btn"
        :class="
          action === 'archive'
            ? 'btn-ghost'
            : index === ACTIONS[set.status].length - 1
              ? 'btn-primary'
              : 'btn-secondary'
        "
        type="button"
        :disabled="busy"
        :aria-busy="(busy && action === pressed) || undefined"
        :data-testid="`set-${action}`"
        @click="action === 'edit' ? emit('edit') : run(action)"
      >
        <IconGlyph v-if="action === 'edit'" name="edit" :size="16" />
        <IconGlyph v-else-if="action === 'archive' || action === 'restore'" name="archive" :size="16" />
        <span>{{ t(action === 'edit' ? 'common.edit' : `adminLearning.${action}`) }}</span>
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'

import { contentStatusTone } from '@/components/admin/adminDisplay'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { adminPracticeLibraryBundle } from '@/plugins/adminPracticeLibraryMessages'
import type { AdminPracticeSetDetail, PracticeHistoryAction, PracticeSetAction, PracticeType } from '@/types/learn'
import { formatDateTime, formatNumber } from '@/utils/format'
import { STATUS_KEYS } from '@/utils/learnLabels'

/**
 * A Practice set's details (A4.10, A4.17): its level and size, who played it once it was published, its history (what
 * happened, who and when), and what can be done with it now. By its buttons it says that a save led here, or why an
 * action on the set failed.
 */
defineProps<{
  set: AdminPracticeSetDetail | null
  loading: boolean
  error: string | null
  /** An action on the set is on its way. */
  busy: boolean
  /** Why the last action on this set failed. */
  actionError: string | null
  /** The set was just saved in the editor. */
  saved: boolean
}>()
const emit = defineEmits<{
  close: []
  retry: []
  edit: []
  action: [action: PracticeSetAction]
}>()

const { t } = useLocalMessages({ adminLearning: adminPracticeLibraryBundle })
const baseId = useId()

/** The action pressed last: only its button shows that it is on its way. */
const pressed = ref<PracticeSetAction | null>(null)

function run(action: PracticeSetAction): void {
  pressed.value = action
  emit('action', action)
}

// In each status the primary action comes last.
const ACTIONS = {
  PUBLISHED: ['archive', 'unpublish', 'edit'],
  DRAFT: ['archive', 'edit', 'publish'],
  ARCHIVED: ['restore'],
} as const

const HISTORY_KEYS: Readonly<Record<PracticeHistoryAction, string>> = {
  CREATED: 'adminLearning.historyCreated',
  UPDATED: 'adminLearning.historyUpdated',
  PUBLISHED: 'adminLearning.published',
  UNPUBLISHED: 'adminLearning.historyUnpublished',
  ARCHIVED: 'adminLearning.archived',
  RESTORED: 'adminLearning.historyRestored',
}

/** What a set's items are called in its facts. */
const ITEM_LABEL_KEYS: Readonly<Record<PracticeType, string>> = {
  FLASHCARDS: 'adminLearning.itemsCards',
  LISTENING: 'adminLearning.itemsQuestions',
  TRACING: 'adminLearning.strokes',
  DRAG_DROP: 'adminLearning.itemsSentences',
  MATCHING: 'adminLearning.itemsPairs',
  TYPING: 'adminLearning.itemsWords',
}
</script>
