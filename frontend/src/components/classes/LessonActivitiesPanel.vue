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
      :error="drawerError"
      @close="closeDrawer"
      @save="save"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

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

import { LessonOvertakenError, sendLessonChange } from './lessonChanges'
import LessonActivityDrawer from './LessonActivityDrawer.vue'
import { useLessonPanelGuard } from './useLessonPanelGuard'

/**
 * The Activities tab of the lesson editor: the 3 fixed activities every lesson has, in the order learners do them
 * (1 Flashcards, 2 Tracing, 3 Matching). Each slot shows, also before it is added; its Add or Edit opens the drawer for
 * that slot's type. Every change is saved at once to the lesson's working copy.
 */
const props = defineProps<{ editor: LessonEditor }>()
const emit = defineEmits<{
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
/** The open drawer: its slot's type, and the activity it edits (null to add it). */
const drawer = ref<{ type: ClassActivityType; activity: EditorActivity | null } | null>(null)
const { failure, error: drawerError } = useRequestFailure((reason) =>
  reason instanceof LessonOvertakenError
    ? t('lessonEditor.concurrentEdit')
    : resolveApiError(reason, t('lessonEditor.activities.error')),
)

const guardPanel = useLessonPanelGuard({
  lessonId: () => props.editor.lessonId,
  saving: busy,
  onSaving: (saving) => emit('saving', saving),
  onReset: () => {
    readAgain = false
    drawer.value = null
    failure.value = null
    busy.value = false
  },
})

/** Contents of the open slot sent without an answer: a lesson that holds one was saved from here, not elsewhere. */
const unconfirmed = new Set<string>()
let unconfirmedType: ClassActivityType | undefined
/** What was sent without an answer may be stored all the same: the slots show it once the lesson is read again. */
let readAgain = false

function open(type: ClassActivityType, activity: EditorActivity | null): void {
  if (!props.editor.editable || busy.value) return
  creation.reset()
  // Until then, the same slot opened again still goes on from what was sent for it.
  if (!readAgain || type !== unconfirmedType) unconfirmed.clear()
  unconfirmedType = type
  drawer.value = { type, activity }
  failure.value = null
}

async function closeDrawer(): Promise<void> {
  drawer.value = null
  readAgain ||= unconfirmed.size > 0
  if (!readAgain) return
  const shown = props.editor
  const { isCurrent } = guardPanel()
  const latest = await lessonEditorApi.get(shown.lessonId).catch(() => null)
  // An activity opened meanwhile is saved against the version it was opened from, or it would undo a change made
  // elsewhere unseen. The lesson is then read again when that one closes.
  if (!latest || !isCurrent() || busy.value || drawer.value || props.editor !== shown) return
  readAgain = false
  emit('updated', latest)
}

async function save(payload: ActivityPayload): Promise<void> {
  if (!props.editor.editable || !drawer.value || busy.value) return
  const { type, activity } = drawer.value
  const current = props.editor
  const slotOf = (lesson: LessonEditor) => lesson.activities.find((item) => item.type === type)
  const slotContent = (lesson: LessonEditor) => activityContent(slotOf(lesson))
  const { signal, isCurrent } = guardPanel()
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
        applied: (latest) => slotContent(latest) === activityContent(payload),
        // The slot still holds what the drawer was opened with (this activity, or none), or what it has sent since.
        stillApplies: (latest) =>
          latest.editable &&
          (slotContent(latest) === activityContent(activity) || unconfirmed.has(slotContent(latest))),
      },
      isCurrent,
    )
    if (!isCurrent()) return
    emit('updated', next)
    emit('notice', t('lessonEditor.activities.saved'))
    readAgain = false
    drawer.value = null
  } catch (reason) {
    if (isWriteOutcomeUnknown(reason)) unconfirmed.add(activityContent(payload))
    if (isCurrent()) failure.value = { reason }
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
</script>
