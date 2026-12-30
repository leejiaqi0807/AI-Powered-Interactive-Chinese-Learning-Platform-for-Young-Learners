import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { authApi, publicApi } from '@/api/services'
import { apiStatusError, deferred, EXPANDING_EMAIL, publicSettings, toastMessageStub } from '@/test/helpers'
import { setRecoveryEmail } from '@/components/public/recoveryEmail'

const mocks = vi.hoisted(() => ({
  forgotPassword: vi.fn<typeof authApi.forgotPassword>(),
  platformSettings: vi.fn<typeof publicApi.platformSettings>(),
}))

vi.mock('vue-router', async () => ({
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => ({ name: 'forgot-password', query: {} }),
}))

const account = vi.hoisted(() => ({ currentUser: null, activeRole: null }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => account }))
vi.mock('@/api/services', () => ({
  authApi: { forgotPassword: mocks.forgotPassword },
  publicApi: { platformSettings: mocks.platformSettings },
}))

import ForgotPasswordPage from './ForgotPasswordPage.vue'

const SUBMIT = '[data-testid="forgot-submit"]'
const SENT = '[data-testid="forgot-sent"]'

function mountPage(attachTo?: HTMLElement): VueWrapper {
  return mount(ForgotPasswordPage, {
    attachTo,
    global: {
      stubs: {
        AppBrand: true,
        IconGlyph: true,
        LanguageSwitcher: true,
        AppToast: toastMessageStub,
      },
    },
  })
}

