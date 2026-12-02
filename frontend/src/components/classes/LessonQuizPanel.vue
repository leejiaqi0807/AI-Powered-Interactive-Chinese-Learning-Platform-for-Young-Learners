<template>
  <div class="lesson-with-rail">
    <section class="panel authoring-card" aria-labelledby="lesson-quiz-title">
      <template v-if="questions.length">
        <div class="section-header">
          <h2 id="lesson-quiz-title" class="card-title">{{ t('lessonEditor.quiz.questions') }}</h2>
          <button
            v-if="canEdit"
            ref="addQuestionButton"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="full || working"
            :aria-describedby="full ? countHintId : undefined"
            data-testid="add-question"
            @click="openQuestion(null)"
          >
            <IconGlyph name="plus" :size="16" />{{ t('lessonEditor.quiz.addQuestion') }}
          </button>
        </div>
        <p v-if="quiz?.questionsLocked" class="callout">
          <IconGlyph name="lock" :size="18" /><span>{{ t('lessonEditor.quiz.locked') }}</span>
        </p>
        <ol ref="questionList" class="row-list lesson-questions">
          <li v-for="(question, index) in questions" :key="question.id" data-testid="quiz-question">
            <span class="authoring-tile is-sm" aria-hidden="true">{{ index + 1 }}</span>
            <div class="lesson-question-copy">
              <span class="lesson-question-tags">
                <span class="tag is-sm">{{ t(questionTypeKey(question.type)) }}</span>
                <span v-if="question.aiDraft" class="tag is-sm" data-testid="ai-draft-tag">
                  {{ t('lessonEditor.quiz.aiDraftTag') }}
                </span>
              </span>
              <strong class="row-list-title"><CjkText :text="question.text" /></strong>
              <span v-if="question.audioUrl" class="row-list-meta">
                {{ t('lessonEditor.quiz.audio', { file: fileName(question.audioUrl) }) }}
              </span>
              <span v-if="question.options.length" class="lesson-question-options">
                <span
                  v-for="option in question.options"
                  :key="option.id"
                  class="tag"
                  :class="option.correct ? 'is-strong' : 'is-outline'"
                >
                  <IconGlyph v-if="option.correct" name="check" :size="14" />
                  <CjkText :text="option.text" />
                  <span v-if="option.correct" class="sr-only"> ({{ t('lessonEditor.question.correctAnswer') }})</span>
                </span>
              </span>
              <span v-else-if="question.correctAnswerText" class="row-list-meta">
                <CjkText :text="t('lessonEditor.quiz.answer', { answer: question.correctAnswerText })" />
              </span>
              <span v-if="question.explanation" class="row-list-meta">
                <CjkText :text="t('lessonEditor.quiz.explanation', { text: question.explanation })" />
              </span>
            </div>
            <div v-if="canEdit" class="row-list-actions">
              <button
                type="button"
                class="btn btn-ghost btn-icon btn-sm"
                :disabled="working"
                :aria-label="t('lessonEditor.quiz.deleteLabel', { number: index + 1 })"
                :title="t('lessonEditor.quiz.deleteQuestion')"
                @click="deleteQuestion(question)"
              >
                <IconGlyph name="trash" :size="16" />
              </button>
              <!-- An unchecked AI draft: Keep checks it as it is; saving an edit checks it too (A3.28 → A3.37). -->
              <button
                v-if="question.aiDraft"
                type="button"
                class="btn btn-secondary btn-sm"
                :disabled="working"
                :data-question-keep="index + 1"
                :aria-label="t('lessonEditor.quiz.keepLabel', { number: index + 1 })"
                data-testid="keep-question"
                @click="keepQuestion(question)"
              >
                <IconGlyph name="check" :size="16" />{{ t('lessonEditor.quiz.keep') }}
              </button>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                :disabled="working"
                :data-question-edit="index + 1"
                :aria-label="t('lessonEditor.quiz.editLabel', { number: index + 1 })"
                @click="openQuestion(question)"
              >
                <IconGlyph name="edit" :size="16" />{{ t('common.edit') }}
              </button>
            </div>
          </li>
        </ol>
      </template>
      <template v-else>
        <h2 id="lesson-quiz-title" class="sr-only">{{ t('lessonEditor.quiz.questions') }}</h2>
        <!-- Nothing yet: adding the first question is the main task here, so it is the primary button. -->
        <StatePanel
          tone="empty"
          icon="quiz"
          :title="t('lessonEditor.quiz.emptyTitle')"
          :message="t('lessonEditor.quiz.emptyMessage')"
        >
          <template v-if="canEdit" #actions>
            <button
              ref="addQuestionButton"
              type="button"
              class="btn btn-primary"
              :disabled="working"
              data-testid="add-first-question"
              @click="openQuestion(null)"
            >
              <IconGlyph name="plus" :size="16" />{{ t('lessonEditor.quiz.addQuestion') }}
            </button>
          </template>
        </StatePanel>
      </template>
    </section>

    <div class="lesson-rail">
      <section v-if="pendingDraft && draftError" class="panel authoring-card">
        <p role="alert">
          {{ draftError }} {{ t('lessonEditor.quiz.pendingDraft', { count: pendingDraft.questions.length }) }}
        </p>
        <div class="row-list-actions">
          <button
            ref="retryDraftButton"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="working || !canEdit"
            @click="saveDraftQuestions"
          >
            {{ t('common.retry') }}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="working" @click="discardDraft">
            {{ t('lessonEditor.quiz.discardRemaining') }}
          </button>
        </div>
      </section>
      <AdminQuizDraftPanel
        v-if="canEdit"
        ref="draftPanel"
        :lesson-id="editor.lessonId"
        :count-hint-id="countHintId"
        :remaining="remaining"
        :disabled="busy || pendingDraft !== null"
        @quiz-draft="addDraftQuestions"
        @generating="generating = $event"
      />
      <section class="panel authoring-card" aria-labelledby="lesson-quiz-hints-title">
        <div class="authoring-card-head">
          <h2 id="lesson-quiz-hints-title" class="card-title">{{ t('lessonEditor.quiz.hintsTitle') }}</h2>
          <p class="type-caption">{{ t('lessonEditor.quiz.hintsSubtitle') }}</p>
        </div>
        <!-- The quiz's one setting. It is not a question, so it stays editable when the questions are locked. -->
        <div class="lesson-quiz-setting">
          <div class="row-list-copy">
            <label class="row-list-title" :for="`${baseId}-hints`">{{ t('lessonEditor.quiz.hints') }}</label>
            <span :id="`${baseId}-hints-note`" class="row-list-meta">{{ t('lessonEditor.quiz.hintsNote') }}</span>
          </div>
          <span class="lesson-quiz-switch">
            <span aria-hidden="true">{{
              hintsChecked ? t('lessonEditor.quiz.hintsOn') : t('lessonEditor.quiz.hintsOff')
            }}</span>
            <input
              :id="`${baseId}-hints`"
              ref="hintsSwitch"
              class="switch"
              type="checkbox"
              role="switch"
              :checked="hintsChecked"
              :disabled="!editor.editable || working"
              :aria-describedby="`${baseId}-hints-note`"
              data-testid="quiz-hints"
              @change="setHints($event.target as HTMLInputElement)"
            />
          </span>
        </div>
        <p class="type-caption">
          {{ hintsChecked ? t('lessonEditor.quiz.hintsOnNote') : t('lessonEditor.quiz.hintsOffNote') }}
        </p>
      </section>
    </div>

    <LessonQuestionDrawer
      v-if="editingQuestion !== undefined"
      :question="editingQuestion"
      :saved="conflictingQuestion"
      :recovery="questionRecovery"
      :read-only="!canEdit"
      :busy="busy"
      :error="drawerError"
      @reload="emit('stale')"
      @review="useSavedQuestion"
      @close="editingQuestion = undefined"
      @save="saveQuestion"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'

