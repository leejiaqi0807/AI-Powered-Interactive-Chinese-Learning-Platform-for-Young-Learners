<template>
  <div class="lesson-with-rail">
    <div class="page-stack">
      <section class="panel authoring-card" aria-labelledby="lesson-details-title">
        <h2 id="lesson-details-title" class="card-title">{{ t('lessonEditor.details.title') }}</h2>
        <div class="form-grid two">
          <div class="field">
            <label class="field-label" for="lesson-title">
              {{ t('lessonEditor.fields.title') }}<span class="required-mark" aria-hidden="true">*</span>
            </label>
            <input
              id="lesson-title"
              v-model="title"
              class="input"
              maxlength="200"
              required
              :disabled="!editor.editable && !removed"
              :readonly="removed"
              :aria-invalid="Boolean(titleError)"
              :aria-describedby="titleError ? 'lesson-title-error' : undefined"
              @blur="emit('blurTitle')"
            />
            <p v-if="titleError" id="lesson-title-error" class="field-error" role="alert">{{ titleError }}</p>
          </div>
          <div class="field">
            <label class="field-label" for="lesson-unit">
              {{ t('lessonEditor.details.unit') }}<span class="required-mark" aria-hidden="true">*</span>
            </label>
            <select
              id="lesson-unit"
              v-model="unitId"
              class="select"
              :disabled="!editor.editable"
              :aria-describedby="editor.status === 'PUBLISHED' && editor.editable ? 'lesson-unit-hint' : undefined"
            >
              <option v-for="unit in editor.units" :key="unit.id" :value="unit.id">
                {{ unitNames.get(unit.id) }}
              </option>
            </select>
            <p v-if="editor.status === 'PUBLISHED' && editor.editable" id="lesson-unit-hint" class="field-hint">
              {{ t('lessonEditor.details.unitMoveLive') }}
            </p>
          </div>
        </div>
      </section>

      <section class="panel authoring-card" aria-labelledby="lesson-phrases-title">
        <div class="section-header">
          <h2 id="lesson-phrases-title" class="card-title">{{ t('lessonEditor.phrases.title') }}</h2>
          <button
            v-if="editor.editable && keyPhrases.length < MAX_KEY_PHRASES"
            ref="addPhraseButton"
            type="button"
            class="btn btn-secondary btn-sm"
            @click="addPhrase"
          >
            <IconGlyph name="plus" :size="16" />{{ t('lessonEditor.phrases.add') }}
          </button>
        </div>
        <p v-if="!keyPhrases.length" class="type-caption">{{ t('lessonEditor.phrases.empty') }}</p>
        <div
          v-else
          ref="phrasesGroup"
          class="lesson-phrases"
          role="group"
          :aria-label="t('lessonEditor.phrases.label')"
        >
          <div class="lesson-phrase-row is-head" aria-hidden="true">
            <span />
            <span v-for="column in phraseColumns" :key="column.key">{{ column.label }}</span>
            <span />
          </div>
          <div v-for="(phrase, index) in keyPhrases" :key="index" class="lesson-phrase-row" data-row-item>
            <span class="authoring-tile" aria-hidden="true">{{ index + 1 }}</span>
            <label v-for="column in phraseColumns" :key="column.key" class="lesson-phrase-field">
              <span class="lesson-phrase-label">{{ column.label }}</span>
              <input
                v-model="phrase[column.key]"
                class="input"
                :class="{ 'cjk-text': column.key === 'chinese' }"
                :maxlength="column.maxlength"
                :readonly="!editor.editable"
                :aria-label="`${t('lessonEditor.phrases.rowLabel', { number: index + 1 })}: ${column.label}`"
              />
            </label>
            <button
              v-if="editor.editable"
              type="button"
              class="btn btn-ghost btn-icon btn-sm"
              data-row-remove
              :aria-label="t('lessonEditor.phrases.remove', { number: index + 1 })"
              :title="t('lessonEditor.phrases.remove', { number: index + 1 })"
              @click="removePhrase(index)"
            >
              <IconGlyph name="trash" :size="16" />
            </button>
          </div>
        </div>
      </section>
    </div>

    <section class="panel authoring-card" aria-labelledby="lesson-video-title">
      <div class="authoring-card-head">
        <h2 id="lesson-video-title" class="card-title">{{ t('lessonEditor.video.title') }}</h2>
        <p v-if="!editor.video" class="type-caption">{{ t('lessonEditor.video.none') }}</p>
      </div>
      <div v-if="editor.video" class="lesson-video-file">
        <span class="row-list-copy">
          <strong class="row-list-title">{{ editor.video.title }}</strong>
          <span v-if="editor.video.durationSeconds" class="row-list-meta">
            {{ formatClock(editor.video.durationSeconds) }}
          </span>
        </span>
        <button
          v-if="editor.editable"
          ref="removeVideoButton"
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="videoBusy"
          :aria-busy="removingVideo || undefined"
          :aria-label="t('lessonEditor.video.removeLabel', { title: editor.video.title })"
          :aria-describedby="videoError ? 'lesson-video-error' : undefined"
          @click="confirmingRemoval = true"
        >
          {{ t('lessonEditor.video.remove') }}
        </button>
      </div>
      <div v-if="editor.editable" class="field">
        <label id="lesson-video-file-label" class="field-label" for="lesson-video-file">
          {{ editor.video ? t('lessonEditor.video.replace') : t('lessonEditor.video.add') }}
        </label>
        <FileField
          id="lesson-video-file"
          ref="videoFileField"
          labelled-by="lesson-video-file-label"
          :file-label="pendingVideo?.file.name"
          :accept="uploadAccept('video')"
          :disabled="videoBusy"
          :aria-busy="uploadingVideo"
          :aria-describedby="
            videoError
              ? 'lesson-video-error lesson-video-file-hint'
              : pendingVideo
                ? 'lesson-video-picture'
                : 'lesson-video-file-hint'
          "
          @change="pickVideo"
        />
        <p id="lesson-video-file-hint" class="field-hint">
          {{ uploadingVideo ? t('lessonEditor.video.uploading') : videoFileHint }}
        </p>
        <p v-if="videoError" id="lesson-video-error" class="field-error" role="alert">{{ videoError }}</p>
        <template v-if="pendingVideo">
          <p id="lesson-video-picture" class="field-hint" role="status">
            {{ t('lessonEditor.video.noPicture', { name: pendingVideo.file.name }) }}
          </p>
          <button
            ref="confirmVideoButton"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="videoBusy"
            @click="writeVideo(pendingVideo)"
          >
            {{ t('lessonEditor.video.uploadAnyway') }}
          </button>
        </template>
      </div>
    </section>
    <ConfirmDialog
      :open="confirmingRemoval"
      :title="t('lessonEditor.video.removeTitle')"
      :message="t('lessonEditor.video.removeMessage', { title: editor.video?.title ?? '' })"
      :confirm-label="t('lessonEditor.video.remove')"
      :cancel-label="t('lessonEditor.video.removeKeep')"
      tone="danger"
      @cancel="confirmingRemoval = false"
      @confirm="removeVideo"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { lessonEditorApi } from '@/api/adminClasses'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import FileField from '@/components/common/FileField.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { lessonEditorMessages } from '@/plugins/lessonEditorMessages'
