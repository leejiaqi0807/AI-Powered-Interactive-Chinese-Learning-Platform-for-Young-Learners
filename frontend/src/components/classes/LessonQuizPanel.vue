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
          <IconGlyph name="lock" :size="18" /><span
            >{{ t(editor.editable ? 'lessonEditor.quiz.lockedCorrect' : 'lessonEditor.quiz.locked') }}
            <strong v-if="editor.editable && quiz.correctionsWaiting" data-testid="corrections-waiting">{{
              t('lessonEditor.quiz.correctionsWaiting')
            }}</strong></span
          >
          <button
            v-if="editor.editable"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="working"
            data-testid="copy-lesson"
            @click="emit('copy')"
          >
            <IconGlyph name="copy" :size="16" />{{ t('lessonEditor.copy.action') }}
          </button>
        </p>
        <p v-else-if="canEdit && editor.status === 'PUBLISHED'" class="field-hint">
          {{ t('lessonEditor.quiz.openAnswers') }}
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
              <span v-if="question.imageUrl" class="row-list-meta">
                {{ t('lessonEditor.quiz.image', { file: fileName(question.imageUrl) }) }}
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
                @click="changeQuestion(question, 'delete')"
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
                @click="changeQuestion(question, 'keep')"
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
          :message="t('lessonEditor.quiz.emptyMessage', { questions: QUIZ_SIZE })"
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
          {{ discardReadFailed ? t('lessonEditor.quiz.discardReadFailed') : draftError }}
          {{ t('lessonEditor.quiz.pendingDraft', { count: pendingDraft.length }) }}
        </p>
        <div class="row-list-actions">
          <button
            ref="retryDraftButton"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="working || !canEdit"
            @click="saveDraftQuestions"
          >
            {{ t(discardReadFailed ? 'lessonEditor.quiz.retrySave' : 'common.retry') }}
          </button>
          <button
            ref="discardButton"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="working"
            @click="discardDraft"
          >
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
          <label class="row-list-title" :for="`${baseId}-hints`">{{ t('lessonEditor.quiz.hints') }}</label>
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
          <span :id="`${baseId}-hints-note`" class="row-list-meta">{{
            t(hintsMissing ? 'lessonEditor.quiz.hintsMissing' : 'lessonEditor.quiz.hintsNote')
          }}</span>
        </div>
        <p class="type-caption">
          {{ hintsChecked ? t('lessonEditor.quiz.hintsOnNote') : t('lessonEditor.quiz.hintsOffNote') }}
        </p>
      </section>
    </div>

    <LessonQuestionDrawer
      v-if="editingQuestion !== undefined"
      :question="editingQuestion"
      :busy="busy"
      :error="drawerError"
      @close="closeQuestion"
      @save="saveQuestion"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch, type Ref } from 'vue'

import { lessonEditorApi } from '@/api/adminClasses'
import AdminQuizDraftPanel from '@/components/classes/AdminQuizDraftPanel.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { classesMessages } from '@/plugins/classesMessages'
import { lessonEditorMessages } from '@/plugins/lessonEditorMessages'
import type { AiQuizGeneratorResponse } from '@/types/api'
import type { EditorQuestion, LessonEditor, QuestionPayload } from '@/types/adminClasses'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { questionTypeKey } from '@/utils/classes'
import { restoreFocusIfDropped } from '@/utils/focus'
import {
  QUIZ_SIZE,
  hasQuestion,
  hasRoomForQuestion,
  hasSameQuestion,
  questionContent,
  questionIn,
  questionPayload,
  quizDraftToQuestionPayloads,
} from '@/utils/lessonEditor'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

import { LessonOvertakenError, sendLessonChange } from './lessonChanges'
import LessonQuestionDrawer from './LessonQuestionDrawer.vue'
import { useLessonPanelGuard } from './useLessonPanelGuard'

/**
 * The Quiz tab: the lesson's quiz of exactly 5 questions, with AI-assisted drafts and the "Allow SparkBot hints"
 * switch beside it. At 5 questions, Add question and AI drafts stop until one is deleted.
 */
