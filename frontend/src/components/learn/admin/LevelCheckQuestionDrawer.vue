<template>
  <AppOverlay
    variant="drawer"
    size="lg"
    :title="questionId === null ? t('adminLearning.newQuestion') : t('adminLearning.editQuestion')"
    :subtitle="subtitle"
    :busy="saving || reopening"
    :loading="!existing.data.value && existing.loading.value"
    test-id="question-drawer"
    @close="requestClose"
  >
    <ResourcePanel
      v-if="!existing.data.value && (existing.loading.value || existing.error.value)"
      :resource="existing"
      :loading-title="t('adminLearning.questionLoading')"
      :loading-message="t('adminLearning.questionLoadingHint')"
      :error-title="t('adminLearning.questionLoadFailed')"
    />
    <form
      v-else
      :id="formId"
      ref="formElement"
      class="form-grid admin-learning-form"
      :inert="reopening"
      novalidate
      @input="formError = null"
      @change="formError = null"
      @submit.prevent="save"
    >
      <div class="admin-tags">
        <span class="tag is-outline"
          ><IconGlyph name="checklist" :size="14" />{{ t('adminLearning.multipleChoice') }}</span
        >
        <span class="admin-meta">{{ statsLine }}</span>
      </div>

      <div class="field">
        <label class="field-label" :for="`${formId}-prompt`">
          {{ t('adminLearning.question') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-prompt`"
          v-model="form.prompt"
          class="input"
          maxlength="300"
          required
          v-bind="errorAttributes('prompt')"
          :disabled="saving"
          :placeholder="t('adminLearning.questionPlaceholder')"
          data-testid="question-prompt"
          data-autofocus
        />
      </div>
      <div class="form-grid two">
        <div class="field">
          <label class="field-label" :for="`${formId}-hanzi`">{{ t('adminLearning.chinese') }}</label>
          <input
            :id="`${formId}-hanzi`"
            v-model="form.hanzi"
            class="input cjk-text"
            maxlength="100"
            lang="zh-CN"
            :disabled="saving"
          />
        </div>
        <div class="field">
          <label class="field-label" :for="`${formId}-pinyin`">{{ t('adminLearning.pinyin') }}</label>
          <input :id="`${formId}-pinyin`" v-model="form.pinyin" class="input" maxlength="200" :disabled="saving" />
        </div>
      </div>
      <div class="form-grid two">
        <div class="field">
          <label class="field-label" :for="`${formId}-skill`">
            {{ t('adminLearning.skill') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <select :id="`${formId}-skill`" v-model="form.skill" class="select" :disabled="saving">
            <option v-for="(labelKey, value) in SKILL_KEYS" :key="value" :value="value">{{ t(labelKey) }}</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" :for="`${formId}-level`">
            {{ t('adminLearning.level') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <select :id="`${formId}-level`" v-model="form.level" class="select" :disabled="saving">
            <option v-for="(hsk, value) in LEVEL_HSK" :key="value" :value="value">
              {{ t('hsk.number', { level: hsk }) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" :for="`${formId}-difficulty`">
            {{ t('adminLearning.difficulty') }}<span class="required-mark" aria-hidden="true">*</span>
          </label>
          <select :id="`${formId}-difficulty`" v-model="form.difficulty" class="select" :disabled="saving">
            <option v-for="(labelKey, value) in DIFFICULTY_KEYS" :key="value" :value="value">{{ t(labelKey) }}</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" :for="`${formId}-status`">{{ t('adminLearning.status') }}</label>
          <select :id="`${formId}-status`" v-model="form.status" class="select" :disabled="saving">
            <option value="DRAFT">{{ t('adminLearning.draft') }}</option>
            <option value="PUBLISHED">{{ t('adminLearning.published') }}</option>
          </select>
        </div>
      </div>
      <div v-if="form.skill === 'LISTENING'" class="field">
        <label class="field-label" :for="`${formId}-audio`">
          {{ t('adminLearning.readAloud')
          }}<span v-if="form.status === 'PUBLISHED'" class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-audio`"
          v-model="form.audioText"
          class="input cjk-text"
          maxlength="200"
          lang="zh-CN"
          :required="form.status === 'PUBLISHED'"
          :disabled="saving"
          :aria-describedby="`${formId}-audio-hint`"
          v-bind="errorAttributes('audio')"
        />
        <p :id="`${formId}-audio-hint`" class="field-hint">{{ t('adminLearning.readAloudHint') }}</p>
      </div>

      <fieldset ref="optionsFieldset" class="field-set" :disabled="saving">
        <legend>{{ t('adminLearning.answersTickRight') }}</legend>
        <div class="admin-learning-answer type-caption" aria-hidden="true">
          <span>{{ t('adminLearning.answer') }}</span>
          <span />
          <span>{{ t('adminLearning.explanation') }}</span>
        </div>
        <div v-for="(option, index) in form.options" :key="index" class="admin-learning-answer" data-row-item>
          <input
            v-model="option.text"
            class="input"
            maxlength="200"
            v-bind="errorAttributes(`answer-${index}`)"
            :aria-label="t('adminLearning.answerNumber', { number: index + 1 })"
            :placeholder="t('adminLearning.answer')"
            :data-testid="`answer-${index}`"
          />
          <label class="admin-learning-right" :class="{ 'is-right': rightOption === option }">
            <input
              type="radio"
              v-bind="errorAttributes(`correct-${index}`)"
              :name="`${formId}-right`"
              :checked="rightOption === option"
              @change="rightOption = option"
            />
            <span aria-hidden="true">{{
              rightOption === option ? t('adminLearning.rightAnswer') : t('adminLearning.wrongAnswer')
            }}</span>
            <span class="sr-only">{{ t('adminLearning.rightAnswerFor', { number: index + 1 }) }}</span>
          </label>
          <input
            v-model="option.explanation"
            class="input"
            maxlength="300"
            :aria-label="t('adminLearning.explanationFor', { number: index + 1 })"
            :placeholder="option === rightOption ? t('adminLearning.whyRight') : t('adminLearning.wrongOptionHint')"
          />
          <button
            class="btn btn-ghost btn-icon btn-sm"
            type="button"
            data-row-remove
            :disabled="form.options.length <= MIN_ANSWERS"
            :aria-label="t('adminLearning.removeAnswer', { number: index + 1 })"
            :title="t('adminLearning.removeAnswer', { number: index + 1 })"
            @click="removeOption(index)"
          >
            <IconGlyph name="trash" :size="16" />
          </button>
        </div>
        <button
          ref="addOptionButton"
          class="btn btn-secondary btn-sm"
          type="button"
          :disabled="form.options.length >= MAX_ANSWERS"
          @click="addOption"
        >
          <IconGlyph name="plus" :size="14" />
          <span>{{ t('adminLearning.addAnswer') }}</span>
        </button>
      </fieldset>
    </form>
    <template #footer>
      <template v-if="conflict">
        <p class="field-error" role="alert">
          {{ existing.error.value ? t('adminLearning.questionLoadFailed') : serverRule(QUESTION_CHANGED_MESSAGE) }}
        </p>
        <button class="btn btn-secondary" type="button" :disabled="reopening" @click="existing.reload">
          {{ t('adminLearning.reopenQuestion') }}
        </button>
      </template>
      <p v-else-if="formError" :id="`${formId}-error`" class="field-error" role="alert">{{ formError.message() }}</p>
      <button class="btn btn-secondary" type="button" :disabled="saving || reopening" @click="requestClose">
        {{ t('common.cancel') }}
      </button>
      <button
        class="btn btn-primary"
        type="submit"
        :form="formId"
        :disabled="saving || conflict || existing.loading.value || existing.error.value !== null"
        :aria-busy="saving"
        data-testid="question-save"
      >
        {{ questionId === null ? t('adminLearning.saveQuestion') : t('adminLearning.saveChanges') }}
      </button>
    </template>
  </AppOverlay>
  <ConfirmDialog v-bind="leaveDialog" tone="danger" />
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, useId, watch } from 'vue'

import { adminLearningApi } from '@/api/learn'
import AppOverlay from '@/components/common/AppOverlay.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { adminLearningPathBundle } from '@/plugins/adminLearningPathMessages'
import type {
  Difficulty,
  LevelCheckLevel,
  LevelCheckQuestionDetail,
  LevelCheckQuestionPayload,
  LevelCheckSkill,
  PublishStatus,
} from '@/types/learn'
import { MAX_ANSWERS, MIN_ANSWERS, normalizeAnswerText, optionLabelProblem } from '@/utils/answerText'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { focusAfterRowEdit } from '@/utils/focusRowList'
import { DIFFICULTY_KEYS, LEVEL_HSK, SKILL_KEYS } from '@/utils/learnLabels'
import { LISTENING_TEXT_REQUIRED_MESSAGE, RIGHT_ANSWER_REQUIRED_MESSAGE } from '@/utils/serverMessageRows/learn'
import { QUESTION_CHANGED_MESSAGE } from '@/utils/serverMessageRows/ops'
import { localizeServerMessage } from '@/utils/serverMessages'
import { holdsFields, versionedSave } from '@/utils/versionedSave'

/**
 * New or edited level check question: prompt, what it shows or reads aloud, skill, level, and answers with the right
 * one. The page mounts it for one opening, so an existing question is read once.
 */
const props = defineProps<{ questionId: number | null }>()
const emit = defineEmits<{
  /** `unconfirmed`: the answer to a save was lost, which may be stored all the same. */
  close: [unconfirmed: boolean]
  saved: [question: LevelCheckQuestionDetail, previousStatus: PublishStatus | null]
}>()

const { t, locale } = useLocalMessages({ adminLearning: adminLearningPathBundle })
const serverRule = (message: string) => localizeServerMessage(message, locale.value)
const formId = `question-${useId()}`
const { isUnmounted, guardRequest } = useStaleGuard()
const creation = retryableSubmission()
const update = versionedSave<LevelCheckQuestionDetail, LevelCheckQuestionPayload>(
  () => adminLearningApi.question(props.questionId!),
  holdsFields,
)
let unconfirmed = false

interface FormOption {
  text: string
  explanation: string
}

const form = reactive({
  prompt: '',
  hanzi: '',
  pinyin: '',
  audioText: '',
  skill: 'VOCABULARY' as LevelCheckSkill,
  difficulty: 'EASY' as Difficulty,
  level: 'BEGINNER_1' as LevelCheckLevel,
  status: 'DRAFT' as PublishStatus,
  options: [
    { text: '', explanation: '' },
    { text: '', explanation: '' },
    { text: '', explanation: '' },
  ] as FormOption[],
})
const rightOption = ref<FormOption | null>(form.options[0] ?? null)
const saving = ref(false)
const formElement = ref<HTMLFormElement | null>(null)
const optionsFieldset = ref<HTMLFieldSetElement | null>(null)
const addOptionButton = ref<HTMLButtonElement | null>(null)
const formError = ref<{ field?: string; message: () => string } | null>(null)

function errorAttributes(field: string) {
  return formError.value?.field === field ? { 'aria-invalid': true, 'aria-errormessage': `${formId}-error` } : {}
}

/** The edited question as it is stored; a new question has none to read. */
const existing = useResource(() => adminLearningApi.question(props.questionId!), props.questionId !== null)
const conflict = ref(false)
const reopening = computed(() => conflict.value && existing.pending.value)

const snapshot = () => JSON.stringify([form, rightOption.value ? form.options.indexOf(rightOption.value) : -1])
const initial = ref(snapshot())
const dirty = computed(() => snapshot() !== initial.value)
const { leaveDialog, askToLeave } = useEditorLeaveGuard((route) => route.name === 'admin-learning-path', dirty, saving)

function requestClose(): void {
  if (saving.value) return
  if (dirty.value) askToLeave(() => emit('close', unconfirmed))
  else emit('close', unconfirmed)
}

watch(existing.data, (question) => {
  if (!question) return
  update.reset()
  conflict.value = false
  formError.value = null
  Object.assign(form, {
    prompt: question.prompt,
    hanzi: question.hanzi ?? '',
    pinyin: question.pinyin ?? '',
    audioText: question.audioText ?? '',
    skill: question.skill,
    difficulty: question.difficulty,
    level: question.level,
    status: question.status,
    options: question.options.map((option) => ({ text: option.text, explanation: option.explanation ?? '' })),
  })
  rightOption.value = form.options[question.options.findIndex((option) => option.correct)] ?? null
  initial.value = snapshot()
})

const subtitle = computed(() => {
  if (props.questionId === null) {
    return t(
      form.status === 'PUBLISHED' ? 'adminLearning.newPublishedQuestionSubtitle' : 'adminLearning.newQuestionSubtitle',
    )
  }
  // While the question loads, or when it could not be read, its status is not known: no "Draft" from nothing.
  const status = existing.data.value?.status
  if (!status) return ''
  return status === 'PUBLISHED'
    ? t('adminLearning.publishedQuestionSubtitle')
    : t('adminLearning.draftQuestionSubtitle')
})

const statsLine = computed(() => {
  const question = existing.data.value
  if (!question || question.correctPercent === null) return t('adminLearning.notAnsweredYet')
  return t('adminLearning.answerStats', { count: question.answeredCount, percent: question.correctPercent })
})

function addOption(): void {
  formError.value = null
  form.options.push({ text: '', explanation: '' })
  focusAfterRowEdit(optionsFieldset, addOptionButton)
}

function removeOption(index: number): void {
  formError.value = null
  if (form.options[index] === rightOption.value) rightOption.value = null
  form.options.splice(index, 1)
  focusAfterRowEdit(optionsFieldset, addOptionButton, index)
}

/** The first thing to fix before the question can be sent, or null. */
function formProblem(): { field: string; message: () => string } | null {
  if (!normalizeAnswerText(form.prompt)) return { field: 'prompt', message: () => t('adminLearning.questionRequired') }
  const issue = optionLabelProblem(form.options)
  if (issue) return { field: `answer-${issue.index}`, message: () => serverRule(issue.message) }
  if (!rightOption.value) return { field: 'correct-0', message: () => serverRule(RIGHT_ANSWER_REQUIRED_MESSAGE) }
  if (form.status === 'PUBLISHED' && form.skill === 'LISTENING' && !normalizeAnswerText(form.audioText)) {
    return { field: 'audio', message: () => serverRule(LISTENING_TEXT_REQUIRED_MESSAGE) }
  }
  return null
}

async function save(): Promise<void> {
  const original = existing.data.value
  if (saving.value || conflict.value || (original?.id ?? null) !== props.questionId) return
  formError.value = formProblem()
  if (formError.value) {
    await nextTick()
    formElement.value?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus()
    return
  }
  const isStale = guardRequest()
  saving.value = true
  try {
    const payload = {
      prompt: form.prompt.trim(),
      hanzi: form.hanzi.trim() || null,
      pinyin: form.pinyin.trim() || null,
      // Shown for listening only: text left from before a change of skill must not make it a listening question.
      audioText: form.skill === 'LISTENING' ? form.audioText.trim() || null : null,
      skill: form.skill,
      difficulty: form.difficulty,
      level: form.level,
      status: form.status,
      options: form.options.map((option) => ({
        text: option.text.trim(),
        correct: option === rightOption.value,
        explanation: option.explanation.trim() || null,
      })),
    }
    const saved =
      original === null
        ? await creation.send(payload, (operationId) => adminLearningApi.saveQuestion(null, payload, { operationId }))
        : await update.send(payload, (own) =>
            adminLearningApi.saveQuestion(original.id, payload, {
              expectedRevision: (own ?? original).revision,
            }),
          )
    if (!isStale()) emit('saved', saved, original?.status ?? null)
  } catch (reason) {
    if (isStale()) return
    if (isWriteOutcomeUnknown(reason)) unconfirmed = true
    if (props.questionId !== null && apiErrorStatus(reason) === 409) conflict.value = true
    else formError.value = { message: () => resolveApiError(reason, t('adminLearning.saveFailed')) }
  } finally {
    if (!isUnmounted()) saving.value = false
  }
}
</script>
