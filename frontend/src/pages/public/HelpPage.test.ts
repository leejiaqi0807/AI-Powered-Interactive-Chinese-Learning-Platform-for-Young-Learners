import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { setAccessToken } from '@/api/http'
import type { publicApi } from '@/api/services'
import { i18n } from '@/plugins/i18n'
import { deferred, EXPANDING_EMAIL, publicSettings, toastMessageStub } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'

const mocks = vi.hoisted(() => ({
  sendHelpMessage: vi.fn<typeof publicApi.sendHelpMessage>(),
  platformSettings: vi.fn<typeof publicApi.platformSettings>(),
  roles: [] as string[],
}))
const router = vi.hoisted(() => ({ route: { query: {} as Record<string, unknown>, hash: '' } }))

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ roles: mocks.roles }) }))
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => router.route,
}))

vi.mock('@/api/services', () => ({
  publicApi: { sendHelpMessage: mocks.sendHelpMessage, platformSettings: mocks.platformSettings },
}))

import HelpPage from './HelpPage.vue'

const TOPIC_IDS = ['getting-started', 'learning', 'your-account', 'ai-and-safety']
const SEND = '[data-testid="help-send"]'
const RESULTS = '[data-testid="help-search-results"]'
const TOAST = '[data-testid="toast"]'
const NETWORK_FAILURE = { request: {} }
const CREATED = { number: 1001, email: 'mei@example.com' }

function mountPage(attachTo?: HTMLElement): VueWrapper {
  return mount(HelpPage, {
    attachTo,
    global: {
      stubs: {
        IconGlyph: true,
        AppToast: toastMessageStub,
      },
    },
  })
}

async function fillForm(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('#help-email').setValue(' Mei@Example.com ')
  await wrapper.get('#help-topic').setValue('LEARNING')
  await wrapper.get('#help-message').setValue('  I cannot open my lesson.  ')
}

async function sendForm(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('form.help-form').trigger('submit')
  await flushPromises()
}

async function submitVisitorMessage(attachTo?: HTMLElement) {
  const wrapper = mountPage(attachTo)
  await fillForm(wrapper)
  await sendForm(wrapper)
  return wrapper
}

function questions(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.help-questions h3').map((question) => question.text())
}

beforeEach(() => {
  setAccessToken(null)
  mocks.roles = []
  mocks.platformSettings.mockResolvedValue(
    publicSettings({
      aiProviders: ['openai'],
      textConversationAvailable: true,
      learningPlanAvailable: true,
      handwritingProvider: 'openai',
      pronunciationAvailable: true,
      emailDeliveryAvailable: true,
    }),
  )
  router.route = reactive({ query: {}, hash: '' })
})