const props = defineProps<{ editor: LessonEditor }>()
const emit = defineEmits<{
  updated: [editor: LessonEditor]
  notice: [message: string]
  error: [reason: unknown, errorKey: string]
  /** A question was deleted: the editor offers Undo, which puts it back in its place. */
  deleted: [question: EditorQuestion, quizId: number]
  /** A write or an AI draft starts (true) or ends (false); the editor's tabs and Publish wait for it. */
  saving: [saving: boolean]
  draftPending: [pending: boolean]
  /** The questions are locked and one needs correcting: the editor makes a copy of the lesson. */
  copy: []
}>()

const { t } = useLocalMessages({ lessonEditor: lessonEditorMessages, classes: classesMessages })
const baseId = useId()
const countHintId = `${baseId}-count-hint`

const quiz = computed(() => props.editor.quiz)
const questions = computed(() => quiz.value?.questions ?? [])
const canEdit = computed(() => props.editor.editable && !quiz.value?.questionsLocked)
const remaining = computed(() => Math.max(0, QUIZ_SIZE - questions.value.length))
const full = computed(() => remaining.value === 0)
/** The setting being saved; null while no save of it is out. */
const savingHints = ref<boolean | null>(null)
/** What the switch shows: the saved setting, or the new one while it is being saved. */
const hintsChecked = computed(() => savingHints.value ?? quiz.value?.hintsAllowed ?? false)
/** Allowed, but there is nothing to offer: hints are written with the questions, while those can be edited. */
const hintsMissing = computed(
  () => canEdit.value && hintsChecked.value && questions.value.length > 0 && !questions.value.some((item) => item.hint),
)

const quizCreation = retryableSubmission()
const manualQuestion = retryableSubmission()
const draftQuestion = retryableSubmission()
const pendingDraft = ref<QuestionPayload[] | null>(null)
const questionError = (reason: unknown) => {
  if (questionsLocked(reason)) return t('lessonEditor.question.locked')
  if (reason instanceof LessonOvertakenError) return t('lessonEditor.concurrentEdit')
  return resolveApiError(reason, t('lessonEditor.question.error'))
}
const { failure: draftFailure, error: draftError } = useRequestFailure(questionError)
const retryDraftButton = ref<HTMLButtonElement | null>(null)
const discardButton = ref<HTMLButtonElement | null>(null)
const discardReadFailed = ref(false)
watch(
  () => pendingDraft.value !== null,
  (pending) => emit('draftPending', pending),
  { flush: 'sync' },
)

function resetDraft(): void {
  pendingDraft.value = null
  discardReadFailed.value = false
  draftFailure.value = null
  draftQuestion.reset()
}

async function discardDraft(): Promise<void> {
  if (!pendingDraft.value || working.value || !draftFailure.value) return
  const reason = draftFailure.value.reason
  await runBusyAction(
    async (isCurrent) => {
      // A missing receipt can hide a committed question or even the newly created quiz.
      // Keep the retry key and the unsaved batch until the editor can show what was saved.
      if (isWriteOutcomeUnknown(reason) || apiErrorStatus(reason) === 409) {
        const fresh = await lessonEditorApi.get(props.editor.lessonId).catch(() => null)
        if (!isCurrent()) return
        if (!fresh) {
          discardReadFailed.value = true
          return
        }
        emit('updated', fresh)
      }
      resetDraft()
      emit('notice', t('lessonEditor.quiz.draftDiscarded'))
    },
    {
      focus: () =>
        discardButton.value ??
        draftPanel.value?.focusTarget() ??
        (full.value ? hintsSwitch.value : addQuestionButton.value),
    },
  )
}

