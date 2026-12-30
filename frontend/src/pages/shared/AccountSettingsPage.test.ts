import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { NavigationFailureType, routerKey } from 'vue-router'

import type { hintApi as learnHintApi, xpApi as learnXpApi } from '@/api/learn'
import type { accountOpsApi as accountApi } from '@/api/ops'
import type { AccountSettingsResponse } from '@/types/ops'
import type { CurrentUserResponse, UserRole } from '@/types/api'
import { getAuthSessionVersion, setAccessToken } from '@/api/http'
import { receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { accountOf, apiStatusError, buttonNamed, deferred, routerLinkStub } from '@/test/helpers'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import { storageKeys } from '@/utils/storage'
import { hintSettings } from '@/test/learnFixtures'
import { testRouter } from '@/test/routes'

const accountOpsApi = vi.hoisted(() => ({
  settings: vi.fn<typeof accountApi.settings>(),
  session: vi.fn<typeof accountApi.session>(),
  updateProfile: vi.fn<typeof accountApi.updateProfile>(),
  updatePreferences: vi.fn<typeof accountApi.updatePreferences>(),
  requestEmailChange: vi.fn<typeof accountApi.requestEmailChange>(),
  resendEmailChange: vi.fn<typeof accountApi.resendEmailChange>(),
  cancelEmailChange: vi.fn<typeof accountApi.cancelEmailChange>(),
  changePassword: vi.fn<typeof accountApi.changePassword>(),
  deleteAccount: vi.fn<typeof accountApi.deleteAccount>(),
}))
const xpApi = vi.hoisted(() => ({
  dailyGoal: vi.fn<typeof learnXpApi.dailyGoal>(),
  setDailyGoal: vi.fn<typeof learnXpApi.setDailyGoal>(),
}))
const hintApi = vi.hoisted(() => ({
  settings: vi.fn<typeof learnHintApi.settings>(),
  setMode: vi.fn<typeof learnHintApi.setMode>(),
}))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
const currentRoute = vi.hoisted(() => ({ value: { meta: {} } as { name?: string; meta: { roles?: UserRole[] } } }))

vi.mock('@/api/ops', () => ({ accountOpsApi }))
vi.mock('@/api/learn', () => ({ xpApi, hintApi }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRouter: () => ({ ...router, currentRoute }),
  useRoute: () => currentRoute.value,
}))

const authMocks = {
  applySavedName: vi.fn(),
  replaceAccessToken: vi.fn(),
  clearSessionInAllTabs: vi.fn(),
  setEmailChangePending: vi.fn(),
  logout: vi.fn(),
}

const auth = reactive({
  isAuthenticated: true,
  roles: ['STUDENT'] as UserRole[],
  ...authMocks,
})

import AccountSettingsPage from './AccountSettingsPage.vue'

const CHROME_ON_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

function settings(overrides: Partial<AccountSettingsResponse> = {}): AccountSettingsResponse {
  return {
    fullName: 'Amira Hassan',
    email: 'amira.hassan@example.com',
    pendingEmail: null,
    pendingChangeId: overrides.pendingEmail ? 11 : null,
    emailDeliveryAvailable: true,
    notifications: { reviewQueues: null },
    ...overrides,
  }
}

async function mountPage(attachTo?: HTMLElement, provide = {}) {
  const wrapper = mount(AccountSettingsPage, {
    attachTo,
    global: { provide, stubs: { teleport: true, IconGlyph: true, RouterLink: routerLinkStub } },
  })
  await flushPromises()
  return wrapper
}

type AccountPage = Awaited<ReturnType<typeof mountPage>>

async function submitEmailChange(wrapper: AccountPage): Promise<void> {
  await wrapper.get('[data-testid="account-change-email"]').trigger('click')
  await wrapper.get('#account-new-email').setValue('new@example.com')
  await wrapper.get('#account-email-password').setValue('Password123!')
  await wrapper.get('#account-email-form').trigger('submit')
}

async function submitPasswordChange(wrapper: AccountPage): Promise<void> {
  await wrapper.get('#account-currentPassword').setValue('OldPassword1!')
  await wrapper.get('#account-newPassword').setValue('NewPassword1!')
  await wrapper.get('#account-confirmPassword').setValue('NewPassword1!')
  await wrapper.get('#account-password-form').trigger('submit')
}

async function submitAccountDeletion() {
  const wrapper = await mountPage()
  await wrapper.get('[data-testid="account-delete"]').trigger('click')
  await wrapper.get('#account-delete-confirm').setValue('amira.hassan@example.com')
  await wrapper.get('#account-delete-form').trigger('submit')
  return wrapper
}

