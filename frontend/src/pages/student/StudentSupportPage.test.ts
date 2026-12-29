import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { supportApi } from '@/api/ops'
import type { publicApi as publicSettingsApi } from '@/api/services'
import { onDataChange, receiveDataChange } from '@/composables/dataChanges'
import { apiStatusError, chooseFile, deferred, fileWithSize, pageOf, publicSettings, withSetup } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { LearnerConversation, SupportStatus } from '@/types/ops'
import { storageKeys } from '@/utils/storage'

const api = vi.hoisted(() => ({
  list: vi.fn<typeof supportApi.list>(),
  get: vi.fn<typeof supportApi.get>(),
  create: vi.fn<typeof supportApi.create>(),
  followUp: vi.fn<typeof supportApi.followUp>(),
  solve: vi.fn<typeof supportApi.solve>(),
  screenshot: vi.fn<typeof supportApi.screenshot>(),
}))
const publicApi = vi.hoisted(() => ({ platformSettings: vi.fn<typeof publicSettingsApi.platformSettings>() }))
vi.mock('@/api/ops', () => ({ supportApi: api }))
vi.mock('@/api/services', () => ({ publicApi }))

import StudentSupportPage from './StudentSupportPage.vue'

const path = '/student/support'
const createdAt = '2026-10-01T00:00:00Z'
const createdTicket = { number: 103, email: 'learner@example.com' }

function thread(number: number, status: SupportStatus = 'ANSWERED'): LearnerConversation {
  return {
    request: {
      number,
      subject: 'Question ' + number,
      status,
      topic: 'ACCOUNT',
      createdAt,
      updatedAt: createdAt,
      closesAt: status === 'ANSWERED' ? '2026-10-08T00:00:00Z' : null,
    },
    messages: [{ id: number + 1, body: 'Hello ' + number, fromSupport: false, hasScreenshot: false, createdAt }],
  }
}

async function sendMessage(wrapper: VueWrapper, message: string): Promise<void> {
  await wrapper.get('#ticket-body').setValue(message)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

async function confirmTicketClosure(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="ticket-close"]').trigger('click')
  await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  await flushPromises()
}