const busy = ref(false)
const generating = ref(false)
/** A write or an AI draft is out: no other change starts meanwhile. */
const working = computed(() => busy.value || generating.value)
/** Undefined closes the drawer; null opens it for a new question. */
const editingQuestion = ref<EditorQuestion | null>()
const { failure: drawerFailure, error: drawerError } = useRequestFailure(questionError)
const addQuestionButton = ref<HTMLButtonElement | null>(null)
const draftPanel = ref<InstanceType<typeof AdminQuizDraftPanel> | null>(null)
const hintsSwitch = ref<HTMLInputElement | null>(null)
const questionList = ref<HTMLOListElement | null>(null)

function questionActionButton(number: number, kind: 'edit' | 'keep'): HTMLButtonElement | null {
  return questionList.value?.querySelector<HTMLButtonElement>(`[data-question-${kind}="${number}"]`) ?? null
}

onBeforeUnmount(() => {
  if (pendingDraft.value) emit('draftPending', false)
})

const guardPanel = useLessonPanelGuard({
  lessonId: () => props.editor.lessonId,
  saving: working,
  onSaving: (saving) => emit('saving', saving),
  onReset: () => {
    resetDraft()
    quizCreation.reset()
    readAgain = false
    editingQuestion.value = undefined
    drawerFailure.value = null
    savingHints.value = null
    busy.value = false
    generating.value = false
  },
})

async function runBusyAction(
  work: (isCurrent: () => boolean) => Promise<void>,
  options: {
    failure?: Ref<{ reason: unknown } | null>
    /** The answer was lost: what was sent may be stored all the same. */
    unanswered?: () => void
    afterSuccess?: () => void
    focus?: () => HTMLElement | null | undefined
    preventScroll?: boolean
  },
): Promise<void> {
  const { signal, isCurrent } = guardPanel()
  if (!isCurrent()) return
  busy.value = true
  try {
    await work(isCurrent)
  } catch (reason) {
    if (questionsLocked(reason)) await showLock(reason, isCurrent)
    if (!isCurrent()) return
    if (isWriteOutcomeUnknown(reason)) options.unanswered?.()
    if (options.failure) options.failure.value = { reason }
    else emit('error', reason, 'lessonEditor.quiz.error')
    return
  } finally {
    if (!signal.aborted) {
      savingHints.value = null
      busy.value = false
      if (options.focus) void restoreFocusIfDropped(options.focus, isCurrent, { preventScroll: options.preventScroll })
    }
  }
  if (options.afterSuccess) {
    await nextTick()
    if (isCurrent()) options.afterSuccess()
  }
}

/** Learners took the quiz after this page read it. */
function questionsLocked(reason: unknown): boolean {
  return reason instanceof LessonOvertakenError
    ? reason.latest.quiz?.questionsLocked === true
    : hasServerMessage(reason, SERVER_MESSAGE.QUIZ_QUESTIONS_LOCKED)
}

/** The questions close at once, with the note that says how to correct them. */
async function showLock(reason: unknown, isCurrent: () => boolean): Promise<void> {
  const latest =
    reason instanceof LessonOvertakenError
      ? reason.latest
      : await lessonEditorApi.get(props.editor.lessonId).catch(() => null)
  if (latest && isCurrent()) emit('updated', latest)
}

/** "meitian.mp3" for a link to an audio file or picture; the server only stores full web addresses. */
function fileName(url: string): string {
  try {
    return new URL(url).pathname.split('/').pop() || url
  } catch {
    return url
  }
}

/** The lesson changed elsewhere (409): it is read again, so the admin sees the change and the next try can succeed. */
async function refreshAfterConflict(reason: unknown, lessonId: number, isCurrent: () => boolean): Promise<void> {
  if (apiErrorStatus(reason) !== 409 || !isCurrent()) return
  const fresh = await lessonEditorApi.get(lessonId).catch(() => null)
  if (fresh && isCurrent()) emit('updated', fresh)
}

/** Gives the lesson its quiz, unless another tab gave it one meanwhile. */
function addQuiz(current: LessonEditor, hints: boolean, isCurrent: () => boolean): Promise<LessonEditor> {
  const payload = { title: current.title, hintsAllowed: hints }
  return sendLessonChange(
    current,
    {
      send: (version) =>
        quizCreation.send([version.lessonId, payload], (key) => lessonEditorApi.addQuiz(version, payload, key)),
      applied: (latest) => latest.quiz?.hintsAllowed === hints,
      stillApplies: (latest) => latest.editable && !latest.quiz,
    },
    isCurrent,
  )
}

