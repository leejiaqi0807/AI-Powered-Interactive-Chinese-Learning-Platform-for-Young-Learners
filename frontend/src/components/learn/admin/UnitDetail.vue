<template>
  <AppOverlay
    variant="drawer"
    :title="unitTitle || t(detail.error.value ? 'adminLearning.unitError' : 'adminLearning.unitLoading')"
    :subtitle="unitMeta"
    :loading="detail.loading.value"
    :busy="busy"
    test-id="unit-detail"
    @close="emit('close')"
  >
    <ResourcePanel
      v-if="detail.loading.value || detail.error.value"
      :resource="detail"
      :loading-title="t('adminLearning.unitLoading')"
      :loading-message="t('adminLearning.unitLoadingHint')"
      :error-title="t('adminLearning.unitError')"
    />
    <section v-else-if="unit" class="admin-section" :aria-labelledby="`${baseId}-lessons`">
      <h3 :id="`${baseId}-lessons`" class="admin-section-title">{{ t('adminLearning.lessons') }}</h3>
      <ol class="row-list">
        <li v-for="stop in stops" :key="stop.id">
          <span class="admin-path-stop">
            <span class="admin-step" aria-hidden="true">
              <IconGlyph v-if="stop.icon" :name="stop.icon" :size="14" />
              <template v-else>{{ stop.number }}</template>
            </span>
            <span class="row-list-copy">
              <span class="row-list-title"><CjkText :text="stop.title" /></span>
              <span class="row-list-meta">{{ stop.meta }}</span>
            </span>
          </span>
        </li>
      </ol>
    </section>
    <template v-if="unit" #footer>
      <!-- By the buttons, not on the page under the drawer's scrim, nor below a long list. -->
      <p v-if="actionError" class="field-error" role="alert">{{ actionError }}</p>
      <p class="overlay-done" role="status">
        {{ changed ? t(`adminLearning.${changed}`, { title: unitTitle }) : '' }}
      </p>
      <button class="btn btn-secondary" type="button" :disabled="busy" @click="emit('close')">
        {{ t('common.close') }}
      </button>
      <button
        v-if="published"
        class="btn btn-secondary"
        type="button"
        :disabled="busy"
        :aria-busy="busy || undefined"
        data-testid="unit-unpublish"
        @click="confirming = true"
      >
        {{ t('adminLearning.unpublish') }}
      </button>
      <button
        v-else
        class="btn btn-primary"
        type="button"
        :disabled="busy"
        :aria-busy="busy || undefined"
        data-testid="unit-publish"
        @click="confirming = true"
      >
        {{ t('adminLearning.publish') }}
      </button>
    </template>
  </AppOverlay>

  <ConfirmDialog
    :open="confirming"
    :title="t(published ? 'adminLearning.unpublishUnitTitle' : 'adminLearning.publishUnitTitle', { title: unitTitle })"
    :message="t(published ? 'adminLearning.unpublishUnitMessage' : 'adminLearning.publishUnitMessage')"
    :confirm-label="t(published ? 'adminLearning.unpublishUnit' : 'adminLearning.publishUnit')"
    :cancel-label="t(published ? 'adminLearning.keepPublished' : 'adminLearning.keepDraft')"
    :busy="busy"
    @confirm="changeStatus(!published)"
    @cancel="confirming = false"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'

import { adminLearningApi } from '@/api/learn'
import AppOverlay from '@/components/common/AppOverlay.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { adminLearningPathBundle } from '@/plugins/adminLearningPathMessages'
import type { LessonKind } from '@/types/learn'
import { apiErrorStatus } from '@/utils/apiError'

import { unitDrawerMeta } from './unitLessons'

/**
 * One unit of the admin Learning path, in a drawer (A4.02): its stops in order (kind, minutes, XP), whether learners see
 * it, and publish / unpublish. Both ask first: a new unit comes before the next lesson of the learners who are further
 * on, and one that is unpublished leaves everyone's path. The drawer stays open and says what a change did or why it
 * failed. The page mounts it for one opening, so it reads its unit once.
 */
const props = defineProps<{ unitId: number }>()
const emit = defineEmits<{
  close: []
  /** The unit changed here, or elsewhere meanwhile: the page's list is out of date. */
  changed: []
}>()

const { t } = useLocalMessages({ adminLearning: adminLearningPathBundle })
const baseId = useId()
const { isUnmounted, guardRequest } = useStaleGuard()

const detail = useResource(() => adminLearningApi.unit(props.unitId))
const busy = ref(false)
const confirming = ref(false)
const { failure: actionFailure, error: actionError } = useRequestFailure()
/** What the last change did (its message). */
const changed = ref<'unitPublished' | 'unitUnpublished' | null>(null)

const unit = computed(() => detail.data.value?.unit ?? null)
const published = computed(() => unit.value?.status === 'PUBLISHED')

const unitTitle = computed(() => {
  const value = unit.value
  return value ? t('adminLearning.unitTitle', { number: value.number, title: value.title, titleZh: value.titleZh }) : ''
})

const unitMeta = computed(() => (unit.value ? unitDrawerMeta(t, unit.value) : ''))

const KIND_KEYS: Readonly<Record<Exclude<LessonKind, 'BONUS'>, string>> = {
  LESSON: 'adminLearning.kindLesson',
  REVIEW: 'adminLearning.kindReview',
  CHECKPOINT: 'adminLearning.kindCheckpoint',
}

/** The stops as learners meet them: numbered lessons/reviews; bonus chests (star) and checkpoints (trophy) are unnumbered. */
const stops = computed(() => {
  let number = 0
  return (detail.data.value?.lessons ?? []).map((stop) => {
    if (stop.kind === 'BONUS') {
      return {
        id: stop.id,
        number: null,
        icon: 'star' as const,
        title: stop.title,
        meta: t('adminLearning.bonusMeta', { lesson: number }),
      }
    }
    const checkpoint = stop.kind === 'CHECKPOINT'
    if (!checkpoint) number += 1
    return {
      id: stop.id,
      number: checkpoint ? null : number,
      icon: checkpoint ? ('trophy' as const) : null,
      title: stop.title,
      meta: t('adminLearning.stopMeta', { kind: t(KIND_KEYS[stop.kind]), minutes: stop.minutes, xp: stop.xpReward }),
    }
  })
})

async function changeStatus(publish: boolean): Promise<void> {
  if (busy.value || !unit.value) return
  busy.value = true
  const isStale = guardRequest()
  actionFailure.value = null
  changed.value = null
  try {
    const updated = await adminLearningApi.setUnitPublished(props.unitId, publish, unit.value.updatedAt)
    if (isStale()) return
    detail.replace(updated)
    emit('changed')
    // The drawer is inert under its confirmation, and an inert live region is not announced.
    confirming.value = false
    await nextTick()
    changed.value = publish ? 'unitPublished' : 'unitUnpublished'
  } catch (reason) {
    if (isStale()) return
    actionFailure.value = { reason, fallback: () => t('adminLearning.saveFailed') }
    if (apiErrorStatus(reason) === 409) {
      void detail.clearAndReload()
      emit('changed')
    }
  } finally {
    if (!isUnmounted()) {
      busy.value = false
      confirming.value = false
    }
  }
}
</script>
