import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import type { accountOpsApi } from '@/api/ops'
import type { authApi } from '@/api/services'
import type { UserRole } from '@/types/api'
import { setAccessToken } from '@/api/http'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, deferred } from '@/test/helpers'

const mocks = vi.hoisted(() => ({
  confirmEmail: vi.fn<typeof authApi.confirmEmail>(),
  confirmSignup: vi.fn<typeof authApi.confirmSignupEmail>(),
  resend: vi.fn<typeof accountOpsApi.resendEmailConfirmation>(),
  clearSessionInAllTabs: vi.fn(),
  hasLiveSession: vi.fn(),
  logout: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  currentRoute: { value: { meta: {} as { roles?: UserRole[] } } },
  route: { query: {} as Record<string, string> },
}))

vi.mock('vue-router', async () => ({
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => mocks.route,
  useRouter: () => ({ push: mocks.push, replace: mocks.replace, currentRoute: mocks.currentRoute }),
}))

vi.mock('@/api/services', () => ({
  authApi: { confirmEmail: mocks.confirmEmail, confirmSignupEmail: mocks.confirmSignup },
}))
vi.mock('@/api/ops', () => ({ accountOpsApi: { resendEmailConfirmation: mocks.resend } }))

const authStore = reactive({
  activeRole: null as UserRole | null,
  isAuthenticated: false,
  currentUser: null as { email: string } | null,
  clearSessionInAllTabs: mocks.clearSessionInAllTabs,
  hasLiveSession: mocks.hasLiveSession,
  logout: mocks.logout,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => authStore }))

import ConfirmEmailPage from './ConfirmEmailPage.vue'