/** Return the saved version so the first question uses the timestamp from creating its quiz. */
async function ensureQuiz(current: LessonEditor, isCurrent: () => boolean): Promise<LessonEditor | null> {
  if (current.quiz) return current
  const next = await addQuiz(current, false, isCurrent).catch((reason: unknown) => {
    // The question goes into the quiz that another tab made.
    if (reason instanceof LessonOvertakenError && reason.latest.quiz) return reason.latest
    throw reason
  })
  if (!isCurrent()) return null
  if (!next.quiz) throw new Error('Missing quiz in lesson creation response')
  emit('updated', next)
  return next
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
  const existing = current.quiz
  savingHints.value = allowed
  await runBusyAction(
    async (isCurrent) => {
      const next = existing
        ? await sendLessonChange(
            current,
            {
              send: (version) =>
                lessonEditorApi.updateQuiz(version, (version.quiz ?? existing).id, { hintsAllowed: allowed }),
              applied: (latest) => latest.quiz?.hintsAllowed === allowed,
              stillApplies: (latest) => latest.editable && latest.quiz !== null,
            },
            isCurrent,
          )
        : await addQuiz(current, allowed, isCurrent)
      if (!isCurrent()) return
      emit('updated', next)
      emit('notice', t('lessonEditor.quiz.hintsSaved'))
    },
    { focus: hadFocus ? () => hintsSwitch.value : undefined },
  )
}

/** Contents of the open question sent without an answer: a quiz that holds one was saved from here, not elsewhere. */
const unconfirmedQuestions = new Set<string>()
let unconfirmedId: number | undefined
/** What was sent without an answer may be stored all the same: the list shows it once the lesson is read again. */
let readAgain = false

function openQuestion(question: EditorQuestion | null): void {
  if (working.value || !canEdit.value || (!question && full.value)) return
  manualQuestion.reset()
  // Until then, the same question opened again still goes on from what was sent for it.
  if (!readAgain || question?.id !== unconfirmedId) unconfirmedQuestions.clear()
  unconfirmedId = question?.id
  editingQuestion.value = question
  drawerFailure.value = null
}

async function closeQuestion(): Promise<void> {
  editingQuestion.value = undefined
  readAgain ||= unconfirmedQuestions.size > 0
  if (!readAgain) return
  const shown = props.editor
  const { isCurrent } = guardPanel()
  const latest = await lessonEditorApi.get(shown.lessonId).catch(() => null)
  // A question opened meanwhile is saved against the version it was opened from, or it would undo a change made
  // elsewhere unseen. The lesson is then read again when that one closes.
  if (!latest || !isCurrent() || working.value || editingQuestion.value !== undefined || props.editor !== shown) return
  readAgain = false
  emit('updated', latest)
}

