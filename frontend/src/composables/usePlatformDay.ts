import { onBeforeUnmount, onMounted, watch } from 'vue'

import { refreshPlatformDay } from '@/composables/dataChanges'
import type { ResourceState } from '@/composables/useResource'
import type { RewardSummaryResponse } from '@/types/api'

const RETRY_MS = 60_000

/** A server-supplied interval handles time-zone differences, clock skew and days of 23 or 25 hours. */
export function usePlatformDay(summary: ResourceState<RewardSummaryResponse>, active: () => boolean) {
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
    if (!summary.data.value) {
      // No clock yet. Retry just the initial summary without announcing a change of day.
      deadline = 0
      if (!summary.pending.value) void summary.reload()
      return
    }
    lastDay = undefined
    // If the summary refresh fails, retry after a delay or when connectivity returns.
    deadline = Date.now() + RETRY_MS
    timer = setTimeout(check, RETRY_MS)
    refreshPlatformDay()
  }

  watch(summary.error, (error) => {
    if (!error) return
    // The timer may have expired in a lesson. A failed read on return must still schedule the next check.
    const now = Date.now()
    if (deadline <= now) deadline = now + RETRY_MS
    check()
  })

  watch(summary.data, (value) => {
    if (!value) return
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
