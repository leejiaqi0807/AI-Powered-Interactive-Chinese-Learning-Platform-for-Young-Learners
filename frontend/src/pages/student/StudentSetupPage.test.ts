import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { RouterView } from 'vue-router'

import type { aiHelperApi } from '@/api/ai'
import { setAccessToken } from '@/api/http'
import type { levelCheckApi, xpApi } from '@/api/learn'
import type { planApi } from '@/api/plan'
import { receiveDataChange, refreshPlatformDay, studyVersion } from '@/composables/dataChanges'
import { setLocale } from '@/plugins/i18n'
import { testRouter, mountAtRoute } from '@/test/routes'
import { itemAt } from '@/test/itemAt'
import { acceptReport, apiStatusError, buttonNamed, canUnload, checkChoice, deferred } from '@/test/helpers'
import {
  checkDone,
  checkStep,
  homeView,
  learningPlan,
  planOptions,
  planSummary,
  planWithClassChoice,
} from '@/test/planFixtures'

const api = vi.hoisted(() => ({
  options: vi.fn<typeof planApi.options>(),
  overview: vi.fn<typeof planApi.overview>(),
  home: vi.fn<typeof planApi.home>(),
  plan: vi.fn<typeof planApi.plan>(),
  build: vi.fn<typeof planApi.build>(),
  updateGoal: vi.fn<typeof planApi.updateGoal>(),
  skip: vi.fn<typeof planApi.skip>(),
  confirm: vi.fn<typeof planApi.confirm>(),
  pickClass: vi.fn<typeof planApi.pickClass>(),
  next: vi.fn<typeof levelCheckApi.next>(),
  dailyGoal: vi.fn<typeof xpApi.dailyGoal>(),
  setDailyGoal: vi.fn<typeof xpApi.setDailyGoal>(),
  report: vi.fn<typeof aiHelperApi.report>(),
}))

vi.mock('@/api/ai', () => ({ aiHelperApi: { report: api.report } }))
vi.mock('@/api/plan', () => ({
  planApi: {
    options: api.options,
    overview: api.overview,
    home: api.home,
    plan: api.plan,
    build: api.build,
    updateGoal: api.updateGoal,
    skip: api.skip,
    confirm: api.confirm,
    pickClass: api.pickClass,
  },
}))
vi.mock('@/api/learn', () => ({
  levelCheckApi: { next: api.next },
  xpApi: { dailyGoal: api.dailyGoal, setDailyGoal: api.setDailyGoal },
}))

import StudentSetupPage from './StudentSetupPage.vue'

function mountPage() {
  return mountAtRoute(StudentSetupPage, '/student/setup')
}

async function primary(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="setup-primary"]').trigger('click')
  await flushPromises()
}

async function pick(wrapper: VueWrapper, group: string, value: string): Promise<void> {
  await wrapper.get(`[data-testid="${group}"] [data-value="${value}"]`).trigger('click')
}

async function chooseTravel(wrapper: VueWrapper): Promise<void> {
  await primary(wrapper)
  await pick(wrapper, 'reason-choices', 'TRAVEL')
  await primary(wrapper)
}

/** Welcome → why (travel) → goal (order food, own words) → the date and the daily time → how much Mandarin. */
async function answerTheGoal(wrapper: VueWrapper): Promise<void> {
  await chooseTravel(wrapper)
  await pick(wrapper, 'goal-choices', 'ORDER_FOOD')
  await wrapper.get('textarea').setValue('I am going to Shanghai in July.')
  await primary(wrapper)
  await wrapper.get('[data-testid="date-field"]').trigger('click')
  await wrapper.get('[data-testid="goal-date-picker"] [data-day="2026-07-18"]').trigger('click')
  await wrapper.get('[data-testid="calendar-use"]').trigger('click')
  await primary(wrapper)
}

async function startWithoutCheck(wrapper: VueWrapper): Promise<void> {
  await pick(wrapper, 'self-level-choices', 'NEW')
  await primary(wrapper)
  await primary(wrapper)
}

async function buildTravelPlan(wrapper: VueWrapper): Promise<void> {
  await answerTheGoal(wrapper)
  await startWithoutCheck(wrapper)
  await flushPromises()
}

async function startLevelCheck(wrapper: VueWrapper): Promise<void> {
  await answerTheGoal(wrapper)
  await pick(wrapper, 'self-level-choices', 'NOT_SURE')
  await primary(wrapper)
}

async function completeLevelCheck(wrapper: VueWrapper): Promise<void> {
  await startLevelCheck(wrapper)
  await checkChoice(wrapper, 1)
  await wrapper.get('[data-testid="continue"]').trigger('click')
  await flushPromises()
}

async function editTravelPlan() {
  const { wrapper } = await mountPage()
  await buildTravelPlan(wrapper)
  await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
  await flushPromises()
  return wrapper
}

/** The refusal once another tab or device has replaced the draft or started a plan. */
function planChanged() {
  return apiStatusError(409, 'Your learning plan changed while this request was running. Reload it and try again.')
}

function draftOfAnotherTab() {
  return learningPlan({ id: 7, goal: { ...learningPlan().goal, title: 'Goal of another tab' } })
}

