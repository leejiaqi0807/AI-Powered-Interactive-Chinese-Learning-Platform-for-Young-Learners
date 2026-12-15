import { onBeforeUnmount, toValue, watch, type WatchSource } from 'vue'

import { getAuthSessionVersion } from '@/api/http'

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
