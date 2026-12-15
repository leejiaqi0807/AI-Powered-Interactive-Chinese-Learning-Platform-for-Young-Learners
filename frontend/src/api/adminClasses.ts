/**
 * Admin class authoring (`/admin/classes`, `/admin/units`, `/admin/lessons`, `/admin/ai/quiz-draft`): the classes and
 * lessons the MandarinSpark team makes. Every admin can edit every class; publishing needs no review.
 */
import { AI_REQUEST_CONFIG } from '@/api/ai'
import { apiDelete, apiGet, apiPost, apiPut, withOperationId } from '@/api/request'
import type { AiQuizGeneratorResponse, AppLanguage, PageResponse } from '@/types/api'
import type {
  ActivityPayload,
  AdminClassPage,
  AdminContentQuery,
  AdminContentRow,
  ClassDetailsPayload,
  LessonContentPayload,
  LessonEditor,
  QuestionPayload,
  QuizPayload,
  QuizSettingsPayload,
} from '@/types/adminClasses'
import { activitySlug } from '@/utils/classes'

/** A lesson video upload gets 30 minutes: a large file on a slow connection still finishes. */
const VIDEO_UPLOAD_TIMEOUT_MS = 30 * 60_000

const CLASSES = '/admin/classes'
const classPath = (classId: number) => `${CLASSES}/${classId}`
const lessonPath = (lessonId: number) => `/admin/lessons/${lessonId}`

type LessonTarget = Pick<LessonEditor, 'lessonId' | 'updatedAt'>

function withVersion(expectedUpdatedAt: string, operationId?: string) {
  return { params: { expectedUpdatedAt, operationId } }
}

export const adminClassesApi = {
  /** Classes and lessons, newest change first (Content › Classes). */
  list(query: AdminContentQuery) {
    return apiGet<PageResponse<AdminContentRow>>(CLASSES, { params: query })
  },
  /** A new class starts as a draft. */
  create(payload: ClassDetailsPayload, operationId?: string) {
    return apiPost<AdminClassPage>(CLASSES, payload, withOperationId(operationId))
  },
  classPage(classId: number) {
    return apiGet<AdminClassPage>(classPath(classId))
  },
  /** Saved at once, also on a published class: learners see the new details right away. */
  saveDetails(classId: number, payload: ClassDetailsPayload, expectedRevision: string, expectedUpdatedAt?: string) {
    return apiPut<AdminClassPage>(classPath(classId), payload, { params: { expectedRevision, expectedUpdatedAt } })
  },
  /** Only when the class can be published (`canPublish`: 2 units, 4–6 published lessons). */
  publish(classId: number, updatedAt: string) {
    return apiPost<AdminClassPage>(`${classPath(classId)}/publish`, undefined, withVersion(updatedAt))
  },
  archive(classId: number, updatedAt: string) {
    return apiPost<AdminClassPage>(`${classPath(classId)}/archive`, undefined, withVersion(updatedAt))
  },
  restore(classId: number, updatedAt: string) {
    return apiPost<AdminClassPage>(`${classPath(classId)}/restore`, undefined, withVersion(updatedAt))
  },
  /** A draft class that was never published, with its units and lessons. */
  remove(classId: number, updatedAt: string) {
    return apiDelete<null>(classPath(classId), withVersion(updatedAt))
  },
  addUnit(classId: number, title: string, operationId?: string) {
    return apiPost<AdminClassPage>(`${classPath(classId)}/units`, { title }, withOperationId(operationId))
  },
  renameUnit(unitId: number, title: string, updatedAt: string) {
    return apiPut<AdminClassPage>(`/admin/units/${unitId}`, { title }, withVersion(updatedAt))
  },
  /** A new lesson starts as a draft; the answer is its editor. */
  addLesson(unitId: number, title: string, operationId?: string) {
    return apiPost<LessonEditor>(`/admin/units/${unitId}/lessons`, { title }, withOperationId(operationId))
  },
}

