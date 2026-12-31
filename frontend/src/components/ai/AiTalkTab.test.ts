import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, KeepAlive, ref } from 'vue'

import type { aiHelperApi } from '@/api/ai'
import { setAccessToken } from '@/api/http'
import { publicApi } from '@/api/services'
import { onDataChange, receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { FakeRecognition, stubSpeech } from '@/test/fakeSpeech'
import { acceptReport, apiStatusError, buttonNamed, deferred, lastActionToast, withSetup } from '@/test/helpers'
import type { XiaomeiMemoryNote, XiaomeiReply, XiaomeiSummary } from '@/types/ai'
import { clearDiagnostics, installDiagnostics } from '@/utils/diagnostics'
import { storageKeys } from '@/utils/storage'

const api = vi.hoisted(() => ({
  xiaomeiReply: vi.fn<typeof aiHelperApi.xiaomeiReply>(),
  xiaomeiSummary: vi.fn<typeof aiHelperApi.xiaomeiSummary>(),
  xiaomeiLiveCall: vi.fn<typeof aiHelperApi.xiaomeiLiveCall>(),
  xiaomeiMemory: vi.fn<typeof aiHelperApi.xiaomeiMemory>(),
  forgetXiaomeiNote: vi.fn<typeof aiHelperApi.forgetXiaomeiNote>(),
  restoreXiaomeiNote: vi.fn<typeof aiHelperApi.restoreXiaomeiNote>(),
  report: vi.fn<typeof aiHelperApi.report>(),
}))

vi.mock('@/api/ai', () => ({ aiHelperApi: api }))
vi.mock('@tavus/embed', () => ({}))

import AiTalkTab from './AiTalkTab.vue'

const OPENER = '你好！我是小美。今天过得怎么样？'

function mountTalk(blocked: 'limit' | 'unavailable' | null = null, tavusDeploymentId?: string) {
  return mount(AiTalkTab, {
    attachTo: document.body,
    props: { blocked, aiNotice: 'AI can make mistakes.', tavusDeploymentId },
    global: { stubs: { IconGlyph: true, teleport: true } },
  })
}

async function typeAndSend(wrapper: ReturnType<typeof mountTalk>, text: string) {
  await wrapper.get('.ai-talk-type input').setValue(text)
  await wrapper.get('.ai-talk-type').trigger('submit')
  await flushPromises()
}

/** A summary needs two replies. */
async function endAfterTwoReplies(wrapper: ReturnType<typeof mountTalk>, text: string) {
  await typeAndSend(wrapper, text)
  await typeAndSend(wrapper, '谢谢')
  await wrapper.get('[data-testid="ai-talk-end"]').trigger('click')
  await flushPromises()
}

const line = (chinese: string, pinyin = `pinyin of ${chinese}`, translation = `meaning of ${chinese}`) => ({
  chinese,
  pinyin,
  translation,
})

/** Her summary as the server sends it: without feedback, words or notes unless `overrides` has some. */
function mockSummary(overrides: Partial<XiaomeiSummary> = {}): void {
  api.xiaomeiSummary.mockResolvedValue({
    status: 'SUCCESS',
    message: null,
    goodbye: line('再见！'),
    feedback: null,
    newExpressions: [],
    wordsUsed: [],
    memory: [],
    ...overrides,
  })
}

function answer(overrides: Partial<XiaomeiReply>): XiaomeiReply {
  return { status: 'SUCCESS', message: null, reply: null, naturalVersion: null, tip: null, ...overrides }
}

const replyWith = (chinese: string) => answer({ reply: line(chinese) })

async function mountLiveCall() {
  const wrapper = mountTalk(null, 'demo-deployment')
  await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
  await flushPromises()
  return wrapper
}

async function speakInCall(wrapper: VueWrapper, role: 'replica' | 'user', speech: string) {
  wrapper.get('tavus-embed').element.dispatchEvent(
    new CustomEvent('tavus:protocol-message', {
      detail: { event_type: 'conversation.utterance', properties: { role, speech } },
    }),
  )
  await flushPromises()
}

async function mountTypedAfterLiveError() {
  const wrapper = await mountLiveCall()
  wrapper.get('tavus-embed').element.dispatchEvent(new CustomEvent('tavus:error'))
  await flushPromises()
  return wrapper
}

function mountKeptAliveTalk(tavusDeploymentId?: string) {
  const isTalk = ref(true)
  const OtherTab = defineComponent(() => () => h('div', 'Other tab'))
  const Tabs = defineComponent(
    () => () =>
      h(KeepAlive, null, () =>
        isTalk.value
          ? h(AiTalkTab, { blocked: null, aiNotice: 'AI can make mistakes.', tavusDeploymentId })
          : h(OtherTab),
      ),
  )
  const wrapper = mount(Tabs, { global: { stubs: { IconGlyph: true } } })
  return { wrapper, isTalk }
}

describe('AiTalkTab (Talk with Xiaomei)', () => {
  it('opens with Xiaomei greeting and, without speech recognition, lets the student type', () => {
    const wrapper = mountTalk()

    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe(OPENER)
    expect(wrapper.find('[data-testid="ai-talk-mic"]').exists()).toBe(false)
    expect(wrapper.find('.ai-talk-type input').exists()).toBe(true)
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    // The scripted opener is not an AI answer, so it carries no AI label and cannot be reported.
    expect(wrapper.find('[data-testid="ai-result-label"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="ai-talk-end"]').element.disabled).toBe(true)
  })

  it('records a live call once the learner has spoken in it, and again if the first try is lost', async () => {
    api.xiaomeiLiveCall.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null)
    const wrapper = await mountLiveCall()

    await speakInCall(wrapper, 'replica', '你想喝什么？')
    expect(api.xiaomeiLiveCall).not.toHaveBeenCalled()
    await speakInCall(wrapper, 'user', '我想喝茶。')
    expect(wrapper.emitted('used')).toBeUndefined()
    await speakInCall(wrapper, 'user', '谢谢。')
    await speakInCall(wrapper, 'user', '再见。')

    expect(api.xiaomeiLiveCall).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('used')).toHaveLength(1)
  })

  it('offers Support for a missing live reply and reports only completed Xiaomei text after hanging up', async () => {
    api.xiaomeiLiveCall.mockResolvedValue(null)
    api.report.mockImplementation(acceptReport)
    const wrapper = await mountLiveCall()
    const embed = wrapper.get('tavus-embed').element
    embed.dispatchEvent(new CustomEvent('tavus:conversation-started'))
    for (const properties of [
      { role: 'replica', speech: 'preview only', final: false },
      { role: 'unknown', speech: 'unknown speaker' },
    ]) {
      embed.dispatchEvent(
        new CustomEvent('tavus:protocol-message', {
          detail: { event_type: 'conversation.utterance', properties },
        }),
      )
    }
    await speakInCall(wrapper, 'user', '你好。')
    await speakInCall(wrapper, 'replica', '我很好。')
    await speakInCall(wrapper, 'replica', '你呢？')
    const flag = '[data-testid="ai-transcript-report"]'
    expect(wrapper.findAll(flag)).toHaveLength(1)
    expect(wrapper.get<HTMLButtonElement>(flag).element.disabled).toBe(true)
    await buttonNamed(wrapper, 'Hang up').trigger('click')
    expect(wrapper.get('a[href="/student/support"]').text()).toContain('Support')
    expect(wrapper.get('a[href="/student/support"]').attributes('target')).toBe('_blank')
    await wrapper.get(flag).trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()
    expect(api.report.mock.lastCall?.[0]).toEqual({
      featureKey: 'XIAOMEI_CONVERSATION',
      reasonCategory: 'INCORRECT_CONTENT',
      promptSnapshot: `小美: ${OPENER}\nYou: 你好。`,
      aiResponseSnapshot: '我很好。',
    })
    expect(wrapper.findAll(flag)).toHaveLength(0)
    expect(wrapper.get('.ai-transcript .ai-reported').text()).toBe('Reported')
    expect(wrapper.get('.ai-talk-tools').text()).toContain('Report')
  })

  it('leads to the notes without asking for a summary once the text replies it needs are blocked', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('很好！'))
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    await typeAndSend(wrapper, '谢谢')
    const end = wrapper.get<HTMLButtonElement>('[data-testid="ai-talk-end"]')
    expect(end.element.disabled).toBe(false)

    await wrapper.setProps({ blocked: 'limit' })
    expect(end.element.disabled).toBe(false)
    expect(wrapper.get('[data-testid="ai-talk-end-hint"]').text()).toBe(
      'Summaries aren’t available right now. End it to see what Xiaomei remembers.',
    )
    api.xiaomeiMemory.mockResolvedValueOnce([{ id: 7, text: 'Studies Chinese at school', planReason: null }])
    await end.trigger('click')
    await flushPromises()
    expect(api.xiaomeiSummary).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-talk-summary"] [role="alert"]').text()).toContain('Summaries aren’t available')
    expect(wrapper.get('[data-testid="ai-memory-note"]').text()).toContain('Studies Chinese at school')
  })

  it('shows a failed notes read and retries it without asking for a blocked summary', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好！'))
    api.xiaomeiMemory.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    await typeAndSend(wrapper, '谢谢')
    await wrapper.setProps({ blocked: 'limit' })
    await wrapper.get('[data-testid="ai-talk-end"]').trigger('click')
    await flushPromises()

    const summary = wrapper.get('[data-testid="ai-talk-summary"]')
    expect(summary.text()).toContain('We couldn’t load what Xiaomei remembers.')
    await buttonNamed(summary, 'Try again').trigger('click')
    await flushPromises()
    expect(summary.text()).not.toContain('We couldn’t load')
    expect(summary.text()).toContain('Nothing for now.')
    expect(api.xiaomeiMemory).toHaveBeenCalledTimes(2)
    expect(api.xiaomeiSummary).not.toHaveBeenCalled()
  })

  it('keeps an active typing session when the video settings arrive late', async () => {
    const wrapper = mountTalk()
    await wrapper.get('.ai-talk-type input').setValue('我想练习')
    await wrapper.setProps({ tavusDeploymentId: 'demo-deployment' })
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('我想练习')
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
  })

  it('keeps the typed reply available for retry when video settings arrive during a failed send', async () => {
    const pending = deferred<XiaomeiReply>()
    api.xiaomeiReply.mockReturnValueOnce(pending.promise)
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '我想练习')
    await wrapper.setProps({ tavusDeploymentId: 'demo-deployment' })
    pending.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('我想练习')
    expect(api.xiaomeiReply).toHaveBeenCalledOnce()
  })

  it('does not start a live call with a previous account’s transcript', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好啊。'))
    const wrapper = await mountTypedAfterLiveError()
    await typeAndSend(wrapper, '我想练习')
    setAccessToken(null)
    await buttonNamed(wrapper, 'Use the microphone').trigger('click')
    await flushPromises()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
  })

  it.each([true, false])(
    'keeps only a local failure category when a live call fails (connected=%s)',
    async (connected) => {
      installDiagnostics()
      clearDiagnostics()
      onTestFinished(clearDiagnostics)
      const wrapper = await mountLiveCall()
      const video = wrapper.get('tavus-embed').element
      if (connected) video.dispatchEvent(new CustomEvent('tavus:conversation-started'))
      await speakInCall(wrapper, 'replica', 'private speech')
      video.dispatchEvent(
        new CustomEvent('tavus:error', { detail: { code: 'private text', conversationId: 'hidden' } }),
      )
      await flushPromises()
      expect(window.mandarinSparkDiagnostics?.()).toEqual([
        { source: 'browser', result: connected ? 'video-disconnected' : 'video-unavailable', at: expect.any(Number) },
      ])
      expect(api.xiaomeiLiveCall).not.toHaveBeenCalled()
    },
  )

  it('says a call that broke off was cut off, not that it could not connect', async () => {
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed').element
    video.dispatchEvent(new CustomEvent('tavus:conversation-started'))
    await flushPromises()
    expect(wrapper.text()).toContain('Live with Xiaomei')
    video.dispatchEvent(new CustomEvent('tavus:error', { detail: { code: 'CONVERSATION_ERROR' } }))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'The live call was cut off. Your conversation is kept, and you can call again.',
    )
  })

  it('uses the connection fallback for unknown video errors, including inherited property names', async () => {
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed').element
    video.dispatchEvent(new CustomEvent('tavus:error', { detail: { code: 'constructor' } }))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Couldn’t connect')
    expect(wrapper.find('.ai-talk-type input').exists()).toBe(true)
  })

  /** The embed as it behaves when a start leads nowhere: the promise resolves and only events tell why. */
  async function startLiveCall(during: (video: Element) => void = () => undefined) {
    vi.useFakeTimers()
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed').element
    Object.assign(video, { startConversation: () => Promise.resolve(during(video)) })
    video.dispatchEvent(new CustomEvent('tavus:ready'))
    await vi.advanceTimersByTimeAsync(500)
    return { wrapper, video }
  }
  const connectingEvent = () => new CustomEvent('tavus:state-change', { detail: { state: 'connecting' } })
  function stubMicrophone(state: PermissionState, kinds: MediaDeviceKind[] = ['audioinput']): void {
    vi.stubGlobal('navigator', {
      permissions: { query: () => Promise.resolve({ state }) },
      mediaDevices: { enumerateDevices: () => Promise.resolve(kinds.map((kind) => ({ kind }))) },
    })
  }

  it('says a call the service refused could not connect instead of closing it without a word', async () => {
    const { wrapper } = await startLiveCall((video) => {
      video.dispatchEvent(connectingEvent())
      video.dispatchEvent(new CustomEvent('tavus:conversation-ended', { detail: { conversationId: '' } }))
    })
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('Couldn’t connect')
    expect(wrapper.find('.ai-talk-type input').exists()).toBe(true)
    expect(wrapper.emitted('toast')).toBeUndefined()
  })

  it('tells the learner that a running call has ended at the other end', async () => {
    const { wrapper, video } = await startLiveCall((embed) => {
      embed.dispatchEvent(connectingEvent())
      embed.dispatchEvent(new CustomEvent('tavus:conversation-started'))
    })
    expect(wrapper.get('.ai-talk-live-controls [role="status"]').text()).toBe('Live with Xiaomei')
    video.dispatchEvent(new CustomEvent('tavus:conversation-ended'))
    await flushPromises()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.emitted('toast')).toEqual([['The live call has ended. Your conversation is kept.']])
  })

  it.each<[string, PermissionState, MediaDeviceKind[]]>([
    ['blocked for this site', 'denied', ['audioinput']],
    ['not plugged in', 'granted', ['audiooutput']],
  ])('explains a microphone that is %s and opens typing', async (_, permission, kinds) => {
    stubMicrophone(permission, kinds)
    const { wrapper } = await startLiveCall()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('Microphone blocked or not found.')
    expect(wrapper.find('.ai-talk-type input').exists()).toBe(true)
  })

  it('names a page that may not use the microphone, although the browser also reports it as blocked', async () => {
    stubMicrophone('denied')
    // The embed resolves the start first and sends this error a few frames later.
    const { wrapper } = await startLiveCall((video) => {
      const detail = { code: 'MICROPHONE_BLOCKED_BY_PAGE' }
      setTimeout(() => video.dispatchEvent(new CustomEvent('tavus:error', { detail })), 50)
    })
    expect(wrapper.get('[role="alert"]').text()).toContain('Open this page in Chrome or Edge')
  })

  it('does not claim to be connecting while the video waits for its own start button', async () => {
    stubMicrophone('prompt')
    const { wrapper, video } = await startLiveCall()
    const status = wrapper.get('.ai-talk-live-controls [role="status"]')
    expect(status.text()).toBe('Not connected yet')
    video.dispatchEvent(connectingEvent())
    await flushPromises()
    expect(status.text()).toBe('Connecting to Xiaomei…')
  })

  it('returns to typing if the video frame never becomes ready and ignores a late ready event', async () => {
    vi.useFakeTimers()
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed').element
    const startConversation = vi.fn()
    Object.assign(video, { startConversation })
    await vi.advanceTimersByTimeAsync(30_000)
    video.dispatchEvent(new CustomEvent('tavus:ready'))
    expect(startConversation).not.toHaveBeenCalled()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-type input').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toContain('Couldn’t connect')
  })

  it('stops a live call if the configured deployment is withdrawn', async () => {
    const wrapper = await mountLiveCall()
    const endConversation = vi.fn()
    Object.assign(wrapper.get('tavus-embed').element, { endConversation })
    await wrapper.setProps({ tavusDeploymentId: '' })
    await flushPromises()
    expect(endConversation).toHaveBeenCalledOnce()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
  })

  it('starts live on the original microphone, shares the scenario and records the call in the same transcript', async () => {
    const wrapper = mountTalk('limit', 'demo-deployment')
    expect(wrapper.get('[data-testid="ai-talk-status"]').text()).toBe('Click the mic to talk with Xiaomei!')
    expect(wrapper.findAll('.ai-talk-voice-dock button')).toHaveLength(1)

    await buttonNamed(wrapper, 'Order at a café').trigger('click')
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    await flushPromises()

    const video = wrapper.get('.ai-talk-live-video tavus-embed')
    const greeting = '你好！欢迎光临。你想喝点儿什么？'
    expect(video.attributes('deployment-id')).toBe('demo-deployment')
    expect(video.attributes('conversational-context')).toContain('Order at a café')
    expect(video.attributes('custom-greeting')).toBe(greeting)
    expect(video.attributes('camera-on-start')).toBe('off')
    expect(wrapper.get('.ai-talk-current-scenario').text()).toBe('Order at a café')
    expect(wrapper.find('.ai-talk-scenarios .filter-chips').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-live-controls [role="status"]').text()).toBe('Connecting to Xiaomei…')
    expect(wrapper.find('.xiaomei-live-placeholder .ai-xiaomei-avatar').exists()).toBe(true)
    const startConversation = vi.fn().mockResolvedValue(undefined)
    const endConversation = vi.fn().mockResolvedValue(undefined)
    Object.assign(video.element, { startConversation, endConversation })
    video.element.dispatchEvent(new CustomEvent('tavus:ready'))
    expect(startConversation).toHaveBeenCalledOnce()
    video.element.dispatchEvent(new CustomEvent('tavus:conversation-started'))

    const speak = (role: string, speech: string, final?: boolean) =>
      video.element.dispatchEvent(
        new CustomEvent('tavus:protocol-message', {
          detail: { event_type: 'conversation.utterance', properties: { role, speech, final } },
        }),
      )
    speak('replica', greeting)
    speak('user', '我想要', false)
    speak('user', '我想要一杯奶茶。')
    const longReply = '你想喝冰的还是热的？'.repeat(40)
    speak('replica', longReply)
    await flushPromises()
    expect(wrapper.find('.xiaomei-live-placeholder').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-live-controls [role="status"]').text()).toBe('Live with Xiaomei')
    expect(wrapper.findAll('.ai-talk-rail .ai-transcript-line').map((line) => line.text())).toEqual([
      greeting,
      '我想要一杯奶茶。',
      longReply,
    ])

    await buttonNamed(wrapper.get('.ai-talk-live-controls'), 'Hang up').trigger('click')

    expect(endConversation).toHaveBeenCalledOnce()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(buttonNamed(wrapper, 'Order at a café').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe(longReply)
    expect(wrapper.findAll('.ai-talk-rail .ai-transcript-line')).toHaveLength(3)
  })

  it('opens the typed composer when the browser blocks the live call, and lets the learner retry in one click', async () => {
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed')
    const endConversation = vi.fn().mockResolvedValue(undefined)
    Object.assign(video.element, { endConversation })

    video.element.dispatchEvent(new CustomEvent('tavus:error', { detail: { code: 'MICROPHONE_BLOCKED_BY_PAGE' } }))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Chrome or Edge')
    expect(endConversation).toHaveBeenCalledOnce()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-type input').attributes('disabled')).toBeUndefined()

    await buttonNamed(wrapper, 'Try the microphone again').trigger('click')
    await flushPromises()
    expect(wrapper.find('.ai-talk-live-video tavus-embed').exists()).toBe(true)
  })

  it.each(['is missing', 'throws', 'rejects'])('recovers when the live start method %s', async (failure) => {
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed').element
    if (failure !== 'is missing')
      Object.assign(video, {
        startConversation() {
          if (failure === 'throws') throw new Error('Cannot connect')
          return Promise.reject(new Error('Cannot connect'))
        },
      })
    video.dispatchEvent(new CustomEvent('tavus:ready'))
    await flushPromises()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-type input').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toContain('Couldn’t connect')
  })

  it('falls back to typing when Tavus transitions to unavailable via tavus:mode-change', async () => {
    const wrapper = await mountLiveCall()

    wrapper
      .get('tavus-embed')
      .element.dispatchEvent(new CustomEvent('tavus:mode-change', { detail: { mode: 'unavailable' } }))
    await flushPromises()

    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-type input').attributes('disabled')).toBeUndefined()
  })

  it('continues from earlier typed turns when the learner switches to live voice', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('你想喝什么？'))
    const wrapper = await mountTypedAfterLiveError()
    await typeAndSend(wrapper, '我有点渴。')

    await buttonNamed(wrapper, 'Use the microphone').trigger('click')
    await flushPromises()
    const video = wrapper.get('.ai-talk-live-video tavus-embed')
    expect(video.attributes('custom-greeting')).toBe('我们接着聊吧。')
    expect(video.attributes('conversational-context')).toContain('我有点渴。')
    expect(video.attributes('conversational-context')).toContain('你想喝什么？')
  })

  it('redacts personal identifiers from earlier turns before sending live-call context to Tavus', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    const wrapper = await mountTypedAfterLiveError()
    await typeAndSend(
      wrapper,
      'Contact me at me@example.com or 012-345-6789, IC 990101-14-1234. 另一个邮箱是amélie@café.example。 School: "mei..li@school"@localhost or mei+o\'neil@school.example.',
    )

    await buttonNamed(wrapper, 'Use the microphone').trigger('click')
    await flushPromises()
    const context = wrapper.get('.ai-talk-live-video tavus-embed').attributes('conversational-context')
    expect(context).toContain(
      'Contact me at [EMAIL] or [PHONE], IC [ID_NUMBER]. 另一个邮箱是[EMAIL]。 School: [EMAIL] or [EMAIL].',
    )
    expect(context).not.toContain('@')
  })

  it('ends live video when leaving the kept-alive Talk tab', async () => {
    const { wrapper, isTalk } = mountKeptAliveTalk('demo-deployment')
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    await flushPromises()
    const endConversation = vi.fn().mockResolvedValue(undefined)
    Object.assign(wrapper.get('tavus-embed').element, { endConversation })

    isTalk.value = false
    await flushPromises()
    expect(endConversation).toHaveBeenCalledOnce()

    isTalk.value = true
    await flushPromises()
    expect(wrapper.find('tavus-embed').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-talk-mic"]').exists()).toBe(true)
  })

  it('redacts whole turns before limiting the context for text, voice and summary', async () => {
    const prefix = '练'.repeat(287) + ' '
    const longReply = prefix + 'contact.alias@example.test'
    api.xiaomeiReply.mockResolvedValueOnce(replyWith(longReply)).mockResolvedValueOnce(replyWith('好的。'))
    mockSummary()
    const wrapper = await mountTypedAfterLiveError()
    await typeAndSend(wrapper, '你好')
    await typeAndSend(wrapper, '谢谢')
    const safeReply = prefix + '[EMAIL]'
    expect(api.xiaomeiReply.mock.lastCall?.[0].turns.at(-1)?.text).toBe(safeReply)
    expect(wrapper.get('.ai-talk-rail').text()).toContain(longReply)

    await buttonNamed(wrapper, 'Use the microphone').trigger('click')
    await flushPromises()
    const context = wrapper.get('tavus-embed').attributes('conversational-context') ?? ''
    expect(context).toContain(safeReply)
    expect(context).not.toContain('contact.')

    await buttonNamed(wrapper.get('.ai-talk-live-controls'), 'Hang up').trigger('click')
    await wrapper.get('[data-testid="ai-talk-end"]').trigger('click')
    await flushPromises()
    expect(api.xiaomeiSummary.mock.lastCall?.[0].turns[2]?.text).toBe(safeReply)
  })

  it('sends the reply with the earlier turns and shows her answer with a more natural version', async () => {
    api.xiaomeiReply.mockResolvedValue(
      answer({
        reply: line('太好了！你喜欢喝什么？', 'Tài hǎo le!', 'Great!'),
        naturalVersion: '我今天很好。',
        tip: 'Add 很 before an adjective.',
      }),
    )
    const wrapper = mountTalk()

    await typeAndSend(wrapper, '我今天好')

    expect(api.xiaomeiReply).toHaveBeenCalledWith({
      scenario: 'MEET_XIAOMEI',
      turns: [{ speaker: 'XIAOMEI', text: OPENER }],
      message: '我今天好',
      languagePreference: 'en',
    })
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe('太好了！你喜欢喝什么？')
    expect(wrapper.get('[data-testid="ai-talk-tip"]').text()).toContain('我今天很好。')
    expect(wrapper.find('[data-testid="ai-result-label"]').exists()).toBe(true)
    expect(wrapper.findAll('.ai-transcript li')).toHaveLength(3)
    expect(wrapper.emitted('used')).toHaveLength(1)
  })

  it('keeps the room of her last line under the dots while she thinks, so the stage does not move', async () => {
    const pending = deferred<XiaomeiReply>()
    api.xiaomeiReply.mockReturnValueOnce(pending.promise)
    const wrapper = mountTalk()
    const now = () => wrapper.get('.ai-talk-now')
    expect(now().find('.ai-dots').exists()).toBe(false)

    await typeAndSend(wrapper, '你好')
    expect(now().classes()).toContain('is-thinking')
    expect(now().find('.ai-dots').exists()).toBe(true)
    expect(now().get('[data-testid="ai-talk-line"]').text()).toBe(OPENER)

    pending.resolve(replyWith('我很好。'))
    await flushPromises()
    expect(now().classes()).not.toContain('is-thinking')
    expect(now().find('.ai-dots').exists()).toBe(false)
    expect(now().get('[data-testid="ai-talk-line"]').text()).toBe('我很好。')
  })

  it('takes the reply back and keeps the typed text when SparkBot is unavailable', async () => {
    api.xiaomeiReply.mockResolvedValue(
      answer({ status: 'UNAVAILABLE', message: 'AI Helper is currently unavailable. Please try again later.' }),
    )
    const wrapper = mountTalk()

    await typeAndSend(wrapper, '你好')

    expect(wrapper.findAll('.ai-transcript li')).toHaveLength(1)
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('你好')
    expect(wrapper.get('.callout.is-danger').text()).toBe('AI Helper is currently unavailable. Please try again later.')
  })

  it('ignores pasted controls without adding an empty line to the conversation', async () => {
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '\u200b \u2060')
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
    expect(wrapper.findAll('.ai-transcript li')).toHaveLength(1)
    expect(wrapper.get<HTMLButtonElement>('.ai-talk-type button').element.disabled).toBe(true)

    api.xiaomeiReply.mockResolvedValue(replyWith('你好！'))
    await typeAndSend(wrapper, ' 你\u200b好 ')
    expect(api.xiaomeiReply.mock.lastCall?.[0].message).toBe('你好')
  })

  it('silences the current line and pending replies until voice is turned back on', async () => {
    const speech = stubSpeech([{ lang: 'zh-CN' }])
    const pending = deferred<XiaomeiReply>()
    api.xiaomeiReply
      .mockResolvedValueOnce(replyWith('我很好。'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(replyWith('再见！'))
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    expect(speech.utterance().text).toBe('我很好。')
    const originalRate = speech.utterance().rate
    speech.cancel.mockClear()

    await typeAndSend(wrapper, '你呢')
    await buttonNamed(wrapper, 'Voice on').trigger('click')
    expect(speech.cancel).toHaveBeenCalledOnce()
    pending.resolve(replyWith('一样。'))
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe('一样。')
    expect(speech.speak).toHaveBeenCalledOnce()

    await buttonNamed(wrapper, 'Voice off').trigger('click')
    await buttonNamed(wrapper, 'Slow').trigger('click')
    await typeAndSend(wrapper, '谢谢')
    expect(speech.utterance().text).toBe('再见！')
    expect(speech.utterance().rate).toBeLessThan(originalRate)
  })

  it('ends the conversation with a summary from the whole conversation', async () => {
    const speech = stubSpeech([{ lang: 'zh-HK' }])
    api.xiaomeiReply.mockResolvedValue(replyWith('我也很好！'))
    mockSummary({
      goodbye: line('再见！下次见！', 'Zàijiàn!', 'Bye!'),
      feedback: 'You answered every question in Chinese.',
      newExpressions: [line('下次见', 'xià cì jiàn', 'see you next time')],
      wordsUsed: [line('很', 'hěn', 'very')],
    })
    const wrapper = mountTalk()
    expect(wrapper.find('.ai-talk-voice').exists()).toBe(false)
    await endAfterTwoReplies(wrapper, '我很好')

    expect(api.xiaomeiSummary).toHaveBeenCalledWith({
      scenario: 'MEET_XIAOMEI',
      turns: [
        { speaker: 'XIAOMEI', text: OPENER },
        { speaker: 'STUDENT', text: '我很好' },
        { speaker: 'XIAOMEI', text: '我也很好！' },
        { speaker: 'STUDENT', text: '谢谢' },
        { speaker: 'XIAOMEI', text: '我也很好！' },
      ],
      languagePreference: 'en',
    })
    const summary = wrapper.get('[data-testid="ai-talk-summary"]')
    expect(summary.text()).toContain('再见！下次见！')
    expect(summary.text()).toContain('You answered every question in Chinese.')
    expect(summary.text()).toContain('下次见')
    expect(summary.find('.ai-expression-listen').exists()).toBe(false)
    speech.setVoices([{ lang: 'cmn' }])
    await flushPromises()
    await summary.get('.ai-expression-listen').trigger('click')
    expect(speech.utterance().text).toBe('下次见')
  })

  it('keeps live-video data sharing in the guidance on the conversation summary', async () => {
    vi.spyOn(publicApi, 'platformSettings').mockRejectedValue(new Error('offline'))
    api.xiaomeiReply.mockResolvedValue(replyWith('你好！'))
    mockSummary()
    const wrapper = await mountTypedAfterLiveError()
    await endAfterTwoReplies(wrapper, '你好')

    await wrapper.get('[data-testid="ai-responsible-link"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-responsible-drawer"]').text()).toContain('Tavus receives the call audio')
  })

  it('says the summary failed, not that Xiaomei could not reply, when SparkBot answers without a summary', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('我也很好！'))
    mockSummary({ status: 'FAILED', goodbye: null })
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我很好')

    const alert = wrapper.get('[data-testid="ai-talk-summary"]').get('[role="alert"]')
    expect(alert.text()).toContain('Xiaomei couldn’t write the summary. Please try again.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(alert.text()).toContain('Xiaomei tidak dapat menulis ringkasan. Sila cuba lagi.')
    expect(api.xiaomeiSummary).toHaveBeenCalledOnce()
  })

  it('offers the summary after two replies, and says so under End conversation', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    const wrapper = mountTalk()
    const end = () => wrapper.get<HTMLButtonElement>('[data-testid="ai-talk-end"]')
    const hint = () => wrapper.get('[data-testid="ai-talk-end-hint"]')

    expect(hint().text()).toBe('Reply twice to get a summary.')
    expect(end().attributes('aria-describedby')).toBe(hint().attributes('id'))
    await typeAndSend(wrapper, '你好')
    expect(end().element.disabled).toBe(true)

    await typeAndSend(wrapper, '谢谢')
    expect(end().element.disabled).toBe(false)
    expect(hint().text()).toBe('Two replies done. End it to see your summary.')
    expect(end().attributes('aria-describedby')).toBe(hint().attributes('id'))
  })

  it('protects the unsent first reply until a scenario switch is confirmed', async () => {
    const wrapper = mountTalk()
    const draft = wrapper.get<HTMLInputElement>('.ai-talk-type input')
    await draft.setValue('我今天')
    await buttonNamed(wrapper, 'Order at a café').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(draft.element.value).toBe('我今天')
    await buttonNamed(wrapper, 'Order at a café').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(draft.element.value).toBe('')
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
  })

  it('translates a failed reply without sending it again', async () => {
    api.xiaomeiReply.mockResolvedValue(answer({ status: 'FAILED' }))
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Xiaomei tidak dapat membalas. Sila cuba lagi.')
    expect(api.xiaomeiReply).toHaveBeenCalledOnce()
  })

  it('tells the page while a chat with replies has no summary yet', async () => {
    api.xiaomeiReply.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(replyWith('好的。'))
    const wrapper = mountTalk()
    const last = () => wrapper.emitted('chatting')?.at(-1)?.[0]
    // The line that could not be sent goes back to the field, where leaving would lose it.
    await typeAndSend(wrapper, '你好')
    expect(last()).toBe(true)
    await wrapper.get('.ai-talk-type input').setValue('')
    expect(last()).toBe(false)
    await typeAndSend(wrapper, '你好')
    expect(last()).toBe(true)
    await endAfterTwoReplies(wrapper, '你好')
    expect(last()).toBe(false)
  })

  it('hands the focus on to the summary, and with Talk again to the next reply', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    mockSummary()
    const wrapper = mountTalk()
    const press = async (button: Pick<DOMWrapper<HTMLButtonElement>, 'element' | 'trigger'>) => {
      button.element.focus()
      await button.trigger('click')
      await flushPromises()
    }
    await typeAndSend(wrapper, '你好')
    await typeAndSend(wrapper, '谢谢')
    await press(wrapper.get('[data-testid="ai-talk-end"]'))
    expect(document.activeElement).toBe(wrapper.get('[data-testid="ai-talk-summary"] h2').element)

    await press(buttonNamed(wrapper, 'Talk again'))
    expect(document.activeElement).toBe(wrapper.get('.ai-talk-type input').element)
  })

  it('keeps the focus on the summary when Try again goes away with its error', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    mockSummary({ status: 'FAILED', goodbye: null })
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '你好')
    api.xiaomeiSummary.mockReturnValueOnce(new Promise(() => {}))
    const retry = buttonNamed(wrapper.get('[data-testid="ai-talk-summary"]'), 'Try again')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(retry.element.isConnected).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="ai-talk-summary"] h2').element)
  })

  it('asks before switching scenario once the student has replied', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')

    await buttonNamed(wrapper, 'Order at a café').trigger('click')

    expect(wrapper.find('[data-testid="confirm-dialog-confirm"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe('好的。')
  })

  it('cannot send while the daily limit is reached', () => {
    const wrapper = mountTalk('limit')

    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.disabled).toBe(true)
  })

  it('shows her pinyin and English from the start, hides them on request, and the opener cannot be reported', async () => {
    const wrapper = mountTalk()
    const tools = () => wrapper.findAll('.ai-talk-tools button').map((button) => button.text())

    expect(wrapper.text()).toContain('Nǐ hǎo! Wǒ shì Xiǎoměi.')
    expect(wrapper.text()).toContain('Hi! I’m Xiaomei. How was your day?')
    expect(tools()).toEqual(['Hide pinyin', 'Hide English'])

    await buttonNamed(wrapper, 'Hide pinyin').trigger('click')
    await buttonNamed(wrapper, 'Hide English').trigger('click')

    expect(wrapper.text()).not.toContain('Nǐ hǎo! Wǒ shì Xiǎoměi.')
    expect(wrapper.text()).not.toContain('Hi! I’m Xiaomei. How was your day?')
    expect(tools()).toEqual(['Pinyin', 'English'])
  })

  it('names the translation toggle after what it shows: in Bahasa Melayu her line is glossed in Malay', async () => {
    const wrapper = mountTalk()
    i18n.global.locale.value = 'ms'
    await flushPromises()

    expect(wrapper.text()).toContain('Hai! Saya Xiaomei. Bagaimana hari anda?')
    expect(wrapper.findAll('.ai-talk-tools button').map((button) => button.text())).toContain('Sembunyikan terjemahan')
    expect(wrapper.text()).not.toContain('Inggeris')

    await buttonNamed(wrapper, 'Sembunyikan terjemahan').trigger('click')

    expect(wrapper.text()).not.toContain('Hai! Saya Xiaomei. Bagaimana hari anda?')
    expect(wrapper.findAll('.ai-talk-tools button').map((button) => button.text())).toContain('Terjemahan')
  })

  it('shows the last reply on the stage and in the transcript, with its tip, and marks a reported line', async () => {
    api.xiaomeiReply.mockResolvedValue(
      answer({
        reply: line('真棒！', 'Zhēn bàng!', 'Awesome!'),
        naturalVersion: '我在学校学习中文。',
        tip: 'Place comes before the verb.',
      }),
    )
    api.report.mockImplementation(acceptReport)
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '我学习中文在学校。')

    expect(wrapper.get('.ai-talk-said').text()).toContain('我学习中文在学校。')
    expect(wrapper.get('[data-testid="ai-talk-tip"]').text()).toContain('Place comes before the verb.')
    expect(wrapper.get('.ai-transcript li:nth-child(2)').text()).toContain('Tip: 我在学校学习中文。')

    await buttonNamed(wrapper.get('.ai-talk-tools'), 'Report').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report.mock.lastCall?.[0]).toMatchObject({
      featureKey: 'XIAOMEI_CONVERSATION',
      // The lines before the reported one, by speaker.
      promptSnapshot: `小美: ${OPENER}\nYou: 我学习中文在学校。`,
      aiResponseSnapshot: '真棒！\nZhēn bàng!\nAwesome!\n我在学校学习中文。\nPlace comes before the verb.',
    })
    expect(wrapper.get('.ai-talk-tools .ai-reported').text()).toBe('Reported')
    expect(wrapper.emitted('reported')).toHaveLength(1)
  })

  it('measures practice time independently of changes to the computer clock', async () => {
    vi.useFakeTimers()
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    mockSummary()
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    await vi.advanceTimersByTimeAsync(120_000)
    vi.setSystemTime(Date.now() + 3_600_000)
    await typeAndSend(wrapper, '谢谢')
    await wrapper.get('[data-testid="ai-talk-end"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.ai-summary-heading').text()).toContain('· 2 min')
  })

  it('counts a live call from the first thing the learner says, not from opening it', async () => {
    vi.useFakeTimers()
    api.xiaomeiLiveCall.mockResolvedValue(null)
    mockSummary()
    const wrapper = await mountLiveCall()
    const video = wrapper.get('tavus-embed').element
    Object.assign(video, { startConversation: async () => undefined, endConversation: async () => undefined })
    video.dispatchEvent(new CustomEvent('tavus:ready'))
    video.dispatchEvent(new CustomEvent('tavus:conversation-started'))
    await vi.advanceTimersByTimeAsync(300_000)
    await speakInCall(wrapper, 'user', '我想喝茶。')
    await vi.advanceTimersByTimeAsync(120_000)
    await speakInCall(wrapper, 'user', '谢谢。')
    video.dispatchEvent(new CustomEvent('tavus:conversation-ended'))
    await flushPromises()
    await wrapper.get('[data-testid="ai-talk-end"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.ai-summary-heading').text()).toContain('· 2 min')
  })

  it('starts counting with the first reply that stays in the conversation', async () => {
    vi.useFakeTimers()
    api.xiaomeiReply.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(replyWith('好的。'))
    mockSummary()
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    await vi.advanceTimersByTimeAsync(300_000)
    await endAfterTwoReplies(wrapper, '你好')
    expect(wrapper.get('.ai-summary-heading').text()).toContain('· 1 min')
  })

  it.each([
    [0, 2],
    [60_000, 3],
  ])('counts only the minutes the chat was on screen (first visit %i ms)', async (visit, minutes) => {
    vi.useFakeTimers()
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    mockSummary()
    const { wrapper, isTalk } = mountKeptAliveTalk()
    const talk = wrapper.findComponent(AiTalkTab)
    await typeAndSend(talk, '你好')
    await vi.advanceTimersByTimeAsync(visit)
    isTalk.value = false
    await vi.advanceTimersByTimeAsync(600_000)
    isTalk.value = true
    await vi.advanceTimersByTimeAsync(120_000)
    await endAfterTwoReplies(talk, '谢谢')
    expect(talk.get('.ai-summary-heading').text()).toContain(`· ${minutes} min`)
  })

  it('counts the minutes anew once another scenario starts', async () => {
    vi.useFakeTimers()
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    mockSummary()
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    await vi.advanceTimersByTimeAsync(300_000)
    await buttonNamed(wrapper, 'Order at a café').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await endAfterTwoReplies(wrapper, '你好')
    expect(wrapper.get('.ai-summary-heading').text()).toContain('· 1 min')
  })

  it('reports the written summary like any AI answer', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('我也很好！'))
    mockSummary({
      goodbye: line('再见！', 'Zàijiàn!', 'Bye!'),
      feedback: 'You answered in Chinese.',
      newExpressions: [line('下次见', 'xià cì jiàn', 'see you next time')],
    })
    api.report.mockImplementation(acceptReport)
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我很好')

    await wrapper.get('[data-testid="ai-summary-report"]').trigger('click')
    expect(wrapper.get('.overlay-title').text()).toBe('Report this summary')
    expect(wrapper.text()).toContain('Your conversation and Xiaomei’s summary are attached to the report.')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report.mock.lastCall?.[0]).toMatchObject({
      featureKey: 'XIAOMEI_CONVERSATION',
      promptSnapshot: `小美: ${OPENER}\nYou: 我很好\n小美: 我也很好！\nYou: 谢谢\n小美: 我也很好！`,
      aiResponseSnapshot: '再见！ Zàijiàn! Bye!\nYou answered in Chinese.\n下次见 xià cì jiàn see you next time',
    })
    expect(wrapper.find('[data-testid="ai-summary-report"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ai-talk-summary"] .ai-reported').text()).toBe('Reported')
    expect(wrapper.emitted('reported')).toHaveLength(1)
  })

  it('keeps the latest question with the reported reply when older turns would fill the snapshot', async () => {
    api.xiaomeiReply.mockResolvedValueOnce(replyWith('很'.repeat(4000))).mockResolvedValueOnce(replyWith('不客气。'))
    api.report.mockImplementation(acceptReport)
    const wrapper = mountTalk()
    await typeAndSend(wrapper, '你好')
    await typeAndSend(wrapper, '谢谢')

    await buttonNamed(wrapper.get('.ai-talk-tools'), 'Report').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({ promptSnapshot: 'You: 谢谢', aiResponseSnapshot: expect.stringContaining('不客气。') }),
      expect.any(String),
    )
  })

  it('sends a line of hers longer than the server takes in a turn cut to 300 characters', async () => {
    const long = '很'.repeat(320)
    api.xiaomeiReply.mockResolvedValueOnce(replyWith(long)).mockResolvedValueOnce(replyWith('好的。'))
    const wrapper = mountTalk()

    await typeAndSend(wrapper, '你好')
    await typeAndSend(wrapper, '谢谢')

    const turns = api.xiaomeiReply.mock.lastCall?.[0].turns
    expect(turns?.at(-1)).toEqual({ speaker: 'XIAOMEI', text: '很'.repeat(300) })
    // The transcript still shows her whole line.
    expect(wrapper.get('.ai-transcript li:nth-child(3)').text()).toContain(long)
  })

  it('goes on past the 24 lines the server takes, sending the latest ones', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('好的。'))
    const wrapper = mountTalk()

    for (let round = 1; round <= 13; round++) await typeAndSend(wrapper, `第${round}句`)

    const turns = api.xiaomeiReply.mock.lastCall?.[0].turns
    expect(turns).toHaveLength(24)
    expect(turns?.at(-2)).toEqual({ speaker: 'STUDENT', text: '第12句' })
    expect(wrapper.findAll('.ai-transcript li')).toHaveLength(27)
  })
})

