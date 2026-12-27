import { apiDelete, apiDownload, apiGet, apiPost, apiPut, withUpdatedAt, writeWithReadback } from './request'
import type { ClassTopic, PageResponse } from '@/types/api'
import type {
  ActivityOutcome,
  ActivityPlay,
  AttemptSummary,
  CatalogueMembership,
  CatalogueQuery,
  ClassActivityType,
  ClassCard,
  ClassEnrolment,
  ClassPreview,
  MatchHint,
  MyClasses,
  QuizAnswer,
  QuizResult,
  QuizSession,
  QuizWriteReceipt,
  SavedAnswerReceipt,
  StudentClass,
  StudentLesson,
} from '@/types/classes'
import { activitySlug } from '@/utils/classes'

/** A lesson video download gets 10 minutes: a slow connection still finishes, a stalled one fails. */
const VIDEO_DOWNLOAD_TIMEOUT_MS = 10 * 60_000
const API_PREFIX = /^\/api\/v1(?=\/|$)/

/**
 * The uploaded video behind a `streamPath` the server returned, fetched with the signed-in user's token. It plays once
 * all of it is here, so `onProgress` tells how much that is, in percent.
 */
export async function videoBlob(
  streamPath: string,
  signal?: AbortSignal,
  onProgress?: (percent: number) => void,
): Promise<Blob> {
  const download = await apiDownload(streamPath.replace(API_PREFIX, ''), {
    timeout: VIDEO_DOWNLOAD_TIMEOUT_MS,
    signal,
    onDownloadProgress: ({ loaded, total }) => {
      if (total) onProgress?.(Math.floor((loaded / total) * 100))
    },
  })
  return download.blob
}

export const publicClassesApi = {
  search(query: CatalogueQuery) {
    return apiGet<PageResponse<ClassCard>>('/public/classes', { params: query })
  },
  detail(classId: number) {
    return apiGet<ClassPreview>(`/public/classes/${classId}`)
  },
  /** Every topic in its display order, in use by a class or not. */
  topics() {
    return apiGet<ClassTopic[]>('/public/categories')
  },
}

const STUDENT = '/students/classes'

export const studentClassesApi = {
  myClasses() {
    return apiGet<MyClasses>(STUDENT)
  },
  /** Published classes the learner has not joined (Find classes). */
  catalogue(query: CatalogueQuery) {
    return apiGet<PageResponse<ClassCard>>(`${STUDENT}/catalogue`, { params: query })
  },
  catalogueMembership() {
    return apiGet<CatalogueMembership>(`${STUDENT}/catalogue/membership`)
  },
  classPage(classId: number) {
    return apiGet<StudentClass>(`${STUDENT}/${classId}`)
  },
  join(classId: number, requestId?: string) {
    return apiPost<ClassEnrolment>(`${STUDENT}/${classId}/join`, undefined, { params: { requestId } })
  },
  /** Leaves the class (also the Undo of joining it); the learner's progress is kept for joining again. */
  leave(classId: number, expectedEnrolmentId: number) {
    return apiPost<void>(`${STUDENT}/${classId}/leave`, undefined, { params: { expectedEnrolmentId } })
  },
  lesson(lessonId: number) {
    return apiGet<StudentLesson>(`${STUDENT}/lessons/${lessonId}`)
  },
  markVideoWatched(lessonId: number, videoId: number) {
    return apiPost<void>(`${STUDENT}/lessons/${lessonId}/video/watched`, undefined, { params: { videoId } })
  },
  activity(type: ClassActivityType, activityId: number) {
    return apiGet<ActivityPlay>(`${STUDENT}/activities/${activitySlug(type)}/${activityId}`)
  },
  completeActivity(type: ClassActivityType, activityId: number, expectedRevision: string, operationId: string) {
    return apiPost<ActivityOutcome>(`${STUDENT}/activities/${activitySlug(type)}/${activityId}/complete`, undefined, {
      params: { expectedRevision, operationId },
    })
  },
  checkMatching(
    activityId: number,
    pairs: { wordId: number; meaning: string }[],
    expectedRevision: string,
    operationId: string,
  ) {
    return apiPost<ActivityOutcome>(
      `${STUDENT}/activities/matching/${activityId}/check`,
      { pairs },
      { params: { expectedRevision, operationId } },
    )
  },
  matchingHint(activityId: number, wordId: number, expectedRevision: string) {
    return apiPost<MatchHint>(
      `${STUDENT}/activities/matching/${activityId}/hint`,
      { wordId },
      { params: { expectedRevision } },
    )
  },
  /** Starts an attempt, or resumes the open one. */
  startQuiz(quizId: number) {
    return apiPost<QuizSession>(`${STUDENT}/quizzes/${quizId}/attempts`)
  },
  quizHistory(quizId: number, page: number) {
    return apiGet<PageResponse<AttemptSummary> & { size: number }>(`${STUDENT}/quizzes/${quizId}/attempts`, {
      params: { page, size: 5 },
    })
  },
  saveAnswer(attemptId: number, answer: QuizAnswer, expectedUpdatedAt: string) {
    return apiPut<SavedAnswerReceipt>(
      `${STUDENT}/quiz-attempts/${attemptId}/answers`,
      answer,
      withUpdatedAt(expectedUpdatedAt),
    )
  },
  clearAnswer(attemptId: number, questionId: number, expectedUpdatedAt: string) {
    return apiDelete<QuizWriteReceipt>(
      `${STUDENT}/quiz-attempts/${attemptId}/answers/${questionId}`,
      withUpdatedAt(expectedUpdatedAt),
    )
  },
  /** Throws an open attempt away with its saved answers (leaving the quiz midway); the best score stays. */
  discardAttempt(attemptId: number, expectedUpdatedAt: string) {
    return apiDelete<void>(`${STUDENT}/quiz-attempts/${attemptId}`, withUpdatedAt(expectedUpdatedAt))
  },
  hint(attemptId: number, questionId: number) {
    return apiPost<{ hint: string }>(`${STUDENT}/quiz-attempts/${attemptId}/hint`, { questionId })
  },
  submitQuiz(attemptId: number, expectedAnswers: QuizAnswer[]) {
    return writeWithReadback(
      () => apiPost<QuizResult>(`${STUDENT}/quiz-attempts/${attemptId}/submit`, { expectedAnswers }),
      () => studentClassesApi.quizResult(attemptId),
      (saved) => saved.attemptId === attemptId,
    )
  },
  attemptState(attemptId: number) {
    return apiGet<QuizSession | QuizResult>(`${STUDENT}/quiz-attempts/${attemptId}/state`)
  },
  quizResult(attemptId: number) {
    return apiGet<QuizResult>(`${STUDENT}/quiz-attempts/${attemptId}`)
  },
}
