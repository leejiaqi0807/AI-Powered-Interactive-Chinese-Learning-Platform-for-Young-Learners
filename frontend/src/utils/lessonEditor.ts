import type {
  EditorActivity,
  EditorQuestion,
  EditorQuiz,
  LessonContentPayload,
  LessonEditor,
  QuestionPayload,
} from '@/types/adminClasses'
import type { AiQuizGeneratorResponse } from '@/types/api'
import { CLASS_ACTIVITY_TYPES, type KeyPhrase } from '@/types/classes'
import { normalizeAnswerText } from '@/utils/answerText'
import { isTypedQuestion } from '@/utils/classes'
import { formText } from '@/utils/formText'
import { parseWebUrl } from '@/utils/webUrl'

/** A lesson quiz has exactly this many questions: at this many, adding and AI drafts stop until one is deleted. */
export const QUIZ_SIZE = 5

/** Admins do not set marks: every new question is worth the same, and an edited one keeps what it had. */
export const DEFAULT_QUESTION_POINTS = 2

/** Trims each phrase field and drops blank rows so Save draft and dirty detection compare the same payload. */
export function normalizeKeyPhrases(phrases: readonly KeyPhrase[]): KeyPhrase[] {
  return phrases
    .map((phrase) => ({
      chinese: formText(phrase.chinese),
      pinyin: formText(phrase.pinyin),
      meaning: formText(phrase.meaning),
    }))
    .filter((phrase) => phrase.chinese || phrase.pinyin || phrase.meaning)
}

export function savedLessonContent(lesson: LessonEditor): LessonContentPayload {
  return {
    title: lesson.title,
    unitId: lesson.unitId,
    keyPhrases: lesson.keyPhrases.map((phrase) => ({ ...phrase })),
  }
}

/** Moving a unit takes effect immediately. Only the title and phrases belong to the publishable draft. */
export function lessonDraftFields(form: Pick<LessonContentPayload, 'title' | 'keyPhrases'>) {
  return {
    title: formText(form.title),
    keyPhrases: normalizeKeyPhrases(form.keyPhrases),
  }
}

/** Matching choices use the same width, case and spacing rules as the server checks when marking them. */
function distinctMatchingChoices(pairs: readonly KeyPhrase[], field: 'chinese' | 'meaning'): boolean {
  const choices = pairs.map((pair) => normalizeAnswerText(pair[field]))
  return !choices.includes('') && new Set(choices).size === pairs.length
}

function activityHasMaterial(activity: EditorActivity, keyPhrasesReady: boolean): boolean {
  switch (activity.type) {
    case 'FLASHCARDS':
      return activity.cards.length > 0 || keyPhrasesReady
    case 'TRACING':
      return activity.characters.length > 0
    case 'MATCHING':
      return (
        activity.pairs.length >= 2 &&
        distinctMatchingChoices(activity.pairs, 'chinese') &&
        distinctMatchingChoices(activity.pairs, 'meaning')
      )
  }
}

/** An unsaved phrase can supply a flashcard. The other activity material comes from the saved lesson. */
function missingActivityPart(editor: LessonEditor, keyPhrasesReady: boolean, dirty: boolean): LessonMissingPart | null {
  if (!dirty && editor.checklist.activitiesComplete) return null
  const missing = CLASS_ACTIVITY_TYPES.filter(
    (type) =>
      !editor.activities.some((activity) => activity.type === type && activityHasMaterial(activity, keyPhrasesReady)),
  )
  if (
    missing.length === 1 &&
    missing[0] === 'MATCHING' &&
    editor.activities.some((activity) => activity.type === 'MATCHING')
  ) {
    return 'matchingChoices'
  }
  return dirty && missing.length === 0 ? null : 'activities'
}

/** Mirrors backend `LessonEditorAssembler.EditorContent.checklist().pinyinComplete()` against unsaved form edits. */
function isLessonPinyinReady(editor: LessonEditor, draftPhrases: readonly KeyPhrase[], dirty: boolean): boolean {
  if (!dirty) return editor.checklist.pinyinComplete
  const hasPinyin = (pinyin: string | null) => Boolean(pinyin?.trim())
  return (
    draftPhrases.every((phrase) => hasPinyin(phrase.pinyin)) &&
    editor.activities.every(
      (activity) =>
        activity.cards.every((card) => hasPinyin(card.pinyin)) &&
        activity.characters.every((character) => hasPinyin(character.pinyin)) &&
        activity.pairs.every((pair) => hasPinyin(pair.pinyin)),
    )
  )
}

function uncheckedAiDraftQuestionNumbers(quiz: EditorQuiz | null): number[] {
  if (!quiz || quiz.questionsLocked) return []
  return quiz.questions.filter((question) => question.aiDraft).map((question) => question.number)
}