describe('HelpPage (FRSUP01)', () => {
  it('offers the private inbox to a learner with both roles and hides it from admin-only accounts', async () => {
    mocks.roles = ['ADMIN']
    expect(mountPage().find('a[href="/student/support"]').exists()).toBe(false)
    mocks.roles = ['ADMIN', 'STUDENT']
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findAll('a[href="/student/support"]')).toHaveLength(1)
  })

  it('confirms the ticket without promising delivery when the mail status is unknown', async () => {
    mocks.platformSettings.mockRejectedValue(NETWORK_FAILURE)
    mocks.sendHelpMessage.mockResolvedValue(CREATED)
    const wrapper = await submitVisitorMessage()
    expect(wrapper.get(TOAST).text()).toBe('Message sent')
    expect(wrapper.get('[data-testid="help-sent"]').text()).toContain('Request #1001')
    expect(wrapper.get('[data-testid="help-sent"]').text()).toContain('mei@example.com')
    expect(wrapper.text()).not.toContain('within 2 working days')
    expect(wrapper.text()).not.toContain('Email replies are paused')
  })

  it('keeps visitor requests open without promising a delivery time when mail is paused', async () => {
    mocks.platformSettings.mockResolvedValue(publicSettings({ emailDeliveryAvailable: false }))
    mocks.sendHelpMessage.mockResolvedValue(CREATED)
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.get('#contact').text()).toContain('Email replies are paused')
    await fillForm(wrapper)
    await sendForm(wrapper)
    expect(wrapper.get('[data-testid="help-sent"]').text()).toContain('Request #1001')
    expect(wrapper.get('[data-testid="help-sent"]').text()).toContain('mei@example.com')
    expect(wrapper.text()).not.toContain('within 2 working days')
  })

  it('lists the questions by topic, with a link to each topic, as a top-level page without a breadcrumb', () => {
    const wrapper = mountPage()

    expect(wrapper.findAll('h1')).toHaveLength(1)
    for (const id of [...TOPIC_IDS, 'contact']) {
      expect(wrapper.find(`#${id}`).exists(), id).toBe(true)
      expect(wrapper.find(`a[href="#${id}"]`).exists(), `link to ${id}`).toBe(true)
    }
    expect(wrapper.findAll('.public-rail-link').map((link) => link.text())).toEqual([
      'Getting started',
      'Learning on MandarinSpark',
      'Your account',
      'AI and safety',
      'Contact us',
    ])
    expect(wrapper.find('.breadcrumb, nav[aria-label="Breadcrumb"]').exists()).toBe(false)
    expect(wrapper.find('a[href="/"]').exists()).toBe(false)
  })

  it('answers for learners only: how to create an account, and classes made by the MandarinSpark team', () => {
    const wrapper = mountPage()

    expect(questions(wrapper)).toContain('How do I create an account?')
    expect(wrapper.get('#learning').text()).toContain('Classes are themed courses made by the MandarinSpark team.')
  })

  it('says what is sent to the AI as the Privacy and Responsible AI pages do, and links to the guidance', async () => {
    const wrapper = mountPage()
    await flushPromises()
    const answer = wrapper.get('#ai-and-safety li:last-child .help-answer')

    expect(answer.text()).toContain('earlier messages in the same chat')
    expect(answer.text()).toContain('the handwriting photo you submit')
    expect(answer.text()).toContain('sends the recording and the target text to Tencent Cloud')
    expect(answer.text()).toContain('For text replies and chat summaries')
    expect(answer.text()).not.toContain('Tavus')
    expect(answer.text()).toContain(
      'Choose AI text, photo or voice access separately. Withdraw in Account. Avoid sending personal details.',
    )
    expect(answer.get('a').attributes('href')).toBe('/responsible-ai')
  })

  it('discloses Tavus live calls in the AI FAQ only when the server names a live-call deployment', async () => {
    mocks.platformSettings.mockResolvedValue(
      publicSettings({ aiProviders: ['openai'], liveVideoDeploymentId: 'example' }),
    )
    const wrapper = mountPage()
    expect(wrapper.get('#ai-and-safety li:last-child .help-answer').text()).not.toContain('Tavus')
    await flushPromises()
    expect(wrapper.get('#ai-and-safety li:last-child .help-answer').text()).toContain(
      'Tavus receives the call audio and any recent messages',
    )
  })

  it('marks every contact field as required', () => {
    const wrapper = mountPage()

    for (const id of ['help-email', 'help-topic', 'help-message']) {
      expect(wrapper.get(`#${id}`).attributes('required'), id).toBeDefined()
      expect(wrapper.get(`label[for="${id}"] .required-mark`).text(), id).toBe('*')
    }
  })

  it('keeps the AI data answer specific to enabled features', async () => {
    mocks.platformSettings.mockResolvedValue(
      publicSettings({
        aiProviders: ['deepseek'],
        handwritingProvider: null,
        textConversationAvailable: false,
        pronunciationAvailable: false,
      }),
    )
    const wrapper = mountPage()
    await flushPromises()
    const answer = wrapper.get('#ai-and-safety li:last-child .help-answer').text()
    expect(answer).toContain('your question')
    expect(answer).not.toMatch(/handwriting|Tencent Cloud|plan goal|Tavus/)
  })

  it('checks a field when the visitor leaves it and keeps Send message off until the error is fixed', async () => {
    const wrapper = mountPage()
    const email = wrapper.get('#help-email')
    expect(wrapper.get(SEND).attributes('disabled')).toBeUndefined()

    await email.trigger('blur')
    expect(wrapper.get('#help-email-error').text()).toBe('Enter your email address.')
    expect(email.attributes('aria-invalid')).toBe('true')
    expect(email.attributes('aria-describedby')).toBe('help-email-error')
    expect(wrapper.get(SEND).attributes('disabled')).toBeDefined()

    // Typing is checked again only because the field shows an error.
    await email.setValue('aisyah.k@example')
    expect(wrapper.get('#help-email-error').text()).toBe('Enter a full email address, like name@example.com.')
    await email.setValue('aisyah.k@example.com')
    expect(wrapper.find('#help-email-error').exists()).toBe(false)
    expect(email.attributes('aria-invalid')).toBe('false')
    expect(wrapper.get(SEND).attributes('disabled')).toBeUndefined()

    // A field that has not been left yet is not judged while the visitor types.
    await wrapper.get('#help-message').setValue('   ')
    expect(wrapper.find('#help-message-error').exists()).toBe(false)
    await wrapper.get('#help-message').trigger('blur')
    expect(wrapper.get('#help-message-error').text()).toBe('Describe what happened so we can help.')
    expect(wrapper.get('#help-message').attributes('aria-describedby')).toBe('help-message-error help-message-hint')
    expect(wrapper.get(SEND).attributes('disabled')).toBeDefined()
  })

  it('checks the length of the submitted address before opening a ticket', async () => {
    const wrapper = mountPage()
    await fillForm(wrapper)
    await wrapper.get('#help-email').setValue(EXPANDING_EMAIL)
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage).not.toHaveBeenCalled()
    expect(wrapper.get('#help-email').attributes('aria-invalid')).toBe('true')
  })

  it('checks the visitor form before sending anything', async () => {
    const wrapper = mountPage()

    await wrapper.get('#help-email').setValue('not-an-email')
    await wrapper.get('form.help-form').trigger('submit')

    expect(wrapper.get('#help-email-error').text()).toBe('Enter a full email address, like name@example.com.')
    expect(wrapper.find('#help-message-error').exists()).toBe(true)
    expect(mocks.sendHelpMessage).not.toHaveBeenCalled()
    // The fields themselves stop the address and the message at the server's limits, pasted text included.
    expect(wrapper.get('#help-email').attributes('maxlength')).toBe('150')
    expect(wrapper.get('#help-message').attributes('maxlength')).toBe('4000')
  })

  it('shows a field error in the language the visitor switches to', async () => {
    const wrapper = mountPage()
    await wrapper.get('#help-message').trigger('blur')

    i18n.global.locale.value = 'ms'
    await flushPromises()

    expect(wrapper.get('#help-message-error').text()).toBe('Terangkan apa yang berlaku supaya kami dapat membantu.')
  })

  it('keeps the typed message when only the address is wrong, and marks the address alone', async () => {
    const wrapper = mountPage(document.body)
    await wrapper.get('#help-message').setValue('My new password does not work.')
    await wrapper.get('#help-email').setValue('aisyah.k@example')
    await wrapper.get('#help-email').trigger('blur')

    await sendForm(wrapper)

    expect(wrapper.get('#help-email-error').text()).toBe('Enter a full email address, like name@example.com.')
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.value).toBe('My new password does not work.')
    expect(wrapper.find('#help-message-error').exists()).toBe(false)
    expect(wrapper.get('#help-message').attributes('aria-invalid')).toBe('false')
    expect(document.activeElement).toBe(wrapper.get('#help-email').element)
    expect(mocks.sendHelpMessage).not.toHaveBeenCalled()
  })

  it('starts with an empty form', () => {
    const wrapper = mountPage()

    expect(wrapper.get<HTMLInputElement>('#help-email').element.value).toBe('')
    expect(wrapper.get<HTMLSelectElement>('#help-topic').element.value).toBe('ACCOUNT')
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.value).toBe('')
  })

  it('opens the form on the topic a link asks for, as the Safety centre’s “Report a concern” does', async () => {
    router.route.query = { topic: 'SAFETY' }
    const wrapper = mountPage()

    const topic = wrapper.get<HTMLSelectElement>('#help-topic')
    expect(topic.element.value).toBe('SAFETY')
    expect(topic.element.selectedOptions[0]!.text).toBe('Safety concern')

    // A link to another topic while the page is open chooses that one.
    router.route.query = { topic: 'AI_HELPER' }
    await flushPromises()
    expect(topic.element.value).toBe('AI_HELPER')
  })

  it('starts the message with the request a support e-mail links from', async () => {
    router.route.query = { request: '1046' }
    mocks.sendHelpMessage.mockResolvedValue(CREATED)
    const wrapper = mountPage()
    const message = wrapper.get<HTMLTextAreaElement>('#help-message')
    expect(message.element.value).toBe('About request #1046: ')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(message.element.value).toBe('Mengenai permintaan #1046: ')
    i18n.global.locale.value = 'en'
    await flushPromises()

    // The number alone says nothing yet.
    await wrapper.get('#help-email').setValue('mei@example.com')
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage).not.toHaveBeenCalled()
    await message.setValue('About request #1046: It still does not work.')
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage.mock.lastCall?.[0]).toMatchObject({
      message: 'About request #1046: It still does not work.',
    })
  })

  it('recognises the full range of numbers issued by the support queue', () => {
    router.route.query = { request: '2147483647' }
    expect(mountPage().get<HTMLTextAreaElement>('#help-message').element.value).toBe('About request #2147483647: ')
  })

  it.each(['<b>1</b>', '0', '2147483648'])('ignores an invalid request number %s', (request) => {
    router.route.query = { request }
    expect(mountPage().get<HTMLTextAreaElement>('#help-message').element.value).toBe('')
  })

  it.each([['BILLING'], ['safety'], ['<script>'], [['SAFETY', 'OTHER']]])(
    'ignores a topic the form does not offer (%j)',
    (asked) => {
      router.route.query = { topic: asked }
      const wrapper = mountPage()

      expect(wrapper.get<HTMLSelectElement>('#help-topic').element.value).toBe('ACCOUNT')
    },
  )

  it('sends a message, says so in a toast and shows where the reply will go in place of the form', async () => {
    mocks.sendHelpMessage.mockResolvedValue(CREATED)
    const wrapper = await submitVisitorMessage(document.body)

    expect(mocks.sendHelpMessage).toHaveBeenCalledWith(
      {
        email: 'mei@example.com',
        topic: 'LEARNING',
        message: 'I cannot open my lesson.',
        language: 'en',
      },
      expect.any(String),
    )
    expect(wrapper.get(TOAST).text()).toBe('Message sent. We’ll reply by email within 2 working days.')
    const sent = wrapper.get('[data-testid="help-sent"]')
    expect(sent.get('h3').text()).toBe('Message sent')
    expect(sent.get('p').text()).toBe('We’ll reply to mei@example.com within 2 working days.')
    // The form made way for the confirmation: the focus waits on the next step there.
    expect(document.activeElement).toBe(wrapper.get('[data-testid="help-send-another"]').element)
  })

  it('shows no toast when the message could not be sent', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce(NETWORK_FAILURE)
    const wrapper = await submitVisitorMessage()

    expect(wrapper.get(TOAST).text()).toBe('')
  })

  it('sends the language the visitor reads the page in, so the e-mailed replies use it', async () => {
    mocks.sendHelpMessage.mockResolvedValue(CREATED)
    i18n.global.locale.value = 'zh-CN'
    await submitVisitorMessage()

    expect(mocks.sendHelpMessage).toHaveBeenCalledWith(
      expect.objectContaining({ language: 'zh-CN' }),
      expect.any(String),
    )
  })

  it('goes back to the form in place with "Send another message", keeping the address and topic', async () => {
    mocks.sendHelpMessage.mockResolvedValue(CREATED)
    const wrapper = await submitVisitorMessage(document.body)

    await wrapper.get('[data-testid="help-send-another"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="help-sent"]').exists()).toBe(false)
    expect(wrapper.get(TOAST).text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#help-email').element.value).toBe('Mei@Example.com')
    expect(wrapper.get<HTMLSelectElement>('#help-topic').element.value).toBe('LEARNING')
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.value).toBe('')
    expect(wrapper.find('#help-message-error').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('#help-message').element)
  })

  it('keeps everything typed when sending fails, and the same button sends it again as Try again', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce(NETWORK_FAILURE)
    const wrapper = await submitVisitorMessage()

    const banner = wrapper.get('#help-send-error')
    expect(banner.attributes('role')).toBe('alert')
    expect(banner.text()).toBe(
      'We couldn’t confirm your message was received. Check your connection and try again. What you wrote is still here.',
    )
    expect(wrapper.get(SEND).text()).toBe('Try again')
    expect(wrapper.get(SEND).attributes('aria-describedby')).toBe('help-send-error')
    // (An email input drops the spaces around its value by itself.)
    expect(wrapper.get<HTMLInputElement>('#help-email').element.value).toBe('Mei@Example.com')
    expect(wrapper.get<HTMLSelectElement>('#help-topic').element.value).toBe('LEARNING')
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.value).toBe('  I cannot open my lesson.  ')

    mocks.sendHelpMessage.mockResolvedValueOnce(CREATED)
    await sendForm(wrapper)

    expect(mocks.sendHelpMessage).toHaveBeenCalledTimes(2)
    expect(mocks.sendHelpMessage.mock.calls[1]).toEqual(mocks.sendHelpMessage.mock.calls[0])
    expect(wrapper.find('[data-testid="help-sent"]').exists()).toBe(true)
    expect(wrapper.find('#help-send-error').exists()).toBe(false)
  })

  it('says what the server answered when it refused the message, in the language on screen', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce({ response: { status: 429, data: {} } })
    const wrapper = await submitVisitorMessage()

    expect(wrapper.get('#help-send-error').text()).toBe(
      'Your message was not sent. You are doing that too often. Please wait a moment and try again. What you wrote is still here.',
    )
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('#help-send-error').text()).toBe('留言未发送。操作过于频繁，请稍等片刻再试。你写的内容都还在。')
  })

  it('retries an unconfirmed message with its original language and operation ID after switching languages', async () => {
    mocks.sendHelpMessage
      .mockRejectedValueOnce(NETWORK_FAILURE)
      .mockRejectedValueOnce({ response: { status: 429 } })
      .mockResolvedValueOnce(CREATED)
    const wrapper = await submitVisitorMessage()
    const firstAttempt = mocks.sendHelpMessage.mock.calls[0]
    i18n.global.locale.value = 'zh-CN'

    await sendForm(wrapper)
    expect(mocks.sendHelpMessage.mock.calls[1]).toEqual(firstAttempt)
    expect(wrapper.get('#help-send-error').text()).toContain('暂时无法确认留言是否已收到。')
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage.mock.calls[2]).toEqual(firstAttempt)
    expect(wrapper.find('[data-testid="help-sent"]').exists()).toBe(true)
  })

  it('recognises the same pasted message when only hidden controls and the interface language change', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce(NETWORK_FAILURE).mockResolvedValueOnce(CREATED)
    const wrapper = await submitVisitorMessage()
    i18n.global.locale.value = 'ms'
    await wrapper.get('#help-message').setValue('I cannot open my le\u200bsson.')
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage).toHaveBeenCalledTimes(2)
    expect(mocks.sendHelpMessage.mock.calls[1]).toEqual(mocks.sendHelpMessage.mock.calls[0])
  })

  it('keeps an anonymous ticket retry idempotent across a session change in another tab', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce(NETWORK_FAILURE).mockResolvedValueOnce(CREATED)
    const wrapper = await submitVisitorMessage()
    setAccessToken('another-session')
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage).toHaveBeenCalledTimes(2)
    expect(mocks.sendHelpMessage.mock.calls[1]).toEqual(mocks.sendHelpMessage.mock.calls[0])
  })

  it('uses the current language and a fresh operation ID for an edited message after a lost reply', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce(NETWORK_FAILURE).mockRejectedValueOnce({ response: { status: 429 } })
    const wrapper = await submitVisitorMessage()
    const firstId = mocks.sendHelpMessage.mock.calls[0]![1]

    i18n.global.locale.value = 'ms'
    await wrapper.get('#help-message').setValue('I have a different question.')
    await sendForm(wrapper)
    expect(mocks.sendHelpMessage.mock.calls[1]![0]).toEqual(expect.objectContaining({ language: 'ms' }))
    expect(mocks.sendHelpMessage.mock.calls[1]![1]).not.toBe(firstId)
    expect(wrapper.get('#help-send-error').text()).toContain('Mesej anda tidak dihantar.')
  })

  it('keeps the banner and the busy button in place while the retry runs', async () => {
    mocks.sendHelpMessage.mockRejectedValueOnce({ response: { status: 500, data: {} } })
    const wrapper = await submitVisitorMessage()

    const resend = deferred<never>()
    mocks.sendHelpMessage.mockReturnValueOnce(resend.promise)
    await wrapper.get('form.help-form').trigger('submit')

    const button = wrapper.get(SEND)
    expect(button.text()).toBe('Sending…')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    expect(wrapper.get<HTMLInputElement>('#help-email').element.readOnly).toBe(true)
    expect(wrapper.get<HTMLSelectElement>('#help-topic').element.disabled).toBe(true)
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.readOnly).toBe(true)
    expect(wrapper.find('#help-send-error').exists()).toBe(true)

    resend.reject({ response: { status: 500, data: {} } })
    await flushPromises()

    expect(wrapper.get(SEND).attributes('disabled')).toBeUndefined()
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.readOnly).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.value).toBe('  I cannot open my lesson.  ')
  })

  it('gives the focus back to Try again when the sending button lost it, but not out of a field', async () => {
    mocks.sendHelpMessage.mockRejectedValue(NETWORK_FAILURE)
    const wrapper = mountPage(document.body)
    await fillForm(wrapper)

    // A browser takes the focus from the Send button when it is disabled for sending: nothing has the focus then.
    await sendForm(wrapper)
    const button = wrapper.get<HTMLButtonElement>(SEND)
    expect(document.activeElement).toBe(button.element)

    // Sent with Enter from a field: the visitor stays in that field.
    wrapper.get<HTMLTextAreaElement>('#help-message').element.focus()
    await sendForm(wrapper)
    expect(document.activeElement).toBe(wrapper.get('#help-message').element)
  })

  it('does not steal focus if the visitor moved elsewhere while their message was sending', async () => {
    const pending = deferred<typeof CREATED>()
    mocks.sendHelpMessage.mockReturnValueOnce(pending.promise)
    const wrapper = mountPage(document.body)
    await fillForm(wrapper)
    await wrapper.get('form.help-form').trigger('submit')
    const search = wrapper.get<HTMLInputElement>('#help-search').element
    search.focus()
    pending.resolve(CREATED)
    await flushPromises()
    expect(document.activeElement).toBe(search)
  })

  it.each([true, false])('waits for an in-flight message before leaving Help (recorded = %s)', async (recorded) => {
    const pending = deferred<typeof CREATED>()
    mocks.sendHelpMessage.mockReturnValueOnce(pending.promise)
    const { wrapper, router: navigation } = await mountAtRoute(HelpPage, '/help')
    await fillForm(wrapper)
    await wrapper.get('form.help-form').trigger('submit')
    const leaving = navigation.push('/classes')
    await flushPromises()
    expect(navigation.currentRoute.value.path).toBe('/help')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    if (recorded) pending.resolve(CREATED)
    else pending.reject(NETWORK_FAILURE)
    await leaving
    await flushPromises()
    expect(navigation.currentRoute.value.path).toBe(recorded ? '/classes' : '/help')
    if (!recorded) {
      expect(wrapper.get('#help-send-error').text()).toContain('couldn’t confirm')
      expect(wrapper.get<HTMLTextAreaElement>('#help-message').element.value).toContain('I cannot open my lesson.')
    }
    expect(mocks.sendHelpMessage).toHaveBeenCalledOnce()
  })

  it('prevents mousedown on Send from blurring an active field before submit runs', () => {
    const wrapper = mountPage()
    const event = new MouseEvent('mousedown', { cancelable: true })
    wrapper.get(SEND).element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
})

