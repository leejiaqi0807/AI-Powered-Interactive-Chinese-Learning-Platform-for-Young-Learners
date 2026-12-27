import { computed, shallowRef, watch, type Ref, type ShallowRef, type WatchHandle } from 'vue'
import {
  useRouter,
  type LocationQuery,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type Router,
} from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { useToast } from '@/composables/useToast'
import { i18n } from '@/plugins/i18n'
import { withoutQueryKeys } from '@/utils/routeQuery'

/**
 * Normalises a route transition to its initial navigation target so multi-hop redirects, redirect-to-duplicate
 * navigations (`beforeEach` skipped for the redirected location), and redirect errors still match the `beforeEach`
 * entry that started the transition.
 */
function navigationRoot(to: RouteLocationNormalized): RouteLocationNormalized {
  return (to.redirectedFrom as RouteLocationNormalized | undefined) ?? to
}

const pendingByRouter = new WeakMap<Router, ShallowRef<RouteLocationNormalized | undefined>>()

function routerPending(router: Router): ShallowRef<RouteLocationNormalized | undefined> {
  const existing = pendingByRouter.get(router)
  if (existing) return existing
  const pending = shallowRef<RouteLocationNormalized>()
  const navigationEnded = (to: RouteLocationNormalized): void => {
    if (navigationRoot(to) === pending.value) pending.value = undefined
  }
  router.beforeEach((to) => {
    pending.value = navigationRoot(to)
  })
  router.afterEach(navigationEnded)
  router.onError((_error, to) => navigationEnded(to))
  pendingByRouter.set(router, pending)
  return pending
}

/** Automatic changes to this page's address wait while a destination is loading, including when a guard cancels it. */
export function usePageActive() {
  const router = useRouter()
  const pageName = router.currentRoute.value.name
  const pending = routerPending(router)
  return computed(() => !pending.value && router.currentRoute.value.name === pageName)
}

/** For buttons that only navigate. Keep the current page usable if the destination fails to load. */
export function usePageNavigation() {
  const router = useRouter()
  const { toast, showToast } = useToast()

  function openPage(target: RouteLocationRaw): void {
    const from = router.currentRoute.value
    const session = getAuthSessionVersion()
    void router.push(target).catch(() => {
      if (from === router.currentRoute.value && session === getAuthSessionVersion()) {
        showToast({ text: i18n.global.t('common.openPageError'), tone: 'error' })
      }
    })
  }

  return { toast, showToast, openPage }
}

/** Filters and tabs already apply locally, even if the router fails to mirror them in the address. */
export function useQuerySync() {
  const router = useRouter()
  return (target: RouteLocationRaw): void => {
    void router.replace(target).catch(() => undefined)
  }
}

/**
 * Remove consumed link tokens, even when a router guard interrupts the address change. An invite leaves `kind=invite`
 * behind, so the page opened again without its token (a reload, or Back) still speaks to an invitee.
 */
export async function clearLinkTokens(router: Router, name: string, query: LocationQuery): Promise<void> {
  if (!('invite' in query || 'token' in query)) return
  const original = window.location.href
  const cleanQuery = { ...withoutQueryKeys(query, 'invite', 'token'), ...('invite' in query && { kind: 'invite' }) }
  const failed = await router.replace({ name, query: cleanQuery }).catch(() => true)
  if (!failed || window.location.href !== original) return

  const clean = new URL(original)
  clean.searchParams.delete('invite')
  clean.searchParams.delete('token')
  if ('invite' in query) clean.searchParams.set('kind', 'invite')
  const current = clean.pathname + clean.search + clean.hash
  window.history.replaceState({ ...window.history.state, current }, '', clean)
}

/** Defer a watcher's automatic URL update until the visitor stays on this page. */
export function pauseDuringNavigation(watcher: WatchHandle): void {
  watch(usePageActive(), (active) => (active ? watcher.resume() : watcher.pause()), { flush: 'sync', immediate: true })
}

