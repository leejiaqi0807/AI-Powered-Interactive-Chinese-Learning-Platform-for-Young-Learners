import { inject, onBeforeUnmount, toValue, watch, type InjectionKey, type Ref, type WatchSource } from 'vue'

import { getAuthSessionVersion } from '@/api/http'

/** Only one drawer is open. Its draft shares the page's navigation guard and confirmation dialog. */
export const lessonDrawerKey: InjectionKey<{ dirty: Ref<boolean>; askToLeave: (close: () => void) => void }> =
  Symbol('lessonDrawer')

export function useLessonDrawerClose(snapshot: () => unknown, close: () => void) {
  const guard = inject(lessonDrawerKey, null)
  if (!guard) return close

  const initial = JSON.stringify(snapshot())
  watch(
    () => JSON.stringify(snapshot()) !== initial,
    (dirty) => (guard.dirty.value = dirty),
    { flush: 'sync' },
  )
  onBeforeUnmount(() => {
    guard.dirty.value = false
  })
  return () => (guard.dirty.value ? guard.askToLeave(close) : close())
}

/**
 * Ties the writes of a lesson editor tab to its panel and account: once either has gone, a late answer changes nothing,
 * and the editor's tabs are never left locked. Another lesson empties the editor first, so it comes with new panels.
 */
export function useLessonPanelGuard(saving: WatchSource<boolean>, onSaving: (saving: boolean) => void) {
  const owner = getAuthSessionVersion()
  const controller = new AbortController()
  const { signal } = controller
  watch(saving, onSaving, { flush: 'sync' })
  onBeforeUnmount(() => {
    controller.abort()
    if (toValue(saving)) onSaving(false)
  })

  // An account change stops follow-up writes. Only the mounted panel releases its busy flag.
  const isCurrent = () => !signal.aborted && owner === getAuthSessionVersion()
  return { signal, isCurrent }
}