import { lessonEditorApi } from '@/api/adminClasses'
import AdminQuizDraftPanel from '@/components/classes/AdminQuizDraftPanel.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { lessonEditorMessages } from '@/plugins/lessonEditorMessages'
import type { AiQuizGeneratorResponse } from '@/types/api'
import type { EditorQuestion, LessonEditor, QuestionPayload } from '@/types/adminClasses'
import { apiErrorStatus, resolveApiError } from '@/utils/apiError'
import { questionTypeKey } from '@/utils/classes'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { QUIZ_SIZE, lessonQuiz, quizDraftToQuestionPayloads } from '@/utils/lessonEditor'
import { retryableSubmission } from '@/utils/retryableSubmission'

import LessonQuestionDrawer from './LessonQuestionDrawer.vue'
import { useLessonPanelGuard } from './useLessonPanelGuard'

/**
 * The Quiz tab: the lesson's quiz of exactly 5 questions, with AI-assisted drafts and the "Allow SparkBot hints"
 * switch beside it. At 5 questions, Add question and AI drafts stop until one is deleted.
 */
const props = defineProps<{ editor: LessonEditor }>()
const emit = defineEmits<{
  stale: []
  updated: [editor: LessonEditor]
  notice: [message: string]
  error: [reason: unknown, errorKey: string]
  /** A question was deleted: the editor offers Undo, which puts it back in its place. */
  deleted: [question: EditorQuestion, quizId: number]
  /** A write or an AI draft starts (true) or ends (false); the editor's tabs and Publish wait for it. */
  saving: [saving: boolean]
  draftPending: [pending: boolean]
}>()