describe('AiTalkTab: what Xiaomei will remember', () => {
  const PLAN_GOAL: XiaomeiMemoryNote = { id: 1, text: 'Travel to Shanghai', planReason: 'TRAVEL' }
  const FACT: XiaomeiMemoryNote = { id: 2, text: 'Studies Chinese at school', planReason: null }
  const memorySection = (wrapper: ReturnType<typeof mountTalk>) => wrapper.get('[data-testid="ai-summary-memory"]')
  const notes = (wrapper: ReturnType<typeof mountTalk>) =>
    wrapper.findAll('[data-testid="ai-memory-note"] .row-list-copy').map((note) => note.text())

  beforeEach(() => {
    api.xiaomeiReply.mockResolvedValue(replyWith('我也很好！'))
  })

  it('shows and forgets the notes before any reply, also while text replies are blocked', async () => {
    api.xiaomeiMemory.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([PLAN_GOAL, FACT])
    api.forgetXiaomeiNote.mockResolvedValueOnce([FACT])
    const wrapper = mountTalk('limit')
    const toggle = () => wrapper.get('[data-testid="ai-talk-notes"]')
    expect(toggle().text()).toBe('What Xiaomei remembers')
    expect(api.xiaomeiMemory).not.toHaveBeenCalled()

    await toggle().trigger('click')
    await flushPromises()
    const panel = () => wrapper.get('[data-testid="ai-talk-memory"]')
    expect(panel().get('[role="alert"]').text()).toContain('We couldn’t load what Xiaomei remembers.')
    await buttonNamed(panel(), 'Try again').trigger('click')
    await flushPromises()
    expect(panel().find('[role="alert"]').exists()).toBe(false)
    expect(notes(wrapper)).toEqual(['Travel to Shanghai (your plan)', 'Studies Chinese at school'])

    await buttonNamed(panel(), 'Forget').trigger('click')
    await flushPromises()
    expect(api.forgetXiaomeiNote).toHaveBeenCalledWith(1)
    expect(notes(wrapper)).toEqual(['Studies Chinese at school'])
    expect(lastActionToast(wrapper)[0]).toBe('Xiaomei will forget this.')

    await toggle().trigger('click')
    expect(wrapper.find('[data-testid="ai-talk-memory"]').exists()).toBe(false)
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
  })

  it('refreshes an open notes panel after another tab forgets a fact or changes the plan', async () => {
    api.xiaomeiMemory
      .mockResolvedValueOnce([PLAN_GOAL, FACT])
      .mockResolvedValueOnce([PLAN_GOAL])
      .mockResolvedValueOnce([])
    const wrapper = mountTalk()
    receiveDataChange('memory')
    await flushPromises()
    expect(api.xiaomeiMemory).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="ai-talk-notes"]').trigger('click')
    await flushPromises()
    expect(notes(wrapper)).toHaveLength(2)

    receiveDataChange('memory')
    await flushPromises()
    expect(notes(wrapper)).toEqual(['Travel to Shanghai (your plan)'])
    receiveDataChange('study')
    await flushPromises()
    expect(notes(wrapper)).toEqual([])
    expect(api.xiaomeiSummary).not.toHaveBeenCalled()
    expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()
  })

  it('removes a note the server says is already gone even if the list cannot be refreshed', async () => {
    mockSummary({ memory: [PLAN_GOAL, FACT] })
    api.forgetXiaomeiNote.mockRejectedValueOnce(apiStatusError(404, 'Xiaomei no longer remembers this.'))
    api.xiaomeiMemory.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我在学校学中文')
    await buttonNamed(memorySection(wrapper), 'Forget').trigger('click')
    await flushPromises()
    expect(notes(wrapper)).toEqual([FACT.text])
    expect(memorySection(wrapper).get('[role="alert"]').text()).toBe('Xiaomei no longer remembers this.')
    expect(wrapper.emitted('toast')).toBeUndefined()
  })

  it('does not carry a failed look at the notes over to the summary that shows them', async () => {
    api.xiaomeiMemory.mockRejectedValueOnce(new Error('offline'))
    mockSummary({ memory: [FACT] })
    const wrapper = mountTalk()
    await wrapper.get('[data-testid="ai-talk-notes"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-talk-memory"]').text()).toContain('We couldn’t load')
    await endAfterTwoReplies(wrapper, '我在学校学中文')
    expect(notes(wrapper)).toEqual(['Studies Chinese at school'])
    expect(memorySection(wrapper).find('[role="alert"]').exists()).toBe(false)
  })

  it('lists the plan goal and the facts with Forget, and says they stay in the learner’s own chats', async () => {
    mockSummary({ memory: [PLAN_GOAL, FACT] })
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我在学校学中文')

    const section = memorySection(wrapper)
    expect(section.get('h3').text()).toBe('Xiaomei will remember')
    expect(notes(wrapper)).toEqual(['Travel to Shanghai (your plan)', 'Studies Chinese at school'])
    expect(section.findAll('button').map((button) => button.attributes('aria-label'))).toEqual([
      'Forget “Travel to Shanghai (your plan)”',
      'Forget “Studies Chinese at school”',
    ])
    expect(section.text()).toContain('Used only in your own chats.')
  })

  it('forgets a note at once, with Undo in the toast that brings it back', async () => {
    mockSummary({ memory: [PLAN_GOAL, FACT] })
    const forgotten = deferred<XiaomeiMemoryNote[]>()
    api.forgetXiaomeiNote.mockReturnValue(forgotten.promise)
    api.restoreXiaomeiNote.mockResolvedValue([PLAN_GOAL, FACT])
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我在学校学中文')

    await buttonNamed(memorySection(wrapper), 'Forget').trigger('click')
    // Gone at once, before the server has answered.
    expect(notes(wrapper)).toEqual(['Studies Chinese at school'])
    expect(api.forgetXiaomeiNote).toHaveBeenCalledWith(1)
    forgotten.resolve([FACT])
    await flushPromises()

    const [message, undo] = lastActionToast(wrapper)
    expect(message).toBe('Xiaomei will forget this.')
    const marker = localStorage.getItem(storageKeys.changeMarker)
    expect(marker).toMatch(/^memory:\d+-[\d.e-]+$/)
    expect(undo.label).toBe('Undo')
    undo.run()
    await flushPromises()

    expect(api.restoreXiaomeiNote).toHaveBeenCalledWith(1)
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^memory:/)
    expect(localStorage.getItem(storageKeys.changeMarker)).not.toBe(marker)
    expect(notes(wrapper)).toEqual(['Travel to Shanghai (your plan)', 'Studies Chinese at school'])
  })

  it('keeps the section after the last note is forgotten, and puts back a note the server could not forget', async () => {
    mockSummary({ memory: [FACT] })
    api.forgetXiaomeiNote.mockRejectedValueOnce({ response: { status: 400 } }).mockResolvedValueOnce([])
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我在学校学中文')

    await buttonNamed(memorySection(wrapper), 'Forget').trigger('click')
    await flushPromises()
    expect(notes(wrapper)).toEqual(['Studies Chinese at school'])
    expect(memorySection(wrapper).get('[role="alert"]').text()).toBe('Xiaomei couldn’t forget this. Please try again.')
    expect(wrapper.emitted('toast')).toBeUndefined()
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(memorySection(wrapper).get('[role="alert"]').text()).toBe(
      'Xiaomei tidak dapat melupakan perkara ini. Sila cuba lagi.',
    )
    i18n.global.locale.value = 'en'
    await flushPromises()

    await buttonNamed(memorySection(wrapper), 'Forget').trigger('click')
    await flushPromises()
    expect(notes(wrapper)).toEqual([])
    expect(memorySection(wrapper).text()).toContain('Nothing for now.')
    expect(memorySection(wrapper).find('[role="alert"]').exists()).toBe(false)
  })

  it('checks the saved notes when the answer to Forget or to its Undo is lost', async () => {
    mockSummary({ memory: [FACT] })
    api.forgetXiaomeiNote.mockRejectedValueOnce({ request: {} })
    api.restoreXiaomeiNote.mockRejectedValueOnce({ request: {} })
    api.xiaomeiMemory.mockResolvedValueOnce([]).mockResolvedValueOnce([FACT])
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我在学校学中文')
    await buttonNamed(memorySection(wrapper), 'Forget').trigger('click')
    await flushPromises()
    expect(notes(wrapper)).toEqual([])
    const [message, undo] = lastActionToast(wrapper)
    expect(message).toBe('Xiaomei will forget this.')
    undo.run()
    await flushPromises()
    expect(notes(wrapper)).toEqual([FACT.text])
    expect(memorySection(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(api.xiaomeiMemory).toHaveBeenCalledTimes(2)
    expect(api.forgetXiaomeiNote).toHaveBeenCalledOnce()
    expect(api.restoreXiaomeiNote).toHaveBeenCalledOnce()
  })

  it('keeps a recovery action when a missing response cannot be checked', async () => {
    mockSummary({ memory: [FACT] })
    api.forgetXiaomeiNote.mockRejectedValueOnce({ request: {} })
    api.restoreXiaomeiNote.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce([FACT])
    api.xiaomeiMemory.mockRejectedValue({ request: {} })
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我在学校学中文')
    await buttonNamed(memorySection(wrapper), 'Forget').trigger('click')
    await flushPromises()
    expect(lastActionToast(wrapper)[0]).toEqual({ text: expect.stringContaining('couldn’t confirm'), tone: 'info' })
    expect(lastActionToast(wrapper)[1].label).toBe('Undo')
    lastActionToast(wrapper)[1].run()
    await flushPromises()
    expect(lastActionToast(wrapper)[0]).toEqual({ text: expect.stringContaining('couldn’t confirm'), tone: 'info' })
    expect(lastActionToast(wrapper)[1].label).toBe('Try again')
    lastActionToast(wrapper)[1].run()
    await flushPromises()
    expect(notes(wrapper)).toEqual([FACT.text])
    expect(api.forgetXiaomeiNote).toHaveBeenCalledOnce()
    expect(api.restoreXiaomeiNote).toHaveBeenCalledTimes(2)
  })

  it('still lists the plan goal, named by its reason, when SparkBot cannot write the summary', async () => {
    mockSummary({
      status: 'UNAVAILABLE',
      message: 'AI Helper is currently unavailable. Please try again later.',
      goodbye: null,
      memory: [{ id: 3, text: null, planReason: 'TRAVEL' }],
    })
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我很好')

    expect(wrapper.get('[data-testid="ai-talk-summary"] [role="alert"]').text()).toContain('AI Helper is currently')
    expect(notes(wrapper)).toEqual(['Travel (your plan)'])
  })

  it('asks for the notes alone when the summary request fails, and shows no section without any', async () => {
    api.xiaomeiSummary.mockRejectedValue(new Error('offline'))
    api.xiaomeiMemory.mockResolvedValueOnce([FACT])
    const wrapper = mountTalk()
    await endAfterTwoReplies(wrapper, '我很好')

    expect(api.xiaomeiMemory).toHaveBeenCalledOnce()
    expect(notes(wrapper)).toEqual(['Studies Chinese at school'])

    mockSummary()
    await buttonNamed(wrapper, 'Talk again').trigger('click')
    await endAfterTwoReplies(wrapper, '我很好')
    expect(wrapper.find('[data-testid="ai-summary-memory"]').exists()).toBe(false)
  })
})