import type { LessonEditor } from '@/types/adminClasses'
import type { KeyPhrase } from '@/types/classes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { focusAfterRowEdit } from '@/utils/focusRowList'
import { formatClock, formatFileSize } from '@/utils/format'
import { formText, hasVisibleText } from '@/utils/formText'
import { operationId } from '@/utils/retryableSubmission'
import { truncateText } from '@/utils/truncateText'
import { uploadAccept, uploadFileIssue } from '@/utils/uploadFormat'
import { probeVideoMetadata } from '@/utils/videoMetadata'

import { type LessonChange, LessonOvertakenError, lessonRemoved, sendLessonChange } from './lessonChanges'
import { useLessonPanelGuard } from './useLessonPanelGuard'

const VIDEO_TITLE_MAX_LENGTH = 200
/** The server's limit for a lesson's key phrases (LessonContent). */
const MAX_KEY_PHRASES = 30

const title = defineModel<string>('title', { required: true })
const unitId = defineModel<number | null>('unitId', { required: true })
const keyPhrases = defineModel<KeyPhrase[]>('keyPhrases', { required: true })

const props = defineProps<{
  editor: LessonEditor
  unitNames: ReadonlyMap<number, string>
  titleError: string | null
  writePending: boolean
  removed?: boolean
}>()
const emit = defineEmits<{
  removed: []
  blurTitle: []
  updated: [editor: LessonEditor]
  notice: [message: string]
  /** Emitted synchronously when a video upload or removal starts/ends so the editor's tab guard waits for it. */
  saving: [saving: boolean]
}>()

