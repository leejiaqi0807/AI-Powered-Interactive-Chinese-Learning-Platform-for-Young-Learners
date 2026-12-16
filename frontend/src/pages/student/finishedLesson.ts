import { getAuthSessionVersion } from '@/api/http'
import type { LessonResult } from '@/types/learn'
import { operationId } from '@/utils/retryableSubmission'

// Only the navigation key belongs in browser history. The reward stays with the session that earned it.
let pending: { id: string; session: number; result: LessonResult } | null = null

export function finishedLessonState(result: LessonResult | null) {
  if (!result?.passed) {
    pending = null
    return { lessonResult: null }
  }
  if (pending?.result !== result) pending = { id: operationId(), session: getAuthSessionVersion(), result }
  return { lessonResult: pending.id }
}

export function takeFinishedLesson() {
  const notice = pending
  pending = null
  if (!notice || notice.session !== getAuthSessionVersion()) return null
  return window.history.state?.lessonResult === notice.id ? notice.result : null
}
