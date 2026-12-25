import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { publicApi } from '@/api/services'
import { aiSafetyMessages } from '@/plugins/aiSafetyMessages'
import { i18n } from '@/plugins/i18n'
import { publicSettings } from '@/test/helpers'

const mocks = vi.hoisted(() => ({
  platformSettings: vi.fn<typeof publicApi.platformSettings>(),
}))

vi.mock('vue-router', async () => (await import('@/test/helpers')).staticPageRouter)

vi.mock('@/api/services', () => ({
  publicApi: {
    platformSettings: mocks.platformSettings,
  },
}))

import ResponsibleAiPage from './ResponsibleAiPage.vue'

async function mountPage() {
  const wrapper = mount(ResponsibleAiPage, {
    global: { stubs: { IconGlyph: true } },
  })
  await flushPromises()
  return wrapper
}

function dataSectionText(wrapper: VueWrapper): string {
  return wrapper.find('#responsible-ai-data').text()
}

const OPENAI_ONLY = /OpenAI|store=false/

describe('ResponsibleAiPage (FRPUB02)', () => {
  beforeEach(() => {
    mocks.platformSettings.mockReset()
    mocks.platformSettings.mockResolvedValue(publicSettings({ aiProviders: ['openai'] }))
  })

  it('has the seven sections of the guidance in the rail', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('h1').text()).toBe('Responsible AI guidance')
    expect(wrapper.findAll('.public-rail-link').map((link) => link.text())).toEqual([
      '1.Optional support for beginners',
      '2.AI can be wrong',
      '3.How answers are bounded',
      '4.Voice, speaking and handwriting',
      '5.What is sent to the AI provider',
      '6.Safety checks',
      '7.Report an answer',
    ])
  })

  it('says who Xiaomei is the first time she is named, and nothing about teachers', async () => {
    const wrapper = await mountPage()

    const text = wrapper.get('.legal-body').text()
    expect(text).toContain('Xiaomei (the speaking partner in AI Helper)')
    expect(text.indexOf('Xiaomei')).toBe(text.indexOf('Xiaomei (the speaking partner in AI Helper)'))
    expect(text).not.toMatch(/teacher/i)
  })

  it('says under the title when the guidance was last updated, in the reader’s language', async () => {
    const wrapper = await mountPage()

    const updated = () => wrapper.get('.page-title-copy h1 + p').text()
    expect(updated()).toBe('Last updated 23 December 2026')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(updated()).toBe('Kemas kini terakhir: 23 Disember 2026')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(updated()).toBe('最后更新：2026年12月23日')
  })

  it('follows the language switch in every section', async () => {
    const wrapper = await mountPage()

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('负责任 AI 指南')
    expect(wrapper.get('#responsible-ai-limits').text()).toContain('小美（AI 助手里的口语伙伴）')
  })

  it.each([['openai'], [null]])(
    'separates browser calls from server requests with text provider %s',
    async (provider) => {
      vi.mocked(mocks.platformSettings, { partial: true }).mockResolvedValue({
        aiProviders: provider ? [provider] : undefined,
        liveVideoDeploymentId: 'example',
      })
      const text = dataSectionText(await mountPage())
      expect(text).toContain('our server')
      expect(text).toContain('your browser connects directly to Tavus')
      expect(text).not.toContain('your browser never contacts')
    },
  )

  it('describes live call data in the public guidance when the server names a live video deployment', async () => {
    mocks.platformSettings.mockResolvedValue(publicSettings({ liveVideoDeploymentId: 'example' }))
    const wrapper = await mountPage()
    expect(dataSectionText(wrapper)).toContain('The AI text and photo service is currently unavailable.')
    expect(dataSectionText(wrapper)).toContain('Tavus receives the call audio and any recent messages')
    // The word list only sees what passes our server.
    const safety = (page: VueWrapper) => page.get('#responsible-ai-safety').text()
    expect(safety(wrapper)).toContain('this list does not screen them')
    mocks.platformSettings.mockResolvedValue(publicSettings({ liveVideoDeploymentId: null }))
    expect(safety(await mountPage())).not.toContain('Live calls')
  })

  it('keeps video separate from memory when only other AI features can use text', async () => {
    mocks.platformSettings.mockResolvedValue(
      publicSettings({
        aiProviders: ['deepseek'],
        textConversationAvailable: false,
        liveVideoDeploymentId: 'example',
      }),
    )
    const text = dataSectionText(await mountPage())
    expect(text).toContain('DeepSeek')
    expect(text).toContain('Tavus')
    expect(text).not.toContain('plan goal')
  })

  it('quotes the AI notice an admin set, and the default notice in the reader’s language', async () => {
    const notice = (wrapper: VueWrapper) => wrapper.get('#responsible-ai-limits .legal-note').text()
    mocks.platformSettings.mockResolvedValue(
      publicSettings({
        aiDisclaimerText: ' Check AI answers with care. ',
        aiProviders: [],
      }),
    )
    const adminWording = await mountPage()
    expect(notice(adminWording)).toBe('Shown in the AI Helper: Check AI answers with care.')

    // The server stores and sends the platform default in English.
    mocks.platformSettings.mockResolvedValue(
      publicSettings({
        aiDisclaimerText: aiSafetyMessages.en.disclaimer,
        aiProviders: [],
      }),
    )
    const defaultWording = await mountPage()
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(notice(defaultWording)).toBe(`Dipaparkan dalam Pembantu AI: ${aiSafetyMessages.ms.disclaimer}`)
  })
})

