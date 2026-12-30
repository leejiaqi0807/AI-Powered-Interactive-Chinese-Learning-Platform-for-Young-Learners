import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { practiceApi, xpApi } from '@/api/learn'
import type { planApi } from '@/api/plan'
import { receiveDataChange, refreshPlatformDay } from '@/composables/dataChanges'
import { mountAtRoute } from '@/test/routes'
import { deferred } from '@/test/helpers'
import { answerInsights, progressOverview } from '@/test/learnFixtures'
import { planSummary } from '@/test/planFixtures'

const api = vi.hoisted(() => ({
  sets: vi.fn<typeof practiceApi.sets>(),
  progress: vi.fn<typeof xpApi.progress>(),
  skills: vi.fn<typeof xpApi.progressSkills>(),
  answers: vi.fn<typeof xpApi.progressAnswers>(),
  overview: vi.fn<typeof planApi.overview>(),
}))

vi.mock('@/api/learn', () => ({
  practiceApi: { sets: api.sets },
  xpApi: { progress: api.progress, progressSkills: api.skills, progressAnswers: api.answers },
}))
vi.mock('@/api/plan', () => ({ planApi: { overview: api.overview } }))

import StudentProgressPage from './StudentProgressPage.vue'

const SKILLS = ['VOCABULARY', 'LISTENING', 'CHARACTERS', 'SENTENCES'] as const
const availableSet = { id: 1, title: 'Greetings', hskLevel: 1, itemCount: 6, xpReward: 10, started: false, done: true }

async function mountPage() {
  return (await mountAtRoute(StudentProgressPage, '/student/progress')).wrapper
}

async function startPreviousMonthLoad() {
  const april = deferred<ReturnType<typeof progressOverview>>()
  api.progress
    .mockResolvedValueOnce(progressOverview({ calendar: { ...progressOverview().calendar, previousMonth: '2026-04' } }))
    .mockReturnValueOnce(april.promise)
  const wrapper = await mountPage()
  const prev = wrapper.get('button[aria-label="Previous month"]')
  await prev.trigger('click')
  return { wrapper, prev, april }
}