const { t } = useLocalMessages({ lessonEditor: lessonEditorMessages, classes: classesMessages })
const baseId = useId()
const countHintId = `${baseId}-count-hint`

const quiz = computed(() => lessonQuiz(props.editor))
const questions = computed(() => quiz.value?.questions ?? [])
const canEdit = computed(() => props.editor.editable && !quiz.value?.questionsLocked)
const remaining = computed(() => Math.max(0, QUIZ_SIZE - questions.value.length))
const full = computed(() => remaining.value === 0)
/** The setting being saved; null while no save of it is out. */
const savingHints = ref<boolean | null>(null)
/** What the switch shows: the saved setting, or the new one while it is being saved. */
const hintsChecked = computed(() => savingHints.value ?? quiz.value?.hintsAllowed ?? false)

const quizCreation = retryableSubmission()
const manualQuestion = retryableSubmission()
const draftQuestion = retryableSubmission()
const pendingDraft = ref<{ questions: QuestionPayload[]; quizId: number | null } | null>(null)
const draftError = ref<string | null>(null)
const retryDraftButton = ref<HTMLButtonElement | null>(null)
watch(
  () => pendingDraft.value !== null,
  (pending) => emit('draftPending', pending),
  { flush: 'sync' },
)

function resetDraft(): void {
  pendingDraft.value = null
  draftError.value = null
  draftQuestion.reset()
}

async function discardDraft(): Promise<void> {
  resetDraft()
  await nextTick()
  const target = draftPanel.value?.focusTarget() ?? (full.value ? hintsSwitch.value : addQuestionButton.value)
  target?.focus()
}

const busy = ref(false)
const generating = ref(false)
/** A write or an AI draft is out: no other change starts meanwhile. */
const working = computed(() => busy.value || generating.value)
/** Undefined closes the drawer; null opens it for a new question. */
const editingQuestion = ref<EditorQuestion | null>()
const staleQuestionEditor = shallowRef<LessonEditor | null>(null)
const drawerError = ref<string | null>(null)
const addQuestionButton = ref<HTMLButtonElement | null>(null)
const draftPanel = ref<InstanceType<typeof AdminQuizDraftPanel> | null>(null)
const hintsSwitch = ref<HTMLInputElement | null>(null)
const questionList = ref<HTMLOListElement | null>(null)

function questionActionButton(number: number, kind: 'edit' | 'keep'): HTMLButtonElement | null {
  return questionList.value?.querySelector<HTMLButtonElement>(`[data-question-${kind}="${number}"]`) ?? null
}

