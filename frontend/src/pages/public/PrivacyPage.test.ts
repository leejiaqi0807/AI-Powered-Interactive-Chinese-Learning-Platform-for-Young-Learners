import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/plugins/i18n'

const mocks = vi.hoisted(() => ({ platformSettings: vi.fn() }))

vi.mock('vue-router', async () => ({
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => ({ hash: '' }),
}))
vi.mock('@/api/services', () => ({ publicApi: { platformSettings: mocks.platformSettings } }))

import PrivacyPage from './PrivacyPage.vue'

const OPENAI_ONLY = /OpenAI Responses|store=false|to OpenAI/

async function mountPage(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(PrivacyPage)
  await flushPromises()
  return wrapper
}

const text = (wrapper: ReturnType<typeof mount>) => wrapper.get('#ai-provider').text()

beforeEach(() => {
  mocks.platformSettings.mockResolvedValue({
    aiDisclaimerText: 'x',
    aiProviders: ['openai'],
    pronunciationAvailable: true,
    liveVideoDeploymentId: null,
  })
})

describe('PrivacyPage', () => {
  it('has the nine sections of the notice and says when it last changed', async () => {
    const wrapper = await mountPage()

    expect(wrapper.findAll('.public-rail-link')).toHaveLength(9)
    expect(wrapper.get('.page-title-copy h1 + p').text()).toBe('Last updated 14 December 2026')
    expect(wrapper.text()).not.toMatch(/teacher|verification|Help & support/i)
  })

  it('points privacy questions to the Contact us form on the Help page', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('#privacy-contact').text()).toContain('Use the Contact us form on the Help page.')
  })

  it('lists the messages sent through the email service', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('#privacy-third-parties').text()).toContain(
      'account emails, support replies and the optional daily summary for admins.',
    )
  })
})