describe('HelpPage search', () => {
  it('has a labelled search field in the rail, above the topics', () => {
    const wrapper = mountPage()

    expect(wrapper.get('label[for="help-search"]').text()).toBe('Search help')
    expect(wrapper.get('.public-rail [role="search"] #help-search').attributes('type')).toBe('search')
    expect(wrapper.find('.public-rail [role="search"] + nav').exists()).toBe(true)
    expect(questions(wrapper)).toHaveLength(11)
    expect(wrapper.get('[data-testid="help-search-status"]').text()).toBe('')
  })

  it('shows the matching questions with their count, instead of the topics, until the search is cleared', async () => {
    const wrapper = mountPage(document.body)

    await wrapper.get('#help-search').setValue('  XP ')

    expect(questions(wrapper)).toEqual(['How do I earn XP?'])
    expect(wrapper.get(RESULTS).text()).toContain('1 result for “XP”')
    expect(wrapper.get('[data-testid="help-search-status"]').text()).toBe('1 result for “XP”')
    // The topics leave the rail while the results are shown; the message form stays.
    expect(wrapper.find('.public-rail nav').exists()).toBe(false)
    expect(wrapper.find('#learning').exists()).toBe(true)
    expect(wrapper.find('#getting-started').exists()).toBe(false)
    expect(wrapper.find('#contact').exists()).toBe(true)

    // A word that only an answer contains.
    await wrapper.get('#help-search').setValue('streak')
    expect(questions(wrapper)).toEqual(['How do I earn XP?'])

    await wrapper.get(`${RESULTS} button`).trigger('click')

    expect(wrapper.get<HTMLInputElement>('#help-search').element.value).toBe('')
    expect(questions(wrapper)).toHaveLength(11)
    expect(wrapper.find(RESULTS).exists()).toBe(false)
    expect(wrapper.find('.public-rail nav').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('#help-search').element)
  })

  it('counts the results in the plural', async () => {
    const wrapper = mountPage()

    await wrapper.get('#help-search').setValue('account')

    const count = questions(wrapper).length
    expect(count).toBeGreaterThan(1)
    expect(wrapper.get(`${RESULTS} p`).text()).toBe(`${count} results for “account”`)
  })

  it('searches the text of the language on screen', async () => {
    i18n.global.locale.value = 'zh-CN'
    const wrapper = mountPage()

    await wrapper.get('#help-search').setValue('密码')

    expect(questions(wrapper)).toEqual(['我忘记了密码'])
  })

  it('says that nothing matches and points to the message form below, which stays', async () => {
    const wrapper = mountPage()

    await wrapper.get('#help-search').setValue('refund')

    expect(wrapper.get(`${RESULTS} p`).text()).toBe(
      'No results for “refund”. Try another word, or send us a message below.',
    )
    expect(questions(wrapper)).toEqual([])
    for (const id of TOPIC_IDS) expect(wrapper.find(`#${id}`).exists(), id).toBe(false)
    expect(wrapper.find('form.help-form').exists()).toBe(true)
  })

  it('shortens a long search in the result line', async () => {
    const wrapper = mountPage()

    await wrapper.get('#help-search').setValue('x'.repeat(60))

    expect(wrapper.get(`${RESULTS} p`).text()).toContain(`“${'x'.repeat(40)}…”`)
    await wrapper.get('#help-search').setValue(`${'字'.repeat(39)}𠀀内容`)
    expect(wrapper.get(`${RESULTS} p`).text()).toContain(`“${'字'.repeat(39)}…”`)
  })

  it('tracks the topic in view when a language switch moves the questions without a scroll', async () => {
    let learningTop = 100
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.id === 'getting-started' ? -200 : this.id === 'learning' ? learningTop : 300
      return new DOMRect(0, top, 100, 200)
    })
    const wrapper = mountPage(document.body)
    await flushPromises()
    expect(wrapper.get('a[href="#getting-started"]').attributes('aria-current')).toBe('location')
    learningTop = -10
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('a[href="#learning"]').attributes('aria-current')).toBe('location')
  })

  it('re-evaluates the active rail topic after clearing a search and follows same-page router hash updates', async () => {
    const tops: Record<string, number> = {
      'getting-started': 0,
      learning: 300,
      'your-account': 600,
      'ai-and-safety': 900,
      contact: 1200,
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, tops[this.id] ?? 0, 100, 200)
    })
    const wrapper = mountPage(document.body)
    router.route.hash = '#contact'
    await flushPromises()
    expect(wrapper.get('a[href="#contact"]').attributes('aria-current')).toBe('location')

    await wrapper.get('#help-search').setValue('refund')
    await flushPromises()
    expect(wrapper.find('.public-rail nav').exists()).toBe(false)

    await wrapper.get(`${RESULTS} button`).trigger('click')
    await flushPromises()
    expect(wrapper.get('a[href="#getting-started"]').attributes('aria-current')).toBe('location')
    expect(wrapper.get('a[href="#contact"]').attributes('aria-current')).toBeUndefined()
  })
})
