import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { CanceledError } from 'axios'

import { setAccessToken } from '@/api/http'
import type { authApi } from '@/api/services'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, deferred } from '@/test/helpers'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import { storageKeys } from '@/utils/storage'
import type { UserRole } from '@/types/api'

const { router, registerStudent } = vi.hoisted(() => ({
  registerStudent: vi.fn<typeof authApi.registerStudent>(),
  /** `enter` is the navigation after sign-in, which replaces this page in the history. */
  router: { replace: vi.fn(), enter: vi.fn() },
}))

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => route,
  useRouter: () => router,
}))

vi.mock('@/api/services', () => ({ authApi: { registerStudent } }))

vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

const auth = reactive({
  login: vi.fn(),
  bootstrap: vi.fn(),
  isRestoringSession: () => false,
  loading: false,
  isAuthenticated: false,
  currentUser: null as { id?: number; email: string } | null,
  roles: [] as UserRole[],
  endedSessionEmail: null as string | null,
  endedAccountId: null as number | null,
  pendingSignIn: null as { userId: number } | null,
  get signedInElsewhere() {
    return this.pendingSignIn?.userId ?? null
  },
})
const route = reactive({
  path: '/auth',
  query: {} as Record<string, string>,
})

import AuthPage from './AuthPage.vue'

const PASSWORD = 'Spark-pass-2026'
const REGISTER_SUBMIT = '[data-testid="register-submit"]'
const EMAIL_TAKEN = apiStatusError(400, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED)
/** How the server refuses a deactivated account whose password was right (AccountGuards). */
const DEACTIVATED = apiStatusError(403, SERVER_MESSAGE.ACCOUNT_UNAVAILABLE)

function mountPage(attachTo?: HTMLElement): VueWrapper {
  return mount(AuthPage, {
    attachTo,
    global: { stubs: { AppBrand: true, IconGlyph: true, LanguageSwitcher: true } },
  })
}

/** The pause after too many wrong passwords. */
const lockout = (retryAfter?: string) =>
  apiError(429, {
    data: { message: SERVER_MESSAGE.TOO_MANY_PASSWORDS },
    ...(retryAfter && { headers: { 'retry-after': retryAfter } }),
  })

function apiError(status: number, extra: Record<string, unknown> = {}) {
  return { response: { status, data: {}, ...extra } }
}

async function signIn(wrapper: VueWrapper, password = PASSWORD): Promise<void> {
  await wrapper.get('#login-email').setValue(' Mei@Example.com ')
  await wrapper.get('#login-password').setValue(password)
  await wrapper.get('#auth-panel-signin form').trigger('submit')
  await flushPromises()
}

async function fillRegistration(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('#register-full-name').setValue('  Tan Mei  ')
  await wrapper.get('#register-email').setValue('Mei@Example.com')
  await wrapper.get('#register-password').setValue(PASSWORD)
  await wrapper.get('#register-confirm-password').setValue(PASSWORD)
  await wrapper.get('[data-testid="register-consent"]').setValue(true)
}

/** The sign-in succeeds for an account of `role`. */
function signsInAs(role: UserRole): void {
  auth.login.mockImplementation(async () => {
    auth.roles = [role]
    auth.isAuthenticated = true
  })
}

async function submitRegistration(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('#auth-panel-register form').trigger('submit')
  await flushPromises()
}

async function startRegistration() {
  const registration = deferred<{ email: string }>()
  registerStudent.mockReturnValue(registration.promise)
  const wrapper = mountPage()
  await fillRegistration(wrapper)
  await submitRegistration(wrapper)
  return { wrapper, registration }
}

beforeEach(() => {
  auth.bootstrap.mockResolvedValue(undefined)
  router.replace.mockImplementation(
    async (to: string | { name?: string; path?: string; query?: Record<string, string> }) => {
      if (typeof to === 'string' || to.name) return router.enter(to)
      if (to?.path) route.path = to.path
      route.query = { ...(to?.query ?? {}) }
    },
  )
  setAccessToken(null)
  auth.loading = false
  auth.isAuthenticated = false
  auth.currentUser = null
  auth.roles = []
  auth.endedSessionEmail = null
  auth.endedAccountId = null
  auth.pendingSignIn = null
  route.path = '/auth'
  route.query = {}
})