const { t } = useLocalMessages({ lessonEditor: lessonEditorMessages })

const phraseColumns = computed(
  () =>
    [
      { key: 'chinese', label: t('lessonEditor.fields.chinese'), maxlength: 100 },
      { key: 'pinyin', label: t('lessonEditor.fields.pinyin'), maxlength: 200 },
      { key: 'meaning', label: t('lessonEditor.fields.meaning'), maxlength: 300 },
    ] as const,
)

const addPhraseButton = ref<HTMLButtonElement | null>(null)
const phrasesGroup = ref<HTMLDivElement | null>(null)
const removeVideoButton = ref<HTMLButtonElement | null>(null)
const videoFileField = ref<{ input: HTMLInputElement | null } | null>(null)
const confirmVideoButton = ref<HTMLButtonElement | null>(null)
const videoOperation = ref<'upload' | 'remove' | null>(null)
const videoBusy = computed(() => props.writePending || videoOperation.value !== null)
const uploadingVideo = computed(() => videoOperation.value === 'upload')
const removingVideo = computed(() => videoOperation.value === 'remove')
const { failure, error: videoError } = useRequestFailure()
/** A file that was looked into; its length is null when the browser cannot tell. */
interface VideoUpload {
  file: File
  title: string
  durationSeconds: number | null
}
const pendingVideo = ref<VideoUpload | null>(null)
const confirmingRemoval = ref(false)
function clearConfirmations(): void {
  pendingVideo.value = null
  confirmingRemoval.value = false
}

// Neither permission to replace a video nor permission to remove it transfers to another recording.
watch([() => props.editor.video?.id, () => props.editor.editable], clearConfirmations)
const videoFileHint = computed(() =>
  t('lessonEditor.video.fileHint', { max: formatFileSize(props.editor.videoUploadMaxBytes) }),
)

const { signal, isCurrent } = useLessonPanelGuard(
  () => videoOperation.value !== null,
  (saving) => emit('saving', saving),
)

function addPhrase(): void {
  keyPhrases.value.push({ chinese: '', pinyin: '', meaning: '' })
  focusAfterRowEdit(phrasesGroup, addPhraseButton)
}

function removePhrase(index: number): void {
  keyPhrases.value.splice(index, 1)
  focusAfterRowEdit(phrasesGroup, addPhraseButton, index)
}

/** A question that was deleted can be put back; an uploaded file cannot, so removing it is asked first. */
async function removeVideo(): Promise<void> {
  const id = props.editor.video?.id
  confirmingRemoval.value = false
  await nextTick()
  if (!isCurrent() || id === undefined || props.editor.video?.id !== id) return
  removeVideoButton.value?.focus()
  await writeVideo()
}

