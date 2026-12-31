import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { aiHelperApi } from '@/api/ai'
import { setAccessToken } from '@/api/http'
import { acceptReport, apiStatusError, buttonNamed, deferred, pageOf } from '@/test/helpers'
import type { AiChatResponse, AiChatTurn } from '@/types/ai'
import type { PageResponse } from '@/types/api'

const api = vi.hoisted(() => ({
  chatStream: vi.fn<typeof aiHelperApi.chatStream>(),
  report: vi.fn<typeof aiHelperApi.report>(),
  chatHistory: vi.fn<typeof aiHelperApi.chatHistory>(),
  clearChats: vi.fn<typeof aiHelperApi.clearChats>(),
}))

vi.mock('@/api/ai', () => ({ aiHelperApi: api }))

import AiAskTab from './AiAskTab.vue'

function mountAsk(initialQuestion: string | null = null) {
  return mount(AiAskTab, {
    props: {
      blocked: null,
      initialQuestion,
      aiNotice: 'AI can make mistakes.',
    },
    global: { stubs: { IconGlyph: true, teleport: true } },
  })
}

async function askQuestion(wrapper: ReturnType<typeof mountAsk>, text: string) {
  await wrapper.get('textarea').setValue(text)
  await wrapper.get('form.ai-ask-bar').trigger('submit')
  await flushPromises()
}

function answered(aiResponse: string, ids: Partial<AiChatResponse> = {}): AiChatResponse {
  return { sessionId: 9, chatMessageId: 55, aiResponse, status: 'SUCCESS', ...ids }
}

/** One answer streamed by hand; aborting it rejects the request, as in the browser. */
function mockStream() {
  const reply = deferred<AiChatResponse>()
  let signal: AbortSignal | undefined
  let onDelta: ((chunk: string) => void) | undefined
  api.chatStream.mockImplementationOnce((_payload, handlers) => {
    signal = handlers?.signal
    onDelta = handlers?.onDelta
    signal?.addEventListener('abort', () => reply.reject(new DOMException('Aborted', 'AbortError')))
    return reply.promise
  })
  return {
    signal: () => signal,
    emitDelta(chunk: string) {
      if (!onDelta) throw new Error('Expected the chat stream to have a chunk handler.')
      onDelta(chunk)
    },
    resolve: reply.resolve,
  }
}

function saved(chatMessageId: number, reported = false) {
  return {
    chatMessageId,
    question: 'Why 了?',
    answer: 'A change of state.',
    createdAt: '2026-01-05T10:00:00Z',
    reported,
  }
}

async function openHistory(wrapper: ReturnType<typeof mountAsk>) {
  await wrapper.get('[data-testid="open-chat-history"]').trigger('click')
  await flushPromises()
  return wrapper.get('[data-testid="chat-history"]')
}

