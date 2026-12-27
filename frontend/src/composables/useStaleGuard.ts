import { watch, type WatchSource } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { useIsUnmounted } from '@/composables/useIsUnmounted'

/** Share one unmount hook across cleanup and request guards. Each request captures its own session. */
export function useStaleGuard() {
  const isUnmounted = useIsUnmounted()

  /** A save can still refresh its original account after its view has gone away. */
  function captureSession() {
    const session = getAuthSessionVersion()
    const sessionEnded = () => session !== getAuthSessionVersion()
    const isStale = () => isUnmounted() || sessionEnded()
    return { session, sessionEnded, isStale }
  }

  return { isUnmounted, captureSession, guardRequest: () => captureSession().isStale }
}

/** Invalidate editor actions even when navigation returns to the original record before the reply. */
export function useRecordGuard(id: WatchSource, reset: () => void) {
  const { guardRequest } = useStaleGuard()
  let version = 0
  watch(
    id,
    () => {
      version++
      reset()
    },
    { flush: 'sync' },
  )

  return function guardRecord() {
    const started = version
    const isStale = guardRequest()
    return () => started === version && !isStale()
  }
}
