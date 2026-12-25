import { ref } from 'vue'

import { useRequestFailure } from '@/composables/useResource'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'

/** A lost response can still mean that a confirmation or reset link was sent. */
export function useEmailLinkState(
  t: (key: string) => string,
  fallbackKey: 'recovery.sendFailed' | 'studentHome.sendError',
) {
  const { failure: sendFailure, error: sendError } = useRequestFailure((reason) =>
    isWriteOutcomeUnknown(reason) ? t('common.emailLinkUnconfirmed') : resolveApiError(reason, t(fallbackKey)),
  )
  return { sending: ref(false), sendFailure, sendError }
}
