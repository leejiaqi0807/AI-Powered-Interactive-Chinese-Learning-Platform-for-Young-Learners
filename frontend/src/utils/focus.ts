import { nextTick, onMounted, watch, type TemplateRef, type WatchSource } from 'vue'

/** A control, or a function that gives the focus to one. */
type FocusTarget = HTMLElement | (() => void) | null | undefined

/** True when a pending interaction can hand focus on without interrupting navigation elsewhere. */
export function focusStayedOrDropped(previous: Element | null): boolean {
  const active = document.activeElement
  return !active || active === document.body || !active.isConnected || active === previous
}

/** True while the focus is on a control, which a change of the page is about to take away. */
export function hasControlFocus(): boolean {
  return Boolean(document.activeElement && document.activeElement !== document.body)
}

/** When Continue or Next disappears, focus the new step's heading unless the learner already moved focus. */
export function useStepHeading(heading: TemplateRef<HTMLHeadingElement>, step?: WatchSource): void {
  function focusHeading() {
    if (focusStayedOrDropped(null)) heading.value?.focus({ preventScroll: true })
  }
  onMounted(focusHeading)
  if (step) watch(step, focusHeading, { flush: 'post' })
}

function canTakeFocus(target: FocusTarget): boolean {
  return target instanceof HTMLElement ? target.isConnected && !target.matches(':disabled') : Boolean(target)
}

/**
 * Restores keyboard focus after an async control disables/re-enables or unmounts and drops focus to `document.body`:
 * to the first of `targets` that is there and enabled. Never steals focus if the user already moved it to another
 * connected control.
 */
export async function restoreFocusIfDropped(
  targets: () => FocusTarget | FocusTarget[],
  isValid: () => boolean = () => true,
  options?: FocusOptions,
): Promise<void> {
  await nextTick()
  if (!isValid() || !focusStayedOrDropped(null)) return
  const target = [targets()].flat().find(canTakeFocus)
  if (typeof target === 'function') target()
  else target?.focus(options)
}