describe('StudentSetupPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    api.options.mockResolvedValue(planOptions())
    api.overview.mockResolvedValue({ plan: null })
    api.plan.mockResolvedValue(null)
    api.home.mockResolvedValue(homeView({ setupState: 'NOT_STARTED' }))
    const plan = learningPlan()
    api.build.mockResolvedValue(plan)
    api.skip.mockResolvedValue(undefined)
    api.confirm.mockResolvedValue(plan)
    api.dailyGoal.mockResolvedValue({ dailyGoalXp: 20 })
  })

  it('walks from the goal through the level check to the plan and its path', async () => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone())
    const { wrapper, router } = await mountPage()

    await startLevelCheck(wrapper)

    // Not sure uses the server's default HSK 1 starting point.
    expect(api.next).toHaveBeenCalledWith(undefined, [], undefined)
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Level check')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Press 1–2 to choose · Enter to check')
    await checkChoice(wrapper, 1)
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Nice!')
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()

    // The headline is the result: no repeated level below it and no scoring rules.
    const done = wrapper.get('[data-testid="level-check-done"]')
    expect(done.get('h2').text()).toBe('Your starting level: HSK 1 (Basic)')
    expect(done.text()).toBe('Your starting level: HSK 1 (Basic)')
    await primary(wrapper)

    // Focus: listening is suggested because it was new in the check.
    expect(wrapper.get('[data-testid="focus-suggested"]').text()).toBe('Suggested from your level check.')
    await pick(wrapper, 'focus-choices', 'LISTENING')
    await primary(wrapper)
    await flushPromises()

    expect(api.build).toHaveBeenCalledOnce()
    const payload = itemAt(api.build.mock.calls, 0)[0]
    expect(payload.goal).toEqual({
      reason: 'TRAVEL',
      reasonText: null,
      goals: ['ORDER_FOOD'],
      goalText: 'I am going to Shanghai in July.',
      deadline: '2026-07-18',
      pace: 'HOURS_1_TO_2',
      focus: ['LISTENING'],
    })
    expect(payload.levelCheck).toEqual({
      selfLevel: 'NOT_SURE',
      skipped: false,
      runToken: 'signed-result',
      answers: [{ questionId: 1, optionId: 12 }],
    })

    // The result shows the level, what it means and the typical week at once.
    const result = wrapper.get('[data-testid="plan-result"]')
    expect(result.text()).toContain('Travel to Shanghai')
    expect(result.text()).toContain('AI-assisted summary. AI can make mistakes. Is this right?')
    expect(result.text()).toContain('Topics with correct answers')
    expect(result.text()).toContain('1–2 hours a day')
    await primary(wrapper)
    expect(wrapper.get('[data-testid="plan-path"]').text()).toContain('Learn · Unit 1 · Say hello')
    expect(wrapper.get('[data-testid="path-ai"]').text()).toContain('AI-assisted')
    expect(wrapper.get('[data-testid="path-ai"] [data-testid="plan-report"]').text()).toBe('Report')
    expect(wrapper.text()).toContain('Your 10 weeks')
    expect(wrapper.text()).toContain('How you’ll know it’s working')
    expect(wrapper.text()).toContain('Retake the level check')
    // "Start my path" makes the setup's draft the learner's plan.
    expect(api.confirm).not.toHaveBeenCalled()
    await primary(wrapper)
    expect(api.confirm).toHaveBeenCalledExactlyOnceWith(learningPlan().id)
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('picks the goal date on a calendar and shows it in the same row, with the hours it makes', async () => {
    const { wrapper } = await mountPage()
    await chooseTravel(wrapper)
    await wrapper.get('textarea').setValue('I am going to Shanghai in July.')
    expect(wrapper.text()).toContain('31 / 200')
    await primary(wrapper)

    // Neither a date nor "No date" yet: Continue waits, and the footer says for what.
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.focus-footer').text()).toContain('Pick a target date or choose “No date” to continue.')

    // 1–2 hours is chosen to start with; the four bands come from the server.
    expect(wrapper.get('[data-testid="pace-choices"] [data-value="HOURS_1_TO_2"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.findAll('[data-testid="pace-choices"] .plan-choice-label').map((label) => label.text())).toEqual([
      'Under 30 min',
      '30–60 min',
      '1–2 hours',
      '2+ hours',
    ])

    await wrapper.get('[data-testid="date-field"]').trigger('click')
    // Queried again after every change: the test's Teleport stub renders the dialog's content anew.
    const calendar = () => wrapper.get('[data-testid="goal-date-picker"]')
    const day = (date: string) => calendar().get(`[data-day="${date}"]`)
    expect(calendar().text()).toContain('Pick your target date')
    expect(
      calendar()
        .findAll('.plan-calendar-title')
        .map((title) => title.text()),
    ).toEqual(['May 2026', 'June 2026', 'July 2026'])
    // Today is ringed but cannot be the goal date; the days before it cannot either.
    expect(day('2026-05-18').classes()).toContain('is-today')
    expect(day('2026-05-18').attributes('disabled')).toBeDefined()
    expect(day('2026-05-10').attributes('disabled')).toBeDefined()
    // No date yet: nothing is picked and "Use this date" waits for a day.
    expect(calendar().findAll('.plan-calendar-day.is-picked')).toHaveLength(0)
    expect(calendar().findAll('.plan-calendar-day.is-path')).toHaveLength(0)
    expect(calendar().get('[data-testid="calendar-picked"]').text()).toBe('No date picked yet')
    expect(calendar().get('[data-testid="calendar-use"]').attributes('disabled')).toBeDefined()

    await calendar().get('[data-testid="calendar-later"]').trigger('click')
    expect(calendar().get('.plan-calendar-day[tabindex="0"]').attributes('data-day')).toBe('2026-06-01')
    await day('2026-06-01').trigger('keydown', { key: 'ArrowRight' })
    expect(calendar().get('.plan-calendar-day[tabindex="0"]').attributes('data-day')).toBe('2026-06-02')
    expect(calendar().get('[data-testid="calendar-use"]').attributes('disabled')).toBeDefined()
    await calendar().get('[data-testid="calendar-earlier"]').trigger('click')

    await day('2026-07-18').trigger('click')
    expect(day('2026-07-18').classes()).toContain('is-picked')
    expect(day('2026-06-30').classes()).toContain('is-path')
    expect(day('2026-07-19').classes()).not.toContain('is-path')
    expect(calendar().get('[data-testid="calendar-picked"] strong').text()).toBe('Sat 18 Jul 2026')
    expect(calendar().get('[data-testid="calendar-picked"]').text()).toContain('· 61 days from today')
    await calendar().get('[data-testid="calendar-use"]').trigger('click')

    expect(wrapper.find('[data-testid="goal-date-picker"]').exists()).toBe(false)
    // The row keeps its shape: the field shows the date and the days to go, "No date" stays beside it.
    expect(wrapper.get('[data-testid="date-field"]').text()).toBe('Sat 18 Jul 2026 · 61 days to go')
    expect(wrapper.get('[data-testid="date-none"]').attributes('aria-pressed')).toBe('false')
    // The line says what the two choices add up to, without repeating the date and the days.
    expect(wrapper.get('[data-testid="study-line"]').text()).toBe('1–2 hours a day adds up to 61–122 hours of Chinese.')
    await pick(wrapper, 'pace-choices', 'MINUTES_30_TO_60')
    expect(wrapper.get('[data-testid="study-line"]').text()).toBe(
      '30–60 min a day adds up to 30.5–61 hours of Chinese.',
    )
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeUndefined()

    // The field reopens the calendar with the picked day still picked.
    await wrapper.get('[data-testid="date-field"]').trigger('click')
    expect(wrapper.get('[data-testid="goal-date-picker"] [data-day="2026-07-18"]').classes()).toContain('is-picked')
    expect(wrapper.get('[data-testid="calendar-use"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="goal-date-picker"] [data-day="2026-06-01"]').trigger('click')
    await wrapper.get('[data-testid="calendar-use"]').trigger('click')
    expect(wrapper.get('[data-testid="date-field"]').text()).toBe('Mon 1 Jun 2026 · 14 days to go')
  })

  it('keeps one enabled calendar day in the tab order across month ends and midnight', async () => {
    api.options.mockResolvedValue({ ...planOptions(), today: '2028-01-30' })
    const { wrapper } = await mountPage()
    await chooseTravel(wrapper)
    await primary(wrapper)
    await wrapper.get('[data-testid="date-field"]').trigger('click')
    await wrapper.get('[data-day="2028-01-31"]').trigger('click')
    const focused = '.plan-calendar-day[tabindex="0"]:enabled'
    async function move(key: string, day: string) {
      await wrapper.get(focused).trigger('keydown', { key })
      expect(wrapper.findAll(focused).map((button) => button.attributes('data-day'))).toEqual([day])
    }
    await move('ArrowLeft', '2028-01-31')
    await move('PageDown', '2028-02-29')
    await move('ArrowDown', '2028-03-07')
    await move('PageDown', '2028-04-07')
    await move('ArrowUp', '2028-03-31')
    await move('PageUp', '2028-02-29')
    await move('PageUp', '2028-01-31')
    expect(wrapper.get('[aria-pressed="true"].plan-calendar-day').attributes('data-day')).toBe('2028-01-31')

    api.options.mockResolvedValue({ ...planOptions(), today: '2028-01-31' })
    refreshPlatformDay()
    await flushPromises()
    expect(wrapper.get(focused).attributes('data-day')).toBe('2028-02-01')
    expect(wrapper.get('[data-testid="calendar-use"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.plan-calendar-day.is-picked').exists()).toBe(false)
  })

  it('clears a date that expired while the learner was deciding whether to leave setup', async () => {
    const { wrapper } = await mountPage()
    await chooseTravel(wrapper)
    await primary(wrapper)
    await wrapper.get('[data-testid="date-field"]').trigger('click')
    await wrapper.get('[data-day="2026-05-19"]').trigger('click')
    await wrapper.get('[data-testid="calendar-use"]').trigger('click')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    api.options.mockResolvedValue({ ...planOptions(), today: '2026-05-19' })
    refreshPlatformDay()
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')

    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="date-field"]').text()).toBe('Pick a day on the calendar')
    expect(api.skip).not.toHaveBeenCalled()
  })

  it('goes on without a date and says the plan follows the learner’s pace', async () => {
    const { wrapper } = await mountPage()
    await chooseTravel(wrapper)
    await primary(wrapper)

    await wrapper.get('[data-testid="date-none"]').trigger('click')
    expect(wrapper.get('[data-testid="date-none"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="study-line"]').text()).toBe(
      'No date: your plan follows your pace. You can add a date any time.',
    )
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeUndefined()

    await primary(wrapper)
    await startWithoutCheck(wrapper)
    await flushPromises()
    expect(itemAt(api.build.mock.calls, 0)[0].goal.deadline).toBeNull()
  })

  it('chooses "No date" from the calendar too', async () => {
    const { wrapper } = await mountPage()
    await chooseTravel(wrapper)
    await primary(wrapper)

    await wrapper.get('[data-testid="date-field"]').trigger('click')
    await wrapper.get('[data-testid="calendar-no-date"]').trigger('click')

    expect(wrapper.find('[data-testid="goal-date-picker"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="date-none"]').attributes('aria-pressed')).toBe('true')
  })

  it('keeps the top bar moving forward through the level check instead of starting it again', async () => {
    const answered = { correct: true, skipped: false, correctAnswer: 'Hello', explanation: null }
    api.next
      .mockResolvedValueOnce(checkStep())
      .mockResolvedValueOnce(checkStep({ feedback: answered, answeredCount: 1 }))
      .mockResolvedValueOnce(checkDone({ answeredCount: 2 }))
    const { wrapper } = await mountPage()
    const bar = () => Number(wrapper.get('[role="progressbar"]').attributes('aria-valuenow'))
    const next = async () => {
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
    }

    // The four steps before the check take the bar to 80%.
    expect(bar()).toBe(0)
    await answerTheGoal(wrapper)
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Your plan')
    expect(bar()).toBe(80)
    await pick(wrapper, 'self-level-choices', 'NOT_SURE')
    await primary(wrapper)

    // The check goes on from there, a question at a time.
    const first = bar()
    expect(first).toBeGreaterThan(80)
    await checkChoice(wrapper, 1)
    expect(bar()).toBe(first)
    await next()
    const second = bar()
    expect(second).toBeGreaterThan(first)
    expect(second).toBeLessThan(100)
    await checkChoice(wrapper, 1)
    await next()

    // Only the result of the check fills the bar, and the steps after it leave it full.
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Level check')
    expect(bar()).toBe(100)
    await primary(wrapper)
    expect(bar()).toBe(100)
  })

  it('holds the top bar where the steps left it until the first question of the check is in', async () => {
    const first = deferred<ReturnType<typeof checkStep>>()
    api.next.mockReturnValueOnce(first.promise)
    const { wrapper } = await mountPage()
    const bar = () => Number(wrapper.get('[role="progressbar"]').attributes('aria-valuenow'))
    await startLevelCheck(wrapper)

    expect(bar()).toBe(80)
    first.resolve(checkStep())
    await flushPromises()
    expect(bar()).toBeGreaterThan(80)
  })

  it('names the levels by HSK code and word, and says how long the check is', async () => {
    const { wrapper } = await mountPage()
    await answerTheGoal(wrapper)

    const choices = wrapper
      .findAll('[data-testid="self-level-choices"] .plan-choice-head')
      .map((head) => [head.get('.plan-choice-label').text(), head.find('.tag').exists() ? head.get('.tag').text() : ''])
    expect(choices).toEqual([
      ['Pre-HSK', 'New'],
      ['HSK 1', 'Basic'],
      ['HSK 2', 'Survival'],
      ['HSK 3', 'Conversational'],
      ['HSK 4+', 'Confident'],
      ['Not sure', ''],
    ])
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('Up to 8 short questions')
    await pick(wrapper, 'self-level-choices', 'NOT_SURE')
    expect(wrapper.text()).toContain('Up to 8 short questions')
    expect(wrapper.get('[data-testid="setup-primary"]').text()).toBe('Start the level check')
    await pick(wrapper, 'self-level-choices', 'BEGINNER_1')
    expect(wrapper.text()).not.toContain('Up to 8 short questions')
    expect(wrapper.get('[data-testid="setup-primary"]').text()).toBe('Continue')
  })

  it('starts a learner who picks Pre-HSK from the first lesson, without a level check', async () => {
    api.build.mockResolvedValue(
      learningPlan({
        level: {
          placed: 'NEW_TO_MANDARIN',
          selfSelected: true,
          target: 'BEGINNER_1',
          targetReached: false,
          knownSkills: [],
          newSkills: [],
        },
      }),
    )
    const { wrapper } = await mountPage()
    await answerTheGoal(wrapper)

    await pick(wrapper, 'self-level-choices', 'NEW')
    expect(wrapper.get('[data-testid="setup-primary"]').text()).toBe('Continue')
    await primary(wrapper)
    await pick(wrapper, 'focus-choices', 'LISTENING')
    await primary(wrapper)
    expect(api.next).not.toHaveBeenCalled()

    // The plan is built from the first lesson, under the plan's own label.
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Your plan')
    expect(wrapper.find('#plan-building-title').exists()).toBe(false)
    await flushPromises()
    expect(itemAt(api.build.mock.calls, 0)[0].levelCheck).toEqual({
      selfLevel: 'NEW_TO_MANDARIN',
      skipped: true,
      answers: [],
    })

    // A self-selected level has no assessed skills.
    expect(wrapper.get('.plan-result-level').text()).toBe('Pre-HSK (New)')
    expect(wrapper.get('[data-testid="plan-result-skipped"]').text()).toContain('Your starting point')
    expect(wrapper.find('[data-testid="plan-result-known"]').exists()).toBe(false)
  })

  it.each([
    ['BEGINNER_1', 'A_LITTLE', 'HSK 1'],
    ['BEGINNER_2', 'THE_BASICS', 'HSK 2'],
    ['ELEMENTARY', 'ELEMENTARY', 'HSK 3'],
    ['INTERMEDIATE', 'INTERMEDIATE', 'HSK 4+'],
  ] as const)(
    'places %s directly and preserves the selected level when returning from focus',
    async (level, selfLevel, label) => {
      api.build.mockResolvedValue(
        learningPlan({
          level: {
            placed: level,
            selfSelected: true,
            target: level,
            targetReached: false,
            knownSkills: [],
            newSkills: [],
          },
        }),
      )
      const { wrapper } = await mountPage()
      await answerTheGoal(wrapper)
      await pick(wrapper, 'self-level-choices', level)
      await primary(wrapper)
      expect(wrapper.get('h2').text()).toBe('What do you want to get better at?')
      await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
      expect(wrapper.get(`[data-value="${level}"]`).attributes('aria-pressed')).toBe('true')
      await primary(wrapper)
      await primary(wrapper)
      expect(api.next).not.toHaveBeenCalled()
      expect(api.build.mock.calls[0]![0].levelCheck).toEqual({ selfLevel, skipped: true, answers: [] })
      expect(wrapper.get('.plan-result-level').text()).toContain(label)
      expect(wrapper.get('.plan-ladder-rung .tag.is-strong').element.closest('li')?.textContent).toContain(label)
      expect(wrapper.get('[data-testid="plan-result-skipped"]').text()).not.toContain('first lesson')
    },
  )

  it('offers manual placement when no question exists, without reporting the default level as a result', async () => {
    api.next.mockResolvedValueOnce(checkDone({ answeredCount: 0, maxQuestions: 0, result: null }))
    const { wrapper } = await mountPage()
    await startLevelCheck(wrapper)
    await flushPromises()
    expect(wrapper.text()).toContain('There aren’t enough questions')
    expect(wrapper.find('[data-testid="level-check-done"]').exists()).toBe(false)
    await startWithoutCheck(wrapper)
    expect(api.build.mock.calls[0]![0].levelCheck).toEqual({ selfLevel: 'NEW_TO_MANDARIN', skipped: true, answers: [] })
  })

  it('can leave an in-progress check to choose a starting level without losing the goal', async () => {
    api.next.mockResolvedValueOnce(checkStep())
    const { wrapper } = await mountPage()
    await startLevelCheck(wrapper)
    await wrapper.get('[data-testid="change-level"]').trigger('click')
    await pick(wrapper, 'self-level-choices', 'ELEMENTARY')
    await primary(wrapper)
    await primary(wrapper)
    const { goal, levelCheck } = api.build.mock.calls[0]![0]
    expect(goal).toMatchObject({ reason: 'TRAVEL', goals: ['ORDER_FOOD'], deadline: '2026-07-18' })
    expect(levelCheck).toEqual({ selfLevel: 'ELEMENTARY', skipped: true, answers: [] })
    expect(api.next).toHaveBeenCalledOnce()
  })

  it('returns from pace to the level picker and keeps the completed result until the learner changes level', async () => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone({ runToken: 'signed' }))
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)
    const back = () => wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await back()
    await back()
    await flushPromises()
    await primary(wrapper)
    expect(wrapper.find('[data-testid="self-level-choices"]').exists()).toBe(true)
    await primary(wrapper)
    expect(wrapper.find('[data-testid="level-check-done"]').exists()).toBe(true)
    expect(api.next).toHaveBeenCalledTimes(2)
    await primary(wrapper)
    await primary(wrapper)
    expect(api.build.mock.calls[0]![0].levelCheck).toMatchObject({
      selfLevel: 'NOT_SURE',
      skipped: false,
      runToken: 'signed',
    })
  })

  it('drops the previous check and suggestion when switching to an explicit level', async () => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone({ runToken: 'signed' }))
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await pick(wrapper, 'self-level-choices', 'INTERMEDIATE')
    await primary(wrapper)
    expect(wrapper.find('[data-testid="focus-suggested"]').exists()).toBe(false)
    await primary(wrapper)
    expect(api.build.mock.calls[0]![0].levelCheck).toEqual({ selfLevel: 'INTERMEDIATE', skipped: true, answers: [] })
  })

  it('sets the daily goal from the plan result and confirms it', async () => {
    api.setDailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)

    expect(wrapper.get('[data-testid="daily-goal-20"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-testid="daily-goal-30"]').trigger('click')
    await flushPromises()
    expect(api.setDailyGoal).toHaveBeenCalledWith(30)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Daily goal set to 30 XP.')
  })

  it('refreshes the plan’s daily goal after a change on another tab without rebuilding the plan', async () => {
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    api.dailyGoal.mockResolvedValue({ dailyGoalXp: 30 })
    receiveDataChange()
    await flushPromises()
    expect(wrapper.get('[data-testid="daily-goal-30"]').attributes('aria-pressed')).toBe('true')
    expect(api.build).toHaveBeenCalledOnce()
    expect(api.setDailyGoal).not.toHaveBeenCalled()
  })

  it('requires a written reason for Other and keeps it when returning from the goals', async () => {
    const { wrapper } = await mountPage()
    await primary(wrapper)
    await pick(wrapper, 'reason-choices', 'OTHER')
    const reason = () => wrapper.get<HTMLInputElement>('input[id$="-reason-text"]')
    await reason().setValue('   ')
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    await reason().setValue('\u200B　\u2060')
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    await reason().setValue('Speak with my grandparents')
    await primary(wrapper)
    expect(wrapper.find('[data-testid="goal-choices"]').exists()).toBe(true)
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    expect(reason().element.value).toBe('Speak with my grandparents')
  })

  it('abandons pending dates and unsaved goal changes without rebuilding the draft', async () => {
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    const edit = () => wrapper.get('[data-testid="edit-goal-dialog"]')
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await edit().get('[data-testid="date-field"]').trigger('click')
    const calendar = () => wrapper.get('[data-testid="goal-date-picker"]')
    await flushPromises()
    await calendar().get('[data-day="2026-07-19"]').trigger('click')
    expect(calendar().get('[data-day="2026-07-19"]').attributes('aria-pressed')).toBe('true')
    await calendar().get('.overlay-footer button.btn-secondary').trigger('click')
    expect(wrapper.find('[data-testid="goal-date-picker"]').exists()).toBe(false)
    expect(edit().get('[data-testid="date-field"]').text()).toBe('Sat 18 Jul 2026')
    await edit().get('[data-testid="date-none"]').trigger('click')
    await edit().get('.overlay-footer button.btn-secondary').trigger('click')
    expect(wrapper.find('[data-testid="edit-goal-dialog"]').exists()).toBe(false)
    expect(api.updateGoal).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    expect(edit().get('[data-testid="date-field"]').text()).toBe('Sat 18 Jul 2026')
  })
  it('rebuilds the plan with an edited goal and date, and keeps the level', async () => {
    api.updateGoal.mockResolvedValue(learningPlan({ goal: { ...learningPlan().goal, title: 'Eat well in Shanghai' } }))
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)

    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    const dialog = () => wrapper.get('[data-testid="edit-goal-dialog"]')
    expect(dialog().get('[data-testid="date-field"]').text()).toBe('Sat 18 Jul 2026')
    expect(dialog().get('[data-testid="study-line"]').text()).toBe(
      '61 days × 1–2 hours a day = 61–122 hours of Chinese',
    )
    await dialog().get('[data-testid="goal-choices"] [data-value="ASK_DIRECTIONS"]').trigger('click')
    await dialog().get('[data-testid="date-none"]').trigger('click')
    expect(dialog().get('[data-testid="study-line"]').text()).toBe('No date: your plan follows your pace.')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()

    expect(api.updateGoal).toHaveBeenCalledWith(
      expect.objectContaining({ goals: ['ORDER_FOOD', 'ASK_DIRECTIONS'], deadline: null }),
      'en',
      { basePlanId: 1, operationId: expect.any(String), draftOnly: true },
    )
    // Only a new build would place the learner again.
    expect(api.build).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="plan-result"]').text()).toContain('Eat well in Shanghai')
  })

  it('reuses the original draft update when the same edit is reopened in a different language', async () => {
    api.updateGoal.mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce(learningPlan({ id: 2 }))
    const wrapper = await editTravelPlan()
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Back').trigger('click')
    setLocale('zh-CN')
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal.mock.calls[1]).toEqual(api.updateGoal.mock.calls[0])
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
  })

  it('keeps the class the learner picks first with the plan before it starts', async () => {
    const built = planWithClassChoice()
    api.build.mockResolvedValue(built)
    api.pickClass.mockImplementation(async (classId: number | null) => ({ ...built, pickedClassId: classId }))
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)

    expect(wrapper.get('.plan-road-fork .plan-road-title').text()).toBe('Then: pick a class for your trip')
    await wrapper.get('[data-testid="pick-class-23"]').trigger('click')
    await flushPromises()
    expect(api.pickClass).toHaveBeenCalledWith(23, { basePlanId: learningPlan().id, draftOnly: true })
    expect(wrapper.get('[data-testid="pick-class-23"]').text()).toBe('Picked')
    expect(wrapper.find('[data-testid="pick-error"]').exists()).toBe(false)
  })

  it('remembers a report sent from the result on the path, where the same plan could be reported again', async () => {
    api.report.mockImplementation(acceptReport)
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    await wrapper.get('[data-testid="plan-result"] [data-testid="plan-report"]').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()
    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({ featureKey: 'LEARNING_PLAN', learningPlanId: learningPlan().id }),
      expect.any(String),
    )

    await primary(wrapper)
    expect(wrapper.get('[data-testid="path-ai"] [data-testid="plan-reported"]').text()).toBe('Reported')
    expect(wrapper.find('[data-testid="plan-report"]').exists()).toBe(false)
  })

  it('says a plan built from rules is built from the answers, with no AI label or Pick this first', async () => {
    api.build.mockResolvedValue({ ...planWithClassChoice(), aiAssisted: false })
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)

    expect(wrapper.find('[data-testid="path-ai"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pick-class-22"]').exists()).toBe(false)
    // With nothing to pick, the fork names the classes instead of asking for a pick.
    expect(wrapper.get('.plan-road-fork .plan-road-title').text()).toBe('Then: a class for your trip')
    expect(wrapper.text()).toContain('Your plan was built from your answers using the course rules.')
  })

  it('sends a learner who already has a plan to My learning plan instead of starting over', async () => {
    api.overview.mockResolvedValue({ plan: planSummary() })
    const { wrapper, router } = await mountPage()

    expect(router.currentRoute.value.name).toBe('student-plan')
    // Nothing of the first-time setup was offered meanwhile: no "Let's start", no "Set up later".
    expect(wrapper.find('[data-testid="setup-primary"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="setup-secondary"]').exists()).toBe(false)
    expect(api.build).not.toHaveBeenCalled()
    expect(api.skip).not.toHaveBeenCalled()
  })

  it('stays on the setup it just finished, with the plan it built', async () => {
    api.overview.mockResolvedValueOnce({ plan: null }).mockResolvedValue({ plan: planSummary() })
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)

    expect(api.overview).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe('student-setup')
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
  })

  it('sets the plan up later from the welcome screen, after asking', async () => {
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Set up your plan later?')
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Set up later')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.skip).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it.each(['skip', 'confirm'] as const)(
    'can reopen Home without repeating a saved setup %s if navigation stops',
    async (action) => {
      const { wrapper, router } = await mountPage()
      if (action === 'confirm') {
        await buildTravelPlan(wrapper)
        await primary(wrapper)
      }
      const unblock = router.beforeEach((to) => to.name !== 'student-home')
      if (action === 'skip') {
        await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
        await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      } else {
        await primary(wrapper)
      }
      await flushPromises()
      expect(api[action]).toHaveBeenCalledOnce()
      expect(router.currentRoute.value.name).toBe('student-setup')
      expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
      expect(wrapper.get('[role="alert"]').text()).toContain('We couldn’t open that page.')
      unblock()
      await buttonNamed(wrapper, 'Home').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('student-home')
      expect(api[action]).toHaveBeenCalledOnce()
    },
  )

  it('asks over the page when × is pressed before the plan is built', async () => {
    const { wrapper, router } = await mountPage()
    await primary(wrapper)

    // The step stays behind the dialog; Keep going closes it.
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Set up your plan later?')
    expect(dialog.text()).toContain('Your answers so far aren’t saved.')
    expect(wrapper.find('[data-testid="reason-choices"]').exists()).toBe(true)
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-setup')
  })

  it('asks the same on Back or a reload once a question is answered, not before and not about a built plan', async () => {
    const { wrapper, router } = await mountPage()
    await primary(wrapper)
    expect(canUnload()).toBe(true)
    await pick(wrapper, 'reason-choices', 'TRAVEL')
    expect(canUnload()).toBe(false)

    await router.push({ name: 'student-home' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-setup')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Your answers so far aren’t saved.')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="reason-choices"] [data-value="TRAVEL"]').attributes('aria-pressed')).toBe('true')

    await router.push({ name: 'student-home' })
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.skip).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe('student-home')
    wrapper.unmount()

    // The built draft waits on the server for a day, so nothing is lost.
    const built = await mountPage()
    await buildTravelPlan(built.wrapper)
    expect(canUnload()).toBe(true)
    await built.router.push({ name: 'student-home' })
    expect(built.router.currentRoute.value.name).toBe('student-home')
  })

  it('keeps a saved draft when leaving an unsaved goal edit, with a chance to stay', async () => {
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await flushPromises()
    expect(canUnload()).toBe(true)
    const goal = wrapper.get('[data-testid="edit-goal-dialog"] textarea')
    await goal.setValue('Speak with the hotel staff.')
    expect(canUnload()).toBe(false)

    await router.push({ name: 'student-plan' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-setup')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('changes to your goal')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="edit-goal-dialog"] textarea').element.value).toBe(
      'Speak with the hotel staff.',
    )

    await router.push({ name: 'student-plan' })
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-plan')
    expect(api.skip).not.toHaveBeenCalled()
    expect(api.updateGoal).not.toHaveBeenCalled()
  })

  it('keeps the answers through an outage, and does not offer what the server could not save', async () => {
    const { wrapper, router } = await mountPage()
    await chooseTravel(wrapper)
    await router.replace({ name: 'maintenance' })
    await flushPromises()
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Stay here to keep your answers and try again')
    expect(dialog.text()).not.toContain('Set up later')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="goal-choices"]').exists()).toBe(true)

    await router.replace({ name: 'maintenance' })
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('maintenance')
    expect(api.skip).not.toHaveBeenCalled()
  })

  it('makes it clear that leaving the level check skips the whole setup', async () => {
    api.next.mockResolvedValueOnce(checkStep())
    const { wrapper, router } = await mountPage()
    await startLevelCheck(wrapper)

    const close = wrapper.get('[data-testid="focus-close"]')
    expect(close.text()).toBe('Skip plan setup')
    await close.trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Your answers so far aren’t saved.')
    expect(api.skip).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.skip).toHaveBeenCalledOnce()
    expect(api.build).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it.each(['result', 'path'])('asks before leaving once the plan is built, on the %s', async (screen) => {
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    if (screen === 'path') await primary(wrapper)

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Discard this draft plan?')
    expect(dialog.text()).toContain(
      'Leaving will discard this draft and its answers. You can build a new plan from Home.',
    )
    // The button says what leaving now loses.
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Discard draft')
    expect(router.currentRoute.value.name).toBe('student-setup')

    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    // The draft that was not started is discarded.
    expect(api.skip).toHaveBeenCalledOnce()
    expect(api.confirm).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('rebuilds the displayed draft with its self-selected level when it is too old to start', async () => {
    api.updateGoal.mockResolvedValueOnce(learningPlan({ id: 2 }))
    api.confirm
      .mockRejectedValueOnce(apiStatusError(409, 'This plan was built more than a day ago. Build it again.'))
      .mockResolvedValueOnce(learningPlan())
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)

    await primary(wrapper)
    expect(router.currentRoute.value.name).toBe('student-setup')
    expect(wrapper.get('[data-testid="plan-start-error"]').text()).toContain(
      'This plan was built more than a day ago. Build it again.',
    )
    await wrapper.get('[data-testid="setup-build-again"]').trigger('click')
    await flushPromises()

    expect(api.build).toHaveBeenCalledOnce()
    const { operationId, goal, language } = itemAt(api.build.mock.calls, 0)[0]
    expect(api.updateGoal).toHaveBeenCalledExactlyOnceWith(goal, language, {
      basePlanId: learningPlan().id,
      draftOnly: true,
      operationId: expect.any(String),
    })
    expect(api.updateGoal.mock.calls[0]![2].operationId).not.toBe(operationId)
    expect(wrapper.find('[data-testid="plan-start-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
    await primary(wrapper)
    await primary(wrapper)
    expect(api.confirm).toHaveBeenCalledTimes(2)
    expect(api.confirm).toHaveBeenLastCalledWith(2)
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('keeps a replaced draft unconfirmed and shows the one that replaced it, which can be started', async () => {
    api.confirm.mockRejectedValueOnce(planChanged())
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)
    await primary(wrapper)
    expect(wrapper.get('[data-testid="plan-start-error"]').text()).toContain('Your learning plan changed')
    expect(wrapper.find('[data-testid="setup-build-again"]').exists()).toBe(false)

    api.plan.mockResolvedValue(draftOfAnotherTab())
    await wrapper.get('[data-testid="setup-show-latest"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="plan-start-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="plan-result"]').text()).toContain('Goal of another tab')
    expect(wrapper.text()).toContain('Your plan changed. The latest saved version is shown.')
    expect(wrapper.find('[data-testid="edit-goal-dialog"]').exists()).toBe(false)

    await primary(wrapper)
    await primary(wrapper)
    expect(api.confirm).toHaveBeenLastCalledWith(7)
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('shows the latest draft when another tab replaced the one being discarded', async () => {
    api.skip.mockRejectedValueOnce(planChanged())
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    api.plan.mockResolvedValue(draftOfAnotherTab())
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="setup-show-latest"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="plan-result"]').text()).toContain('Goal of another tab')
    expect(wrapper.find('[data-testid="setup-show-latest"]').exists()).toBe(false)
  })

  it('opens My learning plan when another tab started a plan before this one was built', async () => {
    api.build.mockRejectedValueOnce(planChanged())
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    expect(wrapper.text()).toContain('Your learning plan changed')

    api.overview.mockResolvedValue({ plan: planSummary() })
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-plan')
    expect(api.build).toHaveBeenCalledOnce()
  })

  it('builds from the answers given here when another tab only changed the setup', async () => {
    api.build.mockRejectedValueOnce(planChanged())
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)

    api.plan.mockResolvedValue(draftOfAnotherTab())
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.build).toHaveBeenCalledTimes(2)
    expect(itemAt(api.build.mock.calls, 1)[0].goal).toEqual(itemAt(api.build.mock.calls, 0)[0].goal)
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
  })

  it('keeps an edited goal open over the draft that replaced its own, and saves it over that one', async () => {
    const wrapper = await editTravelPlan()
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    api.updateGoal.mockRejectedValueOnce(planChanged()).mockResolvedValueOnce(learningPlan({ id: 8 }))
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()

    const replacement = draftOfAnotherTab()
    api.plan.mockResolvedValue({
      ...replacement,
      goal: { ...replacement.goal, reason: 'STUDY', focus: ['READING'] },
      pace: { key: 'MINUTES_30_TO_60', minMinutesPerDay: 30, maxMinutesPerDay: 60 },
    })
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="setup-goal-conflict"]').text()).toContain('“Goal of another tab”')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).toHaveBeenCalledTimes(2)
    expect(api.updateGoal.mock.lastCall).toEqual([
      expect.objectContaining({
        deadline: null,
        goalText: 'I am going to Shanghai in July.',
        reason: 'STUDY',
        focus: ['READING'],
        pace: 'MINUTES_30_TO_60',
      }),
      'en',
      { basePlanId: 7, operationId: expect.any(String), draftOnly: true },
    ])
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
    expect(api.build).toHaveBeenCalledOnce()
  })

  it('asks for the level again when the draft being edited was discarded and only its level was known', async () => {
    api.plan.mockResolvedValueOnce(learningPlan())
    const { wrapper } = await mountPage()
    await buttonNamed(wrapper, 'Edit my goal').trigger('click')
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    api.updateGoal.mockRejectedValueOnce(planChanged())
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()

    await pick(wrapper, 'self-level-choices', 'NEW')
    await primary(wrapper)
    await primary(wrapper)
    expect(itemAt(api.build.mock.calls, 0)[0].goal).toMatchObject({ deadline: null })
  })

  it('keeps the refusal on screen while the latest plan cannot be read', async () => {
    const wrapper = await editTravelPlan()
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    api.updateGoal.mockRejectedValueOnce(planChanged())
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()

    // First the draft cannot be read, then not even whether there is a plan.
    api.plan.mockRejectedValueOnce(new Error('offline'))
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Your learning plan changed')
    api.overview.mockRejectedValueOnce(new Error('offline'))
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Your learning plan changed')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Your learning plan changed')

    api.plan.mockResolvedValue(draftOfAnotherTab())
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="setup-goal-conflict"]').exists()).toBe(true)
    expect(api.updateGoal).toHaveBeenCalledOnce()
  })

  it('asks for a new date when the plan’s goal date has passed, since the same date cannot be built again', async () => {
    api.confirm.mockRejectedValueOnce(apiStatusError(409, "This plan's goal date has passed. Build it again."))
    api.updateGoal.mockResolvedValue(learningPlan())
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)

    await primary(wrapper)
    expect(router.currentRoute.value.name).toBe('student-setup')
    expect(wrapper.find('[data-testid="setup-build-again"]').exists()).toBe(false)
    await wrapper.get('[data-testid="setup-pick-new-date"]').trigger('click')

    const dialog = () => wrapper.get('[data-testid="edit-goal-dialog"]')
    expect(wrapper.find('[data-testid="plan-start-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="save-rebuild"]').attributes('disabled')).toBeDefined()
    await dialog().get('[data-testid="date-none"]').trigger('click')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()

    expect(api.build).toHaveBeenCalledOnce()
    expect(api.updateGoal).toHaveBeenCalledWith(expect.objectContaining({ deadline: null }), 'en', {
      basePlanId: 1,
      operationId: expect.any(String),
      draftOnly: true,
    })
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
  })

  it('keeps the learner on the path when starting fails for another reason', async () => {
    api.confirm.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)

    await primary(wrapper)
    expect(wrapper.get('[data-testid="plan-start-error"]').text()).toBe(
      'We couldn’t confirm whether your path started. Try again.',
    )
    expect(wrapper.find('[data-testid="setup-build-again"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="setup-primary"]').text()).toBe('Start my path')
    setLocale('zh-CN')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="plan-start-error"]').text()).toBe('暂时无法确认学习路径是否已开启，请重试。')
    expect(api.confirm).toHaveBeenCalledOnce()
  })

  it.each(['confirm', 'skip'] as const)(
    'checks a draft’s saved state after the %s response is lost',
    async (action) => {
      const draft = learningPlan()
      const { wrapper, router } = await mountPage()
      await buildTravelPlan(wrapper)
      await primary(wrapper)
      api[action].mockRejectedValueOnce({ request: {}, message: 'Network Error' })
      if (action === 'confirm') {
        api.plan.mockResolvedValueOnce(draft)
        await primary(wrapper)
        expect(api.plan).toHaveBeenLastCalledWith()
      } else {
        api.home.mockResolvedValueOnce(homeView({ setupState: 'SKIPPED' }))
        await wrapper.get('[data-testid="focus-close"]').trigger('click')
        await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
        await flushPromises()
        expect(api.plan).toHaveBeenCalledTimes(2)
        expect(api.plan).toHaveBeenLastCalledWith(true)
      }
      expect(api[action]).toHaveBeenCalledExactlyOnceWith(draft.id)
      expect(router.currentRoute.value.name).toBe('student-home')
    },
  )

  it('goes on with a built plan after a reload, and can change its goal without the level check again', async () => {
    const waiting = learningPlan()
    api.plan.mockResolvedValueOnce(waiting)
    const { wrapper, router } = await mountPage()

    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
    await buttonNamed(wrapper, 'Edit my goal').trigger('click')
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    api.updateGoal.mockResolvedValueOnce(learningPlan({ id: 2 }))
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal.mock.lastCall?.[2]).toMatchObject({ basePlanId: waiting.id, draftOnly: true })
    expect(api.build).not.toHaveBeenCalled()

    await primary(wrapper)
    await primary(wrapper)
    expect(api.confirm).toHaveBeenCalledExactlyOnceWith(2)
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it.each([
    ['2026-07-18', 'Your goal date is today.'],
    ['2026-07-19', 'Your goal date has passed.'],
  ])('explains why the saved goal date needs replacing after a reload on %s', async (today, message) => {
    api.plan.mockResolvedValueOnce(learningPlan({ today }))
    api.options.mockResolvedValue({ ...planOptions(), today })
    const { wrapper } = await mountPage()
    await buttonNamed(wrapper, 'Edit my goal').trigger('click')
    await flushPromises()
    const dialog = () => wrapper.get('[data-testid="edit-goal-dialog"]')
    expect(dialog().text()).toContain(message)
    expect(dialog().get('[data-testid="save-rebuild"]').attributes('disabled')).toBeDefined()
    await dialog().get('[data-testid="date-none"]').trigger('click')
    await flushPromises()
    expect(dialog().get('[data-testid="date-none"]').attributes('aria-pressed')).toBe('true')
    expect(dialog().text()).not.toContain(message)
    expect(dialog().get('[data-testid="save-rebuild"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps the edited goal when the reopened draft was discarded elsewhere, and follows later choices', async () => {
    api.plan.mockResolvedValueOnce(learningPlan())
    const { wrapper } = await mountPage()
    await buttonNamed(wrapper, 'Edit my goal').trigger('click')
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    api.updateGoal.mockRejectedValueOnce(apiStatusError(409, 'Build your learning plan first.'))
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()

    // The signed level check did not survive the reload, so the level is asked again.
    await pick(wrapper, 'self-level-choices', 'NEW')
    await primary(wrapper)
    await pick(wrapper, 'focus-choices', 'LISTENING')
    await pick(wrapper, 'focus-choices', 'WRITING')
    await primary(wrapper)
    expect(api.build.mock.lastCall?.[0].goal).toMatchObject({ deadline: null, focus: ['SPEAKING', 'WRITING'] })
  })

  it('starts from the welcome when the waiting plan cannot be read', async () => {
    api.plan.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()
    expect(wrapper.find('[data-testid="setup-secondary"]').text()).toBe('Set up later')
  })

  it('keeps the draft on screen when a previous skip is recorded but this draft still exists', async () => {
    const draft = learningPlan()
    const { wrapper, router } = await mountPage()
    await buildTravelPlan(wrapper)
    api.skip.mockRejectedValueOnce({ request: {}, message: 'Network Error' })
    api.home.mockResolvedValueOnce(homeView({ setupState: 'SKIPPED' }))
    api.plan.mockResolvedValueOnce(draft)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('We couldn’t confirm whether you left setup.')
    expect(router.currentRoute.value.name).toBe('student-setup')
    setLocale('zh-CN')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[role="alert"]').text()).toBe('暂时无法确认是否已退出计划设置，请重试。')
    expect(api.skip).toHaveBeenCalledOnce()
  })

  it('keeps an edited goal when a missing draft also requires a new level check', async () => {
    api.next
      .mockResolvedValueOnce(checkStep())
      .mockResolvedValueOnce(checkDone())
      .mockResolvedValueOnce(checkStep())
      .mockResolvedValueOnce(checkDone())
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)
    await primary(wrapper)
    await primary(wrapper)
    api.updateGoal.mockRejectedValueOnce(apiStatusError(409, 'Build your learning plan first.'))
    api.build.mockRejectedValueOnce(apiStatusError(400, 'Start the level check again.'))
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="date-none"]').trigger('click')
    await wrapper.get('textarea').setValue('Study in Beijing.')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="setup-restart-check"]').trigger('click')
    await flushPromises()
    await checkChoice(wrapper, 1)
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
    await primary(wrapper)
    await primary(wrapper)
    expect(api.build.mock.calls.at(-1)![0].goal).toMatchObject({ deadline: null, goalText: 'Study in Beijing.' })
  })

  it('explains a failed build and builds again', async () => {
    api.build.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()
    await answerTheGoal(wrapper)
    await startWithoutCheck(wrapper)

    expect(wrapper.text()).toContain('We couldn’t build your plan')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.build).toHaveBeenCalledTimes(2)
    expect(itemAt(api.build.mock.calls, 0)[0].operationId).toEqual(expect.any(String))
    expect(itemAt(api.build.mock.calls, 1)[0]).toEqual(itemAt(api.build.mock.calls, 0)[0])
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
  })

  it('does not read a new account’s draft after the previous setup overview finishes', async () => {
    const overview = deferred<{ plan: null }>()
    api.overview.mockReturnValueOnce(overview.promise)
    await mountPage()
    expect(api.overview).toHaveBeenCalledOnce()
    setAccessToken('another-session')
    onTestFinished(() => setAccessToken(null))
    overview.resolve({ plan: null })
    await flushPromises()
    expect(api.plan).not.toHaveBeenCalled()
  })

  it('does not submit the previous learner’s goal or defer setup in a replacement session', async () => {
    const { wrapper } = await mountPage()
    await answerTheGoal(wrapper)
    await pick(wrapper, 'self-level-choices', 'NEW')
    await primary(wrapper)
    setAccessToken('replacement-session')
    onTestFinished(() => setAccessToken(null))
    await primary(wrapper)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.build).not.toHaveBeenCalled()
    expect(api.skip).not.toHaveBeenCalled()
  })

  it.each(['saved', 'unknown', 'refused'])(
    'leaves the destination in place when a previous setup skip settles (%s)',
    async (result) => {
      const skipped = deferred<void>()
      api.skip.mockReturnValue(skipped.promise)
      const router = await testRouter('/student/home')
      router.addRoute({ path: '/student/setup', name: 'student-setup', component: StudentSetupPage })
      await router.push({ name: 'student-setup' })
      const wrapper = mount(RouterView, { global: { plugins: [router], stubs: { teleport: true } } })
      await flushPromises()
      await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')

      await router.push({ name: 'student-plan' })
      await flushPromises()
      expect(wrapper.findComponent(StudentSetupPage).exists()).toBe(false)
      const before = studyVersion.value
      if (result === 'saved') skipped.resolve()
      else skipped.reject(result === 'unknown' ? new Error('Lost response') : { response: { status: 422 } })
      await flushPromises()
      expect(studyVersion.value).toBe(before + (result === 'refused' ? 0 : 1))
      expect(api.home).not.toHaveBeenCalled()

      expect(router.currentRoute.value.name).toBe('student-plan')
      expect(api.skip).toHaveBeenCalledOnce()
    },
  )

  it('keeps the destination already opening when a setup skip finishes', async () => {
    const skipped = deferred<void>()
    const opened = deferred<void>()
    api.skip.mockReturnValue(skipped.promise)
    const { wrapper, router } = await mountPage()
    router.beforeResolve((to) => (to.name === 'student-plan' ? opened.promise : undefined))
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    const navigation = router.push({ name: 'student-plan' })
    await flushPromises()
    skipped.resolve()
    await flushPromises()
    opened.resolve()
    await navigation
    expect(router.currentRoute.value.name).toBe('student-plan')
    expect(api.skip).toHaveBeenCalledOnce()
  })

  it('discards a draft only after the build already in flight settles', async () => {
    const pending = deferred<ReturnType<typeof learningPlan>>()
    api.build.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountPage()
    await answerTheGoal(wrapper)
    await startWithoutCheck(wrapper)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(api.skip).not.toHaveBeenCalled()
    expect(wrapper.get('#plan-building-title').text()).toBe('Building your plan…')
    pending.resolve(learningPlan({ id: 18 }))
    await flushPromises()
    expect(api.skip).toHaveBeenCalledExactlyOnceWith(18)
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('recovers from building with the skip error visible when skipping fails during a build', async () => {
    const pending = deferred<ReturnType<typeof learningPlan>>()
    api.build.mockReturnValueOnce(pending.promise)
    api.skip.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()
    await answerTheGoal(wrapper)
    await startWithoutCheck(wrapper)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    pending.resolve(learningPlan())
    await flushPromises()

    expect(wrapper.find('#plan-building-title').exists()).toBe(false)
    expect(wrapper.find('[data-testid="plan-result"]').exists()).toBe(true)
    expect(wrapper.find('[role="alert"]').text()).toBe('We couldn’t confirm whether you left setup. Try again.')
  })

  it('sends a skip only once when confirmation clicks arrive before the button is disabled', async () => {
    const skipped = deferred<void>()
    api.skip.mockReturnValue(skipped.promise)
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="setup-secondary"]').trigger('click')
    const button = wrapper.get<HTMLButtonElement>('[data-testid="confirm-dialog-confirm"]').element
    button.click()
    button.click()
    await flushPromises()
    expect(api.skip).toHaveBeenCalledOnce()
    skipped.resolve()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('counts the calendar from the platform’s new day when a passed goal date is picked again', async () => {
    api.confirm.mockRejectedValueOnce(apiStatusError(409, "This plan's goal date has passed. Build it again."))
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    // Result -> Path
    await primary(wrapper)
    // Start my path fails with 409 goal date passed
    await primary(wrapper)

    api.options.mockResolvedValueOnce({ ...planOptions(), today: '2026-06-15' })
    await wrapper.get('[data-testid="setup-pick-new-date"]').trigger('click')
    await flushPromises()

    expect(api.options).toHaveBeenCalledTimes(2)
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-field"]').trigger('click')
    expect(wrapper.get('[data-day="2026-06-15"]').attributes('disabled')).toBeDefined()
  })

  it.each(['options', 'overview'] as const)('retries just the failed setup read (%s)', async (request) => {
    api[request].mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()
    await wrapper.get('.state-panel.is-error button').trigger('click')
    await flushPromises()
    expect(api.options).toHaveBeenCalledTimes(request === 'options' ? 2 : 1)
    expect(api.overview).toHaveBeenCalledTimes(request === 'overview' ? 2 : 1)
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeUndefined()
  })

  it('offers to recover an unreadable draft from the welcome screen', async () => {
    api.plan.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(learningPlan())
    const { wrapper } = await mountPage()
    expect(wrapper.find('#plan-welcome-title').exists()).toBe(true)
    const notice = wrapper.get('[role="alert"]')
    expect(notice.text()).toContain('We couldn’t check for a saved draft')
    await notice.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="plan-result"]').text()).toContain('Travel to Shanghai')
    expect(api.build).not.toHaveBeenCalled()
    expect(api.options).toHaveBeenCalledOnce()
  })

  it('can defer setup after a load failure so Home does not send a new learner straight back', async () => {
    api.options.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, router } = await mountPage()

    expect(wrapper.text()).toContain('Your plan could not load')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(api.skip).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(api.skip).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(router.currentRoute.value.name).toBe('student-home')
  })

  it('keeps a confirmed skip when the setup choices arrive late and Home navigation was interrupted', async () => {
    const pending = deferred<ReturnType<typeof planOptions>>()
    api.options.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountPage()
    const unblock = router.beforeEach((to) => to.name !== 'student-home')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('#plan-finished-title').text()).toBe('You can set up your plan later')
    pending.resolve(planOptions())
    await flushPromises()
    expect(wrapper.find('#plan-welcome-title').exists()).toBe(false)
    unblock()
    await buttonNamed(wrapper, 'Home').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-home')
    expect(api.skip).toHaveBeenCalledOnce()
  })

  it('lets the learner change a refused goal date and builds again with the finished level check', async () => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone())
    api.build.mockRejectedValueOnce(apiStatusError(400, 'Pick a date in the future, within 2 years.'))
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)

    // checkDone -> focus -> build fails with 400 -> Edit my goal returns to pace with refreshed today
    await primary(wrapper)
    await primary(wrapper)
    expect(wrapper.text()).toContain('Pick a date in the future, within 2 years.')

    api.options.mockResolvedValueOnce({ ...planOptions(), today: '2026-07-19' })
    await wrapper.get('[data-testid="setup-edit-pace"]').trigger('click')
    await flushPromises()
    // Expired 2026-07-18 deadline was cleared after day rollover; choosing No date preserves the completed check.
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="date-none"]').trigger('click')
    await primary(wrapper)
    expect(wrapper.find('[data-testid="level-check-done"]').exists()).toBe(true)
    await primary(wrapper)
    await primary(wrapper)
    await flushPromises()

    expect(api.build).toHaveBeenCalledTimes(2)
    expect(api.build.mock.calls[1]![0].goal.deadline).toBeNull()
    expect(api.build.mock.calls[1]![0].levelCheck.skipped).toBe(false)
    expect(api.build.mock.calls[1]![0].levelCheck.answers).toEqual([{ questionId: 1, optionId: 12 }])
  })

  it('asks for a new date if it expires during the check and preserves the signed placement', async () => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone({ runToken: 'signed' }))
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)
    api.options.mockResolvedValue({ ...planOptions(), today: '2026-07-18' })
    refreshPlatformDay()
    await flushPromises()
    await primary(wrapper)
    await primary(wrapper)
    expect(api.build).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="date-field"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="setup-primary"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="date-none"]').trigger('click')
    await primary(wrapper)
    await primary(wrapper)
    await primary(wrapper)
    expect(api.next).toHaveBeenCalledTimes(2)
    expect(api.build.mock.calls[0]![0].levelCheck.runToken).toBe('signed')
  })

  it('opens the goal for a new date instead of submitting an expired one when Build it again detects day rollover', async () => {
    api.confirm.mockRejectedValueOnce(apiStatusError(409, 'This plan was built more than a day ago. Build it again.'))
    const { wrapper } = await mountPage()
    await buildTravelPlan(wrapper)
    await primary(wrapper)
    await primary(wrapper)

    // Clock rolled past the draft's 2026-07-18 deadline while the plan sat idle.
    api.options.mockResolvedValue({ ...planOptions(), today: '2026-07-19' })
    await wrapper.get('[data-testid="setup-build-again"]').trigger('click')
    await flushPromises()

    expect(api.build).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="edit-goal-dialog"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="save-rebuild"]').attributes('disabled')).toBeDefined()
    expect(api.options).toHaveBeenCalledTimes(2)
  })

  it('falls back to building a fresh setup draft when editing the goal hits 409 Build your learning plan first', async () => {
    api.updateGoal.mockRejectedValueOnce(apiStatusError(409, 'Build your learning plan first.'))
    api.build
      .mockResolvedValueOnce(learningPlan())
      .mockResolvedValueOnce(learningPlan({ goal: { ...learningPlan().goal, title: 'Fresh rebuilt draft' } }))
    const wrapper = await editTravelPlan()
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()

    expect(api.updateGoal).toHaveBeenCalledOnce()
    expect(api.build).toHaveBeenCalledTimes(2)
    expect(api.build.mock.calls[1]![0].goal.deadline).toBeNull()
    expect(wrapper.get('[data-testid="plan-result"]').text()).toContain('Fresh rebuilt draft')
  })

  it('does not start a fallback build for a different session after a late update rejection', async () => {
    const update = deferred<ReturnType<typeof learningPlan>>()
    api.updateGoal.mockReturnValueOnce(update.promise)
    const wrapper = await editTravelPlan()
    await wrapper.get('[data-testid="date-none"]').trigger('click')
    await wrapper.get('[data-testid="save-rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).toHaveBeenCalledOnce()
    setAccessToken('replacement-session')
    onTestFinished(() => setAccessToken(null))
    update.reject(apiStatusError(409, 'Build your learning plan first.'))
    await flushPromises()
    expect(api.build).toHaveBeenCalledOnce()
  })

  it('rebuilds a >24h draft via updateGoal when the learner completed the level check, avoiding an expired runToken', async () => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone())
    api.confirm.mockRejectedValueOnce(apiStatusError(409, 'This plan was built more than a day ago. Build it again.'))
    api.updateGoal.mockResolvedValueOnce(learningPlan({ goal: { ...learningPlan().goal, title: 'Refreshed draft' } }))
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)
    await primary(wrapper)
    await primary(wrapper)
    await flushPromises()

    await primary(wrapper)
    await primary(wrapper)
    await wrapper.get('[data-testid="setup-build-again"]').trigger('click')
    await flushPromises()

    expect(api.build).toHaveBeenCalledOnce()
    expect(api.updateGoal).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="plan-result"]').text()).toContain('Refreshed draft')
  })

  it.each([
    'Start the level check again.',
    'Finish the level check first.',
    'This question is not part of the level check.',
  ])('offers Start level check again when building fails with 400 %s', async (serverMessage) => {
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone()).mockResolvedValueOnce(checkStep())
    api.build.mockRejectedValueOnce(apiStatusError(400, serverMessage))
    const { wrapper } = await mountPage()
    await completeLevelCheck(wrapper)
    await primary(wrapper)
    await primary(wrapper)

    expect(wrapper.find('[data-testid="setup-restart-check"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="setup-edit-pace"]').exists()).toBe(false)
    await wrapper.get('[data-testid="setup-restart-check"]').trigger('click')
    await flushPromises()

    expect(api.next).toHaveBeenCalledTimes(3)
    expect(wrapper.find('[data-testid="level-check-done"]').exists()).toBe(false)
  })

  it('enables Save and rebuild only once a goal field changes', async () => {
    const wrapper = await editTravelPlan()
    const save = () => wrapper.get('[data-testid="save-rebuild"]')
    expect(save().attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-none"]').trigger('click')
    expect(save().attributes('disabled')).toBeUndefined()
  })

  it('leaves No date out of the calendar of a goal edit, which has it beside the date field', async () => {
    const wrapper = await editTravelPlan()
    await wrapper.get('[data-testid="edit-goal-dialog"] [data-testid="date-field"]').trigger('click')
    expect(wrapper.find('[data-testid="goal-date-picker"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="calendar-no-date"]').exists()).toBe(false)
  })
})