describe('My requests', () => {
  beforeEach(() => {
    api.list.mockResolvedValue(pageOf([thread(101).request, thread(102).request]))
    api.get.mockImplementation(async (number: number) => thread(number))
    publicApi.platformSettings.mockResolvedValue(publicSettings({ supportScreenshotMaxBytes: 5 * 1024 * 1024 }))
  })

  it('says the size limit, and does not keep a screenshot the server would refuse', async () => {
    api.create.mockResolvedValue(createdTicket)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path)
    expect(wrapper.get('#ticket-file-label').text()).toBe('Screenshot (optional, PNG or JPEG, up to 5 MB)')
    const input = wrapper.get('#ticket-file')
    await chooseFile(input, fileWithSize('screen.png', 'image/png', 6 * 1024 * 1024))
    expect(wrapper.get('#ticket-file-error').text()).toBe(
      'This file is 6 MB, so it was not attached. Choose one up to 5 MB.',
    )
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
    await chooseFile(input, fileWithSize('notes.pdf', 'application/pdf', 10))
    expect(wrapper.get('#ticket-file-error').text()).toContain('Choose a PNG or JPEG image.')
    const screenshot = fileWithSize('screen.png', 'image/png', 5 * 1024 * 1024)
    await chooseFile(input, screenshot)
    expect(wrapper.find('#ticket-file-error').exists()).toBe(false)
    expect(wrapper.get('.file-field-name').text()).toBe('screen.png')
    await wrapper.get('#ticket-subject').setValue('My screen')
    await sendMessage(wrapper, 'It looks like this.')
    expect(api.create.mock.calls[0]![0]).toMatchObject({ screenshot })

    // What was wrong with a file does not stay on the next, empty form.
    await router.push(path)
    await chooseFile(input, fileWithSize('screen.png', 'image/png', 6 * 1024 * 1024))
    await wrapper.get('#ticket-subject').setValue('Without it')
    await sendMessage(wrapper, 'I cannot attach it.')
    expect(api.create.mock.calls[1]![0]).toMatchObject({ screenshot: null })
    expect(wrapper.find('#ticket-file-error').exists()).toBe(false)
  })

  it('validates visible text and reuses the receipt for the same subject and message', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path)
    const subject = wrapper.get('#ticket-subject')
    await subject.setValue('\u200b')
    await sendMessage(wrapper, 'My question')
    await subject.setValue('My profile')
    await sendMessage(wrapper, '\u2060')
    expect(api.create).not.toHaveBeenCalled()

    api.create.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(createdTicket)
    await sendMessage(wrapper, 'My question')
    await subject.setValue('My   pro\u200bfile')
    await sendMessage(wrapper, 'My ques\u200btion')
    expect(api.create).toHaveBeenCalledTimes(2)
    expect(api.create.mock.calls[1]).toEqual(api.create.mock.calls[0])
  })

  it('keeps the same operation across a lost acknowledgement and opens the confirmed request', async () => {
    api.create.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(createdTicket)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path)
    await wrapper.get('#ticket-subject').setValue('  My profile ')
    await wrapper.get('#ticket-body').setValue(' A question ')
    const form = wrapper.get('form')
    await form.trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Try again')
    await form.trigger('submit')
    await flushPromises()
    expect(api.create.mock.calls[0]![0]).toMatchObject({ subject: 'My profile', message: 'A question' })
    expect(api.create.mock.calls[0]![1]).toBeTruthy()
    expect(api.create.mock.calls[1]).toEqual(api.create.mock.calls[0])
    expect(router.currentRoute.value.query.request).toBe('103')
    expect(wrapper.get('[data-testid="ticket-title"]').text()).toContain('Question 103')
    await router.push(path)
    expect(wrapper.get<HTMLInputElement>('#ticket-subject').element.value).toBe('')
  })

  it('preserves a hidden draft when navigation is cancelled and allows explicit discard', async () => {
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path)
    await wrapper.get('#ticket-subject').setValue('Draft subject')
    await router.push(path + '?request=101')
    await flushPromises()
    await router.push('/student/home')
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await router.push(path)
    expect(wrapper.get<HTMLInputElement>('#ticket-subject').element.value).toBe('Draft subject')
    await router.push('/student/home')
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/student/home')
  })

  it('does not send the previous learner’s draft after a session change', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path)
    await wrapper.get('#ticket-subject').setValue('Profile')
    await wrapper.get('#ticket-body').setValue('My contact details')
    setAccessToken('replacement-session')
    onTestFinished(() => setAccessToken(null))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.create).not.toHaveBeenCalled()
  })

  it.each([true, false])('waits for a message on its way before leaving (sent: %s)', async (succeeds) => {
    const sending = deferred<LearnerConversation>()
    api.followUp.mockReturnValueOnce(sending.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await sendMessage(wrapper, 'More information')
    void router.push('/student/home')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.path).toBe(path)

    if (succeeds) sending.resolve(thread(101, 'OPEN'))
    else sending.reject({ request: {} })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(succeeds ? '/student/home' : path)
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    if (!succeeds) expect(wrapper.get('[role="alert"]').text()).toContain('Try again')
  })

  it('isolates drafts and ignores a late read after switching requests', async () => {
    const first = deferred<LearnerConversation>()
    api.get.mockReturnValueOnce(first.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await router.push(path + '?request=102')
    await flushPromises()
    await wrapper.get('#ticket-body').setValue('My second request')
    first.resolve(thread(101))
    await flushPromises()
    expect(wrapper.text()).not.toContain('Hello 101')
    await router.push(path + '?request=101')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('')
    await wrapper.get('#ticket-body').setValue('First draft')
    await router.push(path + '?request=102')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('My second request')
  })

  it('follows changes in another tab without switching the version a draft answers', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('#ticket-body').setValue('My draft')
    receiveDataChange('support:message')
    await flushPromises()
    expect(api.list).toHaveBeenCalledTimes(2)
    expect(api.get).toHaveBeenCalledOnce()

    await wrapper.get('#ticket-body').setValue('')
    const closed = thread(101, 'SOLVED')
    api.get.mockResolvedValueOnce(closed)
    api.list.mockResolvedValueOnce(pageOf([closed.request]))
    receiveDataChange('support:closed')
    await flushPromises()
    expect(wrapper.text()).toContain('This request is closed.')
  })

  it('keeps the open request on the page while a failed refresh is retried', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.get.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange('support:message')
    await flushPromises()
    expect(wrapper.text()).toContain('Hello 101')
    expect(wrapper.get('[data-testid="ticket-close"]').attributes('disabled')).toBeDefined()

    const updated = deferred<LearnerConversation>()
    api.get.mockReturnValueOnce(updated.promise)
    await wrapper.get('.data-notice button').trigger('click')
    expect(wrapper.text()).toContain('Hello 101')
    updated.resolve(thread(101))
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ticket-close"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps the version a screenshot answers when an earlier background read finishes', async () => {
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const refresh = deferred<LearnerConversation>()
    api.get.mockReturnValueOnce(refresh.promise)
    receiveDataChange('support:message')
    await flushPromises()
    const file = fileWithSize('reply.png', 'image/png', 1024)
    await chooseFile(wrapper.get('#ticket-file'), file)
    refresh.resolve(thread(101, 'SOLVED'))
    await flushPromises()

    expect(wrapper.get('form').isVisible()).toBe(true)
    expect(wrapper.get('.file-field-name').text()).toBe('reply.png')
    await router.push(path + '?request=102')
    await flushPromises()
    expect(api.get.mock.calls).toEqual([[101], [101], [102]])
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
  })

  it('keeps a change received during the first read and drops the older answer', async () => {
    const initial = deferred<LearnerConversation>()
    api.get.mockReturnValueOnce(initial.promise)
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const closed = thread(101, 'SOLVED')
    api.get.mockResolvedValueOnce(closed)
    api.list.mockResolvedValueOnce(pageOf([closed.request]))
    receiveDataChange('support:closed')
    await flushPromises()
    initial.resolve(thread(101))
    await flushPromises()
    expect(wrapper.text()).toContain('This request is closed.')
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('applies a change delayed by a close dialog only when the learner cancels', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    const closed = thread(101, 'SOLVED')
    api.get.mockResolvedValueOnce(closed)
    api.list.mockResolvedValueOnce(pageOf([closed.request]))
    receiveDataChange('support:closed')
    await flushPromises()
    expect(api.get).toHaveBeenCalledOnce()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('This request is closed.')
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('updates a late list when the conversation already shows the answer', async () => {
    const list = deferred<Awaited<ReturnType<typeof supportApi.list>>>()
    const answered = thread(101)
    answered.request.updatedAt = '2026-10-01T00:00:01Z'
    api.get.mockResolvedValue(answered)
    api.list.mockReturnValueOnce(list.promise).mockResolvedValue(pageOf([answered.request]))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    list.resolve(pageOf([thread(101, 'OPEN').request]))
    await flushPromises()
    expect(wrapper.get('.support-link').text()).toContain('Answered')
    expect(api.list).toHaveBeenCalledTimes(2)
    expect(api.get).toHaveBeenCalledOnce()
  })

  it('catches up a late conversation when the list has a newer answer in the same millisecond', async () => {
    const first = deferred<LearnerConversation>()
    const latest = thread(101)
    latest.request.updatedAt = '2026-10-01T00:00:00.000001Z'
    latest.messages.push({ id: 105, fromSupport: true, hasScreenshot: false, body: 'Updated answer', createdAt })
    api.list.mockResolvedValue(pageOf([latest.request]))
    api.get.mockReturnValueOnce(first.promise).mockResolvedValue(latest)
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    first.resolve(thread(101))
    await flushPromises()
    expect(wrapper.text()).toContain('Updated answer')
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.list).toHaveBeenCalledOnce()
  })

  it('reads the list again when the opened request was answered since', async () => {
    api.list
      .mockResolvedValueOnce(pageOf([thread(101, 'OPEN').request]))
      .mockResolvedValue(pageOf([thread(101).request]))
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path)
    expect(wrapper.get('.support-link').text()).toContain('Waiting for a reply')
    expect(wrapper.find('.support-link[aria-current]').exists()).toBe(false)
    await router.push(path + '?request=101')
    await flushPromises()
    expect(api.list).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.support-link[aria-current="true"]').text()).toContain('Answered')
  })

  it('honours automatic closure in a newer read even before the server writes a new version', async () => {
    const closed = thread(101, 'SOLVED')
    api.list.mockResolvedValue(pageOf([closed.request]))
    api.get.mockResolvedValueOnce(thread(101)).mockResolvedValue(closed)
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    expect(wrapper.text()).toContain('This request is closed.')
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.list).toHaveBeenCalledOnce()
  })

  it('reconciles a stale background list when the thread already received a newer status', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const list = deferred<Awaited<ReturnType<typeof supportApi.list>>>()
    const closed = thread(101, 'SOLVED')
    closed.request.updatedAt = '2026-10-01T00:00:01Z'
    api.list.mockReturnValueOnce(list.promise).mockResolvedValue(pageOf([closed.request]))
    api.get.mockResolvedValue(closed)
    receiveDataChange('support:closed')
    await flushPromises()
    list.resolve(pageOf([thread(101).request]))
    await flushPromises()
    expect(wrapper.get('.support-link').text()).toContain('Solved')
    expect(api.list).toHaveBeenCalledTimes(3)
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it.each(['late', 'offline'])('checks the screenshot limit before sending when settings were %s', async (state) => {
    const settings = deferred<ReturnType<typeof publicSettings>>()
    if (state === 'late') publicApi.platformSettings.mockReturnValueOnce(settings.promise)
    else
      publicApi.platformSettings.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    api.create.mockResolvedValue(createdTicket)
    const { wrapper } = await mountAtRoute(StudentSupportPage, path)
    await chooseFile(wrapper.get('#ticket-file'), fileWithSize('screen.png', 'image/png', 6 * 1024 * 1024))
    expect(wrapper.get('.file-field-name').text()).toBe('screen.png')
    if (state === 'late') {
      settings.resolve(publicSettings({ supportScreenshotMaxBytes: 5 * 1024 * 1024 }))
      await flushPromises()
    }
    await wrapper.get('#ticket-subject').setValue('My screen')
    await sendMessage(wrapper, 'It looks like this.')

    expect(api.create).not.toHaveBeenCalled()
    expect(wrapper.get('#ticket-file-error').text()).toBe(
      'This file is 6 MB, so it was not attached. Choose one up to 5 MB.',
    )
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('It looks like this.')
    // The message can go without it.
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.create.mock.calls[0]![0]).toMatchObject({ message: 'It looks like this.', screenshot: null })
  })

  it('retries a screenshot on its own thread and ignores its late error after navigation', async () => {
    const ticket = thread(101, 'SOLVED')
    const pending = deferred<never>()
    ticket.messages[0]!.hasScreenshot = true
    api.get.mockResolvedValueOnce(ticket)
    api.screenshot.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending.promise)
    vi.spyOn(window, 'open').mockReturnValue(null)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101', {
      attachTo: document.body,
    })
    const open = wrapper.get('[data-testid="ticket-screenshot"]')
    await open.trigger('click')
    await flushPromises()
    expect(api.screenshot).toHaveBeenCalledWith(101, 102)
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not open the screenshot')
    // Disabled while it downloaded, the button dropped the focus.
    expect(document.activeElement).toBe(open.element)
    await open.trigger('click')
    expect(open.attributes('disabled')).toBeDefined()
    await router.push(path + '?request=102')
    pending.reject(new Error('late'))
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ticket-screenshot"]').exists()).toBe(false)
  })

  it.each([
    [true, 'saved'],
    [true, 'unknown'],
    [false, 'saved'],
    [false, 'unknown'],
  ] as const)(
    'refreshes a reopened inbox and unread count after a late close (same session: %s, %s)',
    async (same, result) => {
      const saved = deferred<LearnerConversation>()
      api.solve.mockReturnValueOnce(saved.promise)
      const route = path + '?request=101'
      const first = await mountAtRoute(StudentSupportPage, route)
      await confirmTicketClosure(first.wrapper)
      first.wrapper.unmount()
      if (!same) setAccessToken('another-session')
      onTestFinished(() => setAccessToken(null))
      const reloadBell = vi.fn()
      withSetup(() => onDataChange(['notifications'], reloadBell))
      const { wrapper } = await mountAtRoute(StudentSupportPage, route)
      const closed = thread(101, 'SOLVED')
      api.get.mockResolvedValueOnce(closed)
      api.list.mockResolvedValueOnce(pageOf([closed.request]))
      if (result === 'saved') saved.resolve(closed)
      else saved.reject(new Error('Lost response'))
      await flushPromises()
      expect(wrapper.text().includes('This request is closed.')).toBe(same)
      expect(reloadBell).toHaveBeenCalledTimes(same ? 1 : 0)
    },
  )

  it.each(['create', 'followUp'] as const)(
    'refreshes a reopened inbox after a late, unconfirmed %s',
    async (action) => {
      const saved = deferred<never>()
      api[action].mockReturnValueOnce(saved.promise)
      const first = await mountAtRoute(StudentSupportPage, action === 'create' ? path : path + '?request=101')
      if (action === 'create') await first.wrapper.get('#ticket-subject').setValue('A question')
      await sendMessage(first.wrapper, 'Can you check this?')
      first.wrapper.unmount()

      const reloadBell = vi.fn()
      withSetup(() => onDataChange(['notifications'], reloadBell))
      const { wrapper } = await mountAtRoute(StudentSupportPage, path)
      api.list.mockResolvedValueOnce(pageOf([thread(103, 'OPEN').request]))
      saved.reject(new Error('Lost receipt'))
      await flushPromises()
      expect(wrapper.text()).toContain('Question 103')
      expect(reloadBell).toHaveBeenCalledTimes(action === 'create' ? 0 : 1)
      expect(api[action]).toHaveBeenCalledOnce()
    },
  )

  it('catches up the list without replacing a different thread after a lost close receipt', async () => {
    const saved = deferred<never>()
    api.solve.mockReturnValueOnce(saved.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await confirmTicketClosure(wrapper)
    await router.push(path + '?request=102')
    await flushPromises()
    const reads = api.get.mock.calls.length
    api.list.mockResolvedValueOnce(pageOf([thread(102).request]))
    saved.reject(new Error('Lost receipt'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('Question 101')
    expect(wrapper.text()).toContain('Hello 102')
    expect(api.get).toHaveBeenCalledTimes(reads)
    expect(wrapper.find('.field-error').exists()).toBe(false)
  })

  it('refreshes unread notices when a lost close response is confirmed by a read', async () => {
    const reloadBell = vi.fn()
    withSetup(() => onDataChange(['notifications'], reloadBell))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.solve.mockRejectedValueOnce({ request: {} })
    api.get.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await confirmTicketClosure(wrapper)
    expect(reloadBell).toHaveBeenCalledOnce()
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^notifications:/)
  })

  it('requires confirmation before closing a thread and keeps its history readable', async () => {
    api.solve.mockResolvedValue(thread(101, 'SOLVED'))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(api.solve).not.toHaveBeenCalled()
    await confirmTicketClosure(wrapper)
    expect(api.solve).toHaveBeenCalledWith(101, 102, expect.any(String), createdAt)
    expect(wrapper.text()).toContain('Hello 101')
    expect(wrapper.text()).toContain('This request is closed.')
    expect(wrapper.find('[data-testid="ticket-close"]').exists()).toBe(false)
  })

  it.each(['followUp', 'solve'] as const)('keeps newer messages after switching back during %s', async (action) => {
    const saved = deferred<LearnerConversation>()
    api[action].mockReturnValueOnce(saved.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    if (action === 'solve') await confirmTicketClosure(wrapper)
    else await sendMessage(wrapper, 'Question')
    await router.push(path + '?request=102')
    const latest = thread(101)
    latest.messages.push({ id: 105, fromSupport: true, hasScreenshot: false, body: 'Updated answer', createdAt })
    api.get.mockResolvedValue(latest)
    await router.push(path + '?request=101')
    await flushPromises()
    expect(wrapper.text()).toContain('Updated answer')
    saved.resolve(thread(101, action === 'solve' ? 'SOLVED' : 'OPEN'))
    await flushPromises()
    expect(wrapper.text()).toContain('Updated answer')
    expect(api[action]).toHaveBeenCalledOnce()
  })

  it('checks the server after a missing closure response and retains the operation until acknowledged', async () => {
    api.solve.mockRejectedValue({ request: {} })
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.get.mockResolvedValueOnce(thread(101))
    await confirmTicketClosure(wrapper)
    expect(wrapper.get('.field-error').text()).toContain('Check the request status')

    api.get.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await confirmTicketClosure(wrapper)
    expect(api.solve.mock.calls[1]).toEqual(api.solve.mock.calls[0])
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.text()).toContain('This request is closed.')

    // Staff may reopen without adding a message. The confirmed closure must not be replayed.
    await router.push(path)
    await router.push(path + '?request=101')
    await flushPromises()
    api.solve.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await confirmTicketClosure(wrapper)
    expect(api.solve.mock.calls[2]![2]).not.toBe(api.solve.mock.calls[0]![2])
    expect(wrapper.text()).toContain('This request is closed.')
  })

  it('sends the screenshot support asked for, and only with its own request', async () => {
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.followUp.mockResolvedValue(thread(101, 'OPEN'))
    const input = wrapper.get('#ticket-file')
    expect(input.isVisible()).toBe(true)
    const screenshot = fileWithSize('screen.png', 'image/png', 1024)
    await chooseFile(input, screenshot)
    await wrapper.get('#ticket-body').setValue('It looks like this.')
    await router.push(path + '?request=102')
    await flushPromises()
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
    await router.push(path + '?request=101')
    await flushPromises()
    expect(wrapper.get('.file-field-name').text()).toBe('screen.png')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.followUp.mock.calls[0]!.slice(0, 2)).toEqual([101, { body: 'It looks like this.', screenshot }])
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
  })

  it('takes a chosen screenshot off again, by its button or with the request', async () => {
    api.solve.mockResolvedValue(thread(101, 'SOLVED'))
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101', {
      attachTo: document.body,
    })
    const input = wrapper.get<HTMLInputElement>('#ticket-file')
    const screenshot = fileWithSize('screen.png', 'image/png', 1024)
    expect(wrapper.find('[data-testid="ticket-file-remove"]').exists()).toBe(false)
    await chooseFile(input, screenshot)
    await wrapper.get('button[aria-label="Remove screenshot"]').trigger('click')
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
    expect(wrapper.find('[data-testid="ticket-file-remove"]').exists()).toBe(false)
    expect(document.activeElement).toBe(input.element)

    // A closed request shows no file any more, so leaving does not speak of one.
    await chooseFile(input, screenshot)
    await confirmTicketClosure(wrapper)
    await router.push('/student/home')
    expect(router.currentRoute.value.path).toBe('/student/home')
  })

  it('goes on with the focus at the message once it is sent, and at Refresh once it is read', async () => {
    api.create.mockResolvedValue(createdTicket)
    api.followUp.mockResolvedValueOnce(thread(103)).mockRejectedValueOnce({ response: { status: 500 } })
    const { wrapper } = await mountAtRoute(StudentSupportPage, path, { attachTo: document.body })
    const message = wrapper.get<HTMLTextAreaElement>('#ticket-body')
    const send = async () => {
      await message.setValue('How do I change it?')
      await wrapper.get('form').trigger('submit')
      // The disabled button has dropped the focus.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      await flushPromises()
    }

    await wrapper.get('#ticket-subject').setValue('My name')
    await send()
    expect(wrapper.get('[data-testid="ticket-title"]').text()).toContain('Question 103')
    expect(document.activeElement).toBe(message.element)
    await send()
    expect(document.activeElement).toBe(message.element)
    await send()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(document.activeElement).toBe(message.element)

    message.element.blur()
    await wrapper.get('.support-refresh').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.support-refresh').element)
  })

  it('lets the learner add to a request that still waits, or close it', async () => {
    api.get.mockImplementation(async (number: number) => thread(number, 'OPEN'))
    api.followUp.mockResolvedValue(thread(101, 'OPEN'))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    expect(wrapper.get('form').isVisible()).toBe(true)
    expect(wrapper.findAll('[data-testid="ticket-close"]')).toHaveLength(1)
    await sendMessage(wrapper, 'It is lesson 3.')
    expect(api.followUp.mock.calls[0]!.slice(0, 2)).toEqual([101, { body: 'It is lesson 3.', screenshot: null }])
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('')
    expect(wrapper.get('form').isVisible()).toBe(true)
  })

  it('names the request a message was for when it fails after another one was opened', async () => {
    const sending = deferred<never>()
    api.followUp.mockReturnValueOnce(sending.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await sendMessage(wrapper, 'More information')
    await router.push(path + '?request=102')
    await flushPromises()
    sending.reject({ request: {} })
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('#101: We couldn’t confirm delivery.')
    await router.push(path + '?request=101')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('More information')
  })

  it('keeps a copyable draft when a follow-up loses a race with closure', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101', {
      attachTo: document.body,
    })
    api.followUp.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await sendMessage(wrapper, 'More information')
    expect(api.followUp).toHaveBeenCalledWith(
      101,
      { body: 'More information', screenshot: null },
      102,
      expect.any(String),
      createdAt,
    )
    expect(wrapper.get('form').isVisible()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-draft').element.value).toBe('More information')
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-draft').element.readOnly).toBe(true)
    expect(wrapper.text()).toContain('This request is closed.')
    // The closed request explains the refusal.
    expect(wrapper.find('.field-error').exists()).toBe(false)
  })

  it('clears a refusal once the learner has refreshed, as it asks them to', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.followUp.mockRejectedValueOnce(apiStatusError(409, 'There are new messages. Read them before continuing.'))
    await sendMessage(wrapper, 'More information')
    expect(wrapper.get('.field-error').text()).toContain('There are new messages.')
    await wrapper.get('.support-refresh').trigger('click')
    await flushPromises()
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('More information')
  })

  it('keeps an unanswered follow-up tied to its original thread across an explicit refresh', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const refreshed = thread(101)
    refreshed.request.updatedAt = '2026-10-02T11:00:00Z'
    refreshed.messages.push({ id: 105, fromSupport: true, hasScreenshot: false, body: 'More news', createdAt })
    api.get.mockResolvedValue(refreshed)
    api.followUp.mockRejectedValueOnce(new Error('Lost receipt')).mockResolvedValueOnce(refreshed)
    await sendMessage(wrapper, 'Please check again.')
    await wrapper.get('.support-refresh').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('More news')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.followUp).toHaveBeenCalledTimes(2)
    expect(api.followUp.mock.calls[1]).toEqual(api.followUp.mock.calls[0])
  })

  it('keeps the draft while a newer answer loads and resubmits against the answer now shown', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const refresh = deferred<LearnerConversation>()
    api.followUp.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce(thread(101, 'OPEN'))
    api.get.mockReturnValueOnce(refresh.promise)
    await sendMessage(wrapper, 'Here is more')
    await wrapper.get('form').trigger('submit')
    expect(api.followUp).toHaveBeenCalledOnce()
    const updated = thread(101)
    updated.request.updatedAt = '2026-10-02T11:00:00Z'
    updated.messages.push({ id: 103, fromSupport: true, hasScreenshot: false, body: 'Another answer', createdAt })
    refresh.resolve(updated)
    await flushPromises()
    expect(wrapper.text()).toContain('Another answer')
    await wrapper.get('form').trigger('submit')
    expect(api.followUp).toHaveBeenLastCalledWith(
      101,
      { body: 'Here is more', screenshot: null },
      103,
      expect.any(String),
      updated.request.updatedAt,
    )
  })
})
