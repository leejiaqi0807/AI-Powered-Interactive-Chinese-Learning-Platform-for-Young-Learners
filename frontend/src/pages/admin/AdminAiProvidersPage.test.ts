import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminAiApi } from '@/api/ai'
import { setAccessToken } from '@/api/http'
import { progressVersion } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, deferred } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type {
  AdminAiFeatureConfig,
  AdminAiProviders,
  AdminAiProviderTestResult,
  AiFeatureKind,
  AiProviderFeature,
  AiProviderProblem,
} from '@/types/ai'
import { formatDateTime } from '@/utils/format'

const api = vi.hoisted(() => ({
  providers: vi.fn<typeof adminAiApi.providers>(),
  saveProvider: vi.fn<typeof adminAiApi.saveProvider>(),
  applyProviderToAll: vi.fn<typeof adminAiApi.applyProviderToAll>(),
  testProvider: vi.fn<typeof adminAiApi.testProvider>(),
}))

vi.mock('@/api/ai', () => ({ adminAiApi: api }))

import AdminAiProvidersPage from './AdminAiProvidersPage.vue'

const KINDS: Record<AiProviderFeature, AiFeatureKind> = {
  CHAT_TUTOR: 'TEXT',
  XIAOMEI_CONVERSATION: 'TEXT',
  QUIZ_GENERATOR: 'TEXT',
  STORY_GENERATOR: 'TEXT',
  LEARNING_PLAN: 'TEXT',
  QUIZ_DRAFT: 'TEXT',
  HANDWRITING_CHECK: 'IMAGE',
  PRONUNCIATION_CHECK: 'SPEECH',
  LIVE_VIDEO: 'VIDEO',
}

/** The status of a feature that sends no requests, and why. */
const unavailable = (problem: AiProviderProblem) =>
  ({ available: false, provider: null, model: null, problem }) as const

function feature(name: AiProviderFeature, overrides: Partial<AdminAiFeatureConfig> = {}): AdminAiFeatureConfig {
  const kind = KINDS[name]
  const text = kind === 'TEXT' || kind === 'IMAGE'
  return {
    feature: name,
    kind,
    source: 'DEFAULT',
    revision: 0,
    provider: null,
    apiBaseUrl: null,
    modelName: null,
    effort: null,
    apiKeySet: false,
    apiKeyHint: null,
    secretId: null,
    appId: null,
    secretKeySet: false,
    secretKeyHint: null,
    secretUnreadable: false,
    deploymentId: null,
    status: text
      ? { available: true, provider: 'anthropic', model: 'claude-opus-5-5', problem: null }
      : unavailable('NOT_CONFIGURED'),
    updatedAt: null,
    updatedBy: null,
    ...overrides,
  }
}

function providers(
  overrides: Partial<Record<AiProviderFeature, Partial<AdminAiFeatureConfig>>> = {},
  masterSwitchOn = true,
): AdminAiProviders {
  return {
    masterSwitchOn,
    serverDefaults: {
      text: { configured: true, provider: 'anthropic', model: 'claude-opus-5-5', imageCapable: true },
      speech: { configured: false },
      video: { configured: false },
    },
    features: (Object.keys(KINDS) as AiProviderFeature[]).map((name) => feature(name, overrides[name])),
  }
}

/** A feature someone saved as Off at this revision. */
const savedOff = (revision: number) => ({ source: 'OFF', revision, status: unavailable('OFF') }) as const
/** The live call as another admin saved it. */
const SAVED_ELSEWHERE = providers({ LIVE_VIDEO: { source: 'CUSTOM', revision: 4, deploymentId: 'saved-elsewhere' } })

/** CHAT_TUTOR saved as Custom with DeepSeek and a key. */
const CUSTOM_CHAT = {
  source: 'CUSTOM',
  revision: 2,
  provider: 'deepseek',
  modelName: 'deepseek-chat',
  apiKeySet: true,
  apiKeyHint: '…a1b2',
  status: { available: true, provider: 'deepseek', model: 'deepseek-chat', problem: null },
  updatedAt: '2026-12-14T10:00:00Z',
  updatedBy: 'Admin Lee',
} as const satisfies Partial<AdminAiFeatureConfig>

async function mountPage(attachTo?: HTMLElement) {
  return mountAtRoute(AdminAiProvidersPage, '/admin/ai/providers', { attachTo })
}

function card(wrapper: VueWrapper, name: AiProviderFeature) {
  return wrapper.get(`[data-testid="ai-provider-${name}"]`)
}

async function chooseCustom(wrapper: VueWrapper, name: AiProviderFeature) {
  await card(wrapper, name).get('[data-testid="ai-provider-source-CUSTOM"]').setValue(true)
}

function inputLabelled(wrapper: VueWrapper, name: AiProviderFeature, label: string) {
  const form = card(wrapper, name)
  const target = form.findAll('label').find((element) => element.text().replace('*', '').trim() === label)
  if (!target) throw new Error(`No field labelled ${label}`)
  return form.get<HTMLInputElement>(`[id="${target.attributes('for')}"]`)
}

/** Switches a card to Off and submits it. */
async function saveAsOff(wrapper: VueWrapper, name: AiProviderFeature) {
  await card(wrapper, name).get('[data-testid="ai-provider-source-OFF"]').setValue(true)
  await card(wrapper, name).trigger('submit')
  await flushPromises()
}

/** Types a deployment ID of our own for the live call and submits it. */
async function submitDeployment(wrapper: VueWrapper) {
  await chooseCustom(wrapper, 'LIVE_VIDEO')
  await inputLabelled(wrapper, 'LIVE_VIDEO', 'Tavus deployment ID').setValue('my-deployment')
  await card(wrapper, 'LIVE_VIDEO').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  api.providers.mockResolvedValue(providers())
})