describe('ResponsibleAiPage AI provider wording (FRPUB02)', () => {
  beforeEach(() => {
    mocks.platformSettings.mockReset()
  })

  it('says what is sent (with the earlier messages of the chat), then the OpenAI handling', async () => {
    mocks.platformSettings.mockResolvedValue(
      publicSettings({
        aiDisclaimerText: 'Admin wording.',
        aiProviders: ['openai'],
        handwritingProvider: 'openai',
        pronunciationAvailable: true,
      }),
    )

    const wrapper = await mountPage()

    expect(dataSectionText(wrapper)).toContain(
      'The request uses the text or handwriting photo you submit, plus relevant context such as earlier messages in the same chat.',
    )
    expect(dataSectionText(wrapper)).toContain('Requests go from our server to the OpenAI Responses API.')
    expect(dataSectionText(wrapper)).toContain('store=false')
    expect(dataSectionText(wrapper)).toContain('sends the recording and the target text to Tencent Cloud')
    expect(dataSectionText(wrapper)).not.toContain('Tavus')
    expect(mocks.platformSettings).toHaveBeenCalledOnce()
  })

  it.each([['openai'], ['deepseek']])(
    'says that Talk with Xiaomei also sends the plan goal and the notes she remembers (%s)',
    async (provider) => {
      mocks.platformSettings.mockResolvedValue(publicSettings({ aiProviders: [provider] }))

      const wrapper = await mountPage()

      expect(dataSectionText(wrapper)).toContain(
        'For text replies and chat summaries, our server also sends any plan goal and notes Xiaomei remembers. You can see and forget them in Talk with Xiaomei at any time.',
      )
      i18n.global.locale.value = 'ms'
      await flushPromises()
      expect(dataSectionText(wrapper)).toContain(
        'Untuk balasan teks dan ringkasan perbualan, pelayan kami turut menghantar matlamat pelan',
      )
    },
  )

  it('names the Claude API, photos included, when the server uses Anthropic', async () => {
    mocks.platformSettings.mockResolvedValue(
      publicSettings({ aiProviders: ['anthropic'], handwritingProvider: 'anthropic' }),
    )

    const wrapper = await mountPage()

    const text = dataSectionText(wrapper)
    expect(text).toContain('The request uses the text or handwriting photo you submit')
    expect(text).toContain('Requests go from our server to the Claude API of Anthropic.')
    expect(text).not.toContain('Handwriting photos go to')
    expect(text).toContain('How long Anthropic keeps')
    expect(text).not.toMatch(OPENAI_ONLY)
  })

  it('names photos only while the handwriting check works, even with a provider that reads them', async () => {
    mocks.platformSettings.mockResolvedValue(publicSettings({ aiProviders: ['anthropic'], handwritingProvider: null }))

    const text = dataSectionText(await mountPage())
    expect(text).toContain('The request uses the text you submit, plus relevant context')
    expect(text).not.toContain('photo')
  })

  it('names every provider the AI features use as alternatives, where photos go, then the handling of each', async () => {
    mocks.platformSettings.mockResolvedValue(
      publicSettings({
        aiProviders: ['anthropic', 'deepseek'],
        handwritingProvider: 'anthropic',
      }),
    )

    const wrapper = await mountPage()

    const text = dataSectionText(wrapper)
    expect(text).toContain('The request uses the text or handwriting photo you submit')
    // Each feature uses one provider: never "to A and B", which would read as every request going to both.
    expect(text).toContain(
      'Depending on the feature, requests go from our server to the Claude API of Anthropic or the Chat Completions API of DeepSeek.',
    )
    expect(text).toContain('Handwriting photos go to the Claude API of Anthropic only.')
    expect(text).toContain('How long Anthropic keeps')
    expect(text).toContain('How long DeepSeek keeps')
    expect(text).not.toMatch(OPENAI_ONLY)
    expect(text).not.toContain('(model')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(dataSectionText(wrapper)).toContain(
      'Bergantung pada ciri, permintaan dihantar daripada pelayan kami kepada API Claude oleh Anthropic atau API Chat Completions DeepSeek.',
    )
    expect(dataSectionText(wrapper)).toContain('Foto tulisan tangan dihantar kepada API Claude oleh Anthropic sahaja.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(dataSectionText(wrapper)).toContain(
      'Anthropic 的 Claude API或DeepSeek 的 Chat Completions API，具体取决于所用的功能',
    )
    expect(dataSectionText(wrapper)).toContain('手写照片只会发送到 Anthropic 的 Claude API。')
  })

  it.each([
    ['deepseek', 'the Chat Completions API of DeepSeek', 'How long DeepSeek keeps'],
    [
      'openai-compatible',
      'the Chat Completions API of an OpenAI-compatible AI service',
      'How long an OpenAI-compatible AI service keeps',
    ],
  ])('makes no OpenAI promise for the %s provider, which only receives text', async (provider, target, terms) => {
    mocks.platformSettings.mockResolvedValue(publicSettings({ aiProviders: [provider], pronunciationAvailable: true }))

    const wrapper = await mountPage()

    const text = dataSectionText(wrapper)
    expect(text).toContain(
      'The request uses the text you submit, plus relevant context such as earlier messages in the same chat.',
    )
    expect(text).toContain(`Requests go from our server to ${target}.`)
    expect(text).toContain('sends the recording and the target text to Tencent Cloud')
    expect(text).toContain(terms)
    expect(text.replaceAll('OpenAI-compatible', '')).not.toMatch(OPENAI_ONLY)
  })

  it('distinguishes the text and photo outage from recording handling', async () => {
    mocks.platformSettings.mockResolvedValue(publicSettings({ pronunciationAvailable: true }))

    const wrapper = await mountPage()

    expect(dataSectionText(wrapper)).toContain('The AI text and photo service is currently unavailable.')
    expect(dataSectionText(wrapper)).not.toMatch(OPENAI_ONLY)
    expect(dataSectionText(wrapper)).not.toContain('Tavus')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(dataSectionText(wrapper)).toContain('AI 文字和照片服务暂不可用。')
    expect(dataSectionText(wrapper)).toContain('将录音和目标文字发送给腾讯云')
  })

  it('names no provider when the settings cannot be loaded, in every language', async () => {
    mocks.platformSettings.mockRejectedValue(new Error('offline'))

    const wrapper = await mountPage()

    expect(dataSectionText(wrapper)).toContain('When the AI Helper is connected to an AI provider')
    expect(dataSectionText(wrapper)).not.toMatch(OPENAI_ONLY)
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(dataSectionText(wrapper)).toContain('Apabila Pembantu AI disambungkan kepada penyedia AI')
    expect(dataSectionText(wrapper)).not.toMatch(OPENAI_ONLY)
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(dataSectionText(wrapper)).toContain('当 AI 助手连接到 AI 提供方时')
    expect(dataSectionText(wrapper)).not.toMatch(OPENAI_ONLY)
  })
})
