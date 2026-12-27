import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { planApi } from '@/api/plan'
import type { publicApi } from '@/api/services'
import { setLocale } from '@/plugins/i18n'
import { setAccessToken } from '@/api/http'
import { receiveDataChange, refreshPlatformDay, studyVersion } from '@/composables/dataChanges'
import { mountAtRoute } from '@/test/routes'
import { apiStatusError, buttonNamed, canUnload, deferred, publicSettings } from '@/test/helpers'
import { learningPlan, planOptions, planWithClassChoice } from '@/test/planFixtures'

const api = vi.hoisted(() => ({
  plan: vi.fn<typeof planApi.plan>(),
  options: vi.fn<typeof planApi.options>(),
  updateGoal: vi.fn<typeof planApi.updateGoal>(),
  pickClass: vi.fn<typeof planApi.pickClass>(),
  platformSettings: vi.fn<typeof publicApi.platformSettings>(),
}))

vi.mock('@/api/plan', () => ({
  planApi: { plan: api.plan, options: api.options, updateGoal: api.updateGoal, pickClass: api.pickClass },
}))
vi.mock('@/api/services', () => ({ publicApi: { platformSettings: api.platformSettings } }))

import StudentPlanPage from './StudentPlanPage.vue'

async function mountPage(path = '/student/progress/plan') {
  return mountAtRoute(StudentPlanPage, path)
}

async function openGoalDrawer() {
  const { wrapper } = await mountPage()
  await wrapper.get('[data-testid="update-goal"]').trigger('click')
  await flushPromises()
  return wrapper
}

async function rebuildWithLongerPace() {
  const wrapper = await openGoalDrawer()
  await wrapper.get('[data-testid="pace-choices"] [data-value="HOURS_2_PLUS"]').trigger('click')
  await wrapper.get('[data-testid="rebuild"]').trigger('click')
  await flushPromises()
  return wrapper
}

