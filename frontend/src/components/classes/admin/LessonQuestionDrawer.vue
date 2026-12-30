<template>
  <AppOverlay
    variant="drawer"
    size="lg"
    :title="question ? t('lessonEditor.question.drawerEdit') : t('lessonEditor.question.drawerNew')"
    :busy="busy"
    @close="requestClose"
  >
    <form :id="formId" class="form-grid" @submit.prevent="save">
      <div class="field">
        <label class="field-label" :for="`${formId}-type`">
          {{ t('lessonEditor.question.type') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <select :id="`${formId}-type`" v-model="type" class="select" :disabled="busy">
          <option v-for="value in QUIZ_QUESTION_TYPES" :key="value" :value="value">
            {{ t(questionTypeKey(value)) }}
          </option>
        </select>
      </div>
      <div class="field">
        <label class="field-label" :for="`${formId}-text`">
          {{ t('lessonEditor.question.text') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <textarea
          :id="`${formId}-text`"
          v-model="text"
          class="textarea cjk-text"
          rows="2"
          maxlength="2000"
          required
          :disabled="busy"
          data-autofocus
        />
      </div>
      <!-- The server refuses a listen-and-choose question without its recording, and a word-image one without its
           picture. -->
      <div v-if="mediaField" class="field">
        <label class="field-label" :for="`${formId}-${mediaField.id}`">
          {{ t(mediaField.label) }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-${mediaField.id}`"
          v-model="mediaField.url"
          :disabled="busy"
          class="input"
          type="url"
          :aria-invalid="mediaError ? true : undefined"
          :aria-describedby="mediaError ? `${formId}-media-error` : undefined"
          maxlength="500"
          required
          placeholder="https://…"
        />
        <p v-if="mediaError" :id="`${formId}-media-error`" class="field-error" role="alert">{{ mediaError }}</p>
      </div>
      <div v-if="isTypedQuestion(type)" class="field">
        <label class="field-label" :for="`${formId}-answer`">
          {{ t('lessonEditor.question.correctAnswer') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-answer`"
          v-model="correctAnswerText"
          class="input cjk-text"
          maxlength="1000"
          required
          :disabled="busy"
          :aria-describedby="type === 'REARRANGE_SENTENCE' ? `${formId}-order-hint` : undefined"
        />
        <p v-if="type === 'REARRANGE_SENTENCE'" :id="`${formId}-order-hint`" class="field-hint">
          {{ t('lessonEditor.question.orderHint') }}
        </p>
      </div>
      <div v-else class="lesson-rows-set" role="group" :aria-labelledby="`${formId}-options`">
        <div class="lesson-rows-head">
          <span :id="`${formId}-options`" class="field-label">{{ t('lessonEditor.question.options') }}</span>
          <button
            v-if="type !== 'TRUE_FALSE' && activeDraft.options.length < MAX_ANSWERS"
            ref="addOptionButton"
            :disabled="busy"
            type="button"
            class="btn btn-secondary btn-sm"
            @click="addOption"
          >
            <IconGlyph name="plus" :size="16" />{{ t('lessonEditor.question.addOption') }}
          </button>
        </div>
        <!-- Answer · Right or wrong · Feedback: what a learner who picks a wrong answer reads. The explanation
             is for the right one. -->
        <div ref="optionsBox" class="lesson-rows-box">
          <div class="lesson-answer-row is-head" aria-hidden="true">
            <span>{{ t('lessonEditor.question.answerColumn') }}</span>
            <span>{{ t('lessonEditor.question.rightOrWrong') }}</span>
            <span>{{ t('lessonEditor.question.feedbackColumn') }}</span>
            <span />
          </div>
          <div
            v-for="(option, index) in activeDraft.options"
            :key="index"
            class="lesson-answer-row"
            data-row-item
            data-testid="answer-row"
          >
            <div class="lesson-phrase-field">
              <span class="lesson-phrase-label" aria-hidden="true">{{ t('lessonEditor.question.answerColumn') }}</span>
              <!-- Several lines, as learners see the pinyin of an answer on a line of its own. -->
              <textarea
                v-model="option.text"
                :disabled="busy"
                class="textarea cjk-text lesson-answer-text"
                :rows="option.text.split('\n').length"
                maxlength="1000"
                :aria-label="t('lessonEditor.question.option', { number: index + 1 })"
                :placeholder="t('lessonEditor.question.option', { number: index + 1 })"
                :aria-invalid="optionIssue?.index === index || undefined"
                :aria-describedby="optionIssue?.index === index ? `${formId}-answer-error` : undefined"
                :required="type === 'TRUE_FALSE' || requiresAnswerText(option)"
              />
            </div>
            <label class="choice is-centered">
              <input
                type="radio"
                :name="`${formId}-correct`"
                :checked="activeDraft.right === option"
                :disabled="busy"
                required
                @change="activeDraft.right = option"
              />
              <span aria-hidden="true">{{
                option === activeDraft.right
                  ? t('lessonEditor.question.correctAnswer')
                  : t('lessonEditor.question.wrong')
              }}</span>
              <span class="sr-only">{{ t('lessonEditor.question.rightLabel', { number: index + 1 }) }}</span>
            </label>
            <div class="lesson-phrase-field">
              <span class="lesson-phrase-label" aria-hidden="true">{{
                t('lessonEditor.question.feedbackColumn')
              }}</span>
              <input
                v-model="option.feedback"
                :disabled="busy || option === activeDraft.right"
                class="input cjk-text"
                maxlength="300"
                :aria-label="t('lessonEditor.question.feedbackLabel', { number: index + 1 })"
                :placeholder="option === activeDraft.right ? t('lessonEditor.question.feedbackRight') : undefined"
              />
            </div>
            <button
              v-if="type !== 'TRUE_FALSE'"
              type="button"
              class="btn btn-ghost btn-icon btn-sm"
              data-row-remove
              :disabled="busy || activeDraft.options.length <= MIN_ANSWERS"
              :aria-label="t('lessonEditor.question.removeOption', { number: index + 1 })"
              :title="t('lessonEditor.question.removeOption', { number: index + 1 })"
              @click="removeOption(index)"
            >
              <IconGlyph name="trash" :size="16" />
            </button>
            <span v-else aria-hidden="true" />
          </div>
        </div>
        <p class="field-hint">{{ t('lessonEditor.question.optionsHint') }}</p>
      </div>

      <div class="field">
        <label class="field-label" :for="`${formId}-explanation`">{{ t('lessonEditor.question.explanation') }}</label>
        <textarea
          :id="`${formId}-explanation`"
          v-model="explanation"
          :disabled="busy"
          class="textarea"
          rows="2"
          maxlength="2000"
          :aria-describedby="`${formId}-explanation-hint`"
        />
        <p :id="`${formId}-explanation-hint`" class="field-hint">{{ t('lessonEditor.question.explanationHint') }}</p>
      </div>

      <div class="field">
        <label class="field-label" :for="`${formId}-hint`">{{ t('lessonEditor.question.hint') }}</label>
        <textarea
          :id="`${formId}-hint`"
          v-model="hint"
          :disabled="busy"
          class="textarea"
          rows="2"
          maxlength="1000"
          :aria-describedby="`${formId}-hint-note`"
        />
        <p :id="`${formId}-hint-note`" class="field-hint">{{ t('lessonEditor.question.hintNote') }}</p>
      </div>
    </form>
    <template #footer>
      <p v-if="optionIssue" :id="`${formId}-answer-error`" class="field-error" role="alert">
        {{ localizeServerMessage(optionIssue.message, locale) }}
      </p>
      <p v-else-if="error" class="field-error" role="alert">{{ error }}</p>
      <button type="button" class="btn btn-secondary" :disabled="busy" @click="requestClose">
        {{ t('common.cancel') }}
      </button>
      <button
        type="submit"
        class="btn btn-primary"
        :form="formId"
        :disabled="busy || readOnly || missingRequired"
        :aria-busy="busy"
        data-testid="question-save"
      >
        {{ t('lessonEditor.question.save') }}
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { computed, reactive, ref, useId } from 'vue'

import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { lessonEditorMessages } from '@/plugins/lessonEditorMessages'
import type { EditorQuestion, QuestionPayload } from '@/types/adminClasses'
import { QUIZ_QUESTION_TYPES, type QuizQuestionType } from '@/types/api'
import { MAX_ANSWERS, MIN_ANSWERS, normalizeAnswerText, optionLabelProblem } from '@/utils/answerText'
import { isTypedQuestion, questionTypeKey } from '@/utils/classes'
import { focusAfterRowEdit } from '@/utils/focusRowList'
import { formText } from '@/utils/formText'
import { DEFAULT_QUESTION_POINTS } from '@/utils/lessonEditor'
import { AUDIO_LINK_MESSAGE, PICTURE_LINK_MESSAGE } from '@/utils/serverMessageRows/classes'
import { localizeServerMessage } from '@/utils/serverMessages'
import { parseWebUrl } from '@/utils/webUrl'
import { useLessonDrawerClose } from './useLessonPanelGuard'

/**
 * Add or edit a quiz question of any type, with its answers (the right one ticked, the wrong ones with the feedback a
 * learner who picks them reads) or typed answer, the explanation learners see with their result and the hint SparkBot
 * offers a stuck learner while the quiz allows hints. The parent mounts it for one opening, so the draft starts from
 * the question it is given.
 */
const props = defineProps<{
  question: EditorQuestion | null
  busy: boolean
  readOnly?: boolean
  error: string | null
}>()
const emit = defineEmits<{ save: [payload: QuestionPayload]; close: [] }>()

const { t, locale } = useLocalMessages({ lessonEditor: lessonEditorMessages, classes: classesMessages })
const formId = useId()
const addOptionButton = ref<HTMLButtonElement | null>(null)
const optionsBox = ref<HTMLDivElement | null>(null)

/** An answer as typed: its text and the feedback a learner who picks it reads. */
interface DraftOption {
  text: string
  feedback: string
}

interface OptionDraft {
  options: DraftOption[]
  right: DraftOption | null
}

const blankOption = (text = ''): DraftOption => ({ text, feedback: '' })

function buildDraft(
  source: readonly { text: string; correct: boolean; feedback: string | null }[] | undefined,
  fallback: () => DraftOption[],
): OptionDraft {
  const options = source?.length
    ? source.map((option) => ({ text: option.text, feedback: option.feedback ?? '' }))
    : fallback()
  while (options.length < MIN_ANSWERS) options.push(blankOption())
  const right = options[source?.length ? source.findIndex((option) => option.correct) : 0] ?? null
  return reactive({ options, right })
}

const initialType: QuizQuestionType = props.question?.type ?? 'MULTIPLE_CHOICE'
const type = ref<QuizQuestionType>(initialType)
const text = ref(props.question?.text ?? '')
// Keep custom and True/False option sets independent so switching types preserves unsaved edits in either.
const customDraft = buildDraft(initialType === 'TRUE_FALSE' ? undefined : props.question?.options, () =>
  Array.from({ length: 4 }, () => blankOption()),
)
const trueFalseDraft = buildDraft(initialType === 'TRUE_FALSE' ? props.question?.options : undefined, () => [
  blankOption(t('lessonEditor.question.true')),
  blankOption(t('lessonEditor.question.false')),
])
const activeDraft = computed(() => (type.value === 'TRUE_FALSE' ? trueFalseDraft : customDraft))
const correctAnswerText = ref(props.question?.correctAnswerText ?? '')
const explanation = ref(props.question?.explanation ?? '')
const hint = ref(props.question?.hint ?? '')
const mediaFields = reactive({
  LISTEN_CHOOSE: {
    id: 'audio',
    label: 'lessonEditor.question.audioUrl',
    key: 'audioUrl',
    invalid: AUDIO_LINK_MESSAGE,
    url: props.question?.audioUrl ?? '',
  },
  MATCH_WORD_IMAGE: {
    id: 'image',
    label: 'lessonEditor.question.imageUrl',
    key: 'imageUrl',
    invalid: PICTURE_LINK_MESSAGE,
    url: props.question?.imageUrl ?? '',
  },
})
const mediaField = computed(() =>
  type.value === 'LISTEN_CHOOSE' || type.value === 'MATCH_WORD_IMAGE' ? mediaFields[type.value] : null,
)
const mediaError = computed(() => {
  const field = mediaField.value
  const url = field?.url.trim()
  return field && url && !parseWebUrl(url) ? localizeServerMessage(field.invalid, locale.value) : null
})
const requestClose = useLessonDrawerClose(
  () => [
    type.value,
    text.value,
    customDraft,
    trueFalseDraft,
    correctAnswerText.value,
    explanation.value,
    hint.value,
    mediaFields,
  ],
  () => emit('close'),
)

function requiresAnswerText(option: DraftOption): boolean {
  return option === activeDraft.value.right || Boolean(formText(option.feedback))
}

const optionIssue = computed(() =>
  isTypedQuestion(type.value) ? null : optionLabelProblem(activeDraft.value.options, true),
)

const missingRequired = computed(() => {
  if (!normalizeAnswerText(text.value) || optionIssue.value) return true
  if (mediaField.value && (!mediaField.value.url.trim() || mediaError.value)) return true
  if (isTypedQuestion(type.value)) return !normalizeAnswerText(correctAnswerText.value)
  const { options, right } = activeDraft.value
  if (options.filter((option) => option.text.trim()).length < MIN_ANSWERS) return true
  return !right || options.some((option) => requiresAnswerText(option) && !option.text.trim())
})

function addOption(): void {
  activeDraft.value.options.push(blankOption())
  focusAfterRowEdit(optionsBox, addOptionButton)
}

function removeOption(index: number): void {
  const draft = activeDraft.value
  if (draft.options[index] === draft.right) draft.right = null
  draft.options.splice(index, 1)
  focusAfterRowEdit(optionsBox, addOptionButton, index)
}

function save(): void {
  if (props.busy || missingRequired.value) return
  const typed = isTypedQuestion(type.value)
  const { options, right } = activeDraft.value
  emit('save', {
    questionType: type.value,
    questionText: formText(text.value),
    points: props.question?.points ?? DEFAULT_QUESTION_POINTS,
    correctAnswerText: typed ? formText(correctAnswerText.value) : null,
    explanation: formText(explanation.value) || null,
    hint: formText(hint.value) || null,
    ...(mediaField.value ? { [mediaField.value.key]: mediaField.value.url.trim() } : {}),
    options: typed
      ? []
      : options
          .map((option) => ({
            optionText: formText(option.text),
            correctOption: option === right,
            feedback: formText(option.feedback) || null,
          }))
          .filter((option) => option.optionText),
  })
}
</script>
