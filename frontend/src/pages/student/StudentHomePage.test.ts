import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { xpApi } from '@/api/learn'
import type { accountOpsApi } from '@/api/ops'
import type { planApi } from '@/api/plan'
import type { publicApi } from '@/api/services'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, deferred, publicSettings } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import { today } from '@/test/learnFixtures'
import { homeView, planSummary } from '@/test/planFixtures'
import type { HomeView } from '@/types/plan'

const api = vi.hoisted(() => ({
  home: vi.fn<typeof planApi.home>(),
  resend: vi.fn<typeof accountOpsApi.resendEmailConfirmation>(),
  setDailyGoal: vi.fn<typeof xpApi.setDailyGoal>(),
  platformSettings: vi.fn<typeof publicApi.platformSettings>(),
}))

vi.mock('@/api/plan', () => ({
  planApi: { home: api.home },
}))
vi.mock('@/api/ops', () => ({
  accountOpsApi: { resendEmailConfirmation: api.resend },
}))
vi.mock('@/api/learn', () => ({
  xpApi: { setDailyGoal: api.setDailyGoal },
}))
vi.mock('@/api/services', () => ({
  publicApi: { platformSettings: api.platformSettings },
}))

import StudentHomePage from './StudentHomePage.vue'

function mountPage() {
  return mountAtRoute(StudentHomePage, '/student/home')
}

/** The first day: no XP yet. */
const FIRST_DAY = today({ todayXp: 0, mistakesWaiting: 0, dailyGoalXp: 20 })

