import type {
  EditorActivity,
  EditorQuestion,
  EditorQuiz,
  LessonContentPayload,
  LessonEditor,
  QuestionPayload,
} from '@/types/adminClasses'
import type { AiQuizGeneratorResponse, QuizQuestionType } from '@/types/api'
import { CLASS_ACTIVITY_TYPES, type KeyPhrase } from '@/types/classes'
import { draftAnswerIndex } from '@/utils/aiPracticeQuiz'
import { normalizeAnswerText } from '@/utils/answerText'
import { isTypedQuestion, normalizeQuestionType } from '@/utils/classes'
import { truncateText } from '@/utils/truncateText'

const MAX_EXPLANATION_LENGTH = 2000

/** A lesson quiz has exactly this many questions: at this many, adding and AI drafts stop until one is deleted. */
export const QUIZ_SIZE = 5

/** Admins do not set marks: every new question is worth the same, and an edited one keeps what it had. */
export const DEFAULT_QUESTION_POINTS = 2

/** Trims each phrase field and drops blank rows so Save draft and dirty detection compare the same payload. */
export function normalizeKeyPhrases(phrases: readonly KeyPhrase[]): KeyPhrase[] {
  return phrases
    .map((phrase) => ({
      chinese: phrase.chinese.trim(),
      pinyin: phrase.pinyin.trim(),
      meaning: phrase.meaning.trim(),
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
    title: form.title.trim(),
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

type LessonPublishBlocker =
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
    const missingMedia = quiz?.questions.filter(
      (question) =>
        (question.type === 'LISTEN_CHOOSE' && !question.audioUrl?.trim()) ||
        (question.type === 'MATCH_WORD_IMAGE' && !question.imageUrl?.trim()),
    )
    if (missingMedia?.length) return { kind: 'questionMedia', numbers: missingMedia.map((question) => question.number) }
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
    // The right option also names the answer; only a typed question has one of its own.
    isTypedQuestion(question.questionType) ? question.correctAnswerText : null,
    question.explanation || null,
    question.hint || null,
    question.audioUrl || null,
    question.imageUrl || null,
    question.options?.map((option) => [option.optionText, option.correctOption, option.feedback || null]),
    question.aiDraft ?? false,
  ])
}

export function hasQuestion(editor: LessonEditor, question: QuestionPayload): boolean {
  const content = questionContent(question)
  return editor.quiz?.questions.some((item) => questionContent(questionPayload(item)) === content) ?? false
}

/**
 * The question as this version has it, under the id it has there: as it was read, or as one of the contents `sent` for it
 * from here since.
 */
export function questionIn(
  editor: LessonEditor,
  question: EditorQuestion,
  sent: ReadonlySet<string> = new Set(),
): EditorQuestion | undefined {
  const questions = editor.quiz?.questions
  const contents = new Set([...sent, questionContent(questionPayload(question))])
  return (
    questions?.find(({ id }) => id === question.id) ??
    questions?.find((item) => contents.has(questionContent(questionPayload(item))))
  )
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

function lessonContent({ title, unitId, keyPhrases, video, activities, quiz }: LessonEditor): string {
  return JSON.stringify([
    unitId,
    lessonDraftFields({ title, keyPhrases }),
    video && [video.title, video.externalUrl, video.durationSeconds],
    CLASS_ACTIVITY_TYPES.map((type) => activityContent(activities.find((activity) => activity.type === type))),
    quiz && [quiz.hintsAllowed, quiz.questions.map((question) => questionContent(questionPayload(question)))],
  ])
}

/** Learners would get the same lesson from both versions, whatever the ids of its parts. */
export function sameLessonContent(one: LessonEditor, other: LessonEditor): boolean {
  return lessonContent(one) === lessonContent(other)
}

/**
 * The quiz still has this question as it was read, or as it was `sent` from here since, so changing it replaces nothing
 * that was written elsewhere.
 */
export function hasSameQuestion(
  editor: LessonEditor,
  question: EditorQuestion,
  sent: ReadonlySet<string> = new Set(),
): boolean {
  const contents = new Set([...sent, questionContent(questionPayload(question))])
  return (
    editor.editable &&
    !editor.quiz?.questionsLocked &&
    (editor.quiz?.questions.some((item) => contents.has(questionContent(questionPayload(item)))) ?? false)
  )
}

/** A question as the editor would send it again: Undo of a delete puts it back with this. */
export function questionPayload(question: EditorQuestion): QuestionPayload {
  return {
    questionType: normalizeQuestionType(question.type),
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

/** The type the AI wrote ("fill blank", "true-false"), or multiple choice when options or media do not fit. */
function normalizeQuizQuestionType(value: string, optionCount: number): QuizQuestionType {
  const type = normalizeQuestionType(
    value
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_'),
  )
  if (type === 'LISTEN_CHOOSE' || type === 'MATCH_WORD_IMAGE') return 'MULTIPLE_CHOICE'
  if (type === 'TRUE_FALSE' && optionCount !== 2) return 'MULTIPLE_CHOICE'
  return type
}

/** Maps an AI-assisted quiz draft (FRAI05) directly onto unchecked AI-draft question payloads ready to save. */
export function quizDraftToQuestionPayloads(response: AiQuizGeneratorResponse): QuestionPayload[] {
  return response.questions.map((question) => {
    const questionType = normalizeQuizQuestionType(question.questionType, question.options.length)
    const correctIndex = draftAnswerIndex(question.options, question.correctAnswer)
    const answerText = correctIndex < 0 ? question.correctAnswer : question.options[correctIndex]
    const explanation = truncateText(
      [question.explanation, question.pinyin, question.translation]
        .map((part) => part?.trim())
        .filter((part): part is string => Boolean(part))
        .join(' · '),
      MAX_EXPLANATION_LENGTH,
    )
    return {
      questionType,
      questionText: question.questionText,
      points: DEFAULT_QUESTION_POINTS,
      correctAnswerText: answerText || null,
      explanation: explanation || null,
      options: isTypedQuestion(questionType)
        ? []
        : question.options.map((optionText, index) => ({ optionText, correctOption: index === correctIndex })),
      aiDraft: true,
    }
  })
}