export type LessonMissingPart = 'video' | 'phrases' | 'activities' | 'matchingChoices' | 'quiz'

export type LessonPublishBlocker =
  | { kind: 'titleMissing' }
  | { kind: 'missingParts'; parts: LessonMissingPart[] }
  | { kind: 'questionsShort'; missing: number }
  | { kind: 'questionsOver'; extra: number }
  | { kind: 'questionMedia'; numbers: number[] }
  | { kind: 'aiDrafts'; numbers: number[] }
  | { kind: 'phrasesIncomplete' }
  | { kind: 'needsPinyin' }
  | { kind: 'nothingNew' }

/** Evaluates publish readiness in backend precedence order against saved checklist state and unsaved publishable edits. */
export function lessonPublishBlocker(
  editor: LessonEditor,
  draft: Pick<LessonContentPayload, 'title' | 'keyPhrases'>,
  publishableContentDirty: boolean,
): LessonPublishBlocker | null {
  if (!draft.title.trim()) return { kind: 'titleMissing' }
  const { checklist } = editor
  const keyPhrasesReady = publishableContentDirty ? draft.keyPhrases.length > 0 : checklist.keyPhrasesAdded
  const activityPart = missingActivityPart(editor, keyPhrasesReady, publishableContentDirty)
  const missing: LessonMissingPart[] = []
  if (!checklist.videoAdded) missing.push('video')
  if (!keyPhrasesReady) missing.push('phrases')
  if (activityPart) missing.push(activityPart)
  if (missing.length) {
    if (!checklist.quizReady) missing.push('quiz')
    return { kind: 'missingParts', parts: missing }
  }
  const quiz = editor.quiz
  if (!checklist.quizReady) {
    const count = quiz?.questions.length ?? 0
    if (count > 0 && count < QUIZ_SIZE) return { kind: 'questionsShort', missing: QUIZ_SIZE - count }
    if (count > QUIZ_SIZE) return { kind: 'questionsOver', extra: count - QUIZ_SIZE }
    const invalidMedia = quiz?.questions.filter(
      (question) =>
        (question.type === 'LISTEN_CHOOSE' && !parseWebUrl(question.audioUrl ?? '')) ||
        (question.type === 'MATCH_WORD_IMAGE' && !parseWebUrl(question.imageUrl ?? '')),
    )
    if (invalidMedia?.length) return { kind: 'questionMedia', numbers: invalidMedia.map((question) => question.number) }
    return { kind: 'missingParts', parts: ['quiz'] }
  }
  const drafts = uncheckedAiDraftQuestionNumbers(quiz)
  if (drafts.length) return { kind: 'aiDrafts', numbers: drafts }
  // Rows without pinyin alone are left to the next check, which is about every new word of the lesson.
  if (publishableContentDirty && draft.keyPhrases.some((phrase) => !phrase.chinese || !phrase.meaning)) {
    return { kind: 'phrasesIncomplete' }
  }
  if (!isLessonPinyinReady(editor, draft.keyPhrases, publishableContentDirty)) return { kind: 'needsPinyin' }
  if (editor.status === 'PUBLISHED' && !editor.hasUnpublishedChanges && !publishableContentDirty) {
    return { kind: 'nothingNew' }
  }
  return null
}

/** One more question fits into the lesson's quiz, or into the one it does not have yet. */
export function hasRoomForQuestion(editor: LessonEditor): boolean {
  const { quiz } = editor
  return editor.editable && (!quiz || (!quiz.questionsLocked && quiz.questions.length < QUIZ_SIZE))
}

/** What a question asks and answers, whatever its id: a working copy gives every question a new one. */
export function questionContent(question: QuestionPayload): string {
  return JSON.stringify([
    question.questionType,
    question.questionText,
    question.points,
    // The right option also names the answer; only a typed question has one of its own.
    isTypedQuestion(question.questionType) ? question.correctAnswerText : null,
    question.explanation || null,
    question.hint || null,
    question.audioUrl || null,
    question.imageUrl || null,
    (question.options ?? []).map((option) => [option.optionText, option.correctOption, option.feedback || null]),
    question.aiDraft ?? false,
  ])
}

function savedQuestionContent(question: EditorQuestion): string {
  return questionContent(questionPayload(question))
}

function questionCount(editor: LessonEditor, content: string): number {
  return editor.quiz?.questions.filter((item) => savedQuestionContent(item) === content).length ?? 0
}

/** A quiz may already contain an identical question before an Add or Undo. */
export function questionAdded(before: LessonEditor, latest: LessonEditor, payload: QuestionPayload): boolean {
  const content = questionContent(payload)
  return questionCount(latest, content) > questionCount(before, content)
}