describe('StudentProgressPage', () => {
  beforeEach(() => {
    api.progress.mockResolvedValue(progressOverview())
    api.answers.mockResolvedValue(answerInsights())
    api.skills.mockResolvedValue({
      skills: [
        { skill: 'VOCABULARY', total: 100, percent: 72, weeklyChange: 4 },
        { skill: 'LISTENING', total: 100, percent: 45, weeklyChange: 2 },
        { skill: 'CHARACTERS', total: 100, percent: 58, weeklyChange: 0 },
        { skill: 'SENTENCES', total: 100, percent: 63, weeklyChange: 3 },
      ],
      weakest: 'LISTENING',
      nextPractice: 'LISTENING',
    })
    api.overview.mockResolvedValue({ plan: planSummary() })
  })

  it('refreshes recent answers independently, then rolls the whole week forward with the platform day', async () => {
    const wrapper = await mountPage()
    api.answers.mockResolvedValue(answerInsights({ sureAndRight: 1 }))
    receiveDataChange('answers:updated')
    await flushPromises()
    expect(wrapper.text()).toContain('Sure and right 1')
    expect(api.progress).toHaveBeenCalledOnce()
    expect(api.skills).toHaveBeenCalledOnce()
    receiveDataChange()
    await flushPromises()
    refreshPlatformDay()
    await flushPromises()
    expect(api.answers).toHaveBeenCalledTimes(4)
    expect(api.progress).toHaveBeenCalledTimes(3)
  })

  it('answers “Am I improving?”: skills first, with the weakest to practise', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('h1').classes()).toContain('sr-only')
    const skills = wrapper.get('[data-testid="skills"]')
    expect(skills.findAll('.progress-skill')).toHaveLength(4)
    expect(skills.get('.progress-card-head .type-caption').text()).toBe(
      'Counts only Learn lessons and practice sets · Percentage points gained in the last 7 days',
    )
    expect(skills.findAll('.progress-skill-change').map((item) => item.text())).toEqual(['+4', '+2', '', '+3'])
    expect(skills.text()).toContain('72%')
    expect(skills.text()).toContain('Lowest completion rate: Listening.')
    const practise = skills.get('.progress-skills-foot a')
    expect(practise.text()).toBe('Practise listening')
    expect(practise.attributes('href')).toBe('/student/practice/listening')
  })

  it.each([
    ['MATCHING' as const, '/student/practice/matching'],
    [null, '/student/learn'],
  ])('follows the available vocabulary work when flashcards are done (%s)', async (nextPractice, href) => {
    api.skills.mockResolvedValue({
      skills: [
        { skill: 'VOCABULARY', percent: 62, weeklyChange: 0, total: 13 },
        { skill: 'LISTENING', percent: 0, weeklyChange: 0, total: 0 },
      ],
      weakest: 'VOCABULARY',
      nextPractice,
    })
    const wrapper = await mountPage()
    expect(wrapper.get('.progress-skills-foot a').attributes('href')).toBe(href)
    expect(wrapper.get('.progress-skill:last-child').text()).toContain('No activities')
    expect(wrapper.get('.progress-skill:last-child').text()).not.toContain('0%')
    await wrapper.get('.progress-skills-foot a').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe(href)
  })

  it('does not send learners to an empty catalogue', async () => {
    api.skills.mockResolvedValue({
      skills: [{ skill: 'LISTENING', percent: 0, weeklyChange: 0, total: 0 }],
      weakest: null,
      nextPractice: null,
    })
    const wrapper = await mountPage()
    expect(wrapper.find('.progress-skills-foot a').exists()).toBe(false)
    expect(wrapper.get('.progress-skills-foot').text()).toContain('when activities are published')
  })

  it('offers general practice when even the lowest skill is complete', async () => {
    api.sets.mockResolvedValue([availableSet])
    api.skills.mockResolvedValue({
      skills: SKILLS.map((skill) => ({ skill, total: 50, percent: 100, weeklyChange: 2 })),
      weakest: 'VOCABULARY',
      nextPractice: null,
    })
    const wrapper = await mountPage()
    const skills = wrapper.get('[data-testid="skills"]')
    expect(skills.text()).toContain('You’ve completed all available skill activities.')
    expect(skills.text()).not.toContain('Lowest completion rate')
    expect(skills.get('.progress-skills-foot a').attributes('href')).toBe('/student/practice')
    await skills.get('.progress-skills-foot a').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe('/student/practice/flashcards')
  })

  it.each([
    ['MATCHING', '/student/practice/matching'],
    [null, '/student/learn'],
  ])(
    'offers a usable destination when all skills are complete and flashcards are absent (%s)',
    async (available, href) => {
      api.skills.mockResolvedValue({
        skills: SKILLS.map((skill) => ({ skill, total: 1, percent: 100, weeklyChange: 100 })),
        weakest: 'VOCABULARY',
        nextPractice: null,
      })
      api.sets.mockImplementation(async (type) => (type === available ? [availableSet] : []))
      const wrapper = await mountPage()
      expect(wrapper.get('.progress-skills-foot a').attributes('href')).toBe(href)
    },
  )

  it('offers the first lesson when skills are empty without implying that practice does not count', async () => {
    api.skills.mockResolvedValue({
      skills: SKILLS.map((skill) => ({ skill, total: 12, percent: 0, weeklyChange: 0 })),
      weakest: null,
      nextPractice: null,
    })
    const wrapper = await mountPage()

    const skills = wrapper.get('[data-testid="skills"]')
    // Classes have their own progress: a learner who finished one reads here why no skill moved.
    expect(skills.get('.progress-card-head .type-caption').text()).toBe('Counts only Learn lessons and practice sets')
    expect(skills.text()).toContain('None completed yet')
    expect(skills.get('.progress-skills-foot a').text()).toBe('Open learning path')
  })

  it('keeps rank and streak visible while skills load and retries the skills request on its own', async () => {
    const pending = deferred<never>()
    api.skills.mockReturnValueOnce(pending.promise)
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="xp-level"]').text()).toContain('Rank 3')
    expect(wrapper.get('[data-testid="streak"]').text()).toContain('Best: 9 days')
    expect(wrapper.find('[data-testid="skills"] .progress-card-head .type-caption').exists()).toBe(false)
    pending.reject(new Error('offline'))
    await flushPromises()
    await wrapper.get('[data-testid="skills"] .state-panel button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="skills"]').text()).toContain('Lowest completion rate: Listening.')
    expect(api.progress).toHaveBeenCalledTimes(1)
  })

  it('keeps the plan and the skills on screen, each with its own retry, when a refresh fails', async () => {
    const wrapper = await mountPage()
    api.skills.mockRejectedValueOnce(new Error('offline'))
    api.overview.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange()
    await flushPromises()
    const plan = wrapper.get('[data-testid="plan-card"]')
    const skills = wrapper.get('[data-testid="skills"]')
    expect(plan.find('.plan-strip-title').exists()).toBe(true)
    expect(skills.findAll('.progress-skill')).toHaveLength(4)
    for (const card of [plan, skills]) await card.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(api.skills).toHaveBeenCalledTimes(3)
    expect(api.overview).toHaveBeenCalledTimes(3)
  })

  it('shows the rank with the XP still needed to the next one, and the streak', async () => {
    const wrapper = await mountPage()

    expect(api.progress).toHaveBeenCalledWith(null)
    const level = wrapper.get('[data-testid="xp-level"]')
    expect(level.get('.progress-level-medal').text()).toBe('3')
    expect(level.get('.progress-level-title').text()).toBe('Rank 3 · Regular')
    expect(level.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('40')
    expect(level.get('.progress-level-next').text()).toBe('60 XP to Rank 4 · Committed')
    // One line under the bar: no "240 of 300 XP" caption and no row of rank steps.
    expect(level.text()).not.toContain('240 of 300')
    expect(level.findAll('p').map((line) => line.text())).toEqual(['Rank 3 · Regular', '60 XP to Rank 4 · Committed'])
    expect(level.findAll('ol, ul')).toHaveLength(0)

    const streak = wrapper.get('[data-testid="streak"]')
    expect(streak.text()).toContain('7')
    expect(streak.text()).toContain('Best: 9 days')
  })

  it('keeps the best streak in view after the current one ended', async () => {
    api.progress.mockResolvedValue(progressOverview({ currentStreak: 0, bestStreak: 12 }))
    const ended = await mountPage()
    expect(ended.get('[data-testid="streak"]').text()).toContain(
      'Best: 12 days. Reach today’s goal to start a new streak.',
    )
    api.progress.mockResolvedValue(progressOverview({ currentStreak: 0, bestStreak: 0 }))
    const never = await mountPage()
    expect(never.get('[data-testid="streak"]').text()).toContain('Reach today’s goal to start your streak.')
  })

  it('keeps skills available when the rank and calendar fail to load', async () => {
    api.progress.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="skills"]').text()).toContain('Lowest completion rate: Listening.')
    await wrapper.get('.progress-row > .state-panel button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="xp-level"]').text()).toContain('Rank 3')
    expect(api.skills).toHaveBeenCalledOnce()
  })

  it('names every day of the calendar for screen readers, not only by colour', async () => {
    const wrapper = await mountPage()

    const days = wrapper.findAll('.progress-calendar-grid .progress-day')
    expect(days).toHaveLength(31)
    const labels = days.map((day) => day.attributes('aria-label'))
    expect(labels.filter((label) => label?.endsWith('daily goal reached'))).toHaveLength(7)
    expect(labels.some((label) => label?.includes('today'))).toBe(true)
    expect(labels.filter((label) => label?.endsWith('missed')).length).toBeGreaterThan(0)
    expect(wrapper.findAll('.progress-calendar-grid .progress-day.is-learned')).toHaveLength(7)
    expect(wrapper.get('.progress-day[aria-current="date"]').classes()).toContain('is-today')
  })

  it.each([
    [false, 'partial', 'goal not reached'],
    [true, 'learned', 'daily goal reached'],
  ] as const)('marks today separately from its XP status when goal reached is %s', async (reached, state, label) => {
    const { calendar: base } = progressOverview()
    const calendar = {
      ...base,
      goalDays: reached ? [...base.goalDays, base.today] : base.goalDays,
      xpByDay: { [base.today]: { PRACTICE: 8 } },
    }
    api.progress.mockResolvedValueOnce(progressOverview({ calendar }))
    const wrapper = await mountPage()
    const today = wrapper.get('button.progress-day[aria-current="date"]')
    expect(today.classes()).toContain(`is-${state}`)
    expect(today.attributes('aria-label')).toContain(`today: ${label} · 8 XP`)
    expect(wrapper.find('.progress-legend-dot.is-partial').exists()).toBe(!reached)
  })

  it('distinguishes partial credit from goal days and closes the breakdown on month change', async () => {
    const calendar = {
      ...progressOverview().calendar,
      xpByDay: {
        '2026-05-09': { PRACTICE: 8 },
        '2026-05-11': { LEARN: 10, LESSON_REVIEW: 10, DAILY_GOAL: 5 },
      },
      previousMonth: '2026-04',
    }
    api.progress.mockResolvedValueOnce(progressOverview({ calendar }))
    const wrapper = await mountPage()
    const partial = wrapper.get('button.progress-day.is-partial')
    expect(partial.attributes('aria-label')).toContain('goal not reached · 8 XP')
    await partial.trigger('click')
    expect(wrapper.get('[data-testid="xp-day"]').text()).toContain('Practice sets')
    await wrapper.get('[data-testid="xp-day"] button').trigger('click')
    await wrapper.get('button.progress-day.is-learned').trigger('click')
    const detail = wrapper.get('[data-testid="xp-day"]')
    expect(detail.get('h2').text()).toContain('25 XP')
    expect(detail.findAll('dd').map((item) => item.text())).toEqual(['10 XP', '10 XP', '5 XP'])
    expect(detail.text()).toContain('Daily goal bonus')
    api.progress.mockResolvedValueOnce(progressOverview({ calendar: { ...calendar, month: '2026-04', xpByDay: {} } }))
    await wrapper.get('button[aria-label="Previous month"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="xp-day"]').exists()).toBe(false)
    expect(wrapper.find('button.progress-day').exists()).toBe(false)
  })

  it('loads another month from the calendar arrows', async () => {
    const { wrapper, april } = await startPreviousMonthLoad()
    expect(api.progress).toHaveBeenLastCalledWith('2026-04')

    april.resolve(progressOverview({ calendar: { ...progressOverview().calendar, month: '2026-04' } }))
    await flushPromises()
    expect(wrapper.get('[data-testid="streak"] h3').text()).toContain('April')
  })

  it('keeps rank and calendar mounted while another month loads and shows an inline error on failure', async () => {
    const { wrapper, april } = await startPreviousMonthLoad()
    expect(wrapper.find('[data-testid="xp-level"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="streak"]').exists()).toBe(true)

    april.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.find('[data-testid="xp-level"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="streak"] [role="alert"]').text()).toBeTruthy()
  })

  it('marks the streak card busy while another month loads and ignores duplicate clicks for the same month', async () => {
    const { wrapper, prev, april } = await startPreviousMonthLoad()
    await prev.trigger('click')
    expect(api.progress).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="streak"]').attributes('aria-busy')).toBe('true')

    april.resolve(progressOverview({ calendar: { ...progressOverview().calendar, month: '2026-04' } }))
    await flushPromises()
    expect(wrapper.get('[data-testid="streak"]').attributes('aria-busy')).toBeUndefined()
  })

  it('keeps a newer month busy when a previous request settles and retries the latest failed month', async () => {
    const april = deferred<ReturnType<typeof progressOverview>>()
    const june = deferred<ReturnType<typeof progressOverview>>()
    const calendar = { ...progressOverview().calendar, previousMonth: '2026-04', nextMonth: '2026-06' }
    api.progress
      .mockResolvedValueOnce(progressOverview({ calendar }))
      .mockReturnValueOnce(april.promise)
      .mockReturnValueOnce(june.promise)
      .mockResolvedValueOnce(progressOverview({ calendar: { ...calendar, month: '2026-06' } }))
    const wrapper = await mountPage()
    await wrapper.get('button[aria-label="Previous month"]').trigger('click')
    await wrapper.get('button[aria-label="Next month"]').trigger('click')
    april.resolve(progressOverview({ calendar: { ...calendar, month: '2026-04' } }))
    await flushPromises()
    const card = wrapper.get('[data-testid="streak"]')
    expect(card.attributes('aria-busy')).toBe('true')
    expect(card.get('h3').text()).toContain('May')
    june.reject(new Error('offline'))
    await flushPromises()
    await card.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(api.progress.mock.calls).toEqual([[null], ['2026-04'], ['2026-06'], ['2026-06']])
    expect(card.get('h3[aria-live="polite"]').text()).toContain('June')
  })

  it('fills earned badges and leaves the rest dashed, and opens a badge to show how it is earned', async () => {
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="badge-FIRST_STEPS"]').classes()).toContain('is-earned')
    expect(wrapper.get('[data-testid="badge-XP_STARTER"]').classes()).not.toContain('is-earned')
    // Line icons, not characters.
    expect(wrapper.get('[data-testid="badges"]').find('.seal').exists()).toBe(false)

    // The badges show themselves; no "2 of 8 earned" count above them.
    expect(wrapper.get('[data-testid="badges"]').text()).not.toContain('of 8')
    await wrapper.get('[data-testid="badge-XP_STARTER"]').trigger('click')

    const detail = wrapper.get('[data-testid="badge-detail"]')
    expect(detail.text()).toContain('XP Starter')
    expect(detail.text()).toContain('Not earned yet')
    expect(detail.text()).toContain('How to earn it')
  })

  it('keeps an open badge in sync when a calendar request refreshes progress', async () => {
    const { wrapper, april } = await startPreviousMonthLoad()
    await wrapper.get('[data-testid="badge-XP_STARTER"]').trigger('click')
    const detail = wrapper.get('[data-testid="badge-detail"]')
    expect(detail.text()).toContain('Not earned yet')

    const base = progressOverview()
    april.resolve({
      ...base,
      calendar: { ...base.calendar, month: '2026-04' },
      badges: base.badges.map((badge) =>
        badge.key === 'XP_STARTER' ? { ...badge, earned: true, earnedAt: '2026-05-18T12:00:00' } : badge,
      ),
    })
    await flushPromises()
    expect(api.progress.mock.calls).toEqual([[null], ['2026-04']])
    expect(wrapper.get('[data-testid="badge-XP_STARTER"]').classes()).toContain('is-earned')
    const refreshed = wrapper.get('[data-testid="badge-detail"]')
    expect(refreshed.text()).toContain('Earned 18 May 2026')
    expect(refreshed.text()).not.toContain('Not earned yet')
  })

  it('says when an earned badge was earned', async () => {
    const base = progressOverview()
    api.progress.mockResolvedValue({
      ...base,
      badges: base.badges.map((badge) =>
        badge.key === 'FIRST_STEPS' ? { ...badge, earnedAt: '2026-05-11T12:00:00' } : badge,
      ),
    })
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="badge-FIRST_STEPS"]').trigger('click')

    const detail = wrapper.get('[data-testid="badge-detail"]')
    expect(detail.text()).toContain('Earned 11 May 2026')
    expect(detail.text()).toContain('How you earned it')
    expect(detail.text()).not.toContain('Not earned yet')
  })

  it('starts with the learning plan: goal, date and week, Mandarin level and plan progress', async () => {
    const wrapper = await mountPage()

    const card = wrapper.get('[data-testid="plan-card"]')
    expect(card.text()).toContain('Travel to Shanghai')
    expect(card.get('[data-testid="plan-card-when"]').text()).toBe('by Sat 18 Jul 2026 · week 2 of 10')
    expect(card.text()).toContain('Mandarin level')
    expect(card.get('.plan-strip-value').text()).toBe('HSK 1 → HSK 2')
    expect(card.text()).toContain('Plan progress · 18%')
    expect(card.text()).toContain('On track this week')
    expect(card.get('a').attributes('href')).toBe('/student/progress/plan')
  })

  it.each([
    [{ milestoneDate: '2026-06-01', week: 1, totalWeeks: 2 }, 'first milestone by Mon 1 Jun 2026 · week 1 of 2'],
    [{ deadline: null }, 'week 2 of 10'],
  ])('names the first milestone, or the week alone without a date: %j', async (overrides, line) => {
    api.overview.mockResolvedValue({ plan: planSummary(overrides) })
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="plan-card-when"]').text()).toBe(line)
  })

  it('shows that an unfinished plan whose goal date has passed has ended', async () => {
    api.overview.mockResolvedValue({
      plan: planSummary({ deadline: '2026-05-10', today: '2026-05-18', status: 'ON_TRACK' }),
    })
    const wrapper = await mountPage()

    const card = wrapper.get('[data-testid="plan-card"]')
    expect(card.get('[data-testid="plan-card-when"]').text()).toBe('was due Sun 10 May 2026 · plan ended')
    expect(card.text()).toContain('Plan ended')
    expect(card.text()).not.toContain('On track this week')
  })

  it('holds the place of the plan while it loads, and reads it again after a failure', async () => {
    const plan = deferred<never>()
    api.overview.mockReturnValueOnce(plan.promise)
    const wrapper = await mountPage()

    const card = wrapper.get('[data-testid="plan-card"]')
    expect(card.classes()).toContain('is-loading')
    expect(card.text()).toBe('Loading your plan')

    plan.reject(new Error('offline'))
    await flushPromises()
    expect(card.classes()).not.toContain('is-loading')
    await card.get('.state-panel.is-error button').trigger('click')
    await flushPromises()
    expect(card.text()).toContain('Travel to Shanghai')
  })

  it('offers to build a plan when the student has none', async () => {
    api.overview.mockResolvedValue({ plan: null })
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="plan-card"]').text()).toContain('Build your learning plan')
  })
})
