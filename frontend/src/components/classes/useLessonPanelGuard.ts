import { onBeforeUnmount, toValue, watch, type WatchSource } from 'vue'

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

  return () => controller.signal
}