describe('AdminAiProvidersPage', () => {
  it('groups one card per feature, with its status in plain words and the server defaults', async () => {
    const { wrapper } = await mountPage()

    expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual([
      'AI providers',
      'Learner text features',
      'Admin',
      'Practice checks',
      'Live video',
    ])
    expect(wrapper.findAll('form h3').map((heading) => heading.text())).toEqual([
      'Ask SparkBot',
      'Talk with Xiaomei',
      'Quick quiz',
      'Story',
      'Learning plans',
      'Lesson quiz drafts',
      'Handwriting check',
      'Pronunciation check',
      'Live call with Xiaomei',
    ])
    expect(card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-status"]').text()).toBe(
      'Configured · server default',
    )
    expect(card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-uses"]').text()).toBe(
      'Requests go to Anthropic · claude-opus-5-5.',
    )
    expect(card(wrapper, 'LIVE_VIDEO').get('[data-testid="ai-provider-status"]').text()).toBe(
      'Not set up on the server',
    )
    expect(wrapper.get('[data-testid="ai-server-defaults"]').text()).toContain(
      'Anthropic · claude-opus-5-5 · reads photos',
    )
    // Both provider actions (a change, "use for all") are found by the audit log search.
    expect(wrapper.get('[data-testid="ai-providers-audit-link"]').attributes('href')).toBe(
      '/admin/audit-log?q=ADMIN_AI_PROVIDER',
    )
    expect(wrapper.find('[data-testid="ai-master-switch-off"]').exists()).toBe(false)
    // Only text and photo features can be tested or copied.
    expect(card(wrapper, 'PRONUNCIATION_CHECK').find('[data-testid="ai-provider-test"]').exists()).toBe(false)
    expect(card(wrapper, 'HANDWRITING_CHECK').find('[data-testid="ai-provider-test"]').exists()).toBe(true)
  })

  it('says when the master switch is off and names the problem of each feature', async () => {
    api.providers.mockResolvedValue(
      providers(
        {
          CHAT_TUTOR: { status: unavailable('MASTER_SWITCH_OFF') },
          QUIZ_DRAFT: savedOff(1),
          HANDWRITING_CHECK: { status: unavailable('KEY_UNREADABLE') },
        },
        false,
      ),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="ai-master-switch-off"]').text()).toContain('AI is switched off on the server.')
    expect(card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-status"]').text()).toBe('AI off on the server')
    expect(card(wrapper, 'QUIZ_DRAFT').get('[data-testid="ai-provider-status"]').text()).toBe('Off')
    expect(card(wrapper, 'HANDWRITING_CHECK').get('[data-testid="ai-provider-status"]').classes()).toContain('danger')

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-status"]').text()).toBe('服务器已关闭 AI')
    expect(card(wrapper, 'CHAT_TUTOR').get('h3').text()).toBe('问 SparkBot')
  })

  it('names where requests go only for a feature that can send them', async () => {
    api.providers.mockResolvedValue(
      providers({
        // The server default is not set up: the backend still reports its fallback provider, which nothing reaches.
        CHAT_TUTOR: {
          status: { available: false, provider: 'openai', model: 'gpt-5.6-luna', problem: 'NOT_CONFIGURED' },
        },
        PRONUNCIATION_CHECK: { status: { available: true, provider: 'tencent-soe', model: null, problem: null } },
        LIVE_VIDEO: { status: { available: true, provider: 'tavus', model: null, problem: null } },
      }),
    )
    const { wrapper } = await mountPage()

    expect(card(wrapper, 'CHAT_TUTOR').find('[data-testid="ai-provider-uses"]').exists()).toBe(false)
    expect(card(wrapper, 'PRONUNCIATION_CHECK').get('[data-testid="ai-provider-uses"]').text()).toBe(
      'Requests go to Tencent Cloud.',
    )
    expect(card(wrapper, 'LIVE_VIDEO').get('[data-testid="ai-provider-uses"]').text()).toBe('Requests go to Tavus.')
  })

  it('names no destination for a custom feature that cannot send requests', async () => {
    api.providers.mockResolvedValue(
      providers(
        {
          CHAT_TUTOR: {
            ...CUSTOM_CHAT,
            status: { available: false, provider: 'deepseek', model: 'deepseek-chat', problem: 'MASTER_SWITCH_OFF' },
          },
          STORY_GENERATOR: {
            ...CUSTOM_CHAT,
            status: { available: false, provider: 'deepseek', model: 'deepseek-chat', problem: 'MISSING_KEY' },
          },
        },
        false,
      ),
    )
    const { wrapper } = await mountPage()

    expect(card(wrapper, 'CHAT_TUTOR').find('[data-testid="ai-provider-uses"]').exists()).toBe(false)
    expect(card(wrapper, 'STORY_GENERATOR').find('[data-testid="ai-provider-uses"]').exists()).toBe(false)
  })

  it('saves a custom provider with a new key and its revision, then shows only the masked key', async () => {
    api.saveProvider.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    const { wrapper } = await mountPage()
    const save = card(wrapper, 'CHAT_TUTOR').get<HTMLButtonElement>('[data-testid="ai-provider-save"]')
    expect(save.element.disabled).toBe(true)
    const sidebarReads = progressVersion.value

    await chooseCustom(wrapper, 'CHAT_TUTOR')
    expect(save.element.disabled).toBe(false)
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider').setValue('deepseek')
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Model').setValue(' deepseek-chat ')
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').setValue('sk-test-a1b2')
    await card(wrapper, 'CHAT_TUTOR').get('button[aria-pressed]').trigger('click')
    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').attributes('type')).toBe('text')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    await flushPromises()

    expect(api.saveProvider).toHaveBeenCalledExactlyOnceWith(
      'CHAT_TUTOR',
      {
        source: 'CUSTOM',
        provider: 'deepseek',
        apiBaseUrl: null,
        modelName: 'deepseek-chat',
        effort: null,
        apiKey: 'sk-test-a1b2',
        secretId: null,
        secretKey: null,
        appId: null,
        deploymentId: null,
      },
      0,
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Ask SparkBot saved.')
    // The sidebar's AI status follows.
    expect(progressVersion.value).toBe(sidebarReads + 1)
    const saved = card(wrapper, 'CHAT_TUTOR')
    expect(saved.get('[data-testid="ai-provider-status"]').text()).toBe('Configured · custom')
    expect(saved.get('[data-testid="ai-provider-key-hint"]').text()).toBe('Saved key …a1b2 — leave empty to keep it.')
    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').element.value).toBe('')
    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').attributes('type')).toBe('password')
    expect(saved.text()).toContain(`Saved ${formatDateTime(CUSTOM_CHAT.updatedAt)} by Admin Lee.`)
    expect(save.element.disabled).toBe(true)
  })

  it('keeps the saved key when switching back to the server default, sending the saved values', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    api.saveProvider.mockResolvedValue(providers({ CHAT_TUTOR: { ...CUSTOM_CHAT, source: 'DEFAULT', revision: 3 } }))
    const { wrapper } = await mountPage()

    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-source-DEFAULT"]').setValue(true)
    expect(card(wrapper, 'CHAT_TUTOR').find('[data-testid="ai-provider-key-hint"]').exists()).toBe(false)
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    await flushPromises()

    expect(api.saveProvider).toHaveBeenCalledWith(
      'CHAT_TUTOR',
      expect.objectContaining({ source: 'DEFAULT', provider: 'deepseek', modelName: 'deepseek-chat', apiKey: null }),
      2,
    )
  })

  it('checks the fields of a custom feature before saving and focuses the first one to fix', async () => {
    const { wrapper } = await mountPage(document.body)
    await chooseCustom(wrapper, 'CHAT_TUTOR')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')

    expect(api.saveProvider).not.toHaveBeenCalled()
    const provider = inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider')
    expect(provider.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(provider.element)
    expect(card(wrapper, 'CHAT_TUTOR').text()).toContain('Choose a provider.')
    expect(card(wrapper, 'CHAT_TUTOR').text()).toContain('Enter the API key.')

    await provider.setValue('openai-compatible')
    const baseUrl = inputLabelled(wrapper, 'CHAT_TUTOR', 'API base URL')
    await baseUrl.setValue('http://example.com/v1')
    expect(card(wrapper, 'CHAT_TUTOR').text()).toContain('Enter an https:// address without a user name, query or #.')
    expect(baseUrl.attributes('aria-describedby')).toContain(`${baseUrl.attributes('id')}-error`)
    for (const invalid of [
      'https:example.com',
      'https://example.com:0',
      'https://example.com/bad path',
      'https://@example.com',
      'https://example.com/?',
      'https://example.com/#',
      'https://example.com/' + 'x'.repeat(500),
    ]) {
      await baseUrl.setValue(invalid)
      expect(baseUrl.attributes('aria-invalid'), invalid).toBe('true')
    }
    expect(card(wrapper, 'CHAT_TUTOR').text()).toContain('Enter an API base URL of up to 500 characters.')
    await baseUrl.setValue('http://localhost:11434/v1')
    expect(card(wrapper, 'CHAT_TUTOR').text()).not.toContain('Enter an https:// address')
    expect(card(wrapper, 'CHAT_TUTOR').text()).toContain('Enter the model name.')
  })

  it('keeps a typed key only while the provider and effective destination stay the same', async () => {
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'CHAT_TUTOR')
    const provider = inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider')
    const url = inputLabelled(wrapper, 'CHAT_TUTOR', 'API base URL')
    const key = inputLabelled(wrapper, 'CHAT_TUTOR', 'API key')
    const reveal = card(wrapper, 'CHAT_TUTOR').get('button[aria-pressed]')
    await provider.setValue('openai')
    await key.setValue('sk-test')
    await reveal.trigger('click')
    await url.setValue('https://api.openai.com/v1/')
    expect(key.element.value).toBe('sk-test')
    expect(key.attributes('type')).toBe('text')

    await url.setValue('https://proxy.example.com/v1')
    expect(key.element.value).toBe('')
    expect(reveal.attributes('aria-pressed')).toBe('false')
    expect(key.attributes('type')).toBe('password')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    expect(api.saveProvider).not.toHaveBeenCalled()

    await key.setValue('sk-proxy')
    await reveal.trigger('click')
    await provider.setValue('deepseek')
    expect(key.element.value).toBe('')
    expect(key.attributes('type')).toBe('password')
  })

  it('asks for the saved key again once the provider changes', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    const { wrapper } = await mountPage()

    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider').setValue('openai')
    expect(card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-key-hint"]').text()).toBe(
      'Enter the API key again: the provider or its address changed.',
    )
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    expect(api.saveProvider).not.toHaveBeenCalled()
  })

  it('shows the server’s field messages under their fields, in the page language, focusing the first', async () => {
    api.saveProvider.mockRejectedValue({
      response: {
        status: 400,
        data: {
          message: 'The information you entered is incomplete or invalid. Please check it and try again.',
          fieldErrors: {
            apiBaseUrl: ['Enter an HTTPS address of a public host.'],
            source: ["Choose where this feature's settings come from."],
            effort: ['Check the effort.'],
          },
        },
      },
    })
    const { wrapper } = await mountPage(document.body)
    await chooseCustom(wrapper, 'QUIZ_DRAFT')
    await inputLabelled(wrapper, 'QUIZ_DRAFT', 'Provider').setValue('openai')
    await inputLabelled(wrapper, 'QUIZ_DRAFT', 'API base URL').setValue('https://10.0.0.5/v1')
    await inputLabelled(wrapper, 'QUIZ_DRAFT', 'API key').setValue('sk-test')
    await card(wrapper, 'QUIZ_DRAFT').trigger('submit')
    await flushPromises()

    const form = card(wrapper, 'QUIZ_DRAFT')
    const baseUrl = inputLabelled(wrapper, 'QUIZ_DRAFT', 'API base URL')
    expect(baseUrl.attributes('aria-invalid')).toBe('true')
    // Once the fields are enabled again, the first one the server rejected has the focus (not Save).
    expect(document.activeElement).toBe(baseUrl.element)
    expect(form.text()).toContain('Enter an HTTPS address of a public host.')
    expect(form.get('[data-testid="ai-provider-error"]').text()).toBe(
      "Choose where this feature's settings come from. Check the effort.",
    )
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(form.text()).toContain('Masukkan alamat HTTPS bagi hos awam.')

    // The message goes once the field changes.
    await baseUrl.setValue('https://api.example.com/v1')
    expect(form.text()).not.toContain('Masukkan alamat HTTPS bagi hos awam.')
    await form.get('[data-testid="ai-provider-source-DEFAULT"]').setValue(true)
    expect(form.find('[data-testid="ai-provider-error"]').exists()).toBe(false)
  })

  it('keeps the draft after a conflict until the admin loads the saved values', async () => {
    api.saveProvider.mockRejectedValue({ response: { status: 409 } })
    const { wrapper } = await mountPage()
    await submitDeployment(wrapper)

    const form = card(wrapper, 'LIVE_VIDEO')
    expect(form.get('[role="alert"]').text()).toContain('The saved values have changed. Your draft is still here.')
    expect(inputLabelled(wrapper, 'LIVE_VIDEO', 'Tavus deployment ID').element.value).toBe('my-deployment')
    expect(form.get<HTMLButtonElement>('[data-testid="ai-provider-save"]').element.disabled).toBe(true)

    api.providers.mockResolvedValue(SAVED_ELSEWHERE)
    await form.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(inputLabelled(wrapper, 'LIVE_VIDEO', 'Tavus deployment ID').element.value).toBe('saved-elsewhere')
    expect(card(wrapper, 'LIVE_VIDEO').find('[role="alert"]').exists()).toBe(false)
    expect(api.saveProvider).toHaveBeenCalledTimes(1)
  })

  it('checks the speech SecretId locally and translates its error when the language changes', async () => {
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'PRONUNCIATION_CHECK')
    const secretId = inputLabelled(wrapper, 'PRONUNCIATION_CHECK', 'SecretId')
    await secretId.setValue('AK ID')
    await secretId.trigger('blur')
    expect(secretId.attributes('aria-invalid')).toBe('true')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(card(wrapper, 'PRONUNCIATION_CHECK').text()).toContain('请输入不超过 200 个字符且不含空格的 SecretId。')
    await secretId.setValue('AKID-test')
    expect(secretId.attributes('aria-invalid')).toBeUndefined()
  })

  it('saves the speech credentials of the pronunciation check once its AppId is right', async () => {
    api.saveProvider.mockResolvedValue(providers())
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'PRONUNCIATION_CHECK')
    await inputLabelled(wrapper, 'PRONUNCIATION_CHECK', 'SecretId').setValue('AKID-test')
    await inputLabelled(wrapper, 'PRONUNCIATION_CHECK', 'AppId').setValue('12a')
    await inputLabelled(wrapper, 'PRONUNCIATION_CHECK', 'SecretKey').setValue('secret-test')
    await card(wrapper, 'PRONUNCIATION_CHECK').trigger('submit')
    expect(card(wrapper, 'PRONUNCIATION_CHECK').text()).toContain('Enter the AppId: 1 to 20 digits.')
    expect(api.saveProvider).not.toHaveBeenCalled()

    await inputLabelled(wrapper, 'PRONUNCIATION_CHECK', 'AppId').setValue('1250000000')
    await card(wrapper, 'PRONUNCIATION_CHECK').trigger('submit')
    await flushPromises()
    expect(api.saveProvider).toHaveBeenCalledWith(
      'PRONUNCIATION_CHECK',
      {
        source: 'CUSTOM',
        provider: null,
        apiBaseUrl: null,
        modelName: null,
        effort: null,
        apiKey: null,
        secretId: 'AKID-test',
        secretKey: 'secret-test',
        appId: '1250000000',
        deploymentId: null,
      },
      0,
    )
  })

  it('offers only the photo providers for the handwriting check and effort only for Anthropic', async () => {
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'HANDWRITING_CHECK')
    const options = inputLabelled(wrapper, 'HANDWRITING_CHECK', 'Provider').findAll('option')
    expect(options.map((option) => option.text())).toEqual(['Choose a provider', 'OpenAI', 'Anthropic'])

    expect(card(wrapper, 'HANDWRITING_CHECK').text()).not.toContain('Effort')
    await inputLabelled(wrapper, 'HANDWRITING_CHECK', 'Provider').setValue('anthropic')
    expect(inputLabelled(wrapper, 'HANDWRITING_CHECK', 'Effort').findAll('option')).toHaveLength(6)
  })

  it('tests the saved settings and announces the result in the page language', async () => {
    const result = deferred<AdminAiProviderTestResult>()
    api.testProvider.mockReturnValue(result.promise)
    const { wrapper } = await mountPage()
    const line = card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-test-result"]')
    expect(line.attributes('role')).toBe('status')

    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-test"]').trigger('click')
    expect(line.text()).toBe('Testing the connection…')
    result.resolve({ ok: true, message: 'The provider answered. The connection works.', detail: null })
    await flushPromises()
    expect(api.testProvider).toHaveBeenCalledWith('CHAT_TUTOR')
    expect(line.text()).toBe('The provider answered. The connection works.')
    expect(line.classes()).toContain('is-ok')

    api.testProvider.mockResolvedValue({ ok: false, message: 'This feature is switched off.', detail: null })
    i18n.global.locale.value = 'zh-CN'
    document.documentElement.lang = 'zh-CN'
    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-test"]').trigger('click')
    await flushPromises()
    expect(line.text()).toBe('此功能已关闭。')
    expect(line.classes()).toContain('is-failed')
  })

  it('translates a failed test and adds the provider’s technical detail as sent', async () => {
    api.testProvider.mockResolvedValue({
      ok: false,
      message: 'The provider gave no usable answer. Check the API key, model and address.',
      detail: 'Provider answered with HTTP 401.',
    })
    const { wrapper } = await mountPage()
    const line = card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-test-result"]')

    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-test"]').trigger('click')
    await flushPromises()
    expect(line.text()).toBe(
      'The provider gave no usable answer. Check the API key, model and address. Technical detail: Provider answered with HTTP 401.',
    )
    expect(line.get('[data-testid="ai-provider-test-detail"]').attributes('lang')).toBe('en')

    i18n.global.locale.value = 'ms'
    document.documentElement.lang = 'ms'
    await flushPromises()
    expect(line.text()).toBe(
      'Penyedia tidak memberikan jawapan yang boleh digunakan. Semak kunci API, model dan alamat. Butiran teknikal: Provider answered with HTTP 401.',
    )
    i18n.global.locale.value = 'zh-CN'
    document.documentElement.lang = 'zh-CN'
    await flushPromises()
    expect(line.text()).toBe(
      '服务提供方没有给出可用的回复。请检查 API 密钥、模型和地址。 技术详情：Provider answered with HTTP 401.',
    )
  })

  it('gives the focus back to Test connection once the test is done', async () => {
    const result = deferred<AdminAiProviderTestResult>()
    api.testProvider.mockReturnValue(result.promise)
    const { wrapper } = await mountPage(document.body)
    const test = card(wrapper, 'CHAT_TUTOR').get<HTMLButtonElement>('[data-testid="ai-provider-test"]')
    test.element.focus()
    await test.trigger('click')
    expect(test.element.disabled).toBe(true)
    // A browser drops the focus of a button that becomes disabled.
    test.element.blur()

    result.resolve({ ok: true, message: 'The provider answered. The connection works.', detail: null })
    await flushPromises()
    expect(document.activeElement).toBe(test.element)
  })

  it('copies a saved custom feature to all text features after a confirmation', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    const copied = providers(
      Object.fromEntries(
        ['CHAT_TUTOR', 'XIAOMEI_CONVERSATION', 'QUIZ_GENERATOR'].map((name) => [name, { ...CUSTOM_CHAT, revision: 5 }]),
      ),
    )
    api.applyProviderToAll.mockResolvedValue({ ...copied, copiedFeatureCount: 2 })
    const { wrapper } = await mountPage()
    // Only a saved custom feature can be copied.
    expect(
      card(wrapper, 'QUIZ_GENERATOR').get<HTMLButtonElement>('[data-testid="ai-provider-apply-all"]').element.disabled,
    ).toBe(true)

    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Use the Ask SparkBot settings for all text features?')
    expect(dialog.text()).toContain('features on Server default switch to these Custom settings')
    expect(dialog.text()).toContain('features set to Off stay off')
    await dialog.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    // With the revision the admin saw, so settings changed meanwhile are never copied unseen.
    expect(api.applyProviderToAll).toHaveBeenCalledExactlyOnceWith('CHAT_TUTOR', 2, {
      XIAOMEI_CONVERSATION: 0,
      QUIZ_GENERATOR: 0,
      STORY_GENERATOR: 0,
      LEARNING_PLAN: 0,
      QUIZ_DRAFT: 0,
      HANDWRITING_CHECK: 0,
    })
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Settings copied to the text features.')
    expect(card(wrapper, 'QUIZ_GENERATOR').get('[data-testid="ai-provider-status"]').text()).toBe('Configured · custom')
  })

  it('says so when every other feature is off or has the settings already', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    api.applyProviderToAll.mockResolvedValue({ ...providers({ CHAT_TUTOR: CUSTOM_CHAT }), copiedFeatureCount: 0 })
    const { wrapper } = await mountPage()
    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('Nothing was copied')
  })

  it.each(['switched off', 'photo only', 'copied elsewhere'])(
    'uses the server receipt even when a recipient changed in another session (%s)',
    async (change) => {
      const matching = {
        CHAT_TUTOR: CUSTOM_CHAT,
        XIAOMEI_CONVERSATION: CUSTOM_CHAT,
        QUIZ_GENERATOR: CUSTOM_CHAT,
        STORY_GENERATOR: CUSTOM_CHAT,
        LEARNING_PLAN: CUSTOM_CHAT,
        QUIZ_DRAFT: CUSTOM_CHAT,
      }
      api.providers.mockResolvedValue(providers(matching))
      const latest = providers(matching)
      if (change === 'photo only') {
        latest.features = latest.features.map((row) =>
          row.feature === 'HANDWRITING_CHECK'
            ? feature(row.feature, {
                ...CUSTOM_CHAT,
                provider: 'openai',
                modelName: 'local-photo',
                revision: 3,
                status: { available: true, provider: 'openai', model: 'local-photo', problem: null },
              })
            : row,
        )
      } else {
        latest.features = latest.features.map((row) =>
          row.feature === 'STORY_GENERATOR'
            ? { ...row, ...(change === 'switched off' ? savedOff(3) : { revision: 3 }) }
            : row,
        )
      }
      api.applyProviderToAll.mockResolvedValue({ ...latest, copiedFeatureCount: 0 })
      const { wrapper } = await mountPage()
      await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="toast"]').text()).toContain('Nothing was copied')
    },
  )

  it.each(['lost reply', 'legacy server'])(
    'confirms the final state without guessing who copied it (%s)',
    async (cause) => {
      const initial = providers({ CHAT_TUTOR: CUSTOM_CHAT })
      api.providers.mockResolvedValue(initial)
      const updated = providers({ CHAT_TUTOR: CUSTOM_CHAT, QUIZ_GENERATOR: CUSTOM_CHAT })
      if (cause === 'lost reply') {
        api.applyProviderToAll.mockRejectedValueOnce({ request: {} })
        updated.copiedFeatureCount = 0
      }
      api.applyProviderToAll.mockResolvedValue(updated)
      const { wrapper } = await mountPage()
      await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
      const confirm = wrapper.get('[data-testid="confirm-dialog-confirm"]')
      await confirm.trigger('click')
      await flushPromises()
      if (cause === 'lost reply') {
        expect(wrapper.get('[data-testid="confirm-dialog"] [role="alert"]').text()).toContain('couldn’t confirm')
        await confirm.trigger('click')
        await flushPromises()
        expect(api.applyProviderToAll.mock.calls[1]).toEqual(api.applyProviderToAll.mock.calls[0])
      }
      expect(wrapper.get('[data-testid="toast"]').text()).toBe(
        'The saved settings are confirmed for all eligible features.',
      )
    },
  )

  it('says what learners get instead of a feature that is off, and that its key is kept', async () => {
    api.providers.mockResolvedValue(
      providers({
        CHAT_TUTOR: { ...CUSTOM_CHAT, ...savedOff(3) },
        LEARNING_PLAN: savedOff(1),
        LIVE_VIDEO: savedOff(1),
      }),
    )
    const { wrapper } = await mountPage()
    const hint = (name: AiProviderFeature) => card(wrapper, name).get('[data-testid="ai-provider-source-hint"]').text()
    expect(hint('CHAT_TUTOR')).toContain('The feature shows as unavailable.')
    expect(hint('CHAT_TUTOR')).toContain('is kept for when you choose Custom again.')
    expect(hint('LEARNING_PLAN')).toBe('Plans are still built, from the course rules and without SparkBot’s texts.')
    expect(hint('LIVE_VIDEO')).toContain('typed or spoken turns')
  })

  it('copies nothing when the source feature changed meantime, and shows the saved values again', async () => {
    api.providers.mockResolvedValueOnce(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    api.applyProviderToAll.mockRejectedValue(
      apiStatusError(
        409,
        'These AI provider settings changed while you were editing. Reload the page to see the saved values.',
      ),
    )
    api.providers.mockResolvedValueOnce(
      providers({ CHAT_TUTOR: { ...CUSTOM_CHAT, revision: 3, provider: 'openai', modelName: 'gpt-test' } }),
    )
    const { wrapper } = await mountPage()
    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'Provider settings changed, so nothing was copied. Check the saved values, then try again.',
    )
    expect(api.providers).toHaveBeenCalledTimes(2)
    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'Model').element.value).toBe('gpt-test')
  })

  it('keeps target revisions from when the copy dialog opened even if a pending save completes', async () => {
    const original = providers({ CHAT_TUTOR: CUSTOM_CHAT, STORY_GENERATOR: savedOff(4) })
    const edited = providers({ CHAT_TUTOR: CUSTOM_CHAT, STORY_GENERATOR: { revision: 5 } })
    const pending = deferred<AdminAiProviders>()
    api.providers.mockResolvedValueOnce(original).mockResolvedValueOnce(edited)
    api.saveProvider.mockReturnValueOnce(pending.promise)
    api.applyProviderToAll.mockRejectedValueOnce({ response: { status: 409 } })
    const { wrapper } = await mountPage()
    const story = card(wrapper, 'STORY_GENERATOR')
    await story.get('[data-testid="ai-provider-source-DEFAULT"]').setValue(true)
    await story.trigger('submit')
    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
    pending.resolve(edited)
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.applyProviderToAll).toHaveBeenCalledWith(
      'CHAT_TUTOR',
      2,
      expect.objectContaining({ STORY_GENERATOR: 4 }),
    )
    expect(api.providers).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('nothing was copied')
    expect(story.get<HTMLInputElement>('[data-testid="ai-provider-source-DEFAULT"]').element.checked).toBe(true)
  })

  it('offers “use for all” only while the custom feature has no unsaved change', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    const { wrapper } = await mountPage()
    const applyAll = card(wrapper, 'CHAT_TUTOR').get<HTMLButtonElement>('[data-testid="ai-provider-apply-all"]')
    expect(applyAll.element.disabled).toBe(false)

    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Model').setValue('deepseek-reasoner')
    expect(applyAll.element.disabled).toBe(true)
  })

  it('shows why copying failed in the dialog', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    api.applyProviderToAll.mockRejectedValue(
      apiStatusError(400, 'Save this feature with its own (Custom) settings first.'),
    )
    const { wrapper } = await mountPage()
    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain(
      'Save this feature with its own (Custom) settings first.',
    )
  })

  it.each(['aborted', 'rejected'])('keeps the unsaved draft and offers a retry after %s navigation', async (mode) => {
    const { wrapper, router } = await mountPage()
    await chooseCustom(wrapper, 'STORY_GENERATOR')
    await router.push('/admin/ai/settings')
    await flushPromises()
    const confirm = () => wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    const remove = router.beforeResolve(() => {
      if (mode === 'aborted') return false
      throw new Error('page failed to load')
    })
    router.onError(() => undefined)
    await confirm()
    await flushPromises()
    expect(wrapper.get('[data-testid="confirm-dialog"] [role="alert"]').text()).toContain('open that page')
    expect(
      card(wrapper, 'STORY_GENERATOR').get<HTMLInputElement>('[data-testid="ai-provider-source-CUSTOM"]').element
        .checked,
    ).toBe(true)

    remove()
    await confirm()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
  })

  it('does not lose the unsaved draft when a service outage triggers a maintenance redirect', async () => {
    const { wrapper, router } = await mountPage()
    await chooseCustom(wrapper, 'STORY_GENERATOR')
    await router.replace({ name: 'maintenance' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-providers')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain(
      'Can’t reach MandarinSpark. Leave without saving?',
    )
  })

  it('asks before leaving with an unsaved card, and leaves once that is confirmed', async () => {
    const { wrapper, router } = await mountPage()
    await chooseCustom(wrapper, 'STORY_GENERATOR')

    await router.push('/admin/ai/settings')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-providers')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave without saving?')
    await dialog.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
  })

  it.each([true, false])('waits for a confirmed copy before leaving the providers page (saved: %s)', async (saved) => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    const change = deferred<AdminAiProviders>()
    api.applyProviderToAll.mockReturnValueOnce(change.promise)
    const { wrapper, router } = await mountPage()
    await card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-apply-all"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')

    const before = progressVersion.value
    const navigation = router.push('/admin/ai/settings')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-providers')
    if (saved) change.resolve(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    else change.reject(new Error('Lost response'))
    await navigation
    expect(router.currentRoute.value.name).toBe(saved ? 'admin-ai-settings' : 'admin-ai-providers')
    expect(progressVersion.value).toBe(before + 1)
    if (!saved) expect(wrapper.get('[data-testid="confirm-dialog"] [role="alert"]').text()).toBeTruthy()
  })

  it.each([
    ['saved', false, 1],
    ['unknown', false, 1],
    ['refused', false, 0],
    ['saved', true, 0],
  ] as const)(
    'refreshes the sidebar for the original session after a late card save (%s, switched: %s)',
    async (outcome, switched, changes) => {
      const pending = deferred<AdminAiProviders>()
      api.saveProvider.mockReturnValueOnce(pending.promise)
      const { wrapper } = await mountPage()
      await saveAsOff(wrapper, 'CHAT_TUTOR')
      wrapper.unmount()
      if (switched) setAccessToken(null)
      const before = progressVersion.value
      if (outcome === 'saved') pending.resolve(providers({ CHAT_TUTOR: savedOff(1) }))
      else pending.reject(outcome === 'unknown' ? new Error('Lost response') : { response: { status: 400 } })
      await flushPromises()
      expect(progressVersion.value).toBe(before + changes)
    },
  )

  it('waits for every submitted card before leaving when the last save finishes first', async () => {
    const first = deferred<AdminAiProviders>()
    const last = deferred<AdminAiProviders>()
    api.saveProvider.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise)
    const { wrapper, router } = await mountPage()
    await saveAsOff(wrapper, 'CHAT_TUTOR')
    await saveAsOff(wrapper, 'STORY_GENERATOR')
    last.resolve(providers({ STORY_GENERATOR: savedOff(1) }))
    await flushPromises()
    const leave = router.push('/admin/ai/settings')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-providers')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)

    first.resolve(providers({ CHAT_TUTOR: savedOff(1), STORY_GENERATOR: savedOff(1) }))
    await leave
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
  })

  it('lets the admin go elsewhere when no card has changes', async () => {
    const { wrapper, router } = await mountPage()
    await chooseCustom(wrapper, 'STORY_GENERATOR')
    await card(wrapper, 'STORY_GENERATOR').get('[data-testid="ai-provider-source-DEFAULT"]').setValue(true)

    await router.push('/admin/ai/settings')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
  })

  it('retries loading after an error', async () => {
    api.providers.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(providers())
    const { wrapper } = await mountPage()
    expect(wrapper.text()).toContain('AI providers could not be loaded.')

    await wrapper.get('.state-actions button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('form')).toHaveLength(9)
  })
})

