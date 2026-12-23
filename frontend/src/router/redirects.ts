import type { RouteLocationNormalizedLoaded, RouteLocationRaw, Router } from 'vue-router'

import type { HealthStatusResponse } from '@/types/api'

/**
 * Redirects the app makes by itself, outside a navigation: main.ts wires them to the events of api/http.ts.
 */

/**
 * A signed-in session has ended (AUTH_INVALIDATED_EVENT): the sign-in page, with the way back to the page the user was
 * on and the reason, so the page can say why they are signing in again. Null on a public page, which stays open.
 */
export function sessionExpiredRedirect(
  route: Pick<RouteLocationNormalizedLoaded, 'fullPath' | 'meta'>,
): RouteLocationRaw | null {
  if (!route.meta.roles?.length) return null
  return { name: 'auth', query: { redirect: route.fullPath, reason: 'expired' } }
}

/**
 * Pages that keep what a visitor typed or the token of an emailed link in memory only. They report a failed request
 * themselves, beside the button that tries again, so an outage leaves them open.
 */
const KEEPS_ITS_FORM: ReadonlySet<unknown> = new Set(['auth', 'forgot-password', 'reset-password', 'confirm-email'])

/**
 * The API answered 503 (SERVICE_UNAVAILABLE_EVENT). The returned function asks the health endpoint and opens the
 * maintenance page only when that does not answer UP either: a 503 about one feature (the service itself is up) leaves
 * the user on their page, with that page's own error. Requests that fail together share one check, and nothing happens
 * on the maintenance page itself, whose "Try again" runs the same check.
 */
export function createMaintenanceCheck(
  router: Pick<Router, 'currentRoute' | 'replace'>,
  health: () => Promise<HealthStatusResponse>,
): () => Promise<void> {
  let pending: Promise<void> | null = null
  let affectedRoute: RouteLocationNormalizedLoaded | undefined

  async function check(): Promise<void> {
    const answer = await health().catch(() => null)
    const current = router.currentRoute.value
    if (answer?.status === 'UP' || current !== affectedRoute) return
    // Keep the address through recovery. Only the pages left out above are opened with a one-time token.
    const destination = { name: 'maintenance', query: { redirect: current.fullPath, reason: 'unavailable' } }
    // A failed navigation (the page's chunk could not be loaded either) leaves the user where they are.
    await router.replace(destination).catch(() => undefined)
  }

  return () => {
    const current = router.currentRoute.value
    if (current.name === 'maintenance' || KEEPS_ITS_FORM.has(current.name)) return Promise.resolve()
    // A page reached during the check should stay open unless it reports a failure of its own.
    affectedRoute = current
    pending ??= check().finally(() => {
      pending = null
      affectedRoute = undefined
    })
    return pending
  }
}
