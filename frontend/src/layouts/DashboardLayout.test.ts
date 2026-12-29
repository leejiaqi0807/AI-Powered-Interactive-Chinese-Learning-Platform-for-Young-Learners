import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const mocks = vi.hoisted(() => ({
  me: vi.fn<typeof authApi.me>(),
  rewards: vi.fn<typeof xpApi.rewards>(),
  unreadCount: vi.fn<typeof notificationsApi.unreadCount>(),
  notificationPage: vi.fn<typeof notificationsApi.page>(),
  markAsRead: vi.fn<typeof notificationsApi.markAsRead>(),
  navCounts: vi.fn<typeof shellApi.navCounts>(),
  health: vi.fn<typeof systemApi.health>(),
  lesson: vi.fn<typeof learnApi.lesson>(),
  checkLesson: vi.fn<typeof learnApi.checkLesson>(),
}))

vi.mock('@/api/services', () => ({
  authApi: { me: mocks.me },
  shellApi: { navCounts: mocks.navCounts },
  notificationsApi: {
    unreadCount: mocks.unreadCount,
    page: mocks.notificationPage,
    markAsRead: mocks.markAsRead,
  },
  systemApi: { health: mocks.health },
}))
vi.mock('@/api/learn', () => ({
  learnApi: { lesson: mocks.lesson, checkLesson: mocks.checkLesson },
  hintApi: { settings: async () => hintSettings({ mode: 'OFF' }) },
  xpApi: { rewards: mocks.rewards },
}))

import type { learnApi, xpApi } from '@/api/learn'
import type { authApi, notificationsApi, shellApi, systemApi } from '@/api/services'
import AdminAiTabs from '@/components/admin/AdminAiTabs.vue'
import { notifyProgressChanged } from '@/composables/dataChanges'
import NotificationsPage from '@/pages/shared/NotificationsPage.vue'
import StudentLessonPlayerPage from '@/pages/student/StudentLessonPlayerPage.vue'
import { useAuthStore } from '@/stores/auth'
import { accountOf, deferred, notification, pageOf } from '@/test/helpers'
import { answerCheck, hintSettings, lessonPlay, rewardSummary } from '@/test/learnFixtures'
import type { HealthStatusResponse, NotificationReadResult, UserRole } from '@/types/api'

import DashboardLayout from './DashboardLayout.vue'

async function mountSignedIn(role: UserRole = 'STUDENT', page = 'home', roles: UserRole[] = [role]) {
  const rootPath = role === 'ADMIN' ? '/admin' : '/student'
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: rootPath,
        component: DashboardLayout,
        meta: { roles: [role] },
        children: [
          { path: 'home', component: { template: '<div />' } },
          {
            path: 'notifications',
            name: role === 'STUDENT' ? 'student-notifications' : 'admin-notifications',
            component: NotificationsPage,
          },
          { path: 'ai', name: 'admin-ai-reports', component: AdminAiTabs },
          { path: 'ai/usage', name: 'admin-ai-usage', component: AdminAiTabs },
          { path: 'ai/settings', name: 'admin-ai-settings', component: AdminAiTabs },
          { path: 'ai/providers', name: 'admin-ai-providers', component: AdminAiTabs },
          { path: 'learn/lessons/:lessonId', component: StudentLessonPlayerPage, meta: { focus: true } },
          // The catch-all resolves the sidebar's other links.
          { path: ':pathMatch(.*)*', component: { template: '<div />' } },
        ],
      },
    ],
  })
  const pinia = createPinia()
  // The account watches profile and resume events for the life of its store, even after the view closes.
  onTestFinished(() => disposePinia(pinia))
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.currentUser = accountOf('Amira Hassan', { roles })
  mocks.me.mockResolvedValue(auth.currentUser)

  await router.push(`${rootPath}/${page}`)
  await router.isReady()
  const wrapper = mount({ template: '<RouterView />' }, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return { router, wrapper }
}

const statusText = (wrapper: Awaited<ReturnType<typeof mountSignedIn>>['wrapper']) =>
  wrapper.get('[data-testid="sidebar-status"]').text()

