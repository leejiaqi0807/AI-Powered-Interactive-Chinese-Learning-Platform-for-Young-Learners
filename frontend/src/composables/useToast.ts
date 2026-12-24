import { onBeforeUnmount, ref, shallowRef } from 'vue'

import { getAuthSessionVersion } from '@/api/http'

/** Existing success confirmations use their text directly. Other notices also name their visual meaning. */
export type ToastMessage = string | { readonly text: string; readonly tone: 'info' | 'error' }

export type ToastEvent = [message: ToastMessage, action?: Pick<ToastAction, 'label' | 'run'>]

/** How long a toast stays on screen, and one with an action: a keyboard has a way to go to its button. */
const TOAST_DURATION_MS = 4000
const ACTION_TOAST_DURATION_MS = 10_000

/** The action button of a toast (Undo after a reversible action), as `AppToast` receives it. */
export interface ToastAction {
  readonly label: string
  /** Runs the action; the toast closes first. */
  readonly run: () => void
  /** Keeps the toast on screen while the pointer or the keyboard focus is on it, so the action stays reachable. */
  readonly hold: () => void
  /** Starts the countdown again once the pointer and the focus have left. */
  readonly release: () => void
}

/**
 * A page's toast (render it with `<AppToast :message="toast" :action="toastAction" />`): `showToast` replaces the
 * current message, which disappears by itself after a few seconds. A reversible action passes `{ label, run }` (Undo).
 */
export function useToast() {
  const toast = ref<ToastMessage | null>(null)
  const toastAction = shallowRef<ToastAction | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function hideToast(): void {
    clearTimeout(timer)
    toast.value = null
    toastAction.value = null
  }

  function startCountdown(): void {
    clearTimeout(timer)
    if (toast.value === null) return
    timer = setTimeout(hideToast, toastAction.value ? ACTION_TOAST_DURATION_MS : TOAST_DURATION_MS)
  }

  function showToast(...[message, action]: ToastEvent): void {
    if (disposed) return
    toast.value = message
    toastAction.value = action ? bindAction(action) : null
    startCountdown()
  }

  // During a transition the previous button may still dispatch events.
  function bindAction(action: Pick<ToastAction, 'label' | 'run'>): ToastAction {
    const session = getAuthSessionVersion()
    const current: ToastAction = {
      label: action.label,
      run() {
        if (toastAction.value !== current) return
        hideToast()
        if (session === getAuthSessionVersion()) action.run()
      },
      hold() {
        if (toastAction.value === current) clearTimeout(timer)
      },
      release() {
        if (toastAction.value === current) startCountdown()
      },
    }
    return current
  }

  onBeforeUnmount(() => {
    disposed = true
    hideToast()
  })

  return { toast, toastAction, showToast, hideToast }
}