describe('AiTalkTab reading Xiaomei aloud', () => {
  let synthesis: ReturnType<typeof stubSpeech>

  beforeEach(() => {
    synthesis = stubSpeech()
  })

  it('stays Speaking while her reply is read, whatever the line it cut off reports late', async () => {
    api.xiaomeiReply.mockResolvedValue(replyWith('真不错！'))
    const wrapper = mountTalk()
    const state = () => wrapper.get('.ai-talk-state').text()

    await buttonNamed(wrapper, 'Listen').trigger('click')
    synthesis.utterance(0).onstart?.()
    await flushPromises()
    expect(state()).toBe('Speaking…')

    await typeAndSend(wrapper, '我很好')
    expect(synthesis.utterance(1).text).toBe('真不错！')
    synthesis.utterance(1).onstart?.()
    synthesis.utterance(0).onend?.()
    await flushPromises()
    expect(state()).toBe('Speaking…')

    synthesis.utterance(1).onend?.()
    await flushPromises()
    expect(state()).toBe('Your turn')
  })

  it.each([false, true])(
    'keeps late replies silent and refreshes the plan only in the same account (switched=%s)',
    async (switched) => {
      const pending = deferred<XiaomeiReply>()
      api.xiaomeiReply.mockReturnValueOnce(pending.promise)
      const wrapper = mountTalk()
      await typeAndSend(wrapper, '我想去上海')
      wrapper.unmount()
      if (switched) setAccessToken(null)
      const refresh = vi.fn()
      withSetup(() => onDataChange(['ai'], refresh))
      pending.resolve(replyWith('好！'))
      await flushPromises()
      expect(refresh).toHaveBeenCalledTimes(switched ? 0 : 1)
      const marker = localStorage.getItem(storageKeys.changeMarker)
      if (switched) expect(marker).toBeNull()
      else expect(marker).toMatch(/^ai:/)
      expect(synthesis.speak).not.toHaveBeenCalled()
    },
  )
})