const guard = useLessonPanelGuard({
  lessonId: () => props.editor.lessonId,
  saving: working,
  onSaving: (saving) => emit('saving', saving),
  onCleanup: () => emit('draftPending', false),
  onReset: () => {
    resetDraft()
    quizCreation.reset()
    editingQuestion.value = undefined
    staleQuestionEditor.value = null
    drawerError.value = null
    savingHints.value = null
    busy.value = false
    generating.value = false
  },
})

async function runBusyAction(
  work: (isCurrent: () => boolean) => Promise<void>,
  options: {
    errorKey: string
    question?: EditorQuestion | null
    onError?: (message: string, stale: boolean) => void
    onFinally?: () => void
    afterSuccess?: () => void
    restoreFocus?: {
      target: () => HTMLElement | null | undefined
      options?: FocusOptions
    }
  },
): Promise<void> {
  const rowFocus =
    options.question && questionList.value?.contains(document.activeElement) ? document.activeElement : null
  let questionMissing = false
  busy.value = true
  await guard.run(work, {
    onError: (reason) => {
      const status = apiErrorStatus(reason)
      questionMissing = Boolean(options.question) && status === 404
      const stale = questionMissing || status === 409
      if (stale) emit('stale')
      if (options.onError) options.onError(resolveApiError(reason, t(options.errorKey)), stale)
      else emit('error', reason, options.errorKey)
    },
    onFinally: async (isCurrent, succeeded) => {
      options.onFinally?.()
      busy.value = false
      if (succeeded && options.afterSuccess) {
        await nextTick()
        if (isCurrent()) options.afterSuccess()
        return
      }
      if (options.restoreFocus) {
        if (questionMissing) {
          // The row may disappear after focus has been restored but before the refresh returns.
          await nextTick()
          if (isCurrent() && focusStayedOrDropped(rowFocus)) hintsSwitch.value?.focus()
          return
        }
        await restoreFocusIfDropped(options.restoreFocus.target, isCurrent, options.restoreFocus.options)
      }
    },
  })
}

/** "meitian.mp3" for a link to an audio file; the server only stores full web addresses. */
function fileName(url: string): string {
  try {
    return new URL(url).pathname.split('/').pop() || url
  } catch {
    return url
  }
}

/**
 * Gives the lesson its quiz. The server refuses a second one (409) when the quiz was made elsewhere, in another tab:
 * this editor is then out of date, so it is read again and the quiz shows, and the next action uses it. The refusal
 * still reaches the caller, which says so.
 */
async function addQuiz(current: LessonEditor, hints: boolean, isCurrent: () => boolean): Promise<LessonEditor> {
  try {
    const payload = { title: current.title, hintsAllowed: hints }
    return await quizCreation.send([current.lessonId, payload], (key) =>
      lessonEditorApi.addQuiz(current.lessonId, payload, key),
    )
  } catch (reason) {
    if (apiErrorStatus(reason) === 409 && isCurrent()) {
      const fresh = await lessonEditorApi.get(current.lessonId, current.classId).catch(() => null)
      if (fresh && isCurrent()) emit('updated', fresh)
    }
    throw reason
  }
}

/** The id of the lesson's quiz; a new lesson gets it, hints off, with its first question. */
async function ensureQuiz(current: LessonEditor, isCurrent: () => boolean): Promise<number | null> {
  const existing = lessonQuiz(current)
  if (existing) return existing.id
  const next = await addQuiz(current, false, isCurrent)
  if (!isCurrent()) return null
  emit('updated', next)
  return next.quizzes[0]!.id
}

/**
 * Turns SparkBot hints on or off for this lesson's quiz. Like every edit it is saved on the working copy, so a
 * published quiz keeps its setting for learners until the lesson is published again. A lesson without a quiz yet gets
 * its quiz here, with the setting chosen.
 */
