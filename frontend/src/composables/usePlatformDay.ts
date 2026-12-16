import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue'

import { refreshPlatformDay } from '@/composables/useProgressRefresh'
import type { RewardSummaryResponse } from '@/types/api'

/** A server-supplied interval handles time-zone differences, clock skew and days of 23 or 25 hours. */
export function usePlatformDay(summary: Readonly<Ref<RewardSummaryResponse | null>>, active: () => boolean) {
  let deadline = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastDay: string | undefined

  function check() {
    clearTimeout(timer)
    if (!deadline || document.hidden || !active()) return
    const remaining = deadline - Date.now()
    if (remaining > 0) {
      timer = setTimeout(check, remaining)
      return
    }
    lastDay = undefined
    // If the summary refresh fails, retry after a delay or when connectivity returns.
    deadline = Date.now() + 60_000
    timer = setTimeout(check, 60_000)
    refreshPlatformDay()
  }

  watch(summary, (value) => {
    if (!value?.platformDay || !value.nextDayInMillis) return
    const changed = lastDay && lastDay !== value.platformDay
    lastDay = value.platformDay
    deadline = Date.now() + value.nextDayInMillis
    check()
    // A navigation or another write may have refreshed the summary while the timer was suspended.
    if (changed && active()) refreshPlatformDay()
  })

  function reconnect() {
    if (deadline && !lastDay) deadline = Date.now()
    check()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('online', reconnect)
  })
  onBeforeUnmount(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('online', reconnect)
  })
}
