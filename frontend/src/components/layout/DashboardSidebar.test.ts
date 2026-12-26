import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { useAuthStore } from '@/stores/auth'
import { accountOf } from '@/test/helpers'
import { testRouter } from '@/test/routes'
import type { HealthStatusResponse, NavCounts, RewardSummaryResponse, UserRole } from '@/types/api'

import DashboardSidebar from './DashboardSidebar.vue'

interface MountOptions {
  rewardSummary?: RewardSummaryResponse | null
  navCounts?: NavCounts
  health?: HealthStatusResponse | null
}

async function mountAt(path: string, role: UserRole, options: MountOptions = {}) {
  const router = await testRouter(path)
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.currentUser = accountOf('Amira Hassan', { roles: [role] })
  return mount(DashboardSidebar, {
    props: { rewardSummary: options.rewardSummary ?? null, navCounts: options.navCounts ?? {}, health: options.health },
    global: { plugins: [pinia, router] },
  })
}

function summary(totalPoints: number, currentStreak: number): RewardSummaryResponse {
  return { totalPoints, currentStreak, bestStreak: 0, platformDay: '2026-12-31', nextDayInMillis: 3_600_000 }
}

function activeLinks(wrapper: Awaited<ReturnType<typeof mountAt>>): string[] {
  return wrapper.findAll('a.sidebar-link.is-active').map((link) => link.attributes('href') ?? '')
}

describe('DashboardSidebar navigation', () => {
  it('shows the learner sections, names the role and highlights the section of a nested page', async () => {
    const wrapper = await mountAt('/student/classes/7/lessons/3', 'STUDENT')
    expect(wrapper.findAll('a.sidebar-link').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Home', '/student/home'],
      ['Learn', '/student/learn'],
      ['Practice', '/student/practice'],
      ['AI Helper', '/student/ai'],
      ['Classes', '/student/classes'],
      ['Progress', '/student/progress'],
      ['Support', '/student/support'],
    ])
    expect(activeLinks(wrapper)).toEqual(['/student/classes'])
    expect(wrapper.get('[data-testid="sidebar-role"]').text()).toBe('Learner')
  })

  it('names the role in the interface language', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT')
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="sidebar-role"]').text()).toBe('学习者')
    i18n.global.locale.value = 'ms'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="sidebar-role"]').text()).toBe('Pelajar')
  })

  it('shows badge counts from the nav-count response', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT', { navCounts: { mistakes: 6 } })
    expect(wrapper.get('a[href="/student/practice"] .sidebar-count').text()).toBe('6')
    expect(wrapper.findAll('.sidebar-count')).toHaveLength(1)
  })

  it('caps every badge at 99+ and keeps the exact count for assistive technology', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT', { navCounts: { mistakes: 120 } })
    const link = wrapper.get('a[href="/student/practice"]')
    const badge = link.get('.sidebar-count')
    expect(badge.text()).toBe('99+')
    expect(badge.attributes('aria-hidden')).toBe('true')
    expect(link.attributes('aria-label')).toBe('Practice, 120 waiting')
    expect(link.attributes('title')).toBe('Practice, 120 waiting')
  })

  it('shows the admin sections with their waiting counts', async () => {
    const wrapper = await mountAt('/admin/support', 'ADMIN', { navCounts: { aiReports: 2, supportOpen: 3 } })
    expect(wrapper.get('[data-testid="sidebar-role"]').text()).toBe('Admin')
    expect(activeLinks(wrapper)).toEqual(['/admin/support'])
    expect(wrapper.get('a[href="/admin/ai"] .sidebar-count').text()).toBe('2')
    expect(wrapper.get('a[href="/admin/support"] .sidebar-count').text()).toBe('3')
  })
})

describe('DashboardSidebar learner status card', () => {
  it('shows the rank title, XP and streak, and fills the bar towards the next rank', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT', { rewardSummary: summary(290, 7) })
    const card = wrapper.get('[data-testid="sidebar-status"]')
    expect(card.get('.sidebar-status-title').text()).toBe('Rank 3 · Regular')
    expect(card.get('.sidebar-status-tile').text()).toBe('3')
    expect(card.text()).toContain('290 XP · 7-day streak')
    expect(card.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('90')
    expect(card.attributes('href')).toBe('/student/progress')
  })

  it('shows a new learner as Rank 1 · Starter with no streak yet', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT', { rewardSummary: summary(0, 0) })
    const card = wrapper.get('[data-testid="sidebar-status"]')
    expect(card.get('.sidebar-status-title').text()).toBe('Rank 1 · Starter')
    expect(card.text()).toContain('0 XP · no streak yet')
  })

  it('shows the XP alone until the reward summary is read', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT')
    expect(wrapper.get('.sidebar-status-meta').text()).toBe('0 XP')
  })

  it('does not deny a streak that ended', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT', { rewardSummary: { ...summary(290, 0), bestStreak: 12 } })
    expect(wrapper.get('[data-testid="sidebar-status"]').text()).toContain('290 XP · no current streak')
  })

  it('moves to Rank 4 · Committed at 300 XP', async () => {
    const wrapper = await mountAt('/student/home', 'STUDENT', { rewardSummary: summary(300, 8) })
    expect(wrapper.get('.sidebar-status-title').text()).toBe('Rank 4 · Committed')
    expect(wrapper.get('[data-testid="sidebar-status"]').text()).toContain('300 XP · 8-day streak')
  })
})

describe('DashboardSidebar admin status card', () => {
  it.each<[HealthStatusResponse | null, string, string]>([
    [{ status: 'UP', ai: 'AVAILABLE' }, 'Running', 'success'],
    [{ status: 'UP', ai: 'UNAVAILABLE' }, 'Running without AI', 'warning'],
    [{ status: 'DOWN', ai: 'AVAILABLE' }, 'Unavailable', 'warning'],
    [null, 'Unavailable', 'warning'],
  ])('reads the health check %j as %s', async (health, label, tone) => {
    const wrapper = await mountAt('/admin/dashboard', 'ADMIN', { health })
    const card = wrapper.get('[data-testid="sidebar-status"]')
    expect(card.text()).toContain('System status')
    const pill = card.get('.status-pill')
    expect(pill.text()).toBe(label)
    expect(pill.classes()).toContain(tone)
  })

  it('shows no badge until the first health check has answered', async () => {
    const wrapper = await mountAt('/admin/dashboard', 'ADMIN')
    expect(wrapper.get('[data-testid="sidebar-status"]').text()).toContain('System status')
    expect(wrapper.find('[data-testid="sidebar-status"] .status-pill').exists()).toBe(false)
  })
})
