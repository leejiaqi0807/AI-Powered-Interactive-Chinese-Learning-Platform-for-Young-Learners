import { nextTick } from 'vue'

type FocusTarget = HTMLElement | (() => void) | null | undefined

/** True when a pending interaction can hand focus on without interrupting navigation elsewhere. */
export function focusStayedOrDropped(previous: Element | null): boolean {
  const active = document.activeElement
  return !active || active === document.body || !active.isConnected || active === previous
}

/**
 * Restores keyboard focus after an async control disables/re-enables or unmounts and drops focus to `document.body`.
 * Never steals focus if the user already moved it to another connected control.
 */
export async function restoreFocusIfDropped(
  target: () => FocusTarget,
  isValid: () => boolean = () => true,
  options?: FocusOptions,
): Promise<void> {
  await nextTick()
  if (!isValid()) return
  if (focusStayedOrDropped(null)) {
    const resolved = target()
    if (typeof resolved === 'function') resolved()
    else resolved?.focus(options)
  }
}