export const lessonEditorApi = {
  get(lessonId: number) {
    return apiGet<LessonEditor>(lessonPath(lessonId))
  },
  /** Saves the working copy: learners keep a published lesson as it was until it is published again. */
  saveContent({ lessonId, updatedAt }: LessonTarget, payload: LessonContentPayload) {
    return apiPut<LessonEditor>(`${lessonPath(lessonId)}/content`, payload, withVersion(updatedAt))
  },
  /** Upload duration depends on file size and connection speed; callers pass an AbortSignal to cancel on leave. */
  saveVideo(
    { lessonId, updatedAt }: LessonTarget,
    payload: { title: string; file: File; durationSeconds?: number | null },
    signal?: AbortSignal,
  ) {
    const form = new FormData()
    form.append('title', payload.title)
    form.append('file', payload.file)
    if (payload.durationSeconds !== null && payload.durationSeconds !== undefined) {
      form.append('durationSeconds', String(payload.durationSeconds))
    }
    return apiPost<LessonEditor>(`${lessonPath(lessonId)}/video`, form, {
      ...withVersion(updatedAt),
      timeout: VIDEO_UPLOAD_TIMEOUT_MS,
      signal,
    })
  },
  removeVideo({ lessonId, updatedAt }: LessonTarget) {
    return apiDelete<LessonEditor>(`${lessonPath(lessonId)}/video`, withVersion(updatedAt))
  },
  addActivity({ lessonId, updatedAt }: LessonTarget, payload: ActivityPayload, operationId?: string) {
    return apiPost<LessonEditor>(`${lessonPath(lessonId)}/activities`, payload, withVersion(updatedAt, operationId))
  },
  updateActivity({ lessonId, updatedAt }: LessonTarget, activityId: number, payload: ActivityPayload) {
    return apiPut<LessonEditor>(
      `${lessonPath(lessonId)}/activities/${activitySlug(payload.type)}/${activityId}`,
      payload,
      withVersion(updatedAt),
    )
  },
  addQuiz({ lessonId, updatedAt }: LessonTarget, payload: QuizPayload, operationId?: string) {
    return apiPost<LessonEditor>(`${lessonPath(lessonId)}/quizzes`, payload, withVersion(updatedAt, operationId))
  },
  /** The quiz's "Allow SparkBot hints" switch. */
  updateQuiz({ lessonId, updatedAt }: LessonTarget, quizId: number, payload: QuizSettingsPayload) {
    return apiPut<LessonEditor>(`${lessonPath(lessonId)}/quizzes/${quizId}`, payload, withVersion(updatedAt))
  },
  /** A lesson quiz has at most 5 questions; `position` puts the question at that place (the Undo of a delete). */
  addQuestion({ lessonId, updatedAt }: LessonTarget, quizId: number, payload: QuestionPayload, operationId?: string) {
    return apiPost<LessonEditor>(
      `${lessonPath(lessonId)}/quizzes/${quizId}/questions`,
      payload,
      withVersion(updatedAt, operationId),
    )
  },
  updateQuestion({ lessonId, updatedAt }: LessonTarget, questionId: number, payload: QuestionPayload) {
    return apiPut<LessonEditor>(`${lessonPath(lessonId)}/questions/${questionId}`, payload, withVersion(updatedAt))
  },
  deleteQuestion({ lessonId, updatedAt }: LessonTarget, questionId: number) {
    return apiDelete<LessonEditor>(`${lessonPath(lessonId)}/questions/${questionId}`, withVersion(updatedAt))
  },
  /** Keep: the admin checked an AI-drafted question as it is (saving an edit checks it too). */
  keepQuestion({ lessonId, updatedAt }: LessonTarget, questionId: number) {
    return apiPost<LessonEditor>(
      `${lessonPath(lessonId)}/questions/${questionId}/keep`,
      undefined,
      withVersion(updatedAt),
    )
  },
  /** Publishes a draft lesson, or the saved changes of a published one: learners see this version from now on. */
  publish({ lessonId, updatedAt }: LessonTarget) {
    return apiPost<LessonEditor>(`${lessonPath(lessonId)}/publish`, undefined, withVersion(updatedAt))
  },
  /** Archives a lesson so learners no longer see it while keeping existing learner history intact. */
  archive({ lessonId, updatedAt }: LessonTarget) {
    return apiPost<LessonEditor>(`${lessonPath(lessonId)}/archive`, undefined, withVersion(updatedAt))
  },
  /** Restores an archived lesson to its pre-archive status (published lessons become live again; drafts return to draft). */
  restore({ lessonId, updatedAt }: LessonTarget) {
    return apiPost<LessonEditor>(`${lessonPath(lessonId)}/restore`, undefined, withVersion(updatedAt))
  },
  /** Drops the unpublished changes of a published lesson: the editor shows the published version again. */
  discardChanges({ lessonId, updatedAt }: LessonTarget) {
    return apiDelete<LessonEditor>(`${lessonPath(lessonId)}/revision`, withVersion(updatedAt))
  },
}

/**
 * AI-assisted quiz drafts: nothing is saved; the admin checks each question, which is added through the editor. The
 * draft is for one lesson's quiz and writes at most the places left in it.
 */
export const adminQuizDraftApi = {
  availability() {
    return apiGet<{ available: boolean }>('/admin/ai/quiz-draft/availability')
  },
  draft(payload: {
    lessonId: number
    topic: string
    level: string
    numberOfQuestions: number
    languagePreference: AppLanguage
  }) {
    return apiPost<AiQuizGeneratorResponse>('/admin/ai/quiz-draft', payload, AI_REQUEST_CONFIG)
  },
}
