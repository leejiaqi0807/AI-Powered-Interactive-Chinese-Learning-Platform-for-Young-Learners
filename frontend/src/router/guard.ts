import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router'

import type { UserRole } from '@/types/api'
import { signedInDestination } from '@/utils/appRoute'
import { hasInvalidRecordId } from '@/utils/recordId'

/** The part of the auth store the navigation guard depends on (kept small so it can be unit tested). */
export interface GuardAuthState {
  bootstrap(followOtherTab: boolean): Promise<void> | void
  readonly isAuthenticated: boolean
  readonly roles: readonly UserRole[]
}

type GuardRoute = Pick<RouteLocationNormalized, 'path' | 'fullPath' | 'name' | 'meta' | 'query' | 'params' | 'hash'>

/**
 * Role-based access (FRAUTH11): signed-in users are sent from the sign-in pages on to where they were going (a safe
 * `redirect` their role may open) or their role home, guests are sent to sign in (with a redirect back), a user without
 * the route's role is sent to /unauthorized (which keeps the page, for signing in with another account).
 */
export async function resolveNavigation(to: GuardRoute, auth: GuardAuthState): Promise<RouteLocationRaw | true> {
  // Vue Router matches without regard to case. Our paths contain only fixed slugs and numeric IDs,
  // and the page components use the exact slug to select a tab. Keep query values and anchors intact.
  if (to.name !== 'not-found' && /[A-Z]/.test(to.path)) {
    return to.path.toLowerCase() + to.fullPath.slice(to.path.length)
  }
  // Keep a bookmarked single item selected, even if the old ID was blank or malformed.
  if (to.name === 'student-practice-review' && to.query.mistakeId !== undefined) {
    const { mistakeId, ...query } = to.query
    if (query.revisionItemId === undefined) query.revisionItemId = mistakeId
    return { name: to.name, query, hash: to.hash }
  }
  // Maintenance opens immediately even when the API is unreachable (no refresh call blocking the status page).
  if (to.name === 'maintenance') return true
  if (hasInvalidRecordId(to.params)) return '/not-found'

  const requiredRoles = to.meta.roles ?? []
  // Password recovery and invitation links also work while signed in.
  const isSignInPage = to.name === 'auth'
  try {
    // The sign-in page decides for itself when it goes on with the sign-in of another tab (AuthPage).
    await auth.bootstrap(!isSignInPage)
  } catch {
    // A temporary failure leaves the account unconfirmed. Only protected pages need to wait.
    return requiredRoles.length ? { name: 'maintenance', query: { redirect: to.fullPath } } : true
  }

  if (isSignInPage && auth.isAuthenticated) {
    return signedInDestination(to.query.redirect, auth.roles)
  }

  if (requiredRoles.length === 0) {
    return true
  }

  if (!auth.isAuthenticated) {
    return { name: 'auth', query: { redirect: to.fullPath } }
  }

  if (!requiredRoles.some((role) => auth.roles.includes(role))) {
    return { name: 'unauthorized', query: { redirect: to.fullPath } }
  }

  return true
}