/** Follow the selected row through a working copy. An identical neighbour must never authorise overwriting it. */
export function questionChange(
  before: LessonEditor,
  question: EditorQuestion,
  replacement: QuestionPayload | null,
  unconfirmed?: ReadonlySet<string>,
) {
  const original = before.quiz?.questions ?? []
  const previous = savedQuestionContent(question)
  const expected = replacement && questionContent(replacement)
  function unchanged(item: EditorQuestion): boolean {
    const content = savedQuestionContent(item)
    return content === previous || unconfirmed?.has(content) === true
  }

  function targetIn(latest: LessonEditor): EditorQuestion | undefined {
    const rows = latest.quiz?.questions ?? []
    const selected = rows.find((item) => item.id === question.id)
    if (selected) return selected
    // Only a fresh copy replaces every id. Otherwise the selected row is gone.
    if (rows.some((row) => original.some((item) => item.id === row.id))) return undefined

    // Position distinguishes duplicates when the questions are still in the same order.
    const contents = rows.map(savedQuestionContent)
    const sameOrder =
      original.length === rows.length &&
      original.every((item, index) => item.id === question.id || savedQuestionContent(item) === contents[index])
    if (sameOrder) return rows[question.number - 1]
    // After an insertion or removal only an unambiguous match can move with the question.
    const matches = rows.filter(unchanged)
    if (matches.length !== 1 || original.some((item) => item.id !== question.id && unchanged(item))) return undefined
    return matches[0]
  }

  function applied(latest: LessonEditor, refused: boolean): boolean {
    const selected = targetIn(latest)
    if (replacement) return selected !== undefined && savedQuestionContent(selected) === expected
    // A refused deletion belongs to another editor. Only a lost receipt can justify offering Undo here.
    if (refused) return false
    const remaining = latest.quiz?.questions ?? []
    return (
      !selected &&
      remaining.length < original.length &&
      questionCount(latest, previous) < questionCount(before, previous)
    )
  }

  function stillApplies(latest: LessonEditor): boolean {
    if (!latest.editable || latest.quiz?.questionsLocked) return false
    const selected = targetIn(latest)
    return selected !== undefined && unchanged(selected)
  }

  return { applied, stillApplies, idIn: (version: LessonEditor) => targetIn(version)?.id ?? question.id }
}

/** The title and rows of an activity, whatever its id. */
export function activityContent(activity: Partial<EditorActivity> | null | undefined): string {
  if (!activity) return ''
  const words = [...(activity.pairs ?? []), ...(activity.cards ?? [])]
  return JSON.stringify([
    activity.title,
    activity.characters?.map((row) => [row.character, row.pinyin, row.meaning || null]) ?? [],
    words.map((row) => [row.chinese, row.pinyin, row.meaning]),
  ])
}

function lessonContent(
  { title, unitId, keyPhrases, video, activities, quiz }: LessonEditor,
  checkQuestions: boolean,
): string {
  return JSON.stringify([
    unitId,
    lessonDraftFields({ title, keyPhrases }),
    video && [video.sourceVideoId, video.title, video.externalUrl, video.durationSeconds],
    CLASS_ACTIVITY_TYPES.map((type) => activityContent(activities.find((activity) => activity.type === type))),
    quiz && [quiz.hintsAllowed, checkQuestions && quiz.questions.map(savedQuestionContent)],
  ])
}

/** A quiz locked during publication keeps its live questions. All other confirmed edits still have to match. */
export function matchesPublishedLesson(published: LessonEditor, expected: LessonEditor): boolean {
  const checkQuestions = !published.quiz?.correctionsWaiting
  return lessonContent(published, checkQuestions) === lessonContent(expected, checkQuestions)
}

/** A question as the editor would send it again: Undo of a delete puts it back with this. */
export function questionPayload(question: EditorQuestion): QuestionPayload {
  return {
    questionType: question.type,
    questionText: question.text,
    points: question.points,
    correctAnswerText: question.correctAnswerText,
    explanation: question.explanation,
    hint: question.hint,
    audioUrl: question.audioUrl,
    imageUrl: question.imageUrl,
    options: question.options.map((option) => ({
      optionText: option.text,
      correctOption: option.correct,
      feedback: option.feedback,
    })),
    aiDraft: question.aiDraft,
  }
}

/** SparkBot's quiz draft (FRAI05) as questions to add, still to be checked. The server drafts only what can be saved. */
export function quizDraftToQuestionPayloads(response: AiQuizGeneratorResponse): QuestionPayload[] {
  return response.questions.map((question) => ({
    questionType: question.questionType,
    questionText: question.questionText,
    points: DEFAULT_QUESTION_POINTS,
    correctAnswerText: question.correctAnswer,
    explanation: [question.explanation, question.pinyin, question.translation].filter(Boolean).join(' · ') || null,
    options: question.options.map((optionText) => ({
      optionText,
      correctOption: optionText === question.correctAnswer,
    })),
    aiDraft: true,
  }))
}
