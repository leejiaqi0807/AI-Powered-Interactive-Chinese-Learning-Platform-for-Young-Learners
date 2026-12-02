import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { RouteMeta, Router } from 'vue-router'

import { deferred } from '@/test/helpers'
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

  const lesson = { name: 'student-learn', ...route('/student/learn?unit=2#path', { roles: ['STUDENT'] }) }

  function setup(health: () => Promise<HealthStatusResponse>, initial = lesson) {
    const currentRoute = ref(initial)
    const replace = vi.fn(async (to: { name: string }) => {
      currentRoute.value = { name: to.name, ...route('/maintenance') }
    })
    const router = { currentRoute, replace } as unknown as Pick<Router, 'currentRoute' | 'replace'>
    return { check: createMaintenanceCheck(router, health), replace, currentRoute }
  }

  it('stays on the page when the health check answers UP (the 503 was about one feature)', async () => {
    const health = vi.fn().mockResolvedValue(UP)
    const { check, replace } = setup(health)

    await check()

    expect(health).toHaveBeenCalledOnce()
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([
    ['does not answer', () => Promise.reject(new Error('503'))],
    ['answers DOWN', () => Promise.resolve<HealthStatusResponse>({ status: 'DOWN', ai: 'AVAILABLE' })],
  ])('opens the maintenance page when the health check %s', async (_case, answer) => {
    const { check, replace } = setup(vi.fn(answer))

    await check()

    expect(replace).toHaveBeenCalledExactlyOnceWith({
      name: 'maintenance',
      query: { reason: 'outage', redirect: lesson.fullPath },
    })
  })

  it('does not retain the private query of a public account link', async () => {
    const { check, replace } = setup(vi.fn().mockRejectedValue(new Error('503')), {
      name: 'reset-password',
      ...route('/reset-password?token=example'),
    })
    await check()
    expect(replace).toHaveBeenCalledExactlyOnceWith({ name: 'maintenance', query: undefined })
  })

  it('ignores an earlier visit’s result and checks failures on the new page independently', async () => {
    const previous = deferred<HealthStatusResponse>()
    const next = deferred<HealthStatusResponse>()
    const health = vi.fn().mockReturnValueOnce(previous.promise).mockReturnValueOnce(next.promise)
    const { check, replace, currentRoute } = setup(health)
    const first = check()
    currentRoute.value = { name: 'student-practice', ...route('/student/practice', { roles: ['STUDENT'] }) }
    const second = check()
    expect(health).toHaveBeenCalledTimes(2)
    previous.reject(new Error('503'))
    await first
    expect(replace).not.toHaveBeenCalled()
    next.reject(new Error('503'))
    await second
    expect(replace).toHaveBeenCalledExactlyOnceWith({
      name: 'maintenance',
      query: { reason: 'outage', redirect: '/student/practice' },
    })
  })

  it('shares one health check between requests that fail together, and checks again later', async () => {
    const answer = deferred<HealthStatusResponse>()
    const health = vi.fn().mockReturnValueOnce(answer.promise).mockResolvedValue(UP)
    const { check, replace } = setup(health)

    const first = check()
    const second = check()
    expect(health).toHaveBeenCalledOnce()
    answer.resolve(UP)
    await Promise.all([first, second])

    await check()
    expect(health).toHaveBeenCalledTimes(2)
    expect(replace).not.toHaveBeenCalled()
  })

  it('does nothing on the maintenance page itself, so it cannot loop', async () => {
    const health = vi.fn().mockRejectedValue(new Error('503'))
    const { check, replace } = setup(health, { name: 'maintenance', ...route('/maintenance') })

    await check()

    expect(health).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('opens the maintenance page once, then leaves it alone while it is shown', async () => {
    const health = vi.fn().mockRejectedValue(new Error('503'))
    const { check, replace } = setup(health)

    await check()
    await check()

    expect(health).toHaveBeenCalledOnce()
    expect(replace).toHaveBeenCalledOnce()
  })

  it('survives a navigation that fails', async () => {
    const currentRoute = ref(lesson)
    const replace = vi.fn().mockRejectedValue(new Error('chunk failed'))
    const router = { currentRoute, replace } as unknown as Pick<Router, 'currentRoute' | 'replace'>
    const check = createMaintenanceCheck(router, () => Promise.reject(new Error('503')))

    await expect(check()).resolves.toBeUndefined()
  })
})
