import { getAuthSessionVersion } from '@/api/http'
import { useIsUnmounted } from '@/composables/useIsUnmounted'

/** Share one unmount hook across cleanup and request guards. Each request captures its own session. */
export function useStaleGuard() {
  const isUnmounted = useIsUnmounted()

  function guardRequest() {
    const session = getAuthSessionVersion()
    return () => isUnmounted() || session !== getAuthSessionVersion()
  }

  return { isUnmounted, guardRequest }
}