describe('AiAskTab (Ask SparkBot)', () => {
  it('puts a quick start before the sentence already typed, and swaps one quick start for another', async () => {
    const wrapper = mountAsk()
    const box = () => wrapper.get('textarea').element.value
    await wrapper.get('textarea').setValue('我昨天去了学校')
    await buttonNamed(wrapper, 'Check a sentence').trigger('click')
    expect(box()).toBe('Check my sentence: 我昨天去了学校')
    await buttonNamed(wrapper, 'Explain grammar').trigger('click')
    expect(box()).toBe('Explain this grammar: 我昨天去了学校')
  })

  it('ignores pasted controls but keeps line breaks and tabs in the question', async () => {
    const wrapper = mountAsk()
    await askQuestion(wrapper, ' \u200b\n\u2060')
    expect(api.chatStream).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLButtonElement>('.ai-ask-bar button').element.disabled).toBe(true)

    api.chatStream.mockResolvedValue(answered('Yes'))
    await askQuestion(wrapper, ' 你\u200b好\nHi\tthere! ')
    expect(api.chatStream.mock.lastCall?.[0].message).toBe('你好\nHi\tthere!')
  })

  it('fills the question box from a link, masking personal details before the question is shortened', async () => {
    const prefix = '你'.repeat(1992) + ' '
    const wrapper = mountAsk(prefix + 'person@example.org')
    const input = wrapper.get<HTMLTextAreaElement>('textarea')
    expect(input.element.value).toBe(prefix + '[EMAIL]')
    await wrapper.setProps({ initialQuestion: prefix + '012-345-6789' })
    expect(input.element.value).toBe(prefix + '[PHONE]')
  })

  it('keeps the reading position during streaming until the learner returns to the latest message', async () => {
    const stream = mockStream()
    const wrapper = mountAsk()
    const log = wrapper.get<HTMLElement>('[role="log"]')
    Object.defineProperties(log.element, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } })
    await askQuestion(wrapper, 'How do I order tea?')
    log.element.scrollTop = 120
    await log.trigger('scroll')
    stream.emitDelta('Here is another example.')
    await flushPromises()
    expect(log.element.scrollTop).toBe(120)
    const latest = wrapper.get('.section-header .btn-link')
    expect(latest.text()).toBe('Latest message')
    await latest.trigger('click')
    expect(log.element.scrollTop).toBe(900)
    expect(wrapper.find('.section-header .btn-link').exists()).toBe(false)
  })

  it.each(['wheel', 'pointerdown', 'keydown', 'settled'])(
    'rejects stale scroll frames after Latest, then respects a fresh scroll (%s)',
    async (action) => {
      vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
      try {
        mockStream()
        const wrapper = mountAsk()
        const log = wrapper.get<HTMLElement>('[role="log"]')
        Object.defineProperties(log.element, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } })
        await askQuestion(wrapper, 'Where is the station?')
        log.element.scrollTop = 90
        await log.trigger('scroll')
        await wrapper.get('.section-header .btn-link').trigger('click')
        vi.advanceTimersToNextFrame()
        log.element.scrollTop = 530
        await log.trigger('scroll')
        expect(log.element.scrollTop).toBe(900)
        expect(wrapper.find('.section-header .btn-link').exists()).toBe(false)
        if (action === 'settled') {
          vi.advanceTimersToNextFrame()
          vi.advanceTimersToNextFrame()
        } else {
          await log.trigger(action)
        }
        log.element.scrollTop = 240
        await log.trigger('scroll')
        vi.advanceTimersToNextFrame()
        vi.advanceTimersToNextFrame()
        expect(log.element.scrollTop).toBe(240)
        expect(wrapper.get('.section-header .btn-link').text()).toBe('Latest message')
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it.each([true, false])('keeps an unsent draft when trying a sample question (success=%s)', async (success) => {
    if (success) api.chatStream.mockResolvedValue(answered('Sample answer'))
    else api.chatStream.mockRejectedValue(new Error('offline'))
    const wrapper = mountAsk()
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    await field.setValue('My unfinished question')
    const sample = wrapper.get('.ai-thread-empty button')
    const prompt = sample.text()
    await sample.trigger('click')
    await flushPromises()

    expect(api.chatStream).toHaveBeenCalledWith(expect.objectContaining({ message: prompt }), expect.anything())
    expect(field.element.value).toBe('My unfinished question')
  })

  it('does not start a request when the tab closes before its first render finishes', async () => {
    api.chatStream.mockResolvedValue(answered('Answer'))
    const wrapper = mountAsk('Hello')

    wrapper.get('form.ai-ask-bar').element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    wrapper.unmount()
    await flushPromises()

    expect(api.chatStream).not.toHaveBeenCalled()
  })

  it('aborts a request already streaming when the tab closes', async () => {
    const stream = mockStream()
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'Hello')
    expect(stream.signal()?.aborted).toBe(false)

    wrapper.unmount()
    await flushPromises()

    expect(stream.signal()?.aborted).toBe(true)
  })

  it('streams the answer, labels it as AI and keeps the chat session for follow-up questions', async () => {
    const firstReply = mockStream()
    api.chatStream.mockResolvedValueOnce(answered('You can say 不客气 (bù kèqi).', { chatMessageId: 56 }))
    const wrapper = mountAsk()

    await askQuestion(wrapper, 'How do I say thank you?')

    firstReply.emitDelta('谢谢 (xièxie) ')
    await flushPromises()
    expect(wrapper.get('.ai-message.is-bot .ai-answer').text()).toBe('谢谢 (xièxie)')
    expect(wrapper.find('[data-testid="ai-result-label"]').exists()).toBe(false)

    firstReply.emitDelta('means thank you.')
    firstReply.resolve(answered('谢谢 (xièxie) means thank you.'))
    await flushPromises()
    await askQuestion(wrapper, 'And a reply?')

    expect(api.chatStream.mock.calls[0]?.[0]).toEqual({
      message: 'How do I say thank you?',
      languagePreference: 'en',
      sessionId: undefined,
    })
    expect(api.chatStream.mock.calls[1]?.[0]).toMatchObject({ message: 'And a reply?', sessionId: 9 })
    expect(wrapper.get('.ai-message.is-bot .ai-answer').text()).toBe('谢谢 (xièxie) means thank you.')
    expect(wrapper.findAll('[data-testid="ai-result-label"]')).toHaveLength(2)
    expect(wrapper.emitted('used')).toHaveLength(2)
  })

  it('reports an answer by its chat message, so the server attaches the question and answer', async () => {
    api.chatStream.mockResolvedValue(answered('Answer'))
    api.report.mockImplementation(acceptReport)
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'Is 我很好 correct?')

    await wrapper.get('.ai-message-actions button').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"] textarea').setValue('  The tone mark is wrong.  ')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenCalledWith(
      {
        featureKey: 'CHAT_TUTOR',
        chatMessageId: 55,
        reasonCategory: 'INCORRECT_CONTENT',
        description: 'The tone mark is wrong.',
      },
      expect.any(String),
    )
    expect(wrapper.find('[data-testid="ai-report-form"]').exists()).toBe(false)
    expect(wrapper.get('.ai-message-actions .ai-reported').text()).toBe('Reported')
    expect(wrapper.emitted('reported')).toHaveLength(1)
  })

  it('shows the fixed reason when SparkBot could not answer, without a report button', async () => {
    api.chatStream.mockResolvedValue({
      sessionId: null,
      chatMessageId: null,
      aiResponse: 'AI Helper is currently unavailable. Please try again later.',
      status: 'UNAVAILABLE',
    })
    const wrapper = mountAsk()

    await askQuestion(wrapper, 'Hello?')

    const answer = wrapper.get('.ai-message.is-bot .ai-answer')
    expect(answer.classes()).toContain('is-problem')
    expect(answer.text()).toBe('AI Helper is currently unavailable. Please try again later.')
    // The question can be sent again without typing it once more.
    expect(wrapper.get('textarea').element.value).toBe('Hello?')
    expect(wrapper.find('.ai-message-actions').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-result-label"]').exists()).toBe(false)
  })

  it('sends on Enter, but not on the Enter that confirms Pinyin in an input method', async () => {
    api.chatStream.mockResolvedValue(answered('Hello'))
    const wrapper = mountAsk()
    const textarea = wrapper.get('textarea')
    await textarea.setValue('nihao')

    // WebKit/Safari fires keyCode 229 with isComposing=false on Enter confirming Pinyin composition.
    await textarea.trigger('keydown', { key: 'Enter', keyCode: 229 })
    expect(api.chatStream).not.toHaveBeenCalled()

    await textarea.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(api.chatStream).toHaveBeenCalledTimes(1)
  })

  it('keeps the part of the answer that has arrived when the learner stops it', async () => {
    const stream = mockStream()
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'What does 你好 mean?')
    stream.emitDelta('你好 means hello')
    await flushPromises()
    await wrapper.get('[data-testid="ai-ask-stop"]').trigger('click')
    await flushPromises()

    expect(stream.signal()?.aborted).toBe(true)
    const stoppedBubble = wrapper.get('.ai-message.is-bot .ai-answer')
    expect(stoppedBubble.text()).toBe('你好 means hello')
    expect(stoppedBubble.classes()).not.toContain('is-problem')
  })

  it('unlocks the composer cleanly if the auth session changes before the stream starts', async () => {
    api.chatStream.mockResolvedValue(answered('Answer'))
    const wrapper = mountAsk('Hello')

    wrapper.get('form.ai-ask-bar').element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    setAccessToken(null)
    await flushPromises()

    expect(api.chatStream).not.toHaveBeenCalled()
    expect(wrapper.findAll('.ai-message')).toHaveLength(0)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
  })

  it('ignores late chunks and completion after a session switch without restoring private input', async () => {
    const pending = mockStream()
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'Private prompt')
    pending.emitDelta('Partial')
    setAccessToken(null)
    pending.emitDelta('Late text')
    pending.resolve(answered('Old answer'))
    await flushPromises()

    expect(wrapper.findAll('.ai-message')).toHaveLength(0)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    expect(wrapper.emitted('used')).toBeUndefined()
  })

  it('removes the pending exchange, restores the prompt, and shows an alert when streaming fails', async () => {
    api.chatStream.mockRejectedValueOnce(apiStatusError(503, 'Temporary AI outage.'))
    const wrapper = mountAsk()

    await askQuestion(wrapper, 'Explain 把')

    expect(wrapper.findAll('.ai-message')).toHaveLength(0)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Explain 把')
    expect(wrapper.get('[role="alert"]').text()).toBe('Temporary AI outage.')
  })

  it('keeps a new linked question when an earlier request fails', async () => {
    const pending = deferred<never>()
    api.chatStream.mockReturnValueOnce(pending.promise)
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'First question')
    await wrapper.setProps({ initialQuestion: 'New linked question' })
    pending.reject(new Error('offline'))
    await flushPromises()

    expect(wrapper.findAll('.ai-message')).toHaveLength(0)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New linked question')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('removes an empty bubble and restores the prompt when stopped before any delta arrives', async () => {
    const stream = mockStream()
    const wrapper = mountAsk()

    await askQuestion(wrapper, 'Explain 了')
    await wrapper.get('[data-testid="ai-ask-stop"]').trigger('click')
    await flushPromises()

    expect(stream.signal()?.aborted).toBe(true)
    expect(wrapper.findAll('.ai-message')).toHaveLength(0)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Explain 了')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('loads history only on request and lets a learner retry, page and report with AI offline', async () => {
    const nextPage = deferred<PageResponse<AiChatTurn>>()
    api.chatHistory
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(pageOf([saved(29)], 0, 2, 1))
      .mockReturnValueOnce(nextPage.promise)
    api.report.mockImplementation(acceptReport)
    const wrapper = mountAsk('Unsent question')
    await wrapper.setProps({ blocked: 'limit' })
    expect(api.chatHistory).not.toHaveBeenCalled()
    await openHistory(wrapper)
    const history = () => wrapper.get('[data-testid="chat-history"]')
    expect(history().text()).toContain('Couldn’t load past answers')
    await history().get('.state-actions button').trigger('click')
    await flushPromises()
    expect(api.chatHistory.mock.calls).toEqual([[0], [0]])
    expect(history().text()).toContain('Why 了?')
    await history().get('.pagination button:last-child').trigger('click')
    // The page on screen stays, with its pager, until the next one is there.
    expect(history().find('summary').exists()).toBe(true)
    expect(history().find('.pagination').exists()).toBe(true)
    nextPage.resolve(pageOf([saved(6)], 1, 2, 1))
    await flushPromises()
    expect(api.chatHistory.mock.calls).toEqual([[0], [0], [1]])
    expect(history().find('[data-testid="clear-chats"]').exists()).toBe(false)
    expect(history().get('summary').text()).toContain('Why 了?')
    await history().get('details button').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()
    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({ featureKey: 'CHAT_TUTOR', chatMessageId: 6 }),
      expect.any(String),
    )
    expect(history().get('.ai-reported').text()).toBe('Reported')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Unsent question')
    expect(wrapper.emitted('used')).toBeUndefined()
  })

  it('says that a past answer was reported on an earlier visit instead of offering it again', async () => {
    api.chatHistory.mockResolvedValue(pageOf([saved(30), saved(29, true)]))
    const history = await openHistory(mountAsk())
    const [open, reported] = history.findAll('details')
    expect(open!.find('button').text()).toBe('Report')
    expect(open!.find('.ai-reported').exists()).toBe(false)
    expect(reported!.find('button').exists()).toBe(false)
    expect(reported!.get('.ai-reported').text()).toBe('Reported')
  })

  it('requires a new confirmation after a concurrent answer and clears the current session but keeps a draft', async () => {
    api.chatStream.mockResolvedValue(answered('First answer'))
    api.chatHistory.mockResolvedValueOnce(pageOf([saved(55)])).mockResolvedValueOnce(pageOf([saved(65)]))
    api.clearChats.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce(undefined)
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'First question')
    await wrapper.get('textarea').setValue('My draft')
    const history = await openHistory(wrapper)
    const clear = () => history.get('[data-testid="clear-chats"]').trigger('click')
    const confirm = () => wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await clear()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(api.clearChats).not.toHaveBeenCalled()
    await clear()
    await confirm()
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('A new answer arrived')
    expect(wrapper.get('.ai-thread').text()).toContain('First answer')
    await clear()
    await confirm()
    await flushPromises()
    expect(api.clearChats.mock.calls).toEqual([[55], [65]])
    expect(wrapper.find('[data-testid="chat-history"]').exists()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My draft')
    expect(wrapper.findAll('.ai-message')).toHaveLength(0)
    await askQuestion(wrapper, 'My draft')
    expect(api.chatStream.mock.calls[1]?.[0].sessionId).toBeUndefined()
  })

  it.each([
    ['before the stream opens', 404],
    ['in the open stream', undefined],
  ])('recovers a question for explicit retry when another tab erased the conversation %s', async (_case, status) => {
    api.chatStream
      .mockResolvedValueOnce(answered('First answer'))
      .mockRejectedValueOnce(apiStatusError(status, 'AI chat session was not found.'))
      .mockResolvedValueOnce(answered('Fresh answer', { sessionId: 10, chatMessageId: 62 }))
    const wrapper = mountAsk()
    await askQuestion(wrapper, 'First question')
    await askQuestion(wrapper, 'Follow-up')
    expect(wrapper.text()).toContain('start a new chat')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Follow-up')
    expect(api.chatStream).toHaveBeenCalledTimes(2)
    await askQuestion(wrapper, 'Follow-up')
    expect(api.chatStream.mock.calls[2]?.[0].sessionId).toBeUndefined()
    expect(wrapper.text()).toContain('Fresh answer')
  })

  it('clears exchanges and starts a fresh session after clicking New chat', async () => {
    api.chatStream
      .mockResolvedValueOnce(answered('First answer'))
      .mockResolvedValueOnce(answered('Fresh answer', { sessionId: 10, chatMessageId: 56 }))
    const wrapper = mountAsk()

    await askQuestion(wrapper, 'First question')
    expect(wrapper.findAll('.ai-message')).toHaveLength(2)

    await wrapper.get('.section-header button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.ai-message')).toHaveLength(0)

    await askQuestion(wrapper, 'Second question')
    expect(api.chatStream.mock.calls[1]?.[0]).toEqual({
      message: 'Second question',
      languagePreference: 'en',
      sessionId: undefined,
    })
  })
})

// These scenarios use an already authorised learner. privacy.test.ts exercises the actual choice gate.
vi.mock('@/api/privacy', async (load) => ({
  ...(await load<typeof import('@/api/privacy')>()),
  permit: vi.fn(async () => true),
}))
