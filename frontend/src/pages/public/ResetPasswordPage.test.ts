import { CanceledError } from 'axios'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { authApi as accountAuthApi } from '@/api/services'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, deferred } from '@/test/helpers'

const { auth, route, router, authApi } = vi.hoisted(() => ({
  authApi: {
    checkResetLink: vi.fn<typeof accountAuthApi.checkResetLink>(),
    checkAdminInvite: vi.fn<typeof accountAuthApi.checkAdminInvite>(),
    acceptAdminInvite: vi.fn<typeof accountAuthApi.acceptAdminInvite>(),
    resetPassword: vi.fn<typeof accountAuthApi.resetPassword>(),
  },
  router: {
    replace: vi.fn(),
    push: vi.fn(),
    currentRoute: { value: { meta: {} as { roles?: string[] } } },
  },
  route: { query: {} as Record<string, string> },
  auth: {
    clearSessionInAllTabs: vi.fn(),
    logout: vi.fn(),
    currentUser: null as { email: string } | null,
    activeRole: null as 'STUDENT' | null,
  },
}))

vi.mock('vue-router', async () => ({
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => route,
  useRouter: () => router,
}))

vi.mock('@/api/services', () => ({ authApi }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

import ResetPasswordPage from './ResetPasswordPage.vue'

const PASSWORD = 'New-spark-2026'
const INVALID_RESET_LINK = apiStatusError(400, 'Reset token is invalid or has already been used.')

function validResetLink(): void {
  route.query = { token: 'reset-token' }
  authApi.checkResetLink.mockResolvedValue({ email: 'mei@example.com' })
}

async function mountPage(): Promise<VueWrapper> {
  const wrapper = mount(ResetPasswordPage, {
    global: { stubs: { AppBrand: true, IconGlyph: true, LanguageSwitcher: true } },
  })
  await flushPromises()
  return wrapper
}

async function choosePassword(wrapper: VueWrapper, confirm = PASSWORD): Promise<void> {
  await wrapper.get('#reset-password').setValue(PASSWORD)
  await wrapper.get('#reset-confirm').setValue(confirm)
}

async function submitForm(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  router.replace.mockResolvedValue(undefined)
  router.push.mockResolvedValue(undefined)
  router.currentRoute.value.meta = {}
  route.query = {}
  setAccessToken(null)
  auth.currentUser = null
  auth.activeRole = null
})

describe('ResetPasswordPage password reset (FRAUTH05)', () => {
  it('checks the link, names the account and takes the token out of the address bar', async () => {
    validResetLink()

    const wrapper = await mountPage()

    expect(authApi.checkResetLink).toHaveBeenCalledWith('reset-token')
    expect(router.replace).toHaveBeenCalledWith({ name: 'reset-password', query: {} })
    expect(wrapper.get('[data-testid="link-email"]').text()).toBe('For mei@example.com')
    expect(wrapper.find('#link-signout-notice').exists()).toBe(false)
  })

  it.each(['aborted', 'failed'])('removes secrets if the route replacement is %s', async (outcome) => {
    const { state } = history
    const original = location.href
    onTestFinished(() => history.replaceState(state, '', original))
    validResetLink()
    const url = '/reset-password?token=reset-token&from=mail&token=repeated&invite=#password'
    history.replaceState({ position: 7, current: url }, '', url)
    if (outcome === 'failed') router.replace.mockRejectedValueOnce(new Error('Navigation failed'))
    else router.replace.mockResolvedValueOnce({ type: 4 })

    await mountPage()

    expect(location.search).toBe('?from=mail')
    expect(history.state).toEqual({ position: 7, current: '/reset-password?from=mail#password' })
    expect(authApi.checkResetLink).toHaveBeenCalledExactlyOnceWith('reset-token')
  })

  it('leaves a newer address alone when earlier token removal fails late', async () => {
    const { state } = history
    const original = location.href
    onTestFinished(() => history.replaceState(state, '', original))
    validResetLink()
    const pending = deferred()
    history.replaceState(null, '', '/reset-password?token=reset-token')
    router.replace.mockReturnValueOnce(pending.promise)
    await mountPage()
    history.replaceState(null, '', '/reset-password?token=new-link')
    pending.reject(new Error('Navigation failed'))
    await flushPromises()
    expect(location.search).toBe('?token=new-link')
  })

  it('lets both new-password fields show what is typed', async () => {
    validResetLink()
    const wrapper = await mountPage()

    for (const id of ['reset-password', 'reset-confirm']) {
      await wrapper.get(`#${id} + button`).trigger('click')
      expect(wrapper.get(`#${id}`).attributes('type'), id).toBe('text')
    }
  })

  it('enables the button only once the passwords are valid and match', async () => {
    validResetLink()
    const wrapper = await mountPage()
    const button = () => wrapper.get('button[type="submit"]')
    expect(button().attributes('disabled')).toBeDefined()

    await choosePassword(wrapper, 'Different-2026')
    expect(button().attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('.auth-checks li.is-met')).toHaveLength(1)
    expect(wrapper.get('#reset-readiness').attributes('aria-live')).toBe('polite')
    expect(wrapper.findAll('#reset-readiness .sr-only').map((status) => status.text())).toEqual([
      '— Met',
      '— Not yet met',
    ])

    await wrapper.get('#reset-confirm').setValue(PASSWORD)
    expect(button().attributes('disabled')).toBeUndefined()
    expect(wrapper.findAll('.auth-checks li.is-met')).toHaveLength(2)
    expect(wrapper.findAll('#reset-readiness .sr-only').map((status) => status.text())).toEqual(['— Met', '— Met'])
  })

  it.each([
    ['ASCII characters', 'x'.repeat(80)],
    ['Chinese characters', '学'.repeat(25)],
  ])('explains the UTF-8 byte limit for %s and keeps the button off', async (_label, password) => {
    validResetLink()
    const wrapper = await mountPage()

    await wrapper.get('#reset-password').setValue(password)
    await wrapper.get('#reset-confirm').setValue(password)

    expect(wrapper.get('#reset-password-error').text()).toBe(
      'Use a shorter password. The limit is 72 bytes. Accented letters, Chinese characters and emoji take more than one byte.',
    )
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  })

  it('resets the password and opens sign in with the "password updated" notice', async () => {
    validResetLink()
    authApi.resetPassword.mockResolvedValue(undefined)
    const wrapper = await mountPage()

    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(authApi.resetPassword).toHaveBeenCalledWith({
      token: 'reset-token',
      password: PASSWORD,
      confirmPassword: PASSWORD,
    })
    expect(router.push).toHaveBeenCalledWith({ name: 'auth', query: { reset: 'done' } })
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(auth.logout).not.toHaveBeenCalled()
  })

  it('retries only navigation once the server accepted the password', async () => {
    validResetLink()
    router.push.mockRejectedValueOnce(new Error('page unavailable'))
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await submitForm(wrapper)
    expect(wrapper.find('#reset-password').exists()).toBe(false)
    expect(wrapper.find('#reset-confirm').exists()).toBe(false)
    expect(wrapper.get('h1').text()).toContain('Password updated.')
    expect(wrapper.find('[data-testid="link-recheck"]').exists()).toBe(false)
    await wrapper.get('[data-testid="link-completed-signin"]').trigger('click')
    await flushPromises()
    expect(authApi.resetPassword).toHaveBeenCalledOnce()
    expect(router.push).toHaveBeenCalledTimes(2)
    expect(router.push).toHaveBeenLastCalledWith({ name: 'auth', query: { reset: 'done' } })
  })

  it('ends this browser session when the reset account is the one signed in here', async () => {
    // The server already signed the reset account out everywhere: only the session in this browser is left.
    auth.currentUser = { email: 'Mei@Example.com' }
    validResetLink()
    authApi.resetPassword.mockResolvedValue(undefined)
    const wrapper = await mountPage()
    expect(wrapper.get('#link-signout-notice').text()).toContain('signs you out on all devices')
    expect(wrapper.get('button[type=submit]').attributes('aria-describedby')).toBe('link-signout-notice')

    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(auth.clearSessionInAllTabs).toHaveBeenCalledTimes(1)
    expect(auth.logout).not.toHaveBeenCalled()
    expect(auth.clearSessionInAllTabs).toHaveBeenCalledBefore(router.push)
    expect(router.push).toHaveBeenCalledWith({ name: 'auth', query: { reset: 'done' } })
  })

  it('signs out another account signed in here, so sign in opens with the "password updated" notice', async () => {
    // Signed in, that account would be sent from the sign-in page to its own home, without the notice.
    auth.currentUser = { email: 'admin@example.com' }
    validResetLink()
    authApi.resetPassword.mockResolvedValue(undefined)
    auth.logout.mockResolvedValue(true)
    const wrapper = await mountPage()
    expect(wrapper.get('#link-signout-notice').text()).toContain('signs it out of this browser')
    expect(auth.logout).not.toHaveBeenCalled()

    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(auth.logout).toHaveBeenCalledTimes(1)
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(auth.logout).toHaveBeenCalledBefore(router.push)
    expect(router.push).toHaveBeenCalledWith({ name: 'auth', query: { reset: 'done' } })
  })

  it.each(['reset', 'invite'])('can sign in after an unconfirmed %s without using the link again', async (kind) => {
    validResetLink()
    const write = kind === 'reset' ? authApi.resetPassword : authApi.acceptAdminInvite
    if (kind === 'invite') {
      route.query = { invite: 'invite-token' }
      authApi.checkAdminInvite.mockResolvedValue({ email: 'mei@example.com' })
    }
    auth.currentUser = { email: 'another@example.com' }
    auth.logout.mockResolvedValue(true)
    write.mockRejectedValue({ request: {} })
    const wrapper = await mountPage()
    if (kind === 'invite') await wrapper.get('#invite-full-name').setValue('Mei Tan')
    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(wrapper.get('[role="alert"]').text()).toContain('mei@example.com')
    expect(wrapper.find('form').exists()).toBe(false)
    expect(auth.logout).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="link-unconfirmed-signin"]').trigger('click')
    await flushPromises()
    expect(auth.logout).toHaveBeenCalledOnce()
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(router.push).toHaveBeenCalledWith({ name: 'auth' })
    expect(write).toHaveBeenCalledOnce()
  })

  it('can retry opening sign in when navigation failed after signing out of another account', async () => {
    validResetLink()
    authApi.resetPassword.mockRejectedValueOnce({ request: {} })
    auth.currentUser = { email: 'another@example.com' }
    auth.logout.mockImplementationOnce(async () => {
      setAccessToken(null)
      auth.currentUser = null
      return true
    })
    setAccessToken('other-session')
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await submitForm(wrapper)
    router.push.mockRejectedValueOnce(new Error('Page download failed'))

    const signIn = wrapper.get('[data-testid="link-unconfirmed-signin"]')
    await signIn.trigger('click')
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toBe('Something went wrong')
    await signIn.trigger('click')
    await flushPromises()
    expect(router.push).toHaveBeenCalledTimes(2)
    expect(authApi.resetPassword).toHaveBeenCalledOnce()
    expect(auth.logout).toHaveBeenCalledOnce()
  })

  it('rechecks an unconfirmed link without writing and allows a retry only after it is valid again', async () => {
    validResetLink()
    authApi.resetPassword.mockRejectedValueOnce({ response: { status: 503 } }).mockResolvedValueOnce(undefined)
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await submitForm(wrapper)
    await wrapper.get('[data-testid="link-recheck"]').trigger('click')
    await flushPromises()
    expect(authApi.checkResetLink).toHaveBeenCalledTimes(2)
    expect(authApi.resetPassword).toHaveBeenCalledOnce()
    expect(wrapper.get<HTMLInputElement>('#reset-password').element.value).toBe(PASSWORD)
    await submitForm(wrapper)
    expect(authApi.resetPassword).toHaveBeenCalledTimes(2)
    expect(router.push).toHaveBeenCalledWith({ name: 'auth', query: { reset: 'done' } })
  })

  it.each(['during submission', 'during recheck'])(
    'requires fresh password input if the session changes %s after a missing receipt',
    async (when) => {
      validResetLink()
      const write = deferred<void>()
      authApi.resetPassword.mockReturnValueOnce(write.promise)
      const wrapper = await mountPage()
      await choosePassword(wrapper)
      await wrapper.get('form').trigger('submit')
      if (when === 'during submission') setAccessToken('new-session')
      write.reject({ request: {} })
      await flushPromises()

      const recheck = deferred<{ email: string }>()
      authApi.checkResetLink.mockReturnValueOnce(recheck.promise)
      await wrapper.get('[data-testid="link-recheck"]').trigger('click')
      if (when === 'during recheck') setAccessToken('new-session')
      recheck.resolve({ email: 'mei@example.com' })
      await flushPromises()
      expect(wrapper.get<HTMLInputElement>('#reset-password').element.value).toBe('')
      expect(wrapper.get<HTMLInputElement>('#reset-confirm').element.value).toBe('')
      expect(authApi.resetPassword).toHaveBeenCalledOnce()
      expect(auth.logout).not.toHaveBeenCalled()
      expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
      expect(router.push).not.toHaveBeenCalled()
    },
  )

  it.each(['reset', 'invite'])(
    'keeps the sign-in option after an unconfirmed %s and a failed status check',
    async (kind) => {
      const invite = kind === 'invite'
      route.query = invite ? { invite: 'invite-token' } : { token: 'reset-token' }
      const check = invite ? authApi.checkAdminInvite : authApi.checkResetLink
      const write = invite ? authApi.acceptAdminInvite : authApi.resetPassword
      check.mockResolvedValueOnce({ email: 'mei@example.com' }).mockRejectedValueOnce({ response: { status: 503 } })
      write.mockRejectedValueOnce({ request: {} })
      auth.currentUser = { email: 'another@example.com' }
      auth.logout.mockResolvedValue(true)
      const wrapper = await mountPage()
      if (invite) await wrapper.get('#invite-full-name').setValue('Mei Tan')
      await choosePassword(wrapper)
      await submitForm(wrapper)
      await wrapper.get('[data-testid="link-recheck"]').trigger('click')
      await flushPromises()

      expect(wrapper.text()).toContain('mei@example.com')
      expect(wrapper.find('form').exists()).toBe(false)
      expect(wrapper.find('[data-testid="link-recheck"]').exists()).toBe(true)
      await wrapper.get('[data-testid="link-unconfirmed-signin"]').trigger('click')
      await flushPromises()
      expect(auth.logout).toHaveBeenCalledOnce()
      expect(router.push).toHaveBeenCalledWith({ name: 'auth' })
      expect(write).toHaveBeenCalledOnce()
      expect(check).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    'Reset token is invalid or has already been used.',
    'Reset token has already been used.',
    'Reset token has expired. Please request a new one.',
  ])('offers a replacement if a checked link stops working during submission (%s)', async (message) => {
    validResetLink()
    authApi.resetPassword.mockRejectedValue(apiStatusError(400, message))
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).toContain('Request a new link')
    expect(wrapper.find('[data-testid="link-unconfirmed-signin"]').exists()).toBe(false)
    expect(auth.logout).not.toHaveBeenCalled()
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
  })

  it('keeps the session and the form, and says why, when the server refuses the new password', async () => {
    auth.currentUser = { email: 'admin@example.com' }
    validResetLink()
    authApi.resetPassword.mockRejectedValue(apiStatusError(400, 'Confirm password does not match.'))
    const wrapper = await mountPage()

    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(wrapper.get('form .callout.is-danger[role="alert"]').text()).toBe('Confirm password does not match.')
    expect(auth.logout).not.toHaveBeenCalled()
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('preserves a session opened while the reset request was in flight, even on CanceledError', async () => {
    validResetLink()
    authApi.resetPassword.mockImplementationOnce(async () => {
      setAccessToken('later-session')
      auth.currentUser = { email: 'another@example.com' }
      throw new CanceledError('The sign-in session has ended.')
    })
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(authApi.resetPassword).toHaveBeenCalledOnce()
    expect(wrapper.find('.callout.is-danger[role="alert"]').exists()).toBe(false)
    expect(auth.logout).not.toHaveBeenCalled()
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('keeps another account signed in when the visitor leaves before the reset finishes', async () => {
    validResetLink()
    auth.currentUser = { email: 'another@example.com' }
    const result = deferred<void>()
    authApi.resetPassword.mockReturnValueOnce(result.promise)
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await wrapper.get('form').trigger('submit')
    wrapper.unmount()
    result.resolve()
    await flushPromises()

    expect(auth.logout).not.toHaveBeenCalled()
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('preserves a newer session when the reset resolves after a session change without CanceledError', async () => {
    validResetLink()
    const result = deferred<void>()
    auth.currentUser = { email: 'mei@example.com' }
    authApi.resetPassword.mockReturnValueOnce(result.promise)
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await wrapper.get('form').trigger('submit')

    setAccessToken('later-session')
    result.resolve()
    await flushPromises()

    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(auth.logout).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('redirects away from a protected route if same-account reset finishes after leaving the page', async () => {
    validResetLink()
    auth.currentUser = { email: 'mei@example.com' }
    const result = deferred<void>()
    authApi.resetPassword.mockReturnValueOnce(result.promise)
    const wrapper = await mountPage()
    await choosePassword(wrapper)
    await wrapper.get('form').trigger('submit')
    router.replace.mockClear()
    router.currentRoute.value.meta = { roles: ['STUDENT'] }
    wrapper.unmount()

    result.resolve()
    await flushPromises()

    expect(auth.clearSessionInAllTabs).toHaveBeenCalledOnce()
    expect(router.replace).toHaveBeenCalledExactlyOnceWith({ name: 'auth', query: { reset: 'done' } })
  })

  it('offers a new link when the link was used or expired', async () => {
    route.query = { token: 'old-token' }
    authApi.checkResetLink.mockRejectedValue(INVALID_RESET_LINK)

    const wrapper = await mountPage()

    expect(wrapper.get('h1').text()).toBe('This reset link no longer works')
    expect(wrapper.get('[data-testid="link-invalid"]').text()).toBe(
      'The link was already used, replaced by a newer one, or is more than 60 minutes old.',
    )
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).toContain('Request a new link')
    // A deactivated account gets no new link: support is the way on.
    const contact = wrapper.get('[data-testid="link-contact"]')
    expect(contact.text()).toBe('Need more help? Contact us')
    expect(contact.get('a').attributes('href')).toBe('/help#contact')
  })

  it('says why the link no longer works in the language the visitor switches to', async () => {
    route.query = { token: 'old-token' }
    authApi.checkResetLink.mockRejectedValue(INVALID_RESET_LINK)
    const wrapper = await mountPage()

    i18n.global.locale.value = 'ms'
    await flushPromises()

    expect(wrapper.get('[data-testid="link-invalid"]').text()).toBe(
      'Pautan ini telah digunakan, digantikan dengan pautan baharu, atau berusia lebih daripada 60 minit.',
    )
  })

  it('does not call the server without a token', async () => {
    const wrapper = await mountPage()

    expect(authApi.checkResetLink).not.toHaveBeenCalled()
    // A reload lost the token, not the link: asking for a new one is not the first thing to do.
    expect(wrapper.get('h1').text()).toBe('Reset your password')
    expect(wrapper.get('[data-testid="link-invalid"]').text()).toContain('Open the reset link from your email')
    expect(wrapper.get('a[href="/forgot-password"]').classes()).toContain('btn-secondary')
  })

  it('leads someone who is signed in back to Account, since the sign-in page is closed to them', async () => {
    auth.activeRole = 'STUDENT'
    const back = (await mountPage()).get('.auth-text-link')
    expect(back.text()).toBe('Open Account')
    expect(back.attributes('href')).toBe('/student/account')
  })
})

describe('ResetPasswordPage admin invite (FRADM01)', () => {
  beforeEach(() => {
    route.query = { invite: 'invite-token' }
    const invite = { email: 'admin@example.com' }
    authApi.checkAdminInvite.mockResolvedValue(invite)
    authApi.acceptAdminInvite.mockResolvedValue(invite)
  })

  it.each([
    ['the connection fails', { request: {} }],
    ['the server is busy', { response: { status: 503, data: {} } }],
  ])('does not call a link dead when %s while checking it, and checks again on request', async (_case, failure) => {
    authApi.checkAdminInvite.mockRejectedValueOnce(failure).mockResolvedValueOnce({ email: 'admin@example.com' })

    const wrapper = await mountPage()

    expect(wrapper.get('h1').text()).toBe('We couldn’t check your link')
    expect(wrapper.text()).not.toContain('Ask an admin to send a new invite.')
    await wrapper.get('[data-testid="link-retry"]').trigger('click')
    await flushPromises()

    expect(authApi.checkAdminInvite).toHaveBeenCalledTimes(2)
    expect(wrapper.get('h1').text()).toBe('Set up your admin account')
  })

  it('clears the name and both passwords when an unconfirmed invite is reopened in another session', async () => {
    authApi.acceptAdminInvite.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountPage()
    await wrapper.get('#invite-full-name').setValue('Mei Tan')
    await choosePassword(wrapper)
    await submitForm(wrapper)

    setAccessToken('new-session')
    await wrapper.get('[data-testid="link-recheck"]').trigger('click')
    await flushPromises()
    for (const selector of ['#invite-full-name', '#reset-password', '#reset-confirm']) {
      expect(wrapper.get<HTMLInputElement>(selector).element.value).toBe('')
    }
    expect(authApi.acceptAdminInvite).toHaveBeenCalledOnce()
    expect(auth.logout).not.toHaveBeenCalled()
  })

  it('removes the accepted password and retries only navigation after an invite', async () => {
    router.push.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()
    await wrapper.get('#invite-full-name').setValue('Mei Tan')
    await choosePassword(wrapper)
    await wrapper.get('#reset-password + button').trigger('click')
    await submitForm(wrapper)
    expect(wrapper.find('#reset-password').exists()).toBe(false)
    expect(wrapper.find('#reset-confirm').exists()).toBe(false)
    expect(wrapper.get('h1').text()).toContain('Admin account ready.')
    expect(wrapper.find('[data-testid="link-recheck"]').exists()).toBe(false)
    await wrapper.get('[data-testid="link-completed-signin"]').trigger('click')
    await flushPromises()
    expect(authApi.acceptAdminInvite).toHaveBeenCalledOnce()
    expect(router.push).toHaveBeenCalledTimes(2)
    expect(router.push).toHaveBeenLastCalledWith({ name: 'auth', query: { invite: 'done' } })
  })

  it('creates the admin account with a name and password, then opens sign in', async () => {
    const wrapper = await mountPage()
    expect(authApi.checkAdminInvite).toHaveBeenCalledWith('invite-token')
    expect(router.replace).toHaveBeenCalledWith({ name: 'reset-password', query: { kind: 'invite' } })
    expect(wrapper.get('h1').text()).toBe('Set up your admin account')

    await choosePassword(wrapper)
    await submitForm(wrapper)
    expect(wrapper.get('#invite-name-error').text()).toBe('Enter a display name or nickname.')
    expect(wrapper.get('#invite-full-name').attributes('aria-invalid')).toBe('true')
    expect(authApi.acceptAdminInvite).not.toHaveBeenCalled()
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('#invite-name-error').text()).toBe('Masukkan nama paparan atau nama samaran.')
    i18n.global.locale.value = 'en'

    await wrapper.get('#invite-full-name').setValue('\u200B\uFE0F')
    expect(wrapper.get('#invite-full-name').attributes('aria-invalid')).toBe('true')
    await wrapper.get('#invite-full-name').setValue('  Aisyah\u200B\tRahman ')
    // The message goes as soon as there is a name.
    expect(wrapper.find('#invite-name-error').exists()).toBe(false)
    expect(wrapper.get('#invite-full-name').attributes('aria-invalid')).toBe('false')
    await submitForm(wrapper)

    expect(authApi.acceptAdminInvite).toHaveBeenCalledWith({
      token: 'invite-token',
      fullName: 'Aisyah Rahman',
      password: PASSWORD,
      confirmPassword: PASSWORD,
      preferredLanguage: 'en',
    })
    expect(router.push).toHaveBeenCalledWith({ name: 'auth', query: { invite: 'done' } })
    expect(auth.logout).not.toHaveBeenCalled()
  })

  it('sends an invitee who reloads the page back to the invitation, not to a password reset', async () => {
    route.query = { kind: 'invite' }
    const wrapper = await mountPage()
    expect(authApi.checkAdminInvite).not.toHaveBeenCalled()
    expect(wrapper.get('h1').text()).toBe('Set up your admin account')
    expect(wrapper.get('[data-testid="link-invalid"]').text()).toContain('Open the link in your invitation email again')
    expect(wrapper.find('a[href="/forgot-password"]').exists()).toBe(false)
  })

  it('signs out another account signed in here before the new admin signs in', async () => {
    auth.currentUser = { email: 'student@example.com' }
    auth.logout.mockResolvedValue(true)
    const wrapper = await mountPage()
    expect(wrapper.get('#link-signout-notice').text()).toContain('signs it out of this browser')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('#link-signout-notice').text()).toContain('akaun lain')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('#link-signout-notice').text()).toContain('此浏览器将退出该账号')
    expect(auth.logout).not.toHaveBeenCalled()

    await wrapper.get('#invite-full-name').setValue('Aisyah Rahman')
    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(auth.logout).toHaveBeenCalledTimes(1)
    expect(auth.logout).toHaveBeenCalledBefore(router.push)
    expect(router.push).toHaveBeenCalledWith({ name: 'auth', query: { invite: 'done' } })
  })

  it('gives the new admin account the language of the page, as a sign-up does', async () => {
    i18n.global.locale.value = 'ms'
    const wrapper = await mountPage()

    await wrapper.get('#invite-full-name').setValue('Aisyah Rahman')
    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(authApi.acceptAdminInvite).toHaveBeenCalledWith(expect.objectContaining({ preferredLanguage: 'ms' }))
  })

  it('closes the password form if an invite is withdrawn after the initial check', async () => {
    const message = 'This invite link is invalid or has expired. Ask an admin to send a new one.'
    authApi.acceptAdminInvite.mockRejectedValue(apiStatusError(400, message))
    const wrapper = await mountPage()
    await wrapper.get('#invite-full-name').setValue('Mei Tan')
    await choosePassword(wrapper)
    await submitForm(wrapper)

    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.get('[data-testid="link-invalid"]').text()).toContain('Ask an admin')
    expect(wrapper.text()).not.toContain('Request a new link')
    expect(auth.logout).not.toHaveBeenCalled()
  })

  it('explains when the invited email was registered in the meantime', async () => {
    authApi.checkAdminInvite.mockRejectedValue(apiStatusError(400, 'Email is already registered.'))
    const wrapper = await mountPage()
    // No new invite can be sent to this address, so the page names the ways out instead of "ask for a new invite".
    expect(wrapper.get('[data-testid="link-invalid"]').text()).toContain('Ask the admin to invite another address')
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it('explains an expired invite without offering a password reset', async () => {
    authApi.checkAdminInvite.mockRejectedValue({ response: { status: 400, data: {} } })

    const wrapper = await mountPage()

    expect(wrapper.get('h1').text()).toBe('This invite link no longer works')
    expect(wrapper.get('[data-testid="link-invalid"]').text()).toContain('Ask an admin to send a new invite.')
    expect(wrapper.text()).not.toContain('Request a new link')
  })
})