async function send(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

async function requestResetLink() {
  const wrapper = mountPage()
  await wrapper.get('#forgot-email').setValue('mei@example.com')
  await send(wrapper)
  return wrapper
}

beforeEach(() => {
  Object.assign(account, { currentUser: null, activeRole: null })
  mocks.platformSettings.mockResolvedValue(publicSettings({ emailDeliveryAvailable: true }))
  mocks.forgotPassword.mockResolvedValue(undefined)
})

describe('ForgotPasswordPage (FRAUTH04)', () => {
  it('offers the signed-in account its own address and the way back to Account', async () => {
    Object.assign(account, { currentUser: { email: 'mei@example.com' }, activeRole: 'STUDENT' })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#forgot-email').element.value).toBe('mei@example.com')
    expect(wrapper.get('a').attributes('href')).toBe('/student/account')
    expect(wrapper.get('a').text()).toBe('Open Account')
  })

  it('blocks a paused reset and checks availability again without sending a link', async () => {
    mocks.platformSettings.mockResolvedValueOnce(publicSettings({ emailDeliveryAvailable: false }))
    setRecoveryEmail('mei@example.com')
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.get(SUBMIT).attributes('disabled')).toBeDefined()
    await send(wrapper)
    mocks.platformSettings.mockResolvedValueOnce(publicSettings({ emailDeliveryAvailable: false }))
    await wrapper.get('#forgot-paused button').trigger('click')
    await flushPromises()
    expect(wrapper.get('#forgot-paused').text()).toContain('Still unavailable. Try again in a few minutes.')
    await wrapper.get('#forgot-paused button').trigger('click')
    await flushPromises()
    expect(mocks.forgotPassword).not.toHaveBeenCalled()
    expect(wrapper.get(SUBMIT).attributes('disabled')).toBeUndefined()
    await send(wrapper)
    expect(mocks.forgotPassword).toHaveBeenCalledWith('mei@example.com')
  })

  it('moves on to the address when "Check status" finds that e-mail works again', async () => {
    mocks.platformSettings.mockResolvedValueOnce(publicSettings({ emailDeliveryAvailable: false }))
    const wrapper = mountPage(document.body)
    await flushPromises()
    const check = wrapper.get<HTMLButtonElement>('#forgot-paused button')
    check.element.focus()
    await check.trigger('click')
    await flushPromises()

    expect(wrapper.find('#forgot-paused').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('#forgot-email').element)
  })

  it('checks the address when the visitor leaves the field, and keeps the button off until it is fixed', async () => {
    const wrapper = mountPage()

    await wrapper.get('#forgot-email').setValue('not-an-email')
    await wrapper.get('#forgot-email').trigger('blur')

    expect(wrapper.get('#forgot-email-error').text()).toBe('Enter a valid email address.')
    expect(wrapper.get('#forgot-email').attributes('aria-describedby')).toBe('forgot-email-error')
    expect(wrapper.get(SUBMIT).attributes('disabled')).toBeDefined()

    await wrapper.get('#forgot-email').setValue('mei@example.com')
    expect(wrapper.find('#forgot-email-error').exists()).toBe(false)
    expect(wrapper.get(SUBMIT).attributes('disabled')).toBeUndefined()
  })

  it.each([
    ['one that is not an address', 'not-an-email'],
    ['one that lowercasing makes too long', EXPANDING_EMAIL],
  ])('sends nothing for an invalid address: %s', async (_case, address) => {
    const wrapper = mountPage()

    await wrapper.get('#forgot-email').setValue(address)
    await send(wrapper)

    expect(wrapper.get('#forgot-email-error').text()).toBe('Enter a valid email address.')
    expect(mocks.forgotPassword).not.toHaveBeenCalled()
  })

  it.each(['mei@school', '"mei..li@school"@localhost'])('accepts the stored account address %s', async (email) => {
    const wrapper = mountPage()
    await wrapper.get('#forgot-email').setValue(email)
    await send(wrapper)
    expect(mocks.forgotPassword).toHaveBeenCalledWith(email)
    expect(wrapper.find(SENT).exists()).toBe(true)
  })

  it('sends the link and says to check the inbox, with no link to open on the page', async () => {
    const wrapper = mountPage()

    await wrapper.get('#forgot-email').setValue(' Mei@Example.com ')
    await send(wrapper)

    expect(mocks.forgotPassword).toHaveBeenCalledWith('mei@example.com')
    const sent = wrapper.get(SENT)
    expect(sent.attributes('role')).toBe('status')
    expect(sent.get('strong').text()).toBe('Check your inbox')
    expect(sent.text()).toContain(
      'If an account uses this email, check your inbox for a reset link. It works once, for 60 minutes.',
    )
    expect(sent.text()).toContain('Only the newest link works. Older links expire.')
    expect(sent.find('a').exists()).toBe(false)
    // The same button now sends the link again, as a secondary action.
    expect(wrapper.get(SUBMIT).text()).toBe('Send the link again')
    expect(wrapper.get(SUBMIT).classes()).toContain('btn-secondary')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('')
  })

  it('offers support beside every sent link, as a deactivated account gets none and the page may not say so', async () => {
    const wrapper = mountPage()
    const contact = () => wrapper.find('[data-testid="forgot-contact"]')
    expect(contact().exists()).toBe(false)
    await wrapper.get('#forgot-email').setValue('mei@example.com')
    await send(wrapper)

    expect(contact().text()).toBe('No email after a few minutes? Contact us')
    expect(contact().get('a').attributes('href')).toBe('/help#contact')
    // It stays when the link cannot be sent once more.
    mocks.forgotPassword.mockRejectedValueOnce({ response: { status: 429, data: {} } })
    await send(wrapper)
    expect(wrapper.find('#forgot-send-error').exists()).toBe(true)
    expect(contact().exists()).toBe(true)
  })

  it('confirms "Send the link again" with a toast', async () => {
    const wrapper = await requestResetLink()

    await send(wrapper)

    expect(mocks.forgotPassword).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('New link requested. Check your inbox and spam folder.')
  })

  it.each(['another address', 'a failed request'])('clears a previous resend confirmation after %s', async (event) => {
    const wrapper = await requestResetLink()
    await send(wrapper)
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.text()).toContain('New link requested.')
    if (event === 'another address') {
      await wrapper.get('#forgot-email').setValue('new@example.com')
    } else {
      mocks.forgotPassword.mockRejectedValueOnce(new Error('offline'))
      await send(wrapper)
      expect(wrapper.find('#forgot-send-error').exists()).toBe(true)
    }
    expect(toast.text()).toBe('')
  })

  it('treats another address as a new request: the inbox step goes until the link is sent to it', async () => {
    const wrapper = await requestResetLink()
    // The same address, as the server reads it.
    await wrapper.get('#forgot-email').setValue('Mei@Example.com ')
    expect(wrapper.find(SENT).exists()).toBe(true)
    await wrapper.get('#forgot-email').setValue('mei.tan@example.com')

    expect(wrapper.find(SENT).exists()).toBe(false)
    expect(wrapper.get(SUBMIT).text()).toBe('Send reset link')

    await send(wrapper)

    expect(mocks.forgotPassword).toHaveBeenLastCalledWith('mei.tan@example.com')
    expect(wrapper.find(SENT).exists()).toBe(true)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('')
  })

  it.each(['success', 'failure'])('ignores a %s from a request for a previous address', async (outcome) => {
    const request = deferred<void>()
    mocks.forgotPassword.mockReturnValueOnce(request.promise)
    const wrapper = mountPage()
    await wrapper.get('#forgot-email').setValue('mei@example.com')
    await wrapper.get('form').trigger('submit')

    await wrapper.get('#forgot-email').setValue('mei.tan@example.com')
    if (outcome === 'success') request.resolve()
    else request.reject(new Error('offline'))
    await flushPromises()

    expect(wrapper.find(SENT).exists()).toBe(false)
    expect(wrapper.find('#forgot-send-error').exists()).toBe(false)
  })

  it.each([{ request: {} }, { response: { status: 500, data: {} } }])(
    'explains an unconfirmed request and keeps the address editable (%j)',
    async (reason) => {
      mocks.forgotPassword.mockRejectedValue(reason)
      const wrapper = await requestResetLink()

      expect(wrapper.get('#forgot-send-error').text()).toBe(
        'We couldn’t confirm your request. Check your inbox and spam folder before requesting another link. Only the newest link works.',
      )
      expect(wrapper.get('#forgot-send-error').attributes('role')).toBe('alert')
      expect(wrapper.get('#forgot-email').attributes('aria-invalid')).toBe('false')
      expect(wrapper.get(SUBMIT).attributes('aria-describedby')).toBe('forgot-send-error')
      expect(wrapper.get<HTMLInputElement>('#forgot-email').element.value).toBe('mei@example.com')
      expect(wrapper.find(SENT).exists()).toBe(false)
    },
  )

  it('shows the actual reason when email delivery is unavailable', async () => {
    const message = 'Email links are currently unavailable. Please try again later.'
    mocks.forgotPassword.mockRejectedValue(apiStatusError(409, message))
    const wrapper = await requestResetLink()
    expect(wrapper.get('#forgot-send-error').text()).toBe(message)
  })

  it('prevents mousedown on Submit from blurring the email field before submit runs', () => {
    const wrapper = mountPage()
    const event = new MouseEvent('mousedown', { cancelable: true })
    wrapper.get(SUBMIT).element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
})
