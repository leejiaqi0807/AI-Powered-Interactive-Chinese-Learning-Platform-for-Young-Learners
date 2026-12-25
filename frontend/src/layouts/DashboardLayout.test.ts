import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const mocks = vi.hoisted(() => ({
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
import type { notificationsApi, shellApi, systemApi } from '@/api/services'
import AdminAiTabs from '@/components/admin/AdminAiTabs.vue'
import { notifyProgressChanged } from '@/composables/useProgressRefresh'
import NotificationsPage from '@/pages/shared/NotificationsPage.vue'
import StudentLessonPlayerPage from '@/pages/student/StudentLessonPlayerPage.vue'
import { useAuthStore } from '@/stores/auth'
import { deferred, pageOf } from '@/test/helpers'
import { answerCheck, hintSettings, lessonPlay } from '@/test/learnFixtures'
import type {
  HealthStatusResponse,
  NotificationReadResult,
  NotificationResponse,
  RewardSummaryResponse,
  UserRole,
} from '@/types/api'

import DashboardLayout from './DashboardLayout.vue'

function summary(totalPoints: number, currentStreak: number): RewardSummaryResponse {
  return { totalPoints, currentStreak }
}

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
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.currentUser = { id: 7, fullName: 'Amira Hassan', email: 'amira@example.com', roles }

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
    Object.values(mocks).forEach((fn) => fn.mockReset())
    mocks.rewards.mockResolvedValue(summary(0, 0))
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
    mocks.rewards.mockResolvedValueOnce(summary(0, 0)).mockResolvedValueOnce(summary(45, 1))
    const { router, wrapper } = await mountSignedIn()
    expect(statusText(wrapper)).toContain('0 XP · no streak yet')

    await router.push('/student/practice')
    await flushPromises()

    expect(mocks.rewards).toHaveBeenCalledTimes(2)
    expect(mocks.navCounts).toHaveBeenCalledTimes(2)
    expect(statusText(wrapper)).toContain('45 XP · 1-day streak')
  })

  it('shows the learner sidebar, links and rewards to an account that can also open the admin dashboard', async () => {
    mocks.rewards.mockResolvedValue(summary(45, 1))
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
    mocks.rewards.mockResolvedValueOnce(summary(20, 0)).mockResolvedValueOnce(summary(65, 1))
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
    const notice: NotificationResponse = {
      id: 1,
      title: 'New lesson',
      message: 'Your lesson is ready.',
      type: 'LESSON_UPDATED',
      status: 'UNREAD',
      targetPath: null,
      createdAt: '2026-05-18T15:30:00',
    }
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
    const notices: NotificationResponse[] = [1, 2].map((id) => ({
      id,
      title: `Notice ${id}`,
      message: 'Your practice is ready.',
      type: 'DAILY_GOAL',
      status: 'UNREAD',
      targetPath: null,
      createdAt: '2026-05-18T15:30:00',
    }))
    mocks.notificationPage.mockResolvedValue({ ...pageOf(notices), counts: { read: 0, unread: 2 } })
    mocks.markAsRead.mockResolvedValue({ ...notices[0]!, status: 'READ', changed: true })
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
    try {
      mocks.notificationPage
        .mockResolvedValueOnce({ ...pageOf([]), counts: { read: 0, unread: 0 } })
        .mockResolvedValue({
          ...pageOf([
            {
              id: 78,
              title: 'Support replied',
              message: 'Read it now',
              type: 'SUPPORT_REQUEST',
              status: 'UNREAD',
              targetPath: null,
              createdAt: new Date().toISOString(),
            },
          ]),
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
      await returnAfter(61000)
      expect(mocks.notificationPage).toHaveBeenCalledTimes(2)
      expect(mocks.unreadCount).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain('Support replied')
      expect(wrapper.get('.topbar-notification-badge').text()).toBe('1')
      wrapper.unmount()
    } finally {
      hidden.mockRestore()
      vi.useRealTimers()
    }
  })

  it('updates once after sleeping across the platform year boundary and stops on unmount', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    try {
      mocks.rewards
        .mockResolvedValueOnce({ ...summary(130, 2), platformDay: '2026-12-31', nextDayInMillis: 1000 })
        .mockResolvedValue({ ...summary(130, 0), platformDay: '2027-01-01', nextDayInMillis: 3600000 })
      const { wrapper } = await mountSignedIn()
      await vi.advanceTimersByTimeAsync(65000)
      expect(mocks.rewards).toHaveBeenCalledTimes(1)
      visibility.mockReturnValue(false)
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
    } finally {
      visibility.mockRestore()
      vi.useRealTimers()
    }
  })

  it('retries a failed day change on reconnect without waiting a second day', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
      mocks.rewards
        .mockResolvedValueOnce({ ...summary(130, 2), platformDay: '2026-12-31', nextDayInMillis: 500 })
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ ...summary(130, 0), platformDay: '2027-01-01', nextDayInMillis: 3600000 })
      const { wrapper } = await mountSignedIn()
      await vi.advanceTimersByTimeAsync(500)
      expect(mocks.rewards).toHaveBeenCalledTimes(2)
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(mocks.rewards).toHaveBeenCalledTimes(3)
      expect(statusText(wrapper)).not.toContain('2-day streak')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the last summary when a re-read fails', async () => {
    mocks.rewards.mockResolvedValueOnce(summary(130, 2)).mockRejectedValueOnce(new Error('offline'))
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
    mocks.rewards.mockResolvedValue(summary(45, 1))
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

  it('keeps the current answer when only a query or hash changes', async () => {
    const { router, wrapper } = await mountSignedIn()
    await router.push('/student/learn/lessons/13')
    await flushPromises()
    await wrapper.get('[data-testid="option-0"]').trigger('click')

    await router.push('/student/learn/lessons/13?from=path#question')
    await flushPromises()
    expect(mocks.lesson).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
  })

  it('opens the navigation drawer on compact screens and docks it when the viewport widens', async () => {
    let matches = true
    const listeners = new Set<() => void>()
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        get matches() {
          return matches
        },
        addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
      }),
    )

    const { wrapper } = await mountSignedIn()
    expect(wrapper.find('.sidebar-docked').exists()).toBe(true)

    await wrapper.get('.navigation-toggle').trigger('click')
    await flushPromises()
    expect(wrapper.find('.sidebar-docked').exists()).toBe(false)

    matches = false
    listeners.forEach((listener) => listener())
    await flushPromises()
    expect(wrapper.find('.sidebar-docked').exists()).toBe(true)
  })
})
