import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { AUTH_INVALIDATED_EVENT, type refreshAccessToken } from '@/api/http'
import App from '@/App.vue'
import type { authApi } from '@/api/services'
import PublicTopNav from '@/components/layout/PublicTopNav.vue'
import AuthPage from '@/pages/public/AuthPage.vue'
import { resolveNavigation } from '@/router/guard'
import { sessionExpiredRedirect } from '@/router/redirects'
import { useAuthStore } from '@/stores/auth'
import { accountOf, deferred } from '@/test/helpers'
import { publicTestPages } from '@/test/routes'
import type { CurrentUserResponse } from '@/types/api'
import { storageKeys } from '@/utils/storage'

const mocks = vi.hoisted(() => ({ refresh: vi.fn<typeof refreshAccessToken>(), me: vi.fn<typeof authApi.me>() }))

vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  refreshAccessToken: mocks.refresh,
}))
vi.mock('@/api/services', () => ({ authApi: { me: mocks.me } }))

const mei = accountOf('Tan Mei')
const lin = accountOf('Lim Lin', { id: 2, email: 'lin@example.com' })

const VisitorPage = { components: { PublicTopNav }, template: '<PublicTopNav />' }
const LearnerPage = { template: '<textarea />' }

/** The session the browser has: every tab restores it from the same cookie. */
function browserSession(account: CurrentUserResponse | null): void {
  mocks.refresh.mockResolvedValue(account && 'token')
  if (account) mocks.me.mockResolvedValue(account)
  else mocks.me.mockRejectedValue({ response: { status: 401 } })
}

/** A tab of the app with the wiring of main.ts, opened at `path`. */
async function openTab(path: string) {
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', children: publicTestPages((page) => (page.name === 'auth' ? AuthPage : VisitorPage)) },
      { path: '/unauthorized', name: 'unauthorized', component: VisitorPage },
      { path: '/student/:page(.*)', meta: { roles: ['STUDENT'] }, component: LearnerPage },
    ],
  })
  router.beforeEach((to) => resolveNavigation(to, auth))
  const endSession = (): void => {
    const redirect = sessionExpiredRedirect(router.currentRoute.value)
    auth.clearSession()
    if (redirect) void router.replace(redirect)
  }
  window.addEventListener(AUTH_INVALIDATED_EVENT, endSession)
  onTestFinished(() => window.removeEventListener(AUTH_INVALIDATED_EVENT, endSession))

  await router.push(path)
  const wrapper = mount(App, {
    global: { plugins: [pinia, router], stubs: { IconGlyph: true, LanguageSwitcher: true } },
  })
  await flushPromises()
  mocks.refresh.mockClear()

  let announcements = 0
  return {
    auth,
    router,
    wrapper,
    at: () => router.currentRoute.value.fullPath,
    header: () => wrapper.get('.public-nav-account').text(),
    /** Another tab signs this account in, or signs out (null), and this tab hears of it. */
    async otherTabHas(account: CurrentUserResponse | null) {
      browserSession(account)
      const announcement = JSON.stringify({ userId: account?.id ?? null, at: ++announcements })
      window.localStorage.setItem(storageKeys.sessionOwner, announcement)
      auth.followOtherTabSession(announcement)
      await flushPromises()
    },
  }
}

function enterAddress(wrapper: VueWrapper, address: string, event: Event): void {
  const email = wrapper.get<HTMLInputElement>('#login-email').element
  email.value = address
  email.dispatchEvent(event)
}

function setTabHidden(hidden: boolean): void {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  browserSession(null)
})

