import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deferred, pageOf } from '@/test/helpers'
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
vi.mock('@/api/ops', () => ({ supportApi: api }))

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

  it('keeps a copyable draft when a follow-up loses a race with closure', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.followUp.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await wrapper.get('#ticket-body').setValue('More information')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.followUp).toHaveBeenCalledWith(101, 'More information', 102, expect.any(String), createdAt)
    expect(wrapper.get('form').isVisible()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-draft').element.value).toBe('More information')
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-draft').element.readOnly).toBe(true)
    expect(wrapper.text()).toContain('This request is closed.')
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
      'Here is more',
      103,
      expect.any(String),
      updated.request.updatedAt,
    )
  })
})
