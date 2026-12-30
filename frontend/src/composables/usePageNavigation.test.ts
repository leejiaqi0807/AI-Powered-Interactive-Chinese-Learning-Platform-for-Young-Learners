import { nextTick, ref, watch } from 'vue'
import { createMemoryHistory, createRouter, type RouteLocationRaw, type Router, type RouteRecordRaw } from 'vue-router'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { deferred, withSetup } from '@/test/helpers'

import {
  finishSessionEndNavigation,
  pauseDuringNavigation,
  reopenFailedPages,
  usePageActive,
  usePageRedirect,
} from './usePageNavigation'

const Dummy = { template: '<div />' }

async function createTestRouter(extraRoutes: RouteRecordRaw[] = []) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/a', name: 'page-a', component: Dummy },
      { path: '/b', name: 'page-b', component: Dummy },
      ...extraRoutes,
    ],
  })
  await router.push('/a')
  await router.isReady()
  return router
}

async function mountOnPageA(extraRoutes: RouteRecordRaw[] = [], beforeMount?: (router: Router) => void) {
  const router = await createTestRouter(extraRoutes)
  beforeMount?.(router)

  const { result: pageActive } = withSetup(() => usePageActive(), [router])
  return { router, pageActive }
}

/** Vite's own report of a page whose code did not load; the router gets the same exception. */
function reportMissingCode(failure: Error): void {
  window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: failure }))
}

describe('usePageActive', () => {
  it('pauses while leaving and clears pending after navigation finishes or aborts', async () => {
    let guard = deferred<boolean>()
    const { router, pageActive } = await mountOnPageA()
    expect(pageActive.value).toBe(true)

    router.beforeEach((to) => (to.name === 'page-b' ? guard.promise : true))

    const aborted = router.push('/b')
    await flushPromises()
    expect(pageActive.value).toBe(false)

    guard.resolve(false)
    await aborted
    expect(pageActive.value).toBe(true)

    guard = deferred<boolean>()
    const committed = router.push('/b')
    await flushPromises()
    expect(pageActive.value).toBe(false)

    guard.resolve(true)
    await committed
    expect(pageActive.value).toBe(false)
    const { result: pageBActive } = withSetup(() => usePageActive(), [router])
    expect(pageBActive.value).toBe(true)
  })

  it('recovers when a guard redirects back to the current route (NAVIGATION_DUPLICATED)', async () => {
    const { router, pageActive } = await mountOnPageA([
      { path: '/bounce', name: 'bounce', beforeEnter: () => '/a', component: Dummy },
    ])
    expect(pageActive.value).toBe(true)

    await router.push('/bounce')
    expect(router.currentRoute.value.name).toBe('page-a')
    expect(pageActive.value).toBe(true)
  })

  it('recovers when a redirected navigation errors before usePageActive beforeEach runs for the target', async () => {
    const { router, pageActive } = await mountOnPageA(
      [
        { path: '/redir-fail', name: 'redir-fail', beforeEnter: () => '/fail-target', component: Dummy },
        { path: '/fail-target', name: 'fail-target', component: Dummy },
      ],
      (r) => {
        // Registered before usePageActive mounts so it throws for /fail-target before usePageActive's beforeEach runs.
        r.beforeEach((to) => {
          if (to.name === 'fail-target') throw new Error('boom')
          return true
        })
      },
    )

    await expect(router.push('/redir-fail')).rejects.toThrow('boom')
    expect(pageActive.value).toBe(true)
  })

  it('ignores an aborted earlier navigation once a newer navigation supersedes it', async () => {
    const firstGuard = deferred<boolean>()
    const secondGuard = deferred<boolean>()
    const { router, pageActive } = await mountOnPageA([{ path: '/c', name: 'page-c', component: Dummy }])

    router.beforeEach((to) => {
      if (to.name === 'page-b') return firstGuard.promise
      if (to.name === 'page-c') return secondGuard.promise
      return true
    })

    const first = router.push('/b')
    await flushPromises()
    expect(pageActive.value).toBe(false)

    const second = router.push('/c')
    await flushPromises()
    firstGuard.resolve(false)
    await first
    // The second navigation is still pending, so pageActive must stay false until it completes.
    expect(pageActive.value).toBe(false)

    secondGuard.resolve(false)
    await second
    expect(pageActive.value).toBe(true)
  })

  it('pauseDuringNavigation holds a watcher back while the page is being left and lets it run if the page stays', async () => {
    const guard = deferred<boolean>()
    const { router } = await mountOnPageA()
    router.beforeEach((to) => (to.name === 'page-b' ? guard.promise : true))
    const leaving = router.push('/b')
    await flushPromises()

    const source = ref(0)
    const fired = vi.fn()
    withSetup(() => pauseDuringNavigation(watch(source, fired)), [router])
    source.value = 1
    await nextTick()
    expect(fired).not.toHaveBeenCalled()

    guard.resolve(false)
    await leaving
    await nextTick()
    expect(fired).toHaveBeenCalledExactlyOnceWith(1, 0, expect.any(Function))
  })

  it('does not repeat a blocked automatic redirect every time its own navigation ends', async () => {
    const router = await createTestRouter()
    const guard = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    withSetup(() => {
      const active = usePageActive()
      router.beforeEach(guard)
      return usePageRedirect(() => ({ name: 'page-b' }), active)
    }, [router])
    await flushPromises()
    expect(guard).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe('page-a')
  })

  it('usePageRedirect defers redirect while navigating away and fires only if the page stays active', async () => {
    const guard = deferred<boolean>()
    const router = await createTestRouter([{ path: '/target', name: 'target', component: Dummy }])

    const target = ref<RouteLocationRaw | null>(null)
    withSetup(() => usePageRedirect(() => target.value), [router])

    router.beforeEach((to) => (to.name === 'page-b' ? guard.promise : true))

    // Start navigating away; target becomes ready mid-navigation -> must not hijack navigation.
    const leaving = router.push('/b')
    await flushPromises()
    target.value = '/target'
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('page-a')

    // Guard cancels navigation -> page stays active -> deferred redirect now runs.
    guard.resolve(false)
    await leaving
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('target')
  })
})