async function setHints(input: HTMLInputElement): Promise<void> {
  const allowed = input.checked
  if (working.value || !props.editor.editable) {
    input.checked = hintsChecked.value
    return
  }
  const hadFocus = document.activeElement === input
  const current = props.editor
  const existing = lessonQuiz(current)
  savingHints.value = allowed
  await runBusyAction(
    async (isCurrent) => {
      let next: LessonEditor
      try {
        next = existing
          ? await lessonEditorApi.updateQuiz(current.lessonId, existing.id, { hintsAllowed: allowed })
          : await addQuiz(current, allowed, isCurrent)
      } catch (reason) {
        if (!isCurrent() || apiErrorStatus(reason) === 409) throw reason
        const fresh = await lessonEditorApi.get(current.lessonId, current.classId).catch(() => null)
        if (!isCurrent()) return
        if (!fresh) throw reason
        emit('updated', fresh)
        if (lessonQuiz(fresh)?.hintsAllowed !== allowed) throw reason
        return
      }
      if (!isCurrent()) return
      emit('updated', next)
      emit('notice', t('lessonEditor.quiz.hintsSaved'))
    },
    {
      errorKey: 'lessonEditor.quiz.error',
      // From here the switch shows the quiz's setting: the saved one, or the one it still has when the save failed.
      onFinally: () => {
        savingHints.value = null
      },
      restoreFocus: hadFocus ? { target: () => hintsSwitch.value } : undefined,
    },
  )
}

function currentQuestion(original: EditorQuestion): EditorQuestion | undefined {
  const sameRow = questions.value.find((row) => row.id === original.id)
  if (sameRow) return sameRow
  const copies = questions.value.filter((row) => row.sourceQuestionId === original.id)
  return copies.length === 1 ? copies[0] : undefined
}

const savedQuestion = computed(() => (editingQuestion.value ? currentQuestion(editingQuestion.value) : undefined))
const conflictingQuestion = computed(() => {
  const saved = savedQuestion.value
  const original = editingQuestion.value
  return saved && original && (saved.id !== original.id || saved.revision !== original.revision) ? saved : null
})
const questionRecovery = computed(() => {
  if (!editingQuestion.value) return null
  if (staleQuestionEditor.value === props.editor) return 'reload'
  return savedQuestion.value ? null : 'unmatched'
})

function useSavedQuestion(saved: EditorQuestion): void {
  if (saved !== conflictingQuestion.value || questionRecovery.value) return
  editingQuestion.value = saved
  staleQuestionEditor.value = null
  drawerError.value = null
}

function openQuestion(question: EditorQuestion | null): void {
  if (working.value || !canEdit.value || (!question && full.value)) return
  manualQuestion.reset()
  staleQuestionEditor.value = null
  editingQuestion.value = question
  drawerError.value = null
}

async function saveQuestion(payload: QuestionPayload): Promise<void> {
  const question = editingQuestion.value
  if (question === undefined || busy.value || !canEdit.value || questionRecovery.value || conflictingQuestion.value)
    return
  const current = props.editor
  const addedNumber = questions.value.length + 1
  drawerError.value = null
  await runBusyAction(
    async (isCurrent) => {
      let next: LessonEditor
      if (question) {
        // Saved by the admin: the server checks an AI draft too.
        next = await lessonEditorApi.updateQuestion(current.lessonId, question.id, payload, question.revision)
      } else {
        const quizId = await ensureQuiz(current, isCurrent)
        if (quizId === null || !isCurrent()) return
        next = await manualQuestion.send([current.lessonId, quizId, payload], (key) =>
          lessonEditorApi.addQuestion(current.lessonId, quizId, payload, key),
        )
      }
      if (!isCurrent()) return
      emit('updated', next)
      // X1.18: one confirmation for a new question and an edited one.
      emit('notice', t('lessonEditor.question.saved'))
      editingQuestion.value = undefined
    },
    {
      errorKey: 'lessonEditor.question.error',
      question,
      onError: (message, stale) => {
        drawerError.value = message
        if (question && stale) staleQuestionEditor.value = current
      },
      // Re-focuses the saved question's Edit button even if the 1st edit cloned ids or adding the 5th disabled Add.
      afterSuccess: () => {
        const focusNumber = question ? currentQuestion(question)?.number : addedNumber
        const target = focusNumber ? questionActionButton(focusNumber, 'edit') : hintsSwitch.value
        target?.focus()
      },
    },
  )
}

