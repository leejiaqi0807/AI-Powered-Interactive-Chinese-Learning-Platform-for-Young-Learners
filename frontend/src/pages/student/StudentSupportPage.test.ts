import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deferred, pageOf } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { SupportStatus } from '@/types/ops'

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), create: vi.fn(), followUp: vi.fn(), solve: vi.fn() }))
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

  it('requires confirmation before closing a thread and keeps its history readable', async () => {
    api.solve.mockResolvedValue(thread(101, 'SOLVED'))
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(api.solve).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="ticket-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.solve).toHaveBeenCalledWith(101, 102, expect.any(String))
    expect(wrapper.text()).toContain('Hello 101')
    expect(wrapper.text()).toContain('This request is closed.')
    expect(wrapper.find('[data-testid="ticket-close"]').exists()).toBe(false)
  })

  it('checks the server after a missing closure response and retains the operation until acknowledged', async () => {
    api.solve.mockRejectedValue({ request: {} })
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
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
  })

  it('keeps a copyable draft when a follow-up loses a race with closure', async () => {
    const { wrapper } = await mountAtRoute(StudentSupportPage, path + '?request=101')
    api.followUp.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(thread(101, 'SOLVED'))
    await wrapper.get('#ticket-body').setValue('More information')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.followUp).toHaveBeenCalledWith(101, 'More information', expect.any(String))
    expect(wrapper.get('form').isVisible()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('#ticket-draft').element.value).toBe('More information')
    expect(wrapper.text()).toContain('This request is closed.')
  })
})
