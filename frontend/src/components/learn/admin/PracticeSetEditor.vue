<template>
  <AppOverlay
    variant="drawer"
    size="lg"
    :title="existing ? t('adminLearning.editActivity') : t('adminLearning.newActivity')"
    :subtitle="subtitle"
    :busy="inspecting || saving"
    test-id="set-editor"
    @close="requestClose"
  >
    <form
      :id="formId"
      ref="formElement"
      class="form-grid admin-learning-form"
      :inert="inspecting"
      novalidate
      @input="formError = null"
      @change="formError = null"
      @submit.prevent="save"
    >
      <div v-if="existing" class="admin-tags">
        <span class="tag is-outline">{{ t(`practiceType.${existing.type}`) }}</span>
        <span class="admin-meta">{{ authorLine }}</span>
      </div>
      <div v-else class="field">
        <label class="field-label" :for="`${formId}-type`">{{ t('adminLearning.type') }}</label>
        <select
          :id="`${formId}-type`"
          :value="type"
          class="select"
          :disabled="saving"
          data-testid="editor-type"
          data-autofocus
          @change="changeType"
        >
          <option v-for="option in PRACTICE_TYPES" :key="option" :value="option">
            {{ t(`practiceType.${option}`) }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="field-label" :for="`${formId}-title`">
          {{ t('adminLearning.title') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-title`"
          ref="titleField"
          v-model="form.title"
          class="input"
          maxlength="200"
          required
          :disabled="saving"
          :aria-invalid="Boolean(titleError)"
          :aria-describedby="titleError ? `${formId}-title-error` : undefined"
          :placeholder="t('adminLearning.titlePlaceholder')"
          data-testid="editor-title"
          :data-autofocus="existing ? '' : undefined"
        />
        <p v-if="titleError" :id="`${formId}-title-error`" class="field-error" role="alert">{{ titleError }}</p>
      </div>

      <div class="field">
        <label class="field-label" :for="`${formId}-level`">
          {{ t('adminLearning.level')
          }}<span v-if="existing?.hskLevel !== null" class="required-mark" aria-hidden="true">*</span>
        </label>
        <select :id="`${formId}-level`" v-model.number="form.hskLevel" class="select" :disabled="saving">
          <option v-if="existing?.hskLevel === null" :value="null">{{ t('adminLearning.noLevel') }}</option>
          <option v-for="level in 6" :key="level" :value="level">{{ t('hsk.number', { level }) }}</option>
        </select>
      </div>

      <TracingSetFields
        v-if="type === 'TRACING'"
        v-model:hanzi="form.items[0]!.hanzi"
        v-model:pinyin="form.items[0]!.pinyin"
        v-model:meaning="form.items[0]!.meaning"
        :form-id="formId"
        :disabled="saving"
        :tracing="tracing"
      />

      <!-- Items of every other type -->
      <fieldset v-else-if="itemKeys" ref="itemsFieldset" class="field-set" :disabled="saving">
        <legend>{{ t(itemKeys.count, { count: form.items.length }) }}</legend>
        <p v-if="type === 'DRAG_DROP' || type === 'TYPING'" class="field-hint">
          {{ t(type === 'DRAG_DROP' ? 'adminLearning.extraTiles' : 'adminLearning.lookAlike') }}
        </p>

        <div
          v-for="(item, index) in form.items"
          :key="`item-${index}`"
          :class="usesWords ? 'admin-learning-words' : 'admin-learning-item'"
          data-row-item
          data-testid="editor-item"
        >
          <template v-if="usesWords">
            <div class="admin-learning-word-row" :class="{ 'is-sentence': type === 'DRAG_DROP' }">
              <label class="field">
                <span class="field-label"
                  >{{
                    t(type === 'DRAG_DROP' ? 'adminLearning.sentenceTilesFor' : 'adminLearning.chineseFor', {
                      number: index + 1,
                    })
                  }}<span class="required-mark" aria-hidden="true">*</span></span
                >
                <input
                  v-model="item.hanzi"
                  class="input cjk-text"
                  lang="zh-CN"
                  required
                  maxlength="100"
                  v-bind="invalid(index, 'hanzi')"
                  :placeholder="type === 'DRAG_DROP' ? t('adminLearning.sentenceTiles') : undefined"
                />
              </label>
              <label class="field">
                <span class="field-label"
                  >{{ t('adminLearning.pinyin')
                  }}<span v-if="type === 'TYPING'" class="required-mark" aria-hidden="true">*</span></span
                >
                <input
                  v-model="item.pinyin"
                  class="input"
                  :required="type === 'TYPING'"
                  maxlength="200"
                  v-bind="invalid(index, 'pinyin')"
                  :aria-label="t('adminLearning.pinyinFor', { number: index + 1 })"
                />
              </label>
              <label class="field">
                <span class="field-label"
                  >{{ t('adminLearning.meaning') }}<span class="required-mark" aria-hidden="true">*</span></span
                >
                <input
                  v-model="item.meaning"
                  class="input"
                  required
                  maxlength="200"
                  v-bind="invalid(index, 'meaning')"
                  :aria-label="t('adminLearning.meaningFor', { number: index + 1 })"
                />
              </label>
              <button
                class="btn btn-ghost btn-icon btn-sm"
                type="button"
                data-row-remove
                :disabled="form.items.length <= 1"
                :aria-label="t('adminLearning.removeItem', { number: index + 1 })"
                :title="t('adminLearning.removeItem', { number: index + 1 })"
                @click="removeItem(index)"
              >
                <IconGlyph name="trash" :size="16" />
              </button>
            </div>
            <!-- A card's example sentence and its meaning, shown on the back of the card. -->
            <div v-if="type === 'FLASHCARDS'" class="admin-learning-item-row">
              <label class="field">
                <span class="field-label">{{ t('adminLearning.example') }}</span>
                <input
                  v-model="item.example"
                  class="input cjk-text"
                  lang="zh-CN"
                  maxlength="200"
                  :aria-label="t('adminLearning.exampleFor', { number: index + 1 })"
                />
              </label>
              <label class="field">
                <span class="field-label">{{ t('adminLearning.exampleMeaning') }}</span>
                <input
                  v-model="item.exampleMeaning"
                  class="input"
                  maxlength="300"
                  :aria-label="t('adminLearning.exampleMeaningFor', { number: index + 1 })"
                />
              </label>
            </div>
            <label v-if="type === 'DRAG_DROP' || type === 'TYPING'" class="field">
              <span class="field-label"
                >{{
                  t(type === 'DRAG_DROP' ? 'adminLearning.extraTilesFor' : 'adminLearning.lookAlikeFor', {
                    number: index + 1,
                  })
                }}<span v-if="type === 'TYPING'" class="required-mark" aria-hidden="true">*</span></span
              >
              <input
                v-model="item.distractors"
                class="input cjk-text"
                lang="zh-CN"
                :required="type === 'TYPING'"
                maxlength="255"
                v-bind="invalid(index, 'distractors')"
              />
            </label>
          </template>

          <ListeningQuestionCard
            v-else
            v-model:item="form.items[index]!"
            :index="index"
            :form-id="formId"
            :can-remove="form.items.length > 1"
            :invalid-field="formError?.item === index ? formError.field : undefined"
            @edit="formError = null"
            @remove="removeItem(index)"
          />
        </div>

        <button
          ref="addItemButton"
          class="btn btn-secondary btn-sm"
          type="button"
          :disabled="form.items.length >= MAX_ITEMS"
          @click="addItem"
        >
          <IconGlyph name="plus" :size="14" />
          <span>{{ t(itemKeys.add) }}</span>
        </button>
      </fieldset>

      <!-- The server works out the XP from the level and the number of items when they are saved. -->
      <p
        v-if="existing && form.hskLevel === existing.hskLevel && form.items.length === existing.items.length"
        class="field-hint"
      >
        {{
          t(existing.type === 'FLASHCARDS' ? 'adminLearning.flashcardXpRule' : 'adminLearning.xpRule', {
            xp: existing.xpReward,
          })
        }}
      </p>
    </form>
    <template #footer>
      <template v-if="conflict">
        <p class="field-error" role="alert">
          {{ t(inspectFailed ? 'adminLearning.activityError' : 'adminLearning.editConflict') }}
        </p>
        <button class="btn btn-secondary" type="button" :disabled="inspecting" @click="inspectSaved">
          {{ t('adminLearning.inspectSaved') }}
        </button>
      </template>
      <p v-else-if="formError" :id="`${formId}-error`" class="field-error" role="alert">{{ formError.message() }}</p>
      <button class="btn btn-secondary" type="button" :disabled="inspecting || saving" @click="requestClose">
        {{ t('common.cancel') }}
      </button>
      <button
        class="btn btn-primary"
        type="submit"
        :form="formId"
        :disabled="tracing.blocked || conflict"
        :aria-disabled="saving || undefined"
        :aria-busy="saving"
        data-testid="editor-save"
      >
        {{ existing ? t('adminLearning.saveChanges') : t('adminLearning.saveDraft') }}
      </button>
    </template>
  </AppOverlay>
  <ConfirmDialog v-bind="leaveDialog" tone="danger" />
  <ConfirmDialog
    :open="pendingType !== null"
    :title="t('adminLearning.switchTypeTitle')"
    :message="t('adminLearning.switchTypeMessage')"
    :confirm-label="t('adminLearning.switchType')"
    :cancel-label="t('common.keepEditing')"
    tone="danger"
    @cancel="pendingType = null"
    @confirm="applyType"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, useId } from 'vue'

import { adminLearningApi } from '@/api/learn'
import AppOverlay from '@/components/common/AppOverlay.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { adminPracticeLibraryBundle } from '@/plugins/adminPracticeLibraryMessages'
import { PRACTICE_TYPES, type AdminPracticeSetDetail, type PracticeItemData, type PracticeType } from '@/types/learn'
import {
  learnAnswerKey,
  normalizeAnswerText,
  pinyinLetterCount,
  practiceChoiceProblem,
  practiceTiles,
  typingDistractors,
} from '@/utils/answerText'
import { apiErrorStatus, resolveApiError } from '@/utils/apiError'
import { focusAfterRowEdit } from '@/utils/focusRowList'
import { formatNumber } from '@/utils/format'
import {
  CARD_REQUIRED_MESSAGE,
  LISTENING_TEXT_REQUIRED_MESSAGE,
  LOOK_ALIKES_REQUIRED_MESSAGE,
  PAIR_CHINESE_REPEATED_MESSAGE,
  PAIR_MEANING_REPEATED_MESSAGE,
  PAIR_REQUIRED_MESSAGE,
  PINYIN_LETTERS_REQUIRED_MESSAGE,
  RIGHT_ANSWER_REQUIRED_MESSAGE,
  SENTENCE_REQUIRED_MESSAGE,
  WORD_REQUIRED_MESSAGE,
} from '@/utils/serverMessageRows/learn'
import { localizeServerMessage } from '@/utils/serverMessages'

import ListeningQuestionCard from './ListeningQuestionCard.vue'
import TracingSetFields, { useTracingSetFields } from './TracingSetFields.vue'

const props = defineProps<{
  existing: AdminPracticeSetDetail | null
  saveSet: typeof adminLearningApi.savePracticeSet
}>()
const emit = defineEmits<{ close: []; inspect: [set: AdminPracticeSetDetail]; saved: [set: AdminPracticeSetDetail] }>()

/** A set has at most 30 items (the server's rule): Add stops there. */
const MAX_ITEMS = 30

const { t, locale } = useLocalMessages({ adminLearning: adminPracticeLibraryBundle })
const serverRule = (message: string) => localizeServerMessage(message, locale.value)
const formId = `set-${useId()}`
const { isUnmounted, guardRequest } = useStaleGuard()
const conflict = ref(false)
const latest = useResource(async () => {
  const set = props.existing
  return set ? adminLearningApi.practiceSet(set.type, set.id) : null
}, false)
const { pending: inspecting, error: inspectFailed } = latest

async function inspectSaved(): Promise<void> {
  if (!props.existing || inspecting.value) return
  const isStale = guardRequest()
  await latest.reload()
  if (!isStale() && latest.data.value) emit('inspect', latest.data.value)
}

const type = ref<PracticeType>(props.existing?.type ?? 'FLASHCARDS')
const form = reactive<{
  title: string
  hskLevel: number | null
  items: PracticeItemData[]
}>({
  title: props.existing?.title ?? '',
  hskLevel: props.existing ? props.existing.hskLevel : 1,
  items: props.existing?.items.length
    ? props.existing.items.map((item) => ({ ...item, options: item.options.map((option) => ({ ...option })) }))
    : [emptyItem(type.value)],
})
const saving = ref(false)
interface FormError {
  message: () => string
  item?: number
  field?: string
}
const formError = ref<FormError | null>(null)
const formElement = ref<HTMLFormElement | null>(null)
const itemsFieldset = ref<HTMLFieldSetElement | null>(null)
const addItemButton = ref<HTMLButtonElement | null>(null)
const titleField = ref<HTMLInputElement | null>(null)
const tracing = useTracingSetFields(
  () => (type.value === 'TRACING' ? (form.items[0]?.hanzi ?? '') : null),
  props.existing,
  serverRule,
)
const snapshot = () => JSON.stringify([form, tracing.strokeCount, tracing.characterStrokes, tracing.faintAfterHint])
const initial = snapshot()
const dirty = computed(() =>
  props.existing ? snapshot() !== initial : Boolean(form.title) || form.hskLevel !== 1 || hasEnteredContent(),
)
const { leaveDialog, askToLeave } = useEditorLeaveGuard(
  (route) => route.name === 'admin-practice-library',
  dirty,
  saving,
)

function requestClose(): void {
  // A save that fails still needs the draft: the editor closes once the server has answered.
  if (saving.value) return
  if (dirty.value) askToLeave(() => emit('close'))
  else emit('close')
}
const { error: titleError, validate: validateTitle } = useFieldCheck(
  computed(() => form.title),
  (title) => (normalizeAnswerText(title) ? null : t('adminLearning.titleRequired')),
)

const usesWords = computed(() => type.value !== 'LISTENING')

const subtitle = computed(() => {
  if (!props.existing) return t('adminLearning.newActivitySubtitle')
  return t(props.existing.status === 'PUBLISHED' ? 'adminLearning.liveEditSubtitle' : 'adminLearning.draftEditSubtitle')
})

/** "Created by Ana"; once the set has been published, "Created by Ana · played by 8 learners". */
const authorLine = computed(() => {
  const set = props.existing
  if (!set) return ''
  const author = set.createdBy ?? t('adminLearning.platformTeam')
  if (set.status === 'DRAFT') return t('adminLearning.createdBy', { author })
  return t('adminLearning.createdByPlayed', { author, count: formatNumber(set.playedBy) }, set.playedBy)
})

const ITEM_KEYS: Readonly<Record<Exclude<PracticeType, 'TRACING'>, { count: string; add: string }>> = {
  FLASHCARDS: { count: 'adminLearning.cardsCount', add: 'adminLearning.addCard' },
  LISTENING: { count: 'adminLearning.questionsCount', add: 'adminLearning.addQuestion' },
  DRAG_DROP: { count: 'adminLearning.sentencesCount', add: 'adminLearning.addSentence' },
  MATCHING: { count: 'adminLearning.pairsCount', add: 'adminLearning.addPair' },
  TYPING: { count: 'adminLearning.wordsCount', add: 'adminLearning.addWord' },
}
const itemKeys = computed(() => (type.value === 'TRACING' ? null : ITEM_KEYS[type.value]))

function emptyItem(forType: PracticeType): PracticeItemData {
  const choice = forType === 'LISTENING'
  return {
    hanzi: null,
    pinyin: null,
    meaning: null,
    prompt: null,
    audioText: null,
    example: null,
    exampleMeaning: null,
    options: choice
      ? [
          { text: '', pinyin: null },
          { text: '', pinyin: null },
        ]
      : [],
    correctIndex: choice ? 0 : null,
    explanation: null,
    distractors: null,
  }
}

function addItem(): void {
  formError.value = null
  form.items.push(emptyItem(type.value))
  focusAfterRowEdit(itemsFieldset, addItemButton)
}

function removeItem(index: number): void {
  formError.value = null
  form.items.splice(index, 1)
  focusAfterRowEdit(itemsFieldset, addItemButton, index)
}

const pendingType = ref<PracticeType | null>(null)

function hasEnteredContent(): boolean {
  return (
    JSON.stringify(form.items) !== JSON.stringify([emptyItem(type.value)]) ||
    tracing.strokeCount !== null ||
    tracing.faintAfterHint
  )
}

function changeType(event: Event): void {
  const select = event.currentTarget
  if (!(select instanceof HTMLSelectElement)) return
  const next = PRACTICE_TYPES.find((kind) => kind === select.value)
  select.value = type.value
  if (!next || saving.value || next === type.value || props.existing) return
  pendingType.value = next
  if (!hasEnteredContent()) applyType()
}

function applyType(): void {
  if (!pendingType.value) return
  type.value = pendingType.value
  pendingType.value = null
  form.items = [emptyItem(type.value)]
  formError.value = null
}

const problemAt = (item: number) => (field: string, message: string) => ({
  item,
  field,
  message: () => serverRule(message),
})

const invalid = (item: number, field: string) =>
  formError.value?.item === item && formError.value.field === field
    ? { 'aria-invalid': true, 'aria-errormessage': `${formId}-error` }
    : {}

/** The first row the server would refuse, so that its field can be shown. Rules about the whole set stay with it. */
function itemProblem(): FormError | null {
  const kind = type.value
  if (kind === 'LISTENING') return listeningProblem()
  if (kind === 'TRACING') return null

  const seen = { hanzi: new Set<string>(), meaning: new Set<string>() }
  for (const [item, word] of form.items.entries()) {
    const problem = problemAt(item)
    const hanzi = learnAnswerKey(word.hanzi ?? '')
    const meaning = learnAnswerKey(word.meaning ?? '')
    const missing = !hanzi ? 'hanzi' : !meaning ? 'meaning' : null
    switch (kind) {
      case 'FLASHCARDS':
        if (missing) return problem(missing, CARD_REQUIRED_MESSAGE)
        break
      case 'MATCHING':
        if (missing) return problem(missing, PAIR_REQUIRED_MESSAGE)
        if (seen.hanzi.has(hanzi)) return problem('hanzi', PAIR_CHINESE_REPEATED_MESSAGE)
        if (seen.meaning.has(meaning)) return problem('meaning', PAIR_MEANING_REPEATED_MESSAGE)
        seen.hanzi.add(hanzi)
        seen.meaning.add(meaning)
        break
      case 'DRAG_DROP':
        if (missing || practiceTiles(word.hanzi).length < 2)
          return problem(missing ?? 'hanzi', SENTENCE_REQUIRED_MESSAGE)
        break
      case 'TYPING': {
        if (!hanzi) return problem('hanzi', WORD_REQUIRED_MESSAGE)
        if (!word.pinyin?.trim()) return problem('pinyin', WORD_REQUIRED_MESSAGE)
        if (!meaning) return problem('meaning', WORD_REQUIRED_MESSAGE)
        if (pinyinLetterCount(word.pinyin) === 0) return problem('pinyin', PINYIN_LETTERS_REQUIRED_MESSAGE)
        const decoys = typingDistractors(word.distractors)
        if (decoys.size < 2 || decoys.has(hanzi)) return problem('distractors', LOOK_ALIKES_REQUIRED_MESSAGE)
      }
    }
  }
  return null
}

function listeningProblem(): FormError | null {
  for (const [item, question] of form.items.entries()) {
    const problem = problemAt(item)
    if (question.correctIndex === null || !question.options[question.correctIndex])
      return problem('correct-0', RIGHT_ANSWER_REQUIRED_MESSAGE)
    if (!normalizeAnswerText(question.audioText ?? '')) return problem('audio', LISTENING_TEXT_REQUIRED_MESSAGE)
    const issue = practiceChoiceProblem(question.options)
    if (issue) return problem(`answer-${issue.index}`, issue.message)
  }
  return null
}

async function save(): Promise<void> {
  if (saving.value || conflict.value) return
  formError.value = null
  if (!validateTitle()) {
    titleField.value?.focus()
    return
  }
  formError.value = itemProblem()
  const tracingData = tracing.validate()
  if (formError.value || !tracingData) {
    await nextTick()
    formElement.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }
  const isStale = guardRequest()
  saving.value = true
  try {
    const saved = await props.saveSet(type.value, props.existing?.id ?? null, {
      title: form.title.trim(),
      stage: props.existing ? props.existing.stage : 'GUIDED',
      hskLevel: form.hskLevel,
      ...tracingData,
      items: form.items,
    })
    if (!isStale()) emit('saved', saved)
  } catch (reason) {
    if (!isStale()) {
      conflict.value = Boolean(props.existing && apiErrorStatus(reason) === 409)
      formError.value = { message: () => resolveApiError(reason, t('adminLearning.saveFailed')) }
    }
  } finally {
    if (!isUnmounted()) saving.value = false
  }
}
</script>
