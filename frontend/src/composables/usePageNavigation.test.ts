import { nextTick, ref, watch } from 'vue'
import { createMemoryHistory, createRouter, type RouteLocationRaw, type Router } from 'vue-router'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { withSetup } from '@/test/helpers'

import {
  finishSessionEndNavigation,
  pauseDuringNavigation,
  reopenFailedPages,
  usePageActive,
  usePageRedirect,
} from './usePageNavigation'

const Dummy = { template: '<div />' }

async function createTestRouter(extraRoutes: Parameters<typeof createRouter>[0]['routes'] = []) {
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

async function mountOnPageA(
  extraRoutes: Parameters<typeof createRouter>[0]['routes'] = [],
  beforeMount?: (router: Router) => void,
) {
  const router = await createTestRouter(extraRoutes)
  beforeMount?.(router)

  const { result: pageActive } = withSetup(() => usePageActive(), [router])
  return { router, pageActive }
}

describe('usePageActive', () => {
  it('pauses while leaving and clears pending after navigation finishes or aborts', async () => {
    let releaseGuard!: (allow: boolean) => void
    const { router, pageActive } = await mountOnPageA()
    expect(pageActive.value).toBe(true)

    router.beforeEach((to) => {
      if (to.name === 'page-b') {
        return new Promise<boolean>((resolve) => {
          releaseGuard = resolve
        })
      }
      return true
    })

    const aborted = router.push('/b')
    await flushPromises()
    expect(pageActive.value).toBe(false)

    releaseGuard(false)
    await aborted
    expect(pageActive.value).toBe(true)

    const committed = router.push('/b')
    await flushPromises()
    expect(pageActive.value).toBe(false)

    releaseGuard(true)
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
    let releaseFirst!: (allow: boolean) => void
    let releaseSecond!: (allow: boolean) => void
    const { router, pageActive } = await mountOnPageA([{ path: '/c', name: 'page-c', component: Dummy }])

    router.beforeEach((to) => {
      if (to.name === 'page-b') {
        return new Promise<boolean>((resolve) => {
          releaseFirst = resolve
        })
      }
      if (to.name === 'page-c') {
        return new Promise<boolean>((resolve) => {
          releaseSecond = resolve
        })
      }
      return true
    })

    const first = router.push('/b')
    await flushPromises()
    expect(pageActive.value).toBe(false)

    const second = router.push('/c')
    await flushPromises()
    releaseFirst(false)
    await first
    // The second navigation is still pending, so pageActive must stay false until it completes.
    expect(pageActive.value).toBe(false)

    releaseSecond(false)
    await second
    expect(pageActive.value).toBe(true)
  })

  it('pauseDuringNavigation pauses immediately when mounted inactive and resumes when active again', async () => {
    const source = ref(0)
    const active = ref(false)
    const fired = vi.fn()
    withSetup(() => {
      const watcher = watch(source, fired)
      pauseDuringNavigation(watcher, active)
    })

    source.value = 1
    await nextTick()
    expect(fired).not.toHaveBeenCalled()

    active.value = true
    source.value = 2
    await nextTick()
    expect(fired).toHaveBeenCalledTimes(1)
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
    let releaseGuard!: (allow: boolean) => void
    const router = await createTestRouter([{ path: '/target', name: 'target', component: Dummy }])

    const target = ref<RouteLocationRaw | null>(null)
    withSetup(() => usePageRedirect(() => target.value), [router])

    router.beforeEach((to) => {
      if (to.name === 'page-b') {
        return new Promise<boolean>((resolve) => {
          releaseGuard = resolve
        })
      }
      return true
    })

    // Start navigating away; target becomes ready mid-navigation -> must not hijack navigation.
    const leaving = router.push('/b')
    await flushPromises()
    target.value = '/target'
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('page-a')

    // Guard cancels navigation -> page stays active -> deferred redirect now runs.
    releaseGuard(false)
    await leaving
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('target')
  })
})

describe('reopenFailedPages', () => {
  it('opens a page that failed to load as a fresh document on the next try, once there is a connection', async () => {
    const failure = new TypeError('Failed to fetch dynamically imported module')
    const router = await createTestRouter([
      {
        path: '/late',
        name: 'late',
        component: () => {
          window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: failure }))
          return Promise.reject(failure)
        },
      },
    ])
    reopenFailedPages(router)
    const address = { assign: vi.fn() }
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
      window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: failure }))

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
    window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: failure }))
    await finishSessionEndNavigation(router, '/b', true)
    expect(address.assign).not.toHaveBeenCalled()
    expect(address.replace).not.toHaveBeenCalled()
  })
})