function videoChange(current: LessonEditor, upload: VideoUpload | undefined, signal: AbortSignal): LessonChange {
  // Only retry a refused change against the exact row the admin saw.
  const stillApplies = ({ editable, video }: LessonEditor) => editable && video?.id === current.video?.id
  if (!upload) {
    return { send: lessonEditorApi.removeVideo, applied: (latest) => latest.video === null, stillApplies }
  }

  const { title, durationSeconds } = upload
  const receipt = operationId()
  return {
    send: (version) => lessonEditorApi.saveVideo(version, upload, signal, receipt),
    readAfterLoss: () => lessonEditorApi.get(current.lessonId, receipt),
    applied: ({ video }, refused) =>
      !refused &&
      // A fresh working copy of the old video also has a new row id.
      video?.sourceVideoId !== current.video?.sourceVideoId &&
      video?.title === title &&
      video.durationSeconds === durationSeconds &&
      Boolean(video.streamPath),
    stillApplies,
  }
}

/** Uploads a chosen file, or one confirmed after it was looked into. Removes the lesson's video when none is given. */
async function writeVideo(chosen?: File | VideoUpload): Promise<void> {
  if (videoBusy.value || !props.editor.editable || !isCurrent()) return
  const current = props.editor
  const hadControlFocus =
    document.activeElement === removeVideoButton.value ||
    document.activeElement === videoFileField.value?.input ||
    document.activeElement === confirmVideoButton.value
  videoOperation.value = chosen ? 'upload' : 'remove'
  failure.value = null
  if (!chosen) pendingVideo.value = null
  try {
    let upload: VideoUpload | undefined
    if (chosen instanceof File) {
      // The extension is already checked. Keep the stored title for confirmation and readback.
      const stem = formText(chosen.name.slice(0, chosen.name.lastIndexOf('.')))
      const title = truncateText(stem, VIDEO_TITLE_MAX_LENGTH).trimEnd()
      if (!hasVisibleText(title)) {
        failure.value = { reason: null, fallback: () => t('lessonEditor.video.missingTitle') }
        return
      }
      const metadata = await probeVideoMetadata(chosen, signal)
      if (!isCurrent()) return
      upload = { file: chosen, title, durationSeconds: metadata?.durationSeconds ?? null }
      if (metadata && !metadata.hasPicture) {
        pendingVideo.value = upload
        return
      }
    } else {
      upload = chosen
    }
    const next = await sendLessonChange(current, videoChange(current, upload, signal), isCurrent)
    if (!isCurrent()) return
    pendingVideo.value = null
    emit('updated', next)
    emit('notice', t(chosen ? 'lessonEditor.video.saved' : 'lessonEditor.video.removed'))
  } catch (reason) {
    if (isCurrent()) {
      if (lessonRemoved(reason)) {
        emit('removed')
        return
      }
      const overtaken = reason instanceof LessonOvertakenError
      if (overtaken) emit('updated', reason.latest)
      const key = chosen ? 'lessonEditor.video.error' : 'lessonEditor.video.removeError'
      failure.value = { reason, fallback: () => t(overtaken ? 'lessonEditor.changedElsewhere' : key) }
    }
  } finally {
    if (!signal.aborted) {
      videoOperation.value = null
      if (hadControlFocus) {
        void restoreFocusIfDropped(
          () => (!chosen && props.editor.video ? removeVideoButton.value : videoFileField.value?.input),
          isCurrent,
        )
      }
    }
  }
}

async function pickVideo(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || videoBusy.value || !props.editor.editable) return
  pendingVideo.value = null
  const issue = uploadFileIssue(file, 'video', props.editor.videoUploadMaxBytes)
  if (issue) {
    failure.value = {
      reason: null,
      fallback: () => {
        if (issue === 'fileType') return t('lessonEditor.video.wrongType')
        if (issue === 'fileEmpty') return t('lessonEditor.video.emptyFile')
        return t('lessonEditor.video.tooLarge', { max: formatFileSize(props.editor.videoUploadMaxBytes) })
      },
    }
    return
  }
  await writeVideo(file)
}
</script>
