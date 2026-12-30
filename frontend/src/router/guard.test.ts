import { describe, expect, it, vi } from 'vitest'
import type { LocationQuery, RouteMeta } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { testRouter } from '@/test/routes'

import { type GuardAuthState, resolveNavigation } from './guard'

function route(name: string, fullPath: string, meta: RouteMeta = {}, query: LocationQuery = {}) {
  return { name, path: fullPath.split(/[?#]/, 1)[0]!, fullPath, meta, query, params: {}, hash: '' }
}

function authState(overrides: Partial<GuardAuthState> = {}): GuardAuthState {
  return {
    bootstrap: vi.fn(),
    isAuthenticated: false,
    roles: [],
    ...overrides,
  }
}

const studentHome = route('student-home', '/student/home', { roles: ['STUDENT'] })
const adminUsers = route('admin-users', '/admin/users', { roles: ['ADMIN'] })
const adminClass = route('admin-class', '/admin/content/classes/4', { roles: ['ADMIN'] })

describe('router role guard (FRAUTH11)', () => {
  it.each([
    ['/student/practice', '/student/practice/flashcards', 'STUDENT'],
    ['/Student/Practice/Revision', '/student/practice/revision', 'STUDENT'],
    ['/Student/Practice/Mistakes', '/student/practice/revision', 'STUDENT'],
    ['/student/AI/Story', '/student/ai/story', 'STUDENT'],
    ['/admin/Content/classes/4/lessons/7/Quiz', '/admin/content/classes/4/lessons/7/quiz', 'ADMIN'],
  ] as const)('opens the intended tab for %s and preserves query and fragment case', async (input, path, role) => {
    const router = await testRouter('/')
    const auth = authState({ isAuthenticated: true, roles: [role] })
    router.beforeEach((to) => resolveNavigation(to, auth))
    const suffix = '?source=LEARN&page=2#Review'
    await router.push(input + suffix)
    expect(router.currentRoute.value.fullPath).toBe(path + suffix)
    expect(auth.bootstrap).toHaveBeenCalledOnce()
  })

  it.each([
    ['mistakeId=7', 'revisionItemId=7'],
    ['mistakeId', 'revisionItemId'],
    ['mistakeId=bad', 'revisionItemId=bad'],
    ['mistakeId=7&mistakeId=8', 'revisionItemId=7&revisionItemId=8'],
    ['mistakeId=7&revisionItemId=8', 'revisionItemId=8'],
  ])('normalises a single Revision bookmark with %s and preserves its list context', async (legacy, current) => {
    const router = await testRouter('/')
    const auth = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    router.beforeEach((to) => resolveNavigation(to, auth))
    await router.push(`/student/practice/review?source=LEARN&page=2&${legacy}#Review`)
    expect(router.currentRoute.value.fullPath).toBe(`/student/practice/review?source=LEARN&page=2&${current}#Review`)
    expect(auth.bootstrap).toHaveBeenCalledOnce()
  })

  it('lets anyone open public pages after bootstrapping the session', async () => {
    const auth = authState()
    await expect(resolveNavigation(route('classes', '/classes'), auth)).resolves.toBe(true)
    expect(auth.bootstrap).toHaveBeenCalledOnce()
  })

  it('follows the sign-in of another tab with every page but the sign-in page, which decides for itself', async () => {
    const auth = authState()
    await resolveNavigation(route('classes', '/classes'), auth)
    await resolveNavigation(studentHome, auth)
    await resolveNavigation(route('auth', '/auth'), auth)
    expect(vi.mocked(auth.bootstrap).mock.calls).toEqual([[true], [true], [false]])
  })

  it('keeps public pages available and preserves a protected destination when a session cannot be checked', async () => {
    const auth = authState({ bootstrap: vi.fn().mockRejectedValue(new Error('session check unavailable')) })
    await expect(resolveNavigation(route('help', '/help'), auth)).resolves.toBe(true)
    const page = route('student-practice', '/student/practice/listening?set=3', { roles: ['STUDENT'] })
    await expect(resolveNavigation(page, auth)).resolves.toEqual({
      name: 'maintenance',
      query: { redirect: page.fullPath },
    })
  })

  it('opens the maintenance page to everyone, signed in or not, without bootstrapping auth', async () => {
    const maintenance = route('maintenance', '/maintenance')

    const guest = authState()
    await expect(resolveNavigation(maintenance, guest)).resolves.toBe(true)
    expect(guest.bootstrap).not.toHaveBeenCalled()

    const learner = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    await expect(resolveNavigation(maintenance, learner)).resolves.toBe(true)
    expect(learner.bootstrap).not.toHaveBeenCalled()
  })

  it('opens the missing page when a numeric route segment would lose precision', async () => {
    const target = { ...adminClass, params: { classId: '9007199254740993' } }
    await expect(resolveNavigation(target, authState({ isAuthenticated: true, roles: ['ADMIN'] }))).resolves.toBe(
      '/not-found',
    )
  })

  it('sends guests to sign in with a redirect back to the protected page', async () => {
    await expect(resolveNavigation(studentHome, authState())).resolves.toEqual({
      name: 'auth',
      query: { redirect: '/student/home' },
    })
  })

  it('allows a signed-in user with the required role', async () => {
    const admin = authState({ isAuthenticated: true, roles: ['ADMIN'] })
    await expect(resolveNavigation(adminUsers, admin)).resolves.toBe(true)
    await expect(resolveNavigation(adminClass, admin)).resolves.toBe(true)

    const learner = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    await expect(resolveNavigation(studentHome, learner)).resolves.toBe(true)
  })

  it('redirects a signed-in user without the role to the unauthorized page, which keeps the refused page', async () => {
    const learner = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    await expect(resolveNavigation(adminUsers, learner)).resolves.toEqual({
      name: 'unauthorized',
      query: { redirect: '/admin/users' },
    })
    await expect(resolveNavigation(adminClass, learner)).resolves.toEqual({
      name: 'unauthorized',
      query: { redirect: '/admin/content/classes/4' },
    })

    const admin = authState({ isAuthenticated: true, roles: ['ADMIN'] })
    await expect(resolveNavigation(studentHome, admin)).resolves.toEqual({
      name: 'unauthorized',
      query: { redirect: '/student/home' },
    })
  })

  it('rechecks a bookmarked join prompt without opening the lesson bundle or trusting a stale class', async () => {
    const learner = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    const prompt = (redirect: string) => route('unauthorized', '/unauthorized', {}, { redirect })
    const stale = '/student/classes/9/lessons/3?source=mail#saved'
    const canonical = '/student/classes/4/lessons/3?source=mail#saved'
    const lesson = vi.spyOn(studentClassesApi, 'lesson').mockRejectedValue({
      response: {
        status: 409,
        data: { message: 'Join this class to open its lessons.', data: { classId: 4, lessonId: 3 } },
      },
    })

    await expect(resolveNavigation(prompt(stale), learner)).resolves.toEqual({
      name: 'unauthorized',
      query: { redirect: canonical },
    })
    expect(lesson).toHaveBeenCalledExactlyOnceWith(3)
    await expect(resolveNavigation(prompt(canonical), learner)).resolves.toBe(true)
    await expect(resolveNavigation(prompt(canonical), learner, 'student-class-lesson')).resolves.toBe(true)
    expect(lesson).toHaveBeenCalledTimes(2)
    lesson.mockRejectedValueOnce(new Error('offline'))
    await expect(resolveNavigation(prompt(stale), learner)).resolves.toBe(stale)
  })

  it('sends a signed-in user away from the auth pages to their role home', async () => {
    const learner = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    await expect(resolveNavigation(route('auth', '/auth'), learner)).resolves.toBe('/student/home')

    const admin = authState({ isAuthenticated: true, roles: ['ADMIN'] })
    await expect(resolveNavigation(route('auth', '/auth'), admin)).resolves.toBe('/admin/dashboard')
  })

  it('sends a signed-in user from the sign-in page on to a page of their role it was going to', async () => {
    // E.g. a tab left on "Your session ended" is reloaded after signing in in another tab.
    const signInTo = (redirect: string) =>
      route('auth', `/auth?redirect=${encodeURIComponent(redirect)}`, {}, { redirect, reason: 'expired' })
    const learner = authState({ isAuthenticated: true, roles: ['STUDENT'] })
    await expect(resolveNavigation(signInTo('/student/classes/7'), learner)).resolves.toBe('/student/classes/7')

    // A page of another role, an outside address or a sign-in page itself leads home instead.
    await expect(resolveNavigation(signInTo('/admin/users'), learner)).resolves.toBe('/student/home')
    await expect(resolveNavigation(signInTo('//evil.example/student/home'), learner)).resolves.toBe('/student/home')
    await expect(resolveNavigation(signInTo('/auth'), learner)).resolves.toBe('/student/home')
  })

  it('opens an e-mailed reset or invite link, and the form that sends one, to a signed-in user too', async () => {
    const admin = authState({ isAuthenticated: true, roles: ['ADMIN'] })
    await expect(resolveNavigation(route('forgot-password', '/forgot-password'), admin)).resolves.toBe(true)
    await expect(resolveNavigation(route('reset-password', '/reset-password?token=t'), admin)).resolves.toBe(true)
  })
})
