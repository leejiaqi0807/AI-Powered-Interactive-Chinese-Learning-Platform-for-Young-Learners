import { computed, shallowRef } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { platformDayVersion } from '@/composables/useProgressRefresh'
import { useResource } from '@/composables/useResource'
import type { PlanOptions } from '@/types/plan'

/**
 * Loads learning-plan setup/goal options via `useResource` and supports silent background refreshes (e.g. on platform
 * day rollover or after a 400 deadline rejection) with an explicit `refreshing` state, deduplicated in-flight refresh
 * requests, and auth-session isolation.
 */
export function usePlanOptions(immediate = true) {
  const resource = useResource(planApi.options, immediate)
  const isUnmounted = useIsUnmounted()
  const inFlight = shallowRef<{ session: number; day: number; promise: Promise<PlanOptions | null> } | null>(null)
  const refreshing = computed(() => inFlight.value !== null)
  const busy = computed(() => resource.loading.value || refreshing.value)

  function refresh(): Promise<PlanOptions | null> {
    const session = getAuthSessionVersion()
    const day = platformDayVersion.value
    const current = inFlight.value
    if (current?.session === session && current.day === day) return current.promise
    const promise = planApi
      .options()
      .then((fresh) => {
        if (isUnmounted() || session !== getAuthSessionVersion() || day !== platformDayVersion.value) return null
        resource.replace(fresh)
        return fresh
      })
      .catch(() => null)
      .finally(() => {
        if (inFlight.value?.promise === promise) inFlight.value = null
      })
    inFlight.value = { session, day, promise }
    return promise
  }

  return {
    ...resource,
    refreshing,
    busy,
    refresh,
  }
}
