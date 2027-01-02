import type { LocationQuery, RouteLocationRaw } from 'vue-router'
import { parseRecordId } from '@/utils/recordId'

/** Preserve only the known destination. Never interpret a query string as a return URL. */
export function reviewOrigin(query: LocationQuery): Record<string, string> {
  const study = parseRecordId(query.fromStudy)
  if (study) return { fromStudy: String(study) }
  const lesson = parseRecordId(query.fromLesson)
  const course = parseRecordId(query.fromClass)
  if (lesson && course) return { fromClass: String(course), fromLesson: String(lesson) }
  return query.fromHome === '1' ? { fromHome: '1' } : {}
}
export function afterReview(query: LocationQuery): RouteLocationRaw | null {
  const { fromStudy, fromLesson, fromClass, fromHome } = reviewOrigin(query)
  if (fromStudy) return { name: 'student-learn-lesson', params: { lessonId: fromStudy } }
  if (fromClass && fromLesson)
    return { name: 'student-class-lesson', params: { classId: fromClass, lessonId: fromLesson } }
  return fromHome ? { name: 'student-home' } : null
}
