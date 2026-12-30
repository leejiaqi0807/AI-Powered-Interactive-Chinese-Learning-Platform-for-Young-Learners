import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick, provide } from 'vue'
import type { Router } from 'vue-router'

import { setAccessToken } from '@/api/http'
import type { notificationsApi as feedApi } from '@/api/services'
import { receiveDataChange } from '@/composables/dataChanges'
import { unreadNotificationsKey } from '@/composables/navigationCounts'
import { useResource } from '@/composables/useResource'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, deferred, notification, pageOf } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { testRouter } from '@/test/routes'
import type {
  NotificationPageResponse,
  NotificationReadResult,
  NotificationResponse,
  NotificationStatus,
} from '@/types/api'

const notificationsApi = vi.hoisted(() => ({
  page: vi.fn<typeof feedApi.page>(),
  unreadCount: vi.fn<typeof feedApi.unreadCount>(),
  markAsRead: vi.fn<typeof feedApi.markAsRead>(),
  markAllRead: vi.fn<typeof feedApi.markAllRead>(),
  markUnread: vi.fn<typeof feedApi.markUnread>(),
}))
let router: Router
const auth = vi.hoisted(() => ({ activeRole: 'STUDENT' as 'STUDENT' | 'ADMIN' }))

vi.mock('@/api/services', () => ({ notificationsApi }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

import NotificationsPage from './NotificationsPage.vue'

/** `count` unread notifications, numbered from 1. */
const notifications = (count: number) => Array.from({ length: count }, (_, index) => notification(index + 1))

/** The notifications as the server keeps them: every read, unread and undo request changes them. */
let stored: NotificationResponse[] = []

function setStatus(ids: readonly number[], status: NotificationStatus): void {
  stored = stored.map((row) => (ids.includes(row.id) ? { ...row, status } : row))
}

function markRead(id: number): NotificationReadResult {
  const item = stored.find((row) => row.id === id)
  if (!item) throw new Error('Missing notification ' + id)
  setStatus([id], 'READ')
  return { ...item, status: 'READ', changed: item.status === 'UNREAD' }
}

function feedPage(items: NotificationResponse[], page = 0, total = items.length, size = 20): NotificationPageResponse {
  const unread = stored.filter((row) => row.status === 'UNREAD').length
  return { ...pageOf(items, page, total, size), counts: { read: stored.length - unread, unread } }
}

async function mountPage(attachTo?: HTMLElement, query = '') {
  router = await testRouter((auth.activeRole === 'ADMIN' ? '/admin/notifications' : '/student/notifications') + query)
  vi.spyOn(router, 'push')
  const wrapper = mount(
    {
      setup() {
        provide(unreadNotificationsKey, useResource(notificationsApi.unreadCount, false))
        return () => h(NotificationsPage)
      },
    },
    { attachTo, global: { plugins: [router], stubs: { teleport: true, IconGlyph: true } } },
  )
  await flushPromises()
  return wrapper
}

type Page = Awaited<ReturnType<typeof mountPage>>

const rows = (wrapper: Page) => wrapper.findAll('[data-testid="notification-item"]')
const row = (wrapper: Page, index: number) => itemAt(rows(wrapper), index)
const chip = (wrapper: Page, name: string) =>
  wrapper.get(`[data-testid="notifications-filter-${name}"]`).text().replace(/\s+/g, ' ')
const unreadPills = (wrapper: Page) => rows(wrapper).filter((row) => row.text().includes('Unread'))
const nextPage = (wrapper: Page) => wrapper.get('nav[aria-label="Notification pages"] button:last-of-type')

describe('NotificationsPage', () => {
  beforeEach(() => {
    setAccessToken(null)
    auth.activeRole = 'STUDENT'
    stored = [notification(1), notification(2, { status: 'READ', targetPath: null })]
    notificationsApi.page.mockImplementation(async ({ status, page, size }) => {
      const filtered = stored.filter((row) => !status || row.status === status)
      const start = page * size
      return feedPage(filtered.slice(start, start + size), page, filtered.length, size)
    })
    notificationsApi.unreadCount.mockImplementation(async () => ({
      unreadCount: stored.filter((row) => row.status === 'UNREAD').length,
    }))
    notificationsApi.markAsRead.mockImplementation(async (id) => markRead(id))
    notificationsApi.markAllRead.mockImplementation(async () => {
      const ids = stored.filter((row) => row.status === 'UNREAD').map((row) => row.id)
      setStatus(ids, 'READ')
      return ids
    })
    notificationsApi.markUnread.mockImplementation(async (ids) => {
      const restored = stored.filter((row) => row.status === 'READ' && ids.includes(row.id)).map((row) => row.id)
      setStatus(restored, 'UNREAD')
      return restored
    })
  })

  it('keeps the filter and the page for the way back, and starts over from the menu', async () => {
    stored = notifications(45)
    const wrapper = await mountPage()
    const address = () => router.currentRoute.value.fullPath
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    expect(address()).toBe('/student/notifications?status=UNREAD&page=2')
    expect(rows(wrapper)[0]!.text()).toContain('Daily goal reached 21')

    // The menu names no filter and no page.
    await router.push('/student/notifications')
    await flushPromises()
    expect(notificationsApi.page).toHaveBeenLastCalledWith({ status: undefined, page: 0, size: 20 })
    expect(chip(wrapper, 'all')).toBe('All · 45')
    wrapper.unmount()

    const back = await mountPage(undefined, '?status=UNREAD&page=3')
    expect(notificationsApi.page).toHaveBeenLastCalledWith({ status: 'UNREAD', page: 2, size: 20 })
    expect(back.get('[data-testid="notifications-filter-unread"]').attributes('aria-pressed')).toBe('true')
    expect(address()).toBe('/student/notifications?status=UNREAD&page=3')
  })

  it('shows each notification with its date, the Unread pill and its own actions', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    const wrapper = await mountPage()

    const unread = row(wrapper, 0)
    const read = row(wrapper, 1)
    expect(unread.get('.row-list-title').text()).toBe('Daily goal reached 1')
    expect(unread.text()).toContain('You earned 30 XP today.')
    expect(unread.text()).toContain('Unread')
    expect(unread.get('time').text()).toBe('18 May, 3:30 PM')
    expect(unread.get('time').attributes('datetime')).toBe('2026-05-18T15:30:00')
    // [Mark as read] [Open ›]: a quiet button and the row's way on.
    expect(unread.get('[data-testid="notification-mark-read"]').classes()).toContain('btn-ghost')
    expect(unread.get('[data-testid="notification-open"]').classes()).toContain('btn-secondary')
    // A read notification has no Unread pill and no Mark as read; one without a target has no Open.
    expect(read.text()).not.toContain('Unread')
    expect(read.find('[data-testid="notification-mark-read"]').exists()).toBe(false)
    expect(read.find('[data-testid="notification-open"]').exists()).toBe(false)
    // No category tag: the title says what it is about.
    expect(unread.text()).not.toContain('DAILY_GOAL_REMINDER')
    expect(wrapper.get('h1').text()).toBe('Notifications')
  })

  it('groups the rows by day and marks what each is about, in colour while it is unread', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 4, 18, 20, 0) })
    stored = [
      notification(1, { type: 'DAILY_GOAL_REMINDER', createdAt: '2026-05-18T19:15:00' }),
      notification(2, { type: 'RANK_REACHED', status: 'READ', createdAt: '2026-05-17T09:00:00' }),
      notification(3, { type: 'SOMETHING_NEW', status: 'READ', createdAt: '2026-05-02T09:00:00' }),
    ]
    const wrapper = await mountPage()

    expect(wrapper.findAll('.notifications-day-title').map((title) => title.text())).toEqual([
      'Today',
      'Yesterday',
      'Earlier',
    ])
    const dayOf = (key: string) =>
      wrapper
        .get(`[data-testid="notifications-day-${key}"]`)
        .findAll('.row-list-title')
        .map((title) => title.text())
    expect(dayOf('today')).toEqual(['Daily goal reached 1'])
    expect(dayOf('yesterday')).toEqual(['Daily goal reached 2'])
    expect(dayOf('earlier')).toEqual(['Daily goal reached 3'])
    // The mark: its kind's tint, shown while the row is unread; a kind the page does not know gets a bell.
    const [today, yesterday, earlier] = rows(wrapper)
    expect(today!.classes()).toContain('is-unread')
    expect(today!.get('.notifications-type').classes()).toContain('tint-amber')
    expect(yesterday!.classes()).not.toContain('is-unread')
    expect(yesterday!.get('.notifications-type').classes()).toContain('tint-violet')
    expect(earlier!.get('.notifications-type').classes()).toContain('tint-neutral')
    expect(today!.get('.notifications-type').attributes('aria-hidden')).toBe('true')
  })

  it('marks a new unit of the path with the icon of Learn, not of a class', async () => {
    stored = [
      notification(1, { type: 'LESSON_UPDATED', targetPath: '/student/learn' }),
      notification(2, { type: 'LESSON_UPDATED', targetPath: '/student/classes/1/lessons/2' }),
    ]
    const wrapper = await mountPage()
    const icons = wrapper.findAll('.notifications-type icon-glyph-stub').map((icon) => icon.attributes('name'))
    expect(icons).toEqual(['learn', 'classes'])
  })

  it('uses the neutral bell for unknown types even when the name is inherited', async () => {
    stored = [notification(1, { type: 'constructor' })]
    const icon = (await mountPage()).get('.notifications-type')
    expect(icon.classes()).toContain('tint-neutral')
    expect(icon.get('icon-glyph-stub').attributes('name')).toBe('bell')
  })

  it('moves notifications to the next date group at local midnight while the page stays open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(2026, 4, 18, 23, 59, 50) })
    stored = [notification(1), notification(2, { createdAt: '2026-05-17T12:00:00' })]
    const wrapper = await mountPage()
    const titles = () => wrapper.findAll('.notifications-day-title').map((heading) => heading.text())
    expect(titles()).toEqual(['Today', 'Yesterday'])

    await vi.advanceTimersByTimeAsync(11_000)
    await nextTick()

    expect(titles()).toEqual(['Yesterday', 'Earlier'])
    expect(notificationsApi.page).toHaveBeenCalledTimes(1)
  })

  it('shows the stored English titles and messages in the interface language and follows a language switch', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    stored = [
      notification(1, {
        title: 'An admin replied to your AI report',
        message: "Your report was resolved. Read the admin's note in AI Helper › Ask SparkBot › My reports.",
      }),
      notification(2, { status: 'READ', title: 'A notice we never wrote', message: 'Kept as stored.' }),
    ]
    i18n.global.locale.value = 'ms'
    const wrapper = await mountPage()
    const label = (testId: string) => row(wrapper, 0).get(`[data-testid="${testId}"]`).attributes('aria-label')

    expect(row(wrapper, 0).get('.row-list-title').text()).toBe('Pentadbir telah membalas laporan AI anda')
    expect(row(wrapper, 0).text()).toContain('Laporan anda telah diselesaikan.')
    expect(label('notification-open')).toBe('Buka: Pentadbir telah membalas laporan AI anda')
    expect(label('notification-mark-read')).toBe('Tandakan telah dibaca: Pentadbir telah membalas laporan AI anda')
    expect(row(wrapper, 1).text()).toContain('A notice we never wrote')
    expect(row(wrapper, 1).text()).toContain('Kept as stored.')
    const msTime = row(wrapper, 0).get('time').text()

    i18n.global.locale.value = 'zh-CN'
    await nextTick()
    expect(row(wrapper, 0).get('.row-list-title').text()).toBe('管理员回复了你的 AI 举报')
    expect(label('notification-open')).toBe('打开：管理员回复了你的 AI 举报')
    const zhTime = row(wrapper, 0).get('time').text()
    expect(zhTime).not.toBe(msTime)

    i18n.global.locale.value = 'en'
    await nextTick()
    expect(row(wrapper, 0).get('.row-list-title').text()).toBe('An admin replied to your AI report')
    expect(label('notification-mark-read')).toBe('Mark as read: An admin replied to your AI report')
    expect(row(wrapper, 0).get('time').text()).toBe('18 May, 3:30 PM')
  })

  it('renames a stored Revision reminder in its text and button labels and opens the original selection', async () => {
    stored = [
      notification(1, {
        type: 'MISTAKES_TO_REVIEW',
        title: 'Mistakes to review',
        message: 'You have 17 mistakes saved. Fixing them takes about 9 minutes.',
        targetPath: '/student/practice/mistakes?source=LEARN&page=2',
      }),
    ]
    const wrapper = await mountPage()
    const reminder = row(wrapper, 0)
    expect(reminder.text()).toContain('Revision reminder')
    expect(reminder.text()).toContain('You have 17 items to review. Allow about 9 minutes.')
    expect(reminder.text()).not.toMatch(/mistakes/i)
    expect(reminder.get('[data-testid="notification-mark-read"]').attributes('aria-label')).toBe(
      'Mark as read: Revision reminder',
    )
    const open = reminder.get('[data-testid="notification-open"]')
    expect(open.attributes('aria-label')).toBe('Open: Revision reminder')
    await open.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/practice/revision?source=LEARN&page=2')
  })

  it('counts All · Unread · Read and filters on the server by status', async () => {
    const wrapper = await mountPage()
    expect(notificationsApi.page).toHaveBeenLastCalledWith({ page: 0, size: 20 })
    expect(chip(wrapper, 'all')).toBe('All · 2')
    expect(chip(wrapper, 'unread')).toBe('Unread · 1')
    expect(chip(wrapper, 'read')).toBe('Read · 1')

    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()

    expect(notificationsApi.page).toHaveBeenLastCalledWith({ status: 'UNREAD', page: 0, size: 20 })
    expect(wrapper.get('[data-testid="notifications-filter-unread"]').attributes('aria-pressed')).toBe('true')
    expect(rows(wrapper)).toHaveLength(1)
    // The All chip keeps the account-wide total while another filter is on screen.
    expect(chip(wrapper, 'all')).toBe('All · 2')
  })

  it('clears the previous filter’s rows while the new filter loads', async () => {
    const wrapper = await mountPage()
    const loadingRead = deferred<NotificationPageResponse>()
    notificationsApi.page.mockReturnValueOnce(loadingRead.promise)

    await wrapper.get('[data-testid="notifications-filter-read"]').trigger('click')
    expect(rows(wrapper)).toHaveLength(0)
    expect(chip(wrapper, 'all')).toBe('All · 2')

    loadingRead.resolve(feedPage(stored.filter((row) => row.status === 'READ')))
    await flushPromises()
    expect(rows(wrapper).map((row) => row.get('.row-list-title').text())).toEqual(['Daily goal reached 2'])
  })

  it('marks one as read at once, tells the bell and offers Undo', async () => {
    stored = [notification(1), notification(2)]
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()

    expect(notificationsApi.markAsRead).toHaveBeenCalledWith(1)
    expect(notificationsApi.unreadCount).toHaveBeenCalledOnce()
    expect(row(wrapper, 0).text()).not.toContain('Unread')
    expect(row(wrapper, 1).text()).toContain('Unread')
    expect(chip(wrapper, 'unread')).toBe('Unread · 1')
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.get('span').text()).toBe('Marked as read.')
    expect(toast.get('.toast-action').text()).toBe('Undo')

    await toast.get('.toast-action').trigger('click')
    await flushPromises()

    expect(notificationsApi.markUnread).toHaveBeenCalledWith([1])
    expect(unreadPills(wrapper)).toHaveLength(2)
    expect(chip(wrapper, 'unread')).toBe('Unread · 2')
    expect(notificationsApi.unreadCount).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('updates a stale row without offering to undo another tab’s read', async () => {
    const wrapper = await mountPage()
    setStatus([1], 'READ')

    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()

    expect(unreadPills(wrapper)).toHaveLength(0)
    expect(chip(wrapper, 'unread')).toBe('Unread · 0')
    expect(chip(wrapper, 'read')).toBe('Read · 2')
    expect(wrapper.find('.toast-action').exists()).toBe(false)
  })

  it('discards a stale filter response that started before a read committed', async () => {
    const read = deferred<NotificationReadResult>()
    notificationsApi.markAsRead.mockReturnValueOnce(read.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')

    const list = deferred<NotificationPageResponse>()
    const stale = feedPage(stored.filter((item) => item.status === 'UNREAD'))
    notificationsApi.page.mockReturnValueOnce(list.promise)
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    read.resolve(markRead(1))
    await flushPromises()
    list.resolve(stale)
    await flushPromises()

    expect(chip(wrapper, 'unread')).toBe('Unread · 0')
    expect(chip(wrapper, 'read')).toBe('Read · 2')
    expect(rows(wrapper)).toHaveLength(0)
    expect(notificationsApi.markAsRead).toHaveBeenCalledOnce()
  })

  it('updates rows and counts when another tab has already undone the read', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()
    setStatus([1], 'UNREAD')
    await wrapper.get('.toast-action').trigger('click')
    await flushPromises()

    expect(unreadPills(wrapper)).toHaveLength(1)
    expect(chip(wrapper, 'all')).toBe('All · 2')
    expect(chip(wrapper, 'read')).toBe('Read · 1')
    expect(notificationsApi.markUnread).toHaveBeenCalledExactlyOnceWith([1])
  })

  it('says nothing on the Unread filter when a read was saved and only its answer was lost', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    notificationsApi.markAsRead.mockImplementationOnce(async () => {
      setStatus([1], 'READ')
      throw new Error('response lost')
    })
    await row(wrapper, 0).get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(0)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('does not mistake an unread notification moving to another page for a successful write', async () => {
    stored = notifications(20)
    const wrapper = await mountPage(undefined, '?status=UNREAD')
    notificationsApi.markAsRead.mockImplementationOnce(async () => {
      stored.unshift(notification(21))
      throw new Error('offline')
    })
    await row(wrapper, 19).get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()

    expect(chip(wrapper, 'unread')).toBe('Unread · 21')
    expect(wrapper.get('.data-notice').text()).toContain('Could not confirm that this notification was marked as read.')
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    expect(unreadPills(wrapper)[0]?.text()).toContain('Daily goal reached 20')
  })

  it('keeps a row read on the Unread filter in place until the filter changes', async () => {
    stored = [notification(1), notification(2)]
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    const pageReads = notificationsApi.page.mock.calls.length

    await row(wrapper, 0).get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()

    // The row stays without its pill and button, so nothing moves under the pointer; the counts follow.
    expect(rows(wrapper)).toHaveLength(2)
    expect(row(wrapper, 0).text()).not.toContain('Unread')
    expect(row(wrapper, 0).find('[data-testid="notification-mark-read"]').exists()).toBe(false)
    expect(chip(wrapper, 'unread')).toBe('Unread · 1')
    expect(notificationsApi.page).toHaveBeenCalledTimes(pageReads)

    // Another filter and back reads the list again: only the unread one is left.
    await wrapper.get('[data-testid="notifications-filter-all"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(1)
    expect(row(wrapper, 0).get('.row-list-title').text()).toBe('Daily goal reached 2')
  })

  it('keeps keyboard focus in place after the last action on a notification disappears', async () => {
    stored = [notification(1, { targetPath: null }), notification(2)]
    const wrapper = await mountPage(document.body)
    const row = rows(wrapper)[0]!
    const mark = row.get<HTMLButtonElement>('[data-testid="notification-mark-read"]')
    mark.element.focus()
    await mark.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(row.element)

    const markAll = wrapper.get<HTMLButtonElement>('[data-testid="notifications-mark-all"]')
    markAll.element.focus()
    await markAll.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="notifications-filter-all"]').element)
  })

  it('brings rows back to Unread when marking all as read there is undone', async () => {
    stored = [notification(1), notification(2)]
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="notifications-filter-empty"]').text()).toContain('You’re all caught up')

    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(2)
    expect(unreadPills(wrapper)).toHaveLength(2)
  })

  it('keeps each row busy until its own mark-as-read answers', async () => {
    const first = deferred<NotificationReadResult>()
    const second = deferred<NotificationReadResult>()
    stored = [notification(1), notification(2)]
    notificationsApi.markAsRead.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = await mountPage()
    const markButtons = () => wrapper.findAll<HTMLButtonElement>('[data-testid="notification-mark-read"]')

    await itemAt(markButtons(), 0).trigger('click')
    await itemAt(markButtons(), 1).trigger('click')
    expect(markButtons().map((button) => button.element.disabled)).toEqual([true, true])
    expect(wrapper.get<HTMLButtonElement>('[data-testid="notifications-mark-all"]').element.disabled).toBe(true)
    expect(row(wrapper, 0).get<HTMLButtonElement>('[data-testid="notification-open"]').element.disabled).toBe(true)

    second.resolve(markRead(2))
    await flushPromises()
    // The second row is read and loses its button; the first still waits for its answer.
    expect(markButtons()).toHaveLength(1)
    expect(itemAt(markButtons(), 0).element.disabled).toBe(true)

    first.resolve(markRead(1))
    await flushPromises()
    expect(markButtons()).toHaveLength(0)
  })

  it('says so when Undo fails and keeps the notification read', async () => {
    notificationsApi.markUnread.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()

    expect(wrapper.get('.data-notice').text()).toContain(
      'Could not confirm that all selected notifications are unread.',
    )
    expect(unreadPills(wrapper)).toHaveLength(0)
  })

  it('shows the confirmed unread state when Undo commits but its response is lost', async () => {
    notificationsApi.markUnread.mockImplementationOnce(async (ids) => {
      setStatus(ids, 'UNREAD')
      throw new Error('Response lost')
    })
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()

    expect(unreadPills(wrapper)).toHaveLength(1)
    expect(chip(wrapper, 'unread')).toBe('Unread · 1')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(notificationsApi.markUnread).toHaveBeenCalledExactlyOnceWith([1])
  })

  it('opens the target page and reads the notification on the way, without a toast', async () => {
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="notification-open"]').trigger('click')
    await flushPromises()

    expect(notificationsApi.markAsRead).toHaveBeenCalledWith(1)
    expect(notificationsApi.unreadCount).toHaveBeenCalledOnce()
    expect(router.push).toHaveBeenCalledWith('/student/progress')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it.each(['success', 'failure'])(
    'does not jump back after leaving while marking a notification: %s',
    async (result) => {
      const read = deferred<NotificationReadResult>()
      notificationsApi.markAsRead.mockReturnValueOnce(read.promise)
      const wrapper = await mountPage()
      await wrapper.get('[data-testid="notification-open"]').trigger('click')
      wrapper.unmount()

      if (result === 'success') read.resolve(markRead(1))
      else read.reject(new Error('offline'))
      await flushPromises()
      expect(router.push).not.toHaveBeenCalled()
    },
  )

  it('keeps a sidebar destination when opening an unread notification finishes during navigation', async () => {
    const read = deferred<NotificationReadResult>()
    notificationsApi.markAsRead.mockReturnValueOnce(read.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notification-open"]').trigger('click')
    const homeReady = deferred<void>()
    router.beforeResolve((to) => (to.name === 'student-home' ? homeReady.promise : true))
    const openingHome = router.push('/student/home')
    await flushPromises()
    read.resolve(markRead(1))
    await flushPromises()
    homeReady.resolve()
    await openingHome
    expect(router.currentRoute.value.path).toBe('/student/home')
  })

  it('honours a filter restored by the browser while opening a notification', async () => {
    const read = deferred<NotificationReadResult>()
    notificationsApi.markAsRead.mockReturnValueOnce(read.promise)
    const wrapper = await mountPage(undefined, '?status=READ')
    await router.push('/student/notifications')
    await flushPromises()
    await wrapper.get('[data-testid="notification-open"]').trigger('click')
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.query.status).toBe('READ')
    read.resolve(markRead(1))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/notifications?status=READ')
    expect(chip(wrapper, 'read')).toBe('Read · 2')
  })

  it.each(['filter', 'page'])('honours a later %s selection while opening a notification', async (action) => {
    stored = notifications(21)
    const read = deferred<NotificationReadResult>()
    notificationsApi.markAsRead.mockReturnValueOnce(read.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notification-open"]').trigger('click')
    const later = action === 'filter' ? wrapper.get('[data-testid="notifications-filter-read"]') : nextPage(wrapper)
    await later.trigger('click')
    await flushPromises()
    read.resolve(markRead(1))
    await flushPromises()
    expect(router.push).not.toHaveBeenCalled()
    expect(chip(wrapper, 'read')).toBe('Read · 1')
    expect(row(wrapper, 0).get('.row-list-title').text()).toBe(`Daily goal reached ${action === 'filter' ? 1 : 21}`)
  })

  it('uses the mark-all readback for foreign receipts that arrived before it started', async () => {
    const read = deferred<number[]>()
    notificationsApi.markAllRead.mockReturnValueOnce(read.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    receiveDataChange('notifications')
    await flushPromises()
    expect(notificationsApi.page).toHaveBeenCalledOnce()
    setStatus([1], 'READ')
    read.resolve([1])
    await flushPromises()
    expect(chip(wrapper, 'read')).toBe('Read · 2')
    expect(notificationsApi.page).toHaveBeenCalledTimes(2)
  })

  it('still follows a receipt arriving after the mark-all readback started', async () => {
    const wrapper = await mountPage()
    const list = deferred<NotificationPageResponse>()
    notificationsApi.page.mockReturnValueOnce(list.promise)
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()
    const earlier = feedPage(stored)
    stored = [notification(3), ...stored]
    receiveDataChange('notifications')
    await flushPromises()
    list.resolve(earlier)
    await flushPromises()
    expect(chip(wrapper, 'unread')).toBe('Unread · 1')
    expect(notificationsApi.page).toHaveBeenCalledTimes(3)
  })

  it('keeps the newer notification target when an earlier read finishes later', async () => {
    const firstRead = deferred<NotificationReadResult>()
    stored = [notification(1), notification(2, { status: 'READ', targetPath: '/student/practice' })]
    notificationsApi.markAsRead.mockReturnValueOnce(firstRead.promise)
    const wrapper = await mountPage()
    const buttons = wrapper.findAll('[data-testid="notification-open"]')
    await itemAt(buttons, 0).trigger('click')
    await itemAt(buttons, 1).trigger('click')
    await flushPromises()
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/student/practice')

    firstRead.resolve(markRead(1))
    await flushPromises()
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/student/practice')
  })

  it('marks all as read at once, tells the bell and undoes exactly the notifications it marked', async () => {
    stored = [notification(1), notification(2, { status: 'READ' }), notification(3)]
    const wrapper = await mountPage()
    expect(unreadPills(wrapper)).toHaveLength(2)

    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()

    expect(notificationsApi.markAllRead).toHaveBeenCalledTimes(1)
    expect(unreadPills(wrapper)).toHaveLength(0)
    expect(notificationsApi.unreadCount).not.toHaveBeenCalled()
    expect(chip(wrapper, 'unread')).toBe('Unread · 0')
    // Nothing is left to mark.
    expect(wrapper.find('[data-testid="notifications-mark-all"]').exists()).toBe(false)
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.get('span').text()).toBe('All notifications marked as read.')

    await toast.get('.toast-action').trigger('click')
    await flushPromises()

    // Only the two it marked are unread again; the one read before stays read.
    expect(notificationsApi.markUnread).toHaveBeenCalledWith([1, 3])
    expect(rows(wrapper).map((row) => row.text().includes('Unread'))).toEqual([true, false, true])
    expect(notificationsApi.unreadCount).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="notifications-mark-all"]').exists()).toBe(true)
  })

  it.each([false, true])('undoes a large read in bounded batches (last batch fails: %s)', async (fails) => {
    const ids = Array.from({ length: 1001 }, (_, index) => index + 1)
    stored = ids.map((id) => notification(id))
    if (fails) {
      notificationsApi.markUnread
        .mockImplementationOnce(async (batch) => {
          setStatus(batch, 'UNREAD')
          return [...batch]
        })
        .mockRejectedValueOnce(new Error('offline'))
    }
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()

    expect(notificationsApi.markUnread.mock.calls).toEqual([[ids.slice(0, 1000)], [[1001]]])
    expect(chip(wrapper, 'unread')).toBe(fails ? 'Unread · 1,000' : 'Unread · 1,001')
    expect(wrapper.find('.data-notice').exists()).toBe(fails)
  })

  it('offers no Undo when marking all found nothing unread', async () => {
    notificationsApi.markAllRead.mockResolvedValueOnce([])
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast"] span').text()).toBe('All notifications marked as read.')
    expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
  })

  it('stops undoing old notifications when another session opens between batches', async () => {
    stored = notifications(1001)
    const first = deferred<number[]>()
    notificationsApi.markUnread.mockReturnValueOnce(first.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    setAccessToken('another-notification-session')
    first.resolve([])
    await flushPromises()
    expect(notificationsApi.markUnread).toHaveBeenCalledTimes(1)
  })

  it.each(['notification-mark-read', 'notifications-mark-all'])(
    'ignores an Undo displayed for another session after %s',
    async (action) => {
      const wrapper = await mountPage()
      await wrapper.get(`[data-testid="${action}"]`).trigger('click')
      await flushPromises()
      setAccessToken(`another-session-after-${action}`)
      await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
      await flushPromises()
      expect(notificationsApi.markUnread).not.toHaveBeenCalled()
    },
  )

  it('refreshes the bell and list when marking all as read fails', async () => {
    notificationsApi.markAllRead.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()
    stored = [notification(3), ...stored]

    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('.data-notice').text()).toContain(
      'Could not confirm that all notifications were marked as read.',
    )
    expect(unreadPills(wrapper)).toHaveLength(2)
    // The list brings the count of the bell along: it needs no request of its own.
    expect(chip(wrapper, 'unread')).toBe('Unread · 2')
    expect(notificationsApi.unreadCount).not.toHaveBeenCalled()
  })

  it.each(['notification-mark-read', 'notifications-mark-all'])(
    'shows confirmed server state after %s loses its response',
    async (action) => {
      const request = action === 'notification-mark-read' ? notificationsApi.markAsRead : notificationsApi.markAllRead
      request.mockImplementationOnce(async () => {
        setStatus([1], 'READ')
        throw new Error('offline')
      })
      const wrapper = await mountPage()
      await wrapper.get(`[data-testid="${action}"]`).trigger('click')
      await flushPromises()

      expect(unreadPills(wrapper)).toHaveLength(0)
      expect(wrapper.find('.data-notice').exists()).toBe(false)
      expect(wrapper.find('.toast-action').exists()).toBe(false)
      expect(chip(wrapper, 'unread')).toBe('Unread · 0')
    },
  )

  it('shows Mark all as read only while something is unread, and not on the Read filter', async () => {
    const wrapper = await mountPage()
    expect(wrapper.find('[data-testid="notifications-mark-all"]').exists()).toBe(true)

    await wrapper.get('[data-testid="notifications-filter-read"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="notifications-mark-all"]').exists()).toBe(false)

    stored = [notification(1, { status: 'READ' })]
    const allRead = await mountPage()
    expect(allRead.find('[data-testid="notifications-mark-all"]').exists()).toBe(false)
  })

  it.each([
    ['unread', 'READ', 'You’re all caught up', 'No unread notifications. Earlier ones are under All and Read.'],
    ['read', 'UNREAD', 'Nothing read yet', 'Notifications you have read appear here.'],
  ] as const)('explains the empty %s filter and offers the way home', async (filter, status, title, message) => {
    stored = [notification(1, { status })]
    const wrapper = await mountPage()

    await wrapper.get(`[data-testid="notifications-filter-${filter}"]`).trigger('click')
    await flushPromises()

    const empty = wrapper.get('[data-testid="notifications-filter-empty"]')
    expect(empty.get('h3').text()).toBe(title)
    expect(empty.text()).toContain(message)
    const home = empty.get('[data-testid="notifications-start-page"]')
    expect(home.text()).toBe('Go to Home')
    expect(home.attributes('href')).toBe('/student/home')
    expect(home.classes()).toEqual(['btn', 'btn-secondary'])
    // The filters stay, so the learner can switch back.
    expect(wrapper.find('[data-testid="notifications-filter-all"]').exists()).toBe(true)
    await home.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/home')
  })

  it('shows one empty card with the way home when nothing has arrived yet', async () => {
    stored = []
    const wrapper = await mountPage()

    expect(wrapper.get('h2').text()).toBe('No notifications yet')
    expect(wrapper.text()).toContain('new practice sets, rank-ups, class updates and reminders')
    // The way out of an empty page is not a main action.
    const home = wrapper.get('[data-testid="notifications-start-page"]')
    expect(home.text()).toBe('Go to Home')
    expect(home.attributes('href')).toBe('/student/home')
    expect(home.classes()).toEqual(['btn', 'btn-secondary'])
    expect(wrapper.find('.btn-primary').exists()).toBe(false)
    expect(wrapper.find('[data-testid="notifications-mark-all"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="notifications-filter-all"]').exists()).toBe(false)
  })

  it('sends an admin with no notifications to the dashboard', async () => {
    auth.activeRole = 'ADMIN'
    stored = []
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('AI reports and support requests')
    const dashboard = wrapper.get('[data-testid="notifications-start-page"]')
    expect(dashboard.text()).toBe('Go to Dashboard')
    expect(dashboard.attributes('href')).toBe('/admin/dashboard')
  })

  it('paginates and steps back cleanly without flashing empty-state copy when a later page empties', async () => {
    stored = notifications(21)
    const wrapper = await mountPage()
    expect(rows(wrapper)).toHaveLength(20)

    // Go to page 2 (1 item), then simulate that item disappearing while loading page 2 again.
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    expect(notificationsApi.page).toHaveBeenLastCalledWith({ page: 1, size: 20 })
    expect(rows(wrapper)).toHaveLength(1)

    stored = stored.slice(0, 20)
    const stepBackLoad = deferred<NotificationPageResponse>()
    notificationsApi.page.mockResolvedValueOnce(feedPage([], 1, 20, 20)).mockReturnValueOnce(stepBackLoad.promise)

    // Reloading page 1 gets empty items and triggers step-back to page 0: loading state shows, not empty copy.
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()
    expect(notificationsApi.page).toHaveBeenLastCalledWith({ page: 0, size: 20 })
    expect(rows(wrapper)).toHaveLength(0)
    expect(wrapper.get('.state-panel').text()).toContain('Loading notifications')
    expect(wrapper.find('[data-testid="notifications-filter-empty"]').exists()).toBe(false)

    stepBackLoad.resolve(feedPage(stored.slice(0, 20), 0, 20, 20))
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(20)
  })

  it('passes over nothing on Unread after some rows of the page were read', async () => {
    stored = notifications(45)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    for (const index of [0, 1]) {
      await row(wrapper, index).get('[data-testid="notification-mark-read"]').trigger('click')
      await flushPromises()
    }
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    // 21 and 22 moved up to this page when 1 and 2 left the unread list.
    expect(rows(wrapper).at(-1)!.text()).toContain('Daily goal reached 22')
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    expect(row(wrapper, 0).text()).toContain('Daily goal reached 23')
  })

  it('keeps the first unseen row when Next is pressed before a read finishes on Unread', async () => {
    stored = notifications(45)
    const read = deferred<NotificationReadResult>()
    notificationsApi.markAsRead.mockReturnValueOnce(read.promise)
    const wrapper = await mountPage(undefined, '?status=UNREAD')
    await row(wrapper, 0).get('[data-testid="notification-mark-read"]').trigger('click')
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    read.resolve(markRead(1))
    await flushPromises()

    expect(rows(wrapper).at(-1)!.text()).toContain('Daily goal reached 21')
    expect(router.currentRoute.value.query.page).toBeUndefined()
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    expect(row(wrapper, 0).text()).toContain('Daily goal reached 22')
  })

  it('shows a retryable error state when loading notifications fails', async () => {
    notificationsApi.page.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()

    expect(notificationsApi.unreadCount).toHaveBeenCalledOnce()
    expect(wrapper.get('.state-panel').text()).toContain('We couldn’t load your notifications')
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()

    expect(rows(wrapper)).toHaveLength(2)
  })

  it('lets a notice go that was taken back while it was on screen', async () => {
    const wrapper = await mountPage()
    notificationsApi.markAsRead.mockImplementationOnce(async () => {
      // Another admin answered the request: nobody needs the notice any more.
      stored = stored.filter((row) => row.id !== 1)
      throw apiStatusError(404, 'Notification was not found.')
    })
    await row(wrapper, 0).get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Notification was not found.')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('shows an error notice and clears busy state when marking one notification as read fails', async () => {
    notificationsApi.markAsRead.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()

    const button = wrapper.get<HTMLButtonElement>('[data-testid="notification-mark-read"]')
    await button.trigger('click')
    await flushPromises()

    expect(wrapper.get('.data-notice').text()).toContain('Could not confirm that this notification was marked as read.')
    expect(button.element.disabled).toBe(false)
    expect(unreadPills(wrapper)).toHaveLength(1)
  })

  it('hides Open when a notification carries an external or unknown targetPath', async () => {
    stored = [
      notification(1, { targetPath: 'https://evil.example/phish' }),
      notification(2, { targetPath: '/unknown/route' }),
    ]
    const wrapper = await mountPage()

    expect(wrapper.findAll('[data-testid="notification-open"]')).toHaveLength(0)
  })

  it('resets to page 0 before reloading when Mark all as read is clicked from page 2 of Unread', async () => {
    stored = notifications(21)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    await nextPage(wrapper).trigger('click')
    await flushPromises()
    expect(notificationsApi.page).toHaveBeenLastCalledWith({ status: 'UNREAD', page: 1, size: 20 })

    notificationsApi.page.mockClear()
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    await flushPromises()

    expect(notificationsApi.page).toHaveBeenCalledExactlyOnceWith({ status: 'UNREAD', page: 0, size: 20 })
    expect(wrapper.get('[data-testid="notifications-filter-empty"]').text()).toContain('You’re all caught up')
  })

  it('keeps the account total when a read in another tab moves a notification between filters', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-read"]').trigger('click')
    await flushPromises()
    setStatus([1], 'READ')
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()

    expect(chip(wrapper, 'unread')).toBe('Unread · 0')
    expect(chip(wrapper, 'read')).toBe('Read · 2')
    expect(chip(wrapper, 'all')).toBe('All · 2')
  })

  it('keeps filter counts consistent when new unread notifications arrive while viewing another filter', async () => {
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="notifications-filter-read"]').trigger('click')
    await flushPromises()
    expect(chip(wrapper, 'all')).toBe('All · 2')
    expect(chip(wrapper, 'read')).toBe('Read · 1')

    // Three new unread notifications arrive while viewing Read (server now has 5 total: 4 unread, 1 read).
    stored = [...stored, notification(3), notification(4), notification(5)]
    await wrapper.get('[data-testid="notifications-filter-unread"]').trigger('click')
    await flushPromises()
    expect(chip(wrapper, 'unread')).toBe('Unread · 4')
    expect(chip(wrapper, 'all')).toBe('All · 5')
    expect(chip(wrapper, 'read')).toBe('Read · 1')

    // Marking one notification read leaves 5 total: 3 unread and 2 read.
    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()
    expect(chip(wrapper, 'unread')).toBe('Unread · 3')
    expect(chip(wrapper, 'all')).toBe('All · 5')
    expect(chip(wrapper, 'read')).toBe('Read · 2')
  })

  it('re-translates action error notices on locale switch and catches failed open navigation', async () => {
    const wrapper = await mountPage()
    vi.mocked(router.push).mockRejectedValueOnce(new Error('chunk failed'))

    await wrapper.get('[data-testid="notification-open"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('.data-notice').text()).toContain('Something went wrong')
    i18n.global.locale.value = 'ms'
    await nextTick()
    expect(wrapper.get('.data-notice').text()).not.toContain('Something went wrong')
  })
})
