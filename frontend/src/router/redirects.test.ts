import { describe, expect, it, vi } from 'vitest'
import type { RouteMeta } from 'vue-router'

import { deferred } from '@/test/helpers'
import { testRouter } from '@/test/routes'
import type { HealthStatusResponse } from '@/types/api'

import { createMaintenanceCheck, sessionExpiredRedirect } from './redirects'

function route(fullPath: string, meta: RouteMeta = {}) {
  return { fullPath, meta }
}

describe('sessionExpiredRedirect', () => {
  it('sends the user of a signed-in page to sign in, with the way back and the reason', () => {
    expect(sessionExpiredRedirect(route('/student/learn?unit=2', { roles: ['STUDENT'] }))).toEqual({
      name: 'auth',
      query: { redirect: '/student/learn?unit=2', reason: 'expired' },
    })
  })

  it('leaves a public page open', () => {
    expect(sessionExpiredRedirect(route('/classes'))).toBeNull()
    expect(sessionExpiredRedirect(route('/help', { roles: [] }))).toBeNull()
  })
})

describe('createMaintenanceCheck', () => {
  const UP: HealthStatusResponse = { status: 'UP', ai: 'AVAILABLE' }

  async function setup(health: () => Promise<HealthStatusResponse>, path = '/help') {
    const router = await testRouter(path)
    const replace = vi.spyOn(router, 'replace')
    return { check: createMaintenanceCheck(router, health), replace, router }
  }

  it('stays on the page when the health check answers UP (the 503 was about one feature)', async () => {
    const health = vi.fn().mockResolvedValue(UP)
    const { check, replace } = await setup(health)

    await check()

    expect(health).toHaveBeenCalledOnce()
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([
    ['does not answer', () => Promise.reject(new Error('503'))],
    ['answers DOWN', () => Promise.resolve<HealthStatusResponse>({ status: 'DOWN', ai: 'AVAILABLE' })],
  ])('opens the maintenance page when the health check %s', async (_case, answer) => {
    const { check, replace } = await setup(vi.fn(answer))

    await check()

    expect(replace).toHaveBeenCalledExactlyOnceWith({
      name: 'maintenance',
      query: { redirect: '/help', reason: 'unavailable' },
    })
  })

  it('keeps the address through an outage, and leaves the pages with a form or a link token open', async () => {
    const { check, router, replace } = await setup(async () => ({ ...UP, status: 'DOWN' }))
    const fullPath = '/student/learn?unit=2'
    await router.push(fullPath)
    await check()
    expect(replace).toHaveBeenCalledWith({ name: 'maintenance', query: { redirect: fullPath, reason: 'unavailable' } })
    await router.push('/classes/12')
    await check()
    expect(replace).toHaveBeenLastCalledWith({
      name: 'maintenance',
      query: { redirect: '/classes/12', reason: 'unavailable' },
    })
    replace.mockClear()
    for (const name of ['auth', 'forgot-password', 'reset-password', 'confirm-email']) {
      await router.push(`/${name}?token=private`)
      await check()
    }
    expect(replace).not.toHaveBeenCalled()
  })

  it('shares one health check between requests that fail together, and checks again later', async () => {
    const answer = deferred<HealthStatusResponse>()
    const health = vi.fn().mockReturnValueOnce(answer.promise).mockResolvedValue(UP)
    const { check, replace } = await setup(health)

    const first = check()
    const second = check()
    expect(health).toHaveBeenCalledOnce()
    answer.resolve(UP)
    await Promise.all([first, second])

    await check()
    expect(health).toHaveBeenCalledTimes(2)
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([false, true])('only redirects if the new page also reported a failure (%s)', async (alsoDown) => {
    const response = deferred<HealthStatusResponse>()
    const health = vi.fn().mockReturnValue(response.promise)
    const { check, replace, router } = await setup(health)
    const first = check()
    await router.push('/student/practice/listening')
    expect(router.currentRoute.value.name).toBe('student-practice')
    if (alsoDown) void check()
    response.resolve({ status: 'DOWN', ai: 'AVAILABLE' })
    await first
    expect(health).toHaveBeenCalledOnce()
    expect(replace).toHaveBeenCalledTimes(alsoDown ? 1 : 0)
  })

  it('does nothing on the maintenance page itself, so it cannot loop', async () => {
    const health = vi.fn().mockRejectedValue(new Error('503'))
    const { check, replace } = await setup(health, '/maintenance')

    await check()

    expect(health).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('opens the maintenance page once, then leaves it alone while it is shown', async () => {
    const health = vi.fn().mockRejectedValue(new Error('503'))
    const { check, replace, router } = await setup(health)

    await check()
    await check()

    expect(health).toHaveBeenCalledOnce()
    expect(replace).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe('maintenance')
  })

  it('survives a navigation that fails', async () => {
    const { check, replace } = await setup(() => Promise.reject(new Error('503')), '/student/home')
    replace.mockRejectedValueOnce(new Error('chunk failed'))

    await expect(check()).resolves.toBeUndefined()
  })
})