describe('AuthPage sign in (FRAUTH03)', () => {
  it.each(['insertText', 'insertReplacementText'])(
    'follows another tab’s sign-in unless the visitor has typed something meanwhile (%s)',
    async (inputType) => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      const restoring = deferred<void>()
      auth.bootstrap.mockReturnValueOnce(restoring.promise)
      const wrapper = mountPage()
      auth.pendingSignIn = { userId: 7 }
      await flushPromises()
      expect(auth.bootstrap).toHaveBeenCalledOnce()

      const email = wrapper.get<HTMLInputElement>('#login-email').element
      email.value = 'mei@example.com'
      email.dispatchEvent(new InputEvent('input', { inputType, bubbles: true }))
      auth.roles = ['STUDENT']
      auth.isAuthenticated = true
      restoring.resolve()
      await flushPromises()
      // insertReplacementText is a password manager: what it fills in is there again next time.
      if (inputType === 'insertText') expect(router.enter).not.toHaveBeenCalled()
      else expect(router.enter).toHaveBeenCalledExactlyOnceWith('/student/home')
    },
  )

  it.each([7, 8])(
    'only follows a restored sign-in for the offered account after expiration (restored: %s)',
    async (id) => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      route.query = { reason: 'expired' }
      auth.endedSessionEmail = 'mei@example.com'
      auth.endedAccountId = 7
      auth.pendingSignIn = { userId: 7 }
      auth.bootstrap.mockImplementationOnce(async () => {
        auth.currentUser = { id, email: id === 7 ? 'mei@example.com' : 'other@example.com' }
        auth.roles = ['STUDENT']
        auth.isAuthenticated = true
      })
      mountPage()
      await flushPromises()
      expect(auth.bootstrap).toHaveBeenCalledOnce()
      expect(router.enter).toHaveBeenCalledTimes(id === 7 ? 1 : 0)
    },
  )

  it('shows one visible heading and two greeting tiles with pinyin and meaning', () => {
    const wrapper = mountPage()

    expect(wrapper.findAll('h1')).toHaveLength(1)
    expect(wrapper.get('h1').text()).toBe('Welcome back')
    expect(wrapper.get('h1').classes()).not.toContain('sr-only')
    expect(wrapper.findAll('.auth-word-tile').map((tile) => tile.text())).toEqual(['你', '好'])
    expect(wrapper.get('.auth-word-gloss').text()).toBe('nǐ hǎo · hello')
  })

  it('moves between the sign-in and create-account tabs with the arrow keys', async () => {
    const wrapper = mountPage(document.body)
    const tablist = wrapper.get('[role="tablist"]')
    const signInPanel = wrapper.get('[role="tabpanel"][aria-labelledby="auth-tab-signin"]')
    const registerPanel = wrapper.get('[role="tabpanel"][aria-labelledby="auth-tab-register"]')

    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get('#auth-tab-register').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('#auth-tab-register').attributes('tabindex')).toBe('0')
    expect(registerPanel.isVisible()).toBe(true)
    expect(registerPanel.get('form').attributes('role')).toBeUndefined()
    expect(signInPanel.isVisible()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('#auth-tab-register').element)

    await tablist.trigger('keydown', { key: 'Home' })
    expect(wrapper.get('#auth-tab-signin').attributes('aria-selected')).toBe('true')
    expect(signInPanel.isVisible()).toBe(true)
    expect(registerPanel.isVisible()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('#auth-tab-signin').element)
  })

  it('leaves tab navigation to an active input method', async () => {
    const wrapper = mountPage()
    await wrapper.get('[role="tablist"]').trigger('keydown', { key: 'ArrowRight', isComposing: true })
    expect(wrapper.get('#auth-tab-signin').attributes('aria-selected')).toBe('true')
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('only retries navigation without a login while the original session is active', async () => {
    signsInAs('STUDENT')
    router.enter.mockRejectedValue(new Error('Chunk load failed'))
    const wrapper = mountPage()
    await signIn(wrapper)
    await signIn(wrapper)
    expect(auth.login).toHaveBeenCalledOnce()
    expect(router.enter).toHaveBeenCalledTimes(2)
    setAccessToken('another-session')
    await signIn(wrapper)
    expect(auth.login).toHaveBeenCalledTimes(2)
  })

  it('ignores a navigation rejection belonging to a previous session', async () => {
    signsInAs('STUDENT')
    const navigation = deferred<void>()
    router.enter.mockReturnValueOnce(navigation.promise)
    const wrapper = mountPage()
    await signIn(wrapper)
    setAccessToken('another-session')
    navigation.reject(new Error('Chunk load failed'))
    await flushPromises()
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(false)
  })

  it('keeps the password when the page after sign-in cannot be opened', async () => {
    signsInAs('STUDENT')
    router.enter.mockRejectedValueOnce(new Error('Chunk load failed'))
    const wrapper = mountPage()
    await signIn(wrapper)

    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(true)
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe(PASSWORD)
  })

  it('identifies missing sign-in fields in order and clears local feedback as they are corrected', async () => {
    const wrapper = mountPage(document.body)
    await wrapper.get('#auth-panel-signin form').trigger('submit')
    expect(document.activeElement).toBe(wrapper.get('#login-email').element)
    expect(wrapper.get('#login-email').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-testid="auth-error"]').text()).toBe('Enter a valid email address.')

    await wrapper.get('#login-email').setValue('mei@example.com')
    expect(wrapper.get('[data-testid="auth-error"]').text()).toBe('Enter a password.')
    await wrapper.get('#login-password').setValue(PASSWORD)
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(false)
    expect(auth.login).not.toHaveBeenCalled()
  })

  it('shows and hides the password with the eye button, which keeps one name', async () => {
    const wrapper = mountPage()
    const toggle = wrapper.get('#login-password + button')
    expect(wrapper.get('#login-password').attributes('type')).toBe('password')
    expect(toggle.attributes('aria-label')).toBe('Show password')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe('login-password')

    await toggle.trigger('click')

    expect(wrapper.get('#login-password').attributes('type')).toBe('text')
    expect(toggle.attributes('aria-label')).toBe('Show password')
    expect(toggle.attributes('aria-pressed')).toBe('true')
  })

  it.each(['mei@school', '"mei..li@school"@localhost'])('accepts the stored account address %s', async (email) => {
    signsInAs('STUDENT')
    const wrapper = mountPage()
    await wrapper.get('#login-email').setValue(email)
    await wrapper.get('#login-password').setValue(PASSWORD)
    await wrapper.get('#auth-panel-signin form').trigger('submit')
    await flushPromises()
    expect(auth.login).toHaveBeenCalledWith(email, PASSWORD, false)
    expect(router.enter).toHaveBeenCalledWith('/student/home')
  })

  it('signs in with the trimmed lower-case email, "Keep me signed in" off by default, then opens the role home', async () => {
    signsInAs('ADMIN')
    const wrapper = mountPage()
    expect(wrapper.get<HTMLInputElement>('[data-testid="keep-signed-in"]').element.checked).toBe(false)

    await signIn(wrapper)

    expect(auth.login).toHaveBeenCalledWith('mei@example.com', PASSWORD, false)
    // Learners and admins sign in on the same page; each lands on their own home.
    expect(router.enter).toHaveBeenCalledWith('/admin/dashboard')
  })

  it('returns to a safe redirect after signing in, and passes a ticked "Keep me signed in"', async () => {
    route.query = { redirect: '/student/ai' }
    signsInAs('STUDENT')
    const wrapper = mountPage()
    await wrapper.get('[data-testid="keep-signed-in"]').setValue(true)

    await signIn(wrapper)

    expect(auth.login).toHaveBeenCalledWith('mei@example.com', PASSWORD, true)
    expect(router.enter).toHaveBeenCalledWith('/student/ai')
  })

  it.each([
    // "Create account to start" on a public class page carries a redirect to the learner's class page; an admin switches to Sign in there.
    ['/student/classes/7', 'ADMIN', '/admin/dashboard'],
    // The session of an admin ended on a shared computer; a learner signs in next.
    ['/admin/users', 'STUDENT', '/student/home'],
  ] as const)(
    'opens the role home, not the no-access page, when the redirect %s is no page for a %s',
    async (redirect, role, home) => {
      route.query = { redirect }
      signsInAs(role)
      const wrapper = mountPage()

      await signIn(wrapper)

      expect(router.enter).toHaveBeenCalledWith(home)
    },
  )

  it('does not show an error or navigate for a superseded sign-in', async () => {
    auth.login.mockRejectedValue(new CanceledError('The sign-in session has ended.'))
    const wrapper = mountPage()
    await signIn(wrapper)
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(false)
    expect(router.enter).not.toHaveBeenCalled()
  })

  it('rejects a password beyond the encoded byte limit before sending it', async () => {
    const wrapper = mountPage(document.body)
    await signIn(wrapper, '密'.repeat(25))
    expect(auth.login).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="auth-error"]').text()).toContain('The email or password is incorrect.')
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('')
    expect(document.activeElement).toBe(wrapper.get('#login-password').element)
  })

  it('says the email or password is incorrect, without saying which, and waits in the emptied password field', async () => {
    auth.login.mockRejectedValue(apiError(401))
    const wrapper = mountPage(document.body)

    await signIn(wrapper)

    expect(wrapper.get('[data-testid="auth-error"]').text()).toBe(
      'The email or password is incorrect. Try again or reset your password.',
    )
    expect(wrapper.get('#login-email').attributes('aria-describedby')).toBe('login-error')
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('Mei@Example.com')
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('')
    expect(document.activeElement).toBe(wrapper.get('#login-password').element)
    expect(router.enter).not.toHaveBeenCalled()
  })

  it('pauses sign-in for the minutes the server gives in Retry-After, keeping the ways out open', async () => {
    auth.login.mockRejectedValue(lockout('540'))
    const wrapper = mountPage()

    await signIn(wrapper)

    const locked = wrapper.get('[data-testid="auth-locked"]')
    expect(locked.text()).toBe('Too many failed attempts. Try again in 9 minutes or reset your password.')
    expect(locked.attributes('role')).toBe('alert')
    const button = wrapper.get('[data-testid="login-submit"]')
    expect(button.text()).toBe('Sign in')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-describedby')).toBe('login-locked')
    // Forgot password and Create account still work.
    expect(wrapper.get('a.auth-text-link').text()).toBe('Forgot password?')
    expect(wrapper.get('#auth-tab-register').attributes('disabled')).toBeUndefined()

    // Another address may be tried.
    await wrapper.get('#login-email').setValue('other@example.com')
    expect(wrapper.find('[data-testid="auth-locked"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
  })

  it('says that a request limit refused the sign-in, not failed attempts, and keeps the password', async () => {
    auth.login.mockRejectedValue(
      apiError(429, {
        data: { message: 'You are doing that too often. Please wait a moment and try again.' },
        headers: { 'retry-after': '540' },
      }),
    )
    const wrapper = mountPage()
    await signIn(wrapper)

    expect(wrapper.find('[data-testid="auth-locked"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="auth-error"]').text()).toBe('You are doing that too often. Try again in 9 min.')
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).not.toBe('')
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps a sign-in pause, and the typed address, after a look at Create account', async () => {
    auth.login.mockRejectedValue(lockout('540'))
    const wrapper = mountPage()
    await signIn(wrapper)

    await wrapper.get('#auth-tab-register').trigger('click')
    await wrapper.get('#auth-tab-signin').trigger('click')

    expect(wrapper.get('[data-testid="auth-locked"]').text()).toContain('Try again in 9 minutes')
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('Mei@Example.com')
  })

  it('drops the last sign-in error when the visitor looks at Create account', async () => {
    auth.login.mockRejectedValue(apiError(401))
    const wrapper = mountPage()
    await signIn(wrapper)
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(true)

    await wrapper.get('#auth-tab-register').trigger('click')
    await wrapper.get('#auth-tab-signin').trigger('click')

    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(false)
  })

  it.each([
    ['without Retry-After', lockout(), 'Try again in 15 minutes'],
    ['with a pause under a minute', lockout('45'), 'Try again in 1 minute or'],
  ])('names the pause %s', async (_scenario, error, message) => {
    auth.login.mockRejectedValue(error)
    const wrapper = mountPage()

    await signIn(wrapper)

    expect(wrapper.get('[data-testid="auth-locked"]').text()).toContain(message)
  })

  it('counts down visible minutes and opens sign-in at the exact Retry-After deadline', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    auth.login.mockRejectedValue(lockout('65'))
    const wrapper = mountPage()

    await signIn(wrapper)
    expect(wrapper.get('[data-testid="auth-locked"]').text()).toContain('Try again in 2 minutes')

    vi.advanceTimersByTime(5_000)
    await flushPromises()
    expect(wrapper.get('[data-testid="auth-locked"]').text()).toContain('Try again in 1 minute or')
    vi.advanceTimersByTime(59_999)
    await flushPromises()
    expect(wrapper.find('[data-testid="auth-locked"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeDefined()
    vi.advanceTimersByTime(1)
    await flushPromises()

    expect(wrapper.find('[data-testid="auth-locked"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
  })

  it.each([
    ['auth-locked', lockout()],
    ['auth-deactivated', DEACTIVATED],
  ])('keeps an earlier address’s refusal off the new address (%s)', async (banner, failure) => {
    const attempt = deferred<void>()
    auth.login.mockReturnValueOnce(attempt.promise)
    const wrapper = mountPage()
    await signIn(wrapper)

    await wrapper.get('#login-email').setValue('other@example.com')
    await wrapper.get('#login-password').setValue('New-password')
    attempt.reject(failure)
    await flushPromises()

    expect(wrapper.find(`[data-testid="${banner}"]`).exists()).toBe(false)
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('New-password')
  })

  it('keeps focus on the control the visitor chose while waiting for a sign-in error', async () => {
    const pending = deferred<void>()
    auth.login.mockReturnValue(pending.promise)
    const wrapper = mountPage(document.body)
    await signIn(wrapper)
    const keep = wrapper.get<HTMLInputElement>('[data-testid="keep-signed-in"]')
    keep.element.focus()
    pending.reject(apiError(503))
    await flushPromises()
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(true)
    expect(document.activeElement).toBe(keep.element)
  })

  it('announces a delayed registration error without interrupting navigation elsewhere in the form', async () => {
    route.query = { tab: 'register' }
    const pending = deferred<never>()
    registerStudent.mockReturnValue(pending.promise)
    const wrapper = mountPage(document.body)
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    const name = wrapper.get<HTMLInputElement>('#register-full-name')
    name.element.focus()
    pending.reject(EMAIL_TAKEN)
    await flushPromises()
    expect(wrapper.find('[data-testid="register-summary"]').exists()).toBe(true)
    expect(document.activeElement).toBe(name.element)
  })

  it('says a deactivated account cannot sign in, links to the Help page form and keeps Sign in off for that address', async () => {
    auth.login.mockRejectedValue(DEACTIVATED)
    const wrapper = mountPage(document.body)

    await signIn(wrapper)

    const banner = wrapper.get('[data-testid="auth-deactivated"]')
    expect(banner.attributes('role')).toBe('alert')
    expect(banner.text().replace(/\s+/g, ' ')).toBe(
      'This account has been deactivated, so you can’t sign in. If you think this is a mistake, contact us.',
    )
    const contact = wrapper.get('[data-testid="auth-deactivated-contact"]')
    expect(contact.text()).toBe('contact us')
    // The Help page's Contact us form, which works without signing in.
    expect(contact.attributes('href')).toBe('/help#contact')
    const button = wrapper.get('[data-testid="login-submit"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-describedby')).toBe('login-deactivated')
    expect(wrapper.get('#login-email').attributes('aria-describedby')).toBe('login-deactivated')
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('')
    // Another address is the way on, so the cursor waits there.
    expect(document.activeElement).toBe(wrapper.get('#login-email').element)

    await wrapper.get('#auth-panel-signin form').trigger('submit')
    expect(auth.login).toHaveBeenCalledOnce()

    await wrapper.get('#login-email').setValue('other@example.com')
    expect(wrapper.find('[data-testid="auth-deactivated"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
  })

  it('says the deactivated account in the language the visitor switches to', async () => {
    auth.login.mockRejectedValue(DEACTIVATED)
    const wrapper = mountPage()
    await signIn(wrapper)

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()

    expect(wrapper.get('[data-testid="auth-deactivated"]').text().replace(/\s+/g, '')).toBe(
      '此账号已被停用，无法登录。如果你认为这是个错误，请联系我们。',
    )
  })

  it('shows another refusal (403) as it comes, without blocking Sign in', async () => {
    auth.login.mockRejectedValue(apiError(403))
    const wrapper = mountPage()

    await signIn(wrapper)

    expect(wrapper.find('[data-testid="auth-deactivated"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="auth-error"]').text()).toBe('You do not have permission to do that.')
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
  })

  it.each([
    ['reset', 'done', 'Password updated. Sign in with your new password.'],
    ['email', 'changed', 'Email address changed. Sign in with your new address.'],
    ['invite', 'done', 'Admin account ready. Sign in with your email and new password.'],
  ])('shows the ?%s=%s notice in one line', async (key, value, message) => {
    route.query = { [key]: value }
    const wrapper = mountPage()

    const notice = wrapper.get('[data-testid="auth-notice"]')
    expect(notice.text()).toBe(message)
    expect(notice.classes()).toContain('is-success')
  })

  it('shows no notice without a reason', () => {
    route.query = { redirect: '/student/ai' }

    expect(mountPage().find('[data-testid="auth-notice"]').exists()).toBe(false)
  })

  it('tells a user whose session ended to sign in again, then returns them to the page they were on', async () => {
    route.query = { redirect: '/student/ai', reason: 'expired' }
    signsInAs('STUDENT')
    const wrapper = mountPage()

    const notice = wrapper.get('[data-testid="auth-notice"]')
    expect(notice.text()).toBe('Your session ended. Sign in to continue — we’ll take you straight back.')
    expect(notice.attributes('role')).toBe('status')
    // Information, not a success message.
    expect(notice.classes()).not.toContain('is-success')

    await signIn(wrapper)

    expect(router.enter).toHaveBeenCalledWith('/student/ai')
  })

  it('starts with the address of the account whose session ended', () => {
    route.query = { redirect: '/student/ai', reason: 'expired' }
    auth.endedSessionEmail = 'amira.hassan@example.com'

    expect(mountPage().get<HTMLInputElement>('#login-email').element.value).toBe('amira.hassan@example.com')
  })

  it.each<Record<string, string>>([{}, { reset: 'done' }, { invite: 'done' }])(
    'starts with an empty form otherwise (%o)',
    (query) => {
      route.query = query
      auth.endedSessionEmail = 'amira.hassan@example.com'

      const wrapper = mountPage()

      expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('')
      expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('')
    },
  )

  it('drops the session notice, but not the way back, when the visitor moves to Create account', async () => {
    route.query = { redirect: '/student/ai', reason: 'expired' }
    const wrapper = mountPage()

    await wrapper.get('#auth-tab-register').trigger('click')
    await flushPromises()

    expect(router.replace).toHaveBeenLastCalledWith({
      path: '/auth',
      query: { redirect: '/student/ai', tab: 'register' },
    })
    expect(route.query).toEqual({ redirect: '/student/ai', tab: 'register' })
    await wrapper.get('#auth-tab-signin').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="auth-notice"]').exists()).toBe(false)
  })

  it('restores dropped focus to Sign in when navigation fails after login', async () => {
    signsInAs('STUDENT')
    const navigation = deferred<void>()
    router.enter.mockReturnValueOnce(navigation.promise)
    const wrapper = mountPage(document.body)
    const password = wrapper.get<HTMLInputElement>('#login-password').element
    password.focus()
    await signIn(wrapper)
    password.blur()
    navigation.reject(new Error('Chunk load failed'))
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="login-submit"]').element)
  })

  it('snapshots keepSignedIn before awaiting login so an in-flight toggle triggers a fresh login on retry', async () => {
    const firstAttempt = deferred<void>()
    auth.login.mockImplementationOnce(async () => {
      await firstAttempt.promise
      auth.roles = ['STUDENT']
      auth.isAuthenticated = true
    })
    router.enter.mockRejectedValueOnce(new Error('Chunk load failed'))
    const wrapper = mountPage()

    await wrapper.get('#login-email').setValue('mei@example.com')
    await wrapper.get('#login-password').setValue(PASSWORD)
    await wrapper.get('#auth-panel-signin form').trigger('submit')

    // Toggle "Keep me signed in" while login (sent with false) is still in flight.
    await wrapper.get('[data-testid="keep-signed-in"]').setValue(true)
    firstAttempt.resolve()
    await flushPromises()

    expect(auth.login).toHaveBeenCalledTimes(1)
    expect(auth.login).toHaveBeenLastCalledWith('mei@example.com', PASSWORD, false)
    expect(wrapper.find('[data-testid="auth-error"]').exists()).toBe(true)

    // Retrying with the checkbox now checked must re-authenticate with keepSignedIn = true.
    signsInAs('STUDENT')
    router.enter.mockResolvedValueOnce(undefined)
    await wrapper.get('#auth-panel-signin form').trigger('submit')
    await flushPromises()

    expect(auth.login).toHaveBeenCalledTimes(2)
    expect(auth.login).toHaveBeenLastCalledWith('mei@example.com', PASSWORD, true)
    expect(router.enter).toHaveBeenLastCalledWith('/student/home')
  })
})

describe('AuthPage create account (FRAUTH01, FRAUTH02)', () => {
  beforeEach(() => {
    route.query = { tab: 'register' }
    registerStudent.mockResolvedValue({ email: 'mei@example.com' })
    signsInAs('STUDENT')
  })

  it('creates a learner account: name, email, two passwords and one box for age and terms, no account type', () => {
    const wrapper = mountPage()

    expect(wrapper.get('h1').text()).toBe('Create account')
    expect(wrapper.findAll('#auth-panel-register .field-label').map((label) => label.text())).toEqual([
      'Display name*',
      'Email address*',
      'Password*',
      'Confirm password*',
    ])
    expect(wrapper.find('input[type="radio"]').exists()).toBe(false)
    // Both documents open in a new tab, which screen readers are told.
    expect(wrapper.get('.auth-consent').text().replace(/\s+/g, ' ')).toBe(
      'I am 18 or older and agree to the Terms of Service (opens in a new tab) and Privacy Notice (opens in a new tab). · P05-2026-12-30.1',
    )
    expect(wrapper.get('[data-testid="register-consent"]').attributes('required')).toBeDefined()
    expect(wrapper.find('#register-password + button[aria-label="Show password"]').exists()).toBe(true)
    expect(wrapper.find('#register-confirm-password + button[aria-label="Show password"]').exists()).toBe(true)
  })

  it('lists the problems in one line and sends nothing', async () => {
    const wrapper = mountPage(document.body)

    await submitRegistration(wrapper)

    const summary = wrapper.get('[data-testid="register-summary"]')
    expect(summary.text()).toBe('Check the highlighted fields.')
    expect(document.activeElement).toBe(summary.element)
    expect(wrapper.get('#register-full-name').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('#register-consent-error').text()).toBe('Tick the box to create your account.')
    expect(registerStudent).not.toHaveBeenCalled()
  })

  it('checks a field when the visitor leaves it, and keeps Create account off until the error is fixed', async () => {
    const wrapper = mountPage()
    const email = wrapper.get('#register-email')
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeUndefined()

    // Not judged while the visitor is still typing.
    await email.setValue('mei@')
    expect(wrapper.find('#register-email-error').exists()).toBe(false)

    await email.trigger('blur')
    expect(wrapper.get('#register-email-error').text()).toBe('Enter a valid email address.')
    expect(email.attributes('aria-describedby')).toBe('register-email-error')
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeDefined()
    // The summary belongs to a refused submit, not to leaving a field.
    expect(wrapper.find('[data-testid="register-summary"]').exists()).toBe(false)

    await email.setValue('mei@example.com')
    expect(wrapper.find('#register-email-error').exists()).toBe(false)
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeUndefined()
    expect(registerStudent).not.toHaveBeenCalled()
  })

  it('keeps Create account off after a refused submit until every highlighted field is fixed', async () => {
    const wrapper = mountPage()
    await submitRegistration(wrapper)
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeDefined()

    await wrapper.get('#register-full-name').setValue('Tan Mei')
    expect(wrapper.find('#register-full-name-error').exists()).toBe(false)
    expect(wrapper.find('[data-testid="register-summary"]').exists()).toBe(true)
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeDefined()

    await fillRegistration(wrapper)
    expect(wrapper.find('[data-testid="register-summary"]').exists()).toBe(false)
    expect(wrapper.findAll('.field-error')).toHaveLength(0)
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeUndefined()

    await submitRegistration(wrapper)
    expect(registerStudent).toHaveBeenCalledOnce()
  })

  it('names one highlighted field in the singular', async () => {
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await wrapper.get('[data-testid="register-consent"]').setValue(false)

    await submitRegistration(wrapper)

    expect(wrapper.get('[data-testid="register-summary"]').text()).toBe('Check the highlighted field.')
  })

  it('shows the field errors in the language the visitor switches to', async () => {
    registerStudent.mockRejectedValue(EMAIL_TAKEN)
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    await wrapper.get('#register-full-name').setValue('')
    await wrapper.get('#register-full-name').trigger('blur')

    i18n.global.locale.value = 'ms'
    await flushPromises()

    expect(wrapper.get('#register-full-name-error').text()).toBe('Masukkan nama paparan atau nama samaran.')
    expect(wrapper.get('#register-email-error').text()).toBe(
      'E-mel ini sudah didaftarkan. Log masuk atau gunakan e-mel lain.',
    )
  })

  it('says a password of only spaces is missing, as the server would, not too short', async () => {
    const wrapper = mountPage()
    await wrapper.get('#register-password').setValue('         ')
    await wrapper.get('#register-password').trigger('blur')

    expect(wrapper.get('#register-password-error').text()).toBe('Enter a password.')
  })

  it('asks for the confirmation of an empty form instead of saying that two empty passwords differ', async () => {
    const wrapper = mountPage()
    await wrapper.get('#auth-panel-register form').trigger('submit')
    expect(wrapper.get('#register-password-error').text()).toBe('Enter a password.')
    expect(wrapper.get('#register-confirm-error').text()).toBe('Enter the password again.')

    await wrapper.get('#register-password').setValue(PASSWORD)
    await wrapper.get('#register-confirm-password').setValue(`${PASSWORD}-typo`)
    expect(wrapper.get('#register-confirm-error').text()).toBe('Passwords do not match.')
  })

  it('checks the confirmation again when the password it repeats changes', async () => {
    const wrapper = mountPage()
    await wrapper.get('#register-password').setValue(PASSWORD)
    await wrapper.get('#register-password').trigger('blur')
    // An empty confirmation is not judged before the visitor reaches it.
    expect(wrapper.find('#register-confirm-error').exists()).toBe(false)

    await wrapper.get('#register-confirm-password').setValue(PASSWORD)
    await wrapper.get('#register-confirm-password').trigger('blur')
    expect(wrapper.find('#register-confirm-error').exists()).toBe(false)

    await wrapper.get('#register-password').setValue(`${PASSWORD}-changed`)
    await wrapper.get('#register-password').trigger('blur')
    expect(wrapper.get('#register-confirm-error').text()).toBe('Passwords do not match.')
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeDefined()

    await wrapper.get('#register-password').setValue(PASSWORD)
    expect(wrapper.find('#register-confirm-error').exists()).toBe(false)
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeUndefined()
  })

  it('requires a visible name and treats a pasted tab between names as a space', async () => {
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    const field = wrapper.get('#register-full-name')
    await field.setValue('\u200B\u{E0100}')
    await submitRegistration(wrapper)
    expect(registerStudent).not.toHaveBeenCalled()
    expect(field.attributes('aria-invalid')).toBe('true')
    await field.setValue(' Tan\u200B\tMei ')
    await submitRegistration(wrapper)
    expect(registerStudent).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Tan Mei' }))
  })

  it('creates a learner in the interface language, signs in and opens the first-time setup', async () => {
    i18n.global.locale.value = 'ms'
    const wrapper = mountPage()

    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(registerStudent).toHaveBeenCalledWith({
      fullName: 'Tan Mei',
      email: 'mei@example.com',
      password: PASSWORD,
      confirmPassword: PASSWORD,
      preferredLanguage: 'ms',
      consent: true,
      policyVersion: 'P05-2026-12-30.1',
    })
    // The automatic sign-in after sign-up keeps nothing after the browser closes (Keep me signed in defaults to off).
    expect(auth.login).toHaveBeenCalledWith('mei@example.com', PASSWORD, false)
    expect(router.enter).toHaveBeenCalledWith({ name: 'student-setup' })
  })

  it('takes a new learner back to the class they came to join (a public class page sends its redirect)', async () => {
    route.query = { tab: 'register', redirect: '/student/classes/7' }
    const wrapper = mountPage()

    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(router.enter).toHaveBeenCalledWith('/student/classes/7')
  })

  it.each(['/admin/users', 'https://example.com/student/classes/7'])(
    'opens the setup when the redirect %s is not a learner page',
    async (redirect) => {
      route.query = { tab: 'register', redirect }
      const wrapper = mountPage()

      await fillRegistration(wrapper)
      await submitRegistration(wrapper)

      expect(router.enter).toHaveBeenCalledWith({ name: 'student-setup' })
    },
  )

  it('marks the email field when the address is already registered, and keeps Create account off until it changes', async () => {
    registerStudent.mockRejectedValue(EMAIL_TAKEN)
    const wrapper = mountPage()

    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(wrapper.get('#register-email-error').text()).toBe(
      'This email is already registered. Sign in or use another email.',
    )
    expect(wrapper.get('[data-testid="register-summary"]').text()).toBe('Check the highlighted field.')
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeDefined()
    expect(auth.login).not.toHaveBeenCalled()

    // Another address can be tried straight away…
    await wrapper.get('#register-email').setValue('mei.tan@example.com')
    expect(wrapper.find('#register-email-error').exists()).toBe(false)
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeUndefined()

    // …and the registered one is refused again without asking the server.
    await wrapper.get('#register-email').setValue(' MEI@example.com')
    await wrapper.get('#register-email').trigger('blur')
    expect(wrapper.get('#register-email-error').text()).toContain('This email is already registered.')
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeDefined()
    expect(registerStudent).toHaveBeenCalledOnce()
  })

  it('opens the sign-in form for a taken address although another tab has signed in somebody else', async () => {
    registerStudent.mockRejectedValue(EMAIL_TAKEN)
    auth.bootstrap.mockImplementation(async () => {
      auth.currentUser = { email: 'someone.else@example.com' }
      auth.roles = ['STUDENT']
      auth.isAuthenticated = true
    })
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    expect(wrapper.get('#register-email-error').text()).toContain('This email is already registered.')

    // A change of the address would send whoever is signed in to their workspace.
    await wrapper.get('#auth-tab-signin').trigger('click')
    expect(router.replace).not.toHaveBeenCalled()
    expect(wrapper.get('#auth-panel-signin').attributes('hidden')).toBeUndefined()
  })

  it.each(['signin', 'register'])('keeps a newer %s address while checking a duplicate registration', async (tab) => {
    const checking = deferred<void>()
    registerStudent.mockRejectedValueOnce(EMAIL_TAKEN)
    auth.bootstrap.mockReturnValueOnce(checking.promise)
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    expect(auth.bootstrap).toHaveBeenCalledOnce()
    if (tab === 'signin') await wrapper.get('#auth-tab-signin').trigger('click')
    const email = wrapper.get<HTMLInputElement>(tab === 'signin' ? '#login-email' : '#register-email')
    await email.setValue('different@example.com')
    auth.currentUser = { email: 'mei@example.com' }
    auth.isAuthenticated = true
    auth.roles = ['STUDENT']
    checking.resolve()
    await flushPromises()
    expect(router.enter).not.toHaveBeenCalled()
    expect(email.element.value).toBe('different@example.com')
  })

  it('goes on with the account that another tab created and signed in, instead of calling its address taken', async () => {
    route.query = { tab: 'register', redirect: '/student/classes/7' }
    registerStudent.mockRejectedValue(EMAIL_TAKEN)
    auth.bootstrap.mockImplementation(async () => {
      auth.currentUser = { email: 'mei@example.com' }
      auth.roles = ['STUDENT']
      auth.isAuthenticated = true
    })
    const wrapper = mountPage()

    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(router.enter).toHaveBeenCalledExactlyOnceWith('/student/classes/7')
    expect(auth.login).not.toHaveBeenCalled()
    expect(wrapper.find('#register-email-error').exists()).toBe(false)
  })

  it('shows a confirmed refusal and keeps the registration form', async () => {
    registerStudent.mockRejectedValue(apiError(429))
    const wrapper = mountPage()

    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(wrapper.get('[data-testid="register-error"]').text()).toBe(
      'You are doing that too often. Please wait a moment and try again.',
    )
    expect(wrapper.get<HTMLInputElement>('#register-full-name').element.value).toBe('  Tan Mei  ')
    expect(wrapper.get(REGISTER_SUBMIT).attributes('disabled')).toBeUndefined()
  })

  it.each([
    ['network', { request: {} }],
    ['server', apiError(503)],
  ])(
    'offers sign-in with the submitted address when registration is unconfirmed after a %s failure',
    async (_kind, failure) => {
      const { wrapper, registration } = await startRegistration()
      await wrapper.get('#register-email').setValue('another@example.com')
      registration.reject(failure)
      await flushPromises()

      const alert = wrapper.get('[data-testid="register-error"]')
      expect(alert.text()).toContain('We couldn’t confirm whether your account was created.')
      expect(alert.text()).toContain('mei@example.com')
      expect(auth.login).not.toHaveBeenCalled()
      await alert.get('button').trigger('click')
      await flushPromises()

      expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('mei@example.com')
      expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('')
      expect(wrapper.find('[data-testid="auth-notice"]').exists()).toBe(false)
      expect(registerStudent).toHaveBeenCalledOnce()
      await wrapper.get('#auth-tab-register').trigger('click')
      expect(wrapper.get<HTMLInputElement>('#register-email').element.value).toBe('another@example.com')
    },
  )

  it('uses the submitted address and fresh credentials every time registration hands back to sign-in', async () => {
    registerStudent.mockRejectedValue({ request: {} })
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    async function returnToSignIn() {
      await submitRegistration(wrapper)
      await wrapper.get('[data-testid="register-error"] button').trigger('click')
      await flushPromises()
    }
    await returnToSignIn()
    await wrapper.get('#login-email').setValue('other@example.com')
    await wrapper.get('#login-password').setValue('Other-password')
    await wrapper.get('[data-testid="keep-signed-in"]').setValue(true)
    await wrapper.get('#auth-tab-register').trigger('click')
    await returnToSignIn()
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('mei@example.com')
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('[data-testid="keep-signed-in"]').element.checked).toBe(false)
  })

  it('opens sign in with the address filled in when the automatic sign-in fails', async () => {
    auth.login.mockRejectedValue(apiError(500))
    const wrapper = mountPage()

    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(wrapper.get('#auth-panel-signin').isVisible()).toBe(true)
    expect(wrapper.get('#auth-tab-signin').attributes('aria-selected')).toBe('true')
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('mei@example.com')
    expect(wrapper.get('[data-testid="auth-notice"]').text()).toBe('Your account is ready. Sign in to continue.')
    await wrapper.get('#login-email').setValue('another@example.com')
    expect(wrapper.find('[data-testid="auth-notice"]').exists()).toBe(false)
  })

  it('ends the sign-in pause of an address once it is registered', async () => {
    auth.login.mockRejectedValue(lockout('540'))
    const wrapper = mountPage()
    await wrapper.get('#auth-tab-signin').trigger('click')
    await signIn(wrapper)
    expect(wrapper.find('[data-testid="auth-locked"]').exists()).toBe(true)

    auth.login.mockRejectedValue(apiError(500))
    await wrapper.get('#auth-tab-register').trigger('click')
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    expect(wrapper.find('[data-testid="auth-locked"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="auth-notice"]').text()).toBe('Your account is ready. Sign in to continue.')
    await wrapper.get('#login-password').setValue('Strong-pass-1')
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
  })

  it('does not replace the registration view when its automatic sign-in was superseded', async () => {
    auth.login.mockRejectedValue(new CanceledError('The sign-in session has ended.'))
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    expect(wrapper.get('#auth-panel-register').isVisible()).toBe(true)
    expect(wrapper.get('#auth-tab-register').attributes('aria-selected')).toBe('true')
    expect(wrapper.text()).not.toContain('Your account is ready. Sign in to continue.')
    expect(router.enter).not.toHaveBeenCalled()
  })

  it('keeps a newer login when an earlier registration finishes', async () => {
    const { registration } = await startRegistration()
    setAccessToken('newer-session')
    registration.resolve({ email: 'mei@example.com' })
    await flushPromises()
    expect(auth.login).not.toHaveBeenCalled()
    expect(router.enter).not.toHaveBeenCalled()
  })

  it('does not replace a new sign-in cookie while its owner is still being loaded in another tab', async () => {
    const { wrapper, registration } = await startRegistration()
    localStorage.setItem(storageKeys.signInMarker, 'new-login')
    registration.resolve({ email: 'mei@example.com' })
    await flushPromises()
    expect(auth.login).not.toHaveBeenCalled()
    expect(router.enter).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="auth-notice"]').text()).toBe('Your account is ready. Sign in to continue.')
  })

  it('keeps the account created here separate from a different account followed on duplicate registration', async () => {
    router.enter.mockRejectedValue(new Error('Page offline'))
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    setAccessToken('new-session')
    registerStudent.mockRejectedValueOnce(EMAIL_TAKEN)
    auth.currentUser = { email: 'other@example.com' }
    await wrapper.get('#register-email').setValue('other@example.com')
    await submitRegistration(wrapper)
    expect(router.enter).toHaveBeenCalledTimes(2)

    await wrapper.get('#register-email').setValue('mei@example.com')
    await submitRegistration(wrapper)
    expect(router.enter).toHaveBeenCalledTimes(2)
    expect(registerStudent).toHaveBeenCalledTimes(2)
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('mei@example.com')
  })

  it('keeps what was typed after a look at Sign in', async () => {
    const wrapper = mountPage()
    await fillRegistration(wrapper)

    await wrapper.get('#auth-tab-signin').trigger('click')
    await wrapper.get('#auth-tab-register').trigger('click')

    expect(wrapper.get<HTMLInputElement>('#register-full-name').element.value).toBe('  Tan Mei  ')
    expect(wrapper.get<HTMLInputElement>('#register-email').element.value).toBe('Mei@Example.com')
    expect(wrapper.get<HTMLInputElement>('#register-password').element.value).toBe(PASSWORD)
    expect(wrapper.get<HTMLInputElement>('[data-testid="register-consent"]').element.checked).toBe(true)
  })

  it('does not sign in when the registration finishes after the visitor moved to Sign in', async () => {
    const { wrapper, registration } = await startRegistration()

    await wrapper.get('#auth-tab-signin').trigger('click')
    registration.resolve({ email: 'mei@example.com' })
    await flushPromises()

    expect(auth.login).not.toHaveBeenCalled()
    expect(router.enter).not.toHaveBeenCalled()
    expect(wrapper.get('#auth-tab-signin').attributes('aria-selected')).toBe('true')
  })

  it('finishes registration with the submitted password after the form changes', async () => {
    const { wrapper, registration } = await startRegistration()

    await wrapper.get('#register-password').setValue('Different-after-submit')
    registration.resolve({ email: 'mei@example.com' })
    await flushPromises()

    expect(registerStudent).toHaveBeenCalledWith(expect.objectContaining({ password: PASSWORD }))
    expect(auth.login).toHaveBeenCalledWith('mei@example.com', PASSWORD, false)
    expect(router.enter).toHaveBeenCalledWith({ name: 'student-setup' })
  })

  it('does not trigger sign-in fallback when post-login navigation fails, and reuses the active session on retry', async () => {
    router.enter.mockRejectedValueOnce(new Error('Chunk load failed'))
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)

    expect(wrapper.get('#auth-tab-register').attributes('aria-selected')).toBe('true')
    expect(wrapper.find('[data-testid="auth-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="register-error"]').exists()).toBe(true)

    // Retrying Create account after a failed navigation reuses the signed-in session without re-registering.
    router.enter.mockResolvedValueOnce(undefined)
    await submitRegistration(wrapper)
    expect(registerStudent).toHaveBeenCalledTimes(1)
    expect(auth.login).toHaveBeenCalledTimes(1)
    expect(router.enter).toHaveBeenCalledTimes(2)
    expect(router.enter).toHaveBeenLastCalledWith({ name: 'student-setup' })
  })

  it('offers sign-in for an already created account if another session took over before retry', async () => {
    router.enter.mockRejectedValueOnce(new Error('Chunk load failed'))
    const wrapper = mountPage()
    await fillRegistration(wrapper)
    await submitRegistration(wrapper)
    setAccessToken('another-session')
    await submitRegistration(wrapper)
    expect(router.enter).toHaveBeenCalledOnce()
    expect(registerStudent).toHaveBeenCalledOnce()
    expect(auth.login).toHaveBeenCalledOnce()
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('mei@example.com')
    expect(wrapper.get('[data-testid="auth-notice"]').text()).toBe('Your account is ready. Sign in to continue.')
  })

  it('prevents mousedown on Create account from blurring an invalid field and aborting full-form validation', async () => {
    const wrapper = mountPage(document.body)
    const email = wrapper.get<HTMLInputElement>('#register-email')
    await email.setValue('mei@')
    email.element.focus()
    const submitBtn = wrapper.get(REGISTER_SUBMIT)

    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    submitBtn.element.dispatchEvent(mousedown)
    expect(mousedown.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(email.element)
    expect(submitBtn.attributes('disabled')).toBeUndefined()

    await submitRegistration(wrapper)
    expect(wrapper.get('[data-testid="register-summary"]').text()).toBe('Check the highlighted fields.')
    expect(wrapper.get('#register-email-error').text()).toBe('Enter a valid email address.')
    expect(registerStudent).not.toHaveBeenCalled()
  })
})