describe('AiTalkTab voice replies', () => {
  function dockButton(wrapper: ReturnType<typeof mountTalk>, label: string) {
    return buttonNamed(wrapper.get('.ai-talk-voice-dock'), label)
  }

  /** The learner clicks the mic, says `text` and stops talking. */
  async function say(wrapper: ReturnType<typeof mountTalk>, text: string) {
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().hear(text)
    FakeRecognition.started().stop()
    await flushPromises()
  }

  beforeEach(() => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition)
    api.xiaomeiReply.mockResolvedValue(replyWith('真不错！'))
  })

  it('handles a full recognition cycle completed before start returns exactly once', async () => {
    vi.spyOn(FakeRecognition.prototype, 'start').mockImplementationOnce(function (this: FakeRecognition) {
      this.hear('我很好')
      this.stop()
      this.stop()
    })
    const wrapper = mountTalk()
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    await flushPromises()
    expect(api.xiaomeiReply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: '我很好' }))
    expect(wrapper.find('.ai-talk-type').exists()).toBe(false)
  })

  it('does not submit partial speech when the browser aborts recognition', async () => {
    const wrapper = mountTalk()
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    const recognition = FakeRecognition.started()
    recognition.hear('我')
    recognition.onerror?.({ error: 'aborted' })
    recognition.stop()
    await flushPromises()
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="ai-talk-listening"]').exists()).toBe(false)
  })

  it('sends what the browser heard when the student clicks Send', async () => {
    const wrapper = mountTalk()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().hear('我今天很好')
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-talk-listening"]').text()).toContain('我今天很好')

    await dockButton(wrapper, 'Send').trigger('click')
    await flushPromises()

    expect(api.xiaomeiReply).toHaveBeenCalledTimes(1)
    expect(api.xiaomeiReply.mock.lastCall?.[0]).toMatchObject({ message: '我今天很好' })
    expect(wrapper.get('.ai-transcript li:nth-child(2)').text()).toContain('我今天很好')
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe('真不错！')
  })

  it('sends the reply when the student stops talking, as in a real conversation', async () => {
    await say(mountTalk(), '我很好')

    expect(api.xiaomeiReply).toHaveBeenCalledTimes(1)
    expect(api.xiaomeiReply.mock.lastCall?.[0]).toMatchObject({ message: '我很好' })
  })

  it.each(['unavailable', 'connection'])('keeps recognized speech editable after a %s failure', async (failure) => {
    if (failure === 'unavailable') api.xiaomeiReply.mockResolvedValueOnce(answer({ status: 'UNAVAILABLE' }))
    else api.xiaomeiReply.mockRejectedValueOnce({ request: {} })
    const wrapper = mountTalk()
    await say(wrapper, '我很高兴')

    expect(wrapper.get('[role="alert"]').text()).toBeTruthy()
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('我很高兴')
    expect(buttonNamed(wrapper, 'Try the microphone again').exists()).toBe(true)
    expect(wrapper.findAll('.ai-transcript li')).toHaveLength(1)
    expect(api.xiaomeiReply).toHaveBeenCalledTimes(1)

    await typeAndSend(wrapper, '我今天很高兴')
    expect(api.xiaomeiReply.mock.lastCall?.[0].message).toBe('我今天很高兴')
    expect(wrapper.findAll('.ai-transcript li')).toHaveLength(3)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each([
    ['network', 'Your browser can’t listen here. Type your reply instead.'],
    ['service-not-allowed', 'Microphone blocked or not found.'],
  ])('keeps the words heard before listening failed, and says why (%s)', async (error, reason) => {
    const wrapper = mountTalk()
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().hear('我想点一杯热茶')
    FakeRecognition.started().onerror?.({ error })
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(reason)
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('我想点一杯热茶')
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure', 'cancel'])(
    'preserves an unsent typed draft after voice retry (%s)',
    async (outcome) => {
      const wrapper = mountTalk()
      await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
      FakeRecognition.started().onerror?.({ error: 'not-allowed' })
      FakeRecognition.started().stop()
      await flushPromises()
      await wrapper.get('.ai-talk-type input').setValue('再见')
      await buttonNamed(wrapper, 'Try the microphone again').trigger('click')
      if (outcome === 'cancel') await dockButton(wrapper, 'Cancel').trigger('click')
      else {
        if (outcome === 'failure') api.xiaomeiReply.mockRejectedValueOnce(new Error('offline'))
        FakeRecognition.started().hear('早上好')
        FakeRecognition.started().stop()
      }
      await flushPromises()
      expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('再见')
      expect(api.xiaomeiReply).toHaveBeenCalledTimes(outcome === 'cancel' ? 0 : 1)
      if (outcome !== 'cancel') expect(api.xiaomeiReply.mock.lastCall?.[0].message).toBe('早上好')
    },
  )

  it('cuts a spoken reply to the 200 characters the server takes, where typing stops too', async () => {
    await say(mountTalk(), '好'.repeat(220))

    expect(api.xiaomeiReply.mock.lastCall?.[0]).toMatchObject({ message: '好'.repeat(200) })
  })

  it('keeps a contact crossing the spoken reply limit out of subsequent requests', async () => {
    const wrapper = mountTalk()
    const prefix = '好'.repeat(187) + ' '
    await say(wrapper, prefix + 'contact.alias@example.test')
    const protectedText = prefix + '[EMAIL]'
    expect(api.xiaomeiReply.mock.lastCall?.[0].message).toBe(protectedText)

    await say(wrapper, '谢谢')
    expect(api.xiaomeiReply.mock.lastCall?.[0].turns[1]?.text).toBe(protectedText)
  })

  it('keeps recognized text for a manual retry when the quota runs out during listening', async () => {
    const wrapper = mountTalk()
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().hear('我很好')
    await wrapper.setProps({ blocked: 'limit' })
    FakeRecognition.started().stop()
    await flushPromises()
    await wrapper.setProps({ blocked: null })
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('我很好')
  })

  it('sends nothing when the student cancels', async () => {
    const wrapper = mountTalk()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().hear('我很')
    await flushPromises()
    await dockButton(wrapper, 'Cancel').trigger('click')
    await flushPromises()

    expect(api.xiaomeiReply).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="ai-talk-listening"]').exists()).toBe(false)
  })

  it('turns the microphone off and sends nothing when the student leaves for another tab', async () => {
    const abort = vi.spyOn(FakeRecognition.prototype, 'abort')
    const { wrapper, isTalk } = mountKeptAliveTalk()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().hear('我很')
    isTalk.value = false
    await flushPromises()

    expect(abort).toHaveBeenCalledOnce()
    expect(api.xiaomeiReply).not.toHaveBeenCalled()
  })

  it('disables scenario switching while the microphone is listening so recognition cannot fire behind the switch modal', async () => {
    const wrapper = mountTalk()
    await say(wrapper, '我很好')

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    expect(buttonNamed(wrapper, 'Order at a café').element.disabled).toBe(true)

    // Cancelling listening re-enables scenario chips; confirming the switch starts the new scenario cleanly.
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(buttonNamed(wrapper, 'Order at a café').element.disabled).toBe(false)
    await buttonNamed(wrapper, 'Order at a café').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')

    const mic = () => wrapper.get<HTMLButtonElement>('[data-testid="ai-talk-mic"]')
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe('你好！欢迎光临。你想喝点儿什么？')
    expect(mic().element.disabled).toBe(false)

    const next = deferred<XiaomeiReply>()
    api.xiaomeiReply.mockReturnValueOnce(next.promise)
    await say(wrapper, '我要一杯茶')
    expect(api.xiaomeiReply.mock.lastCall?.[0]).toMatchObject({ scenario: 'CAFE', message: '我要一杯茶' })
    expect(mic().element.disabled).toBe(true)

    next.resolve(replyWith('马上来！'))
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-talk-line"]').text()).toBe('马上来！')
    expect(mic().element.disabled).toBe(false)
  })

  it('offers a single microphone action at the opener', () => {
    const wrapper = mountTalk()

    expect(wrapper.get('[data-testid="ai-talk-mic"]').attributes('aria-label')).toBe('Speak your reply in Chinese')
    expect(wrapper.find('.ai-talk-type').exists()).toBe(false)
    expect(wrapper.findAll('.ai-talk-voice-dock button')).toHaveLength(1)
  })

  it.each([
    ['speech recognition', undefined],
    ['a live call', 'demo-deployment'],
  ])('lets a learner whose microphone works type instead, and go back to %s', async (_, deployment) => {
    const wrapper = mountTalk(null, deployment)

    await wrapper.get('[data-testid="ai-talk-type-instead"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-talk-mic"]').exists()).toBe(false)
    await typeAndSend(wrapper, '我想喝茶')
    expect(api.xiaomeiReply.mock.lastCall?.[0]).toMatchObject({ message: '我想喝茶' })

    // Nothing went wrong with the microphone, so the way back does not ask to try it "again".
    await buttonNamed(wrapper, 'Use the microphone').trigger('click')
    await flushPromises()
    expect(wrapper.find('.ai-talk-type').exists()).toBe(false)
    expect(wrapper.find(deployment ? 'tavus-embed' : '[data-testid="ai-talk-listening"]').exists()).toBe(true)
    // The way back goes away with the typed reply: the focus moves on to what ends the voice turn or the call.
    const next = deployment ? '.ai-talk-live-controls button' : '[data-testid="ai-talk-mic"]'
    expect(document.activeElement).toBe(wrapper.get(next).element)
  })

  it('offers no typing while text replies are blocked', () => {
    expect(mountTalk('limit').find('[data-testid="ai-talk-type-instead"]').exists()).toBe(false)
    expect(mountTalk('unavailable', 'demo').find('[data-testid="ai-talk-type-instead"]').exists()).toBe(false)
  })

  it('turns the mic into a stop button that sends what was heard', async () => {
    const wrapper = mountTalk()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    expect(wrapper.get('[data-testid="ai-talk-mic"]').attributes('aria-label')).toBe('Stop listening')
    FakeRecognition.started().hear('我很好')
    await flushPromises()
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    await flushPromises()

    expect(api.xiaomeiReply).toHaveBeenCalledTimes(1)
    expect(api.xiaomeiReply.mock.lastCall?.[0]).toMatchObject({ message: '我很好' })
  })

  it('cannot reach the microphone while the AI is blocked', () => {
    const wrapper = mountTalk('unavailable')

    expect(wrapper.get<HTMLButtonElement>('[data-testid="ai-talk-mic"]').element.disabled).toBe(true)
  })

  it('says “Your turn” and “Click the mic” at her opener', () => {
    const wrapper = mountTalk()

    expect(wrapper.get('.ai-talk-state').text()).toBe('Your turn')
    expect(wrapper.get('.ai-talk-hint').text()).toBe('Click the mic to talk with Xiaomei!')
  })

  describe('asking for the microphone', () => {
    function stubMicPermission(answer: Promise<{ state: PermissionState }> = Promise.resolve({ state: 'prompt' })) {
      vi.stubGlobal('navigator', { permissions: { query: () => answer } })
    }

    it('cancels a delayed permission check before opening a scenario switch dialog', async () => {
      const permission = deferred<{ state: PermissionState }>()
      stubMicPermission(permission.promise)
      const wrapper = await mountTypedAfterLiveError()
      await typeAndSend(wrapper, '你好')
      await wrapper.setProps({ tavusDeploymentId: '' })
      await buttonNamed(wrapper, 'Use the microphone').trigger('click')
      await buttonNamed(wrapper, 'Order at a café').trigger('click')
      permission.resolve({ state: 'granted' })
      await flushPromises()
      expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Start a new conversation?')
      expect(FakeRecognition.last).toBeNull()
    })

    it('does not start listening after a typed reply supersedes a delayed microphone request', async () => {
      const permission = deferred<{ state: PermissionState }>()
      stubMicPermission(permission.promise)
      const wrapper = mountTalk()
      await wrapper.get('[data-testid="ai-talk-type-instead"]').trigger('click')
      await wrapper.get('.ai-talk-type input').setValue('我想喝茶')
      await buttonNamed(wrapper, 'Use the microphone').trigger('click')
      await wrapper.get('.ai-talk-type').trigger('submit')
      await flushPromises()
      expect(api.xiaomeiReply).toHaveBeenCalledOnce()
      permission.resolve({ state: 'granted' })
      await flushPromises()
      expect(FakeRecognition.last).toBeNull()
      expect(wrapper.find('.ai-talk-type input').exists()).toBe(true)
    })

    it('asks in its own dialog before the browser does, then listens', async () => {
      stubMicPermission()
      const wrapper = mountTalk()
      await flushPromises()

      await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
      expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Use your microphone?')
      expect(FakeRecognition.last).toBeNull()

      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')

      expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
      expect(FakeRecognition.last).not.toBeNull()
      expect(wrapper.find('[data-testid="ai-talk-listening"]').exists()).toBe(true)
    })

    it('does not listen if text replies are blocked while its question is open', async () => {
      stubMicPermission()
      const wrapper = mountTalk()
      await flushPromises()
      await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
      await wrapper.setProps({ blocked: 'limit' })
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      expect(FakeRecognition.last).toBeNull()
    })

    it('types instead when the learner turns the microphone down', async () => {
      stubMicPermission()
      const wrapper = mountTalk()
      await flushPromises()

      await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
      const cancel = wrapper.get('[data-testid="confirm-dialog-cancel"]')
      expect(cancel.text()).toBe('Cancel')
      await cancel.trigger('click')

      expect(wrapper.find('.ai-talk-type input').exists()).toBe(true)
    })

    it('listens straight away once the microphone is allowed', async () => {
      const permission: { state: PermissionState } = { state: 'prompt' }
      stubMicPermission(Promise.resolve(permission))
      const wrapper = mountTalk()
      await flushPromises()

      permission.state = 'granted'
      await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')

      expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="ai-talk-listening"]').exists()).toBe(true)
    })
  })

  it('says what to do in the status line under the dock while listening and when nothing was heard', async () => {
    const wrapper = mountTalk()
    const status = () => wrapper.get('[data-testid="ai-talk-status"]').text()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    expect(status()).toBe('Listening… Click Send when you’re done, or Cancel.')

    FakeRecognition.started().onerror?.({ error: 'no-speech' })
    FakeRecognition.started().stop()
    await flushPromises()

    expect(status()).toBe('We didn’t catch that. Click the mic and speak a little longer.')
    expect(wrapper.find('.callout.is-danger').exists()).toBe(false)
    // Her line keeps its tools, as on her other lines.
    expect(wrapper.findAll('.ai-talk-tools button').map((button) => button.text())).toContain('Hide pinyin')

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    expect(status()).toBe('Listening… Click Send when you’re done, or Cancel.')
  })

  it('says nothing was heard beside the reply that was typed already', async () => {
    const wrapper = mountTalk()
    await wrapper.get('[data-testid="ai-talk-type-instead"]').trigger('click')
    await wrapper.get('.ai-talk-type input').setValue('我想')
    await buttonNamed(wrapper, 'Use the microphone').trigger('click')
    FakeRecognition.started().onerror?.({ error: 'no-speech' })
    FakeRecognition.started().stop()
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('.ai-talk-type input').element.value).toBe('我想')
    expect(wrapper.get('[data-testid="ai-talk-not-heard"]').text()).toContain('We didn’t catch that.')
  })

  it('says nothing was heard when the stop button is pressed before anything was heard', async () => {
    const wrapper = mountTalk()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    await flushPromises()

    expect(api.xiaomeiReply).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-talk-status"]').text()).toContain('We didn’t catch that.')
  })

  it('explains how to allow a blocked microphone and opens the typed composer', async () => {
    const wrapper = mountTalk()

    await wrapper.get('[data-testid="ai-talk-mic"]').trigger('click')
    FakeRecognition.started().onerror?.({ error: 'not-allowed' })
    FakeRecognition.started().stop()
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Microphone blocked or not found. Check your microphone and allow access in your browser’s site settings.',
    )
    expect(wrapper.find('[data-testid="ai-talk-mic"]').exists()).toBe(false)
    expect(wrapper.get('.ai-talk-type input').attributes('disabled')).toBeUndefined()

    await buttonNamed(wrapper, 'Try the microphone again').trigger('click')
    expect(wrapper.find('[data-testid="ai-talk-listening"]').exists()).toBe(true)
  })
})

// These scenarios use an already authorised learner. privacy.test.ts exercises the actual choice gate.
vi.mock('@/api/privacy', async (load) => ({
  ...(await load<typeof import('@/api/privacy')>()),
  permit: vi.fn(async () => true),
}))