describe('StudentHomePage', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    api.home.mockResolvedValue(homeView())
    api.platformSettings.mockResolvedValue(publicSettings({ aiProviders: ['openai'] }))
  })

  it.each([
    [false, 'The path is being prepared'],
    [true, 'You finished the Learn path!'],
  ] as const)('distinguishes an empty catalogue from a completed path (%s)', async (hasPublishedLessons, title) => {
    api.home.mockResolvedValue(homeView({ next: null, hasPublishedLessons }))
    const { wrapper } = await mountPage()
    const tile = wrapper.get('[data-testid="home-next"]')
    expect(tile.get('h2').text()).toBe(title)
    expect(tile.get('a').attributes('href')).toBe('/student/practice')
  })

  it('does not tell learners to catch up when the plan has no available lessons', async () => {
    api.home.mockResolvedValue(homeView({ plan: planSummary({ status: 'NO_LESSONS' }) }))
    const { wrapper } = await mountPage()
    expect(wrapper.text()).toContain('No lessons currently in this plan')
    expect(wrapper.find('[data-testid="home-plan-notice"]').exists()).toBe(false)
  })

  it('shows the outline of the page while it loads, with its message for assistive technology', async () => {
    const loading = deferred<HomeView>()
    api.home.mockReturnValueOnce(loading.promise)
    const { wrapper } = await mountPage()
    expect(wrapper.get('[data-testid="home-loading"] [role="status"]').text()).toBe('Loading your Home')
    expect(wrapper.find('[data-testid="home-next"]').exists()).toBe(false)

    loading.resolve(homeView())
    await flushPromises()
    expect(wrapper.find('[data-testid="home-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-next"]').exists()).toBe(true)
  })

  it('keeps an actionable review on Home after the last lesson', async () => {
    api.home.mockResolvedValue(
      homeView({
        next: null,
        hasPublishedLessons: true,
        today: today({ dailyReview: { lessonId: 12, title: 'Tones', xp: 10, dailyLimit: 3 } }),
      }),
    )
    const { wrapper } = await mountPage()
    expect(wrapper.get('[data-testid="home-next"] [data-testid="daily-review"] a').attributes('href')).toBe(
      '/student/learn/lessons/12',
    )
  })

  it('keeps a working Practice entry when no Xiaomei conversation is available', async () => {
    api.home.mockResolvedValue(homeView({ textConversationAvailable: false, today: FIRST_DAY, firstTime: false }))
    const { wrapper } = await mountPage()
    const list = wrapper.get('[data-testid="home-today"]')
    expect(list.text()).not.toContain('Start talking')
    expect(list.findAll('.home-timeline-item')).toHaveLength(1)
    // The set the plan lists for this week; without one, all of Practice.
    expect(list.get('a').attributes('href')).toMatch(/^\/student\/practice\/.*7$/)
    expect(list.text()).toContain('Listening set: At the Café')

    api.home.mockResolvedValue(
      homeView({
        textConversationAvailable: false,
        today: FIRST_DAY,
        firstTime: false,
        plan: planSummary({ practice: null }),
      }),
    )
    const plain = (await mountPage()).wrapper.get('[data-testid="home-today"]')
    expect(plain.get('a').attributes('href')).toBe('/student/practice')
  })

  it('offers the plan’s class on a later day once its unit is done and no joined class is waiting', async () => {
    const view = homeView({ today: today({ mistakesWaiting: 0 }) })
    const optional = view.plan!.optionalClass!
    const rows = async (overrides: Partial<HomeView>) => {
      api.home.mockResolvedValue({ ...view, ...overrides })
      const { wrapper } = await mountPage()
      return wrapper.findAll('[data-testid="home-today"] .home-timeline-item').map((row) => row.text())
    }
    // Best after Unit 3: not while Unit 1 is the next one.
    expect((await rows({})).join()).not.toContain('Travel Mandarin')
    const past = await rows({ next: { ...view.next!, unitNumber: 4 } })
    expect(past).toHaveLength(3)
    expect(past[0]).toMatch(/^Then.*Listening set: At the Café/s)
    expect(past[2]).toMatch(/^Optional.*Travel Mandarin.*View class/s)
    // The checkpoint of a level has the number of its last unit, which is done.
    const checkpoint = { ...view.next!, kind: 'CHECKPOINT' as const, unitNumber: 3 }
    expect((await rows({ next: checkpoint })).join()).toContain('Travel Mandarin')
    expect((await rows({ next: { ...checkpoint, unitNumber: 2 } })).join()).not.toContain('Travel Mandarin')
    // Everything else in the plan is done.
    expect((await rows({ plan: planSummary({ status: 'COMPLETE' }) })).join()).toContain('Travel Mandarin')
    // With the path finished every unit is done.
    expect((await rows({ next: null })).join()).toContain('Travel Mandarin')
    // A class without a unit of its own is due from its week on.
    const byWeek = (weekFrom: number) =>
      rows({ plan: planSummary({ week: 2, optionalClass: { ...optional, bestAfterUnit: null, weekFrom } }) })
    expect((await byWeek(3)).join()).not.toContain('Travel Mandarin')
    expect((await byWeek(2)).join()).toContain('Travel Mandarin')
    // The class they are in comes first, and a plan whose date has passed suggests nothing.
    const joined = { classId: 7, classTitle: 'At school', lessonId: 38, lessonTitle: 'Meeting a classmate' }
    expect((await rows({ next: { ...view.next!, unitNumber: 4 }, nextClass: joined })).join()).not.toContain(
      'Travel Mandarin',
    )
    const over = planSummary({ deadline: '2026-05-01', today: '2026-05-18' })
    expect((await rows({ next: { ...view.next!, unitNumber: 4 }, plan: over })).join()).not.toContain('Travel Mandarin')
  })

  it('names the year of a goal date that is far away', async () => {
    api.home.mockResolvedValue(homeView({ plan: planSummary({ deadline: '2028-05-12' }) }))
    const { wrapper } = await mountPage()
    expect(wrapper.get('[data-testid="home-goal"] .home-strip-title').text()).toBe(
      'Travel to Shanghai · by Fri 12 May 2028',
    )
  })

  it('offers Xiaomei without text replies once the server names a live video deployment', async () => {
    api.home.mockResolvedValue(homeView({ textConversationAvailable: false, today: FIRST_DAY, firstTime: false }))
    api.platformSettings.mockResolvedValue(publicSettings({ liveVideoDeploymentId: 'live-demo' }))
    const { wrapper } = await mountPage()
    expect(wrapper.get('[data-testid="home-today"]').text()).toContain('Talk with Xiaomei')
  })

  it('shows the plan goal as a strip, the next lesson as the main action and the daily goal beside it', async () => {
    const { wrapper } = await mountPage()

    // The h1 is for screen readers: the header bar names the page.
    expect(wrapper.get('h1').text()).toBe('Welcome back, Amira')
    expect(wrapper.get('h1').classes()).toContain('sr-only')
    const goal = wrapper.get('[data-testid="home-goal"]')
    expect(goal.text()).toContain('Travel to Shanghai · by Sat 18 Jul')
    // Each number once: the weeks and the status, no percent beside them.
    expect(goal.get('[data-testid="home-goal-status"]').text()).toBe('Week 2 of 10 · on track')
    expect(goal.text()).not.toContain('%')
    const action = goal.get('[data-testid="home-goal-action"]')
    expect(action.text()).toBe('View my plan')
    expect(action.attributes('href')).toBe('/student/progress/plan')
    expect(wrapper.find('[data-testid="home-plan-notice"]').exists()).toBe(false)

    const next = wrapper.get('[data-testid="home-next"]')
    expect(next.text()).toContain('Next in your plan · Learn · Unit 1 · Say hello')
    expect(next.text()).toContain('Introduce yourself')
    expect(next.get('.home-next-meta').text()).toBe('About 4 minutes · +10 XP')
    expect(next.text()).toContain('You’ll learn: “My name is Xiaomei.”')
    const start = next.get('[data-testid="home-continue"]')
    expect(start.text()).toBe('Start lesson')
    expect(start.attributes('href')).toBe('/student/learn/lessons/103')
    expect(start.classes()).toContain('btn-accent')
    // Numbered steps, never Chinese numerals: a check when done.
    expect(next.findAll('.home-steps li.is-done')).toHaveLength(2)
    expect(next.get('.home-steps li.is-current .home-step').text()).toBe('3')

    const todayPlan = wrapper.get('[data-testid="home-today"]')
    expect(todayPlan.get('h2').text()).toBe('Daily goal')
    expect(todayPlan.text()).toContain('20 / 30 XP')
    expect(todayPlan.text()).toContain('Review 6 items')
    // S3.01: where the review is, about half a minute a mistake, and what it pays.
    expect(todayPlan.text()).toContain('Practice · 3 min · First item cleared each day earns +10 XP')
    expect(todayPlan.text()).toContain('Talk with Xiaomei')
    expect(todayPlan.text()).not.toContain('Live')
    // The next lesson is the big card; the rail does not repeat it, and every row has one small action.
    expect(todayPlan.text()).not.toContain('Introduce yourself')
    expect(todayPlan.findAll('.home-timeline-item').every((row) => row.find('a.btn-secondary.btn-sm').exists())).toBe(
      true,
    )
    expect(todayPlan.findAll('.home-timeline-when').map((when) => when.text())).toEqual(['Then', 'Anytime'])
    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-build"]').exists()).toBe(false)
  })

  it('offers the next joined class lesson alongside the Learn path without promising XP', async () => {
    api.home.mockResolvedValue(
      homeView({
        firstTime: false,
        plan: null,
        setupState: 'SKIPPED',
        today: FIRST_DAY,
        nextClass: { classId: 7, classTitle: 'At school', lessonId: 38, lessonTitle: 'Meeting a classmate' },
      }),
    )
    const { wrapper } = await mountPage()
    const rail = wrapper.get('[data-testid="home-today"]')
    expect(rail.text()).toContain('Meeting a classmate')
    expect(rail.text()).toContain('Class · At school · no XP')
    expect(rail.get('a[href="/student/classes/7/lessons/38"]').text()).toBe('Open lesson')
    expect(wrapper.find('[data-testid="home-week"]').exists()).toBe(false)
  })

  it('puts the class first once the plan has only class lessons left', async () => {
    const view = homeView({
      nextClass: { classId: 7, classTitle: 'At school', lessonId: 38, lessonTitle: 'Meeting a classmate' },
    })
    const rows = async (inPlan: boolean) => {
      api.home.mockResolvedValue({ ...view, next: { ...view.next!, inPlan } })
      const { wrapper } = await mountPage()
      return wrapper.findAll('[data-testid="home-today"] .home-timeline-item').map((row) => row.text())
    }
    const usual = await rows(true)
    expect(usual[0]).toMatch(/^Then.*Review 6 items/s)
    expect(usual[1]).toMatch(/^Later.*Meeting a classmate/s)
    const classOnly = await rows(false)
    expect(classOnly[0]).toMatch(/^Then.*Meeting a classmate/s)
    expect(classOnly[1]).toMatch(/^Later.*Review 6 items/s)
  })

  it('names only the mistakes included in the review opened from Home', async () => {
    api.home.mockResolvedValue(homeView({ today: today({ mistakesWaiting: 26 }) }))
    const { wrapper } = await mountPage()
    const review = wrapper.get('[data-testid="home-today"] .home-timeline-item')
    expect(review.text()).toContain('Review 20 items')
    expect(review.text()).toContain('10 min')
    expect(review.get('a').attributes('href')).toBe('/student/practice/review')
  })

  it('labels the unit’s lessons done, next or not open yet for screen readers', async () => {
    const { wrapper } = await mountPage()

    expect(wrapper.findAll('.home-steps li .sr-only').map((stop) => stop.text())).toEqual([
      'Lesson 1: done',
      'Lesson 2: done',
      'Lesson 3: next',
      'Lesson 4: not open yet',
    ])
    expect(wrapper.get('.home-steps li.is-current').attributes('aria-current')).toBe('step')
  })

  it('distinguishes another available lesson from a locked lesson after a path edit', async () => {
    const next = homeView().next!
    const stops = next.stops.map((stop) =>
      stop.position === 1 ? { ...stop, state: 'AVAILABLE' as const, current: true } : { ...stop, current: false },
    )
    api.home.mockResolvedValue(homeView({ next: { ...next, lessonId: stops[0]!.id, stops } }))
    const { wrapper } = await mountPage()
    expect(wrapper.findAll('.home-steps li .sr-only').map((stop) => stop.text())).toEqual([
      'Lesson 1: next',
      'Lesson 2: done',
      'Lesson 3: available',
      'Lesson 4: not open yet',
    ])
  })

  it('says a plan behind its week once, in the banner, with the way to adjust it', async () => {
    api.home.mockResolvedValue(homeView({ plan: planSummary({ week: 3, status: 'BEHIND', daysBehind: 2 }) }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="home-goal-status"]').text()).toBe('Week 3 of 10 · behind')
    expect(wrapper.get('[data-testid="home-goal"]').text()).not.toContain('study days')
    expect(wrapper.get('[data-testid="home-plan-notice"]').text()).toBe(
      'You missed your daily goal on 2 days this week. You can review your study days in Progress or move your goal date to Sat 25 Jul.',
    )
    const action = wrapper.get('[data-testid="home-goal-action"]')
    expect(action.text()).toBe('Adjust plan')
    expect(action.attributes('href')).toBe('/student/progress/plan?edit=goal')
    await action.trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe('/student/progress/plan?edit=goal')
  })

  it.each([
    [
      planSummary({ status: 'BEHIND', daysBehind: 1, deadline: null }),
      'You missed your daily goal on 1 day this week. See your study days in Progress.',
    ],
    [
      planSummary({ status: 'BEHIND', daysBehind: 0 }),
      'You’re behind your plan. You can review your study days in Progress or move your goal date to Sat 25 Jul.',
    ],
  ])('words the behind banner from what the plan knows (%#)', async (plan, notice) => {
    api.home.mockResolvedValue(homeView({ plan }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="home-plan-notice"]').text()).toBe(notice)
  })

  it('leads to the plan, not to a new goal, once every lesson is done', async () => {
    const plan = planSummary({ deadline: '2026-05-16', status: 'NO_LESSONS', pathFinished: true })
    api.home.mockResolvedValue(homeView({ plan }))
    const { wrapper } = await mountPage()
    const action = wrapper.get('[data-testid="home-goal-action"]')
    expect(action.text()).toBe('View my plan')
    expect(action.attributes('href')).toBe('/student/progress/plan')
    expect(wrapper.find('[data-testid="home-plan-notice"]').exists()).toBe(false)
  })

  it('ends the plan once its date has passed, and leads to a new goal and on in Learn', async () => {
    api.home.mockResolvedValue(homeView({ plan: planSummary({ deadline: '2026-05-16' }) }))
    const { wrapper } = await mountPage()

    const goal = wrapper.get('[data-testid="home-goal"]')
    expect(goal.text()).toContain('Travel to Shanghai · was due Sat 16 May')
    expect(goal.get('[data-testid="home-goal-status"]').text()).toBe('Plan ended')
    const action = goal.get('[data-testid="home-goal-action"]')
    expect(action.text()).toBe('Set a new goal')
    expect(action.attributes('href')).toBe('/student/progress/plan?edit=goal')
    expect(wrapper.get('[data-testid="home-plan-notice"]').text()).toBe(
      'Your goal date has passed. Pick a new date or a new goal, and your plan picks up from where you are.',
    )
    expect(wrapper.get('[data-testid="home-next"] .page-eyebrow').text()).toBe('Next in Learn · Unit 1 · Say hello')
    expect(wrapper.get('[data-testid="home-today"] h2').text()).toBe('Today')
  })

  it('keeps the plan running on its goal date itself', async () => {
    api.home.mockResolvedValue(homeView({ plan: planSummary({ deadline: '2026-05-18' }) }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="home-goal-status"]').text()).toBe('Week 2 of 10 · on track')
  })

  // The path goes on past the plan's last unit (the plan is finished, or it ends before the path does).
  it.each([
    ['en', 'Next in Learn · Unit 1 · Say hello', 'Next in your plan'],
    ['ms', 'Seterusnya dalam Belajar · Unit 1 · Say hello', 'Seterusnya dalam pelan anda'],
    ['zh-CN', '学习的下一步 · 第 1 单元 · Say hello', '计划的下一步'],
  ] as const)('does not call a lesson past the plan “next in your plan” (%s)', async (lang, shown, notShown) => {
    const view = homeView()
    api.home.mockResolvedValue({ ...view, next: { ...view.next!, inPlan: false } })
    const { wrapper } = await mountPage()
    i18n.global.locale.value = lang
    await flushPromises()

    const next = wrapper.get('[data-testid="home-next"]')
    expect(next.text()).toContain(shown)
    expect(next.text()).not.toContain(notShown)
    // The plan itself is still there, on the strip.
    expect(wrapper.find('[data-testid="home-goal"]').exists()).toBe(true)
  })

  it('shows the goal on the top strip and today’s first steps in the rail on the first day with a plan', async () => {
    api.home.mockResolvedValue(
      homeView({
        firstTime: true,
        today: FIRST_DAY,
        plan: planSummary({ week: 1, totalWeeks: 9, status: 'STARTS_TODAY' }),
      }),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.get('h1').text()).toBe('Welcome to MandarinSpark, Amira')
    // The same strip as any other day (S3.03), and no goal card in the rail.
    const goal = wrapper.get('.home-strip[data-testid="home-goal"]')
    expect(goal.text()).toContain('Travel to Shanghai · by Sat 18 Jul')
    expect(goal.get('[data-testid="home-goal-status"]').text()).toBe('Week 1 of 9 · just started')
    const action = goal.get('[data-testid="home-goal-action"]')
    expect(action.text()).toBe('View my plan')
    expect(action.attributes('href')).toBe('/student/progress/plan')
    expect(wrapper.findAll('[data-testid="home-goal"]')).toHaveLength(1)
    expect(wrapper.get('.home-rail').text()).not.toContain('Your goal')
    const next = wrapper.get('[data-testid="home-next"]')
    expect(next.text()).toContain('First in your plan · Learn · Unit 1')
    expect(next.text()).toContain('Quick review ·')
    expect(next.get('[data-testid="home-continue"]').text()).toBe('Start Unit 1')

    const todayPlan = wrapper.get('[data-testid="home-today"]')
    expect(todayPlan.get('h2').text()).toBe('Daily goal')
    expect(todayPlan.text()).toContain('0 / 20 XP')
    expect(todayPlan.findAll('.home-timeline-when').map((when) => when.text())).toEqual(['Then', 'Anytime', 'Optional'])
    expect(todayPlan.text()).toContain('Listening set: At the Café')
    expect(todayPlan.text()).toContain('Say hi to Xiaomei')
    expect(todayPlan.text()).toContain('Travel Mandarin')
    expect(todayPlan.text()).toContain('Class · best after Unit 3 · no XP')
    const find = todayPlan.findAll('a').at(-1)!
    expect(find.text()).toBe('View class')
    expect(find.attributes('href')).toBe('/student/classes/22')
  })

  it.each([
    [planSummary({ deadline: null, week: 1, totalWeeks: 8 }), 'Travel to Shanghai · no date', 'Week 1 of 8'],
    [
      planSummary({ deadline: '2026-06-01', milestoneDate: '2026-06-01', week: 1, totalWeeks: 2 }),
      'Travel to Shanghai · first milestone by Mon 1 Jun',
      'Week 1 of 2',
    ],
    [planSummary({ week: 1, totalWeeks: 9 }), 'Travel to Shanghai · by Sat 18 Jul', 'Week 1 of 9'],
  ])('names the first week of each kind of plan on the strip (%#)', async (plan, line, week) => {
    api.home.mockResolvedValue(
      homeView({ firstTime: true, today: FIRST_DAY, plan: { ...plan, status: 'STARTS_TODAY' } }),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="home-goal"] .home-strip-title').text()).toBe(line)
    expect(wrapper.get('[data-testid="home-goal-status"]').text()).toBe(`${week} · just started`)
  })

  it.each([
    ['en', '2 lessons · about 19 min left'],
    ['ms', '2 pelajaran · kira-kira 19 minit lagi'],
    ['zh-CN', '共 2 节课，剩余约 19 分钟'],
  ] as const)('uses the remaining unit time on a first visit in %s', async (lang, expected) => {
    const next = homeView().next!
    const stops = [
      { id: next.lessonId, position: 1, state: 'AVAILABLE' as const, current: true },
      { id: next.lessonId + 1, position: 2, state: 'LOCKED' as const, current: false },
    ]
    api.home.mockResolvedValue(
      homeView({
        firstTime: true,
        next: { ...next, stops, minutes: 4, unitMinutesLeft: 19, quickReview: false },
      }),
    )
    i18n.global.locale.value = lang
    const { wrapper } = await mountPage()
    expect(wrapper.get('.home-next-meta').text()).toBe(expected)
  })

  it('starts a first-time learner past the plan from “Start here”, not “First in your plan”', async () => {
    const view = homeView()
    api.home.mockResolvedValue({ ...view, firstTime: true, next: { ...view.next!, inPlan: false } })
    const { wrapper } = await mountPage()

    const next = wrapper.get('[data-testid="home-next"]')
    expect(next.text()).toContain('Start here · Learn · Unit 1')
    expect(next.text()).not.toContain('First in your plan')
  })

  it('offers the plan, the daily goal and a first week without a plan, and confirms the e-mail address', async () => {
    api.home.mockResolvedValue(
      homeView({
        firstTime: true,
        plan: null,
        setupState: 'SKIPPED',
        email: { email: 'new@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true },
        today: FIRST_DAY,
      }),
    )
    api.setDailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
    api.resend.mockResolvedValue({
      email: 'new@example.com',
      confirmed: false,
      deliveryAvailable: true,
      linkOpen: true,
    })
    const { wrapper } = await mountPage()

    const build = wrapper.get('[data-testid="home-build"]')
    expect(build.text()).toContain('Build your learning plan')
    // No duration: the three minutes are the whole setup, not the level check (S3.04).
    expect(build.text()).toContain('Tell us your goal and choose your Mandarin level.')
    expect(build.text()).not.toContain('minutes')
    expect(wrapper.get('[data-testid="home-next"]').text()).toContain('Start here · Learn · Unit 1')
    const week = wrapper.get('[data-testid="home-week"]').text()
    expect(week).toContain('Join a class')
    expect(week).toContain('Classes · from the MandarinSpark team · no XP')
    expect(wrapper.find('[data-testid="home-goal"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-today"]').exists()).toBe(false)

    await wrapper.get('.filter-chips button:nth-child(3)').trigger('click')
    await flushPromises()
    expect(api.setDailyGoal).toHaveBeenCalledWith(30)
    expect(api.home).toHaveBeenCalledTimes(2)

    const banner = wrapper.get('[data-testid="home-email"]')
    expect(banner.text()).toContain('Use the link in your inbox to confirm new@example.com')
    await banner.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()
    expect(api.resend).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain(
      'A new confirmation link was requested for new@example.com.',
    )
  })

  it('shows today without a plan on a later day, next to the offer to build one', async () => {
    api.home.mockResolvedValue(homeView({ plan: null, setupState: 'SKIPPED' }))
    const { wrapper } = await mountPage()

    expect(wrapper.find('[data-testid="home-build"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="home-today"] h2').text()).toBe('Today')
    expect(wrapper.get('[data-testid="home-next"] .page-eyebrow').text()).toBe('Next in Learn · Unit 1 · Say hello')
  })

  it('does not send the learner to an inbox without a working link', async () => {
    const email = { email: 'learner@example.com', confirmed: false, deliveryAvailable: true, linkOpen: false }
    api.home.mockResolvedValue(homeView({ email }))
    api.resend.mockResolvedValueOnce({ ...email, linkOpen: true })
    const { wrapper } = await mountPage()
    const banner = wrapper.get('[data-testid="home-email"]')
    expect(banner.text()).toBe(
      'Your email learner@example.com isn’t confirmed yet. Send a link to confirm it.Send a link',
    )
    await banner.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()
    expect(banner.text()).toBe('Use the link in your inbox to confirm learner@example.com.Send the link again')
  })

  it('shows that confirmation is unavailable if delivery is switched off before a resend', async () => {
    const email = { email: 'learner@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true }
    api.home.mockResolvedValue(homeView({ email }))
    api.resend.mockResolvedValueOnce({ ...email, deliveryAvailable: false })
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="home-email"]').text()).toContain('You can keep learning.')
    expect(wrapper.find('[data-testid="send-again"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('points to the newest confirmation email when the resend response is lost', async () => {
    api.home.mockResolvedValue(
      homeView({ email: { email: 'learner@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true } }),
    )
    api.resend.mockRejectedValueOnce({ request: {} })
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="home-email"] [role="alert"]').text()).toContain(
      'Check your inbox and spam folder before requesting another link. Only the newest link works.',
    )
    expect(api.resend).toHaveBeenCalledTimes(1)
  })

  it('removes the resend prompt when the email was already confirmed in another tab', async () => {
    api.home.mockResolvedValue(
      homeView({ email: { email: 'new@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true } }),
    )
    api.resend.mockRejectedValueOnce(apiStatusError(400, 'Your email address is already confirmed.'))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('retains a confirmed address and the rest of a concurrent home refresh', async () => {
    const email = { email: 'learner@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true }
    const refresh = deferred<HomeView>()
    api.home.mockResolvedValueOnce(homeView({ email })).mockReturnValueOnce(refresh.promise)
    api.resend.mockRejectedValueOnce(apiStatusError(400, 'Your email address is already confirmed.'))
    const { wrapper } = await mountPage()
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)

    refresh.resolve(homeView({ firstName: 'Sue', email, today: today({ todayXp: 36 }) }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toContain('Sue')
    expect(wrapper.get('[data-testid="home-today"]').text()).toContain('36 / 30 XP')
    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)
  })

  it('does not revert a successful resend when an earlier home snapshot arrives last', async () => {
    const email = { email: 'student@example.com', confirmed: false, deliveryAvailable: true, linkOpen: false }
    const refresh = deferred<HomeView>()
    api.home.mockResolvedValueOnce(homeView({ email })).mockReturnValueOnce(refresh.promise)
    api.resend.mockResolvedValue({ ...email, linkOpen: true })
    const { wrapper } = await mountPage()
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()
    refresh.resolve(homeView({ firstName: 'Sue', email }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toContain('Sue')
    expect(wrapper.get('[data-testid="home-email"]').text()).toContain('Use the link in your inbox')
  })

  it('keeps a refreshed confirmation when the older resend reply arrives late', async () => {
    const email = { email: 'student@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true }
    const sent = deferred<typeof email>()
    api.home
      .mockResolvedValueOnce(homeView({ email }))
      .mockResolvedValueOnce(homeView({ email: { ...email, confirmed: true } }))
    api.resend.mockReturnValueOnce(sent.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)
    sent.resolve(email)
    await flushPromises()
    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(email.email)
  })

  it('keeps an in-flight home refresh when the resend completes first', async () => {
    const email = { email: 'student@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true }
    const sent = deferred<typeof email>()
    const refresh = deferred<HomeView>()
    api.home.mockResolvedValueOnce(homeView({ email })).mockReturnValueOnce(refresh.promise)
    api.resend.mockReturnValueOnce(sent.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="send-again"]').trigger('click')
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    sent.resolve(email)
    await flushPromises()
    refresh.resolve(homeView({ firstName: 'Sue', email: { ...email, confirmed: true } }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toContain('Sue')
    expect(wrapper.find('[data-testid="home-email"]').exists()).toBe(false)
  })

  it('does not announce recovery while a newer reconnect request is still pending', async () => {
    const earlier = deferred<HomeView>()
    const latest = deferred<HomeView>()
    const { wrapper } = await mountPage()
    api.home.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(latest.promise)
    for (let i = 0; i < 2; i++) {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
    }
    earlier.resolve(homeView())
    await flushPromises()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    latest.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('allows a learner to restore the displayed goal after an unconfirmed save', async () => {
    api.home.mockResolvedValue(homeView({ firstTime: true, plan: null, setupState: 'SKIPPED', today: FIRST_DAY }))
    api.setDailyGoal.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce({ dailyGoalXp: 20 })
    const { wrapper } = await mountPage()
    const choices = wrapper.get('[data-testid="home-week"]').findAll('.filter-chip')
    await choices[2]!.trigger('click')
    await flushPromises()
    await choices[1]!.trigger('click')
    await flushPromises()
    expect(api.setDailyGoal.mock.calls).toEqual([[30], [20]])
    expect(wrapper.find('[data-testid="home-week"] [role="alert"]').exists()).toBe(false)
  })

  it.each(['saved', 'unknown', 'refused'])(
    'refreshes a reopened Home after a late daily goal response (%s)',
    async (reply) => {
      const pending = deferred<{ dailyGoalXp: number }>()
      api.home.mockResolvedValue(homeView({ firstTime: true, plan: null, setupState: 'SKIPPED', today: FIRST_DAY }))
      api.setDailyGoal.mockReturnValue(pending.promise)
      const first = await mountPage()
      await first.wrapper.get('.filter-chips button:nth-child(3)').trigger('click')
      first.wrapper.unmount()
      const { wrapper } = await mountPage()
      api.home.mockResolvedValue(
        homeView({ firstTime: true, plan: null, setupState: 'SKIPPED', today: { ...FIRST_DAY, dailyGoalXp: 30 } }),
      )
      if (reply === 'saved') pending.resolve({ dailyGoalXp: 30 })
      else pending.reject(reply === 'unknown' ? { request: {} } : { response: { status: 400 } })
      await flushPromises()
      const refreshed = reply !== 'refused'
      expect(wrapper.get('.filter-chips button:nth-child(3)').attributes('aria-pressed')).toBe(String(refreshed))
      expect(api.home).toHaveBeenCalledTimes(refreshed ? 3 : 2)
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    },
  )

  it('shows the confirmed daily goal even if the following Home refresh fails', async () => {
    api.home
      .mockResolvedValueOnce(homeView({ firstTime: true, plan: null, setupState: 'SKIPPED', today: FIRST_DAY }))
      .mockRejectedValueOnce(new Error('offline'))
    api.setDailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
    const { wrapper } = await mountPage()
    const goal = wrapper.get('.filter-chips button:nth-child(3)')
    await goal.trigger('click')
    await flushPromises()

    expect(goal.attributes('aria-pressed')).toBe('true')
  })

  it('says it is offline with a way to try again, and reads today again when the connection returns', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper } = await mountPage()

    const offline = wrapper.get('[data-testid="home-offline"]')
    expect(offline.text()).toContain('You’re offline. Lessons and practice need a connection.')
    expect(offline.attributes('role')).toBeUndefined()
    expect(offline.get('.home-notice-copy').attributes('role')).toBe('status')
    const reloading = deferred<HomeView>()
    api.home.mockReturnValueOnce(reloading.promise)
    const retry = offline.get<HTMLButtonElement>('[data-testid="home-retry"]')
    await retry.trigger('click')
    await flushPromises()
    expect(api.home).toHaveBeenCalledTimes(2)
    // The page keeps what it had while the retry request is still in flight.
    expect(wrapper.find('[data-testid="home-next"]').exists()).toBe(true)
    expect(retry.element.disabled).toBe(true)

    reloading.resolve(homeView())
    await flushPromises()
    expect(retry.element.disabled).toBe(false)

    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(wrapper.find('[data-testid="home-offline"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('You’re back online.')
    expect(api.home).toHaveBeenCalledTimes(3)
  })

  it('surfaces a non-destructive refresh error with Retry and omits the back-online toast if reload fails', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper } = await mountPage()
    api.home.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(homeView())

    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-next"]').exists()).toBe(true)
    await wrapper.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  const WAIT_A_MINUTE = 'We just sent a link. Please wait a minute before asking for another one.'
  const PAST_DAY_LIMIT = 'You have reached the confirmation link limit for the past day. Please try again later.'

  // The server lets both limits of "Send the link again" through (not the general "too often" sentence).
  it.each([
    ['en', WAIT_A_MINUTE, WAIT_A_MINUTE],
    ['zh-CN', WAIT_A_MINUTE, '我们刚刚发送了链接。请等一分钟后再申请新的链接。'],
    [
      'ms',
      PAST_DAY_LIMIT,
      'Anda telah mencapai had pautan pengesahan dalam tempoh sehari yang lalu. Sila cuba lagi kemudian.',
    ],
  ] as const)('says which limit stopped “Send the link again” (%s)', async (lang, sent, shown) => {
    api.home.mockResolvedValue(
      homeView({ email: { email: 'new@example.com', confirmed: false, deliveryAvailable: true, linkOpen: true } }),
    )
    api.resend.mockRejectedValueOnce({ response: { status: 429, data: { message: sent } } })
    const { wrapper } = await mountPage()
    i18n.global.locale.value = lang

    await wrapper.get('[data-testid="send-again"]').trigger('click')
    await flushPromises()
    const message = wrapper.get('[data-testid="home-email"] [role="alert"]')
    expect(message.text()).toBe(shown)
    const next = lang === 'en' ? 'zh-CN' : 'en'
    i18n.global.locale.value = next
    await flushPromises()
    expect(message.text()).toBe(next === 'en' ? sent : '我们刚刚发送了链接。请等一分钟后再申请新的链接。')
    expect(api.resend).toHaveBeenCalledTimes(1)
  })

  it.each(['LESSON', 'CHECKPOINT'] as const)('uses the singular for a one-minute %s', async (kind) => {
    const base = homeView()
    api.home.mockResolvedValue({ ...base, next: { ...base.next!, kind, minutes: 1 } })
    const { wrapper } = await mountPage()
    expect(wrapper.get('.home-next-meta').text()).toContain('1 minute · +10 XP')
  })

  it('makes an open level checkpoint the next step once every lesson of the level is done', async () => {
    const base = homeView()
    api.home.mockResolvedValue({
      ...base,
      next: { ...base.next!, lessonId: 400, title: 'HSK 1 checkpoint', kind: 'CHECKPOINT', phrase: null },
    })
    const { wrapper } = await mountPage()

    const next = wrapper.get('[data-testid="home-next"]')
    expect(next.text()).toContain('Level checkpoint · about 4 minutes · +10 XP')
    expect(next.get('[data-testid="home-continue"]').text()).toBe('Take the checkpoint')
    expect(next.get('[data-testid="home-continue"]').attributes('href')).toBe('/student/learn/lessons/400')
  })

  // The checkpoint is the gate of its level: it is named by the level, and its steps are the level's (done) units.
  it.each([
    ['en', true, 'Next in your plan · Learn · HSK 1', 'Units of HSK 1', 'Unit 2: done'],
    ['en', false, 'Next in Learn · HSK 1', 'Units of HSK 1', 'Unit 2: done'],
    ['ms', true, 'Seterusnya dalam pelan anda · Belajar · HSK 1', 'Unit-unit HSK 1', 'Unit 2: selesai'],
    ['zh-CN', false, '学习的下一步 · HSK 1', 'HSK 1 的单元', '第 2 单元：已完成'],
  ] as const)(
    'shows a checkpoint with its level and its units (%s, in plan: %s)',
    async (lang, inPlan, eyebrow, label, unit) => {
      const base = homeView()
      const units = [1, 2, 3, 4].map((number) => ({
        id: 10 + number,
        position: number,
        state: 'DONE' as const,
        current: false,
      }))
      api.home.mockResolvedValue({
        ...base,
        next: {
          ...base.next!,
          lessonId: 400,
          title: 'HSK 1 checkpoint',
          kind: 'CHECKPOINT',
          level: 1,
          unitNumber: 4,
          unitTitle: 'Questions and counting',
          phrase: null,
          stops: units,
          inPlan,
        },
      })
      const { wrapper } = await mountPage()
      i18n.global.locale.value = lang
      await flushPromises()

      const next = wrapper.get('[data-testid="home-next"]')
      expect(next.get('.page-eyebrow').text()).toBe(eyebrow)
      expect(next.get('.home-steps').attributes('aria-label')).toBe(label)
      expect(next.findAll('.home-steps li .sr-only').map((step) => step.text())).toContain(unit)
      expect(next.text()).not.toContain('Unit 4 ·')
    },
  )

  it('sends a new learner who has not seen the setup to it', async () => {
    api.home.mockResolvedValue(homeView({ setupState: 'NOT_STARTED', plan: null, firstTime: true }))
    const { router } = await mountPage()

    expect(router.currentRoute.value.name).toBe('student-setup')
  })

  it('lets the learner retry a blocked setup redirect without reloading Home', async () => {
    const home = deferred<HomeView>()
    api.home.mockReturnValueOnce(home.promise)
    const { wrapper, router } = await mountPage()
    const guard = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    router.beforeEach(guard)
    home.resolve(homeView({ setupState: 'NOT_STARTED', plan: null, firstTime: true }))
    await flushPromises()
    expect(guard).toHaveBeenCalledOnce()
    expect(wrapper.get('.state-panel').text()).toContain('couldn’t open that page')
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-setup')
    expect(api.home).toHaveBeenCalledOnce()
  })

  it('shows a retry when Home cannot load', async () => {
    api.home.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('Home could not load')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Welcome back, Amira')
  })

  it('keeps a completed plan complete even after its goal date has passed', async () => {
    api.home.mockResolvedValue(homeView({ plan: planSummary({ status: 'COMPLETE', deadline: '2026-05-01' }) }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="home-goal-status"]').text()).toContain('plan complete')
    // What comes after a plan is the next one.
    const action = wrapper.get('[data-testid="home-goal-action"]')
    expect(action.text()).toBe('Set a new goal')
    expect(action.attributes('href')).toBe('/student/progress/plan?edit=goal')
    expect(wrapper.get('[data-testid="home-today"] h2').text()).toBe('Today')
    expect(wrapper.get('[data-testid="home-next"] .page-eyebrow').text()).toContain('Next in Learn')
    expect(wrapper.find('[data-testid="home-plan-notice"]').exists()).toBe(false)
  })

  it('shows a first milestone date on the goal strip even when the plan has no overall deadline', async () => {
    api.home.mockResolvedValue(
      homeView({ plan: planSummary({ deadline: null, milestoneDate: '2026-06-01', week: 1, totalWeeks: 4 }) }),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="home-goal"] .home-strip-title').text()).toBe(
      'Travel to Shanghai · first milestone by Mon 1 Jun',
    )
  })
})