/** Deleting runs at once; the editor's toast offers Undo, which puts the question back in its place. */
async function deleteQuestion(question: EditorQuestion): Promise<void> {
  const quizId = quiz.value?.id
  if (working.value || !canEdit.value || quizId === undefined) return
  const deletedNumber = question.number
  await runBusyAction(
    async (isCurrent) => {
      const next = await lessonEditorApi.deleteQuestion(props.editor.lessonId, question.id, question.revision)
      if (!isCurrent()) return
      emit('updated', next)
      emit('deleted', question, quizId)
    },
    {
      errorKey: 'lessonEditor.quiz.error',
      question,
      // After Delete (success or failure), restore focus to the surviving question's Edit button (or Add question when empty).
      restoreFocus: {
        target: () => {
          const remainingCount = questions.value.length
          if (remainingCount > 0) {
            return questionActionButton(Math.min(deletedNumber, remainingCount), 'edit')
          }
          return addQuestionButton.value
        },
      },
    },
  )
}

/**
 * Keep: the admin checked an AI draft and keeps it as it is, so it is no longer an AI draft and stops holding back
 * publishing.
 */
async function keepQuestion(question: EditorQuestion): Promise<void> {
  if (working.value || !canEdit.value) return
  await runBusyAction(
    async (isCurrent) => {
      const next = await lessonEditorApi.keepQuestion(props.editor.lessonId, question.id, question.revision)
      if (!isCurrent()) return
      emit('updated', next)
    },
    {
      errorKey: 'lessonEditor.quiz.error',
      question,
      // Once the buttons are enabled again (success or failure), restore focus to this row's Edit button.
      restoreFocus: {
        target: () => {
          const row = currentQuestion(question)
          return row ? questionActionButton(row.number, 'edit') : hintsSwitch.value
        },
      },
    },
  )
}

/**
 * AI questions are added to the quiz one by one, never past its 5, each marked as an AI draft until the admin keeps
 * or edits it. Each shows as it is saved, so when the server refuses one (an answer key that matches no option), those
 * before it are on the page.
 */
async function addDraftQuestions(draft: AiQuizGeneratorResponse): Promise<void> {
  if (busy.value || !canEdit.value || pendingDraft.value) return
  const questions = quizDraftToQuestionPayloads(draft).slice(0, remaining.value)
  if (!questions.length) return
  pendingDraft.value = { questions, quizId: null }
  await saveDraftQuestions()
}

async function saveDraftQuestions(): Promise<void> {
  const batch = pendingDraft.value
  if (!batch || busy.value || !canEdit.value) return
  const current = props.editor
  const firstAddedNumber = questions.value.length + 1
  await runBusyAction(
    async (isCurrent) => {
      const quizId = batch.quizId ?? (await ensureQuiz(current, isCurrent))
      if (quizId === null || !isCurrent()) return
      batch.quizId = quizId
      while (batch.questions.length) {
        const payload = batch.questions[0]!
        const next = await draftQuestion.send([current.lessonId, quizId, payload], (key) =>
          lessonEditorApi.addQuestion(current.lessonId, quizId, payload, key),
        )
        if (!isCurrent()) return
        batch.questions.shift()
        emit('updated', next)
      }
      resetDraft()
      emit('notice', t('lessonEditor.quiz.aiAdded'))
    },
    {
      errorKey: 'lessonEditor.question.error',
      onError: (message) => {
        draftError.value = message
      },
      restoreFocus: {
        target: () =>
          retryDraftButton.value ??
          questionActionButton(firstAddedNumber, 'keep') ??
          questionActionButton(firstAddedNumber, 'edit') ??
          draftPanel.value?.focusTarget() ??
          (full.value ? hintsSwitch.value : addQuestionButton.value),
        options: { preventScroll: true },
      },
    },
  )
}
</script>