describe('AccountSettingsPage', () => {
  beforeEach(() => {
    router.push.mockResolvedValue(undefined)
    router.replace.mockResolvedValue(undefined)

    setAccessToken('account-session')
    currentRoute.value = { meta: {} }
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(CHROME_ON_WINDOWS)
    auth.replaceAccessToken.mockReturnValue(true)
    auth.logout.mockResolvedValue(true)
    auth.roles = ['STUDENT']
    accountOpsApi.settings.mockResolvedValue(settings())
    accountOpsApi.updateProfile.mockResolvedValue(accountOf('Amira H.'))
    accountOpsApi.updatePreferences.mockImplementation(async (change) => ({ ...settings().notifications, ...change }))
    xpApi.dailyGoal.mockResolvedValue({ dailyGoalXp: 20 })
    xpApi.setDailyGoal.mockImplementation(async (dailyGoalXp) => ({ dailyGoalXp }))
    hintApi.settings.mockResolvedValue(hintSettings())
    hintApi.setMode.mockImplementation(async (mode) => hintSettings({ mode }))
    accountOpsApi.session.mockResolvedValue({ signedInAt: '2026-05-12T09:30:00' })
  })

  afterEach(() => {
    setAccessToken(null)
  })

  it('shows the learner’s profile and daily goal, AI hints, email notifications, password and this device', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Profile and daily goal')
    expect(wrapper.find('[data-testid="account-switch-workspace"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-goal-20"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="account-hints"] h2').text()).toBe('AI hints')
    // Learners have no optional subscriptions.
    expect(wrapper.text()).toContain('Account and security')
    expect(wrapper.text()).toContain('Email confirmation and password reset links, and replies from support.')
    expect(wrapper.text()).toContain('Always on')
    expect(wrapper.find('input[role="switch"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Password')
    expect(wrapper.text()).toContain('This device')
    expect(wrapper.get('[data-testid="account-device"]').text()).toBe('Chrome on Windows · signed in since 12 May')
    // Signing out ends this browser's session only; a password change signs out the others.
    expect(wrapper.text()).toContain('Signs you out on this browser only. Your other devices stay signed in.')
    expect(wrapper.text()).toContain('Changing your password signs you out on your other devices.')
    expect(wrapper.text()).toContain('Danger zone')
    expect(wrapper.text()).toContain('Deleting your account is permanent.')
  })

  it('leads to Help and the policies, which have no other link once signed in', async () => {
    const wrapper = await mountPage()
    const links = wrapper.get('nav[aria-label="Help and policies"]').findAll('a')
    expect(links.map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Help', '{"name":"help"}'],
      ['Safety centre', '{"name":"safety"}'],
      ['Privacy Notice', '{"name":"privacy"}'],
      ['Terms of Service', '{"name":"terms"}'],
      ['Responsible AI guidance', '{"name":"responsible-ai"}'],
    ])
  })

  it('shows the learner’s hint rule and saves a new hint mode straight away, with Undo', async () => {
    const wrapper = await mountPage()
    const card = wrapper.get('[data-testid="account-hints"]')
    expect(card.text()).toContain('SparkBot offers a hint when you’ve been stuck on a question for a while.')
    expect(card.text()).toContain('At your level (HSK 1): offered after about 15 seconds.')
    expect(card.get('[data-testid="hint-mode-automatic"]').attributes('aria-pressed')).toBe('true')

    await card.get('[data-testid="hint-mode-on-request"]').trigger('click')
    await flushPromises()
    expect(hintApi.setMode).toHaveBeenCalledWith('ON_REQUEST')
    expect(card.text()).toContain('SparkBot gives a hint only when you ask for one.')
    expect(card.get('[data-testid="hint-mode-on-request"]').attributes('aria-pressed')).toBe('true')
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.text()).toBe('AI hints: only when you ask.Undo')

    await toast.get('button').trigger('click')
    await flushPromises()
    expect(hintApi.setMode).toHaveBeenLastCalledWith('AUTOMATIC')
    expect(card.get('[data-testid="hint-mode-automatic"]').attributes('aria-pressed')).toBe('true')
    // The Undo is not offered again.
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('AI hints: automatic.')
  })

  it('saves the edited name and daily goal without changing the account language', async () => {
    const wrapper = await mountPage()

    await wrapper.find('#account-name').setValue('Amira H.')
    await wrapper.find('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.find('#account-profile-form').trigger('submit')
    await flushPromises()

    expect(accountOpsApi.updateProfile).toHaveBeenCalledWith({
      displayName: 'Amira H.',
      expectedDisplayName: 'Amira Hassan',
    })
    expect(auth.applySavedName).toHaveBeenCalled()
    expect(xpApi.setDailyGoal).toHaveBeenCalledWith(30)
    expect(wrapper.find('[data-testid="toast"]').text()).toBe('Changes saved.')
  })

  it('says what a lower goal earned when today’s XP already meets it', async () => {
    xpApi.setDailyGoal.mockResolvedValueOnce({ dailyGoalXp: 10, bonusXp: 5, newBadges: [] })
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-goal-10"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Changes saved. You reached today’s goal: +5 XP.')
  })

  it('asks for a name under the field when it is left empty, and keeps Save off until there is one', async () => {
    const wrapper = await mountPage()

    await wrapper.get('#account-name').setValue('   ')
    await wrapper.get('#account-name').trigger('blur')

    expect(wrapper.get('#account-name-error').text()).toBe('Enter your name.')
    expect(wrapper.get('#account-name').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('#account-name').attributes('aria-describedby')).toBe('account-name-error')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(accountOpsApi.updateProfile).not.toHaveBeenCalled()

    await wrapper.get('#account-name').setValue('Amira')
    expect(wrapper.find('#account-name-error').exists()).toBe(false)
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeUndefined()
  })

  it('ignores formatting-only edits and preserves the glyph variant in a new name', async () => {
    const wrapper = await mountPage()
    const field = wrapper.get('#account-name')
    await field.setValue('\u200BAmira\tHassan\u202C')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
    await field.setValue('\u3164\u034F\uFE0F')
    await field.trigger('blur')
    expect(wrapper.get('#account-name-error').text()).toBe('Enter your name.')
    await field.setValue(' 葛\u{E0100}\u200B ')
    await wrapper.get('#account-profile-form').trigger('submit')
    expect(accountOpsApi.updateProfile).toHaveBeenCalledWith({
      displayName: '葛\u{E0100}',
      expectedDisplayName: 'Amira Hassan',
    })
  })

  it('keeps Save off for a blank name even with a changed goal before blur', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-name').setValue('   ')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
  })

  it('keeps working when the daily goal cannot be loaded and lets the learner retry it inline', async () => {
    xpApi.dailyGoal.mockRejectedValueOnce(new Error('not served')).mockResolvedValueOnce({ dailyGoalXp: 30 })
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="account-goal-10"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Your daily goal can’t be loaded right now.')
    expect(wrapper.get('fieldset').attributes('aria-describedby')).toBe('account-goal-hint')
    await wrapper.get('#account-name').setValue('Amira H.')
    await wrapper.find('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(xpApi.setDailyGoal).not.toHaveBeenCalled()
    expect(accountOpsApi.updateProfile).toHaveBeenCalled()

    await wrapper.get('[data-testid="account-goal-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="account-goal-30"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="account-goal-30"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('#account-goal-hint').exists()).toBe(false)
  })

  it('keeps the daily goal off while it loads, without saying it cannot be loaded', async () => {
    xpApi.dailyGoal.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="account-goal-10"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('Your daily goal can’t be loaded right now.')
    expect(wrapper.get('fieldset').attributes('aria-describedby')).toBeUndefined()
  })

  it.each([
    ['the session is not known', { signedInAt: null }],
    ['the session cannot be read', new Error('offline')],
  ])('names the device alone when %s', async (_case, answer) => {
    if (answer instanceof Error) accountOpsApi.session.mockRejectedValue(answer)
    else accountOpsApi.session.mockResolvedValue(answer)
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="account-device"]').text()).toBe('Chrome on Windows')
  })

  it('names the page for assistive technology only, and keeps a labelled Sign out', async () => {
    const wrapper = await mountPage()

    expect(wrapper.find('h1').classes()).toContain('sr-only')
    expect(wrapper.find('h1').text()).toBe('Account')
    expect(wrapper.find('[data-testid="account-sign-out"]').text()).toBe('Sign out')
  })

  it('sends an email change link, confirms it in a toast and says the new address waits to be confirmed', async () => {
    accountOpsApi.requestEmailChange.mockResolvedValue({ pendingEmail: 'amira.new@example.com', pendingChangeId: 12 })
    const wrapper = await mountPage()

    await wrapper.find('[data-testid="account-change-email"]').trigger('click')
    const dialog = wrapper.get('[data-testid="account-email-dialog"]')
    expect(dialog.findAll('input').map((input) => input.attributes('id'))).toEqual([
      'account-new-email',
      'account-email-password',
    ])
    await wrapper.find('#account-new-email').setValue('Amira.New@example.com')
    await wrapper.find('#account-email-password').setValue('Password123!')
    await wrapper.find('#account-email-form').trigger('submit')
    await flushPromises()

    expect(accountOpsApi.requestEmailChange).toHaveBeenCalledWith(
      { newEmail: 'amira.new@example.com', currentPassword: 'Password123!' },
      null,
    )
    expect(wrapper.find('[data-testid="account-email-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'Check amira.new@example.com for the confirmation link. Your email changes when you open it.',
    )
    expect(wrapper.get('[data-testid="account-email-pending"]').text()).toContain('amira.new@example.com')
  })

  it('says under the field when the new address is the current one', async () => {
    accountOpsApi.settings.mockResolvedValue(settings({ email: 'Amira.Hassan@example.com' }))
    const wrapper = await mountPage()

    await wrapper.find('[data-testid="account-change-email"]').trigger('click')
    await wrapper.find('#account-new-email').setValue('amira.hassan@example.com')
    await wrapper.find('#account-new-email').trigger('blur')
    await wrapper.get('#account-email-password').setValue('Password123!')

    expect(wrapper.get('#account-new-email-error').text()).toBe('This is already your email. Enter a different one.')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="account-email-send"]').element.disabled).toBe(true)
    await wrapper.get('#account-email-form').trigger('submit')
    await flushPromises()
    expect(accountOpsApi.requestEmailChange).not.toHaveBeenCalled()
    await wrapper.get('#account-new-email').setValue('another@example.com')
    expect(wrapper.get('#account-new-email').attributes('aria-invalid')).toBe('false')
    expect(wrapper.find('#account-new-email-error').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="account-email-send"]').element.disabled).toBe(false)
  })

  it('keeps Send off until there is a valid new address and the password', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-change-email"]').trigger('click')
    const send = () => wrapper.get<HTMLButtonElement>('[data-testid="account-email-send"]').element

    expect(send().disabled).toBe(true)
    await wrapper.get('#account-new-email').setValue('amira.new@example')
    await wrapper.get('#account-email-password').setValue('Password123!')
    expect(send().disabled).toBe(true)
    await wrapper.get('#account-new-email').setValue('amira.new@example.com')
    expect(send().disabled).toBe(false)
    await wrapper.get('#account-email-password').setValue('   ')
    expect(send().disabled).toBe(true)
  })

  it('allows cancellation but no new email links while delivery is paused', async () => {
    accountOpsApi.settings.mockResolvedValue(
      settings({ pendingEmail: 'new@example.com', emailDeliveryAvailable: false }),
    )
    accountOpsApi.cancelEmailChange.mockResolvedValue(null)
    const wrapper = await mountPage(document.body)
    expect(wrapper.get('[data-testid="account-change-email"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="account-email-resend"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="account-email-cancel"]').trigger('click')
    await flushPromises()
    expect(accountOpsApi.cancelEmailChange).toHaveBeenCalledWith(11)
    expect(wrapper.find('[data-testid="account-email-pending"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('#account-email').element)
    expect(wrapper.get<HTMLInputElement>('#account-email').element.readOnly).toBe(true)
  })

  it('sends the link of a waiting email change again, or cancels the change', async () => {
    accountOpsApi.settings.mockResolvedValue(settings({ pendingEmail: 'amira.new@example.com' }))
    const resend = deferred<{ pendingEmail: string; pendingChangeId: number }>()
    accountOpsApi.resendEmailChange.mockReturnValueOnce(resend.promise)
    accountOpsApi.cancelEmailChange.mockResolvedValue(null)
    const wrapper = await mountPage()
    const pending = () => wrapper.find('[data-testid="account-email-pending"]')

    expect(pending().text().replace(/\s+/g, ' ')).toBe(
      'Waiting for confirmation: amira.new@example.com · Resend link · Cancel change',
    )
    expect(wrapper.get('#account-email').attributes('aria-describedby')).toBe('account-email-pending')

    await wrapper.get('[data-testid="account-email-resend"]').trigger('click')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="account-change-email"]').element.disabled).toBe(true)
    resend.resolve({ pendingEmail: 'amira.new@example.com', pendingChangeId: 12 })
    await flushPromises()
    expect(accountOpsApi.resendEmailChange).toHaveBeenCalledExactlyOnceWith(11)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('New confirmation link requested.')

    await wrapper.get('[data-testid="account-email-cancel"]').trigger('click')
    await flushPromises()
    expect(accountOpsApi.cancelEmailChange).toHaveBeenCalledExactlyOnceWith(12)
    expect(pending().exists()).toBe(false)
    expect(wrapper.get('#account-email').attributes('aria-describedby')).toBeUndefined()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Email change cancelled.')
  })

  it('recognizes an email-change request already waiting on the server after its response was lost', async () => {
    const wrapper = await mountPage()
    accountOpsApi.requestEmailChange.mockRejectedValueOnce({ request: {} })
    accountOpsApi.settings.mockResolvedValueOnce(settings({ pendingEmail: 'new@example.com' }))
    await submitEmailChange(wrapper)
    await flushPromises()

    expect(wrapper.get('[data-testid="account-email-pending"]').text()).toContain('new@example.com')
    expect(wrapper.find('[data-testid="account-email-dialog"]').exists()).toBe(false)
    expect(accountOpsApi.requestEmailChange).toHaveBeenCalledTimes(1)
  })

  it('does not treat an existing link for the same address as proof of a lost request', async () => {
    accountOpsApi.settings.mockResolvedValue(settings({ pendingEmail: 'new@example.com' }))
    accountOpsApi.requestEmailChange.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountPage()
    await submitEmailChange(wrapper)
    await flushPromises()
    expect(wrapper.get('#account-email-error').text()).toContain('couldn’t confirm the request')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it.each([
    ['a lost reply', { request: {} }],
    ['a conflict', apiStatusError(409, 'The pending email change was replaced. Check the latest request.')],
  ] as const)('shows the newer pending address after %s and keeps both drafts for review', async (_, reason) => {
    accountOpsApi.settings
      .mockResolvedValueOnce(settings({ pendingEmail: 'old@example.com' }))
      .mockResolvedValueOnce(settings({ pendingEmail: 'other@example.com', pendingChangeId: 12 }))
    accountOpsApi.requestEmailChange.mockRejectedValueOnce(reason)
    const wrapper = await mountPage()
    await wrapper.get('#account-name').setValue('Name draft')
    await submitEmailChange(wrapper)
    await flushPromises()

    expect(accountOpsApi.requestEmailChange).toHaveBeenCalledOnce()
    expect(wrapper.get('#account-email-error').text()).toContain('other@example.com')
    expect(wrapper.get('#account-email-pending').text()).toContain('other@example.com')
    expect(wrapper.get<HTMLInputElement>('#account-new-email').element.value).toBe('new@example.com')
    expect(wrapper.get<HTMLInputElement>('#account-name').element.value).toBe('Name draft')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)

    accountOpsApi.requestEmailChange.mockResolvedValueOnce({ pendingEmail: 'new@example.com', pendingChangeId: 13 })
    await wrapper.get('#account-email-form').trigger('submit')
    await flushPromises()
    expect(accountOpsApi.requestEmailChange).toHaveBeenLastCalledWith(
      { newEmail: 'new@example.com', currentPassword: 'Password123!' },
      12,
    )
    expect(wrapper.get('#account-email-pending').text()).toContain('new@example.com')
  })

  it.each(['resend', 'cancel'])(
    'refreshes a replaced request after a stale %s without replaying it',
    async (action) => {
      accountOpsApi.settings
        .mockResolvedValueOnce(settings({ pendingEmail: 'old@example.com' }))
        .mockResolvedValueOnce(settings({ pendingEmail: 'new@example.com', pendingChangeId: 12 }))
      const request = action === 'resend' ? accountOpsApi.resendEmailChange : accountOpsApi.cancelEmailChange
      const message = 'The pending email change was replaced. Check the latest request.'
      request.mockRejectedValueOnce(apiStatusError(409, message))
      const wrapper = await mountPage()
      await wrapper.get('#account-name').setValue('Name draft')
      await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
      await wrapper.get(`[data-testid="account-email-${action}"]`).trigger('click')
      await flushPromises()
      expect(request).toHaveBeenCalledExactlyOnceWith(11)
      expect(wrapper.get('#account-email-pending').text()).toContain('new@example.com')
      expect(wrapper.get('[data-testid="account-email-pending-error"]').text()).toBe(message)
      expect(wrapper.get<HTMLInputElement>('#account-name').element.value).toBe('Name draft')
      expect(wrapper.get('[data-testid="account-goal-30"]').attributes('aria-pressed')).toBe('true')

      await wrapper.get('[data-testid="account-email-cancel"]').trigger('click')
      await flushPromises()
      expect(accountOpsApi.cancelEmailChange).toHaveBeenLastCalledWith(12)
    },
  )

  it.each([
    [SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED, 'account-new-email'],
    [SERVER_MESSAGE.WRONG_CURRENT_PASSWORD, 'account-email-password'],
    ['Request cannot be processed.', null],
  ] as const)('associates an email change refusal with only the relevant field (%s)', async (reason, target) => {
    const wrapper = await mountPage()
    accountOpsApi.requestEmailChange.mockRejectedValueOnce(apiStatusError(400, reason))
    await submitEmailChange(wrapper)
    await flushPromises()
    expect(wrapper.get('#account-email-error').text()).toContain(reason)
    for (const id of ['account-new-email', 'account-email-password']) {
      const field = wrapper.get('#' + id)
      expect(field.attributes('aria-invalid')).toBe(String(id === target))
      expect(field.attributes('aria-describedby')).toBe(id === target ? 'account-email-error' : undefined)
    }
    expect(accountOpsApi.settings).toHaveBeenCalledOnce()
  })

  it('keeps the refused password associated with its translated email change error', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-change-email"]').trigger('click')
    await wrapper.get('#account-new-email').setValue('new@example.com')
    const password = () => wrapper.get('#account-email-password')
    await password().setValue('密'.repeat(25))
    await wrapper.get('#account-email-form').trigger('submit')
    expect(password().attributes('aria-describedby')).toBe('account-email-error')
    i18n.global.locale.value = 'zh-CN'
    await nextTick()
    expect(wrapper.get('#account-email-error').text()).toBe('这不是你的当前密码，请检查后再试。')
    await password().setValue('password')
    expect(password().attributes('aria-describedby')).toBeUndefined()
    expect(wrapper.find('#account-email-error').exists()).toBe(false)
    expect(accountOpsApi.requestEmailChange).not.toHaveBeenCalled()
  })

  it('reconciles a cancellation from settings without overwriting an edited profile', async () => {
    accountOpsApi.settings.mockResolvedValueOnce(settings({ pendingEmail: 'new@example.com' }))
    const wrapper = await mountPage()
    await wrapper.get('#account-name').setValue('Unsaved name')
    accountOpsApi.cancelEmailChange.mockRejectedValueOnce({ request: {} })
    await wrapper.get('[data-testid="account-email-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="account-email-pending"]').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#account-name').element.value).toBe('Unsaved name')
    expect(accountOpsApi.cancelEmailChange).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'settles an unconfirmed cancellation after leaving for its own session (switched: %s)',
    async (switched) => {
      const read = deferred<AccountSettingsResponse>()
      accountOpsApi.settings
        .mockResolvedValueOnce(settings({ pendingEmail: 'new@example.test' }))
        .mockReturnValueOnce(read.promise)
      const wrapper = await mountPage()
      accountOpsApi.cancelEmailChange.mockRejectedValueOnce(new Error('Lost receipt'))
      await wrapper.get('[data-testid="account-email-cancel"]').trigger('click')
      await flushPromises()
      expect(accountOpsApi.settings).toHaveBeenCalledTimes(2)
      wrapper.unmount()
      if (switched) setAccessToken('other-session')
      read.resolve(settings())
      await flushPromises()
      expect(auth.setEmailChangePending).toHaveBeenLastCalledWith(switched)
    },
  )

  it('suggests checking the newest email when a resend is unconfirmed', async () => {
    accountOpsApi.settings.mockResolvedValue(settings({ pendingEmail: 'new@example.com' }))
    const wrapper = await mountPage()
    accountOpsApi.resendEmailChange.mockRejectedValueOnce({ request: {} })
    await wrapper.get('[data-testid="account-email-resend"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="account-email-pending-error"]').text()).toContain('newest')
    expect(accountOpsApi.resendEmailChange).toHaveBeenCalledOnce()
  })

  it.each(['cancel', 'resend'] as const)(
    'returns keyboard focus when %s removes the pending request',
    async (action) => {
      accountOpsApi.settings.mockResolvedValue(settings({ pendingEmail: 'another@example.com' }))
      accountOpsApi.cancelEmailChange.mockResolvedValue(null)
      accountOpsApi.resendEmailChange.mockRejectedValue(
        apiStatusError(400, 'No email change is waiting for confirmation. Use Change email to start again.'),
      )
      const wrapper = await mountPage(document.body)
      const button = wrapper.get<HTMLButtonElement>(`[data-testid="account-email-${action}"]`)
      button.element.focus()
      await button.trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="account-email-pending"]').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('[data-testid="account-change-email"]').element)
    },
  )

  it('says why a waiting email change could not be sent again, and keeps it', async () => {
    accountOpsApi.settings.mockResolvedValue(settings({ pendingEmail: 'amira.new@example.com' }))
    accountOpsApi.resendEmailChange.mockRejectedValue(
      apiStatusError(429, 'You are doing that too often. Please wait a moment and try again.'),
    )
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="account-email-resend"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="account-email-pending-error"]').text()).toBe(
      'You are doing that too often. Please wait a moment and try again.',
    )
    expect(wrapper.find('[data-testid="account-email-pending"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('deletes the account only after the exact email is typed, then goes home with the notice', async () => {
    accountOpsApi.deleteAccount.mockResolvedValue(null)
    const wrapper = await mountPage()

    await wrapper.find('[data-testid="account-delete"]').trigger('click')
    const dialog = wrapper.get('[data-testid="account-delete-dialog"]')
    expect(dialog.text()).toContain('This can’t be undone.')
    expect(dialog.text()).toContain('chats, AI checks, memory and report text are removed.')
    expect(dialog.text()).toContain(
      'Numbered learning and security records can remain linkable. Backup copies expire separately.',
    )
    const confirm = wrapper.find('[data-testid="account-delete-confirm"]')
    await wrapper.find('#account-delete-confirm').setValue('amira@example.com')
    expect(confirm.attributes('disabled')).toBeDefined()

    await wrapper.find('#account-delete-confirm').setValue('AMIRA.HASSAN@example.com')
    expect(wrapper.find('[data-testid="account-delete-confirm"]').attributes('disabled')).toBeUndefined()
    await wrapper.find('#account-delete-form').trigger('submit')
    await flushPromises()

    expect(accountOpsApi.deleteAccount).toHaveBeenCalledWith('AMIRA.HASSAN@example.com')
    expect(auth.clearSessionInAllTabs).toHaveBeenCalled()
    expect(router.replace).toHaveBeenCalledWith({ name: 'landing', query: { notice: 'account-deleted' } })
  })

  it('lets the owner sign in to check an unconfirmed deletion without submitting it again', async () => {
    accountOpsApi.deleteAccount.mockRejectedValueOnce({ request: {} })
    const wrapper = await submitAccountDeletion()
    await flushPromises()

    const dialog = wrapper.get('[data-testid="account-delete-dialog"]')
    expect(dialog.get('[role="alert"]').text()).toContain('confirm whether your account was deleted')
    expect(dialog.find('#account-delete-form').exists()).toBe(false)
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    await dialog.get('[data-testid="account-delete-signin"]').trigger('click')
    await flushPromises()

    expect(accountOpsApi.deleteAccount).toHaveBeenCalledTimes(1)
    expect(auth.logout).toHaveBeenCalledTimes(1)
    expect(router.push).toHaveBeenCalledWith({ name: 'auth' })
  })

  it('keeps a refused deletion editable without suggesting the account may have been deleted', async () => {
    accountOpsApi.deleteAccount.mockRejectedValueOnce(apiStatusError(400, 'Email mismatch.'))
    const wrapper = await submitAccountDeletion()
    await flushPromises()

    const dialog = wrapper.get('[data-testid="account-delete-dialog"]')
    expect(dialog.get('[role="alert"]').text()).toContain('Email mismatch')
    expect(dialog.find('[data-testid="account-delete-signin"]').exists()).toBe(false)
    expect(dialog.get('[data-testid="account-delete-confirm"]').attributes('disabled')).toBeUndefined()
    expect(auth.logout).not.toHaveBeenCalled()
  })

  it('shows when delivery is paused while keeping the saved admin preference editable', async () => {
    auth.roles = ['ADMIN']
    accountOpsApi.settings.mockResolvedValue(
      settings({ emailDeliveryAvailable: false, notifications: { reviewQueues: true } }),
    )
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Email paused')
    expect(wrapper.text()).toContain('Your preference will apply when it resumes.')
    const preference = wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]')
    expect(preference.element.checked).toBe(true)
    await preference.setValue(false)
    expect(accountOpsApi.updatePreferences).toHaveBeenCalledWith({ reviewQueues: false })
  })

  it('gives admins their profile, the daily summary switch and no deletion', async () => {
    auth.roles = ['ADMIN']
    accountOpsApi.settings.mockResolvedValue(settings({ notifications: { reviewQueues: true } }))
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Profile details')
    expect(wrapper.find('[data-testid="account-switch-workspace"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-goal-20"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-hints"]').exists()).toBe(false)
    expect(xpApi.dailyGoal).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="account-delete"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Admin accounts are deactivated by another admin in Users.')
    expect(wrapper.text()).toContain('A daily email when AI reports or support requests are waiting.')
    expect(wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]').element.checked).toBe(true)
  })

  it('saves the admin’s daily summary at once and rolls back on failure', async () => {
    auth.roles = ['ADMIN']
    accountOpsApi.settings.mockResolvedValue(settings({ notifications: { reviewQueues: true } }))
    const wrapper = await mountPage()
    const summary = wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]')

    await summary.setValue(false)
    await flushPromises()
    expect(accountOpsApi.updatePreferences).toHaveBeenCalledWith({ reviewQueues: false })
    expect(summary.element.checked).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Changes saved.')

    accountOpsApi.settings.mockResolvedValueOnce(settings({ notifications: { reviewQueues: false } }))
    accountOpsApi.updatePreferences.mockRejectedValueOnce(new Error('offline'))
    await summary.setValue(true)
    await flushPromises()
    expect(summary.element.checked).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toBe('Could not confirm your notification setting. Please try again.')
  })

  it('rolls back a refused summary change without reloading unrelated settings', async () => {
    auth.roles = ['ADMIN']
    accountOpsApi.settings.mockResolvedValue(settings({ notifications: { reviewQueues: true } }))
    accountOpsApi.updatePreferences.mockRejectedValueOnce({ response: { status: 403 } })
    const wrapper = await mountPage()
    const summary = wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]')
    await summary.setValue(false)
    await flushPromises()
    expect(summary.element.checked).toBe(true)
    expect(accountOpsApi.settings).toHaveBeenCalledOnce()
    expect(wrapper.get('[role="alert"]').text()).toContain('permission')
  })

  it('reflects the committed daily summary after a lost response without resetting a name draft', async () => {
    auth.roles = ['ADMIN']
    accountOpsApi.settings
      .mockResolvedValueOnce(settings({ notifications: { reviewQueues: true } }))
      .mockResolvedValueOnce(settings({ notifications: { reviewQueues: false } }))
    const wrapper = await mountPage()
    const name = wrapper.get<HTMLInputElement>('#account-name')
    await name.setValue('Unsaved name')
    accountOpsApi.updatePreferences.mockRejectedValueOnce(new Error('offline'))
    const summary = wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]')
    await summary.setValue(false)
    await flushPromises()
    expect(summary.element.checked).toBe(false)
    expect(name.element.value).toBe('Unsaved name')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each([
    ['ADMIN', '/student/home'],
    ['STUDENT', '/admin/dashboard'],
  ] as const)(
    'links dual-role accounts from %s to their other workspace without enabling deletion',
    async (role, path) => {
      currentRoute.value = { meta: { roles: [role] } }
      auth.roles = ['ADMIN', 'STUDENT']
      const wrapper = await mountPage()
      expect(wrapper.get('[data-testid="account-switch-workspace"]').attributes('href')).toBe(path)
      expect(wrapper.find('[data-testid="account-delete"]').exists()).toBe(false)
    },
  )

  it('keeps learner settings and admin preferences available together with admin deletion rules', async () => {
    auth.roles = ['ADMIN', 'STUDENT']
    accountOpsApi.settings.mockResolvedValue(settings({ notifications: { reviewQueues: true } }))
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="account-goal-20"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="account-hints"]').exists()).toBe(true)
    expect(wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]').element.checked).toBe(true)
    expect(wrapper.find('[data-testid="account-delete"]').exists()).toBe(false)
  })

  it('prevents competing writes while a password change replaces the session and retires email links', async () => {
    const change = deferred<{ token: string }>()
    accountOpsApi.settings.mockResolvedValueOnce(settings({ pendingEmail: 'new@example.com' }))
    accountOpsApi.changePassword.mockReturnValueOnce(change.promise)
    const wrapper = await mountPage()
    await wrapper.get('#account-name').setValue('Draft')
    await submitPasswordChange(wrapper)
    for (const action of ['save', 'delete', 'change-email', 'email-cancel', 'email-resend']) {
      expect(wrapper.get(`[data-testid="account-${action}"]`).attributes('disabled'), action).toBeDefined()
    }
    await wrapper.get('#account-profile-form').trigger('submit')
    expect(accountOpsApi.updateProfile).not.toHaveBeenCalled()
    change.resolve({ token: 'fresh-token' })
    await flushPromises()
    expect(wrapper.find('#account-email-pending').exists()).toBe(false)
    expect(wrapper.get('[data-testid="account-delete"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('#account-name').element.value).toBe('Draft')
  })

  it('waits for a profile save to finish before changing the password', async () => {
    const save = deferred<CurrentUserResponse>()
    accountOpsApi.updateProfile.mockReturnValueOnce(save.promise)
    const wrapper = await mountPage()
    await wrapper.get('#account-name').setValue('New name')
    await wrapper.get('#account-profile-form').trigger('submit')
    await submitPasswordChange(wrapper)
    expect(accountOpsApi.changePassword).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="account-change-password"]').attributes('disabled')).toBeDefined()
    save.resolve(accountOf('New name'))
    await flushPromises()
    expect(wrapper.get('[data-testid="account-change-password"]').attributes('disabled')).toBeUndefined()
  })

  it('says that a waiting email change ended with the old password', async () => {
    accountOpsApi.settings.mockResolvedValue(settings({ pendingEmail: 'new@example.com' }))
    accountOpsApi.changePassword.mockResolvedValue({ token: 'fresh-token' })
    const wrapper = await mountPage()
    await submitPasswordChange(wrapper)
    await flushPromises()
    expect(wrapper.find('[data-testid="account-email-pending"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('Your email change to new@example.com was cancelled.')
  })

  it('changes the password, keeps this session with the new token and clears the form', async () => {
    accountOpsApi.changePassword.mockResolvedValue({ token: 'fresh-token' })
    const wrapper = await mountPage()

    await submitPasswordChange(wrapper)
    await flushPromises()

    expect(auth.replaceAccessToken).toHaveBeenCalledWith('fresh-token', getAuthSessionVersion())
    expect(wrapper.find('[data-testid="toast"]').text()).toBe('Password changed.')
    for (const id of ['#account-currentPassword', '#account-newPassword', '#account-confirmPassword']) {
      expect(wrapper.get<HTMLInputElement>(id).element.value, id).toBe('')
    }
    expect(wrapper.get<HTMLButtonElement>('[data-testid="account-change-password"]').element.disabled).toBe(true)
  })

  it('keeps hint controls working and shows the new session date after a password change', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    accountOpsApi.changePassword.mockResolvedValue({ token: 'fresh-token' })
    auth.replaceAccessToken.mockImplementationOnce((token: string) => {
      setAccessToken(token)
      return true
    })
    const wrapper = await mountPage()
    accountOpsApi.session.mockResolvedValueOnce({ signedInAt: '2026-05-18T09:30:00' })
    await submitPasswordChange(wrapper)
    await flushPromises()

    await wrapper.get('[data-testid="hint-mode-off"]').trigger('click')
    await flushPromises()
    expect(hintApi.setMode).toHaveBeenCalledExactlyOnceWith('OFF')
    expect(wrapper.get('[data-testid="hint-mode-off"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="account-device"]').text()).toContain('signed in since 18 May')
  })

  it('keeps Change password off until all three fields are filled', async () => {
    const wrapper = await mountPage()
    const button = () => wrapper.get<HTMLButtonElement>('[data-testid="account-change-password"]').element

    expect(button().disabled).toBe(true)
    await wrapper.get('#account-currentPassword').setValue('OldPassword1!')
    await wrapper.get('#account-newPassword').setValue('NewPassword1!')
    expect(button().disabled).toBe(true)
    await wrapper.get('#account-confirmPassword').setValue('NewPassword1!')
    expect(button().disabled).toBe(false)
    await wrapper.get('#account-newPassword').setValue('  ')
    expect(button().disabled).toBe(true)
  })

  it('says under Current password when it is wrong, and keeps the button off until it changes', async () => {
    accountOpsApi.changePassword.mockRejectedValue(apiStatusError(400, 'Current password is incorrect.'))
    const wrapper = await mountPage()
    const button = () => wrapper.get<HTMLButtonElement>('[data-testid="account-change-password"]').element

    await submitPasswordChange(wrapper)
    await flushPromises()

    expect(wrapper.get('#account-currentPassword-error').text()).toBe(
      'That’s not your current password. Check it and try again.',
    )
    expect(wrapper.get('#account-currentPassword').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('#account-currentPassword').attributes('aria-describedby')).toBe('account-currentPassword-error')
    // Said at the field only, not again for the whole form.
    expect(wrapper.find('#account-password-form .callout.is-danger').exists()).toBe(false)
    expect(button().disabled).toBe(true)
    expect(wrapper.get<HTMLInputElement>('#account-newPassword').element.value).toBe('NewPassword1!')

    await wrapper.get('#account-currentPassword').setValue('OldPassword2!')
    expect(wrapper.find('#account-currentPassword-error').exists()).toBe(false)
    expect(button().disabled).toBe(false)
  })

  it('leads someone who has forgotten the password to a reset link, from both places that ask for it', async () => {
    const wrapper = await mountPage()
    expect(wrapper.findAll('a[href="/forgot-password"]')).toHaveLength(1)
    await buttonNamed(wrapper, 'Change email').trigger('click')
    expect(wrapper.findAll('a[href="/forgot-password"]')).toHaveLength(2)
  })

  it.each([
    ['Too many wrong passwords. Please try again later.', 'Too many wrong passwords. Try again in 15 min.'],
    [
      'You are doing that too often. Please wait a moment and try again.',
      'You are doing that too often. Try again in 15 min.',
    ],
  ])('says how long a pause lasts, and what for (%s)', async (message, shown) => {
    accountOpsApi.changePassword.mockRejectedValueOnce({
      response: { status: 429, headers: { 'retry-after': '888' }, data: { message } },
    })
    const wrapper = await mountPage()
    await submitPasswordChange(wrapper)
    await flushPromises()
    expect(wrapper.get('#account-password-form [role="alert"]').text()).toContain(shown)
  })

  it('takes back what it said about a password field as soon as that field is edited', async () => {
    const wrapper = await mountPage()
    await wrapper.get('#account-currentPassword').setValue('OldPassword1!')
    await wrapper.get('#account-newPassword').setValue('short')
    await wrapper.get('#account-confirmPassword').setValue('other')
    await wrapper.get('#account-password-form').trigger('submit')
    expect(wrapper.find('#account-newPassword-error').exists()).toBe(true)
    expect(wrapper.find('#account-confirmPassword-error').exists()).toBe(true)

    await wrapper.get('#account-newPassword').setValue('NewPassword1!')

    expect(wrapper.find('#account-newPassword-error').exists()).toBe(false)
    // The confirmation was not edited: its message stays until it is, or until the next Change password.
    expect(wrapper.find('#account-confirmPassword-error').exists()).toBe(true)
    expect(accountOpsApi.changePassword).not.toHaveBeenCalled()
  })

  it('says any other refusal of a password change for the whole form', async () => {
    accountOpsApi.changePassword.mockRejectedValue(
      apiStatusError(400, 'New password must be different from the current password.'),
    )
    const wrapper = await mountPage()

    await submitPasswordChange(wrapper)
    await flushPromises()

    expect(wrapper.get('#account-password-form .callout.is-danger').text()).toBe(
      'New password must be different from the current password.',
    )
    expect(wrapper.find('#account-currentPassword-error').exists()).toBe(false)
  })

  it('does not apply or announce a profile save after another session starts', async () => {
    const save = deferred<CurrentUserResponse>()
    accountOpsApi.updateProfile.mockReturnValueOnce(save.promise)
    const wrapper = await mountPage()
    await wrapper.get('#account-name').setValue('Old profile')
    await wrapper.get('#account-profile-form').trigger('submit')
    setAccessToken('another-session')
    save.resolve(accountOf('Old profile'))
    await flushPromises()
    expect(auth.applySavedName).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it.each(['saved', 'refused'])(
    'settles a password change before opening the next private page (%s)',
    async (result) => {
      const guarded = await testRouter('/student/account')
      currentRoute.value = { name: 'student-account', meta: {} }
      const response = deferred<{ token: string }>()
      accountOpsApi.changePassword.mockReturnValueOnce(response.promise)
      auth.replaceAccessToken.mockImplementationOnce((token: string) => {
        setAccessToken(token)
        return true
      })
      const wrapper = await mountPage(undefined, { [routerKey]: guarded })
      await submitPasswordChange(wrapper)
      const version = getAuthSessionVersion()
      const leaving = guarded.push('/student/home')
      await flushPromises()
      expect(guarded.currentRoute.value.name).toBe('student-account')

      if (result === 'saved') {
        response.resolve({ token: 'password-token' })
        expect(await leaving).toBeUndefined()
        expect(getAuthSessionVersion()).toBeGreaterThan(version)
        expect(guarded.currentRoute.value.name).toBe('student-home')
      } else {
        response.reject(apiStatusError(400, SERVER_MESSAGE.WRONG_CURRENT_PASSWORD))
        expect(await leaving).toMatchObject({ type: NavigationFailureType.aborted })
        expect(guarded.currentRoute.value.name).toBe('student-account')
        expect(wrapper.get('#account-currentPassword-error').isVisible()).toBe(true)
      }
    },
  )

  it('rotates the access token when a password change finishes after leaving the page', async () => {
    const response = deferred<{ token: string }>()
    accountOpsApi.settings.mockResolvedValueOnce(settings({ pendingEmail: 'new@example.test' }))
    accountOpsApi.changePassword.mockReturnValueOnce(response.promise)
    const wrapper = await mountPage()
    const version = getAuthSessionVersion()
    await submitPasswordChange(wrapper)
    wrapper.unmount()
    response.resolve({ token: 'password-token' })
    await flushPromises()
    expect(auth.replaceAccessToken).toHaveBeenCalledWith('password-token', version)
    expect(auth.setEmailChangePending).toHaveBeenLastCalledWith(false)
  })

  it('ignores a stale password change response after another session starts', async () => {
    const response = deferred<{ token: string }>()
    accountOpsApi.changePassword.mockReturnValueOnce(response.promise)
    const wrapper = await mountPage()
    await submitPasswordChange(wrapper)
    setAccessToken('another-session')
    response.resolve({ token: 'password-token' })
    await flushPromises()
    expect(auth.replaceAccessToken).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('offers a fresh sign-in when a password-change response is missing', async () => {
    accountOpsApi.changePassword.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountPage()
    await submitPasswordChange(wrapper)
    await flushPromises()

    expect(wrapper.get('#account-password-form [role="alert"]').text()).toContain(
      'couldn’t confirm the password change',
    )
    expect(wrapper.get('[data-testid="account-change-password"]').attributes('disabled')).toBeDefined()
    expect(auth.logout).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="account-password-signin"]').trigger('click')
    await flushPromises()

    expect(auth.logout).toHaveBeenCalledOnce()
    expect(router.push).toHaveBeenCalledWith('/auth')
    expect(accountOpsApi.changePassword).toHaveBeenCalledTimes(1)
  })

  it('asks before an unconfirmed password change signs out over an unsaved name', async () => {
    accountOpsApi.changePassword.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountPage()
    await wrapper.get('#account-name').setValue('Draft')
    await submitPasswordChange(wrapper)
    await flushPromises()

    await wrapper.get('[data-testid="account-password-signin"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Your profile changes aren’t saved yet.')
    expect(auth.logout).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(auth.logout).toHaveBeenCalledOnce()
    expect(router.push).toHaveBeenCalledWith('/auth')
  })

  it('does not clear or redirect a newer session after an old account deletion', async () => {
    const deletion = deferred<null>()
    accountOpsApi.deleteAccount.mockReturnValueOnce(deletion.promise)
    await submitAccountDeletion()
    setAccessToken('another-session')
    deletion.resolve(null)
    await flushPromises()
    expect(auth.clearSessionInAllTabs).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('still signs out when the settings cannot be loaded', async () => {
    accountOpsApi.settings.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountPage()
    expect(wrapper.get('[role="alert"]').text()).toContain('We couldn’t load your account settings')

    await wrapper.get('[data-testid="account-sign-out"]').trigger('click')
    await flushPromises()
    expect(auth.logout).toHaveBeenCalledOnce()
    expect(router.push).toHaveBeenCalledWith('/')

    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.find('#account-name').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="account-sign-out"]')).toHaveLength(1)
  })

  it('asks before a chosen goal or a new name is lost, by leaving the page or by signing out', async () => {
    const guarded = await testRouter('/student/account')
    currentRoute.value = { name: 'student-account', meta: {} }
    const wrapper = await mountPage(undefined, { [routerKey]: guarded })
    const leave = () => guarded.push('/student/home')
    const question = () => wrapper.find('[data-testid="confirm-dialog"]')
    expect(await leave()).toBeUndefined()
    await guarded.push('/student/account')

    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    expect(await leave()).toMatchObject({ type: NavigationFailureType.aborted })
    expect(guarded.currentRoute.value.name).toBe('student-account')
    expect(question().text()).toContain('Leave without saving?')
    expect(question().text()).toContain('Your profile changes aren’t saved yet.')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(question().exists()).toBe(false)

    await wrapper.get('[data-testid="account-sign-out"]').trigger('click')
    expect(auth.logout).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(auth.logout).toHaveBeenCalledOnce()

    // Being saved, the page asked for opens after the answer and without a question.
    const saving = deferred<{ dailyGoalXp: number }>()
    xpApi.setDailyGoal.mockReturnValueOnce(saving.promise)
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    const left = vi.fn()
    void leave().then(left)
    await flushPromises()
    expect(left).not.toHaveBeenCalled()
    saving.resolve({ dailyGoalXp: 30 })
    await flushPromises()
    expect(left).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(guarded.currentRoute.value.name).toBe('student-home')
  })

  it('does not redirect when sign-out belongs to an earlier session', async () => {
    auth.logout.mockResolvedValueOnce(false)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-sign-out"]').trigger('click')
    await flushPromises()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('redirects if leaving to a protected route while sign-out is in flight', async () => {
    const signOut = deferred<boolean>()
    auth.logout.mockReturnValueOnce(signOut.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-sign-out"]').trigger('click')
    // Signing out to another protected route unmounts Account while logout is in flight.
    currentRoute.value = { meta: { roles: ['STUDENT'] } }
    wrapper.unmount()
    signOut.resolve(true)
    await flushPromises()
    expect(router.push).not.toHaveBeenCalled()
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/')
  })

  it('rolls back the daily summary switch when a concurrent token rotation cancels the request', async () => {
    auth.roles = ['ADMIN']
    accountOpsApi.settings.mockResolvedValue(settings({ notifications: { reviewQueues: true } }))
    const update = deferred<{ reviewQueues: boolean }>()
    accountOpsApi.updatePreferences.mockReturnValueOnce(update.promise)
    const wrapper = await mountPage()
    const summary = wrapper.get<HTMLInputElement>('[data-testid="account-pref-daily-summary"]')

    await summary.setValue(false)
    expect(summary.element.checked).toBe(false)
    setAccessToken('rotated-after-password-change')
    update.reject(new Error('canceled'))
    await flushPromises()

    expect(summary.element.checked).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each(['profile', 'goal'] as const)(
    'waits for both writes when %s fails first, then permits retry',
    async (first) => {
      const profileSave = deferred<CurrentUserResponse>()
      const goalSave = deferred<{ dailyGoalXp: number }>()
      accountOpsApi.updateProfile.mockReturnValue(profileSave.promise)
      xpApi.setDailyGoal.mockReturnValue(goalSave.promise)
      const wrapper = await mountPage()
      await wrapper.get('#account-name').setValue('Amira H.')
      await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
      await wrapper.get('#account-profile-form').trigger('submit')
      if (first === 'profile') profileSave.reject(new Error('Profile unavailable'))
      else goalSave.reject(new Error('Goal unavailable'))
      await flushPromises()
      const remainedBusy = wrapper.get('[data-testid="account-save"]').attributes('disabled')
      await wrapper.get('#account-profile-form').trigger('submit')
      if (first === 'profile') goalSave.resolve({ dailyGoalXp: 30 })
      else profileSave.resolve(accountOf('Amira H.'))
      await flushPromises()

      expect(remainedBusy).toBeDefined()
      expect(accountOpsApi.updateProfile).toHaveBeenCalledTimes(1)
      expect(xpApi.setDailyGoal).toHaveBeenCalledTimes(1)
      expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeUndefined()
      // The failure is the form's, not the name field's.
      const feedback = wrapper.get('[data-testid="account-save-error"]').text()
      expect(feedback).toContain(first === 'profile' ? 'Daily goal saved.' : 'Name saved.')
      expect(feedback).toContain(first === 'profile' ? 'change to Name' : 'change to Daily goal')
      expect(wrapper.find('#account-name-error').exists()).toBe(false)
      expect(wrapper.get('#account-name').attributes('aria-invalid')).toBe('false')
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
      accountOpsApi.updateProfile.mockResolvedValue(accountOf('Amira H.'))
      xpApi.setDailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
      await wrapper.get('#account-profile-form').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[data-testid="toast"]').text()).toBe('Changes saved.')
      expect(wrapper.find('[data-testid="account-save-error"]').exists()).toBe(false)
      expect(xpApi.setDailyGoal).toHaveBeenCalledTimes(first === 'goal' ? 2 : 1)
      expect(accountOpsApi.updateProfile).toHaveBeenCalledTimes(first === 'profile' ? 2 : 1)
    },
  )

  it('marks the address as changing for as long as the account has a pending change', async () => {
    await mountPage()
    expect(auth.setEmailChangePending).toHaveBeenLastCalledWith(false)
    accountOpsApi.settings.mockResolvedValueOnce(settings({ pendingEmail: 'new@example.test' }))
    await mountPage()
    expect(auth.setEmailChangePending).toHaveBeenLastCalledWith(true)
  })

  it.each([true, false])(
    'rechecks an initial account read overtaken by another tab’s email change (pending: %s)',
    async (pending) => {
      const earlier = deferred<AccountSettingsResponse>()
      const change = settings({ pendingEmail: 'new@example.test' })
      accountOpsApi.settings.mockReturnValueOnce(earlier.promise).mockResolvedValueOnce(pending ? change : settings())
      if (!pending) localStorage.setItem(storageKeys.emailChange, 'previous-mark')
      const wrapper = await mountPage()
      if (pending) localStorage.setItem(storageKeys.emailChange, 'new-mark')
      else localStorage.removeItem(storageKeys.emailChange)

      earlier.resolve(pending ? settings() : change)
      await flushPromises()

      expect(accountOpsApi.settings).toHaveBeenCalledTimes(2)
      expect(auth.setEmailChangePending).not.toHaveBeenCalledWith(!pending)
      expect(wrapper.find('[data-testid="account-email-pending"]').exists()).toBe(pending)
    },
  )

  it('does not overwrite another tab’s email change marker when only the name was saved', async () => {
    const wrapper = await mountPage()
    auth.setEmailChangePending.mockClear()
    await wrapper.get('#account-name').setValue('Amira H.')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(auth.setEmailChangePending).not.toHaveBeenCalled()
  })

  it.each([
    { switched: false, responseLost: false },
    { switched: true, responseLost: false },
    { switched: false, responseLost: true },
    { switched: true, responseLost: true },
  ])('keeps a late email change marker only for the same session %j', async ({ switched, responseLost }) => {
    const pending = deferred<{ pendingEmail: string; pendingChangeId: number }>()
    accountOpsApi.requestEmailChange.mockReturnValueOnce(pending.promise)
    const wrapper = await mountPage()
    await submitEmailChange(wrapper)
    wrapper.unmount()
    const change = { pendingEmail: 'new@example.com', pendingChangeId: 12 }
    const confirmation = deferred<AccountSettingsResponse>()
    if (responseLost) {
      accountOpsApi.settings.mockReturnValueOnce(confirmation.promise)
      pending.reject({ request: {} })
      await flushPromises()
      expect(accountOpsApi.settings).toHaveBeenCalledTimes(2)
    }
    if (switched) setAccessToken('other-session')
    if (responseLost) confirmation.resolve(settings(change))
    else pending.resolve(change)
    await flushPromises()
    expect(auth.setEmailChangePending).toHaveBeenLastCalledWith(!switched)
    expect(accountOpsApi.requestEmailChange).toHaveBeenCalledOnce()
  })

  it('says what a lower goal earned even when the name could not be saved with it', async () => {
    const wrapper = await mountPage()
    accountOpsApi.updateProfile.mockRejectedValueOnce(apiStatusError(400, 'Enter your name.'))
    xpApi.setDailyGoal.mockResolvedValueOnce({
      dailyGoalXp: 10,
      bonusXp: 5,
      newBadges: ['XP_STARTER'],
      rankUp: { rank: 2, rankXp: 100, nextRankXp: 200 },
    })
    await wrapper.get('#account-name').setValue('Amira H.')
    await wrapper.get('[data-testid="account-goal-10"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="account-save-error"]').text()).toContain(
      'Daily goal saved. You reached today’s goal: +5 XP. You reached Rank 2 · Explorer. New badge: XP Starter',
    )
  })

  it('says that the goal was saved, and what it earned, when the refused name was already taken back', async () => {
    const nameSave = deferred<CurrentUserResponse>()
    accountOpsApi.updateProfile.mockReturnValueOnce(nameSave.promise)
    xpApi.setDailyGoal.mockResolvedValueOnce({ dailyGoalXp: 10, bonusXp: 5 })
    const wrapper = await mountPage()
    const name = wrapper.get<HTMLInputElement>('#account-name')
    const before = name.element.value
    await name.setValue('Amira H.')
    await wrapper.get('[data-testid="account-goal-10"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await name.setValue(before)
    nameSave.reject(apiStatusError(400, 'Enter your name.'))
    await flushPromises()

    expect(wrapper.find('[data-testid="account-save-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Daily goal saved. You reached today’s goal: +5 XP.')
  })

  it('refreshes an initial goal read invalidated by a change in another tab', async () => {
    const earlier = deferred<{ dailyGoalXp: number }>()
    xpApi.dailyGoal.mockReturnValueOnce(earlier.promise).mockResolvedValue({ dailyGoalXp: 30 })
    const wrapper = await mountPage()
    receiveDataChange('progress')
    await flushPromises()
    earlier.resolve({ dailyGoalXp: 20 })
    await flushPromises()
    expect(wrapper.get('[data-testid="account-goal-30"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
  })

  it('keeps the original goal selected again during a save even after an older reload returns', async () => {
    const wrapper = await mountPage()
    const earlier = deferred<{ dailyGoalXp: number }>()
    xpApi.dailyGoal.mockReturnValueOnce(earlier.promise)
    receiveDataChange('progress')
    await flushPromises()
    const save = deferred<{ dailyGoalXp: number }>()
    xpApi.setDailyGoal.mockReturnValueOnce(save.promise)
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await wrapper.get('[data-testid="account-goal-20"]').trigger('click')
    save.resolve({ dailyGoalXp: 30 })
    await flushPromises()
    earlier.resolve({ dailyGoalXp: 20 })
    await flushPromises()
    expect(wrapper.get('[data-testid="account-goal-20"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeUndefined()
  })

  it('follows a daily goal set in another tab, unless another one is waiting to be saved here', async () => {
    const wrapper = await mountPage()
    const pressed = (goal: number) => wrapper.get(`[data-testid="account-goal-${goal}"]`).attributes('aria-pressed')
    xpApi.dailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
    receiveDataChange('progress')
    await flushPromises()
    expect(pressed(30)).toBe('true')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="account-goal-10"]').trigger('click')
    xpApi.dailyGoal.mockClear()
    receiveDataChange('progress')
    await flushPromises()
    expect(xpApi.dailyGoal).not.toHaveBeenCalled()
    expect(pressed(10)).toBe('true')

    // Abandon the draft. Several updates while editing only need one fresh read.
    xpApi.dailyGoal.mockResolvedValue({ dailyGoalXp: 20 })
    receiveDataChange('progress')
    await flushPromises()
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await flushPromises()
    expect(xpApi.dailyGoal).toHaveBeenCalledOnce()
    expect(pressed(20)).toBe('true')
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
  })

  it('keeps an untouched profile quiet, including submission with Enter', async () => {
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(accountOpsApi.updateProfile).not.toHaveBeenCalled()
    expect(xpApi.setDailyGoal).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it.each(['name', 'goal'] as const)(
    'reports a refused %s change and skips a write when reverting to the saved value',
    async (field) => {
      const wrapper = await mountPage()
      const update = field === 'name' ? accountOpsApi.updateProfile : xpApi.setDailyGoal
      update.mockRejectedValueOnce(apiStatusError(400, 'Change refused.'))
      if (field === 'name') await wrapper.get('#account-name').setValue('New name')
      else await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
      await wrapper.get('#account-profile-form').trigger('submit')
      await flushPromises()
      const label = field === 'name' ? 'Name' : 'Daily goal'
      expect(wrapper.get('[data-testid="account-save-error"]').text()).toBe(`Couldn’t save ${label}. Change refused.`)

      if (field === 'name') await wrapper.get('#account-name').setValue('Amira Hassan')
      else await wrapper.get('[data-testid="account-goal-20"]').trigger('click')
      expect(wrapper.find('[data-testid="account-save-error"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeDefined()
      await wrapper.get('#account-profile-form').trigger('submit')
      expect(update).toHaveBeenCalledOnce()

      // Changing the other field does not bring back what was said about the one taken back.
      if (field === 'name') await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
      else await wrapper.get('#account-name').setValue('New name')
      expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.find('[data-testid="account-save-error"]').exists()).toBe(false)
    },
  )

  it.each([true, false])(
    'opens the next page after a refused save only if the change was taken back (%s)',
    async (takenBack) => {
      const guarded = await testRouter('/student/account')
      currentRoute.value = { name: 'student-account', meta: {} }
      const save = deferred<CurrentUserResponse>()
      accountOpsApi.updateProfile.mockReturnValueOnce(save.promise)
      const wrapper = await mountPage(undefined, { [routerKey]: guarded })
      await wrapper.get('#account-name').setValue('New name')
      await wrapper.get('#account-profile-form').trigger('submit')
      const leaving = guarded.push('/student/home')
      if (takenBack) await wrapper.get('#account-name').setValue('Amira Hassan')
      save.reject(apiStatusError(400, 'Change refused.'))
      await leaving

      expect(guarded.currentRoute.value.name).toBe(takenBack ? 'student-home' : 'student-account')
      expect(wrapper.find('[data-testid="account-save-error"]').exists()).toBe(!takenBack)
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    },
  )

  it('still lets the learner restore the original goal after a lost response followed by a refusal', async () => {
    xpApi.setDailyGoal.mockRejectedValueOnce({ request: {} }).mockRejectedValueOnce({ response: { status: 429 } })
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="account-save-error"]').text()).toContain('Couldn’t confirm')
    await wrapper.get('[data-testid="account-goal-20"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(xpApi.setDailyGoal.mock.calls.map(([xp]) => xp)).toEqual([30, 30, 20])
  })

  it('sends the original goal again when an earlier write has an unknown outcome', async () => {
    const wrapper = await mountPage()
    const original = wrapper.get('[data-testid="account-goal-20"]')
    expect(original.attributes('aria-pressed')).toBe('true')
    xpApi.setDailyGoal.mockRejectedValueOnce(new Error('Response lost'))
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    await original.trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(xpApi.setDailyGoal.mock.calls.map(([xp]) => xp)).toEqual([30, 20])
  })

  it('keeps a newer daily-goal choice while the previous one finishes saving', async () => {
    const goalSave = deferred<{ dailyGoalXp: number }>()
    xpApi.setDailyGoal.mockReturnValue(goalSave.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    await wrapper.get('[data-testid="account-goal-10"]').trigger('click')
    goalSave.resolve({ dailyGoalXp: 30 })
    await flushPromises()

    expect(wrapper.get('[data-testid="account-goal-10"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="account-save"]').attributes('disabled')).toBeUndefined()
    xpApi.setDailyGoal.mockResolvedValue({ dailyGoalXp: 10 })
    await wrapper.get('#account-profile-form').trigger('submit')
    await flushPromises()
    expect(xpApi.setDailyGoal).toHaveBeenLastCalledWith(10)
    expect(accountOpsApi.updateProfile).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'rechecks an uncertain goal in a reopened account only for the original session (switched=%s)',
    async (switched) => {
      const goal = deferred<never>()
      xpApi.setDailyGoal.mockReturnValueOnce(goal.promise)
      const first = await mountPage()
      await first.get('[data-testid="account-goal-30"]').trigger('click')
      await first.get('#account-profile-form').trigger('submit')
      first.unmount()
      if (switched) setAccessToken('new-session')
      const current = await mountPage()
      xpApi.dailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
      goal.reject({ request: {} })
      await flushPromises()
      expect(xpApi.dailyGoal).toHaveBeenCalledTimes(switched ? 2 : 3)
      expect(current.get('[data-testid="account-goal-30"]').attributes('aria-pressed')).toBe(String(!switched))
    },
  )

  it('still applies a saved name to the same session after the page was left, so the header shows it', async () => {
    const profileSave = deferred<CurrentUserResponse>()
    const goalSave = deferred<{ dailyGoalXp: number }>()
    accountOpsApi.updateProfile.mockReturnValue(profileSave.promise)
    xpApi.setDailyGoal.mockReturnValue(goalSave.promise)
    const wrapper = await mountPage()
    const version = getAuthSessionVersion()
    await wrapper.get('#account-name').setValue('Amira H.')
    await wrapper.get('[data-testid="account-goal-30"]').trigger('click')
    await wrapper.get('#account-profile-form').trigger('submit')
    wrapper.unmount()
    profileSave.resolve(accountOf('Amira H.'))
    goalSave.resolve({ dailyGoalXp: 30 })
    await flushPromises()
    // The store itself refuses an update for another account or session.
    expect(auth.applySavedName).toHaveBeenCalledExactlyOnceWith(accountOf('Amira H.'), version)
  })
})