describe('DashboardLayout', () => {
  beforeEach(() => {
    mocks.rewards.mockResolvedValue(rewardSummary(0, 0))
    mocks.unreadCount.mockResolvedValue({ unreadCount: 0 })
    mocks.navCounts.mockResolvedValue({ mistakes: 2 })
    mocks.health.mockResolvedValue({ status: 'UP', ai: 'AVAILABLE' })
    mocks.lesson.mockResolvedValue(lessonPlay())
  })

  it.each([true, false])(
    'keeps the latest health status when an older success=%s finishes last',
    async (olderSuccess) => {
      const running: HealthStatusResponse = { status: 'UP', ai: 'AVAILABLE' }
      const older = deferred<HealthStatusResponse>()
      mocks.health.mockReturnValueOnce(older.promise)
      if (olderSuccess) mocks.health.mockRejectedValueOnce(new Error('latest request failed'))
      else mocks.health.mockResolvedValueOnce(running)
      const { router, wrapper } = await mountSignedIn('ADMIN')
      expect(statusText(wrapper)).toBe('System status')

      await router.push('/admin/users')
      await flushPromises()
      const expected = olderSuccess ? 'Unavailable' : 'Running'
      expect(statusText(wrapper)).toContain(expected)
      if (olderSuccess) older.resolve(running)
      else older.reject(new Error('offline'))
      await flushPromises()
      expect(statusText(wrapper)).toContain(expected)
      expect(mocks.health).toHaveBeenCalledTimes(2)
    },
  )

  it('re-reads XP and streak after a navigation, so the sidebar stays current', async () => {
    mocks.rewards.mockResolvedValueOnce(rewardSummary(0, 0)).mockResolvedValueOnce(rewardSummary(45, 1))
    const { router, wrapper } = await mountSignedIn()
    expect(statusText(wrapper)).toContain('0 XP · no streak yet')

    await router.push('/student/practice')
    await flushPromises()

    expect(mocks.rewards).toHaveBeenCalledTimes(2)
    expect(mocks.navCounts).toHaveBeenCalledTimes(2)
    expect(statusText(wrapper)).toContain('45 XP · 1-day streak')
  })

  it('shows the learner sidebar, links and rewards to an account that can also open the admin dashboard', async () => {
    mocks.rewards.mockResolvedValue(rewardSummary(45, 1))
    const { wrapper } = await mountSignedIn('STUDENT', 'home', ['ADMIN', 'STUDENT'])
    expect(wrapper.get('[data-testid="sidebar-role"]').text()).toBe('Learner')
    expect(wrapper.get('[data-testid="topbar-account"]').attributes('href')).toBe('/student/account')
    expect(wrapper.get('[data-testid="topbar-notifications"]').attributes('href')).toBe('/student/notifications')
    expect(statusText(wrapper)).toContain('45 XP')
    expect(mocks.health).not.toHaveBeenCalled()
  })

  it('re-reads the bell’s unread count after a navigation and after a reported change, like the sidebar badges', async () => {
    mocks.unreadCount.mockResolvedValueOnce({ unreadCount: 0 }).mockResolvedValue({ unreadCount: 3 })
    const { router, wrapper } = await mountSignedIn()
    const bell = () => wrapper.get('[data-testid="topbar-notifications"]')
    expect(bell().find('.topbar-notification-badge').exists()).toBe(false)

    // A notification arrived meanwhile: the next page shows it on the bell.
    await router.push('/student/practice')
    await flushPromises()
    expect(mocks.unreadCount).toHaveBeenCalledTimes(2)
    expect(bell().get('.topbar-notification-badge').text()).toBe('3')

    notifyProgressChanged()
    await flushPromises()
    expect(mocks.unreadCount).toHaveBeenCalledTimes(3)
  })

  it.each(['notifications', 'notifications/'])('reads the feed again when the bell is clicked on %s', async (page) => {
    mocks.notificationPage.mockResolvedValue({ ...pageOf([]), counts: { read: 0, unread: 0 } })
    const { wrapper } = await mountSignedIn('STUDENT', page)
    const reads = mocks.notificationPage.mock.calls.length
    const bell = wrapper.get('[data-testid="topbar-notifications"]')
    expect(bell.classes()).toContain('is-active')
    expect(bell.attributes('aria-current')).toBe('page')
    await bell.trigger('click')
    await flushPromises()
    expect(mocks.notificationPage).toHaveBeenCalledTimes(reads + 1)
  })

  it('re-reads once when a page reports progress without navigating', async () => {
    mocks.rewards.mockResolvedValueOnce(rewardSummary(20, 0)).mockResolvedValueOnce(rewardSummary(65, 1))
    const { wrapper } = await mountSignedIn()
    expect(mocks.rewards).toHaveBeenCalledTimes(1)

    notifyProgressChanged()
    await flushPromises()

    expect(mocks.rewards).toHaveBeenCalledTimes(2)
    expect(statusText(wrapper)).toContain('65 XP · 1-day streak')
  })

  it('keeps a late count from the previous page from overwriting the feed', async () => {
    const previous = deferred<{ unreadCount: number }>()
    mocks.unreadCount.mockReturnValueOnce(previous.promise)
    mocks.notificationPage.mockResolvedValue({ ...pageOf([]), counts: { read: 0, unread: 0 } })
    const { router, wrapper } = await mountSignedIn('ADMIN')
    await router.push('/admin/notifications')
    await flushPromises()
    previous.resolve({ unreadCount: 9 })
    await flushPromises()
    expect(mocks.unreadCount).toHaveBeenCalledOnce()
    expect(wrapper.find('.topbar-notification-badge').exists()).toBe(false)
    expect(wrapper.text()).toContain('No notifications yet')
  })

  it('updates the reopened feed as well as the bell when an earlier write finishes', async () => {
    const read = deferred<NotificationReadResult>()
    mocks.markAsRead.mockReturnValueOnce(read.promise)
    const notice = notification(1)
    mocks.notificationPage.mockResolvedValue({ ...pageOf([notice]), counts: { read: 0, unread: 1 } })
    const { router, wrapper } = await mountSignedIn('STUDENT', 'notifications')
    const mark = '[data-testid="notification-mark-read"]'
    await wrapper.get(mark).trigger('click')
    await router.push('/student/home')
    await flushPromises()
    await router.push('/student/notifications')
    await flushPromises()
    expect(wrapper.find(mark).exists()).toBe(true)

    mocks.notificationPage.mockResolvedValue({
      ...pageOf([{ ...notice, status: 'READ' }]),
      counts: { read: 1, unread: 0 },
    })
    read.resolve({ ...notice, status: 'READ', changed: true })
    await flushPromises()
    expect(wrapper.find('.topbar-notification-badge').exists()).toBe(false)
    expect(wrapper.find(mark).exists()).toBe(false)
    expect(wrapper.get('[data-testid="notifications-filter-read"]').text()).toContain('1')
    expect(mocks.unreadCount).toHaveBeenCalledOnce()
  })

  it('shares one unread count between the bell and the feed, including after marking a row read', async () => {
    mocks.unreadCount.mockResolvedValue({ unreadCount: 1 })
    mocks.notificationPage.mockResolvedValue({
      ...pageOf([notification(1), notification(2)]),
      counts: { read: 0, unread: 2 },
    })
    mocks.markAsRead.mockResolvedValue({ ...notification(1), status: 'READ', changed: true })
    const { wrapper } = await mountSignedIn('STUDENT', 'notifications')
    const bell = () => wrapper.get('.topbar-notification-badge').text()
    const unread = () => wrapper.get('[data-testid="notifications-filter-unread"]').text().replace(/\s+/g, ' ')
    expect(mocks.unreadCount).not.toHaveBeenCalled()
    expect(bell()).toBe('2')
    expect(unread()).toBe('Unread · 2')

    await wrapper.get('[data-testid="notification-mark-read"]').trigger('click')
    await flushPromises()

    expect(mocks.markAsRead).toHaveBeenCalledWith(1)
    expect(mocks.unreadCount).toHaveBeenCalledOnce()
    expect(bell()).toBe('1')
    expect(unread()).toBe('Unread · 1')
  })

  it.each([true, false])(
    'shares one AI report count and ignores an older response with success=%s',
    async (succeeds) => {
      const older = deferred<{ aiReports: number }>()
      mocks.navCounts.mockReturnValueOnce(older.promise).mockResolvedValueOnce({ aiReports: 2 })
      const { wrapper } = await mountSignedIn('ADMIN', 'ai')
      expect(mocks.navCounts).toHaveBeenCalledTimes(1)

      notifyProgressChanged()
      await flushPromises()
      expect(mocks.navCounts).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.route-tab-count').text()).toBe('2')
      expect(wrapper.get('.sidebar-count').text()).toBe('2')

      if (succeeds) older.resolve({ aiReports: 8 })
      else older.reject(new Error('Old failure'))
      await flushPromises()
      expect(wrapper.get('.route-tab-count').text()).toBe('2')
      expect(wrapper.get('.sidebar-count').text()).toBe('2')
    },
  )

  it('hides the Reports tab count if the latest refresh fails', async () => {
    mocks.navCounts.mockResolvedValueOnce({ aiReports: 8 }).mockRejectedValueOnce(new Error('Unavailable'))
    const { wrapper } = await mountSignedIn('ADMIN', 'ai')
    expect(wrapper.get('.route-tab-count').text()).toBe('8')

    notifyProgressChanged()
    await flushPromises()

    expect(wrapper.find('.route-tab-count').exists()).toBe(false)
    expect(wrapper.get('.sidebar-count').text()).toBe('8')

    const retry = deferred<{ aiReports: number }>()
    mocks.navCounts.mockReturnValueOnce(retry.promise)
    notifyProgressChanged()
    await flushPromises()
    expect(wrapper.find('.route-tab-count').exists()).toBe(false)

    retry.resolve({ aiReports: 2 })
    await flushPromises()
    expect(wrapper.get('.route-tab-count').text()).toBe('2')
    expect(wrapper.get('.sidebar-count').text()).toBe('2')
  })

  it('refreshes the feed and bell together on return from a long absence, skipping brief tab switches', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    mocks.notificationPage.mockResolvedValueOnce({ ...pageOf([]), counts: { read: 0, unread: 0 } }).mockResolvedValue({
      ...pageOf([notification(78, { title: 'Support replied' })]),
      counts: { read: 0, unread: 1 },
    })
    const { wrapper } = await mountSignedIn('STUDENT', 'notifications')
    async function returnAfter(ms: number) {
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.setSystemTime(Date.now() + ms)
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      await flushPromises()
    }
    await returnAfter(5000)
    expect(mocks.notificationPage).toHaveBeenCalledTimes(1)
    expect(mocks.me).not.toHaveBeenCalled()
    mocks.me.mockResolvedValueOnce(accountOf('Amira Tan'))
    await returnAfter(61000)
    expect(mocks.notificationPage).toHaveBeenCalledTimes(2)
    expect(mocks.me).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="topbar-account"] .topbar-user-name').text()).toBe('Amira Tan')
    expect(mocks.unreadCount).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Support replied')
    expect(wrapper.get('.topbar-notification-badge').text()).toBe('1')
  })

  it('updates once after sleeping across the platform year boundary and stops on unmount', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    mocks.rewards
      .mockResolvedValueOnce({ ...rewardSummary(130, 2), nextDayInMillis: 1000 })
      .mockResolvedValue({ ...rewardSummary(130, 0), platformDay: '2027-01-01', nextDayInMillis: 3600000 })
    const { wrapper } = await mountSignedIn()
    await vi.advanceTimersByTimeAsync(65000)
    expect(mocks.rewards).toHaveBeenCalledTimes(1)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pageshow'))
    await flushPromises()
    expect(mocks.rewards).toHaveBeenCalledTimes(2)
    expect(statusText(wrapper)).not.toContain('2-day streak')
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(3600001)
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(mocks.rewards).toHaveBeenCalledTimes(2)
  })

  it.each(['online', 'timer'])('recovers the day clock after the very first summary fails (%s)', async (trigger) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    mocks.rewards
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...rewardSummary(130, 2), nextDayInMillis: 500 })
      .mockResolvedValue({ ...rewardSummary(130, 0), platformDay: '2027-01-01' })
    const { wrapper } = await mountSignedIn()
    await vi.advanceTimersByTimeAsync(59000)
    expect(mocks.rewards).toHaveBeenCalledOnce()
    if (trigger === 'online') window.dispatchEvent(new Event('online'))
    else await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(statusText(wrapper)).toContain('130 XP · 2-day streak')
    expect(mocks.navCounts).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(500)
    expect(mocks.rewards).toHaveBeenCalledTimes(3)
    expect(statusText(wrapper)).not.toContain('2-day streak')
    expect(mocks.navCounts).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])(
    'resumes the reward clock after its deadline passed in a lesson (loaded=%s)',
    async (loaded) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      if (loaded) mocks.rewards.mockResolvedValueOnce({ ...rewardSummary(15, 1), nextDayInMillis: 30_000 })
      else mocks.rewards.mockRejectedValueOnce(new Error('offline'))
      mocks.rewards
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ ...rewardSummary(45, 2), platformDay: '2027-01-01' })
      const { router, wrapper } = await mountSignedIn()
      await router.push('/student/learn/lessons/3')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(65_000)
      expect(mocks.rewards).toHaveBeenCalledOnce()

      await router.push('/student/home')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(59_000)
      expect(mocks.rewards).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1000)
      expect(mocks.rewards).toHaveBeenCalledTimes(3)
      expect(statusText(wrapper)).toContain('45 XP · 2-day streak')
      expect(mocks.navCounts).toHaveBeenCalledTimes(loaded ? 3 : 2)
    },
  )

  it('retries a failed day change on reconnect without waiting a second day', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    mocks.rewards
      .mockResolvedValueOnce({ ...rewardSummary(130, 2), nextDayInMillis: 500 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ...rewardSummary(130, 0), platformDay: '2027-01-01', nextDayInMillis: 3600000 })
    const { wrapper } = await mountSignedIn()
    await vi.advanceTimersByTimeAsync(500)
    expect(mocks.rewards).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(mocks.rewards).toHaveBeenCalledTimes(3)
    expect(statusText(wrapper)).not.toContain('2-day streak')
  })

  it('keeps the last summary when a re-read fails', async () => {
    mocks.rewards.mockResolvedValueOnce(rewardSummary(130, 2)).mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountSignedIn()

    notifyProgressChanged()
    await flushPromises()

    expect(statusText(wrapper)).toContain('130 XP · 2-day streak')
  })

  it('shows a focus-mode task without the sidebar and header', async () => {
    const { router, wrapper } = await mountSignedIn()
    expect(wrapper.find('.sidebar').exists()).toBe(true)

    await router.push('/student/learn/lessons/3')
    await flushPromises()

    expect(wrapper.find('[data-testid="question-stage"]').exists()).toBe(true)
    expect(wrapper.find('.sidebar').exists()).toBe(false)
    expect(wrapper.find('.dashboard-topbar').exists()).toBe(false)
  })

  it('loads sidebar data when leaving a directly opened focus-mode task', async () => {
    mocks.rewards.mockResolvedValue(rewardSummary(45, 1))
    const { router, wrapper } = await mountSignedIn('STUDENT', 'learn/lessons/3')
    expect(mocks.rewards).not.toHaveBeenCalled()
    expect(mocks.navCounts).not.toHaveBeenCalled()

    await router.push('/student/home')
    await flushPromises()

    expect(mocks.rewards).toHaveBeenCalledTimes(1)
    expect(mocks.navCounts).toHaveBeenCalledTimes(1)
    expect(statusText(wrapper)).toContain('45 XP · 1-day streak')
  })

  it('opens another lesson with fresh questions and ignores the previous lesson verdict', async () => {
    const verdict = deferred<ReturnType<typeof answerCheck>>()
    mocks.checkLesson.mockReturnValueOnce(verdict.promise)
    const { router, wrapper } = await mountSignedIn()
    await router.push('/student/learn/lessons/13')
    await flushPromises()
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="check"]').trigger('click')
    expect(mocks.checkLesson).toHaveBeenCalledWith(13, { questionId: 101, answer: 'name' }, expect.any(String))

    mocks.lesson.mockResolvedValue(lessonPlay({ title: 'Another lesson' }))
    await router.push('/student/learn/lessons/14')
    await flushPromises()
    expect(mocks.lesson).toHaveBeenLastCalledWith(14)
    expect(wrapper.text()).toContain('Another lesson')
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('false')
    verdict.resolve(answerCheck())
    await flushPromises()
    expect(wrapper.find('[data-testid="continue"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="check"]').attributes('disabled')).toBeDefined()
  })

  it.each(['13', '013/'])('keeps the current answer at another URL for the same lesson (%s)', async (id) => {
    const { router, wrapper } = await mountSignedIn()
    await router.push('/student/learn/lessons/13')
    await flushPromises()
    await wrapper.get('[data-testid="option-0"]').trigger('click')

    await router.push(`/student/learn/lessons/${id}?from=path#question`)
    await flushPromises()
    expect(mocks.lesson).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
  })

  it('opens the navigation drawer on compact screens and docks it when the viewport widens', async () => {
    const compactWindow = Object.assign(new EventTarget(), { matches: true })
    const { matchMedia } = window
    vi.stubGlobal('matchMedia', (query: string) => (query.includes('width') ? compactWindow : matchMedia(query)))

    const { wrapper } = await mountSignedIn()
    expect(wrapper.find('.sidebar-docked').exists()).toBe(true)

    const drawer = () => document.querySelector('[role="dialog"] .sidebar')
    await wrapper.get('.navigation-toggle').trigger('click')
    await flushPromises()
    expect(drawer()).not.toBeNull()
    expect(wrapper.find('.sidebar-docked').exists()).toBe(false)

    compactWindow.matches = false
    compactWindow.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(drawer()).toBeNull()
    expect(wrapper.find('.sidebar-docked').exists()).toBe(true)
  })
})
