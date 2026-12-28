import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { xpApi } from '@/api/learn'
import { i18n } from '@/plugins/i18n'
import { learningPlan, planStep } from '@/test/planFixtures'
import type { LearningPlan } from '@/types/plan'

const xp = vi.hoisted(() => ({
  dailyGoal: vi.fn<typeof xpApi.dailyGoal>(),
  setDailyGoal: vi.fn<typeof xpApi.setDailyGoal>(),
}))
vi.mock('@/api/learn', () => ({ xpApi: xp }))

import PlanResult from './PlanResult.vue'

function mountResult(plan: LearningPlan = learningPlan()) {
  return mount(PlanResult, {
    props: { plan },
    global: { stubs: { IconGlyph: true } },
  })
}

const NEW_LEVEL = {
  placed: 'NEW_TO_MANDARIN',
  targetReached: false,
  selfSelected: false,
  target: 'BEGINNER_1',
  knownSkills: [],
  newSkills: [],
} as const

describe('PlanResult', () => {
  beforeEach(() => {
    xp.dailyGoal.mockResolvedValue({ dailyGoalXp: 20 })
  })

  it('shows the level, topics answered correctly and learning goals together', () => {
    const wrapper = mountResult()

    expect(wrapper.get('.plan-result-level').text()).toBe('HSK 1 (Basic)')
    expect(wrapper.get('[data-testid="plan-result-known"] h4').text()).toBe('Topics with correct answers')
    expect(wrapper.get('[data-testid="plan-result-known"]').text()).toContain('Vocabulary · 词语')
    expect(wrapper.get('[data-testid="plan-result-learn"] h4').text()).toBe('For your trip, you’ll learn to')
    expect(wrapper.get('[data-testid="plan-result-learn"]').text()).toContain('Catch what you hear, word by word')
  })

  it('reports the tested skills without assuming a number range, audio or a specific grammar rule', async () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      level: { ...plan.level, knownSkills: ['NUMBERS', 'PINYIN', 'GRAMMAR'] },
    })
    const topics = () => wrapper.findAll('[data-testid="plan-result-known"] li').map((item) => item.text())
    expect(topics()).toEqual(['Numbers · 数字', 'Pinyin · 拼音', 'Grammar · 语法'])
    i18n.global.locale.value = 'ms'
    await wrapper.vm.$nextTick()
    expect(topics()).toEqual(['Nombor · 数字', 'Pinyin · 拼音', 'Tatabahasa · 语法'])
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(topics()).toEqual(['数字', '拼音', '语法'])
  })

  it('names the goal with its date and the daily time of the typical week', () => {
    const wrapper = mountResult()

    expect(wrapper.text()).toContain('Travel to Shanghai')
    expect(wrapper.get('[data-testid="plan-result-when"]').text()).toBe('by Sat 18 Jul 2026')
    const week = wrapper.findAll('.plan-result-week-rows > li')[0]!
    expect(week.get('.plan-result-week-title').text()).toBe('1–2 hours a day')
    expect(week.get('.plan-result-week-meta').text()).toBe('Learn lessons, plus your class from week 1')

    // A class the plan only suggests is not the learner's.
    const steps = learningPlan().steps.map((step) =>
      step.kind === 'CLASS' ? { ...step, status: 'OPTIONAL' as const, joined: false } : step,
    )
    const suggested = mountResult({ ...learningPlan(), steps })
    expect(suggested.get('.plan-result-week-rows .plan-result-week-meta').text()).toBe('Learn lessons')
  })

  it('asks the learner to confirm SparkBot’s summary, which can be reported', () => {
    const wrapper = mountResult()

    expect(wrapper.get('.plan-result-quote').text()).toContain('You want enough Mandarin for your trip')
    expect(wrapper.get('.plan-result-ai').text()).toContain('AI-assisted summary. AI can make mistakes. Is this right?')
    expect(wrapper.get('[data-testid="plan-report"]').text()).toBe('Report')
  })

  it('says a plan without a date follows the learner’s pace', () => {
    const plan = learningPlan()
    const wrapper = mountResult({ ...plan, goal: { ...plan.goal, deadline: null } })

    expect(wrapper.get('[data-testid="plan-result-when"]').text()).toBe('No date · at your own pace')
  })

  it('explains a first milestone for a date that is too close, and asks about SparkBot’s milestone', () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      goal: { ...plan.goal, deadline: '2026-06-01' },
      weeks: { ...plan.weeks, total: 2 },
      milestone: {
        date: '2026-06-01',
        text: 'First milestone: order food and ask for directions.',
        stepPositions: [1],
      },
    })

    expect(wrapper.get('[data-testid="plan-result-when"]').text()).toBe('by Mon 1 Jun 2026')
    expect(wrapper.get('[data-testid="plan-result-milestone"]').text()).toBe(
      '14 days is short, so we set a first milestone.',
    )
    expect(wrapper.get('.plan-result-quote').text()).toBe('“First milestone: order food and ask for directions.”')
    expect(wrapper.get('.plan-result-ai').text()).toContain(
      'AI-suggested first milestone. AI can make mistakes. Is this right?',
    )
    expect(wrapper.get('[data-testid="plan-result-learn"] h4').text()).toBe('For your first milestone, you’ll learn to')
    expect(wrapper.findAll('.plan-result-week-rows .plan-result-week-meta')[0]!.text()).toBe(
      'Learn lessons first, then a class after your milestone',
    )
  })

  it('writes a rule-based milestone from the plan’s own steps, with no AI label', () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      aiAssisted: false,
      goal: { ...plan.goal, summary: null, deadline: '2026-06-01' },
      milestone: { date: '2026-06-01', text: null, stepPositions: [1] },
    })

    expect(wrapper.get('.plan-result-quote').text()).toBe('First milestone by Mon 1 Jun: Say hello.')
    expect(wrapper.find('.plan-result-ai').exists()).toBe(false)
  })

  it('calls the timeline ambitious when the weeks fit before the date, and keeps the report without a milestone text', () => {
    const wrapper = mountResult(
      learningPlan({
        weeks: { current: 1, total: 10, content: 8 },
        milestone: { date: '2026-07-18', text: null, stepPositions: [1] },
      }),
    )

    expect(wrapper.get('[data-testid="plan-result-milestone"]').text()).toContain('ambitious')
    expect(wrapper.get('.plan-result-ai').text()).toContain('AI-assisted plan. AI can make mistakes. Is this right?')
    expect(wrapper.find('[data-testid="plan-report"]').exists()).toBe(true)
  })

  it('lists three topics with correct answers at most', () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      level: { ...plan.level, knownSkills: ['VOCABULARY', 'LISTENING', 'CHARACTERS', 'SENTENCES'] },
    })

    expect(wrapper.findAll('[data-testid="plan-result-known"] li')).toHaveLength(3)
  })

  it('omits the trailing colon when a rule-based milestone has no matching step positions', () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      aiAssisted: false,
      goal: { ...plan.goal, summary: null, deadline: '2026-06-01' },
      milestone: { date: '2026-06-01', text: null, stepPositions: [] },
    })

    expect(wrapper.get('.plan-result-quote').text()).toBe('First milestone by Mon 1 Jun.')
  })

  it('names the weekly practice of a reading focus as the server picks it: flashcard sets in Practice', async () => {
    const plan = learningPlan()
    const wrapper = mountResult({ ...plan, goal: { ...plan.goal, focus: ['READING'] } })
    const reading = () => wrapper.findAll('.plan-result-week-rows > li').at(-1)!
    const lines = () => [
      reading().get('.plan-result-week-title').text(),
      reading().get('.plan-result-week-meta').text(),
    ]

    expect(lines()).toEqual(['+ flashcard sets each week', 'In Practice, for your reading focus'])
    i18n.global.locale.value = 'ms'
    await wrapper.vm.$nextTick()
    expect(lines()).toEqual(['+ set kad imbas setiap minggu', 'Dalam Latihan, untuk fokus membaca anda'])
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(lines()).toEqual(['+ 每周闪卡练习', '在练习中，针对阅读重点'])
  })

  it('says a learner who skipped the level check starts from the first lesson and can take it later (S1.25)', () => {
    const wrapper = mountResult(
      learningPlan({
        level: { ...NEW_LEVEL, selfSelected: true },
        steps: [planStep({ completedCount: 0, percent: 0, status: 'NEXT', quickReview: false })],
      }),
    )

    expect(wrapper.get('.plan-result-level').text()).toBe('Pre-HSK (New)')
    expect(wrapper.find('[data-testid="plan-result-known"]').exists()).toBe(false)
    const skipped = wrapper.get('[data-testid="plan-result-skipped"]')
    expect(skipped.get('h4').text()).toBe('Your starting point')
    expect(skipped.findAll('li').map((item) => item.text())).toEqual([
      'You start from the first lesson.',
      'Take the level check any time from My learning plan.',
    ])
    expect(wrapper.find('[data-testid="plan-result-learn"]').exists()).toBe(true)
  })

  it('lists only what the steps teach when the rules built the plan', () => {
    const base = learningPlan()
    const rules = { ...base, level: { ...base.level, newSkills: [] }, goal: { ...base.goal, workOn: [] } }
    const learn = (plan: LearningPlan) => {
      const card = mountResult(plan).get('[data-testid="plan-result-learn"]')
      return [card.get('h4').text(), ...card.findAll('li').map((item) => item.text())]
    }

    expect(learn(rules)).toEqual([
      'For your trip, you’ll learn to',
      'Order food and drinks',
      'Have a short everyday chat',
    ])
    expect(learn({ ...rules, steps: [planStep({ title: 'Discussing choices', goals: [] })] })).toEqual([
      'What you’ll study',
      'Discussing choices',
    ])
  })

  it('shows the real next lesson when a learner starts a plan after learning without one', () => {
    const wrapper = mountResult(
      learningPlan({
        level: { ...NEW_LEVEL, selfSelected: true },
        steps: [planStep({ quickReview: false, nextLesson: { id: 2, title: 'Simple finals', kind: 'LESSON' } })],
      }),
    )
    const start = wrapper.get('[data-testid="plan-result-skipped"]')
    expect(start.text()).toContain('Simple finals')
    expect(start.text()).not.toContain('first lesson')
  })

  it('shows the next checkpoint instead of promising a review of an already finished Unit 1', () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      level: { ...plan.level, selfSelected: true },
      steps: [
        planStep({
          unitNumber: 5,
          quickReview: false,
          completedCount: 0,
          status: 'NEXT',
          nextLesson: { id: 42, title: 'HSK 1 checkpoint', kind: 'CHECKPOINT' },
        }),
      ],
    })
    expect(wrapper.get('[data-testid="plan-result-skipped"]').text()).toContain('HSK 1 checkpoint')
  })

  it('does not promise a starting lesson when the plan has no available lessons', () => {
    const wrapper = mountResult(
      learningPlan({
        level: { ...NEW_LEVEL, selfSelected: true },
        progress: { ...learningPlan().progress, status: 'NO_LESSONS', percent: 0 },
        steps: [],
      }),
    )
    expect(wrapper.get('[data-testid="plan-result-skipped"]').text()).toContain('No lessons currently in this plan')
    expect(wrapper.get('.plan-result-week-meta').text()).toBe('Review and practise for your goal')
  })

  it('updates the weekly guidance when a class is the only remaining work or the path is finished', async () => {
    const plan = learningPlan()
    const wrapper = mountResult({
      ...plan,
      steps: plan.steps.filter((step) => step.kind === 'CLASS'),
      progress: { ...plan.progress, status: 'CLASSES_LEFT' },
    })
    const weekly = () => wrapper.get('.plan-result-week-meta').text()
    expect(weekly()).toBe('Only class lessons left')
    await wrapper.setProps({
      plan: {
        ...plan,
        pathFinished: true,
        steps: [],
        progress: { ...plan.progress, status: 'COMPLETE', percent: 100 },
      },
    })
    expect(weekly()).toBe('Review and practise for your goal')
    i18n.global.locale.value = 'ms'
    await wrapper.vm.$nextTick()
    expect(weekly()).toBe('Ulang kaji dan berlatih untuk matlamat anda')
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(weekly()).toBe('为目标复习和练习')
  })

  it('only recommends remaining units and classes when a draft is reopened', async () => {
    const plan = learningPlan()
    const withdrawn = planStep({ status: 'UNAVAILABLE', nextLesson: null })
    const finished = planStep({ position: 2, title: 'Numbers', status: 'DONE', nextLesson: null })
    const course = planStep({ position: 4, kind: 'CLASS', status: 'DONE', joined: false, nextLesson: null })
    const remaining = planStep({ position: 3, title: 'Food and drink', status: 'NEXT' })
    const draft = {
      ...plan,
      level: { ...plan.level, knownSkills: [] },
      milestone: { date: '2026-06-01', text: null, stepPositions: [1, 2, 3] },
      steps: [withdrawn, finished, remaining, course],
    }
    const wrapper = mountResult(draft)
    expect(wrapper.findAll('[data-testid="plan-result-known"] li').map((item) => item.text())).toEqual([
      'Food and drink',
    ])
    expect(wrapper.get('.plan-result-quote').text()).toBe('First milestone by Mon 1 Jun: Food and drink.')
    expect(wrapper.get('.plan-result-week-meta').text()).toBe('Learn lessons')

    await wrapper.setProps({ plan: { ...draft, milestone: null, steps: [withdrawn, finished] } })
    expect(wrapper.find('[data-testid="plan-result-known"]').exists()).toBe(false)
  })

  it('sets the daily goal in place in the typical week, with what it means in lessons (S1.09)', async () => {
    xp.setDailyGoal.mockResolvedValue({ dailyGoalXp: 30, bonusXp: 5, newBadges: ['XP_STARTER'] })
    const wrapper = mountResult()
    await flushPromises()

    const row = () => wrapper.findAll('.plan-result-week-rows > li')[1]!
    expect(row().get('.plan-result-week-title').text()).toBe('Daily goal')
    expect(
      row()
        .findAll('.filter-chip')
        .map((chip) => chip.text()),
    ).toEqual(['10 XP', '20 XP', '30 XP'])
    expect(row().get('[data-testid="daily-goal-20"]').attributes('aria-pressed')).toBe('true')
    expect(row().get('[data-testid="plan-daily-goal-lessons"]').text()).toBe('Equivalent to 2 new 10 XP lessons')

    await row().get('[data-testid="daily-goal-30"]').trigger('click')
    await flushPromises()
    expect(xp.setDailyGoal).toHaveBeenCalledWith(30)
    expect(row().get('[data-testid="daily-goal-30"]').attributes('aria-pressed')).toBe('true')
    expect(row().get('[data-testid="plan-daily-goal-lessons"]').text()).toBe('Equivalent to 3 new 10 XP lessons')
    expect(wrapper.emitted('dailyGoal')).toEqual([
      ['Daily goal set to 30 XP. You reached today’s goal: +5 XP. New badge: XP Starter'],
    ])
  })

  it('keeps the daily goal it has and says so when a new one cannot be saved', async () => {
    xp.setDailyGoal.mockRejectedValue(new Error('offline'))
    const wrapper = mountResult()
    await flushPromises()

    await wrapper.get('[data-testid="daily-goal-10"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="daily-goal-20"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('.plan-daily-goal [role="alert"]').text()).toBe(
      'Couldn’t confirm your daily goal. Select it again to retry.',
    )
    expect(wrapper.emitted('dailyGoal')).toBeUndefined()
  })

  it('lets learners reconfirm the displayed goal after a response is lost', async () => {
    xp.setDailyGoal.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce({ dailyGoalXp: 20 })
    const wrapper = mountResult()
    await flushPromises()
    await wrapper.get('[data-testid="daily-goal-30"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="daily-goal-20"]').trigger('click')
    await flushPromises()
    expect(xp.setDailyGoal.mock.calls).toEqual([[30], [20]])
    expect(wrapper.find('.plan-daily-goal [role="alert"]').exists()).toBe(false)
  })

  it('lets learners retry loading their daily goal before choosing a new one', async () => {
    xp.dailyGoal.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ dailyGoalXp: 10 })
    const wrapper = mountResult()
    await flushPromises()

    expect(wrapper.get('[data-testid="daily-goal-20"]').attributes('disabled')).toBeDefined()
    await wrapper.get('.plan-daily-goal [role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="daily-goal-10"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="daily-goal-20"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.plan-daily-goal [role="alert"]').exists()).toBe(false)
  })

  it('names the level the learner was placed at as an HSK code with its word, in the interface language', async () => {
    const plan = learningPlan()
    const wrapper = mountResult({ ...plan, level: { ...NEW_LEVEL } })
    expect(wrapper.get('.plan-result-level').text()).toBe('Pre-HSK (New)')

    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.plan-result-level').text()).toBe('HSK 之前（零基础）')
    i18n.global.locale.value = 'ms'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.plan-result-level').text()).toBe('Pra-HSK (Baharu)')
  })
})