async function saveQuestion(payload: QuestionPayload): Promise<void> {
  const question = editingQuestion.value
  if (question === undefined || busy.value || !canEdit.value) return
  const current = props.editor
  const targetNumber = question ? question.number : questions.value.length + 1
  const content = questionContent(payload)
  drawerFailure.value = null
  await runBusyAction(
    async (isCurrent) => {
      let next: LessonEditor
      if (question) {
        // Saved by the admin: the server checks an AI draft too.
        next = await sendLessonChange(
          current,
          {
            send: (version) =>
              lessonEditorApi.updateQuestion(
                version,
                (questionIn(version, question, unconfirmedQuestions) ?? question).id,
                payload,
              ),
            applied: (latest) => hasQuestion(latest, payload),
            stillApplies: (latest) => hasSameQuestion(latest, question, unconfirmedQuestions),
          },
          isCurrent,
        )
      } else {
        const target = await ensureQuiz(current, isCurrent)
        if (!target?.quiz || !isCurrent()) return
        const created = target.quiz
        next = await sendLessonChange(
          target,
          {
            send: (version) => {
              const quizId = (version.quiz ?? created).id
              return manualQuestion.send([version.lessonId, quizId, payload], (key) =>
                lessonEditorApi.addQuestion(version, quizId, payload, key),
              )
            },
            applied: (latest) => hasQuestion(latest, payload),
            stillApplies: hasRoomForQuestion,
          },
          isCurrent,
        )
      }
      if (!isCurrent()) return
      emit('updated', next)
      // X1.18: one confirmation for a new question and an edited one.
      emit('notice', t('lessonEditor.question.saved'))
      readAgain = false
      editingQuestion.value = undefined
    },
    {
      failure: drawerFailure,
      unanswered: () => unconfirmedQuestions.add(content),
      // Re-focuses the saved question's Edit button even if the 1st edit cloned ids or adding the 5th disabled Add.
      afterSuccess: () => {
        const focusNumber = Math.min(targetNumber, questions.value.length)
        if (focusNumber > 0) questionActionButton(focusNumber, 'edit')?.focus()
      },
    },
  )
}

// The first edit of a published quiz can change every id. Restore focus by row number.
async function changeQuestion(question: EditorQuestion, action: 'delete' | 'keep'): Promise<void> {
  const quizId = quiz.value?.id
  if (working.value || !canEdit.value || quizId === undefined) return
  await runBusyAction(
    async (isCurrent) => {
      const count = questions.value.length
      const next = await sendLessonChange(
        props.editor,
        {
          send: (version) => {
            const { id } = questionIn(version, question) ?? question
            return action === 'delete'
              ? lessonEditorApi.deleteQuestion(version, id)
              : lessonEditorApi.keepQuestion(version, id)
          },
          applied: (latest) =>
            action === 'delete'
              ? !hasQuestion(latest, questionPayload(question)) && (latest.quiz?.questions.length ?? 0) < count
              : hasQuestion(latest, { ...questionPayload(question), aiDraft: false }),
          stillApplies: (latest) => hasSameQuestion(latest, question),
        },
        isCurrent,
      )
      if (!isCurrent()) return
      emit('updated', next)
      if (action === 'delete') emit('deleted', question, quizId)
    },
    {
      focus: () =>
        questions.value.length
          ? questionActionButton(Math.min(question.number, questions.value.length), 'edit')
          : addQuestionButton.value,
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
  const payloads = quizDraftToQuestionPayloads(draft).slice(0, remaining.value)
  if (!payloads.length) return
  pendingDraft.value = payloads
  await saveDraftQuestions()
}

async function saveDraftQuestions(): Promise<void> {
  const batch = pendingDraft.value
  if (!batch || busy.value || !canEdit.value) return
  discardReadFailed.value = false
  const current = props.editor
  const firstAddedNumber = questions.value.length + 1
  await runBusyAction(
    async (isCurrent) => {
      const initial = await ensureQuiz(current, isCurrent)
      if (!initial?.quiz || !isCurrent()) return
      const quizId = initial.quiz.id
      let target = initial
      while (batch.length) {
        const payload = batch[0]!
        try {
          target = await draftQuestion.send([current.lessonId, quizId, payload], (key) =>
            lessonEditorApi.addQuestion(target, quizId, payload, key),
          )
        } catch (reason) {
          await refreshAfterConflict(reason, current.lessonId, isCurrent)
          throw reason
        }
        if (!isCurrent()) return
        batch.shift()
        emit('updated', target)
      }
      resetDraft()
      emit('notice', t('lessonEditor.quiz.aiAdded'))
    },
    {
      failure: draftFailure,
      preventScroll: true,
      focus: () =>
        retryDraftButton.value ??
        questionActionButton(firstAddedNumber, 'keep') ??
        questionActionButton(firstAddedNumber, 'edit') ??
        draftPanel.value?.focusTarget() ??
        (full.value ? hintsSwitch.value : addQuestionButton.value),
    },
  )
}
</script>
