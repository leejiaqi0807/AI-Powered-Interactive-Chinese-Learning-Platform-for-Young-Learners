import { onBeforeUnmount, onMounted, watch } from 'vue'

import { useAuthStore } from '@/stores/auth'

/**
 * Runs `follow` while the sign-in of another tab waits to be taken over here (`signedInElsewhere`, stores/auth.ts): at
 * once in a tab on screen, and in a hidden one when it is shown. A dozen open tabs then do not all trade the refresh
 * cookie, or move on to another page, at the moment one of them signs in.
 */
export function onOtherTabSignIn(follow: () => void): void {
  const auth = useAuthStore()
  function check(): void {
    if (auth.signedInElsewhere && !document.hidden) follow()
  }
  // After an outage the next announcement can name the same account.
  watch(() => auth.pendingSignIn, check, { immediate: true })
  onMounted(() => document.addEventListener('visibilitychange', check))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', check))
}