describe('reopenFailedPages', () => {
  it('keeps recovery in the app when a missing route resolves outside this origin', async () => {
    const failure = new TypeError('Route asset failed')
    const router = await createTestRouter([
      {
        path: '/:pathMatch(.*)*',
        name: 'not-found',
        component: () => {
          reportMissingCode(failure)
          return Promise.reject(failure)
        },
      },
    ])
    reopenFailedPages(router)
    const assign = vi.fn()
    vi.stubGlobal('location', { origin: window.location.origin, assign })
    await expect(router.push('/missing')).rejects.toBe(failure)
    void router.push('/\\other.invalid/missing')
    await flushPromises()
    expect(assign).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('page-a')
  })

  it('opens a page that failed to load as a fresh document on the next try, once there is a connection', async () => {
    const failure = new TypeError('Failed to fetch dynamically imported module')
    const router = await createTestRouter([
      {
        path: '/late',
        name: 'late',
        component: () => {
          reportMissingCode(failure)
          return Promise.reject(failure)
        },
      },
    ])
    reopenFailedPages(router)
    const address = { origin: window.location.origin, assign: vi.fn() }
    vi.stubGlobal('location', address)

    // The first failure is said where the button was pressed, and offline there is nothing to fetch yet.
    await expect(router.push('/late?set=2')).rejects.toBe(failure)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await expect(router.push('/late?set=2')).rejects.toBe(failure)
    expect(address.assign).not.toHaveBeenCalled()
    online.mockReturnValue(true)
    // The page on screen asks its own question first, although it has only been opened now.
    const answered = router.beforeEach(() => false)
    await router.push('/late?set=2')
    expect(address.assign).not.toHaveBeenCalled()
    answered()
    void router.push('/late?set=2')
    await flushPromises()
    expect(address.assign).toHaveBeenCalledExactlyOnceWith('/late?set=2')
    // Any other page opens as usual.
    await router.push('/b')
    expect(router.currentRoute.value.path).toBe('/b')
    expect(address.assign).toHaveBeenCalledOnce()
  })
})

describe('finishSessionEndNavigation', () => {
  it.each([false, true])(
    'opens the resolved address after its route asset failed, using replace=%s',
    async (replace) => {
      const target = { name: 'page-b', query: { reset: 'done' }, hash: '#welcome' }
      const failure = new TypeError('Route asset failed')
      const router = await createTestRouter()
      router.currentRoute.value.meta.roles = ['STUDENT']
      const navigate = vi.spyOn(router, replace ? 'replace' : 'push').mockRejectedValue(failure)
      const address = { href: 'http://localhost/a', origin: 'http://localhost', assign: vi.fn(), replace: vi.fn() }
      vi.stubGlobal('location', address)
      reportMissingCode(failure)

      await finishSessionEndNavigation(router, target, !replace)

      expect(navigate).toHaveBeenCalledExactlyOnceWith(target)
      expect(replace ? address.replace : address.assign).toHaveBeenCalledExactlyOnceWith(
        'http://localhost/b?reset=done#welcome',
      )
    },
  )

  it('does not leave a newer page or treat an ordinary router error as a missing route asset', async () => {
    const router = await createTestRouter()
    const failure = new Error('Guard failed')
    const address = { href: 'http://localhost/a', origin: 'http://localhost', assign: vi.fn(), replace: vi.fn() }
    vi.stubGlobal('location', address)
    vi.spyOn(router, 'push')
      .mockRejectedValueOnce(failure)
      .mockImplementationOnce(async () => {
        address.href = 'http://localhost/newer'
        throw failure
      })
    await expect(finishSessionEndNavigation(router, '/b', true)).rejects.toBe(failure)
    reportMissingCode(failure)
    await finishSessionEndNavigation(router, '/b', true)
    expect(address.assign).not.toHaveBeenCalled()
    expect(address.replace).not.toHaveBeenCalled()
  })
})