describe('AdminAiProvidersPage drafts, saves from elsewhere and keys', () => {
  async function editStory(wrapper: VueWrapper) {
    await chooseCustom(wrapper, 'STORY_GENERATOR')
    await inputLabelled(wrapper, 'STORY_GENERATOR', 'Provider').setValue('deepseek')
    await inputLabelled(wrapper, 'STORY_GENERATOR', 'Model').setValue('my-model')
  }

  async function submitCustomStory() {
    const { wrapper } = await mountPage()
    await editStory(wrapper)
    await inputLabelled(wrapper, 'STORY_GENERATOR', 'API key').setValue('test-key')
    const story = card(wrapper, 'STORY_GENERATOR')
    await story.trigger('submit')
    return { wrapper, story }
  }

  it('keeps an unsaved draft when another save brings a newer version of that feature, and says so', async () => {
    // Another admin saved Story meanwhile; saving Ask SparkBot here brings that version.
    api.saveProvider.mockResolvedValue(
      providers({ CHAT_TUTOR: savedOff(1), STORY_GENERATOR: savedOff(7), QUIZ_GENERATOR: savedOff(3) }),
    )
    const { wrapper, router } = await mountPage()
    await editStory(wrapper)
    await saveAsOff(wrapper, 'CHAT_TUTOR')

    const story = card(wrapper, 'STORY_GENERATOR')
    expect(story.get<HTMLInputElement>('[data-testid="ai-provider-source-CUSTOM"]').element.checked).toBe(true)
    expect(inputLabelled(wrapper, 'STORY_GENERATOR', 'Model').element.value).toBe('my-model')
    expect(story.get('.data-notice').text()).toContain('The saved values have changed. Your draft is still here.')
    expect(story.get<HTMLButtonElement>('[data-testid="ai-provider-save"]').element.disabled).toBe(true)
    // A card without changes simply shows the new saved values.
    expect(
      card(wrapper, 'QUIZ_GENERATOR').get<HTMLInputElement>('[data-testid="ai-provider-source-OFF"]').element.checked,
    ).toBe(true)

    // The draft still counts as unsaved.
    await router.push('/admin/ai/settings')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-providers')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Leave without saving?')
  })

  it('does not let a late request failure clear a conflict detected by another save', async () => {
    const pending = deferred<AdminAiProviders>()
    api.saveProvider
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(providers({ CHAT_TUTOR: savedOff(1), STORY_GENERATOR: savedOff(4) }))
    const { wrapper, story } = await submitCustomStory()
    await saveAsOff(wrapper, 'CHAT_TUTOR')
    pending.reject(new Error('Response lost'))
    await flushPromises()
    expect(story.find('[data-testid="ai-provider-load-saved"]').exists()).toBe(true)
    expect(story.get<HTMLButtonElement>('[data-testid="ai-provider-save"]').element.disabled).toBe(true)
    expect(inputLabelled(wrapper, 'STORY_GENERATOR', 'Model').element.value).toBe('my-model')
    await story.trigger('submit')
    expect(api.saveProvider).toHaveBeenCalledTimes(2)
  })

  it('keeps a draft that met a conflict when another card is saved', async () => {
    api.saveProvider
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce(providers({ CHAT_TUTOR: savedOff(1) }))
    const { wrapper } = await mountPage()
    await submitDeployment(wrapper)
    expect(card(wrapper, 'LIVE_VIDEO').find('.data-notice').exists()).toBe(true)

    await saveAsOff(wrapper, 'CHAT_TUTOR')
    expect(inputLabelled(wrapper, 'LIVE_VIDEO', 'Tavus deployment ID').element.value).toBe('my-deployment')
    expect(card(wrapper, 'LIVE_VIDEO').get('.data-notice').text()).toContain('Your draft is still here.')
  })

  it('keeps edits made while loading the saved values after a conflict', async () => {
    api.saveProvider.mockRejectedValueOnce({ response: { status: 409 } })
    const { wrapper, story } = await submitCustomStory()
    await flushPromises()
    const reload = deferred<AdminAiProviders>()
    api.providers.mockReturnValueOnce(reload.promise)
    await story.get('[data-testid="ai-provider-load-saved"]').trigger('click')
    const key = inputLabelled(wrapper, 'STORY_GENERATOR', 'API key')
    await key.setValue('replacement-key')
    reload.resolve(providers({ STORY_GENERATOR: savedOff(4) }))
    await flushPromises()
    expect(key.element.value).toBe('replacement-key')
    expect(story.find('[data-testid="ai-provider-load-saved"]').exists()).toBe(true)
  })

  it('never completes a failed reload with an unrelated save response', async () => {
    api.saveProvider
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce(providers({ CHAT_TUTOR: savedOff(1), STORY_GENERATOR: savedOff(4) }))
    const { wrapper, story } = await submitCustomStory()
    await flushPromises()
    api.providers.mockRejectedValueOnce(new Error('offline'))
    await story.get('[data-testid="ai-provider-load-saved"]').trigger('click')
    await flushPromises()
    await saveAsOff(wrapper, 'CHAT_TUTOR')
    expect(inputLabelled(wrapper, 'STORY_GENERATOR', 'Model').element.value).toBe('my-model')
    expect(story.get('.data-notice').text()).toContain('Your draft is still here.')
  })

  it('discards a connection test that finishes after the feature changed', async () => {
    const result = deferred<AdminAiProviderTestResult>()
    api.testProvider.mockReturnValue(result.promise)
    api.saveProvider.mockResolvedValue(providers({ CHAT_TUTOR: savedOff(1) }))
    const { wrapper } = await mountPage()
    const chat = card(wrapper, 'CHAT_TUTOR')
    await chat.get('[data-testid="ai-provider-test"]').trigger('click')
    await saveAsOff(wrapper, 'CHAT_TUTOR')
    result.resolve({ ok: true, message: 'The provider answered. The connection works.', detail: null })
    await flushPromises()
    expect(chat.get('[data-testid="ai-provider-test-result"]').text()).toBe('')
  })

  it('keeps the newer version of each feature when save answers arrive out of order', async () => {
    const first = deferred<AdminAiProviders>()
    const second = deferred<AdminAiProviders>()
    api.saveProvider.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { wrapper } = await mountPage()
    await saveAsOff(wrapper, 'CHAT_TUTOR')
    await saveAsOff(wrapper, 'STORY_GENERATOR')

    // The server saved Ask SparkBot first; its answer, built before Story was saved, arrives last.
    second.resolve(providers({ CHAT_TUTOR: savedOff(1), STORY_GENERATOR: savedOff(1) }))
    await flushPromises()
    first.resolve(providers({ CHAT_TUTOR: savedOff(1) }))
    await flushPromises()

    const story = card(wrapper, 'STORY_GENERATOR')
    expect(story.get<HTMLInputElement>('[data-testid="ai-provider-source-OFF"]').element.checked).toBe(true)
    expect(story.get('[data-testid="ai-provider-status"]').text()).toBe('Off')
    expect(story.find('.data-notice').exists()).toBe(false)

    api.saveProvider.mockResolvedValue(providers({ STORY_GENERATOR: { revision: 2 } }))
    await story.get('[data-testid="ai-provider-source-DEFAULT"]').setValue(true)
    await story.trigger('submit')
    await flushPromises()
    expect(api.saveProvider).toHaveBeenLastCalledWith(
      'STORY_GENERATOR',
      expect.objectContaining({ source: 'DEFAULT' }),
      1,
    )
  })

  it('empties the key and the draft after a save that changed nothing on the server', async () => {
    api.providers.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    // The same key again: the server keeps revision 2.
    api.saveProvider.mockResolvedValue(providers({ CHAT_TUTOR: CUSTOM_CHAT }))
    const { wrapper } = await mountPage()
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').setValue('sk-test-a1b2')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    await flushPromises()

    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').element.value).toBe('')
    expect(
      card(wrapper, 'CHAT_TUTOR').get<HTMLButtonElement>('[data-testid="ai-provider-save"]').element.disabled,
    ).toBe(true)
  })

  it('keeps every card and its draft while the page reloads after a failed reload', async () => {
    api.saveProvider.mockRejectedValue({ response: { status: 409 } })
    const { wrapper } = await mountPage()
    await submitDeployment(wrapper)
    await editStory(wrapper)

    api.providers.mockRejectedValueOnce(new Error('down'))
    await card(wrapper, 'LIVE_VIDEO').get('[data-testid="ai-provider-load-saved"]').trigger('click')
    await flushPromises()
    const pending = deferred<AdminAiProviders>()
    api.providers.mockReturnValueOnce(pending.promise)
    await wrapper.get('.data-notice button').trigger('click')

    expect(wrapper.findAll('form')).toHaveLength(9)
    expect(inputLabelled(wrapper, 'STORY_GENERATOR', 'Model').element.value).toBe('my-model')

    pending.resolve(SAVED_ELSEWHERE)
    await flushPromises()
    // "Load saved values" replaced that card's draft; the other draft stays.
    expect(inputLabelled(wrapper, 'LIVE_VIDEO', 'Tavus deployment ID').element.value).toBe('saved-elsewhere')
    expect(inputLabelled(wrapper, 'STORY_GENERATOR', 'Model').element.value).toBe('my-model')
  })

  it('puts the focus back into the card after “Load saved values”', async () => {
    api.saveProvider.mockRejectedValue({ response: { status: 409 } })
    const { wrapper } = await mountPage(document.body)
    await submitDeployment(wrapper)

    api.providers.mockResolvedValue(SAVED_ELSEWHERE)
    const loadSaved = card(wrapper, 'LIVE_VIDEO').get<HTMLButtonElement>('[data-testid="ai-provider-load-saved"]')
    loadSaved.element.focus()
    await loadSaved.trigger('click')
    await flushPromises()

    expect(card(wrapper, 'LIVE_VIDEO').find('[data-testid="ai-provider-load-saved"]').exists()).toBe(false)
    expect(document.activeElement).toBe(
      card(wrapper, 'LIVE_VIDEO').get('[data-testid="ai-provider-source-CUSTOM"]').element,
    )
  })

  it('keeps the key and the secret out of password managers', async () => {
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'CHAT_TUTOR')
    await chooseCustom(wrapper, 'PRONUNCIATION_CHECK')

    for (const [name, label] of [
      ['CHAT_TUTOR', 'API key'],
      ['PRONUNCIATION_CHECK', 'SecretKey'],
    ] as const) {
      const input = inputLabelled(wrapper, name, label)
      expect(input.attributes('type')).toBe('password')
      expect(input.attributes('autocomplete')).toBe('new-password')
      expect(input.attributes('data-1p-ignore')).toBeDefined()
      expect(input.attributes('data-lpignore')).toBe('true')
      expect(input.attributes('name')).toMatch(/^ai-/)
      expect(
        card(wrapper, name)
          .get(`button[aria-controls="${input.attributes('id')}"]`)
          .attributes('aria-label'),
      ).toBe('Show key')
    }
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(card(wrapper, 'CHAT_TUTOR').get('button[aria-pressed]').attributes('aria-label')).toBe('显示密钥')
  })

  it('starts a card switched to Anthropic at low effort, in words of the page language', async () => {
    api.saveProvider.mockResolvedValue(providers())
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'CHAT_TUTOR')
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider').setValue('anthropic')

    const effort = inputLabelled(wrapper, 'CHAT_TUTOR', 'Effort')
    expect(effort.element.value).toBe('low')
    expect(effort.findAll('option').map((option) => option.text())).toEqual([
      'Provider default',
      'Low',
      'Medium',
      'High',
      'Extra high',
      'Maximum',
    ])
    await effort.setValue('high')
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').setValue('sk-ant-test')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    await flushPromises()
    expect(api.saveProvider).toHaveBeenCalledWith('CHAT_TUTOR', expect.objectContaining({ effort: 'high' }), 0)

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    await chooseCustom(wrapper, 'STORY_GENERATOR')
    await inputLabelled(wrapper, 'STORY_GENERATOR', '服务提供方').setValue('anthropic')
    expect(
      inputLabelled(wrapper, 'STORY_GENERATOR', '思考强度')
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(['服务提供方默认', '低', '中', '高', '很高', '最高'])
  })

  it('keeps a saved Anthropic card on the provider default effort', async () => {
    api.providers.mockResolvedValue(
      providers({ CHAT_TUTOR: { ...CUSTOM_CHAT, provider: 'anthropic', modelName: null, effort: null } }),
    )
    const { wrapper } = await mountPage()
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider').setValue('openai')
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Provider').setValue('anthropic')

    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'Effort').element.value).toBe('')
  })

  it('asks for a key the server can no longer read, for the API key and the SecretKey', async () => {
    const unreadable: AdminAiFeatureConfig['status'] = {
      available: false,
      provider: 'deepseek',
      model: 'deepseek-chat',
      problem: 'KEY_UNREADABLE',
    }
    api.providers.mockResolvedValue(
      providers({
        CHAT_TUTOR: { ...CUSTOM_CHAT, secretUnreadable: true, status: unreadable },
        // Switched off, its status says nothing about the key.
        QUIZ_GENERATOR: { ...CUSTOM_CHAT, ...savedOff(3), secretUnreadable: true },
        PRONUNCIATION_CHECK: {
          source: 'CUSTOM',
          revision: 1,
          secretId: 'AKID-test',
          appId: '1250000000',
          secretKeySet: true,
          secretKeyHint: '…9z9z',
          secretUnreadable: true,
          status: { available: false, provider: 'tencent-soe', model: null, problem: 'KEY_UNREADABLE' },
        },
      }),
    )
    const { wrapper } = await mountPage()
    await chooseCustom(wrapper, 'QUIZ_GENERATOR')

    for (const [name, label] of [
      ['CHAT_TUTOR', 'API key'],
      ['QUIZ_GENERATOR', 'API key'],
      ['PRONUNCIATION_CHECK', 'SecretKey'],
    ] as const) {
      const form = card(wrapper, name)
      expect(form.get('[data-testid="ai-provider-key-hint"]').text()).toBe(
        'The saved key can no longer be read: enter it again.',
      )
      expect(inputLabelled(wrapper, name, label).attributes('required')).toBeDefined()
    }
    await inputLabelled(wrapper, 'CHAT_TUTOR', 'Model').setValue('deepseek-reasoner')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    expect(api.saveProvider).not.toHaveBeenCalled()
    expect(inputLabelled(wrapper, 'CHAT_TUTOR', 'API key').attributes('aria-invalid')).toBe('true')
  })

  it('asks for the key again only when the address it goes to really changes', async () => {
    api.providers.mockResolvedValue(
      providers({ CHAT_TUTOR: { ...CUSTOM_CHAT, provider: 'openai', modelName: null, apiBaseUrl: null } }),
    )
    api.saveProvider.mockResolvedValue(providers())
    const { wrapper } = await mountPage()
    const hint = () => card(wrapper, 'CHAT_TUTOR').get('[data-testid="ai-provider-key-hint"]').text()
    const baseUrl = inputLabelled(wrapper, 'CHAT_TUTOR', 'API base URL')

    // OpenAI's own endpoint, typed out: the key still goes to the same place.
    await baseUrl.setValue('https://api.openai.com/v1/')
    expect(hint()).toBe('Saved key …a1b2 — leave empty to keep it.')
    await baseUrl.setValue('https://proxy.example.com/v1')
    expect(hint()).toBe('Enter the API key again: the provider or its address changed.')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    expect(api.saveProvider).not.toHaveBeenCalled()

    await baseUrl.setValue('https://api.openai.com/v1')
    await card(wrapper, 'CHAT_TUTOR').trigger('submit')
    await flushPromises()
    expect(api.saveProvider).toHaveBeenCalledWith(
      'CHAT_TUTOR',
      expect.objectContaining({ apiBaseUrl: 'https://api.openai.com/v1', apiKey: null }),
      2,
    )
  })
})