async function mountPage(): Promise<VueWrapper> {
  const wrapper = mount(ConfirmEmailPage, { global: { stubs: { IconGlyph: true } } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  mocks.clearSessionInAllTabs.mockImplementation(() => {
    authStore.isAuthenticated = false
    authStore.activeRole = null
  })
  mocks.logout.mockImplementation(async () => {
    authStore.isAuthenticated = false
    authStore.activeRole = null
    return true
  })
  mocks.replace.mockResolvedValue(undefined)
  mocks.push.mockResolvedValue(undefined)
  mocks.currentRoute.value.meta = {}
  setAccessToken(null)
  authStore.activeRole = null
  authStore.isAuthenticated = false
  authStore.currentUser = null
  mocks.route.query = {}
})

describe('ConfirmEmailPage (FRAUTH08)', () => {
  it('confirms the new address once, signs this browser out and links to sign in', async () => {
    mocks.route.query = { token: 'confirm-token' }
    authStore.activeRole = 'STUDENT'
    authStore.isAuthenticated = true
    // The server ended the changed account's sessions: this browser's no longer refreshes.
    mocks.hasLiveSession.mockResolvedValue(false)
    mocks.confirmEmail.mockResolvedValue({ email: 'new@example.com' })

    const wrapper = await mountPage()

    expect(mocks.confirmEmail).toHaveBeenCalledOnce()
    expect(mocks.confirmEmail).toHaveBeenCalledWith('confirm-token')
    // The token leaves the address bar.
    expect(mocks.replace).toHaveBeenCalledWith({ name: 'confirm-email', query: {} })
    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain(
      'Your email address is now new@example.com.',
    )
    expect(mocks.clearSessionInAllTabs).toHaveBeenCalledOnce()
    expect(wrapper.get('a').attributes('href')).toBe(JSON.stringify({ name: 'auth', query: { email: 'changed' } }))
  })

  it('keeps another account signed in when the confirmed link belongs to a different account', async () => {
    mocks.route.query = { token: 'confirm-token' }
    authStore.activeRole = 'ADMIN'
    authStore.isAuthenticated = true
    const check = deferred<boolean>()
    mocks.hasLiveSession.mockReturnValue(check.promise)
    mocks.confirmEmail.mockResolvedValue({ email: 'new@example.com' })

    const wrapper = await mountPage()
    // Confirmation stays on checking until the session check completes.
    expect(wrapper.find('[data-testid="confirm-email-done"]').exists()).toBe(false)

    check.resolve(true)
    await flushPromises()

    expect(mocks.hasLiveSession).toHaveBeenCalledOnce()
    expect(mocks.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('new@example.com')
    expect(wrapper.get('a').attributes('href')).toBe('/admin/dashboard')
    expect(wrapper.get('[data-testid="confirm-email-switch-account"]').text()).toBe('Sign out and go to sign in')
  })

  it('does not call the changed account another one once it has signed in again in another tab', async () => {
    mocks.route.query = { token: 'confirm-token' }
    mocks.confirmEmail.mockResolvedValue({ email: 'new@example.com' })
    const wrapper = await mountPage()

    authStore.currentUser = { email: 'new@example.com' }
    authStore.activeRole = 'STUDENT'
    authStore.isAuthenticated = true
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('Your email address is now')
    expect(wrapper.find('[data-testid="confirm-email-switch-account"]').exists()).toBe(false)
    expect(wrapper.get('a').attributes('href')).toBe('/student/home')
    expect(wrapper.text()).not.toContain('sign in with the new address')
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('你已使用新邮箱登录')

    i18n.global.locale.value = 'en'
    authStore.currentUser = null
    authStore.activeRole = null
    authStore.isAuthenticated = false
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('sign in with the new address')
    expect(wrapper.get('a').attributes('href')).toBe(JSON.stringify({ name: 'auth', query: { email: 'changed' } }))
  })

  it('shows the server reason and the Account page for a signed-in user when the link fails', async () => {
    mocks.route.query = { token: 'used-token' }
    authStore.activeRole = 'ADMIN'
    authStore.isAuthenticated = true
    mocks.confirmEmail.mockRejectedValue(apiStatusError(400, 'This link was already used.'))

    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="confirm-email-error"]').text()).toBe('This link was already used.')
    expect(wrapper.get('a').attributes('href')).toBe('/admin/account')
    expect(mocks.clearSessionInAllTabs).not.toHaveBeenCalled()
  })

  it('keeps the confirmed address and clears the unconfirmed session only when the visitor chooses Sign in', async () => {
    mocks.route.query = { token: 'confirm-token' }
    authStore.activeRole = 'STUDENT'
    authStore.isAuthenticated = true
    mocks.confirmEmail.mockResolvedValue({ email: 'new@example.com' })
    mocks.hasLiveSession.mockRejectedValue(new Error('offline'))

    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('new@example.com')
    expect(mocks.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(wrapper.find('a').exists()).toBe(false)

    expect(wrapper.get('[data-testid="confirm-email-sign-in"]').text()).toBe('Sign out and go to sign in')
    await wrapper.get('[data-testid="confirm-email-sign-in"]').trigger('click')
    await flushPromises()
    expect(mocks.logout).toHaveBeenCalledOnce()
    expect(mocks.push).toHaveBeenCalledWith({ name: 'auth', query: { email: 'changed' } })
  })

  it('keeps a new login when the original session check finishes later', async () => {
    const check = deferred<boolean>()
    mocks.route.query = { token: 'confirm-token' }
    authStore.isAuthenticated = true
    mocks.confirmEmail.mockResolvedValue({ email: 'new@example.com' })
    mocks.hasLiveSession.mockReturnValue(check.promise)
    await mountPage()

    setAccessToken('new-login')
    check.resolve(false)
    await flushPromises()
    expect(mocks.clearSessionInAllTabs).not.toHaveBeenCalled()
  })

  it('does not call the server without a token', async () => {
    const wrapper = await mountPage()

    expect(mocks.confirmEmail).not.toHaveBeenCalled()
    // The page takes the token out of its address: a reload after a successful change comes back like this.
    expect(wrapper.get('h1').text()).toBe('Confirm your new email')
    expect(wrapper.text()).toContain('If your email has already changed, sign in with your new address.')
    expect(wrapper.get('[data-testid="confirm-email-error"]').text()).toContain('Open the confirmation link')
    expect(wrapper.get('a').attributes('href')).toBe('/auth')

    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="confirm-email-error"]').text()).toBe('请打开我们发送到你新邮箱的确认链接。')
  })

  it('confirms a new account’s address without signing anyone out', async () => {
    mocks.route.query = { token: 'signup-token', kind: 'signup' }
    authStore.currentUser = { email: 'new@example.com' }
    authStore.isAuthenticated = true
    authStore.activeRole = 'STUDENT'
    mocks.hasLiveSession.mockResolvedValue(false)
    mocks.confirmSignup.mockResolvedValue({ email: 'new@example.com' })

    const wrapper = await mountPage()

    expect(mocks.confirmSignup).toHaveBeenCalledWith('signup-token')
    expect(mocks.confirmEmail).not.toHaveBeenCalled()
    expect(mocks.replace).toHaveBeenCalledWith({ name: 'confirm-email', query: { kind: 'signup' } })
    expect(wrapper.get('h1').text()).toBe('Email confirmed')
    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('new@example.com is confirmed')
    expect(wrapper.get('a').attributes('href')).toBe('/student/home')
    expect(wrapper.find('[data-testid="confirm-email-switch-account"]').exists()).toBe(false)
    expect(mocks.hasLiveSession).not.toHaveBeenCalled()
    expect(mocks.clearSessionInAllTabs).not.toHaveBeenCalled()
  })

  it('keeps both choices clear when a signup link belongs to a different learner', async () => {
    mocks.route.query = { token: 'signup-token', kind: 'signup' }
    authStore.currentUser = { email: 'current@example.com' }
    authStore.isAuthenticated = true
    authStore.activeRole = 'STUDENT'
    mocks.confirmSignup.mockResolvedValue({ email: 'new@example.com' })
    const wrapper = await mountPage()
    const message = wrapper.get('[data-testid="confirm-email-done"]')
    expect(message.text()).toContain('signed in to another account')
    expect(message.text()).toContain('new@example.com')
    expect(wrapper.get('a').text()).toBe('Open my home')
    expect(wrapper.get('a').attributes('href')).toBe('/student/home')
    expect(mocks.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(mocks.logout).not.toHaveBeenCalled()
    const change = wrapper.get('[data-testid="confirm-email-switch-account"]')
    expect(change.text()).toBe('Sign out and go to sign in')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(message.text()).toContain('akaun lain')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(message.text()).toContain('另一个账号')
    expect(change.text()).toBe('退出当前账号并前往登录')
    await change.trigger('click')
    await flushPromises()
    expect(mocks.logout).toHaveBeenCalledOnce()
    expect(mocks.push).toHaveBeenCalledWith('/auth')
  })

  it('sends a signed-out student whose sign-up link failed to sign in', async () => {
    mocks.route.query = { token: 'old-token', kind: 'signup' }
    mocks.confirmSignup.mockRejectedValue(apiStatusError(400, 'This confirmation link has expired.'))

    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="confirm-email-error"]').text()).toContain('expired')
    expect(wrapper.text()).toContain(
      'Sign in and open Home. If your email still needs confirmation, request a new link there.',
    )
    expect(wrapper.get('a').attributes('href')).toBe('/auth')
    expect(wrapper.find('[data-testid="confirm-email-send"]').exists()).toBe(false)
  })

  describe('for a signed-in learner whose sign-up link failed', () => {
    const SEND = '[data-testid="confirm-email-send"]'
    const sent = { email: 'mei@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true }

    beforeEach(() => {
      mocks.route.query = { token: 'old-token', kind: 'signup' }
      authStore.currentUser = { email: 'mei@example.com' }
      authStore.activeRole = 'STUDENT'
      authStore.isAuthenticated = true
      mocks.confirmSignup.mockRejectedValue(
        apiStatusError(400, 'This confirmation link is invalid or has already been used.'),
      )
    })

    it('sends a new link from this page, since Home comes only after the plan setup', async () => {
      mocks.resend
        .mockRejectedValueOnce(
          apiStatusError(429, 'We just sent a link. Please wait a minute before asking for another one.'),
        )
        .mockResolvedValueOnce(sent)
      const wrapper = await mountPage()
      expect(wrapper.text()).toContain('You can request a new link for the account signed in here.')
      expect(wrapper.get('a').attributes('href')).toBe('/student/home')

      await wrapper.get(SEND).trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="confirm-email-send-error"]').text()).toContain('Please wait a minute')

      await wrapper.get(SEND).trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="confirm-email-send-error"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="confirm-email-sent"]').text()).toBe(
        'A new confirmation link was requested for mei@example.com.',
      )
    })

    it('stops offering a new link when delivery turns out to be paused', async () => {
      mocks.resend.mockResolvedValue({ ...sent, deliveryAvailable: false, linkOpen: false })
      const wrapper = await mountPage()
      await wrapper.get(SEND).trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-testid="confirm-email-sent"]').text()).toContain('currently unavailable')
      expect(wrapper.find(SEND).exists()).toBe(false)
      expect(wrapper.text()).not.toContain('new link')
    })

    it('says so when that address turns out to be confirmed already', async () => {
      mocks.resend.mockRejectedValue(apiStatusError(400, 'Your email address is already confirmed.'))
      const wrapper = await mountPage()

      await wrapper.get(SEND).trigger('click')
      await flushPromises()

      expect(wrapper.get('h1').text()).toBe('Email confirmed')
      expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('mei@example.com is confirmed')
      expect(wrapper.get('a').attributes('href')).toBe('/student/home')
    })

    it('clears a previous link request when a different student signs in', async () => {
      mocks.resend.mockResolvedValueOnce(sent)
      const wrapper = await mountPage()
      await wrapper.get(SEND).trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('mei@example.com')

      authStore.currentUser = { email: 'lin@example.com' }
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).not.toContain('mei@example.com')
      expect(wrapper.get(SEND).attributes('disabled')).toBeUndefined()
    })

    it('keeps the answer to the account that asked', async () => {
      const answer = deferred<typeof sent>()
      mocks.resend.mockReturnValueOnce(answer.promise)
      const wrapper = await mountPage()
      await wrapper.get(SEND).trigger('click')

      setAccessToken('another-account')
      answer.resolve(sent)
      await flushPromises()

      expect(wrapper.find('[data-testid="confirm-email-sent"]').exists()).toBe(false)
      expect(wrapper.get(SEND).attributes('disabled')).toBeUndefined()
    })
  })

  it.each(['signup', 'change'])(
    'offers sign-in after an unconfirmed %s link and keeps that outcome if a retry is refused',
    async (kind) => {
      mocks.route.query = { token: 'own-link', kind }
      const submit = kind === 'signup' ? mocks.confirmSignup : mocks.confirmEmail
      submit.mockRejectedValueOnce({ request: {} }).mockRejectedValueOnce({ response: { status: 400 } })
      const wrapper = await mountPage()

      expect(wrapper.get('[data-testid="confirm-email-error"]').text()).toContain('couldn’t confirm')
      expect(wrapper.get('a').attributes('href')).toBe('/auth')
      expect(submit).toHaveBeenCalledTimes(1)
      await wrapper.get('[data-testid="confirm-email-retry"]').trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-testid="confirm-email-error"]').text()).toContain('couldn’t confirm')
      expect(wrapper.get('a').attributes('href')).toBe('/auth')
      expect(wrapper.find('[data-testid="confirm-email-retry"]').exists()).toBe(false)
    },
  )

  it('does not retry a single-use link while signing out after a lost response', async () => {
    mocks.route.query = { token: 'retry-token' }
    authStore.isAuthenticated = true
    const logout = deferred<boolean>()
    mocks.logout.mockReturnValueOnce(logout.promise)
    mocks.confirmEmail.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountPage()
    const retry = wrapper.get<HTMLButtonElement>('[data-testid="confirm-email-retry"]').element
    wrapper.get<HTMLButtonElement>('[data-testid="confirm-email-switch-account"]').element.click()
    retry.click()
    await flushPromises()
    expect(retry.disabled).toBe(true)
    expect(mocks.confirmEmail).toHaveBeenCalledOnce()
    logout.resolve(false)
    await flushPromises()
    expect(retry.disabled).toBe(false)
  })

  it('offers a retry for transient errors without losing the stripped token', async () => {
    mocks.route.query = { token: 'retry-token' }
    mocks.confirmEmail
      .mockRejectedValueOnce({ response: { status: 503, data: {} } })
      .mockResolvedValueOnce({ email: 'new@example.com' })

    const wrapper = await mountPage()
    await wrapper.get('[data-testid="confirm-email-retry"]').trigger('click')
    await flushPromises()

    expect(mocks.confirmEmail).toHaveBeenCalledTimes(2)
    expect(mocks.confirmEmail).toHaveBeenLastCalledWith('retry-token')
    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('new@example.com')
  })

  it('ignores rapid double-clicks on Retry so the single-use token is not sent twice', async () => {
    mocks.route.query = { token: 'retry-once-token' }
    const retryRequest = deferred<{ email: string }>()
    mocks.confirmEmail
      .mockRejectedValueOnce({ response: { status: 503, data: {} } })
      .mockReturnValueOnce(retryRequest.promise)

    const wrapper = await mountPage()
    const retry = wrapper.get<HTMLButtonElement>('[data-testid="confirm-email-retry"]').element
    retry.click()
    retry.click()
    retryRequest.resolve({ email: 'new@example.com' })
    await flushPromises()

    expect(mocks.confirmEmail).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="confirm-email-done"]').text()).toContain('new@example.com')
  })

  it('signs out a signed-in admin before opening sign-in on a failed signup confirmation link', async () => {
    mocks.route.query = { token: 'old-token', kind: 'signup' }
    authStore.isAuthenticated = true
    authStore.activeRole = 'ADMIN'
    mocks.confirmSignup.mockRejectedValue(apiStatusError(400, 'Link expired.'))

    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Sign in and open Home.')
    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.get('[data-testid="confirm-email-switch-account"]').text()).toBe('Sign out and go to sign in')
    await wrapper.get('[data-testid="confirm-email-switch-account"]').trigger('click')
    await flushPromises()
    expect(mocks.logout).toHaveBeenCalledOnce()
    expect(mocks.push).toHaveBeenCalledWith('/auth')
  })

  it('redirects away from a protected route if email confirmation clears the session after leaving the page', async () => {
    const check = deferred<boolean>()
    mocks.route.query = { token: 'confirm-token' }
    authStore.isAuthenticated = true
    authStore.activeRole = 'STUDENT'
    mocks.confirmEmail.mockResolvedValue({ email: 'new@example.com' })
    mocks.hasLiveSession.mockReturnValue(check.promise)

    const wrapper = await mountPage()
    mocks.replace.mockClear()
    mocks.currentRoute.value.meta = { roles: ['STUDENT'] }
    wrapper.unmount()

    check.resolve(false)
    await flushPromises()

    expect(mocks.clearSessionInAllTabs).toHaveBeenCalledOnce()
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({ name: 'auth', query: { email: 'changed' } })
  })
})
