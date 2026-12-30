<template>
  <section class="panel authoring-card" aria-labelledby="admin-class-units-title">
    <div class="section-header">
      <h2 id="admin-class-units-title" class="card-title">{{ t('adminClasses.units.label') }}</h2>
      <!-- A class has its 2 units: then Add unit waits, and the note beside it says why. -->
      <div v-if="editable && units.length" class="btn-group is-sm">
        <span v-if="unitsFull" :id="`${baseId}-full`" class="type-caption" data-testid="units-full">
          {{ t('adminClasses.units.unitsFull') }}
        </span>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="writePending || unitsFull"
          :aria-describedby="unitsFull ? `${baseId}-full` : undefined"
          data-testid="add-unit"
          @click="openDialog({ kind: 'unit' })"
        >
          <IconGlyph name="plus" :size="16" />{{ t('adminClasses.units.addUnit') }}
        </button>
      </div>
    </div>

    <!-- Nothing yet: adding the first unit is the main task here when editable; archived classes stay read-only. -->
    <StatePanel
      v-if="!units.length"
      tone="empty"
      icon="layers"
      :title="t(editable ? 'adminClasses.units.firstUnit' : 'adminClasses.units.noUnits')"
      :message="t(editable ? 'adminClasses.units.firstUnitHint' : 'adminClasses.units.noUnitsArchived')"
    >
      <template v-if="editable" #actions>
        <button
          type="button"
          class="btn btn-primary"
          data-testid="add-first-unit"
          :disabled="writePending"
          @click="openDialog({ kind: 'unit' })"
        >
          <IconGlyph name="plus" :size="16" />{{ t('adminClasses.units.addUnit') }}
        </button>
      </template>
    </StatePanel>

    <p v-if="moveError" class="field-error" role="alert">{{ moveError }}</p>
    <ol v-if="units.length" class="class-units">
      <li v-for="(unit, unitIndex) in units" :key="unit.id" class="class-unit" data-testid="class-unit">
        <div class="class-unit-head">
          <span class="authoring-tile" aria-hidden="true">{{ unitIndex + 1 }}</span>
          <div class="row-list-copy">
            <h3 class="row-list-title">{{ unit.title }}</h3>
            <span v-if="!unit.lessons.length" class="row-list-meta">{{ t('adminClasses.units.noLessons') }}</span>
          </div>
          <button
            v-if="editable"
            type="button"
            class="btn btn-ghost btn-sm"
            :aria-label="t('adminClasses.units.renameLabel', { title: unit.title })"
            :disabled="writePending"
            @click="openDialog({ kind: 'rename', unit })"
          >
            <IconGlyph name="edit" :size="16" />{{ t('adminClasses.units.rename') }}
          </button>
        </div>

        <div class="class-unit-body">
          <ul v-if="unit.lessons.length" class="row-list">
            <li v-for="(lesson, lessonIndex) in unit.lessons" :key="lesson.id" data-testid="class-lesson">
              <div class="row-list-copy">
                <span class="row-list-title" :title="lesson.title">{{ lesson.title }}</span>
                <span v-if="lesson.hasUnpublishedChanges" class="row-list-meta">
                  {{ t('adminClasses.units.unpublishedChanges') }}
                </span>
              </div>
              <div class="row-list-actions">
                <button
                  v-if="editable && lessonIndex > 0"
                  :id="`${baseId}-move-${lesson.id}`"
                  type="button"
                  class="btn btn-ghost btn-icon btn-sm"
                  :title="t('adminClasses.units.moveEarlierLabel', { title: lesson.title })"
                  :aria-label="t('adminClasses.units.moveEarlierLabel', { title: lesson.title })"
                  :disabled="writePending"
                  :data-testid="`move-earlier-${lesson.id}`"
                  @click="moveEarlier(unit, lesson.id, lessonIndex - 1)"
                >
                  <IconGlyph name="chevronUp" :size="16" />
                </button>
                <StatusPill
                  :label="t(`adminClasses.statuses.${lesson.status}`)"
                  :tone="contentStatusTone(lesson.status)"
                />
                <RouterLink
                  v-if="editable"
                  :id="`${baseId}-edit-${lesson.id}`"
                  class="btn btn-secondary btn-sm"
                  :to="{ name: 'admin-lesson', params: { classId, lessonId: lesson.id } }"
                  :data-testid="`edit-lesson-${lesson.id}`"
                  :aria-label="
                    t(lesson.status === 'ARCHIVED' ? 'adminClasses.list.openLabel' : 'adminClasses.units.editLabel', {
                      title: lesson.title,
                    })
                  "
                >
                  <IconGlyph :name="lesson.status === 'ARCHIVED' ? 'chevronRight' : 'edit'" :size="16" />{{
                    t(lesson.status === 'ARCHIVED' ? 'common.open' : 'common.edit')
                  }}
                </RouterLink>
              </div>
            </li>
          </ul>
          <div v-if="editable" class="class-unit-add">
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              :aria-label="t('adminClasses.units.addLessonLabel', { title: unit.title })"
              :disabled="writePending"
              @click="openDialog({ kind: 'lesson', unit })"
            >
              <IconGlyph name="plus" :size="16" />{{ t('adminClasses.units.addLesson') }}
            </button>
          </div>
        </div>
      </li>
    </ol>

    <AppOverlay
      :open="textDialog !== null"
      :title="t(dialogKeys.title)"
      :busy="busy"
      test-id="unit-dialog"
      @close="closeDialog"
    >
      <form :id="baseId" class="form-grid" novalidate @submit.prevent="confirmText">
        <div class="field">
          <label class="field-label" :for="`${baseId}-text`">
            {{ t(dialogKeys.label) }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            :id="`${baseId}-text`"
            ref="textField"
            v-model="textValue"
            class="input"
            required
            maxlength="200"
            :disabled="busy"
            :placeholder="t(dialogKeys.placeholder)"
            :aria-invalid="Boolean(textError)"
            :aria-describedby="textError ? `${baseId}-error` : undefined"
            data-autofocus
            @blur="validateText"
          />
          <p v-if="textError" :id="`${baseId}-error`" class="field-error" role="alert">{{ textError }}</p>
        </div>
        <p v-if="dialogError" class="field-error" role="alert">{{ dialogError }}</p>
      </form>
      <template #footer>
        <!-- A press on a footer button keeps the focus in the field: its check on blur would move the footer mid-click. -->
        <button type="button" class="btn btn-secondary" :disabled="busy" @mousedown.prevent @click="closeDialog">
          {{ t('common.cancel') }}
        </button>
        <button
          type="submit"
          class="btn btn-primary"
          :form="baseId"
          :disabled="busy || Boolean(textError)"
          :aria-busy="busy"
          data-testid="unit-dialog-confirm"
          @mousedown.prevent
        >
          {{ t(dialogKeys.confirm) }}
        </button>
      </template>
    </AppOverlay>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { adminClassesApi } from '@/api/adminClasses'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { adminClassesMessages } from '@/plugins/adminClassesMessages'
import type { AdminClassPage, AdminUnit } from '@/types/adminClasses'
import { apiErrorStatus, isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { holdsFields, versionedSave } from '@/utils/versionedSave'

import { contentStatusTone } from './adminDisplay'

/**
 * The Lessons tab of a class page: numbered units with their lessons and statuses; adding and renaming units, adding
 * lessons and moving a lesson up in its unit. A class has 2 units, so Add unit stops there. An
 * archived class shows them read-only.
 */
const props = defineProps<{
  classId: number
  units: readonly AdminUnit[]
  /** The class's version, which a change of the lesson order must still find. */
  updatedAt: string
  editable: boolean
  classSaving?: boolean
  /** Reads the class again after a refusal. True when it was changed or deleted elsewhere: the page shows and says that. */
  showLatest: () => Promise<boolean>
}>()
const emit = defineEmits<{
  reload: []
  updated: [page: AdminClassPage]
  lessonCreated: [lessonId: number]
  notice: [message: string]
}>()

/** The units of a class (Library · UI rules, Classes); the server refuses a third. */
const MAX_UNITS = 2

const { t } = useLocalMessages({ adminClasses: adminClassesMessages })
const baseId = useId()

const unitsFull = computed(() => props.units.length >= MAX_UNITS)

type TextDialog = { kind: 'unit' } | { kind: 'rename' | 'lesson'; unit: AdminUnit }

/** Adding and renaming a unit ask for the same field: the unit's title. */
const UNIT_FIELD_KEYS = {
  label: 'adminClasses.units.unitTitle',
  placeholder: 'adminClasses.units.unitPlaceholder',
  missing: 'adminClasses.units.unitMissing',
  error: 'adminClasses.units.unitError',
}
/** The words of each dialog: its title and button, and its field's label, example, missing text and failure. */
const DIALOG_KEYS = {
  unit: { title: 'adminClasses.units.addUnitTitle', confirm: 'adminClasses.units.addUnit', ...UNIT_FIELD_KEYS },
  rename: { title: 'adminClasses.units.renameUnitTitle', confirm: 'adminClasses.units.save', ...UNIT_FIELD_KEYS },
  lesson: {
    title: 'adminClasses.units.addLessonTitle',
    confirm: 'adminClasses.units.addLesson',
    label: 'adminClasses.units.lessonTitle',
    placeholder: 'adminClasses.units.lessonPlaceholder',
    missing: 'adminClasses.units.lessonMissing',
    error: 'adminClasses.units.lessonError',
  },
}

const creation = retryableSubmission()
const unitIn = (page: AdminClassPage, unitId: number) => page.units.find(({ id }) => id === unitId)
const renaming = versionedSave<AdminClassPage, { unitId: number; title: string }>(
  () => adminClassesApi.classPage(props.classId),
  (page, { unitId, title }) => holdsFields(unitIn(page, unitId) ?? {}, { title }),
)
const busy = ref(false)
const writePending = computed(() => props.classSaving || busy.value)
defineExpose({ busy })
const textDialog = ref<TextDialog | null>(null)
const textValue = ref('')
const dialogTitle = computed(() => formText(textValue.value))
const textField = ref<HTMLInputElement | null>(null)
const { failure, error: dialogError } = useRequestFailure()
const { isUnmounted, guardRequest } = useStaleGuard()

const dialogKeys = computed(() => DIALOG_KEYS[textDialog.value?.kind ?? 'unit'])

const {
  error: textError,
  validate: validateText,
  reset: resetTextError,
} = useFieldCheck(dialogTitle, (value) => (value ? null : t(dialogKeys.value.missing)))

watch(textValue, () => {
  failure.value = null
})

let unconfirmed = false
/** What was sent without an answer may be stored all the same: the list behind the dialog then shows it. */
function closeDialog(): void {
  textDialog.value = null
  if (unconfirmed) emit('reload')
}

function openDialog(dialog: TextDialog): void {
  creation.reset()
  renaming.reset()
  unconfirmed = false
  textDialog.value = dialog
  textValue.value = dialog.kind === 'rename' ? dialog.unit.title : ''
  resetTextError()
  failure.value = null
}

const { failure: moveFailure, error: moveError } = useRequestFailure()
// What it said was about the version before.
watch(
  () => props.updatedAt,
  () => {
    moveFailure.value = null
  },
)

const overtaken = async (reason: unknown): Promise<boolean> =>
  [404, 409].includes(apiErrorStatus(reason) ?? 0) && (await props.showLatest())

/** The lesson keeps the focus on its new row, so it can be moved on with the same key; the first one has only Edit. */
async function moveEarlier(unit: AdminUnit, lessonId: number, index: number): Promise<void> {
  if (writePending.value || !props.editable) return
  const isStale = guardRequest()
  busy.value = true
  moveFailure.value = null
  try {
    const position = { unitId: unit.id, index }
    const page = await adminClassesApi.moveLessonEarlier(props.classId, lessonId, position, props.updatedAt)
    if (isStale()) return
    emit('updated', page)
    emit('notice', t('adminClasses.units.lessonMoved'))
  } catch (reason) {
    if (isStale()) return
    const changedElsewhere = await overtaken(reason)
    if (!changedElsewhere && !isStale()) {
      moveFailure.value = { reason, fallback: () => t('adminClasses.units.moveError') }
    }
  } finally {
    if (!isUnmounted()) busy.value = false
  }
  const control = (name: 'move' | 'edit') => document.getElementById(`${baseId}-${name}-${lessonId}`)
  await restoreFocusIfDropped(
    () => control('move') ?? control('edit'),
    () => !isStale(),
    { preventScroll: true },
  )
}

async function confirmText(): Promise<void> {
  const dialog = textDialog.value
  if (!dialog || writePending.value || !props.editable) return
  if (!validateText()) {
    textField.value?.focus()
    return
  }
  const title = dialogTitle.value
  const isStale = guardRequest()
  busy.value = true
  failure.value = null
  try {
    if (dialog.kind === 'lesson') {
      const editor = await creation.send(['lesson', dialog.unit.id, title], (id) =>
        adminClassesApi.addLesson(dialog.unit.id, title, id),
      )
      if (isStale()) return
      textDialog.value = null
      emit('lessonCreated', editor.lessonId)
      return
    }
    const page =
      dialog.kind === 'rename'
        ? await renaming.send({ unitId: dialog.unit.id, title }, (own) =>
            adminClassesApi.renameUnit(
              dialog.unit.id,
              title,
              (own && unitIn(own, dialog.unit.id))?.updatedAt ?? dialog.unit.updatedAt,
            ),
          )
        : await creation.send(['unit', props.classId, title], (id) => adminClassesApi.addUnit(props.classId, title, id))
    if (isStale()) return
    emit('updated', page)
    emit('notice', dialog.kind === 'rename' ? t('adminClasses.units.unitRenamed') : t('adminClasses.units.unitAdded'))
    textDialog.value = null
  } catch (reason) {
    if (isStale()) return
    if (isWriteOutcomeUnknown(reason)) unconfirmed = true
    const changedElsewhere = await overtaken(reason)
    if (isStale()) return
    if (changedElsewhere) textDialog.value = null
    else failure.value = { reason, fallback: () => t(DIALOG_KEYS[dialog.kind].error) }
  } finally {
    if (!isUnmounted()) busy.value = false
  }
}
</script>
