import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { adminSupportApi } from '@/api/ops'
import type { DownloadResult } from '@/api/request'
import type { publicApi } from '@/api/services'
import { i18n } from '@/plugins/i18n'
import { onDataChange, progressVersion, receiveProgressChange } from '@/composables/useProgressRefresh'
import { apiStatusError, buttonNamed, deferred, pageOf, publicSettings, withSetup } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { mountAtRoute } from '@/test/routes'
import type { SupportQueueResponse, SupportRequestDetail, SupportRequestSummary, SupportStatus } from '@/types/ops'

const supportApi = vi.hoisted(() => ({
  queue: vi.fn<typeof adminSupportApi.queue>(),
  get: vi.fn<typeof adminSupportApi.get>(),
  reply: vi.fn<typeof adminSupportApi.reply>(),
  publishReply: vi.fn<typeof adminSupportApi.publishReply>(),
  solve: vi.fn<typeof adminSupportApi.solve>(),
  reopen: vi.fn<typeof adminSupportApi.reopen>(),
  attachment: vi.fn<typeof adminSupportApi.attachment>(),
}))

vi.mock('@/api/ops', () => ({ adminSupportApi: supportApi }))
const platformSettings = vi.hoisted(() => vi.fn<typeof publicApi.platformSettings>())
vi.mock('@/api/services', () => ({ publicApi: { platformSettings } }))

import AdminSupportPage from './AdminSupportPage.vue'

const now = new Date().toISOString()

function summary(overrides: Partial<SupportRequestSummary> = {}): SupportRequestSummary {
  return {
    id: 41,
    number: 1041,
    topic: 'CLASSES',
    subject: 'Lesson video won’t play',
    status: 'OPEN',
    requesterName: 'Daniel Tan',
    requesterEmail: 'daniel@example.com',
    requesterRole: 'STUDENT',
    createdAt: now,
    updatedAt: now,
    waitingSince: now,
    closesAt: null,
    solvedAt: null,
    closedBy: null,
    ...overrides,
  }
}

const visitor = summary({
  id: 42,
  number: 1042,
  topic: 'ACCOUNT',
  subject: 'Can’t sign in after a reset',
  requesterName: null,
  requesterEmail: 'aisyah@example.com',
  requesterRole: 'VISITOR',
})

function queueOf(status: SupportStatus, items: SupportRequestSummary[]): SupportQueueResponse {
  return {
    counts: { OPEN: 2, ANSWERED: 1, SOLVED: 0 },
    requests: pageOf(
      items.map((item) => ({ ...item, status })),
      0,
      items.length,
      20,
    ),
  }
}

function detailOf(request: SupportRequestSummary): SupportRequestDetail {
  return {
    request,
    requesterUserId: request.requesterRole === 'VISITOR' ? null : 90,
    readsInbox: request.requesterRole !== 'VISITOR',
    messages: [
      {
        id: 1,
        fromSupport: false,
        deliveryStatus: null,
        authorName: request.requesterName,
        body: 'Please help.',
        createdAt: now,
        attachment: null,
      },
    ],
  }
}

function solved(request: SupportRequestSummary): SupportRequestDetail {
  return detailOf({ ...request, status: 'SOLVED', solvedAt: now, closedBy: 'SUPPORT' })
}

const replyInput = (wrapper: VueWrapper) => wrapper.get<HTMLTextAreaElement>('[data-testid="admin-support-reply"]')

