import { getAuthSessionVersion } from '@/api/http'
import { useIsUnmounted } from '@/composables/useIsUnmounted'

/**
 * Call during setup; call the returned function when a request starts. Its `isStale()` turns true once the component
 * starts unmounting or the auth session changes (sign-in, sign-out, password-token replacement).
 */
export function useStaleGuard(): () => () => boolean {
  const isUnmounted = useIsUnmounted()
  return () => {
    const session = getAuthSessionVersion()
    return () => isUnmounted() || session !== getAuthSessionVersion()
  }
}
