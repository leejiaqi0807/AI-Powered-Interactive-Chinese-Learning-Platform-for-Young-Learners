import type { IconName } from '@/components/common/IconGlyph.vue'
import type { AdminClassPage, ClassDetailsForm, ClassDetailsPayload } from '@/types/adminClasses'
import { QUIZ_QUESTION_TYPES, type QuizQuestionType } from '@/types/api'
import type { ClassActivityType, ClassCard, QuizIntro, QuizResult, QuizSession } from '@/types/classes'
import { apiErrorStatus, hasServerMessage } from '@/utils/apiError'
import { pageFromQuery, pageQuery } from '@/utils/routeQuery'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/** Only the first six Learn units have a corresponding catalogue level. */
function catalogueLevel(unit: number | null) {
  if (!unit || unit < 1 || unit > 6) return null
  if (unit <= 2) return 'starter'
  if (unit <= 4) return 'beginner'
  return 'elementary'
}

/** A guide based on the recommended Learn unit, plus ten minutes per lesson for activities and the quiz. */
export function studyFacts(
  card: ClassCard | undefined,
  t: (key: string, args?: Record<string, number>) => string,
): string {
  if (!card) return ''
  const level = catalogueLevel(card.bestAfterUnit)
  // Without every video's length there is no honest estimate; the level does not depend on it.
  const seconds = card.videoSeconds ?? 0
  const minutes = seconds > 0 ? Math.ceil(seconds / 60) + card.lessonCount * 10 : null
  return [level && t(`classCatalogue.level.${level}`), minutes !== null && t('classCatalogue.studyTime', { minutes })]
    .filter(Boolean)
    .join(' · ')
}

/** Only the catalogue's filters follow a class link and its breadcrumb back. */
export function catalogueQuery(query: { theme?: unknown; page?: unknown }) {
  return {
    theme: typeof query.theme === 'string' && query.theme ? query.theme : undefined,
    page: pageQuery(pageFromQuery(query.page)),
  }
}

/** Activity types travel lower-case in URLs (`/activities/flashcards/12`). */
export function activitySlug(type: ClassActivityType): string {
  return type.toLowerCase()
}

export function classLessonRoute(classId: number, lessonId: number) {
  return { name: 'student-class-lesson', params: { classId, lessonId } }
}

export function classActivityRoute(
  classId: number,
  lessonId: number,
  activity: { type: ClassActivityType; id: number },
) {
  return {
    name: 'student-class-activity',
    params: { classId, lessonId, activityType: activitySlug(activity.type), activityId: activity.id },
  }
}

export function classDetailsForm(current?: AdminClassPage): ClassDetailsForm {
  return {
    title: current?.title ?? '',
    description: current?.description ?? '',
    categoryId: current?.category?.id ?? null,
    bestAfterUnit: current?.bestAfterUnit ?? null,
  }
}

export function classDetailsPayload({
  title,
  description,
  categoryId,
  bestAfterUnit,
}: ClassDetailsForm): ClassDetailsPayload {
  return { title: title.trim(), description: description.trim() || null, categoryId, bestAfterUnit }
}

export const ACTIVITY_ICONS: Readonly<Record<ClassActivityType, IconName>> = {
  FLASHCARDS: 'flash',
  TRACING: 'brush',
  MATCHING: 'puzzle',
}

export function normalizeQuestionType(type: string | null | undefined): QuizQuestionType {
  return QUIZ_QUESTION_TYPES.find((known) => known === type) ?? 'MULTIPLE_CHOICE'
}

/** The name of a question type; one this app does not know reads as multiple choice. */
export function questionTypeKey(type: string): string {
  return `classes.questionType.${normalizeQuestionType(type)}`
}

/** A score link identifies the attempt even if the quiz ID in the URL is stale. During play both IDs must match. */
export function verifyQuizAttempt(
  received: QuizSession | QuizResult,
  expected: { quizId: number } | { attemptId: number; quiz?: QuizIntro },
): void {
  const matches =
    'quizId' in expected
      ? received.quiz.id === expected.quizId
      : received.attemptId === expected.attemptId && (!expected.quiz || received.quiz.id === expected.quiz.id)
  if (!matches) throw new Error('The quiz response did not match the request.')
}

/** Typed answers (no options to pick from). */
export function isTypedQuestion(type: QuizQuestionType): boolean {
  return type === 'FILL_BLANK' || type === 'REARRANGE_SENTENCE'
}

/**
 * The initials a class shows in place of a portrait: the first letters of its first two words, leaving out the small
 * words a title keeps lower-case ("Mandarin for Campus Life" is MC, "Shopping and Prices" SP). A title of one word
 * shows its first letter, or the first two characters of a word without letter case (汉字 for 汉字入门).
 */
export function classInitials(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean)
  const named = words.filter((word) => !/^\p{Ll}/u.test(word))
  const [firstWord, secondWord] = named.length ? named : words
  if (!firstWord) return ''
  const [first = '', next = ''] = firstWord
  if (secondWord) {
    const [second = ''] = secondWord
    return (first + second).toUpperCase()
  }
  return first.toLowerCase() !== first.toUpperCase() ? first.toUpperCase() : first + next
}

/** True for a safe web link the browser may open (http or https with a host, no embedded credentials or control chars). */
export function isWebLink(value: string): boolean {
  // Check the original authority before URL normalizes extra slashes, backslashes or empty credentials.
  if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value)) return false
  // eslint-disable-next-line no-control-regex
  if (/[\\\s\u0000-\u001f\u007f]/.test(value)) return false
  try {
    const url = new URL(value)
    return Boolean(url.hostname) && url.port !== '0'
  } catch {
    return false
  }
}

/** True when an admin archived a lesson, or its whole class, while it was open: nothing in it can be done any more. */
export function lessonClosed(reason: unknown): boolean {
  return (
    hasServerMessage(reason, SERVER_MESSAGE.LESSON_UNAVAILABLE) ||
    hasServerMessage(reason, SERVER_MESSAGE.CLASS_ARCHIVED)
  )
}

/**
 * An activity refused because it changed, or because its lesson was withdrawn or its class archived meanwhile. Sending
 * the same again is refused again: the page offers the way back, and to read a changed activity anew.
 */
export function activityOutdated(reason: unknown): boolean {
  const status = apiErrorStatus(reason)
  return status === 404 || status === 409
}