describe('StudentPlanPage', () => {
  beforeEach(() => {
    // Pin the browser clock before 18 Jul 2026 so clock-skew tests verify the page follows the platform's day.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 4, 18) })
    api.plan.mockResolvedValue(learningPlan())
    api.options.mockResolvedValue(planOptions())
    api.platformSettings.mockResolvedValue(publicSettings())
  })

  it.each([
    [false, null, false],
    [true, null, true],
    [false, 'deployment-test', true],
  ] as const)(
    'retains completed conversations and offers a new one only through an available method (text: %s, video: %s)',
    async (textConversationAvailable, liveVideoDeploymentId, canStart) => {
      api.platformSettings.mockResolvedValue(publicSettings({ liveVideoDeploymentId }))
      api.plan.mockResolvedValue(
        learningPlan({
          thisWeek: [
            { kind: 'XIAOMEI', done: true, textConversationAvailable },
            { kind: 'XIAOMEI', done: false, textConversationAvailable },
          ],
        }),
      )
      const { wrapper } = await mountPage()
      const list = wrapper.get('[data-testid="plan-tasks"]')
      expect(list.findAll('li.is-done')).toHaveLength(1)
      expect(list.find('a[href="/student/ai/talk"]').exists()).toBe(canStart)
    },
  )

  it('keeps archived classes and results reachable as read only', async () => {
    const plan = learningPlan()
    api.plan.mockResolvedValue({
      ...plan,
      steps: plan.steps.map((step) => (step.joined ? { ...step, status: 'ARCHIVED', nextLesson: null } : step)),
    })
    const { wrapper } = await mountPage()
    const joined = wrapper.get('[data-testid="plan-step-2"]')
    expect(joined.text()).toContain('Archived · read only')
    expect(joined.text()).toContain('40%')
    expect(joined.get('a').attributes('href')).toBe('/student/classes/21')
  })

  it('never submits a pending edit under a different session', async () => {
    const wrapper = await openGoalDrawer()
    await wrapper.get('[data-testid="pace-choices"] [data-value="HOURS_2_PLUS"]').trigger('click')
    setAccessToken('replacement-session')
    onTestFinished(() => setAccessToken(null))
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).not.toHaveBeenCalled()
  })

  it('keeps a finished class as done after the learner left it, and does not suggest it again', async () => {
    const plan = learningPlan()
    const finished = { status: 'DONE' as const, joined: false, completedCount: 5, percent: 100, nextLesson: null }
    api.plan.mockResolvedValue({
      ...plan,
      steps: plan.steps.map((step) => (step.joined ? { ...step, ...finished } : step)),
    })
    const { wrapper } = await mountPage()
    const done = wrapper.get('[data-testid="plan-step-2"]')
    expect(done.get('.page-eyebrow').text()).toBe('Done')
    expect(done.text()).toContain('Mandarin for Campus Life')
    expect(done.text()).toContain('100%')
    expect(done.get('a').text()).toBe('View class')
    expect(done.get('a').attributes('href')).toBe('/student/classes/21')
    // The only suggestion left is the class the learner has not taken.
    expect(wrapper.findAll('.plan-road-branch').map((branch) => branch.attributes('data-testid'))).toEqual([
      'plan-step-4',
    ])
  })

  it('shows the goal, the stats, this week and the road from You to the goal', async () => {
    const { wrapper } = await mountPage()

    expect(wrapper.get('h1').text()).toBe('My learning plan')
    const header = wrapper.get('.page-header')
    expect(header.text().match(/My learning plan/g)).toHaveLength(1)
    expect(header.get('a[href="/student/progress"]').text()).toBe('Progress')
    expect(wrapper.text()).toContain('Travel to Shanghai · by Sat 18 Jul 2026 · week 2 of 10')
    const stats = wrapper.get('[data-testid="plan-stats"]').text()
    expect(stats).toContain('HSK 1 → HSK 2')
    expect(stats).not.toContain('Target reached')
    expect(stats).toContain('18%')
    expect(stats).toContain('2 of 7 days')
    expect(stats).toContain('On track')
    expect(stats).toContain('1–2 hours a day')
    expect(stats).not.toContain('XP')

    const path = wrapper.get('[data-testid="plan-path"]')
    expect(path.text()).toContain('You are here · week 2')
    expect(path.text()).toContain('4 lessons and 4 practice sets done so far')
    expect(path.text()).toContain('Your goal · Travel to Shanghai')
    expect(path.text()).toContain('Sat 18 Jul · target: HSK 2 (Survival)')
    const unit = wrapper.get('[data-testid="plan-step-1"]')
    expect(unit.text()).toContain('In progress · 2 of 7')
    expect(unit.text()).toContain('Next lesson: Introduce yourself · 4 min')
    expect(unit.get('a').attributes('href')).toBe('/student/learn/lessons/103')
    // The class the learner has: its progress and its next lesson, no teacher and no live session.
    const joined = wrapper.get('[data-testid="plan-step-2"]')
    expect(joined.text()).toContain('Your class')
    expect(joined.text()).toContain('Mandarin for Campus Life')
    expect(joined.text()).toContain('40%')
    expect(joined.text()).toContain('Next: Meeting Classmates')
    expect(joined.get('a').text()).toBe('Open class')
    // Later units stay in the list for screen readers; a step built from rules explains itself with its goals.
    const later = wrapper.get('[data-testid="plan-step-3"]')
    expect(later.classes()).toContain('sr-only')
    expect(later.text()).toContain('Why: matches your goal: Order food.')
    // One optional class: no fork and nothing to pick, only the way to it.
    const single = wrapper.get('[data-testid="plan-step-4"]')
    expect(single.classes()).toContain('is-center')
    expect(single.text()).toContain('Best after Unit 2')
    expect(single.get('a').text()).toBe('View class')
    expect(wrapper.find('[data-testid^="pick-class-"]').exists()).toBe(false)

    const tasks = wrapper.get('[data-testid="plan-tasks"]')
    expect(tasks.findAll('li.is-done')).toHaveLength(2)
    expect(tasks.text()).toContain('Listening set: At the Café')
    expect(tasks.text()).toContain('AI Helper · no XP')
    expect(wrapper.get('[data-testid="plan-ai-note"]').text()).toContain(
      'SparkBot helped build this plan. Its suggestions can contain mistakes. Your progress updates as you learn.',
    )
    expect(wrapper.find('[data-testid="plan-report"]').exists()).toBe(true)
  })

  it('labels a self-placement without awarding the target or claiming a previous check', async () => {
    api.plan.mockResolvedValue(
      learningPlan({
        level: {
          placed: 'INTERMEDIATE',
          target: 'INTERMEDIATE',
          targetReached: false,
          selfSelected: true,
          knownSkills: [],
          newSkills: [],
        },
      }),
    )
    const { wrapper } = await mountPage()
    const stats = wrapper.get('[data-testid="plan-stats"]').text()
    expect(stats).toContain('HSK 4+')
    expect(stats).toContain('Self-selected level')
    expect(stats).not.toContain('Target reached')
    expect(wrapper.get('a[href="/student/progress/plan/level-check"]').text()).toBe('Take level check')
  })

  it('says the target is reached once its level is done, not when the plan is or its level equals the target', async () => {
    const plan = learningPlan()
    const level = { ...plan.level, placed: 'BEGINNER_2', target: 'BEGINNER_2' } as const
    api.plan.mockResolvedValue(learningPlan({ level }))
    const started = (await mountPage()).wrapper.get('[data-testid="plan-stats"]').text()
    expect(started).toContain('HSK 2')
    expect(started).not.toContain('→')
    expect(started).not.toContain('Target reached')

    // The plan needed only the first units of that level.
    const progress = { ...plan.progress, status: 'COMPLETE', percent: 100 } as const
    api.plan.mockResolvedValue(learningPlan({ progress }))
    expect((await mountPage()).wrapper.get('[data-testid="plan-stats"]').text()).not.toContain('Target reached')

    api.plan.mockResolvedValue(learningPlan({ progress, level: { ...plan.level, targetReached: true } }))
    expect((await mountPage()).wrapper.get('[data-testid="plan-stats"]').text()).toContain('Target reached')
  })

  it.each([
    ['COMPLETE', 1, false],
    ['CLASSES_LEFT', 1, false],
    ['BEHIND', 4, false],
    ['NO_LESSONS', 1, true],
    ['ON_TRACK', 1, true],
  ] as const)('starts a %s plan again with the same goal', async (status, current, lessonsAdded) => {
    const plan = learningPlan()
    api.plan.mockResolvedValue(
      learningPlan({ progress: { ...plan.progress, status, lessonsAdded }, weeks: { ...plan.weeks, current } }),
    )
    api.updateGoal.mockResolvedValue(learningPlan({ id: 2 }))
    const wrapper = await openGoalDrawer()
    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'TRAVEL', pace: 'HOURS_1_TO_2', deadline: '2026-07-18' }),
      'en',
      { basePlanId: 1, operationId: expect.any(String), draftOnly: false },
    )
  })

  it('confirms a level the retake changed, once', async () => {
    const plan = learningPlan()
    api.plan.mockResolvedValue(learningPlan({ level: { ...plan.level, placed: 'BEGINNER_2', target: 'BEGINNER_2' } }))
    const { wrapper, router } = await mountPage('/student/progress/plan?updated=level')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Level updated to HSK 2 (Survival).')
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('opens Update my goal when Home asks for it', async () => {
    const { wrapper, router } = await mountPage('/student/progress/plan?edit=goal')
    await flushPromises()

    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(true)
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('opens a goal edit link while already on the plan and preserves unrelated query and hash', async () => {
    const { wrapper, router } = await mountPage()
    await router.push('/student/progress/plan?edit=goal&from=home#weekly')
    await flushPromises()
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/student/progress/plan?from=home#weekly')
  })

  it('loads goal options the first time the drawer opens', async () => {
    const { wrapper } = await mountPage()
    const open = wrapper.get('[data-testid="update-goal"]')

    expect(api.options).not.toHaveBeenCalled()
    await open.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="reason-choices"]').exists()).toBe(true)
    expect(api.options).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="update-goal-drawer"] button[aria-label="Close"]').trigger('click')
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(false)
    await open.trigger('click')
    expect(api.options).toHaveBeenCalledTimes(1)
  })

  it('offers the level checkpoint first on the unit behind it, never as a lesson', async () => {
    const base = learningPlan()
    const done = { ...base.steps[0]!, status: 'DONE' as const, completedCount: 7, percent: 100, nextLesson: null }
    const behind = {
      ...base.steps[2]!,
      unitNumber: 5,
      title: 'Time and completed actions',
      nextLesson: { id: 400, title: 'HSK 1 checkpoint', kind: 'CHECKPOINT' as const },
    }
    api.plan.mockResolvedValue(
      learningPlan({
        steps: [done, base.steps[1]!, behind, base.steps[3]!],
        thisWeek: [
          { kind: 'LEARN_NEXT', title: 'HSK 1 checkpoint', minutes: 10, lessonId: 400, lessonKind: 'CHECKPOINT' },
        ],
      }),
    )
    const { wrapper } = await mountPage()

    const unit = wrapper.get('[data-testid="plan-step-3"]')
    expect(unit.text()).toContain('Learn · Unit 5')
    expect(unit.text()).toContain('First: HSK 1 checkpoint · 10 min')
    expect(unit.text()).not.toContain('Next lesson')
    expect(unit.get('a').text()).toBe('Start')
    expect(unit.get('a').attributes('href')).toBe('/student/learn/lessons/400')
    const tasks = wrapper.get('[data-testid="plan-tasks"]')
    expect(tasks.get('a').attributes('href')).toBe('/student/learn/lessons/400')
    expect(tasks.text()).toContain('Learn · level checkpoint · 10 min')
    expect(tasks.text()).not.toContain('next lesson')
  })

  it('leads from this week’s tasks to the next lesson of a class', async () => {
    api.plan.mockResolvedValue(
      learningPlan({
        thisWeek: [
          { kind: 'CLASS_NEXT', title: 'Ordering tea', lessonId: 51, classTitle: 'Food and drink', classId: 4 },
        ],
      }),
    )
    const { wrapper } = await mountPage()
    const tasks = wrapper.get('[data-testid="plan-tasks"]')
    expect(tasks.text()).toContain('Class · Food and drink')
    expect(tasks.get('a').text()).toBe('Ordering tea')
    expect(tasks.get('a').attributes('href')).toBe('/student/classes/4/lessons/51')
  })

  it('ends a unit that does not fit before a near goal date with the plan', async () => {
    const base = learningPlan()
    const unit = base.steps[2]!
    api.plan.mockResolvedValue(
      learningPlan({
        weeks: { current: 1, total: 1, content: 1 },
        steps: [
          { ...unit, position: 1, weekFrom: 1, weekTo: 2 },
          { ...unit, position: 2, refId: 13, unitNumber: 3, weekFrom: 2, weekTo: 4 },
        ],
      }),
    )
    const { wrapper } = await mountPage()
    expect(wrapper.get('[data-testid="plan-step-1"]').text()).toMatch(/· Week 1(?!\d|–)/)
    expect(wrapper.get('[data-testid="plan-step-2"]').text()).toContain('Weeks 2–4')
  })

  it('refreshes date options without discarding a draft, then catches up with another tab', async () => {
    const wrapper = await openGoalDrawer()
    const pace = () => wrapper.get('[data-testid="pace-choices"] [data-value="HOURS_2_PLUS"]')
    await pace().trigger('click')
    api.options.mockResolvedValue({ ...planOptions(), today: '2026-05-19' })
    refreshPlatformDay()
    receiveDataChange('study:1')
    await flushPromises()
    expect(api.options).toHaveBeenCalledTimes(2)
    expect(api.plan).toHaveBeenCalledTimes(1)
    expect(pace().attributes('aria-pressed')).toBe('true')
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.plan).toHaveBeenCalledTimes(2)
  })

  it('keeps the saved plan visible and offers a retry when a background refresh fails', async () => {
    const { wrapper } = await mountPage()
    api.plan.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange('study:1')
    await flushPromises()
    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('18%')
    const retry = wrapper.get('[role="alert"] button')
    const refreshed = deferred<ReturnType<typeof learningPlan>>()
    api.plan.mockReturnValueOnce(refreshed.promise)
    await retry.trigger('click')
    expect(wrapper.find('[data-testid="plan-stats"]').exists()).toBe(true)
    refreshed.resolve(
      learningPlan({ progress: { percent: 31, status: 'ON_TRACK', daysThisWeek: 3, lessonsAdded: false } }),
    )
    await flushPromises()
    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('31%')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(api.plan).toHaveBeenCalledTimes(3)
  })

  it('rejects an older background read while a class pick is saving and refreshes after the receipt', async () => {
    const original = planWithClassChoice()
    const selected = { ...original, pickedClassId: 23 }
    const oldRead = deferred<typeof original>()
    const save = deferred<typeof original>()
    api.plan.mockResolvedValueOnce(original).mockReturnValueOnce(oldRead.promise).mockResolvedValue(selected)
    api.pickClass.mockReturnValueOnce(save.promise)
    const { wrapper } = await mountPage()
    receiveDataChange()
    await flushPromises()
    const pick = () => wrapper.get('[data-testid="pick-class-23"]')
    await pick().trigger('click')
    oldRead.resolve(original)
    await flushPromises()
    expect(pick().attributes('aria-pressed')).toBe('true')
    expect(api.plan).toHaveBeenCalledTimes(2)
    save.resolve(selected)
    await flushPromises()
    expect(api.plan).toHaveBeenCalledTimes(3)
    expect(pick().attributes('aria-pressed')).toBe('true')
  })

  it('draws a fork for two optional classes and keeps the class the learner picks first with the plan', async () => {
    const withFork = planWithClassChoice()
    api.plan.mockResolvedValue(withFork)
    api.pickClass.mockImplementation(async (classId: number | null) => ({ ...withFork, pickedClassId: classId }))
    const { wrapper } = await mountPage()

    const path = wrapper.get('[data-testid="plan-path"]')
    expect(path.text()).toContain('Then: pick a class for your trip')
    const left = wrapper.get('[data-testid="plan-step-4"]')
    const right = wrapper.get('[data-testid="plan-step-5"]')
    expect(left.classes()).toContain('is-left')
    expect(right.classes()).toContain('is-right')
    expect(left.text()).toContain('Best after Unit 2')

    const pick = () => wrapper.get('[data-testid="pick-class-23"]')
    expect(pick().attributes('aria-pressed')).toBe('false')
    await pick().trigger('click')
    // The pick shows at once (S12.06) and is saved with the plan, so Home shows the same class (S3.19).
    expect(pick().attributes('aria-pressed')).toBe('true')
    expect(pick().text()).toBe('Picked · comes first')
    expect(wrapper.get('[data-testid="plan-path"]').text()).toContain(
      'Shopping and Prices first, then Travel Mandarin.',
    )
    expect(wrapper.get('[data-testid="plan-step-5"]').text()).toContain('Best after Unit 2')
    await flushPromises()
    expect(api.pickClass).toHaveBeenLastCalledWith(23, { basePlanId: learningPlan().id, draftOnly: false })
    expect(pick().attributes('aria-pressed')).toBe('true')

    // A second click takes it back.
    await pick().trigger('click')
    await flushPromises()
    expect(api.pickClass).toHaveBeenLastCalledWith(null, { basePlanId: learningPlan().id, draftOnly: false })
    expect(pick().attributes('aria-pressed')).toBe('false')
  })

  it('opens on the class the plan has picked, and goes back to it when a new pick cannot be saved', async () => {
    const plan = { ...planWithClassChoice(), pickedClassId: 23 }
    api.plan.mockResolvedValue(plan)
    const save = deferred<typeof plan>()
    api.pickClass.mockReturnValueOnce(save.promise)
    const { wrapper } = await mountPage()
    const pressed = (classId: number) => wrapper.get(`[data-testid="pick-class-${classId}"]`).attributes('aria-pressed')

    expect(pressed(23)).toBe('true')
    await wrapper.get(`[data-testid="pick-class-${plan.steps[3]!.refId}"]`).trigger('click')
    expect(pressed(plan.steps[3]!.refId)).toBe('true')
    api.plan.mockRejectedValueOnce(new Error('readback offline'))
    save.reject({ request: {}, message: 'Network Error' })
    await flushPromises()

    expect(pressed(23)).toBe('true')
    expect(wrapper.get('[data-testid="pick-error"]').text()).toBe(
      'We couldn’t confirm your class choice. The last confirmed choice is shown. Try your selection again.',
    )
    expect(api.pickClass).toHaveBeenCalledOnce()
  })

  it('says that lessons were added on the way and leads to the rebuild', async () => {
    const plan = learningPlan()
    api.plan.mockResolvedValue(learningPlan({ progress: { ...plan.progress, lessonsAdded: true } }))
    const { wrapper } = await mountPage()
    const notice = wrapper.get('[data-testid="plan-lessons-added"]')
    expect(notice.text()).toContain('New lessons were added on your way.')
    await notice.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(true)
  })

  it('offers practice and classes instead of a new goal once every lesson is done', async () => {
    const plan = learningPlan()
    api.plan.mockResolvedValue(
      learningPlan({ pathFinished: true, progress: { ...plan.progress, percent: 100, status: 'COMPLETE' } }),
    )
    const { wrapper, router } = await mountPage('/student/progress/plan?edit=goal')
    expect(wrapper.find('[data-testid="update-goal"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(false)
    expect(router.currentRoute.value.query.edit).toBeUndefined()
    const notice = wrapper.get('[data-testid="plan-path-finished"]')
    expect(notice.text()).toContain('You have finished every lesson on your path.')
    expect(notice.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/student/practice',
      '/student/classes/find',
    ])
  })

  it('plans no unit still to do for a week that has passed', async () => {
    const plan = learningPlan()
    api.plan.mockResolvedValue(learningPlan({ weeks: { ...plan.weeks, current: 5 } }))
    const { wrapper } = await mountPage()
    const path = wrapper.get('[data-testid="plan-path"]').text()
    expect(path).toContain('You are here · week 5')
    // The next unit was planned for weeks 2 to 5.
    expect(Array.from(path.matchAll(/ · (Weeks? [\d–]+)/g), ([, weeks]) => weeks)).toEqual(['Week 5'])
  })

  it('offers practice when no lessons count towards the plan', async () => {
    api.plan.mockResolvedValue(
      learningPlan({ steps: [], progress: { percent: 0, daysThisWeek: 0, status: 'NO_LESSONS', lessonsAdded: false } }),
    )
    const { wrapper, router } = await mountPage()
    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('No lessons currently in this plan')
    expect(wrapper.get('[data-testid="no-plan-lessons"] a').attributes('href')).toBe('/student/practice')
    await wrapper.get('[data-testid="no-plan-lessons"] a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/practice/flashcards')
  })

  it('moves on to the next unit when a Learn unit of the plan was unpublished', async () => {
    const [first, joined, second, optional] = learningPlan().steps
    const lost = { ...first!, status: 'UNAVAILABLE' as const, unitNumber: null, titleZh: null, nextLesson: null }
    const next = { ...second!, nextLesson: { id: 120, title: 'Order a drink', kind: 'LESSON' as const } }
    api.plan.mockResolvedValue(learningPlan({ steps: [lost, joined!, next, optional!] }))
    const { wrapper } = await mountPage()

    const unit = wrapper.get('[data-testid="plan-step-3"]')
    expect(unit.classes()).not.toContain('sr-only')
    expect(unit.get('a').attributes('href')).toBe('/student/learn/lessons/120')
    const gone = wrapper.get('[data-testid="plan-step-1"]')
    expect(gone.classes()).toContain('sr-only')
    expect(gone.text()).toMatch(/^Say hello\./)
    expect(gone.text()).toContain('No longer available')
  })

  it.each([true, false])('checks the last class pick before leaving for Home (saved: %s)', async (saved) => {
    const plan = planWithClassChoice()
    api.plan.mockResolvedValueOnce(plan)
    const pending = deferred<typeof plan>()
    api.pickClass.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="pick-class-23"]').trigger('click')
    const navigation = router.push({ name: 'student-home' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-plan')

    if (saved) pending.resolve({ ...plan, pickedClassId: 23 })
    else pending.reject(apiStatusError(400, 'Pick a class from your plan.'))
    await navigation
    expect(router.currentRoute.value.name).toBe(saved ? 'student-home' : 'student-plan')
    if (!saved) expect(wrapper.find('[data-testid="pick-error"]').exists()).toBe(true)
  })

  it('stops queued class picks when a different account signs in', async () => {
    const plan = planWithClassChoice()
    api.plan.mockResolvedValue(plan)
    const first = deferred<typeof plan>()
    api.pickClass.mockReturnValueOnce(first.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="pick-class-23"]').trigger('click')
    await wrapper.get(`[data-testid="pick-class-${plan.steps[3]!.refId}"]`).trigger('click')
    setAccessToken('another-plan-session')
    onTestFinished(() => setAccessToken(null))
    first.resolve({ ...plan, pickedClassId: 23 })
    await flushPromises()
    expect(api.pickClass).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="pick-class-23"]').attributes('aria-pressed')).toBe('false')
  })

  it('rebuilds the plan from a new goal, keeps the progress and says so', async () => {
    api.updateGoal.mockResolvedValue(
      learningPlan({ goal: { ...learningPlan().goal, reason: 'WORK', title: 'Chat with customers' } }),
    )
    const wrapper = await openGoalDrawer()
    // Queried again after every change: the test's Teleport stub renders the drawer's content anew.
    const drawer = () => wrapper.get('[data-testid="update-goal-drawer"]')
    expect(drawer().find('[data-testid="deadline-passed"]').exists()).toBe(false)
    expect(drawer().text()).toContain('Your progress and level stay.')
    // The goal's date and daily time, and the hours they make.
    expect(drawer().get('[data-testid="date-field"]').text()).toBe('Sat 18 Jul 2026')
    expect(drawer().get('[data-testid="study-line"]').text()).toBe(
      '61 days × 1–2 hours a day = 61–122 hours of Chinese',
    )
    expect(drawer().get('[data-testid="pace-choices"] [data-value="HOURS_1_TO_2"]').attributes('aria-pressed')).toBe(
      'true',
    )
    // The plan's two focus picks start selected.
    expect(drawer().findAll('[data-testid="focus-choices"] [aria-pressed="true"]')).toHaveLength(2)
    await drawer().get('[data-testid="reason-choices"] [data-value="WORK"]').trigger('click')
    await drawer().get('[data-testid="pace-choices"] [data-value="MINUTES_30_TO_60"]').trigger('click')
    expect(drawer().get('[data-testid="study-line"]').text()).toBe(
      '61 days × 30–60 min a day = 30.5–61 hours of Chinese',
    )
    await drawer().get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()

    expect(api.updateGoal).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'WORK', pace: 'MINUTES_30_TO_60', deadline: '2026-07-18' }),
      'en',
      { basePlanId: 1, operationId: expect.any(String), draftOnly: false },
    )
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Chat with customers')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Plan updated. Your progress is kept.')
  })

  it('picks a new goal date on the calendar from the drawer', async () => {
    api.updateGoal.mockResolvedValue(learningPlan())
    const wrapper = await openGoalDrawer()

    await wrapper.get('[data-testid="date-field"]').trigger('click')
    const calendar = () => wrapper.get('[data-testid="goal-date-picker"]')
    const monthTitles = () =>
      calendar()
        .findAll('.plan-calendar-title')
        .map((title) => title.text())
    // The picked month ends the three months shown.
    expect(monthTitles()).toEqual(['May 2026', 'June 2026', 'July 2026'])
    for (let turn = 0; turn < 4; turn += 1) await calendar().get('[data-testid="calendar-later"]').trigger('click')
    expect(monthTitles()).toEqual(['September 2026', 'October 2026', 'November 2026'])
    await calendar().get('[data-day="2026-11-18"]').trigger('click')
    expect(calendar().get('[data-testid="calendar-picked"]').text()).toContain('184 days from today')
    // X2.17: the drawer has "No date" beside its date field, so the calendar's footer leaves it out.
    expect(calendar().find('[data-testid="calendar-no-date"]').exists()).toBe(false)
    await wrapper.get('[data-testid="calendar-use"]').trigger('click')

    const drawer = wrapper.get('[data-testid="update-goal-drawer"]')
    expect(drawer.get('[data-testid="date-field"]').text()).toBe('Wed 18 Nov 2026')
    expect(drawer.get('[data-testid="study-line"]').text()).toBe(
      '184 days × 1–2 hours a day = 184–368 hours of Chinese',
    )
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).toHaveBeenCalledWith(expect.objectContaining({ deadline: '2026-11-18' }), 'en', {
      basePlanId: 1,
      operationId: expect.any(String),
      draftOnly: false,
    })
  })

  it('asks for a new date when the goal date has passed, and rebuilds once one is chosen', async () => {
    // The platform's day is past the goal date, though the browser's is not: the page goes by the platform's.
    api.plan.mockResolvedValue(learningPlan({ today: '2026-07-19' }))
    api.options.mockResolvedValue({ ...planOptions(), today: '2026-07-19' })
    api.updateGoal.mockResolvedValue(learningPlan({ goal: { ...learningPlan().goal, deadline: null } }))
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('Travel to Shanghai · was due Sat 18 Jul 2026 · plan ended')
    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('Plan ended')
    expect(wrapper.get('[data-testid="plan-stats"]').text()).not.toContain('On track')
    await wrapper.get('[data-testid="update-goal"]').trigger('click')
    await flushPromises()
    const drawer = wrapper.get('[data-testid="update-goal-drawer"]')
    expect(drawer.get('[data-testid="deadline-passed"]').text()).toBe(
      'Your goal date has passed. Pick a new date, or No date.',
    )
    // The old date is not offered again: nothing is chosen, so there is nothing to rebuild with yet.
    expect(drawer.get('[data-testid="date-field"]').text()).toBe('Pick a day on the calendar')
    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()

    await drawer.get('[data-testid="date-none"]').trigger('click')
    expect(wrapper.find('[data-testid="deadline-passed"]').exists()).toBe(false)
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).toHaveBeenCalledWith(expect.objectContaining({ deadline: null }), 'en', {
      basePlanId: 1,
      operationId: expect.any(String),
      draftOnly: false,
    })
  })

  it('keeps a completed plan complete after its goal date', async () => {
    const plan = learningPlan()
    api.plan.mockResolvedValue({
      ...plan,
      today: '2026-07-19',
      progress: { ...plan.progress, percent: 100, status: 'COMPLETE' },
    })
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('Plan complete')
    expect(wrapper.text()).not.toContain('plan ended')
    const notice = wrapper.get('[data-testid="plan-complete"]')
    expect(notice.text()).toContain('You finished every lesson in this plan.')
    await notice.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(true)
  })

  it('counts the calendar from the platform’s day, which may be ahead of the browser’s', async () => {
    // 20:00 on 14 November in London is 15 November on the platform clock: a goal date of the 15th has passed.
    vi.setSystemTime(new Date(2026, 10, 14, 20, 0))
    const plan = learningPlan({ today: '2026-11-15', goal: { ...learningPlan().goal, deadline: '2026-11-15' } })
    api.plan.mockResolvedValue(plan)
    api.options.mockResolvedValue({ ...planOptions(), today: '2026-11-15' })
    api.updateGoal.mockResolvedValue(plan)
    const { wrapper } = await mountPage()

    expect(wrapper.text()).not.toContain('plan ended')
    await wrapper.get('[data-testid="update-goal"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="deadline-passed"]').text()).toBe(
      'Your goal date is today. Pick a later date, or No date.',
    )
    await wrapper.get('[data-testid="date-field"]').trigger('click')
    const calendar = () => wrapper.get('[data-testid="goal-date-picker"]')
    expect(calendar().get('[data-day="2026-11-15"]').attributes('disabled')).toBeDefined()
    expect(calendar().get('[data-day="2026-11-16"]').attributes('disabled')).toBeUndefined()
    await calendar().get('[data-day="2026-11-29"]').trigger('click')
    expect(calendar().get('[data-testid="calendar-picked"]').text()).toContain('14 days from today')
    await wrapper.get('[data-testid="calendar-use"]').trigger('click')
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal).toHaveBeenCalledWith(expect.objectContaining({ deadline: '2026-11-29' }), 'en', {
      basePlanId: 1,
      operationId: expect.any(String),
      draftOnly: false,
    })
  })

  it('opens on the plan’s own goal and offers Rebuild my plan only once something changes', async () => {
    const wrapper = await openGoalDrawer()
    const rebuild = () => wrapper.get('[data-testid="rebuild"]')
    const pace = (value: string) => wrapper.get(`[data-testid="pace-choices"] [data-value="${value}"]`)

    expect(rebuild().attributes('disabled')).toBeDefined()
    await pace('MINUTES_30_TO_60').trigger('click')
    expect(rebuild().attributes('disabled')).toBeUndefined()
    // Back to the plan's own pace: nothing to rebuild again.
    await pace('HOURS_1_TO_2').trigger('click')
    expect(rebuild().attributes('disabled')).toBeDefined()
    expect(api.updateGoal).not.toHaveBeenCalled()
  })

  it('asks before discarding changes to the goal, and closes at once without changes', async () => {
    const wrapper = await openGoalDrawer()
    const drawerOpen = () => wrapper.find('[data-testid="update-goal-drawer"]').exists()

    await wrapper.get('[data-testid="pace-choices"] [data-value="MINUTES_30_TO_60"]').trigger('click')
    await wrapper.get('[data-testid="update-goal-drawer"] button[aria-label="Close"]').trigger('click')
    // X2.31: the drawer stays behind the question.
    const dialog = () => wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog().text()).toContain('Discard your changes?')
    expect(dialog().text()).toContain(
      'Your goal, date and time changes aren’t saved. Your current plan stays as it is.',
    )
    expect(dialog().get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep editing')
    await dialog().get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(drawerOpen()).toBe(true)
    expect(wrapper.get('[data-testid="pace-choices"] [data-value="MINUTES_30_TO_60"]').attributes('aria-pressed')).toBe(
      'true',
    )

    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(dialog().get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Discard changes')
    await dialog().get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(drawerOpen()).toBe(false)
    expect(api.updateGoal).not.toHaveBeenCalled()

    // Opened again, it starts from the plan's own goal and closes without asking.
    await wrapper.get('[data-testid="update-goal"]').trigger('click')
    expect(wrapper.get('[data-testid="pace-choices"] [data-value="HOURS_1_TO_2"]').attributes('aria-pressed')).toBe(
      'true',
    )
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(drawerOpen()).toBe(false)
  })

  it('protects the edited goal on page exit and keeps it when the learner cancels navigation', async () => {
    const { wrapper, router } = await mountPage('/student/progress/plan?edit=goal')
    const pace = '[data-testid="pace-choices"] [data-value="HOURS_2_PLUS"]'
    expect(canUnload()).toBe(true)
    await wrapper.get(pace).trigger('click')
    expect(canUnload()).toBe(false)
    await router.push('/student/progress')
    expect(router.currentRoute.value.name).toBe('student-plan')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get(pace).attributes('aria-pressed')).toBe('true')

    await router.push('/student/progress')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-progress')
    expect(api.updateGoal).not.toHaveBeenCalled()
  })

  it.each([true, false])('waits for the rebuild before navigating away (saved %s)', async (saved) => {
    const rebuild = deferred<ReturnType<typeof learningPlan>>()
    api.updateGoal.mockReturnValueOnce(rebuild.promise)
    const { wrapper, router } = await mountPage('/student/progress/plan?edit=goal')
    await wrapper.get('[data-testid="pace-choices"] [data-value="HOURS_2_PLUS"]').trigger('click')
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    const leaving = router.push('/student/progress')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-plan')
    if (saved) rebuild.resolve(learningPlan({ id: 2 }))
    else rebuild.reject({ response: { status: 422 } })
    await leaving
    expect(router.currentRoute.value.name).toBe(saved ? 'student-progress' : 'student-plan')
    expect(wrapper.find('[data-testid="rebuild-error"]').exists()).toBe(!saved)
  })

  it('says at the top of the drawer that a refused rebuild left the plan as it was', async () => {
    api.updateGoal.mockRejectedValueOnce({ response: { status: 422 } })
    const wrapper = await rebuildWithLongerPace()

    // S12.12: the drawer stays open with the learner's changes, and the error leads it.
    const drawer = wrapper.get('[data-testid="update-goal-drawer"]')
    const notice = drawer.get('[data-testid="rebuild-error"]')
    expect(drawer.get('[role="alert"], fieldset').element).toBe(notice.element)
    expect(notice.attributes('tabindex')).toBe('-1')
    expect(notice.text()).toBe('We couldn’t rebuild your plan. Your current plan hasn’t changed. Try again.')
    expect(drawer.get('[data-testid="pace-choices"] [data-value="HOURS_2_PLUS"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.text()).toContain('Travel to Shanghai · by Sat 18 Jul 2026 · week 2 of 10')
  })

  it.each(['saved', 'unknown', 'refused'] as const)(
    'refreshes a replacement page if a late goal update may have succeeded (%s)',
    async (result) => {
      const rebuild = deferred<ReturnType<typeof learningPlan>>()
      api.updateGoal.mockReturnValueOnce(rebuild.promise)
      const wrapper = await rebuildWithLongerPace()
      wrapper.unmount()
      const before = studyVersion.value
      if (result === 'saved') rebuild.resolve(learningPlan({ id: 2 }))
      else rebuild.reject(result === 'unknown' ? new Error('Lost response') : { response: { status: 422 } })
      await flushPromises()
      expect(studyVersion.value).toBe(before + (result === 'refused' ? 0 : 1))
      expect(api.plan).toHaveBeenCalledOnce()
    },
  )

  it('shows the saved plan after a rebuild succeeds but its response is lost', async () => {
    const updated = learningPlan({
      id: 2,
      pace: { key: 'HOURS_2_PLUS', minMinutesPerDay: 120, maxMinutesPerDay: null },
    })
    api.plan.mockResolvedValueOnce(learningPlan()).mockResolvedValue(updated)
    api.updateGoal.mockRejectedValueOnce(new Error('connection lost'))
    const wrapper = await rebuildWithLongerPace()
    expect(api.plan).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('2+ hours')
    expect(api.updateGoal).toHaveBeenCalledOnce()
  })

  it.each(['conflict', 'lost response'])(
    'preserves a different local goal after reading a newer plan (%s)',
    async (outcome) => {
      const plan = learningPlan()
      const saved = learningPlan({ id: 2, goal: { ...plan.goal, title: 'Chat at work', ownWords: 'Meet the team' } })
      api.plan.mockResolvedValueOnce(plan).mockResolvedValue(saved)
      api.updateGoal.mockRejectedValueOnce(
        outcome === 'conflict'
          ? apiStatusError(409, 'Your learning plan changed while this request was running. Reload it and try again.')
          : new Error('Response lost'),
      )
      const wrapper = await openGoalDrawer()
      const words = 'Introduce my parents to my friends.'
      await wrapper.get('textarea').setValue(words)
      const submit = () => wrapper.get('[data-testid="rebuild"]').trigger('click')
      await submit()
      await flushPromises()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe(words)
      expect(wrapper.get('[data-testid="rebuild-error"]').text()).toContain('Chat at work')
      expect(canUnload()).toBe(false)
      expect(api.updateGoal).toHaveBeenCalledOnce()

      if (outcome === 'lost response') {
        await buttonNamed(wrapper, 'Cancel').trigger('click')
        await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
        await flushPromises()
        expect(wrapper.get('.page-header').text()).toContain('Chat at work')
        expect(api.updateGoal).toHaveBeenCalledOnce()
      } else {
        api.updateGoal.mockResolvedValueOnce(learningPlan({ id: 3, goal: { ...plan.goal, ownWords: words } }))
        await submit()
        await flushPromises()
        expect(api.updateGoal.mock.calls[1]![0].goalText).toBe(words)
        expect(api.updateGoal.mock.calls[1]![2].basePlanId).toBe(2)
        expect(api.updateGoal.mock.calls[1]![2].operationId).not.toBe(api.updateGoal.mock.calls[0]![2].operationId)
      }
      expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(false)
      expect(canUnload()).toBe(true)
    },
  )

  it.each([true, false])(
    'retains edits but stops rebuilding if the path just finished (readback %s)',
    async (readback) => {
      api.plan.mockResolvedValueOnce(learningPlan())
      if (!readback) api.plan.mockRejectedValueOnce(new Error('offline'))
      api.plan.mockResolvedValueOnce(learningPlan({ pathFinished: true }))
      api.updateGoal.mockRejectedValueOnce(
        apiStatusError(
          400,
          'You have finished every lesson on your path. Set a new goal when more lessons are published.',
        ),
      )
      const wrapper = await rebuildWithLongerPace()
      expect(wrapper.get('[data-testid="rebuild-error"]').text()).toContain('finished every lesson')
      expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-value="HOURS_2_PLUS"]').attributes('aria-pressed')).toBe('true')
      expect(canUnload()).toBe(false)
      await buttonNamed(wrapper, 'Cancel').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="update-goal"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="plan-path-finished"]').text()).toContain('finished every lesson')
      expect(api.plan).toHaveBeenCalledTimes(readback ? 2 : 3)
      expect(api.updateGoal).toHaveBeenCalledOnce()
    },
  )

  it('keeps the same goal request across a language change and refreshes on leaving an unconfirmed update', async () => {
    api.plan.mockResolvedValueOnce(learningPlan()).mockRejectedValue(new Error('offline'))
    api.updateGoal
      .mockRejectedValueOnce(new Error('lost response'))
      .mockRejectedValueOnce({ response: { status: 429 } })
    const wrapper = await rebuildWithLongerPace()
    expect(wrapper.get('[data-testid="rebuild-error"]').text()).toContain('couldn’t confirm')
    setLocale('zh-CN')
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()
    expect(api.updateGoal.mock.calls[1]).toEqual(api.updateGoal.mock.calls[0])
    expect(wrapper.get('[data-testid="rebuild-error"]').text()).toContain('无法确认')
    const reads = api.plan.mock.calls.length
    receiveDataChange('study:2')
    await flushPromises()
    await buttonNamed(wrapper, '取消').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('无法确认')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="plan-stats"]').exists()).toBe(false)
    expect(api.plan).toHaveBeenCalledTimes(reads + 1)
    expect(wrapper.find('[data-testid="update-goal-drawer"]').exists()).toBe(false)
    expect(api.updateGoal).toHaveBeenCalledTimes(2)
  })

  it('shows the rebuild in progress in the drawer footer', async () => {
    api.updateGoal.mockReturnValue(new Promise(() => {}))
    const wrapper = await rebuildWithLongerPace()

    const rebuild = wrapper.get('[data-testid="rebuild"]')
    expect(rebuild.text()).toBe('Rebuilding…')
    expect(rebuild.attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="update-goal-drawer"]').text()).toContain('Updating your plan…')
  })

  it('says when the plan was built from rules', async () => {
    api.plan.mockResolvedValue(
      learningPlan({ aiAssisted: false, goal: { ...learningPlan().goal, title: null, summary: null }, outcomes: [] }),
    )
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('Travel · by')
    expect(wrapper.get('[data-testid="plan-ai-note"]').text()).toBe(
      'Your plan was built from your answers using the course rules.',
    )
    expect(wrapper.find('[data-testid="plan-report"]').exists()).toBe(false)
    // Outcomes come from the goals that a step of the plan teaches: no step asks for directions.
    const outcomes = wrapper.get('[data-testid="plan-outcomes"]')
    expect(outcomes.get('h2').text()).toBe('By the end, you should be able to')
    expect(outcomes.findAll('li').map((item) => item.text())).toEqual([
      'Order food and drinks',
      'Have a short everyday chat',
    ])
  })

  it('rebuilds a plan made without SparkBot for the same goal once SparkBot can help', async () => {
    const byRules = learningPlan({ aiAssisted: false, sparkBotCanHelp: true })
    api.plan.mockResolvedValue(byRules)
    api.updateGoal
      .mockResolvedValueOnce(learningPlan({ id: 2, aiAssisted: false, sparkBotCanHelp: true }))
      .mockResolvedValueOnce(learningPlan({ id: 3 }))
    const { wrapper } = await mountPage()
    const note = () => wrapper.get('[data-testid="plan-ai-note"]')
    const rebuildSameGoal = async () => {
      await note().get('[data-testid="plan-ask-sparkbot"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="rebuild"]').trigger('click')
      await flushPromises()
    }
    expect(note().text()).toBe(
      'Your plan was built from your answers using the course rules. You can now rebuild it with SparkBot’s help. Rebuild my plan',
    )

    // SparkBot fails to answer: the learner reads why its part is still missing, and can ask again.
    await rebuildSameGoal()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'Plan updated, but SparkBot didn’t answer this time. Your progress is kept.',
    )
    await rebuildSameGoal()
    expect(api.updateGoal.mock.calls.map(([, , { basePlanId }]) => basePlanId)).toEqual([1, 2])
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Plan updated. Your progress is kept.')
    expect(note().text()).toContain('SparkBot helped build this plan.')
  })

  it('says that SparkBot did not help when the day’s requests ran out meanwhile, and offers it no longer', async () => {
    api.plan.mockResolvedValue(learningPlan({ aiAssisted: false, sparkBotCanHelp: true }))
    api.updateGoal.mockResolvedValue(learningPlan({ id: 2, aiAssisted: false }))
    const wrapper = await rebuildWithLongerPace()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('SparkBot didn’t answer this time')
    expect(wrapper.find('[data-testid="plan-ask-sparkbot"]').exists()).toBe(false)
  })

  it('does not offer SparkBot for a plan made without it while it cannot help', async () => {
    api.plan.mockResolvedValue(learningPlan({ aiAssisted: false }))
    const { wrapper } = await mountPage()
    expect(wrapper.find('[data-testid="plan-ask-sparkbot"]').exists()).toBe(false)
    await wrapper.get('[data-testid="update-goal"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()
  })

  it('names what a plan built from rules studies when its units teach none of the goals', async () => {
    const base = learningPlan()
    const [, joined, food, optional] = base.steps
    api.plan.mockResolvedValue(
      learningPlan({
        aiAssisted: false,
        outcomes: [],
        steps: [joined!, { ...food!, title: 'Planning a team project', goals: [] }, optional!],
      }),
    )
    const { wrapper } = await mountPage()

    const outcomes = wrapper.get('[data-testid="plan-outcomes"]')
    expect(outcomes.get('h2').text()).toBe('What you’ll study')
    expect(outcomes.findAll('li').map((item) => item.text())).toEqual(['Planning a team project'])
  })

  it('offers to build a plan when there is none', async () => {
    api.plan.mockResolvedValue(null)
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('You don’t have a learning plan yet')
    expect(wrapper.find('[data-testid="update-goal"]').exists()).toBe(false)
  })

  it('reloads goal options and clears a newly expired draft deadline after a 400 rebuild failure', async () => {
    api.options
      .mockResolvedValueOnce({ ...planOptions(), today: '2026-05-18' })
      .mockResolvedValueOnce({ ...planOptions(), today: '2026-05-19' })
    api.updateGoal.mockRejectedValueOnce(apiStatusError(400, 'Pick a date in the future, within 2 years.'))
    const wrapper = await openGoalDrawer()
    await wrapper.get('[data-testid="date-field"]').trigger('click')
    await wrapper.get('[data-testid="goal-date-picker"] [data-day="2026-05-19"]').trigger('click')
    await wrapper.get('[data-testid="calendar-use"]').trigger('click')
    await wrapper.get('[data-testid="rebuild"]').trigger('click')
    await flushPromises()

    expect(api.options).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="rebuild-error"]').text()).toBe('Pick a date in the future, within 2 years.')
    expect(wrapper.get('[data-testid="date-field"]').text()).toBe('Pick a day on the calendar')
    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()
  })

  it('heads each section of the page with an h2 of its own', async () => {
    const { wrapper } = await mountPage()
    const h2Texts = wrapper.findAll('h2').map((heading) => heading.text())
    expect(h2Texts).toEqual(['Your path', 'This week', 'By the end, you should be able to'])
  })

  it('shows an inline hint when Other reason has no text', async () => {
    const wrapper = await openGoalDrawer()
    const drawer = () => wrapper.get('[data-testid="update-goal-drawer"]')
    await drawer().get('[data-testid="reason-choices"] [data-value="OTHER"]').trigger('click')
    await drawer().get('textarea').setValue('')
    expect(drawer().find('[data-testid="other-goal-hint"]').exists()).toBe(true)
    await drawer().get('textarea').setValue(' \u200B ')
    const reason = drawer().get('input[id$="-reason-text"]')
    expect(reason.attributes('required')).toBeDefined()
    await reason.setValue('\u200B\u2060')
    expect(drawer().find('[data-testid="other-goal-hint"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()
  })

  it('supersedes a date refresh from before midnight and ignores its later response', async () => {
    const previous = deferred<ReturnType<typeof planOptions>>()
    api.options
      .mockResolvedValueOnce({ ...planOptions(), today: '2026-07-17' })
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValue({ ...planOptions(), today: '2026-07-18' })
    api.updateGoal.mockRejectedValueOnce(apiStatusError(400, 'Pick a date in the future, within 2 years.'))
    const wrapper = await rebuildWithLongerPace()
    refreshPlatformDay()
    await flushPromises()
    previous.resolve({ ...planOptions(), today: '2026-07-17' })
    await flushPromises()

    expect(wrapper.get('[data-testid="date-field"]').text()).toBe('Pick a day on the calendar')
    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-value="HOURS_2_PLUS"]').attributes('aria-pressed')).toBe('true')
  })

  it('keeps Rebuild disabled while the options are read again, and ends the plan if they bring a later day', async () => {
    const refreshedOptions = deferred<ReturnType<typeof planOptions>>()
    api.options
      .mockResolvedValueOnce({ ...planOptions(), today: '2026-07-17' })
      .mockReturnValueOnce(refreshedOptions.promise)
    api.updateGoal.mockRejectedValueOnce(apiStatusError(400, 'Pick a date in the future, within 2 years.'))
    const wrapper = await rebuildWithLongerPace()

    expect(wrapper.get('[data-testid="rebuild"]').attributes('disabled')).toBeDefined()
    refreshedOptions.resolve({ ...planOptions(), today: '2026-07-19' })
    await flushPromises()
    expect(wrapper.get('[data-testid="plan-stats"]').text()).toContain('Plan ended')
  })

  it('shows the first milestone date in the header subtitle, including when the overall plan has no deadline', async () => {
    const milestone = { date: '2026-06-15', text: 'First conversations', stepPositions: [1, 2] }
    api.plan.mockResolvedValue(learningPlan({ milestone }))
    const withDeadline = await mountPage()
    expect(withDeadline.wrapper.text()).toContain(
      'Travel to Shanghai · first milestone by Mon 15 Jun 2026 · week 2 of 10',
    )
    const due = withDeadline.wrapper.get('[data-testid="plan-milestone"]')
    expect(due.get('h2').text()).toContain('Units to finish by Mon 15 Jun')
    expect(due.findAll('li').map((item) => item.text())).toEqual(['Say hello'])
    expect(due.text()).toContain('First conversations')
    withDeadline.wrapper.unmount()

    api.plan.mockResolvedValue(learningPlan({ goal: { ...learningPlan().goal, deadline: null }, milestone }))
    const withoutDeadline = await mountPage()
    expect(withoutDeadline.wrapper.text()).toContain(
      'Travel to Shanghai · first milestone by Mon 15 Jun 2026 · week 2 of 10',
    )
    expect(withoutDeadline.wrapper.get('[data-testid="plan-milestone"]').text()).toContain('First conversations')
  })

  it('keeps only pending published Learn units in a rules-based milestone, with no duplicate study list', async () => {
    const [first, joined, next] = learningPlan().steps
    api.plan.mockResolvedValue(
      learningPlan({
        aiAssisted: false,
        outcomes: [],
        milestone: { date: '2026-06-15', text: null, stepPositions: [1, 2, 3, 4] },
        steps: [
          { ...first!, status: 'DONE', goals: [], nextLesson: null },
          joined!,
          { ...next!, goals: [] },
          { ...next!, position: 4, status: 'UNAVAILABLE', title: 'An old unit' },
          { ...next!, position: 5, title: 'A later unit' },
        ],
      }),
    )
    const { wrapper } = await mountPage()
    const block = wrapper.get('[data-testid="plan-milestone"]')
    expect(block.findAll('li').map((li) => li.text())).toEqual(['Food and drink'])
    expect(block.find('.plan-ai-note').exists()).toBe(false)
    expect(wrapper.find('[data-testid="plan-outcomes"]').exists()).toBe(false)
  })
})
