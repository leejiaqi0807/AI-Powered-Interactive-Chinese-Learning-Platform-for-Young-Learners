import { onActivated, onDeactivated, ref, shallowRef, useTemplateRef } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { openSessionDestination } from '@/composables/usePageNavigation'
import { restoreFocusIfDropped } from '@/utils/focus'

/**
 * Switching KeepAlive tabs hides local errors and stops focus changes. Once sign-in succeeds,
 * navigation still runs unless the whole page has gone away.
 */
export function useAuthForm<FieldError extends string = never>() {
  const router = useRouter()
  const isUnmounted = useIsUnmounted()
  const submitting = ref(false)
  const submitButton = useTemplateRef<HTMLButtonElement>('submitButton')
  const failure = shallowRef<FieldError | { reason: unknown; navigation?: boolean; email?: string } | null>(null)
  let signedInSession: number | undefined
  const sameSession = () => signedInSession === getAuthSessionVersion()
  let active = true
  const isShown = () => active && !isUnmounted()

  onActivated(() => {
    active = true
  })
  onDeactivated(() => {
    active = false
    failure.value = null
  })

  async function enter(target: RouteLocationRaw): Promise<void> {
    if (isUnmounted()) return
    signedInSession = getAuthSessionVersion()
    try {
      // Back must not return to a form that sends someone signed in on again.
      await openSessionDestination(router, target, true)
    } catch (reason) {
      if (isShown() && sameSession()) failure.value = { reason, navigation: true }
    }
  }

  function finishSubmit(previous: Element | null, focusOn: 'navigation' | 'failure'): void {
    submitting.value = false
    const error = failure.value
    if (!error || (focusOn === 'navigation' && (typeof error === 'string' || !error.navigation))) return
    if (previous && previous !== document.body) void restoreFocusIfDropped(() => submitButton.value, isShown)
  }

  return { submitting, submitButton, failure, isShown, isUnmounted, sameSession, enter, finishSubmit }
}
