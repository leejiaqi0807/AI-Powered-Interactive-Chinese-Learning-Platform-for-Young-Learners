<template>
  <div class="admin-learning-item-head">
    <strong>{{ t('adminLearning.questionNumber', { number: index + 1 }) }}</strong>
    <button
      class="btn btn-ghost btn-icon btn-sm"
      type="button"
      data-row-remove
      :disabled="!canRemove"
      :aria-label="t('adminLearning.removeItem', { number: index + 1 })"
      :title="t('adminLearning.removeItem', { number: index + 1 })"
      @click="emit('remove')"
    >
      <IconGlyph name="trash" :size="16" />
    </button>
  </div>
  <label class="field">
    <span class="field-label">{{ t('adminLearning.question') }}</span>
    <input
      v-model="item.prompt"
      class="input"
      maxlength="300"
      :aria-label="t('adminLearning.questionPromptFor', { number: index + 1 })"
      :placeholder="t('adminLearning.question')"
    />
  </label>
  <label class="field">
    <span class="field-label">
      {{ t('adminLearning.readAloud') }}<span class="required-mark" aria-hidden="true">*</span>
    </span>
    <input
      v-model="item.audioText"
      v-bind="errorAttributes('audio')"
      class="input cjk-text"
      lang="zh-CN"
      required
      maxlength="200"
      :aria-label="t('adminLearning.readAloudFor', { number: index + 1 })"
      :placeholder="t('adminLearning.readAloud')"
    />
  </label>
  <div
    ref="optionsContainer"
    class="admin-learning-options"
    role="group"
    :aria-label="t('adminLearning.answersFor', { number: index + 1 })"
  >
    <div class="admin-learning-option type-caption" aria-hidden="true">
      <span />
      <span>{{ t('adminLearning.answer') }}</span>
      <span>{{ t('adminLearning.pinyin') }}</span>
      <span />
    </div>
    <div v-for="(option, optionIndex) in item.options" :key="optionIndex" class="admin-learning-option" data-row-item>
      <label class="choice is-centered">
        <input
          v-model="item.correctIndex"
          v-bind="errorAttributes(`correct-${optionIndex}`)"
          type="radio"
          :name="`${formId}-right-${index}`"
          :value="optionIndex"
        />
        <span class="sr-only">{{ t('adminLearning.rightAnswerFor', { number: optionIndex + 1 }) }}</span>
      </label>
      <input
        v-model="option.text"
        v-bind="errorAttributes(`answer-${optionIndex}`)"
        required
        class="input"
        maxlength="200"
        :aria-label="t('adminLearning.answerNumber', { number: optionIndex + 1 })"
        :placeholder="t('adminLearning.answer')"
      />
      <input
        v-model="option.pinyin"
        class="input"
        maxlength="200"
        :aria-label="t('adminLearning.answerPinyin', { number: optionIndex + 1 })"
        :placeholder="t('adminLearning.pinyin')"
      />
      <button
        class="btn btn-ghost btn-icon btn-sm"
        type="button"
        data-row-remove
        :disabled="item.options.length <= MIN_ANSWERS"
        :aria-label="t('adminLearning.removeAnswer', { number: optionIndex + 1 })"
        :title="t('adminLearning.removeAnswer', { number: optionIndex + 1 })"
        @click="removeOption(optionIndex)"
      >
        <IconGlyph name="trash" :size="16" />
      </button>
    </div>
    <button
      ref="addOptionButton"
      class="btn btn-secondary btn-sm"
      type="button"
      :disabled="item.options.length >= MAX_ANSWERS"
      @click="addOption"
    >
      <IconGlyph name="plus" :size="14" />
      <span>{{ t('adminLearning.addAnswer') }}</span>
    </button>
  </div>
  <label class="field">
    <span class="field-label">{{ t('adminLearning.explanation') }}</span>
    <input
      v-model="item.explanation"
      class="input"
      maxlength="500"
      :aria-label="t('adminLearning.questionExplanationFor', { number: index + 1 })"
      :placeholder="t('adminLearning.explanation')"
    />
  </label>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { adminPracticeLibraryBundle } from '@/plugins/adminPracticeLibraryMessages'
import type { PracticeItemData } from '@/types/learn'
import { MAX_ANSWERS, MIN_ANSWERS } from '@/utils/answerText'
import { focusAfterRowEdit } from '@/utils/focusRowList'

const item = defineModel<PracticeItemData>('item', { required: true })
const props = defineProps<{
  index: number
  formId: string
  canRemove: boolean
  invalidField?: string
}>()
const emit = defineEmits<{ remove: []; edit: [] }>()

function errorAttributes(field: string) {
  return props.invalidField === field ? { 'aria-invalid': true, 'aria-errormessage': `${props.formId}-error` } : {}
}

const { t } = useLocalMessages({ adminLearning: adminPracticeLibraryBundle })
const optionsContainer = ref<HTMLElement | null>(null)
const addOptionButton = ref<HTMLButtonElement | null>(null)

function addOption(): void {
  emit('edit')
  item.value.options.push({ text: '', pinyin: null })
  focusAfterRowEdit(optionsContainer, addOptionButton)
}

/** Deleting an option preserves the selected answer, or clears it so the admin picks an explicit replacement. */
function removeOption(optionIndex: number): void {
  emit('edit')
  const { options, correctIndex } = item.value
  options.splice(optionIndex, 1)
  if (correctIndex === optionIndex) item.value.correctIndex = null
  else if (correctIndex !== null && correctIndex > optionIndex) item.value.correctIndex = correctIndex - 1
  focusAfterRowEdit(optionsContainer, addOptionButton, optionIndex)
}
</script>
