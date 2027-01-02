<template>
  <div class="ai-voice">
    <AiVoiceResult
      v-if="result"
      :check="result.check"
      :file-name="result.fileName"
      :photo="photoUrl"
      :reported="result.check.reported || reportedIds.has(result.check.id)"
      :ai-notice="aiNotice"
      @report="(check) => (reportingCheckId = check.id)"
      @try-again="tryAgain"
    />

    <section v-else class="panel ai-check-card" :aria-labelledby="`${baseId}-form`">
      <form class="ai-check-form" novalidate @submit.prevent="submit">
        <h2 :id="`${baseId}-form`" class="card-title">{{ t('aiHelper.checkTitle') }}</h2>

        <div class="ai-check-row">
          <div class="field">
            <span class="field-label" aria-hidden="true">{{ t('aiHelper.checkType') }}</span>
            <SegmentedControl
              :model-value="type"
              :options="checkTypeOptions"
              :label="t('aiHelper.checkType')"
              :disabled="locked"
              @update:model-value="setType"
            />
          </div>
          <div class="field">
            <label class="field-label" :for="`${baseId}-lesson`">{{ t('aiHelper.lessonOptional') }}</label>
            <select :id="`${baseId}-lesson`" ref="lessonSelect" v-model="lessonId" class="select" :disabled="locked">
              <option :value="null">{{ t('aiHelper.noLesson') }}</option>
              <option v-for="lesson in lessons" :key="lesson.id" :value="lesson.id">{{ lesson.title }}</option>
            </select>
            <p v-if="lessonsResource.error.value" class="field-error" role="alert">
              {{ lessonsResource.error.value }}
              <button class="btn btn-link btn-sm" type="button" @click="retryLessons">
                {{ t('common.retry') }}
              </button>
            </p>
            <p v-else-if="!lessonsResource.loading.value && !lessons.length" class="field-hint">
              {{ t('aiHelper.noLessonsHint') }}
            </p>
          </div>
        </div>

        <div class="field">
          <label class="field-label" :for="`${baseId}-target`">
            {{ t('aiHelper.targetText') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <input
            :id="`${baseId}-target`"
            ref="targetInput"
            v-model="target"
            class="input cjk-text"
            lang="zh-CN"
            required
            autocomplete="off"
            :maxlength="MAX_PRACTICE_TARGET_LENGTH"
            :disabled="locked"
            :placeholder="mode.placeholder"
            :aria-invalid="targetInvalid"
            :aria-describedby="`${baseId}-target-hint`"
          />
          <p :id="`${baseId}-target-hint`" :class="targetInvalid ? 'field-error' : 'field-hint'">
            {{ t(mode.hintKey) }}
          </p>
          <div v-if="phraseChips" class="ai-topics" role="group" :aria-label="phraseChips.label">
            <span class="ai-topics-label" aria-hidden="true">{{ phraseChips.label }}</span>
            <div lang="zh-CN">
              <FilterChips
                :model-value="cleanTarget"
                :options="phraseChips.options"
                size="sm"
                :disabled="locked"
                @update:model-value="target = $event"
              />
            </div>
          </div>
        </div>

        <div v-if="type === 'RECORDING'" class="field">
          <span class="field-label">{{ t('aiHelper.recordInBrowser') }}</span>
          <div v-if="recorder.supported" class="ai-recorder">
            <button
              ref="recordButton"
              :class="recorder.isBusy.value ? 'btn btn-danger-soft' : 'btn btn-secondary'"
              type="button"
              :disabled="!recorder.isBusy.value && (!typeAvailable || Boolean(blocked) || checking)"
              :data-testid="recorder.isBusy.value ? 'ai-record-stop' : 'ai-record'"
              @click="recorder.isBusy.value ? recorder.stop() : mic.request()"
            >
              <IconGlyph :name="recorder.isBusy.value ? 'stop' : 'mic'" :size="16" />
              {{
                recorder.isBusy.value
                  ? t('aiHelper.stop')
                  : recorder.recording.value
                    ? t('aiHelper.recordAgain')
                    : t('aiHelper.startRecording')
              }}
            </button>
            <p class="field-hint" role="status" data-testid="ai-recorder-status">
              <!-- The clock is for the eye: a screen reader is not told every second. -->
              <template v-if="recorder.isRecording.value">
                {{ t('aiHelper.recordingNow') }}
                <span aria-hidden="true"
                  >{{ formatClock(recorder.elapsedSeconds.value) }} / {{ formatClock(MAX_RECORDING_SECONDS) }}</span
                >
                {{ recordingLine }}
              </template>
              <template v-else>{{ recorderStatus }}</template>
            </p>
          </div>
          <p v-else class="callout is-compact">
            <IconGlyph name="info" :size="16" /> {{ t('aiHelper.recorderUnsupported') }}
          </p>
          <div
            v-if="recorder.previewUrl.value && !recorder.isBusy.value && (!chosenFile || chosenFileError)"
            class="ai-recording"
          >
            <IconGlyph name="audio" :size="18" />
            <div class="row-list-copy">
              <strong class="ai-recording-name">{{ t('aiHelper.yourRecording') }}</strong>
              <span class="row-list-meta">
                {{ recorder.recording.value?.name }} · {{ formatClock(recorder.elapsedSeconds.value) }}
              </span>
            </div>
            <audio
              :key="recorder.previewUrl.value"
              ref="previewAudio"
              :src="recorder.previewUrl.value"
              preload="metadata"
              @play="onPlayback"
              @pause="onPlayback"
              @ended="onPlayback"
              @error="onPlayback"
            />
            <div class="btn-group is-sm">
              <button class="btn btn-ghost btn-sm" type="button" :disabled="checking" @click="togglePreview">
                <IconGlyph :name="previewPlaying ? 'pause' : 'play'" :size="16" />
                {{ previewPlaying ? t('aiHelper.pause') : t('aiHelper.play') }}
              </button>
              <button class="btn btn-ghost btn-sm" type="button" :disabled="checking" @click="removeRecording">
                <IconGlyph name="trash" :size="16" />
                {{ t('aiHelper.remove') }}
              </button>
            </div>
          </div>
          <p v-if="!chosenFile && fileError" class="field-error" role="alert">
            {{ fileError }}
          </p>
        </div>

        <div class="field">
          <span :id="`${baseId}-file-label`" class="field-label">
            {{ t(mode.chooseLabelKey) }}
          </span>
          <div class="file-field-row">
            <FileField
              :id="`${baseId}-file`"
              ref="fileField"
              :labelled-by="`${baseId}-file-label`"
              :file-label="fileLabel"
              :invalid="Boolean(chosenFileError)"
              :accept="uploadAccept(mode.uploadKind)"
              :disabled="locked"
              :aria-describedby="chosenFileError ? `${baseId}-file-error` : `${baseId}-file-hint`"
              @change="chooseFile"
            />
            <button
              v-if="fileLabel"
              class="btn btn-ghost btn-icon btn-sm"
              type="button"
              :aria-label="t('aiHelper.remove')"
              :title="t('aiHelper.remove')"
              :disabled="checking"
              @click="clearChosenFile"
            >
              <IconGlyph name="close" :size="16" />
            </button>
          </div>
          <p v-if="chosenFileError" :id="`${baseId}-file-error`" class="field-error" role="alert">
            {{ chosenFileError }}
          </p>
          <p :id="`${baseId}-file-hint`" class="field-hint">{{ fileHint }}</p>
          <p v-if="type === 'HANDWRITING'" class="field-hint">{{ t('aiHelper.photoGuidance') }}</p>
          <img v-if="photoUrl" class="ai-photo-preview" :src="photoUrl" :alt="t('aiHelper.photoPreview')" />
        </div>

        <p v-if="status && !blocked && !typeAvailable" class="callout is-compact is-warning">
          <IconGlyph name="alert" :size="16" />
          <span>{{ t(mode.unavailableKey) }}</span>
        </p>
        <p v-if="error" class="callout is-compact is-danger" role="alert">
          <IconGlyph name="alert" :size="16" />
          <span>{{ error }}</span>
        </p>
        <p v-if="lessonDropped" class="callout is-compact" role="status" data-testid="ai-lesson-dropped">
          <IconGlyph name="info" :size="16" />
          <span>{{ t('aiHelper.lessonDropped') }}</span>
        </p>

        <p v-if="type === 'RECORDING' && typeAvailable" class="field-hint">{{ t('aiHelper.recordingDataNotice') }}</p>

        <div class="card-footer">
          <p v-if="checking" class="field-hint ai-check-status" role="status">{{ checkingLine }}</p>
          <button ref="submitButton" class="btn btn-primary" type="submit" :disabled="!canCheck" :aria-busy="checking">
            <IconGlyph name="send" :size="16" />
            {{ checking ? t('aiHelper.checking') : t(mode.submitKey) }}
          </button>
        </div>
      </form>
      <AiNotice :text="aiNotice" />
    </section>

    <AiPracticeCheckHistory
      ref="historyRef"
      :viewing-check-id="result?.check.id ?? null"
      :reported-ids="reportedIds"
      :ai-notice="aiNotice"
      @report="(check) => (reportingCheckId = check.id)"
      @toast="(message, action) => emit('toast', message, action)"
    />
  </div>

  <ConfirmDialog
    v-if="mic.asking.value"
    :title="t('aiHelper.micAskTitle')"
    :message="t('aiHelper.micAskVoice')"
    :confirm-label="t('common.allowMicrophone')"
    :cancel-label="t('common.notNow')"
    @confirm="mic.confirm"
    @cancel="mic.cancel"
  />
  <AiReportDialog
    v-if="reportingCheckId !== null"
    :payload="{ featureKey: 'PRACTICE_CHECK', practiceCheckId: reportingCheckId }"
    :title="t('aiHelper.reportScore')"
    :attached="t('aiHelper.reportScoreAttached')"
    @close="reportingCheckId = null"
    @sent="onReported"
  />
</template>

<script setup lang="ts">
import { permit } from '@/api/privacy'
import { computed, nextTick, onDeactivated, reactive, ref, shallowReactive, shallowRef, useId, watch } from 'vue'

import { aiHelperApi, type PracticeCheckUpload } from '@/api/ai'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import FileField from '@/components/common/FileField.vue'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import SegmentedControl, { type SegmentedOption } from '@/components/common/SegmentedControl.vue'
import { notifyDataChanged, onDataChange } from '@/composables/dataChanges'
import { MAX_RECORDING_SECONDS, useAudioRecorder, useRecordingPreview } from '@/composables/useAudioRecorder'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useMicPermission } from '@/composables/useMicPermission'
import { useObjectUrl } from '@/composables/useObjectUrl'
import { useDeferredReload, useRequestFailure, useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { ToastEvent } from '@/composables/useToast'
import { aiVoiceBundle } from '@/plugins/aiVoiceMessages'
import { appLocale } from '@/plugins/i18n'
import type { AiHelperStatus, PracticeCheck, PracticeCheckLesson, PracticeCheckType } from '@/types/ai'
import { hasServerMessage, isWriteOutcomeUnknown } from '@/utils/apiError'
import { hasHan } from '@/utils/cjkText'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { formatClock, formatFileSize, formatOversize } from '@/utils/format'
import { operationId } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE, serverMessageOr } from '@/utils/serverMessages'
import { uploadAccept, uploadFileIssue } from '@/utils/uploadFormat'

import AiNotice from './AiNotice.vue'
import AiPracticeCheckHistory from './AiPracticeCheckHistory.vue'
import AiReportDialog from './AiReportDialog.vue'
import AiVoiceResult from './AiVoiceResult.vue'
import '@/styles/ai-voice.css'
import { notifyAiUsed, type AiBlockedReason } from './aiHelper'

const props = defineProps<{
  blocked: AiBlockedReason
  status: AiHelperStatus | null
  aiNotice: string
}>()
const emit = defineEmits<{
  used: []
  reported: []
  toast: ToastEvent
}>()

const { t } = useLocalMessages({ aiHelper: aiVoiceBundle })
const baseId = useId()
const { isUnmounted, captureSession } = useStaleGuard()
// Both an unsent file and a delayed microphone request belong to the account that opened this form.
const { session, isStale } = captureSession()
const recorder = useAudioRecorder()
const mic = useMicPermission(startRecording)

const MAX_PRACTICE_TARGET_LENGTH = 100

/** What differs between the two checks; `feature` and `maxBytes` name their fields in the AI status. */
const CHECK_MODE = {
  RECORDING: {
    feature: 'PRONUNCIATION_CHECK',
    maxBytes: 'audioUploadMaxBytes',
    placeholder: '谢谢',
    hintKey: 'aiHelper.targetHintRecording',
    chooseLabelKey: 'aiHelper.chooseAudio',
    uploadKind: 'audio',
    formatsKey: 'aiHelper.audioFormats',
    fileHintKey: 'aiHelper.audioFileHint',
    wrongTypeKey: 'aiHelper.audioWrongType',
    unavailableKey: 'aiHelper.recordingUnavailable',
    submitKey: 'aiHelper.checkPronunciation',
  },
  HANDWRITING: {
    feature: 'HANDWRITING_CHECK',
    maxBytes: 'imageUploadMaxBytes',
    placeholder: '好',
    hintKey: 'aiHelper.targetHintHandwriting',
    chooseLabelKey: 'aiHelper.choosePhoto',
    uploadKind: 'image',
    formatsKey: 'aiHelper.photoFormats',
    fileHintKey: 'aiHelper.photoFileHint',
    wrongTypeKey: 'aiHelper.photoWrongType',
    unavailableKey: 'aiHelper.handwritingUnavailable',
    submitKey: 'aiHelper.checkWithSparkbot',
  },
} as const

const resume = window.history.state
const type = ref<PracticeCheckType>(resume?.reviewType === 'HANDWRITING' ? 'HANDWRITING' : 'RECORDING')
const mode = computed(() => CHECK_MODE[type.value])
const checkTypeOptions = computed<SegmentedOption<PracticeCheckType>[]>(() => [
  { value: 'RECORDING', label: t('aiHelper.recording'), icon: 'mic' },
  { value: 'HANDWRITING', label: t('aiHelper.handwriting'), icon: 'pen' },
])
const lessonId = ref<number | null>(null)
const target = ref<string>(typeof resume?.reviewTarget === 'string' ? resume.reviewTarget.slice(0, 100) : '')
const cleanTarget = computed(() => formText(target.value))
const lessonSelect = ref<HTMLSelectElement | null>(null)
const targetInput = ref<HTMLInputElement | null>(null)
const submitButton = ref<HTMLButtonElement | null>(null)
const recordButton = ref<HTMLButtonElement | null>(null)
const chosenFile = shallowRef<File | null>(null)
const fileField = ref<{ input: HTMLInputElement | null } | null>(null)
const { failure, error } = useRequestFailure()
const checking = ref(false)
const {
  playing: previewPlaying,
  play: playPreview,
  pause: pausePreview,
  onPlayback,
} = useRecordingPreview(() => {
  if (checking.value || failure.value) return
  failure.value = { reason: null, fallback: () => t('aiHelper.previewFailed') }
})
const result = shallowRef<{ check: PracticeCheck; fileName: string | null; photo: File | null } | null>(null)
const reportingCheckId = ref<number | null>(null)
const reportedIds = reactive(new Set<number>())
const historyRef = ref<InstanceType<typeof AiPracticeCheckHistory> | null>(null)

const lessonsResource = useResource(aiHelperApi.practiceCheckLessons)
const lessons = computed<PracticeCheckLesson[]>(() => lessonsResource.data.value ?? [])

const typeAvailable = computed(() => props.status?.features[mode.value.feature] === true)
const locked = computed(() => checking.value || recorder.isBusy.value)

const lessonDropped = ref(false)
// An invalid file can temporarily hide a recording. Keep its retry until the take is discarded or scored.
const retries = shallowReactive(new WeakMap<File, PracticeCheckUpload>())
const unconfirmed = computed(() => {
  const file = recorder.recording.value ?? chosenFile.value
  return file !== null && retries.has(file)
})
// Classes are joined and left in other tabs too. The lesson never blocks a check: once it is gone, it is let go.
const refreshLessons = useDeferredReload(
  lessonsResource,
  computed(() => lessonId.value !== null && (locked.value || unconfirmed.value)),
)
onDataChange(['study', 'resume'], refreshLessons)
watch(lessonsResource.data, (loaded) => {
  if (loaded && lessonId.value !== null && !loaded.some((lesson) => lesson.id === lessonId.value)) dropLesson()
})
watch(lessonId, (chosen) => {
  if (chosen !== null) lessonDropped.value = false
})

/** Trying again takes the button away with its error. */
function retryLessons(): void {
  refreshLessons()
  void restoreFocusIfDropped(() => lessonSelect.value)
}

function dropLesson(): void {
  lessonId.value = null
  lessonDropped.value = true
}

/** Match TencentPronunciationClient.acceptsTarget before the learner uploads any audio. */
function acceptsTarget(text: string): boolean {
  return type.value !== 'RECORDING' || (hasHan(text) && !/(?!\p{Script=Han})[\p{L}\p{Nd}]/u.test(text))
}

const targetInvalid = computed(() => !!cleanTarget.value && !acceptsTarget(cleanTarget.value))
const phraseChips = computed(() => {
  const lesson = lessons.value.find((item) => item.id === lessonId.value)
  if (!lesson) return null
  const texts = lesson.phrases.map((phrase) => formText(phrase.chinese)).filter((text) => text && acceptsTarget(text))
  if (!texts.length) return null
  return {
    label: t('aiHelper.phrasesFrom', { lesson: lesson.title }),
    options: [...new Set(texts)].map((text) => ({ value: text, label: text })),
  }
})
const upload = computed(() => chosenFile.value ?? (type.value === 'RECORDING' ? recorder.recording.value : null))
const maxBytes = computed(() => props.status?.[mode.value.maxBytes])
const fileHint = computed(() =>
  maxBytes.value === undefined
    ? t(mode.value.formatsKey)
    : t(mode.value.fileHintKey, { max: formatFileSize(maxBytes.value, appLocale.value) }),
)
const fileLabel = computed(() =>
  chosenFile.value ? `${chosenFile.value.name} · ${formatFileSize(chosenFile.value.size, appLocale.value)}` : null,
)

function formatUploadIssue(file: File): string | null {
  const issue = uploadFileIssue(file, mode.value.uploadKind, maxBytes.value)
  if (!issue) return null
  if (issue === 'fileTooLarge') {
    // Only a limit that is known can be exceeded.
    const max = maxBytes.value!
    return t('aiHelper.fileTooLarge', {
      size: formatOversize(file.size, max, appLocale.value),
      max: formatFileSize(max, appLocale.value),
    })
  }
  if (issue === 'fileEmpty') return t('aiHelper.fileEmpty')
  return t(mode.value.wrongTypeKey)
}

const fileError = computed(() => upload.value && formatUploadIssue(upload.value))
const chosenFileError = computed(() => chosenFile.value && fileError.value)
const photoUrl = useObjectUrl(() => {
  if (result.value) return result.value.photo
  return type.value === 'HANDWRITING' && !fileError.value ? chosenFile.value : null
})
const canCheck = computed(
  () =>
    !props.blocked &&
    typeAvailable.value &&
    !locked.value &&
    !!cleanTarget.value &&
    !targetInvalid.value &&
    !!upload.value &&
    !fileError.value,
)

watch(recorder.recording, (file) => {
  if (file) clearFile()
})

const recordingLine = computed(() => {
  const say = cleanTarget.value
  return [say ? t('aiHelper.recordingSay', { target: say }) : '', t('aiHelper.recordingStaysHere')]
    .filter(Boolean)
    .join(' ')
})

const recorderStatus = computed(() => {
  if (recorder.status.value === 'denied') return t('aiHelper.recorderDenied')
  if (recorder.status.value === 'error') return t('aiHelper.recorderFailed')
  if (recorder.reachedLimit.value) return t('aiHelper.recordingReachedLimit')
  return `${t('aiHelper.recordingLength')} ${t('aiHelper.recordingStaysHere')}`
})

const checkingLine = computed(() => {
  if (type.value !== 'RECORDING') return t('aiHelper.checkingPhoto')
  return chosenFile.value ? t('aiHelper.checkingFile') : t('aiHelper.checkingRecording')
})

function setType(next: PracticeCheckType): void {
  if (next === type.value) return
  mic.cancel()
  type.value = next
  clearFile()
  recorder.reset()
}

function clearFile(): void {
  chosenFile.value = null
  if (fileField.value?.input) fileField.value.input.value = ''
  failure.value = null
}

function clearChosenFile(): void {
  clearFile()
  void nextTick(() => fileField.value?.input?.focus({ preventScroll: true }))
}

function removeRecording(): void {
  recorder.reset()
  failure.value = null
  void nextTick(() => recordButton.value?.focus({ preventScroll: true }))
}

function chooseFile(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0] ?? null
  clearFile()
  if (!file) return
  mic.cancel()
  chosenFile.value = file
  if (!chosenFileError.value) recorder.reset()
}