describe('AdminSupportPage', () => {
  beforeEach(() => {
    platformSettings.mockResolvedValue(publicSettings({ emailDeliveryAvailable: true }))
    Object.values(supportApi).forEach((mock) => mock.mockReset())
    supportApi.queue.mockImplementation(async (status: SupportStatus) =>
      queueOf(status, status === 'OPEN' ? [summary(), visitor] : []),
    )
    supportApi.get.mockImplementation(async (id: number) => detailOf(id === visitor.id ? visitor : summary()))
  })

  it('finds a request by the number its sender has, whatever its status, and opens it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const solvedRequest = summary({ id: 77, number: 1017, status: 'SOLVED', subject: 'Old problem' })
    supportApi.queue.mockImplementation(async (status: SupportStatus, _page, _size, search) =>
      search
        ? {
            ...queueOf(status, status === 'SOLVED' ? [solvedRequest] : []),
            counts: { OPEN: 0, ANSWERED: 0, SOLVED: 1 },
          }
        : queueOf(status, status === 'OPEN' ? [summary(), visitor] : []),
    )
    supportApi.get.mockImplementation(async (id: number) => detailOf(id === 77 ? solvedRequest : summary()))
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support')
    await wrapper.get('[data-testid="admin-support-search"]').setValue(' #1017 ')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    expect(supportApi.queue).toHaveBeenLastCalledWith('SOLVED', 0, 20, '#1017')
    expect(router.currentRoute.value.query).toEqual({ status: 'SOLVED', q: '#1017', request: '77' })
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1017 · Old problem')
    vi.useRealTimers()
  })

  it.each([true, false])(
    'follows search results only if the admin stays during navigation (leave: %s)',
    async (leave) => {
      const lookup = deferred<SupportQueueResponse>()
      const destination = deferred<boolean>()
      const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
      supportApi.queue.mockReturnValueOnce(lookup.promise)
      await wrapper.get('[data-testid="admin-support-search"]').setValue('1042')
      await wrapper.get('[role="search"]').trigger('submit')
      await flushPromises()
      router.beforeResolve((to) => (to.name === 'admin-dashboard' ? destination.promise : true))
      const navigation = router.push('/admin/dashboard')
      await flushPromises()
      lookup.resolve(queueOf('OPEN', [visitor]))
      await flushPromises()
      expect(router.currentRoute.value.query.request).toBe('41')
      destination.resolve(leave)
      await navigation
      await flushPromises()
      if (leave) expect(router.currentRoute.value.name).toBe('admin-dashboard')
      else expect(router.currentRoute.value.query.request).toBe('42')
    },
  )

  it('says that nothing matched a search instead of calling the queue empty', async () => {
    supportApi.queue.mockImplementation(async (status: SupportStatus) => ({
      ...queueOf(status, []),
      counts: { OPEN: 0, ANSWERED: 0, SOLVED: 0 },
    }))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?q=1999')
    expect(wrapper.text()).toContain('No request matches “1999”')
    expect(wrapper.text()).not.toContain('All caught up')
  })

  it('says that a search matches in another tab once the request it found has moved there', async () => {
    supportApi.queue.mockImplementation(async (status: SupportStatus) => ({
      ...queueOf(status, status === 'ANSWERED' ? [summary({ status: 'ANSWERED' })] : []),
      counts: { OPEN: 0, ANSWERED: 1, SOLVED: 0 },
    }))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?q=1041')
    expect(wrapper.text()).toContain('No match for “1041” in this list')
    expect(wrapper.text()).not.toContain('No request matches')
  })

  it('goes back to the page of a search it left, with one request', async () => {
    supportApi.queue.mockImplementation(async (status: SupportStatus, page: number) => ({
      counts: { OPEN: 45, ANSWERED: 0, SOLVED: 0 },
      requests: pageOf([summary({ status })], page, 45, 20),
    }))
    const { router } = await mountAtRoute(AdminSupportPage, '/admin/support?q=daniel&page=2')
    await router.push('/admin/support')
    await flushPromises()
    expect(supportApi.queue).toHaveBeenLastCalledWith('OPEN', 0, 20, '')
    supportApi.queue.mockClear()
    await router.push('/admin/support?q=daniel&page=2')
    await flushPromises()
    expect(supportApi.queue.mock.calls).toEqual([['OPEN', 1, 20, 'daniel']])
    expect(router.currentRoute.value.query).toMatchObject({ q: 'daniel', page: '2' })
  })

  it('loads what has come in when another tab reports a change, and keeps the reply being written', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support')
    expect(supportApi.queue).toHaveBeenCalledTimes(1)
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Half a reply')
    receiveProgressChange('progress')
    await flushPromises()
    expect(supportApi.queue).toHaveBeenCalledTimes(2)
    expect(replyInput(wrapper).element.value).toBe('Half a reply')
  })

  it.each([false, true])('follows the queue in the open conversation (a reply being written: %s)', async (writing) => {
    const later = new Date(Date.parse(visitor.updatedAt) + 60_000).toISOString()
    const answered = detailOf(visitor)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')
    const draft = writing ? 'Half a reply' : ''
    await wrapper.get('[data-testid="admin-support-reply"]').setValue(draft)
    const waiting = { ...visitor, updatedAt: later }
    supportApi.queue.mockImplementation(async (status: SupportStatus) =>
      queueOf(status, status === 'OPEN' ? [waiting] : []),
    )
    supportApi.get.mockResolvedValue({
      ...answered,
      request: waiting,
      messages: [...answered.messages, { ...answered.messages[0]!, id: 9, body: 'It is still broken.' }],
    })
    await wrapper.get('[data-testid="admin-support-tab-answered"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).not.toContain('It is still broken.')
    await wrapper.get('[data-testid="admin-support-tab-open"]').trigger('click')
    await flushPromises()
    const shown = () => wrapper.get('[data-testid="admin-support-detail"]').text().includes('It is still broken.')
    // The server refuses a reply to an older version. Reading the new one unasked would switch that off.
    expect(shown()).toBe(!writing)
    receiveProgressChange('progress')
    await flushPromises()
    expect(shown()).toBe(!writing)
    // Clicking the open request reads it, also with a reply begun.
    await wrapper.get('[data-testid="admin-support-item"]').trigger('click')
    await flushPromises()
    expect(shown()).toBe(true)
    expect(replyInput(wrapper).element.value).toBe(draft)
  })

  it.each([
    ['.001', '.001001', true],
    ['.001001', '.001', false],
    ['', '.000001', true],
    ['.999999', '.999999', false],
  ] as const)(
    'compares ticket versions even when the queue arrives first (%s to %s)',
    async (loaded, queued, newer) => {
      const stamp = (fraction: string) => '2026-05-01T09:00:00' + fraction + 'Z'
      const first = deferred<SupportRequestDetail>()
      const row = summary({ updatedAt: stamp(queued), subject: 'Latest subject' })
      supportApi.queue.mockResolvedValue(queueOf('OPEN', [row]))
      supportApi.get.mockReturnValueOnce(first.promise).mockResolvedValue(detailOf(row))
      const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
      first.resolve(detailOf(summary({ updatedAt: stamp(loaded) })))
      await flushPromises()
      expect(supportApi.get).toHaveBeenCalledTimes(newer ? 2 : 1)
      expect(wrapper.get('[data-testid="admin-support-detail"]').text().includes('Latest subject')).toBe(newer)
    },
  )

  it('refreshes a delayed queue that still lists a request the detail already shows as solved', async () => {
    const initial = deferred<SupportQueueResponse>()
    const later = new Date(Date.parse(now) + 1).toISOString()
    supportApi.get.mockResolvedValue(solved(summary({ updatedAt: later })))
    supportApi.queue.mockReturnValueOnce(initial.promise).mockResolvedValue(queueOf('OPEN', [visitor]))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    initial.resolve(queueOf('OPEN', [summary(), visitor]))
    await flushPromises()
    expect(supportApi.queue).toHaveBeenCalledTimes(2)
    expect(supportApi.get).toHaveBeenCalledOnce()
    expect(wrapper.findAll('[data-testid="admin-support-item"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('Solved')
  })

  it('does not alternate reads when the same older detail disagrees with the queue', async () => {
    const first = deferred<SupportRequestDetail>()
    const newer = summary({ updatedAt: new Date(Date.parse(now) + 1).toISOString() })
    supportApi.get.mockReturnValueOnce(first.promise).mockImplementation(async () => solved(summary()))
    // Bound the mock even if every detail and queue response triggers a read of the other one.
    supportApi.queue.mockImplementation(async () =>
      queueOf('OPEN', supportApi.queue.mock.calls.length <= 4 ? [newer] : []),
    )
    await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    first.resolve(solved(summary()))
    await flushPromises()
    expect(supportApi.get).toHaveBeenCalledTimes(2)
    expect(supportApi.queue).toHaveBeenCalledOnce()
  })

  it('follows a newer queue even if an overlapping detail read returns the original version', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const refresh = deferred<SupportRequestDetail>()
    const latest = summary({ updatedAt: new Date(Date.parse(now) + 1).toISOString(), subject: 'Updated detail' })
    supportApi.get.mockReturnValueOnce(refresh.promise).mockResolvedValue(detailOf(latest))
    supportApi.queue.mockResolvedValue(queueOf('OPEN', [latest]))
    receiveProgressChange('progress')
    await flushPromises()
    refresh.resolve(detailOf(summary()))
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('Updated detail')
    expect(supportApi.get).toHaveBeenCalledTimes(3)
  })

  it('keeps the version being answered when typing starts during an automatic refresh', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const refresh = deferred<SupportRequestDetail>()
    supportApi.get.mockReturnValueOnce(refresh.promise)
    receiveProgressChange('progress')
    await flushPromises()
    await replyInput(wrapper).setValue('My draft')
    const updated = detailOf(summary({ updatedAt: new Date(Date.parse(now) + 60_000).toISOString() }))
    updated.messages.push({ ...updated.messages[0]!, id: 2, body: 'Unseen message' })
    refresh.resolve(updated)
    await flushPromises()
    expect(wrapper.text()).not.toContain('Unseen message')
    supportApi.reply.mockResolvedValue(detailOf(summary({ status: 'ANSWERED' })))
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    expect(supportApi.reply).toHaveBeenCalledWith(41, 'My draft', expect.any(String), 1, now)
  })

  it('reads the queue and the open conversation again on Refresh', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42', { attachTo: document.body })
    supportApi.queue.mockClear()
    supportApi.get.mockClear()
    const refresh = wrapper.get('[data-testid="admin-support-refresh"]')
    await refresh.trigger('click')
    await flushPromises()
    expect(supportApi.queue).toHaveBeenCalledOnce()
    expect(supportApi.get).toHaveBeenCalledExactlyOnceWith(42)
    // Disabled while it read, the button dropped the focus.
    expect(document.activeElement).toBe(refresh.element)
    wrapper.unmount()
  })

  it('follows an update from another tab during the first read of an off-page request', async () => {
    const initial = deferred<SupportRequestDetail>()
    const latest = detailOf(summary({ subject: 'Updated during the first read' }))
    supportApi.queue.mockResolvedValue(queueOf('OPEN', [visitor]))
    supportApi.get.mockReturnValueOnce(initial.promise).mockResolvedValueOnce(latest)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    receiveProgressChange('progress')
    await flushPromises()
    initial.resolve(detailOf(summary()))
    await flushPromises()
    expect(supportApi.get.mock.calls).toEqual([[41], [41]])
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain(latest.request.subject)
  })

  it('keeps the destination when a request disappears while leaving the page', async () => {
    const refresh = deferred<SupportRequestDetail>()
    const destination = deferred<void>()
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    supportApi.queue.mockResolvedValue(queueOf('OPEN', [visitor]))
    supportApi.get.mockReturnValueOnce(refresh.promise)
    await wrapper.get('[data-testid="admin-support-refresh"]').trigger('click')
    router.beforeResolve((to) => (to.name === 'admin-dashboard' ? destination.promise : true))
    const navigation = router.push('/admin/dashboard')
    await flushPromises()
    refresh.reject(apiStatusError(404, 'Support request not found.'))
    await flushPromises()
    destination.resolve()
    await navigation
    expect(router.currentRoute.value.name).toBe('admin-dashboard')
  })

  it('keeps the conversation and the draft when an update of them fails, with a way to try again', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Half a reply')
    supportApi.get.mockRejectedValueOnce(new Error('offline'))
    const refresh = wrapper.get('[data-testid="admin-support-refresh"]')
    await refresh.trigger('click')
    await flushPromises()

    const detail = wrapper.get('[data-testid="admin-support-detail"]')
    expect(detail.text()).toContain('Please help.')
    expect(replyInput(wrapper).element.value).toBe('Half a reply')
    expect(detail.get('[role="alert"]').text()).toContain('This request could not be loaded')
    const field = replyInput(wrapper).element
    await detail.get('[role="alert"] button').trigger('click')
    // The form stays while it is read again.
    expect(replyInput(wrapper).element).toBe(field)
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-support-detail"] [role="alert"]').exists()).toBe(false)
  })

  it('goes on to the next request, without a draft to warn about, when the open one was deleted', async () => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Half a reply')
    supportApi.queue.mockImplementation(async (status: SupportStatus) =>
      queueOf(status, status === 'OPEN' ? [summary()] : []),
    )
    supportApi.get.mockRejectedValueOnce(apiStatusError(404, 'Support request not found.'))
    await wrapper.get('[data-testid="admin-support-refresh"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('Support request not found.')
    expect(router.currentRoute.value.query.request).toBe(String(summary().id))
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain(summary().subject)
    expect(replyInput(wrapper).element.value).toBe('')
    await router.push('/admin/dashboard')
    expect(router.currentRoute.value.path).toBe('/admin/dashboard')
  })

  it('clears the inaccessible draft of a deleted request when a reply fails after switching away', async () => {
    const pending = deferred<SupportRequestDetail>()
    supportApi.reply.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('An unsent reply')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await router.replace({ query: { request: '42' } })
    await flushPromises()
    supportApi.queue.mockResolvedValue(queueOf('OPEN', [visitor]))
    pending.reject(apiStatusError(404, 'Support request was not found.'))
    await flushPromises()
    expect(router.currentRoute.value.query.request).toBe('42')
    await router.push('/admin/dashboard')
    expect(router.currentRoute.value.name).toBe('admin-dashboard')
  })

  it.each(['return', 'lost solve'])('clears a deleted request discovered on %s', async (when) => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Draft for the removed request')
    if (when === 'return') {
      await router.replace({ query: { request: '42' } })
      await flushPromises()
    }
    supportApi.queue.mockResolvedValue(queueOf('OPEN', [visitor]))
    supportApi.get.mockRejectedValueOnce(apiStatusError(404, 'Support request not found.'))
    if (when === 'return') await router.replace({ query: { request: '41' } })
    else {
      supportApi.solve.mockRejectedValueOnce({ request: {} })
      await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    }
    await flushPromises()
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('Support request not found.')
    expect(wrapper.text()).not.toContain(summary().requesterEmail)
    expect(router.currentRoute.value.query.request).toBe('42')
    expect(replyInput(wrapper).element.value).toBe('')
    await router.push('/admin/dashboard')
    expect(router.currentRoute.value.name).toBe('admin-dashboard')
  })

  it('keeps the request and draft if the reply being published is gone', async () => {
    const request = detailOf(summary())
    request.messages.push({
      ...request.messages[0]!,
      id: 2,
      body: 'First reply',
      fromSupport: true,
      deliveryStatus: 'UNCONFIRMED',
    })
    supportApi.get.mockResolvedValueOnce(request)
    supportApi.publishReply.mockRejectedValueOnce(apiStatusError(404, 'Reply was not found.'))
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Keep this draft')
    await wrapper.get('[data-testid="admin-support-publish-2"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.request).toBe('41')
    expect(replyInput(wrapper).element.value).toBe('Keep this draft')
    expect(wrapper.find('[data-testid="admin-support-publish-2"]').exists()).toBe(false)
    expect(supportApi.get).toHaveBeenLastCalledWith(41)
  })

  it('refreshes a pending delivery without sending the same reply again', async () => {
    const request = detailOf(visitor)
    const reply = { ...request.messages[0]!, id: 2, fromSupport: true, body: 'Your account is ready.' }
    supportApi.get
      .mockResolvedValueOnce({ ...request, messages: [...request.messages, { ...reply, deliveryStatus: 'PENDING' }] })
      .mockResolvedValue({ ...request, messages: [...request.messages, { ...reply, deliveryStatus: 'ACCEPTED' }] })
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')
    expect(wrapper.text()).toContain('Waiting for email confirmation.')
    await buttonNamed(wrapper, 'Refresh delivery status').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Email accepted by the mail server.')
    expect(wrapper.text()).not.toContain('Waiting for email confirmation.')
    expect(supportApi.reply).not.toHaveBeenCalled()
  })
  it.each([
    ['reply', 'success'],
    ['reply', 'failure'],
    ['solve', 'success'],
    ['solve', 'failure'],
  ] as const)('keeps the new request and draft after an old %s %s', async (action, outcome) => {
    const change = deferred<SupportRequestDetail>()
    supportApi[action].mockReturnValue(change.promise)
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    if (action === 'reply') {
      await wrapper.get('[data-testid="admin-support-reply"]').setValue('Reply to Daniel')
      await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    } else await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')

    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('aria-busy')).toBe(String(action === 'reply'))
    expect(wrapper.get('[data-testid="admin-support-solve"]').attributes('aria-busy')).toBe(String(action === 'solve'))
    await router.replace({ query: { request: '42' } })
    await flushPromises()
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Visitor draft')
    if (outcome === 'success') change.resolve(detailOf(summary({ status: action === 'reply' ? 'ANSWERED' : 'SOLVED' })))
    else change.reject(new Error('Old request failed'))
    await flushPromises()

    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1042')
    expect(replyInput(wrapper).element.value).toBe('Visitor draft')
    expect(wrapper.find('.data-notice[role="alert"]').exists()).toBe(false)
  })

  it('keeps newer messages when an older solve arrives after reopening the same request', async () => {
    const saved = deferred<SupportRequestDetail>()
    supportApi.solve.mockReturnValueOnce(saved.promise)
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await router.replace({ query: { request: '42' } })
    const latest = detailOf(summary())
    latest.messages.push({ ...latest.messages[0]!, id: 2, body: 'A newer reply' })
    supportApi.get.mockResolvedValue(latest)
    await router.replace({ query: { request: '41' } })
    await flushPromises()
    expect(wrapper.text()).toContain('A newer reply')
    saved.resolve(solved(summary()))
    await flushPromises()
    expect(wrapper.text()).toContain('A newer reply')
    expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
  })

  it('waits for a reply on its way before leaving, and stays with one that failed', async () => {
    const sending = deferred<SupportRequestDetail>()
    supportApi.reply.mockReturnValueOnce(sending.promise)
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Please try again.')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    void router.push('/admin/dashboard')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/support')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    sending.reject(new Error('Lost response'))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/support')
    expect(replyInput(wrapper).element.value).toBe('Please try again.')

    // Recorded, but the e-mail did not arrive: its status is on this page. Leaving again asks nothing.
    const undelivered = detailOf(summary())
    undelivered.messages.push({
      id: 2,
      fromSupport: true,
      authorName: 'Support',
      body: 'Please try again.',
      createdAt: now,
      attachment: null,
      deliveryStatus: 'UNCONFIRMED',
    })
    const mailing = deferred<SupportRequestDetail>()
    supportApi.reply.mockReturnValueOnce(mailing.promise)
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    void router.push('/admin/dashboard')
    await flushPromises()
    mailing.resolve(undelivered)
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/support')
    expect(wrapper.text()).toContain('Email delivery could not be confirmed.')
    await router.push('/admin/dashboard')
    expect(router.currentRoute.value.path).toBe('/admin/dashboard')
  })

  it('opens the next page once a reply on its way is recorded', async () => {
    supportApi.reply.mockResolvedValueOnce(detailOf(summary()))
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Please try again.')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    void router.push('/admin/dashboard')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/dashboard')
  })

  it.each(['saved', 'unknown'])('updates the next queue after the admin leaves (%s)', async (outcome) => {
    const change = deferred<SupportRequestDetail>()
    supportApi.solve.mockReturnValue(change.promise)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    const before = progressVersion.value

    wrapper.unmount()
    const refresh = vi.fn()
    withSetup(() => onDataChange(['progress'], refresh))
    if (outcome === 'saved') change.resolve(solved(summary()))
    else {
      supportApi.get.mockRejectedValueOnce(new Error('Offline'))
      change.reject(new Error('Lost reply'))
    }
    await flushPromises()
    expect(progressVersion.value).toBe(before + 1)
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('retains the operation after a lost response and lets the admin compose a new reply from an unconfirmed attempt', async () => {
    const body = 'Please try again.'
    const responded = detailOf(summary())
    responded.messages.push({
      id: 2,
      fromSupport: true,
      authorName: 'Support',
      body,
      createdAt: now,
      attachment: null,
      deliveryStatus: 'UNCONFIRMED',
    })
    supportApi.reply.mockRejectedValueOnce(new Error('Lost response')).mockResolvedValue(responded)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue(body)
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    expect(replyInput(wrapper).element.value).toBe(body)
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    const first = supportApi.reply.mock.calls[0]![2]
    expect(first).toEqual(expect.any(String))
    expect(supportApi.reply.mock.calls[1]![2]).toBe(first)
    expect(wrapper.text()).toContain('Email delivery could not be confirmed.')
    await buttonNamed(wrapper, 'Use this reply again').trigger('click')
    expect(replyInput(wrapper).element.value).toBe(body)
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    expect(supportApi.reply.mock.calls[2]![2]).not.toBe(first)
  })

  it('retries an unacknowledged reply against its original thread even after a manual refresh', async () => {
    const body = 'Try opening the lesson again.'
    const refreshed = detailOf(summary({ updatedAt: new Date(Date.parse(now) + 60000).toISOString() }))
    refreshed.messages.push(
      { ...refreshed.messages[0]!, id: 2, fromSupport: true, body, deliveryStatus: 'UNCONFIRMED' },
      { ...refreshed.messages[0]!, id: 3, body: 'I have another question.' },
    )
    supportApi.reply.mockRejectedValueOnce(new Error('Lost receipt')).mockResolvedValue(refreshed)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const send = () => wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await replyInput(wrapper).setValue(body)
    await send()
    await flushPromises()
    supportApi.get.mockResolvedValue(refreshed)
    await wrapper.get('[data-testid="admin-support-refresh"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('I have another question.')
    await send()
    await flushPromises()
    expect(supportApi.reply).toHaveBeenCalledTimes(2)
    expect(supportApi.reply.mock.calls[1]).toEqual(supportApi.reply.mock.calls[0])
    expect(replyInput(wrapper).element.value).toBe('')
  })

  it('uses the reread version after the server definitively rejected a reply', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const updatedAt = new Date(Date.parse(now) + 60000).toISOString()
    const newer = detailOf(summary({ updatedAt }))
    newer.messages.push({ ...newer.messages[0]!, id: 3, body: 'A detail' })
    supportApi.get.mockResolvedValue(newer)
    supportApi.reply.mockRejectedValueOnce(apiStatusError(409, 'New messages')).mockResolvedValue(newer)
    await replyInput(wrapper).setValue('Please try again.')
    const send = () => wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await send()
    await flushPromises()
    expect(wrapper.text()).toContain('A detail')
    await send()
    await flushPromises()
    expect(supportApi.reply).toHaveBeenLastCalledWith(41, 'Please try again.', expect.any(String), 3, updatedAt)
  })

  it('starts a new send when explicitly reusing an unconfirmed reply found after a lost response', async () => {
    const detail = detailOf(summary())
    const body = 'Please try again.'
    detail.messages.push({
      ...detail.messages[0]!,
      id: 2,
      body,
      fromSupport: true,
      deliveryStatus: 'UNCONFIRMED',
    })
    supportApi.reply.mockRejectedValueOnce(new Error('Lost response')).mockResolvedValue(detail)
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue(body)
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    await router.replace({ query: { request: '42' } })
    await flushPromises()
    supportApi.get.mockResolvedValueOnce(detail)
    await router.replace({ query: { request: '41' } })
    await flushPromises()
    await replyInput(wrapper).setValue('')
    await buttonNamed(wrapper, 'Use this reply again').trigger('click')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    expect(supportApi.reply).toHaveBeenLastCalledWith(41, body, expect.any(String), 2, now)
    expect(supportApi.reply.mock.calls[1]![2]).not.toBe(supportApi.reply.mock.calls[0]![2])
  })

  it('locks the pending reply against edits and repeated form submission', async () => {
    supportApi.reply.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Reply to Daniel')
    const form = wrapper.get('[data-testid="admin-support-detail"] form')
    await form.trigger('submit')
    await form.trigger('submit')
    expect(supportApi.reply).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="admin-support-reply"]').attributes('disabled')).toBeDefined()
  })

  it('tracks overlapping attachment downloads by message', async () => {
    const first = deferred<never>()
    const second = deferred<never>()
    supportApi.attachment.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const detail = detailOf(summary())
    const message = detail.messages[0]!
    detail.messages = [
      { ...message, attachment: { fileName: 'first.png', fileSize: 1024 } },
      { ...message, id: 2, attachment: { fileName: 'second.png', fileSize: 2048 } },
    ]
    supportApi.get.mockResolvedValue(detail)
    vi.spyOn(window, 'open').mockReturnValue(null)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const buttons = wrapper.findAll('button.admin-support-attachment')
    await buttons[0]!.trigger('click')
    await buttons[1]!.trigger('click')
    expect(buttons.map((button) => button.attributes('aria-busy'))).toEqual(['true', 'true'])

    first.reject(new Error('First download failed'))
    await flushPromises()
    expect(buttons.map((button) => button.attributes('aria-busy'))).toEqual(['false', 'true'])

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('无法打开该文件。')
    expect(supportApi.attachment).toHaveBeenCalledTimes(2)
    second.reject(new Error('Second download failed'))
    await flushPromises()
    expect(buttons.map((button) => button.attributes('aria-busy'))).toEqual(['false', 'false'])
  })

  it('does not release the new request while its reply is still pending', async () => {
    const oldReply = deferred<SupportRequestDetail>()
    supportApi.reply.mockReturnValueOnce(oldReply.promise).mockReturnValueOnce(new Promise(() => {}))
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Reply to Daniel')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await router.replace({ query: { request: '42' } })
    await flushPromises()
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Visitor reply')
    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    oldReply.resolve(detailOf(summary({ status: 'ANSWERED' })))
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('disabled')).toBeDefined()
    expect(replyInput(wrapper).element.value).toBe('Visitor reply')
    expect(supportApi.reply).toHaveBeenLastCalledWith(42, 'Visitor reply', expect.any(String), 1, now)
  })

  it('shows the queue by status with the counts on the tabs and opens the oldest request', async () => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support')

    expect(supportApi.queue).toHaveBeenCalledWith('OPEN', 0, 20, '')
    expect(wrapper.get('[data-testid="admin-support-tab-open"]').text()).toBe('Open\u00a0· 2')
    expect(wrapper.get('[data-testid="admin-support-tab-answered"]').text()).toBe('Answered\u00a0· 1')
    const items = wrapper.findAll('[data-testid="admin-support-item"]')
    expect(items).toHaveLength(2)
    expect(itemAt(items, 0).text()).toContain('#1041\u00a0· Classes')
    expect(itemAt(items, 0).text()).toContain('Daniel Tan\u00a0· learner')
    expect(itemAt(items, 1).text()).toContain('Visitor\u00a0· aisyah@example.com')
    expect(router.currentRoute.value.query.request).toBe('41')

    await wrapper.get('[data-testid="admin-support-tab-solved"]').trigger('click')
    await flushPromises()
    expect(supportApi.queue).toHaveBeenLastCalledWith('SOLVED', 0, 20, '')
    expect(wrapper.get('[data-testid="admin-support-tab-solved"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('Nothing solved yet')
  })

  it.each([true, false])(
    'selects the oldest arrival only if the admin stays on Support (leave = %s)',
    async (leave) => {
      const loading = deferred<SupportQueueResponse>()
      const destination = deferred<boolean>()
      supportApi.queue.mockReturnValueOnce(loading.promise)
      const { router } = await mountAtRoute(AdminSupportPage, '/admin/support')
      router.beforeResolve((to) => (to.name === 'admin-dashboard' ? destination.promise : true))

      const navigation = router.push('/admin/dashboard')
      await flushPromises()
      loading.resolve(queueOf('OPEN', [summary()]))
      await flushPromises()
      destination.resolve(leave)
      await navigation
      await flushPromises()

      expect(router.currentRoute.value.fullPath).toBe(leave ? '/admin/dashboard' : '/admin/support?request=41')
      expect(supportApi.get).toHaveBeenCalledTimes(leave ? 0 : 1)
    },
  )

  it('keeps the tab in the address, so a reload stays on it', async () => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?status=ANSWERED&request=41')

    expect(supportApi.queue).toHaveBeenCalledWith('ANSWERED', 0, 20, '')
    expect(wrapper.get('[data-testid="admin-support-tab-answered"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1041')

    await wrapper.get('[data-testid="admin-support-tab-solved"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ status: 'SOLVED', request: '41' })

    await wrapper.get('[data-testid="admin-support-tab-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ request: '41' })
  })

  it('opens the Open tab for an address without a known tab', async () => {
    await mountAtRoute(AdminSupportPage, '/admin/support?status=CLOSED')

    expect(supportApi.queue).toHaveBeenCalledWith('OPEN', 0, 20, '')
  })

  it('follows the address when the Support link opens the page again without a tab', async () => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?status=SOLVED')
    expect(supportApi.queue).toHaveBeenLastCalledWith('SOLVED', 0, 20, '')

    await router.push('/admin/support')
    await flushPromises()

    expect(supportApi.queue).toHaveBeenLastCalledWith('OPEN', 0, 20, '')
    expect(wrapper.get('[data-testid="admin-support-tab-open"]').attributes('aria-pressed')).toBe('true')
  })

  it('steps back to the last page with requests when a reply empties the page on screen', async () => {
    let replied = false
    const firstPage = Array.from({ length: 20 }, (_, index) => summary({ id: 100 + index, number: 2000 + index }))
    supportApi.queue.mockImplementation(async (_status: SupportStatus, page: number) => {
      const total = replied ? 20 : 21
      return {
        counts: { OPEN: total, ANSWERED: replied ? 1 : 0, SOLVED: 0 },
        requests: page === 1 ? pageOf(replied ? [] : [summary()], 1, total, 20) : pageOf(firstPage, 0, total, 20),
      }
    })
    supportApi.reply.mockImplementation(async () => {
      replied = true
      return detailOf(summary({ status: 'ANSWERED' }))
    })
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    await flushPromises()
    expect(supportApi.queue).toHaveBeenLastCalledWith('OPEN', 1, 20, '')
    expect(wrapper.findAll('[data-testid="admin-support-item"]')).toHaveLength(1)

    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Fixed now.')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()

    expect(supportApi.queue).toHaveBeenLastCalledWith('OPEN', 0, 20, '')
    expect(wrapper.findAll('[data-testid="admin-support-item"]')).toHaveLength(20)
    expect(wrapper.text()).not.toContain('All caught up')
  })

  it('opens a request from the list beside the queue', async () => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support')

    await itemAt(wrapper.findAll('[data-testid="admin-support-item"]'), 1).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.request).toBe('42')
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1042')

    await wrapper.get('[data-testid="admin-support-item"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.request).toBe('41')
    const detail = wrapper.get('[data-testid="admin-support-detail"]')
    expect(detail.text()).toContain('#1041 · Lesson video won’t play')
    expect(detail.text()).toContain('From Daniel Tan (learner) · daniel@example.com · Classes')
    expect(detail.text()).toContain('View user')
    expect(detail.find('a[href="/admin/users?user=90"]').exists()).toBe(true)
  })

  it('waits for a reply before Send reply works, then confirms who was told (A1.03, A1.04)', async () => {
    supportApi.reply.mockResolvedValue(detailOf(summary({ status: 'ANSWERED' })))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const send = () => wrapper.get('[data-testid="admin-support-send"]')

    // Both actions sit under the reply; Send reply waits until there is one, Mark as solved never does.
    expect(send().attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="admin-support-solve"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('   ')
    expect(send().attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    expect(supportApi.reply).not.toHaveBeenCalled()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    await wrapper.get('[data-testid="admin-support-reply"]').setValue('  The time is now fixed.  ')
    expect(send().attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()

    expect(supportApi.reply).toHaveBeenCalledWith(41, 'The time is now fixed.', expect.any(String), 1, now)
    expect(wrapper.text()).toContain('Reply recorded for request #1041.')
    expect(replyInput(wrapper).element.value).toBe('')
    expect(supportApi.queue).toHaveBeenCalledTimes(2)
    // After the reply the composer stays, for another reply or to mark the request solved.
    expect(wrapper.get('[data-testid="admin-support-reply"]').attributes('placeholder')).toBe('Add another reply…')
    expect(wrapper.find('[data-testid="admin-support-solve"]').exists()).toBe(true)
    expect(send().attributes('disabled')).toBeDefined()
  })

  it('dates an open request by how long its requester has waited, not by its last change', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    supportApi.queue.mockResolvedValue(queueOf('OPEN', [summary({ waitingSince: twoDaysAgo })]))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support')
    const time = wrapper.get('[data-testid="admin-support-item"]').text().replace(/\s+/g, ' ')
    expect(time).toContain('2 days ago')
  })

  it.each([
    { outcome: 'refused', text: 'Request #1041: This request is solved. Reopen it first if you need to reply.' },
    { outcome: 'undelivered', text: 'Email delivery of the reply to request #1041 could not be confirmed.' },
    { outcome: 'recorded', text: 'Reply recorded for request #1041.' },
    { outcome: 'follow-up', text: 'Email delivery of the reply to request #1041 could not be confirmed.' },
    { outcome: 'later failure', text: 'Reply recorded for request #1041.' },
  ])('names the request a reply was for once another one is open ($outcome)', async ({ outcome, text }) => {
    const sending = deferred<SupportRequestDetail>()
    supportApi.reply.mockReturnValueOnce(sending.promise)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Try again now.')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await itemAt(wrapper.findAll('[data-testid="admin-support-item"]'), 1).trigger('click')
    await flushPromises()
    if (outcome === 'refused') {
      sending.reject(apiStatusError(400, 'This request is solved. Reopen it first if you need to reply.'))
    } else {
      const answered = detailOf(summary())
      const sent = { ...answered.messages[0]!, id: 2, body: 'Try again now.', fromSupport: true }
      const accepted = outcome === 'recorded' || outcome === 'later failure'
      answered.messages.push({ ...sent, deliveryStatus: accepted ? 'ACCEPTED' : 'UNCONFIRMED' })
      // The reply returns the current thread, including messages written while SMTP was in flight.
      if (outcome === 'follow-up') answered.messages.push({ ...answered.messages[0]!, id: 3 })
      if (outcome === 'later failure') answered.messages.push({ ...sent, id: 3, deliveryStatus: 'UNCONFIRMED' })
      sending.resolve(answered)
    }
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain(text)
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1042')
    // The other request has nothing to do with it.
    expect(wrapper.find('[data-testid="admin-support-detail"] [role="alert"]').exists()).toBe(false)
  })

  it('keeps unsent drafts separate while switching between requests', async () => {
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')

    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Half a reply')
    await router.replace({ query: { request: '42' } })
    await flushPromises()

    expect(replyInput(wrapper).element.value).toBe('')
    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('disabled')).toBeDefined()
    await replyInput(wrapper).setValue('A different draft')
    await router.replace({ query: { request: '41' } })
    await flushPromises()
    expect(replyInput(wrapper).element.value).toBe('Half a reply')
    expect(supportApi.reply).not.toHaveBeenCalled()
  })

  it('reads back a solve and reopen after losing their responses without repeating the writes', async () => {
    let request = visitor
    supportApi.queue.mockImplementation(async (status: SupportStatus) =>
      queueOf(status, request.status === status ? [request] : []),
    )
    supportApi.get.mockImplementation(async () => detailOf(request))
    supportApi.solve.mockImplementation(async () => {
      request = solved(visitor).request
      throw { request: {} }
    })
    supportApi.reopen.mockImplementation(async () => {
      request = visitor
      throw { request: {} }
    })
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-support-solve"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
    await wrapper.get('[data-testid="admin-support-reopen"]').trigger('click')
    await flushPromises()
    expect(supportApi.solve).toHaveBeenCalledTimes(1)
    expect(supportApi.reopen).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toContain('Check your connection')
    expect(wrapper.find('[data-testid="admin-support-solve"]').exists()).toBe(true)
    expect(replyInput(wrapper).element.value).toBe('')
  })

  it.each(['REQUESTER', 'AUTO'] as const)(
    'does not offer Undo if the server already closed the request (%s)',
    async (closedBy) => {
      supportApi.solve.mockResolvedValue(detailOf(summary({ status: 'SOLVED', solvedAt: now, closedBy })))
      const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
      await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="admin-support-reopen"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
      expect(supportApi.solve).toHaveBeenCalledOnce()
      expect(supportApi.reopen).not.toHaveBeenCalled()
    },
  )

  it.each(['success', 'failure'])('closes the blank attachment tab after a session change (%s)', async (outcome) => {
    const pending = deferred<DownloadResult>()
    supportApi.attachment.mockReturnValueOnce(pending.promise)
    const detail = detailOf(summary())
    detail.messages[0]!.attachment = { fileName: 'image.png', fileSize: 10 }
    supportApi.get.mockResolvedValue(detail)
    const tab = { opener: null, location: { href: '' }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await wrapper.get('button.admin-support-attachment').trigger('click')
    expect(supportApi.attachment).toHaveBeenCalledOnce()
    setAccessToken('different-session')
    try {
      if (outcome === 'success')
        pending.resolve({ blob: new Blob(['photo'], { type: 'image/png' }), fileName: 'image.png' })
      else pending.reject(new Error('offline'))
      await flushPromises()
      expect(tab.location.href).toBe('')
      expect(tab.close).toHaveBeenCalledOnce()
      expect(wrapper.find('.data-notice[role="alert"]').exists()).toBe(false)
    } finally {
      setAccessToken(null)
    }
  })

  it('shows a requester closure discovered after a lost response without offering to undo it', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Not sent to the requester')
    supportApi.solve.mockRejectedValue({ request: {} })
    supportApi.get.mockResolvedValue(detailOf(summary({ status: 'SOLVED', solvedAt: now, closedBy: 'REQUESTER' })))
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    expect(supportApi.solve).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('Marked as solved by the requester')
    expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
    const unsent = wrapper.get<HTMLTextAreaElement>('#admin-support-draft')
    expect(unsent.element.value).toBe('Not sent to the requester')
    expect(unsent.element.readOnly).toBe(true)
    expect(supportApi.reply).not.toHaveBeenCalled()
    supportApi.reopen.mockResolvedValueOnce(detailOf(summary()))
    await wrapper.get('[data-testid="admin-support-reopen"]').trigger('click')
    await flushPromises()
    expect(replyInput(wrapper).element.value).toBe('Not sent to the requester')
  })

  it('shows new messages on an open request read back after losing the solve response', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Keep this draft')
    supportApi.solve.mockRejectedValue({ request: {} })
    const latest = detailOf(summary({ updatedAt: new Date(Date.parse(now) + 60_000).toISOString() }))
    latest.messages.push({ ...latest.messages[0]!, id: 2, body: 'One more thing' })
    supportApi.get.mockResolvedValueOnce(latest)
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('One more thing')
    expect(replyInput(wrapper).element.value).toBe('Keep this draft')
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    expect(supportApi.solve).toHaveBeenLastCalledWith(41, 2, latest.request.updatedAt)
  })

  it.each([403, null])('keeps an unsent draft when a solve has no effect (status %s)', async (status) => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('Keep this draft')
    supportApi.get.mockClear()
    supportApi.solve.mockRejectedValue(status ? { response: { status } } : { request: {} })
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    expect(supportApi.solve).toHaveBeenCalledOnce()
    expect(supportApi.get).toHaveBeenCalledTimes(status ? 0 : 1)
    expect(replyInput(wrapper).element.value).toBe('Keep this draft')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('keeps a visitor reply editable while mail is paused and checks availability without sending it', async () => {
    platformSettings.mockResolvedValueOnce(publicSettings({ emailDeliveryAvailable: false }))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')
    await replyInput(wrapper).setValue('First draft')
    const send = wrapper.get('[data-testid="admin-support-send"]')
    expect(send.attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="admin-support-solve"]').text()).toBe('Solve without sending')
    await wrapper.get('#support-email-paused button').trigger('click')
    await flushPromises()
    expect(replyInput(wrapper).element.value).toBe('First draft')
    expect(send.attributes('disabled')).toBeUndefined()
    expect(supportApi.reply).not.toHaveBeenCalled()
  })

  it('keeps a reply to a deactivated learner in the editor while mail is paused, and says why', async () => {
    platformSettings.mockResolvedValueOnce(publicSettings({ emailDeliveryAvailable: false }))
    supportApi.get.mockResolvedValue({ ...detailOf(summary()), readsInbox: false })
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('First draft')
    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('#support-email-paused').text()).toContain('this learner’s account is deactivated')
  })

  it('publishes a reply in Support when its email could not be confirmed, and keeps another draft', async () => {
    const failed = detailOf(summary())
    failed.messages.push({
      ...failed.messages[0]!,
      id: 2,
      body: 'Open Account.',
      fromSupport: true,
      deliveryStatus: 'UNCONFIRMED',
    })
    supportApi.get.mockResolvedValue(failed)
    const published = detailOf(summary({ status: 'ANSWERED' }))
    published.messages.push({ ...failed.messages[1]!, deliveryStatus: 'IN_APP' })
    supportApi.publishReply.mockResolvedValueOnce(published)
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    await replyInput(wrapper).setValue('One more thing')
    await wrapper.get('[data-testid="admin-support-publish-2"]').trigger('click')
    await flushPromises()
    expect(supportApi.publishReply).toHaveBeenCalledExactlyOnceWith(41, 2)
    expect(wrapper.text()).toContain('Delivered in Support, without a confirmed email.')
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('#1041 is in the learner’s Support inbox')
    expect(replyInput(wrapper).element.value).toBe('One more thing')
    expect(wrapper.find('[data-testid="admin-support-publish-2"]').exists()).toBe(false)
  })

  it('reads the queue again when the opened request has moved on since', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const reads = supportApi.queue.mock.calls.length
    supportApi.get.mockResolvedValueOnce(solved(visitor))
    await itemAt(wrapper.findAll('[data-testid="admin-support-item"]'), 1).trigger('click')
    await flushPromises()
    expect(supportApi.queue).toHaveBeenCalledTimes(reads + 1)
  })

  it('speaks of a visitor by email and marks the request solved with Undo (A1.08)', async () => {
    supportApi.solve.mockResolvedValue(solved(visitor))
    supportApi.reopen.mockResolvedValue(detailOf(visitor))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=42')

    const detail = wrapper.get('[data-testid="admin-support-detail"]')
    expect(detail.text()).toContain('From a visitor · aisyah@example.com · Account')
    expect(detail.text()).toContain('Visitor')
    expect(detail.text()).not.toContain('View user')

    // An unsent draft is not kept once the request is solved.
    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Unsent draft')
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()

    expect(supportApi.solve).toHaveBeenCalledWith(42, 1, now)
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.get('span').text()).toBe('#1042 marked as solved.')
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('Solved')
    expect(wrapper.find('[data-testid="admin-support-reply"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Marked as solved by support on')
    // The queue and its counts catch up.
    expect(supportApi.queue).toHaveBeenCalledTimes(2)

    // Undo reopens it: the request is open again, with an empty reply box.
    await toast.get('.toast-action').trigger('click')
    await flushPromises()
    expect(supportApi.reopen).toHaveBeenCalledWith(42, now)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(replyInput(wrapper).element.value).toBe('')
    expect(supportApi.queue).toHaveBeenCalledTimes(3)
  })

  it('undoes a solve without replacing another request opened since', async () => {
    const closed = solved(summary())
    closed.request.updatedAt = '2026-05-20T09:00:00Z'
    supportApi.solve.mockResolvedValue(closed)
    supportApi.reopen.mockResolvedValue(detailOf(summary({ status: 'ANSWERED' })))
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')

    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    await router.replace({ query: { request: '42' } })
    await flushPromises()
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()

    expect(supportApi.reopen).toHaveBeenCalledWith(41, closed.request.updatedAt)
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1042')
  })

  it('keeps counts while changing queues and retains the selection if a refresh fails', async () => {
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const pending = deferred<SupportQueueResponse>()
    supportApi.queue.mockReturnValueOnce(pending.promise)
    await wrapper.get('[data-testid="admin-support-tab-answered"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-tab-open"]').text()).toContain('· 2')
    pending.reject(new Error('Offline'))
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-tab-answered"]').text()).toContain('· 1')
    expect(wrapper.get('[data-testid="admin-support-detail"]').text()).toContain('#1041')
  })

  it('says when an undo could not reopen the request', async () => {
    supportApi.solve.mockResolvedValue(solved(summary()))
    supportApi.reopen.mockRejectedValue(apiStatusError(409, 'Only a solved request can be reopened.'))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')

    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()

    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('Only a solved request can be reopened.')
  })

  it('reports a reply that could not be sent, keeps the text, and resyncs stale server state on 409', async () => {
    supportApi.reply.mockRejectedValue(apiStatusError(409, 'This request is already solved.'))
    const { wrapper } = await mountAtRoute(AdminSupportPage, '/admin/support?request=41')
    const beforeProgress = progressVersion.value
    const refresh = deferred<SupportRequestDetail>()
    supportApi.get.mockReturnValueOnce(refresh.promise)

    await wrapper.get('[data-testid="admin-support-reply"]').setValue('Following up')
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="admin-support-solve"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="admin-support-detail"] form').trigger('submit')
    expect(supportApi.reply).toHaveBeenCalledOnce()
    refresh.resolve(detailOf(summary()))
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-support-send"]').attributes('disabled')).toBeUndefined()

    expect(wrapper.text()).toContain('This request is already solved.')
    expect(replyInput(wrapper).element.value).toBe('Following up')
    expect(supportApi.queue).toHaveBeenCalledTimes(2)
    expect(supportApi.get).toHaveBeenCalledTimes(2)
    expect(progressVersion.value).toBe(beforeProgress + 1)
  })

  it('offers Reopen on solved requests and clears selection without reloading a missing 404 detail', async () => {
    const solvedReq = summary({ id: 55, number: 1055, status: 'SOLVED', solvedAt: now, closedBy: 'SUPPORT' })
    supportApi.queue.mockResolvedValue(queueOf('SOLVED', [solvedReq]))
    supportApi.get.mockResolvedValue(detailOf(solvedReq))
    supportApi.reopen.mockResolvedValueOnce(
      detailOf({ ...solvedReq, status: 'ANSWERED', solvedAt: null, closedBy: null }),
    )
    const { wrapper, router } = await mountAtRoute(AdminSupportPage, '/admin/support?status=SOLVED&request=55')

    await wrapper.get('[data-testid="admin-support-reopen"]').trigger('click')
    await flushPromises()
    expect(supportApi.reopen).toHaveBeenCalledWith(55, now)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('#1055 reopened.')
    expect(wrapper.find('[data-testid="admin-support-reply"]').exists()).toBe(true)

    supportApi.get.mockClear()
    supportApi.queue.mockResolvedValueOnce(queueOf('SOLVED', []))
    supportApi.solve.mockRejectedValueOnce(apiStatusError(404, 'Support request not found.'))
    await wrapper.get('[data-testid="admin-support-solve"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('Support request not found.')
    expect(supportApi.get).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query.request).toBeUndefined()
    expect(wrapper.find('[data-testid="admin-support-detail"]').exists()).toBe(false)
  })
})
