<template>
  <section class="panel authoring-card" aria-labelledby="lesson-activities-title">
    <div class="authoring-card-head">
      <h2 id="lesson-activities-title" class="card-title">{{ t('lessonEditor.activities.title') }}</h2>
      <p class="type-caption">
        {{ t('lessonEditor.activities.subtitle', { activities: CLASS_ACTIVITY_TYPES.length }) }}
      </p>
    </div>
    <ol class="row-list">
      <li v-for="slot in slots" :key="slot.type" data-testid="activity-slot">
        <div class="lesson-activity-lead">
          <span class="authoring-tile" aria-hidden="true">{{ slot.number }}</span>
          <span class="authoring-tile" aria-hidden="true"
            ><IconGlyph :name="ACTIVITY_ICONS[slot.type]" :size="16"
          /></span>
          <div v-if="slot.activity" class="row-list-copy">
            <strong class="row-list-title"><CjkText :text="slot.activity.title" /></strong>
            <span class="row-list-meta">{{ t(`practiceType.${slot.type}`) }}</span>
          </div>
          <div v-else class="row-list-copy">
            <strong class="row-list-title">{{ t(`practiceType.${slot.type}`) }}</strong>
            <span class="row-list-meta">{{ t('lessonEditor.activities.notAdded') }}</span>
          </div>
        </div>
        <div v-if="editor.editable" class="row-list-actions">
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            :aria-label="
              slot.activity
                ? t('lessonEditor.activities.editLabel', { title: slot.activity.title })
                : t('lessonEditor.activities.addLabel', {
                    number: slot.number,
                    type: t(`practiceType.${slot.type}`),
                  })
            "
            :data-testid="slot.activity ? undefined : `add-activity-${slot.number}`"
            @click="open(slot.type, slot.activity)"
          >
            <IconGlyph :name="slot.activity ? 'edit' : 'plus'" :size="16" />{{
              slot.activity ? t('common.edit') : t('lessonEditor.activities.add')
            }}
          </button>
        </div>
      </li>
    </ol>

    <LessonActivityDrawer
      v-if="drawer"
      :type="drawer.type"
      :activity="drawer.activity"
      :busy="busy"
      :read-only="!editor.editable"
      :error="drawerError"
      @close="closeDrawer"
      @save="save"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'

import { lessonEditorApi } from '@/api/adminClasses'
import IconGlyph from '@/components/common/IconGlyph.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { lessonEditorMessages } from '@/plugins/lessonEditorMessages'
import type { ActivityPayload, EditorActivity, LessonEditor } from '@/types/adminClasses'
import { CLASS_ACTIVITY_TYPES, type ClassActivityType } from '@/types/classes'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { ACTIVITY_ICONS } from '@/utils/classes'
import { activityContent } from '@/utils/lessonEditor'
import { retryableSubmission } from '@/utils/retryableSubmission'

import { LessonOvertakenError, lessonRemoved, sendLessonChange, trackDrawerChanges } from './lessonChanges'
import LessonActivityDrawer from './LessonActivityDrawer.vue'
import { useLessonPanelGuard } from './useLessonPanelGuard'

/**
 * The Activities tab of the lesson editor: the 3 fixed activities every lesson has, in the order learners do them
 * (1 Flashcards, 2 Tracing, 3 Matching). Each slot shows, also before it is added; its Add or Edit opens the drawer for
 * that slot's type. Every change is saved at once to the lesson's working copy.
 */
const props = defineProps<{ editor: LessonEditor }>()
const emit = defineEmits<{
  removed: []
  updated: [editor: LessonEditor]
  notice: [message: string]
  /** A save starts (true) or ends (false); the editor's tabs wait for it. */
  saving: [saving: boolean]
}>()

const { t } = useLocalMessages({ lessonEditor: lessonEditorMessages })

const slots = computed(() =>
  CLASS_ACTIVITY_TYPES.map((type, index) => ({
    type,
    number: index + 1,
    activity: props.editor.activities.find((activity) => activity.type === type) ?? null,
  })),
)

const creation = retryableSubmission()
const busy = ref(false)
/** Save against the version the drawer opened on, including when its slot was empty. */
const drawer = shallowRef<{
  lesson: LessonEditor
  type: ClassActivityType
  activity: EditorActivity | null
} | null>(null)
const { failure, error: drawerError } = useRequestFailure((reason) =>
  reason instanceof LessonOvertakenError
    ? t('lessonEditor.changedInDrawer')
    : resolveApiError(reason, t('lessonEditor.activities.error')),
)

const { signal, isCurrent } = useLessonPanelGuard(busy, (saving) => emit('saving', saving))

const changes = trackDrawerChanges({
  editor: () => props.editor,
  isCurrent,
  canRefresh: () => !busy.value && !drawer.value,
  update: (latest) => emit('updated', latest),
})

function open(type: ClassActivityType, activity: EditorActivity | null): void {
  if (!props.editor.editable || busy.value) return
  creation.reset()
  changes.open(type)
  drawer.value = { lesson: props.editor, type, activity }
  failure.value = null
}

function closeDrawer(): Promise<void> {
  drawer.value = null
  return changes.refreshOnClose()
}

async function save(payload: ActivityPayload): Promise<void> {
  if (!props.editor.editable || !drawer.value || busy.value) return
  const { lesson: current, type, activity } = drawer.value
  const slotOf = (lesson: LessonEditor) => lesson.activities.find((item) => item.type === type)
  const slotContent = (lesson: LessonEditor) => activityContent(slotOf(lesson))
  const submitted = activityContent(payload)
  if (!isCurrent()) return
  busy.value = true
  failure.value = null
  try {
    const next = await sendLessonChange(
      current,
      {
        send: (version) => {
          const stored = slotOf(version) ?? activity
          return stored
            ? lessonEditorApi.updateActivity(version, stored.id, payload)
            : creation.send([version.lessonId, payload], (key) => lessonEditorApi.addActivity(version, payload, key))
        },
        applied: (latest) => slotContent(latest) === submitted,
        // The slot still holds what the drawer was opened with (this activity, or none), or what it has sent since.
        stillApplies: (latest) => {
          const stored = slotContent(latest)
          return latest.editable && (stored === activityContent(activity) || changes.unconfirmed.has(stored))
        },
      },
      isCurrent,
    )
    if (!isCurrent()) return
    emit('updated', next)
    emit('notice', t('lessonEditor.activities.saved'))
    changes.reset()
    drawer.value = null
  } catch (reason) {
    if (!isCurrent()) return
    if (lessonRemoved(reason)) emit('removed')
    // The drawer keeps the edits. The page behind it already has what it opens with next time.
    if (reason instanceof LessonOvertakenError) emit('updated', reason.latest)
    if (isWriteOutcomeUnknown(reason)) changes.unconfirmed.add(submitted)
    failure.value = { reason }
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
</script>