async function startRecording(): Promise<void> {
  // The AI status can change while the browser is asked about the microphone.
  if (!typeAvailable.value || props.blocked) return
  pausePreview()
  failure.value = null
  await recorder.start()
}

function togglePreview(): void {
  if (previewPlaying.value) {
    pausePreview()
    return
  }
  failure.value = null
  void playPreview()
}

/** The server matches all fields, including the language when the check was first sent. */
function checkRequest(file: File): PracticeCheckUpload {
  const previous = retries.get(file)
  const targetText = cleanTarget.value
  if (previous?.type === type.value && previous.targetText === targetText && previous.lessonId === lessonId.value) {
    return previous
  }
  return {
    type: type.value,
    file,
    targetText,
    lessonId: lessonId.value,
    languagePreference: appLocale.value,
    operationId: operationId(),
  }
}

async function submit(): Promise<void> {
  const chosen = upload.value
  if (isStale() || !canCheck.value || !chosen) return
  const request = checkRequest(chosen)
  if (
    !(await permit(request.type === 'RECORDING' ? 'SPEECH' : 'IMAGE')) ||
    isStale() ||
    chosen !== upload.value ||
    !canCheck.value
  )
    return
  mic.cancel()
  pausePreview()
  const fileName = chosenFile.value?.name ?? null
  checking.value = true
  failure.value = null
  lessonDropped.value = false
  try {
    retries.delete(chosen)
    const outcome = await aiHelperApi.checkPractice(request)
    if (outcome.check) notifyDataChanged('checks', session, { current: !isStale() })
    if (isStale()) return
    if (outcome.status !== 'SUCCESS' || !outcome.check) {
      const { message } = outcome
      failure.value = { reason: null, fallback: () => serverMessageOr(message, t('aiHelper.checkError')) }
      return
    }
    result.value = { check: outcome.check, fileName, photo: request.type === 'HANDWRITING' ? chosen : null }
    clearFile()
    recorder.reset()
    historyRef.value?.showNewest()
  } catch (reason) {
    const unknown = isWriteOutcomeUnknown(reason)
    if (unknown) notifyDataChanged('checks', session, { current: !isStale() })
    if (isStale()) return
    if (lessonId.value !== null && hasServerMessage(reason, SERVER_MESSAGE.LESSON_NOT_FOUND)) {
      dropLesson()
      void lessonsResource.reload()
      return
    }
    if (unknown || hasServerMessage(reason, SERVER_MESSAGE.CHECK_IN_PROGRESS)) {
      retries.set(chosen, request)
    }
    failure.value = { reason, fallback: () => t('aiHelper.checkError') }
    historyRef.value?.showNewest()
  } finally {
    if (!isUnmounted()) checking.value = false
    notifyAiUsed(session, !isStale(), emit)
    if (!result.value) {
      void restoreFocusIfDropped(
        () => [submitButton.value, targetInput.value],
        () => !isStale(),
        { preventScroll: true },
      )
    }
  }
}

async function tryAgain(): Promise<void> {
  result.value = null
  await nextTick()
  targetInput.value?.focus()
}

function onReported(): void {
  if (reportingCheckId.value !== null) reportedIds.add(reportingCheckId.value)
  reportingCheckId.value = null
  emit('reported')
}

onDeactivated(() => {
  recorder.stop()
  pausePreview()
})
</script>