describe('a tab that hears of a sign-in in another tab', () => {
  it('shows the account on a page for visitors, without a reload', async () => {
    const tab = await openTab('/classes/4')
    expect(tab.header()).toContain('Create account')

    await tab.otherTabHas(mei)

    expect(tab.header()).toBe('Open my home')
    expect(tab.at()).toBe('/classes/4')
  })

  it('follows a newer sign-in when the previous profile arrives after the new announcement', async () => {
    const tab = await openTab('/classes/4')
    const previous = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(previous.promise)
    await tab.otherTabHas(mei)
    await tab.otherTabHas(lin)
    expect(tab.auth.currentUser).toBeNull()
    previous.resolve(mei)
    await flushPromises()
    expect(tab.auth.currentUser).toEqual(lin)
    expect(tab.auth.signedInElsewhere).toBeNull()
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
  })

  it('opens the page a visitor’s link leads to for that account, also while the session is being restored', async () => {
    const tab = await openTab('/classes/4')
    const restoring = deferred<string>()
    mocks.refresh.mockReturnValueOnce(restoring.promise)
    await tab.otherTabHas(mei)

    // "Create account to start", still on screen.
    const opening = tab.router.push('/auth?tab=register&redirect=/student/classes/4')
    await flushPromises()
    restoring.resolve('token')
    await opening

    expect(tab.at()).toBe('/student/classes/4')
    expect(mocks.refresh).toHaveBeenCalledOnce()
  })

  it('follows a fresh sign-in by the same account after the first check went offline', async () => {
    const tab = await openTab('/classes/4')
    mocks.refresh.mockRejectedValueOnce(new Error('offline'))
    await tab.otherTabHas(mei)
    expect(tab.header()).toContain('Create account')
    expect(mocks.refresh).toHaveBeenCalledOnce()

    await tab.otherTabHas(mei)
    expect(tab.header()).toBe('Open my home')
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
  })

  it('waits in a hidden tab until it is shown, and does nothing when the sign-in has ended by then', async () => {
    const tab = await openTab('/')
    setTabHidden(true)
    await tab.otherTabHas(mei)
    await tab.otherTabHas(null)
    setTabHidden(false)
    await flushPromises()
    expect(mocks.refresh).not.toHaveBeenCalled()

    setTabHidden(true)
    await tab.otherTabHas(mei)
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(tab.header()).toContain('Create account')
    setTabHidden(false)
    await flushPromises()
    expect(tab.header()).toBe('Open my home')
  })

  it('leads on from the sign-in page to where the visitor was going', async () => {
    const tab = await openTab('/auth?redirect=/student/classes/4')
    // The browser fills in a saved address: nothing the visitor typed.
    enterAddress(tab.wrapper, mei.email, new Event('input', { bubbles: true }))

    await tab.otherTabHas(mei)

    expect(tab.at()).toBe('/student/classes/4')
  })

  it.each([false, true])('keeps typed sign-in drafts even after an initial outage (%s)', async (offline) => {
    if (offline) mocks.refresh.mockRejectedValueOnce(new Error('offline'))
    const tab = await openTab('/auth')
    enterAddress(tab.wrapper, 'lin@example.com', new InputEvent('input', { bubbles: true, inputType: 'insertText' }))

    await tab.otherTabHas(mei)
    await tab.wrapper.get('#auth-tab-register').trigger('click')
    await tab.wrapper.get('#auth-tab-signin').trigger('click')
    await flushPromises()
    expect(tab.at()).toBe('/auth')
    expect(tab.wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('lin@example.com')
    expect(mocks.refresh).not.toHaveBeenCalled()

    await tab.router.push('/')
    expect(tab.header()).toBe('Open my home')
  })

  it('returns to its page when the account whose session ended signs in again', async () => {
    browserSession(mei)
    const tab = await openTab('/student/learn')
    browserSession(null)
    window.dispatchEvent(new CustomEvent(AUTH_INVALIDATED_EVENT))
    await flushPromises()
    expect(tab.at()).toBe('/auth?redirect=/student/learn&reason=expired')

    await tab.otherTabHas(mei)

    expect(tab.at()).toBe('/student/learn')
  })

  it('keeps a new draft when a failed sign-in from another tab can be retried', async () => {
    const tab = await openTab('/auth')
    mocks.refresh.mockRejectedValueOnce(new Error('offline'))
    await tab.otherTabHas(mei)
    expect(mocks.refresh).toHaveBeenCalledOnce()

    enterAddress(tab.wrapper, lin.email, new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    await tab.wrapper.get('#auth-tab-register').trigger('click')
    await flushPromises()
    expect(tab.at()).toBe('/auth?tab=register')
    expect(mocks.refresh).toHaveBeenCalledOnce()
    await tab.wrapper.get('#auth-tab-signin').trigger('click')
    await flushPromises()
    expect(tab.wrapper.get<HTMLInputElement>('#login-email').element.value).toBe(lin.email)

    await tab.router.push('/')
    expect(tab.auth.currentUser).toEqual(mei)
  })

  it('keeps the active form while an earlier session check completes', async () => {
    const tab = await openTab('/auth')
    const restoring = deferred<string>()
    mocks.refresh.mockReturnValueOnce(restoring.promise)
    await tab.otherTabHas(mei)
    enterAddress(tab.wrapper, lin.email, new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    await tab.wrapper.get('#auth-tab-register').trigger('click')
    await flushPromises()
    restoring.resolve('token')
    await flushPromises()
    expect(tab.auth.currentUser).toEqual(mei)
    expect(tab.wrapper.get('#auth-tab-register').attributes('aria-selected')).toBe('true')
    await tab.wrapper.get('#auth-tab-signin').trigger('click')
    expect(tab.wrapper.get<HTMLInputElement>('#login-email').element.value).toBe(lin.email)
  })

  it('never turns the page of one account into another’s: it asks to sign in, and the next page follows', async () => {
    browserSession(mei)
    const tab = await openTab('/student/learn')

    await tab.otherTabHas(lin)
    setTabHidden(false)
    await flushPromises()
    expect(tab.at()).toBe('/auth?redirect=/student/learn&reason=expired')
    expect(tab.wrapper.get<HTMLInputElement>('#login-email').element.value).toBe(mei.email)
    expect(mocks.refresh).not.toHaveBeenCalled()

    await tab.router.push('/')
    expect(tab.auth.currentUser).toEqual(lin)
    expect(tab.header()).toBe('Open my home')
  })

  it('leaves a page of the same account alone, with everything on it', async () => {
    browserSession(mei)
    const tab = await openTab('/student/setup')
    await tab.wrapper.get('textarea').setValue('My goal')

    await tab.otherTabHas(mei)

    expect(tab.at()).toBe('/student/setup')
    expect(tab.wrapper.get('textarea').element.value).toBe('My goal')
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('leaves "No access" to its own sign-in, which leads back to the refused page', async () => {
    const tab = await openTab('/unauthorized?redirect=/student/classes/4/lessons/7')

    await tab.otherTabHas(mei)
    expect(tab.header()).toContain('Create account')
    await tab.router.push('/auth?redirect=/student/classes/4/lessons/7')
    await flushPromises()

    expect(tab.at()).toBe('/student/classes/4/lessons/7')
  })
})
