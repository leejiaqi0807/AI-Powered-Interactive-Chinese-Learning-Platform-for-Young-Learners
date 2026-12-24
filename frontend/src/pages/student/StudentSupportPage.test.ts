import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chooseFile, deferred, fileWithSize, pageOf } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { SupportStatus } from '@/types/ops'

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  followUp: vi.fn(),
  solve: vi.fn(),
  screenshot: vi.fn(),
}))
const publicApi = vi.hoisted(() => ({ platformSettings: vi.fn() }))
vi.mock('@/api/ops', () => ({ supportApi: api }))
vi.mock('@/api/services', () => ({ publicApi }))

import StudentSupportPage from './StudentSupportPage.vue'

const path = '/student/support'
const createdAt = '2026-10-01T00:00:00Z'
function thread(number: number, status: SupportStatus = 'ANSWERED') {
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
    messages: [{ id: number + 1, body: 'Hello ' + number, fromSupport: false, createdAt }],
  }
}

describe('My requests', () => {
  beforeEach(() => {
    Object.values(api).forEach((mock) => mock.mockReset())
    api.list.mockResolvedValue(pageOf([thread(101).request, thread(102).request]))
    api.get.mockImplementation(async (number: number) => thread(number))
    publicApi.platformSettings.mockResolvedValue({ supportScreenshotMaxBytes: 5 * 1024 * 1024 })
  })

  it('says the size limit, and does not keep a screenshot the server would refuse', async () => {
    api.create.mockResolvedValue({ number: 103 })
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
    await wrapper.get('#ticket-body').setValue('It looks like this.')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.create.mock.calls[0]![0]).toMatchObject({ screenshot })

    // What was wrong with a file does not stay on the next, empty form.
    await router.push(path)
    await chooseFile(input, fileWithSize('screen.png', 'image/png', 6 * 1024 * 1024))
    await wrapper.get('#ticket-subject').setValue('Without it')
    await wrapper.get('#ticket-body').setValue('I cannot attach it.')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.create.mock.calls[1]![0]).toMatchObject({ screenshot: null })
    expect(wrapper.find('#ticket-file-error').exists()).toBe(false)
  })

  it('keeps the same operation across a lost acknowledgement and opens the confirmed request', async () => {
    api.create.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce({ number: 103 })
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

  it.each([true, false])('waits for a message on its way before leaving (sent: %s)', async (succeeds) => {
    const sending = deferred<ReturnType<typeof thread>>()
    api.followUp.mockReturnValueOnce(sending.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('#ticket-body').setValue('More information')
    await wrapper.get('form').trigger('submit')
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
    const first = deferred()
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

  it('reads the list again when the opened request was answered since', async () => {
    api.list
      .mockResolvedValueOnce(pageOf([thread(101, 'OPEN').request]))
      .mockResolvedValue(pageOf([thread(101).request]))
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path)
    expect(wrapper.get('.support-link').text()).toContain('Waiting for a reply')
    await router.push(path + '?request=101')
    await flushPromises()
    expect(api.list).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.support-link').text()).toContain('Answered')
  })

  it('reads a size limit that did not load with the page before it sends a screenshot', async () => {
    publicApi.platformSettings.mockReset()
    publicApi.platformSettings
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ supportScreenshotMaxBytes: 5 * 1024 * 1024 })
    api.create.mockResolvedValue({ number: 103 })
    const { wrapper } = await mountAtRoute(StudentSupportPage, path)
    await chooseFile(wrapper.get('#ticket-file'), fileWithSize('screen.png', 'image/png', 6 * 1024 * 1024))
    expect(wrapper.get('.file-field-name').text()).toBe('screen.png')
    await wrapper.get('#ticket-subject').setValue('My screen')
    await wrapper.get('#ticket-body').setValue('It looks like this.')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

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
    const pending = deferred()
    api.get.mockResolvedValueOnce({ ...ticket, messages: [{ ...ticket.messages[0], hasScreenshot: true }] })
    api.screenshot.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending.promise)
    vi.spyOn(window, 'open').mockReturnValue(null)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const open = wrapper.get('[data-testid="ticket-screenshot"]')
    await open.trigger('click')
    await flushPromises()
    expect(api.screenshot).toHaveBeenCalledWith(101, 102)
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not open the screenshot')
    await open.trigger('click')
    expect(open.attributes('disabled')).toBeDefined()
    await router.push(path + '?request=102')
    pending.reject(new Error('late'))
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ticket-screenshot"]').exists()).toBe(false)
  })

  it('requires confirmation before closing a thread and keeps its history readable', async () => {
    api.solve.mockResolvedValue(thread(101, 'SOLVED'))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(api.solve).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.solve).toHaveBeenCalledWith(101, 102, expect.any(String), createdAt)
    expect(wrapper.text()).toContain('Hello 101')
    expect(wrapper.text()).toContain('This request is closed.')
    expect(wrapper.find('[data-testid="ticket-close"]').exists()).toBe(false)
  })

  it.each(['followUp', 'solve'] as const)('keeps newer messages after switching back during %s', async (action) => {
    const saved = deferred<ReturnType<typeof thread>>()
    api[action].mockReturnValueOnce(saved.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    if (action === 'solve') {
      await wrapper.get('[data-testid="ticket-close"]').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    } else {
      await wrapper.get('#ticket-body').setValue('Question')
      await wrapper.get('form').trigger('submit')
    }
    await router.push(path + '?request=102')
    const latest = thread(101)
    latest.messages.push({ id: 105, fromSupport: true, body: 'Updated answer', createdAt })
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
    for (const status of ['ANSWERED', 'SOLVED'] as const) {
      api.get.mockResolvedValueOnce(thread(101, status))
      await wrapper.get('[data-testid="ticket-close"]').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
      if (status === 'ANSWERED') expect(wrapper.get('.field-error').text()).toContain('Check the request status')
    }
    expect(api.solve.mock.calls[0]).toEqual(api.solve.mock.calls[1])
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.text()).toContain('This request is closed.')

    // Staff may reopen without adding a message. The confirmed closure must not be replayed.
    await router.push(path)
    await router.push(path + '?request=101')
    await flushPromises()
    api.solve.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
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
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    await router.push('/student/home')
    expect(router.currentRoute.value.path).toBe('/student/home')
    wrapper.unmount()
  })

  it('goes on with the focus at the message once it is sent, and at Refresh once it is read', async () => {
    api.create.mockResolvedValue({ number: 103 })
    api.followUp.mockResolvedValueOnce(thread(103)).mockRejectedValueOnce({ response: { status: 500 } })
    const { wrapper } = await mountAtRoute(StudentSupportPage, path, { attachTo: document.body })
    const message = wrapper.get<HTMLTextAreaElement>('#ticket-body')
    const send = async () => {
      await message.setValue('How do I change it?')
      await wrapper.get('form').trigger('submit')
      // The disabled button has dropped the focus.
      ;(document.activeElement as HTMLElement).blur()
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
    wrapper.unmount()
  })

  it('lets the learner add to a request that still waits, or close it', async () => {
    api.get.mockImplementation(async (number: number) => thread(number, 'OPEN'))
    api.followUp.mockResolvedValue(thread(101, 'OPEN'))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    expect(wrapper.get('form').isVisible()).toBe(true)
    expect(wrapper.findAll('[data-testid="ticket-close"]')).toHaveLength(1)
    await wrapper.get('#ticket-body').setValue('It is lesson 3.')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.followUp.mock.calls[0]!.slice(0, 2)).toEqual([101, { body: 'It is lesson 3.', screenshot: null }])
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('')
    expect(wrapper.get('form').isVisible()).toBe(true)
  })

  it('names the request a message was for when it fails after another one was opened', async () => {
    const sending = deferred()
    api.followUp.mockReturnValueOnce(sending.promise)
    const { wrapper, router } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('#ticket-body').setValue('More information')
    await wrapper.get('form').trigger('submit')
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
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.followUp.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await wrapper.get('#ticket-body').setValue('More information')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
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
    api.followUp.mockRejectedValueOnce({
      response: { status: 409, data: { message: 'There are new messages. Read them before continuing.' } },
    })
    await wrapper.get('#ticket-body').setValue('More information')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toContain('There are new messages.')
    await wrapper.get('.support-refresh').trigger('click')
    await flushPromises()
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-body').element.value).toBe('More information')
  })

  it('keeps the draft while a newer answer loads and resubmits against the answer now shown', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    const refresh = deferred()
    api.followUp.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce(thread(101, 'OPEN'))
    api.get.mockReturnValueOnce(refresh.promise)
    await wrapper.get('#ticket-body').setValue('Here is more')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await wrapper.get('form').trigger('submit')
    expect(api.followUp).toHaveBeenCalledOnce()
    const updated = thread(101)
    updated.request.updatedAt = '2026-10-02T11:00:00Z'
    updated.messages.push({ id: 103, fromSupport: true, body: 'Another answer', createdAt })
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
