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

interface LessonPanelGuardOptions {
  lessonId: () => number
  saving: WatchSource<boolean>
  onSaving: (saving: boolean) => void
  onReset: () => void
}

/**
 * Coordinates lesson-switch cancellation and synchronous saving notifications for lesson editor tab panels so
 * in-flight writes from a previous lesson or unmounted panel never mutate state or leave parent tab guards locked.
 */
export function useLessonPanelGuard(options: LessonPanelGuardOptions) {
  const owner = getAuthSessionVersion()
  let controller = new AbortController()
  watch(options.saving, options.onSaving, { flush: 'sync' })
  watch(
    options.lessonId,
    () => {
      controller.abort()
      controller = new AbortController()
      options.onReset()
    },
    { flush: 'sync' },
  )

  onBeforeUnmount(() => {
    controller.abort()
    if (toValue(options.saving)) options.onSaving(false)
  })

  return () => {
    const { signal } = controller
    // An account change stops follow-up writes. Only the original mounted panel releases its busy flag.
    const isCurrent = () => !signal.aborted && owner === getAuthSessionVersion()
    return { signal, isCurrent }
  }
}