describe('PrivacyPage AI provider paragraph', () => {
  it('describes the OpenAI handling when the server uses OpenAI', async () => {
    const wrapper = await mountPage()

    expect(text(wrapper)).toContain('plus your level and the lesson topic')
    expect(text(wrapper)).toContain('to the OpenAI Responses API through our server')
    expect(text(wrapper)).toContain('store=false')
    expect(text(wrapper)).toContain('sends the recording and the target text to Tencent Cloud')
  })

  it('names a Chat Completions provider and promises only what holds for it', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: ['deepseek'],
      pronunciationAvailable: true,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    expect(text(wrapper)).toContain(
      'the text you submit, plus your level and the lesson topic, is sent to the Chat Completions API of DeepSeek through our server',
    )
    expect(text(wrapper)).toContain('sends the recording and the target text to Tencent Cloud')
    expect(text(wrapper)).not.toMatch(OPENAI_ONLY)
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(text(wrapper)).toContain('kepada API Chat Completions DeepSeek melalui pelayan kami')
  })

  it('names the Claude API, photos included, and makes no OpenAI promise when the server uses Anthropic', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: ['anthropic'],
      handwritingProvider: 'anthropic',
      pronunciationAvailable: true,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    expect(text(wrapper)).toContain(
      'the text or handwriting photo you submit, plus your level and the lesson topic, is sent to the Claude API of Anthropic through our server',
    )
    expect(text(wrapper)).toContain('How long Anthropic keeps requests')
    expect(text(wrapper)).not.toMatch(OPENAI_ONLY)
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(text(wrapper)).toContain('发送到 Anthropic 的 Claude API')
    expect(text(wrapper)).toContain('Anthropic 保存请求的时长')
  })

  it('shows recording handling separately while the text and photo service is unavailable', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: [],
      pronunciationAvailable: true,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    expect(text(wrapper)).toContain('The AI text and photo service is currently unavailable.')
    expect(text(wrapper)).toContain('sends the recording and the target text to Tencent Cloud')
    expect(text(wrapper)).not.toMatch(OPENAI_ONLY)
  })

  it('names no provider before the settings answer or when they fail', async () => {
    mocks.platformSettings.mockRejectedValue(new Error('offline'))

    const wrapper = await mountPage()

    expect(text(wrapper)).toContain('When the AI Helper is connected to an AI provider')
    expect(text(wrapper)).toContain('plus your level and the lesson topic')
    expect(text(wrapper)).not.toMatch(OPENAI_ONLY)
  })

  it.each([['openai'], ['deepseek'], ['unknown']])(
    'says what Talk with Xiaomei adds and how to forget it (%s)',
    async (provider) => {
      if (provider === 'unknown') mocks.platformSettings.mockRejectedValue(new Error('offline'))
      else
        mocks.platformSettings.mockResolvedValue({
          aiDisclaimerText: 'x',
          aiProviders: [provider],
          pronunciationAvailable: true,
          liveVideoDeploymentId: null,
        })

      const wrapper = await mountPage()

      const paragraphs = wrapper.findAll('#ai-provider p').map((paragraph) => paragraph.text())
      expect(paragraphs.at(-1)).toBe(
        'Talk with Xiaomei also sends your plan goal and the short notes she remembers from earlier chats; you can forget them in any chat summary.',
      )
      i18n.global.locale.value = 'zh-CN'
      await flushPromises()
      expect(text(wrapper)).toContain('“和小美聊天”还会发送你的计划目标')
    },
  )

  it('omits Xiaomei’s notes while AI text requests are disabled', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: [],
      pronunciationAvailable: true,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    expect(text(wrapper)).not.toContain('Xiaomei')
  })

  it('discloses the live call provider independently of the text service', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: [],
      pronunciationAvailable: true,
      liveVideoDeploymentId: ' example ',
    })
    const wrapper = await mountPage()
    expect(text(wrapper)).toContain('The AI text and photo service is currently unavailable.')
    expect(text(wrapper)).toContain('Tavus receives the call audio and any recent messages')
    expect(text(wrapper)).toContain('Your camera starts off.')
  })

  it('names every provider the AI features use as alternatives, where photos go, and each one’s handling', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: ['openai', 'deepseek', 'anthropic'],
      handwritingProvider: 'openai',
      pronunciationAvailable: true,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    // Each feature sends to one of them ("or"); photos only to the handwriting check's provider, never to DeepSeek.
    expect(text(wrapper)).toContain(
      'the text you submit, plus your level and the lesson topic, is sent, depending on the feature, to the Claude API of Anthropic, the Chat Completions API of DeepSeek or the OpenAI Responses API through our server',
    )
    expect(text(wrapper)).toContain(
      'A handwriting photo you submit for a check goes the same way to the OpenAI Responses API only.',
    )
    expect(text(wrapper)).not.toContain('text or handwriting photo')
    expect(text(wrapper)).toContain('How long Anthropic keeps requests')
    expect(text(wrapper)).toContain('How long DeepSeek keeps requests')
    expect(text(wrapper)).toContain('store=false')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    // The list punctuation is the browser's own (Intl.ListFormat, "or").
    expect(text(wrapper)).toMatch(
      /bergantung pada ciri, kepada API Claude oleh Anthropic, API Chat Completions DeepSeek,? atau OpenAI Responses API/,
    )
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(text(wrapper)).toContain(
      '发送到 Anthropic 的 Claude API、DeepSeek 的 Chat Completions API或OpenAI Responses API，具体取决于所用的功能',
    )
    expect(text(wrapper)).toContain('你为书写评测提交的照片也会以同样的方式发送，但只发送到 OpenAI Responses API。')
  })

  it('names no photo while the handwriting check is unavailable, whatever the providers can read', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: ['anthropic', 'deepseek'],
      handwritingProvider: null,
      pronunciationAvailable: true,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    expect(text(wrapper)).toContain('the text you submit, plus your level and the lesson topic, is sent, depending on')
    expect(text(wrapper)).not.toContain('photo')
  })

  it('leaves out the recording paragraph once the server says pronunciation checks are unavailable', async () => {
    mocks.platformSettings.mockResolvedValue({
      aiDisclaimerText: 'x',
      aiProviders: ['openai'],
      pronunciationAvailable: false,
      liveVideoDeploymentId: null,
    })

    const wrapper = await mountPage()

    expect(text(wrapper)).not.toContain('Tencent Cloud')
    expect(text(wrapper)).not.toContain('Tavus')
  })
})