/** Resolve a redirect from loaded page data while the user is still on that page. */
export function usePageRedirect(
  destination: () => RouteLocationRaw | null,
  pageActive: Readonly<Ref<boolean>> = usePageActive(),
) {
  const router = useRouter()
  const target = computed(destination)
  const redirectFailed = shallowRef(false)
  let attempted: RouteLocationRaw | null = null

  async function redirect(): Promise<void> {
    const next = target.value
    if (!pageActive.value || !next) return
    attempted = next
    redirectFailed.value = false
    const failure = await router.replace(next).catch(() => true)
    if (failure && attempted === next) redirectFailed.value = true
  }

  // An aborted redirect itself reactivates the page. Wait for new data or an explicit retry.
  watch(
    [pageActive, target],
    ([active, next]) => {
      if (next === attempted) return
      attempted = null
      redirectFailed.value = false
      if (active && next) void redirect()
    },
    { immediate: true },
  )
  return { redirectFailed, retryRedirect: redirect }
}

// Vite forwards the same exception to the router when a lazy import or its CSS fails to load.
const failedPageLoads = new WeakSet<Error>()
window.addEventListener('vite:preloadError', ({ payload }) => {
  if (payload instanceof Error) failedPageLoads.add(payload)
})

function isFailedPageLoad(error: unknown): boolean {
  return error instanceof Error && failedPageLoads.has(error)
}

/** A router path (including a catch-all match) is not necessarily a same-origin browser URL. */
export function sameOriginPageUrl(href: string): URL | null {
  try {
    const url = new URL(href, window.location.origin)
    return url.origin === window.location.origin ? url : null
  } catch {
    return null
  }
}

/**
 * The browser does not fetch code that failed to load a second time for the same document. Whoever tries the page again
 * gets it as a fresh document, which can fetch what is missing. That needs a connection: without one, this page stays.
 */
export function reopenFailedPages(router: Router): void {
  const failed = new Set<RouteLocationNormalized['name']>()
  router.onError((error, to) => {
    if (isFailedPageLoad(error)) failed.add(to.name)
  })
  const reopen = (to: RouteLocationNormalized) => {
    if (!failed.has(to.name) || !navigator.onLine) return true
    const href = router.resolve(to.fullPath).href
    if (!sameOriginPageUrl(href)) return false
    window.location.assign(href)
    // This document is on its way out: whoever waits for the page has nothing more to do.
    return new Promise<boolean>(() => {})
  }
  // On entering a route: every page on screen that has a question or a save of its own has had its turn by then.
  for (const route of router.getRoutes()) route.beforeEnter = [route.beforeEnter ?? [], reopen].flat()
}

/** A fresh document can fetch a failed route asset again after sign-in or sign-out has already taken effect. */
export async function openSessionDestination(router: Router, target: RouteLocationRaw, replace = false): Promise<void> {
  const start = window.location.href
  const sessionVersion = getAuthSessionVersion()
  try {
    if (replace) await router.replace(target)
    else await router.push(target)
  } catch (error) {
    if (!isFailedPageLoad(error)) throw error
    if (window.location.href !== start || getAuthSessionVersion() !== sessionVersion) return
    const destination = sameOriginPageUrl(router.resolve(target).href)
    if (!destination) throw error
    if (replace) window.location.replace(destination.href)
    else window.location.assign(destination.href)
  }
}

/**
 * Completes navigation after a session-ending action (sign-out, email change, password reset). When the user stayed on
 * the page, pushes to `target`; if they navigated to a protected route while the action was in flight, replaces that
 * route so they are never stranded signed out on a protected page.
 */
export async function finishSessionEndNavigation(
  router: Router,
  target: RouteLocationRaw,
  stillOnPage: boolean,
): Promise<void> {
  if (stillOnPage) {
    await openSessionDestination(router, target)
  } else if (router.currentRoute.value.meta.roles?.length) {
    await openSessionDestination(router, target, true).catch(() => undefined)
  }
}
