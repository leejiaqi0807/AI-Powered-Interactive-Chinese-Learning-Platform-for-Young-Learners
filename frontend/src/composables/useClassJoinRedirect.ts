import { computed, type Ref } from 'vue'
import {
  useRoute,
  useRouter,
  type RouteLocationNormalizedLoaded,
  type RouteLocationResolved,
  type Router,
} from 'vue-router'

import { apiErrorResponse, apiErrorStatus, hasServerMessage } from '@/utils/apiError'
import { isRecord } from '@/utils/isRecord'
import { isRecordId } from '@/utils/recordId'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/** Lesson and activity IDs are global. Only the server knows which class a stale bookmark should offer. */
export function classJoinPrompt(
  router: Router,
  route: RouteLocationNormalizedLoaded | RouteLocationResolved,
  error: unknown,
) {
  if (route.name !== 'student-class-lesson' && route.name !== 'student-class-activity') return null
  if (apiErrorStatus(error) !== 409 || !hasServerMessage(error, SERVER_MESSAGE.JOIN_CLASS_TO_OPEN_LESSONS)) return null
  const response = apiErrorResponse(error)?.data
  const target = isRecord(response) ? response.data : null
  // Without both IDs the ordinary load error offers Find classes. Never guess which class to join.
  if (!isRecord(target) || !isRecordId(target.classId) || !isRecordId(target.lessonId)) return null
  const { fullPath } = router.resolve({
    name: route.name,
    params: { ...route.params, classId: target.classId, lessonId: target.lessonId },
    query: route.query,
    hash: route.hash,
  })
  return { name: 'unauthorized', query: { redirect: fullPath } }
}

export function useClassJoinRedirect(reason: Readonly<Ref<unknown>>) {
  const route = useRoute()
  const router = useRouter()
  return computed(() => classJoinPrompt(router, route, reason.value))
}
