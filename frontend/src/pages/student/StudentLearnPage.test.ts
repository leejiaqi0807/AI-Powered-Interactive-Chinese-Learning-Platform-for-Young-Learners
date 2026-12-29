import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { learnApi, xpApi } from '@/api/learn'
import { receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { deferred } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import { learnPath, lessonResult, pathStop, today, xpResult } from '@/test/learnFixtures'
import type { LearnPath, LessonResult, PathLevel, PathUnit } from '@/types/learn'

const api = vi.hoisted(() => ({
  path: vi.fn<typeof learnApi.path>(),
  guidebook: vi.fn<typeof learnApi.guidebook>(),
  today: vi.fn<typeof xpApi.today>(),
}))

vi.mock('@/api/learn', () => ({
  learnApi: { path: api.path, guidebook: api.guidebook },
  xpApi: { today: api.today },
}))

/** The fixture path with Level 1 changed. */
function withLevel1(change: (level: PathLevel) => Partial<PathLevel>): LearnPath {
  const path = learnPath()
  const [level1, ...rest] = path.levels
  return { ...path, levels: [{ ...level1!, ...change(level1!) }, ...rest] }
}

/** The fixture path with Unit 1 changed. */
function withUnit1(change: (unit: PathUnit) => Partial<PathUnit>): LearnPath {
  return withLevel1(({ units: [unit1, ...units] }) => ({ units: [{ ...unit1!, ...change(unit1!) }, ...units] }))
}

function doneUnit(unit: PathUnit): PathUnit {
  return {
    ...unit,
    state: 'DONE',
    completedCount: unit.lessonCount,
    lessons: unit.lessons.map((stop) => ({ ...stop, state: 'DONE', current: false })),
  }
}

/** The path of a learner at the open checkpoint of Level 1, with the levels that follow it. */
function atCheckpoint(following: (level2: PathLevel) => PathLevel[]): LearnPath {
  const [level1, level2] = withLevel1(({ units, checkpoint }) => ({
    units: units.map(doneUnit),
    checkpoint: { ...checkpoint!, state: 'AVAILABLE' },
  })).levels
  return { nextLesson: null, levels: [level1!, ...following(level2!)] }
}

const lockedStop = pathStop(14, 4, 'Numbers', { unlockAfter: 'Your name' })

import { finishedLessonState } from './finishedLesson'
import StudentLearnPage from './StudentLearnPage.vue'

async function mountPage() {
  return (await mountAtRoute(StudentLearnPage, '/student/learn')).wrapper
}

/** The learner comes back to the path from a lesson with this result. */
function finishLesson(result: Partial<LessonResult>): void {
  window.history.replaceState(finishedLessonState(lessonResult(result)), '')
}

describe('StudentLearnPage (Learn level map)', () => {
  beforeEach(() => {
    api.path.mockResolvedValue(learnPath())
    api.today.mockResolvedValue(today())
    window.history.replaceState({}, '')
  })

  it('pins the level and the unit the learner is on, computed from the path', async () => {
    const wrapper = await mountPage()

    const header = wrapper.get('.learn-path-header')
    expect(header.get('h2').text()).toBe('HSK 1 (Basic)')
    expect(header.get('.learn-banner').classes()).toContain('is-here')
    expect(header.text()).toContain('You are here · Unit 1')
    expect(header.text()).toContain('Greetings · 你好')
    // The pinned unit's heading stays with its section, so the region keeps its name.
    expect(wrapper.get('#learn-unit-1 h3').text()).toBe('Greetings · 你好')
    expect(wrapper.find('#learn-unit-1 .learn-banner').exists()).toBe(false)
    expect(wrapper.get('#learn-unit-1').text()).toContain('2 of 3')
    // Only the map scrolls, and the keyboard can scroll it.
    const scroller = wrapper.get('.learn-path-scroll')
    expect(scroller.attributes('tabindex')).toBe('0')
    expect(scroller.attributes('aria-label')).toBe('The learning path')
  })

  it.each([false, true])('centres the current lesson only if clipped by the map (clipped: %s)', async (clipped) => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('.learn-path-scroll')) return new DOMRect(0, 100, 500, 400)
      return new DOMRect(0, clipped ? 480 : 200, 60, 60)
    })
    const wrapper = await mountPage()
    if (clipped) {
      expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'center' })
      expect(scroll.mock.contexts[0]).toBe(wrapper.get('[data-testid="level-13"]').element)
    } else {
      expect(scroll).not.toHaveBeenCalled()
    }
  })

  it('draws every lesson as a numbered level that names its place, title and state', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="level-11"]').attributes('aria-label')).toBe('Lesson 1, Hello and goodbye, done')
    expect(wrapper.get('[data-testid="level-13"]').attributes('aria-label')).toBe('Lesson 3, Your name, current')
    expect(wrapper.get('[data-testid="level-11"] .learn-level-disc').text()).toBe('1')
    expect(wrapper.get('[data-testid="level-11"] .learn-level-label').text()).toBe('Hello and goodbye')
    // Done levels wear three stars; only the current one has the START tag, the halo and the panda.
    expect(wrapper.findAll('#learn-unit-1 .learn-level-stars')).toHaveLength(2)
    expect(wrapper.findAll('.learn-level.is-current')).toHaveLength(1)
    const current = wrapper.get('.learn-level.is-current')
    expect(current.get('.learn-level-start').text()).toBe('Start')
    expect(current.find('.learn-level-halo').exists()).toBe(true)
    expect(current.find('.learn-panda').exists()).toBe(true)

    // A locked unit lies under a fog; its bonus chest is a star, not a number.
    const unit2 = wrapper.get('#learn-unit-2')
    expect(unit2.find('.learn-map-fog').exists()).toBe(true)
    expect(unit2.get('.learn-banner').text()).toContain('Unit 2')
    expect(unit2.text()).toContain('Finish Unit 1 to unlock')
    expect(unit2.get('[data-testid="level-21"]').attributes('aria-label')).toBe('Lesson 1, Fruit, locked')
    expect(unit2.get('[data-testid="level-23"]').attributes('aria-label')).toBe('Ordering (optional), locked')
    expect(unit2.get('[data-testid="level-23"] .learn-level-disc').text()).toBe('')
    expect(wrapper.find('[data-testid="guidebook-2"]').exists()).toBe(false)
  })

  it('runs the amber line along the road from the unit’s entrance to the current level', async () => {
    const wrapper = await mountPage()

    const unit = wrapper.get('#learn-unit-1')
    const fullRoad = unit.get('.learn-map-road-surface').attributes('d')!
    const walked = unit.get('.learn-map-progress').attributes('d')!
    const current = unit.get<HTMLElement>('.learn-level.is-current').element.style
    const x = Number.parseFloat(current.getPropertyValue('--x'))
    const y = Number.parseFloat(current.getPropertyValue('--y'))
    expect(walked).toMatch(/^M-?\d+ -\d+/)
    expect(walked.endsWith(` ${x} ${y}`)).toBe(true)
    expect(fullRoad.startsWith(walked)).toBe(true)
    expect(fullRoad.length).toBeGreaterThan(walked.length)
    // Nothing walked in a locked unit.
    expect(wrapper.find('#learn-unit-2 .learn-map-progress').exists()).toBe(false)
  })

  it('lists the next level’s published units until its checkpoint opens, and closes the level with the checkpoint', async () => {
    const wrapper = await mountPage()

    expect(wrapper.findAll('.learn-path-road h2').map((title) => title.text())).toEqual(['HSK 2 (Survival)'])
    const overview = wrapper.get('[data-testid="locked-level"]')
    expect(overview.text()).toContain('Unit 3 · Travel · 你好')
    expect(wrapper.find('[data-testid="level-31"]').exists()).toBe(false)

    const checkpoint = wrapper.get('[data-testid="checkpoint"]')
    expect(checkpoint.text()).toContain('HSK 1 checkpoint · 关卡')
    expect(checkpoint.get('h3').text()).toBe('Pass the checkpoint to unlock HSK 2')
    expect(checkpoint.text()).toContain('10 questions · +50 XP')
    expect(checkpoint.text()).toContain('Finish Unit 2 to unlock')
    expect(wrapper.find('[data-testid="checkpoint-start"]').exists()).toBe(false)
  })

  it.each([
    ['Finish Unit 7 to unlock', 7],
    ['Pass the earlier checkpoint first', null],
  ])('names what blocks a checkpoint outside its own level: %s', async (requirement, unlockAfterUnit) => {
    api.path.mockResolvedValue(
      withLevel1(({ units, checkpoint }) => ({
        units: units.map(doneUnit),
        checkpoint: { ...checkpoint!, unlockAfterUnit },
      })),
    )
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="checkpoint"]').text()).toContain(requirement)
  })

  it('says that a unit waits for the checkpoint before its level', async () => {
    api.path.mockResolvedValue(
      withLevel1(({ units: [unit1, unit2] }) => ({ units: [unit1!, { ...unit2!, unlockAfterUnit: null }] })),
    )
    const wrapper = await mountPage()
    expect(wrapper.get('#learn-unit-2 .learn-banner-note').text()).toBe('Pass the earlier checkpoint first')
  })

  it('uses the singular for a checkpoint with one question', async () => {
    api.path.mockResolvedValue(withLevel1(({ checkpoint }) => ({ checkpoint: { ...checkpoint!, questionCount: 1 } })))
    const wrapper = await mountPage()
    expect(wrapper.get('.learn-checkpoint-copy .type-caption').text()).toBe('1 question · +50 XP')
  })

  it('names the checkpoint in Chinese once when the page is in Chinese', async () => {
    i18n.global.locale.value = 'zh-CN'
    const wrapper = await mountPage()

    expect(wrapper.get('.learn-checkpoint-overline').text()).toBe('HSK 1 关卡')
  })

  it('opens a level’s card with Start for an open lesson and what to finish first for a locked one', async () => {
    api.path.mockResolvedValue(withUnit1((unit) => ({ lessonCount: 4, lessons: [...unit.lessons, lockedStop] })))
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="level-13"]').trigger('click')
    expect(wrapper.get('[data-testid="level-13"]').attributes('aria-expanded')).toBe('true')
    const card = wrapper.get('[role="dialog"]')
    expect(card.attributes('aria-label')).toBe('Your name')
    expect(card.text()).toContain('About 5 min')
    expect(wrapper.get('[data-testid="start-13"]').text()).toBe('Start · +10 XP')
    expect(wrapper.get('[data-testid="start-13"]').attributes('href')).toBe('/student/learn/lessons/13')
    // The START tag gives way to the card.
    expect(wrapper.find('.learn-level-start').exists()).toBe(false)

    await wrapper.get('[data-testid="level-14"]').trigger('click')
    expect(wrapper.find('[data-testid="start-13"]').exists()).toBe(false)
    const locked = wrapper.get('[role="dialog"]')
    expect(locked.text()).toContain('Finish “Your name” to unlock this lesson.')
    expect(locked.find('a').exists()).toBe(false)
    expect(locked.find('button').exists()).toBe(false)
  })

  it('calls an open bonus chest an optional bonus, not one of the unit’s numbered lessons', async () => {
    const chest = pathStop(15, 3, 'Treasure', { kind: 'BONUS', state: 'AVAILABLE', minutes: 3, xpReward: 15 })
    api.path.mockResolvedValue(withUnit1((unit) => ({ lessons: [...unit.lessons, chest] })))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="level-15"]').attributes('aria-label')).toBe('Treasure (optional), ready to start')
    await wrapper.get('[data-testid="level-15"]').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('Optional bonus · about 3 min')
    expect(wrapper.get('[data-testid="start-15"]').text()).toBe('Start · +15 XP')
  })

  it('draws the unit review as the unit’s crown, not a numbered level', async () => {
    const review = pathStop(16, 4, 'Unit 1 review', { kind: 'REVIEW', unlockAfter: 'Your name' })
    api.path.mockResolvedValue(withUnit1((unit) => ({ lessons: [...unit.lessons, review] })))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="level-16"]').attributes('aria-label')).toBe('Unit 1 review, locked')
    expect(wrapper.get('[data-testid="level-16"]').element.closest('.learn-level')!.classList).toContain('is-review')
    expect(wrapper.get('[data-testid="level-16"] .learn-level-disc').text()).toBe('')
  })

  it('offers Practise again on a finished level', async () => {
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="level-11"]').trigger('click')
    expect(wrapper.get('[data-testid="start-11"]').text()).toBe('Practise again')
  })

  it('closes a card on Escape, back at its opener, and on an outside click', async () => {
    const { wrapper } = await mountAtRoute(StudentLearnPage, '/student/learn', { attachTo: document.body })
    const opener = wrapper.get('[data-testid="level-13"]')
    await opener.trigger('click')
    expect(document.activeElement).toBe(wrapper.get('[role="dialog"]').element)
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(opener.element)
    await opener.trigger('click')
    await wrapper.get('.learn-path-header').trigger('click')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('retries the failed path without loading a successful daily summary again', async () => {
    api.path.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(api.path).toHaveBeenCalledTimes(2)
    expect(api.today).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="daily-goal"]').text()).toContain('20 / 30 XP')
  })

  it('shows a finished unit with its guidebook and its whole road walked', async () => {
    const path = withLevel1(({ units: [unit1, unit2] }) => ({
      units: [doneUnit(unit1!), { ...unit2!, state: 'ACTIVE' }],
    }))
    api.path.mockResolvedValue({ ...path, nextLesson: { unitId: 2, xpReward: 10 } })
    const wrapper = await mountPage()

    expect(wrapper.get('.learn-path-header').text()).toContain('You are here · Unit 2')
    const unit1 = wrapper.get('#learn-unit-1')
    expect(unit1.get('.learn-banner').classes()).toContain('is-done')
    expect(unit1.text()).toContain('Unit 1 · Done')
    expect(unit1.find('[data-testid="guidebook-1"]').exists()).toBe(true)
    expect(unit1.get('.learn-map-progress').attributes('d')).toBe(unit1.get('.learn-map-road-surface').attributes('d'))
    // The pinned banner carries this unit's guidebook, so the banner in the path does not repeat it.
    expect(wrapper.findAll('[data-testid="guidebook-2"]')).toHaveLength(1)
  })

  it('links to the daily review and shows the reward and daily limit supplied by the server', async () => {
    api.today.mockResolvedValue(today({ dailyReview: { lessonId: 12, title: 'Tones', xp: 10, dailyLimit: 3 } }))
    const wrapper = await mountPage()
    const card = wrapper.get('[data-testid="daily-review"]')
    expect(card.text()).toContain('Daily review · Tones')
    expect(card.text()).toContain('+10 XP')
    expect(card.text()).toContain('3 different lessons')
    expect(card.get('a').attributes('href')).toBe('/student/learn/lessons/12')
    await card.get('a').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe('/student/learn/lessons/12')
  })

  it('shows the next goal, the daily goal and the waiting mistakes in the side column', async () => {
    const wrapper = await mountPage()

    const goal = wrapper.get('[data-testid="next-goal"]')
    expect(goal.text()).toContain('Unlock Unit 2')
    expect(goal.text()).toContain('1 lesson to go.')

    const daily = wrapper.get('[data-testid="daily-goal"]')
    expect(daily.text()).toContain('20 / 30 XP')
    expect(daily.text()).toContain('One more lesson reaches today’s goal.')
    // The streak is shown once, in the sidebar's status card.
    expect(daily.text()).not.toContain('streak')
    const practise = wrapper.get('[data-testid="practise-card"]')
    expect(practise.text()).toContain('6 items to review.')
    expect(practise.get('a').text()).toBe('Open Revision')
    expect(practise.get('a').attributes('href')).toBe('/student/practice/revision')
    expect(wrapper.findAll('.learn-rail-section')).toHaveLength(3)
  })

  it('points to a later locked unit or checkpoint in the same level when an earlier unit was republished', async () => {
    api.path.mockResolvedValue(
      withLevel1(({ units: [unit1, unit2] }) => ({
        units: [unit1!, { ...unit2!, state: 'DONE' }, { ...unit2!, id: 3, number: 3, title: 'Numbers' }],
      })),
    )
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="next-goal"]').text()).toContain('Unlock Unit 3')

    api.path.mockResolvedValue(
      withLevel1(({ units: [unit1, unit2] }) => ({ units: [unit1!, { ...unit2!, state: 'DONE' }] })),
    )
    const checkpointWrapper = await mountPage()
    expect(checkpointWrapper.get('[data-testid="next-goal"]').text()).toContain('Reach the level checkpoint')
    expect(checkpointWrapper.get('[data-testid="checkpoint"]').text()).toContain('Finish Unit 1 to unlock')
  })

  it('counts unfinished lessons in a partially completed unit after a republished unit', async () => {
    api.path.mockResolvedValue(
      withLevel1(({ units: [unit1, unit2] }) => ({
        units: [
          unit1!,
          {
            ...unit2!,
            state: 'ACTIVE',
            completedCount: 1,
            lessons: [pathStop(21, 1, 'Fruit', { state: 'DONE' }), ...unit2!.lessons.slice(1)],
          },
        ],
      })),
    )
    const wrapper = await mountPage()
    const goal = wrapper.get('[data-testid="next-goal"]')
    expect(goal.text()).toContain('Reach the level checkpoint')
    expect(goal.text()).toContain('2 lessons to go.')
    expect(wrapper.get('[data-testid="checkpoint"]').text()).toContain('Finish Unit 2 to unlock')
  })

  it('counts a bonus chest out of the lessons to go', async () => {
    const chest = pathStop(15, 3, 'Bonus chest', { kind: 'BONUS', unlockAfter: 'Your name' })
    const review = pathStop(16, 4, 'Unit 1 review', { kind: 'REVIEW', unlockAfter: 'Your name' })
    api.path.mockResolvedValue(
      withUnit1((unit) => ({ lessonCount: unit.lessonCount + 1, lessons: [...unit.lessons, chest, review] })),
    )
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="next-goal"]').text()).toContain('2 lessons to go.')
  })

  it('says the goal is reached, and leaves out the mistakes block when none are waiting', async () => {
    api.today.mockResolvedValue(today({ todayXp: 30, goalReached: true, mistakesWaiting: 0 }))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="daily-goal"] .learn-goal-hint').text()).toBe('Goal reached')
    expect(wrapper.find('[data-testid="practise-card"]').exists()).toBe(false)
  })

  it('keeps optional reviews available without suggesting that an unpublished main path was finished', async () => {
    const path = learnPath()
    const first = path.levels[0]!
    api.path.mockResolvedValue({
      ...path,
      nextLesson: null,
      levels: [
        {
          ...first,
          optionalReview: true,
          units: first.units.map((unit) => ({
            ...unit,
            lessons: unit.lessons.map((stop) => ({ ...stop, current: false })),
          })),
        },
      ],
    })
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="next-goal"]').text()).toContain('The path is being prepared')
    expect(wrapper.get('.learn-path-header').text()).toContain('Optional review')
    expect(wrapper.get('.learn-path-header').text()).not.toContain('You are here')
    expect(wrapper.find('[data-testid="guidebook-1"]').exists()).toBe(true)
  })

  it.each([false, true])('points to an open checkpoint even with later completions (%s)', async (laterDone) => {
    api.path.mockResolvedValue(
      atCheckpoint((level2) => [laterDone ? { ...level2, locked: false, units: level2.units.map(doneUnit) } : level2]),
    )
    const wrapper = await mountPage()

    const goal = wrapper.get('[data-testid="next-goal"]')
    expect(goal.text()).toContain('HSK 1 checkpoint')
    expect(goal.text()).toContain('Pass it with 70% or more to open HSK 2.')
    expect(wrapper.get('[data-testid="checkpoint-start"]').attributes('href')).toBe('/student/learn/lessons/90')
    expect(wrapper.get('[data-testid="checkpoint-start"]').text()).toBe('Start · +50 XP')
    expect(wrapper.get('[data-testid="daily-goal"] .learn-goal-hint').text()).toBe('10 XP to go today.')
    expect(wrapper.get('[data-testid="checkpoint"]').classes()).toContain('is-available')
    expect(wrapper.get('.learn-path-header h2').text()).toBe('HSK 1 (Basic)')
    expect(wrapper.get('.learn-path-header').text()).toContain('Unit 2')
  })

  // With Level 2 withdrawn, the checkpoint opens the level that is on the path, or finishes it.
  it.each([
    ['to unlock HSK 3', 'to open HSK 3.', (level2: PathLevel) => [{ ...level2, level: 3, hskLevel: 3 }]],
    ['to finish the path', 'to finish the path.', () => []],
  ])('says what the checkpoint leads to when the next level is withdrawn: %s', async (title, goal, following) => {
    api.path.mockResolvedValue(atCheckpoint(following))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="checkpoint"] h3').text()).toBe(`Pass the checkpoint ${title}`)
    expect(wrapper.get('[data-testid="next-goal"]').text()).toContain(`Pass it with 70% or more ${goal}`)
  })

  it('shows the remaining XP when future lesson rewards cannot be inferred from the next lesson', async () => {
    const path = learnPath()
    api.path.mockResolvedValue({ ...path, nextLesson: { ...path.nextLesson!, xpReward: 15 } })
    api.today.mockResolvedValue(today({ todayXp: 0, dailyGoalXp: 30 }))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="daily-goal"] .learn-goal-hint').text()).toBe('30 XP to go today.')
  })

  it('aims at the end of the path, not a checkpoint, in the last unit of a level without one', async () => {
    const path = learnPath()
    const [level1, level2] = path.levels
    const unit3 = {
      ...level2!.units[0]!,
      state: 'ACTIVE' as const,
      completedCount: 0,
      lessonCount: 2,
      lessons: [
        pathStop(31, 1, 'Tickets', { state: 'AVAILABLE', current: true }),
        pathStop(32, 2, 'Unit 3 review', { kind: 'REVIEW', unlockAfter: 'Tickets' }),
      ],
    }
    api.path.mockResolvedValue({
      ...path,
      nextLesson: { unitId: 3, xpReward: 10 },
      levels: [
        { ...level1!, checkpoint: { ...level1!.checkpoint!, state: 'DONE' as const } },
        { ...level2!, locked: false, units: [unit3], checkpoint: null },
      ],
    })
    const wrapper = await mountPage()

    const goal = wrapper.get('[data-testid="next-goal"]')
    expect(goal.text()).toContain('Finish the path')
    expect(goal.text()).toContain('2 lessons to go.')
    expect(goal.text()).not.toContain('checkpoint')
    expect(wrapper.get('.learn-path-header h2').text()).toBe('HSK 2 (Survival)')
  })

  it('opens the unit guidebook with its key phrases and tips', async () => {
    api.guidebook.mockResolvedValue({
      phrases: [{ hanzi: '你好', pinyin: 'nǐ hǎo', meaning: 'hello' }],
      tips: ['Say 你好 to anyone.'],
    })
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="guidebook-1"]').trigger('click')
    await flushPromises()

    expect(api.guidebook).toHaveBeenCalledWith(1)
    const drawer = wrapper.get('[data-testid="guidebook"]')
    expect(drawer.text()).toContain('nǐ hǎo · hello')
    expect(drawer.get('[lang="zh-Latn"]').text()).toBe('nǐ hǎo')
    expect(drawer.text()).toContain('Say 你好 to anyone.')
    expect(drawer.find('.hanzi-tile').exists()).toBe(false)
  })

  it('closes an open guidebook when that unit is withdrawn from the path', async () => {
    api.guidebook.mockResolvedValue({ phrases: [], tips: ['Old content'] })
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="guidebook-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="guidebook"]').text()).toContain('Old content')
    api.path.mockResolvedValue({ nextLesson: null, levels: [] })
    receiveDataChange()
    await flushPromises()
    expect(wrapper.find('[data-testid="guidebook"]').exists()).toBe(false)
  })

  it('explains an empty guidebook after the learner opens it', async () => {
    api.guidebook.mockResolvedValue({ phrases: [], tips: [] })
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="guidebook-1"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="guidebook"] .state-panel').text()).toBe('No phrases or tips for this unit yet')
  })

  it('shows the map’s own skeleton while the path loads, with nothing to press', async () => {
    api.path.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountPage()

    const loading = wrapper.get('[data-testid="learn-loading"]')
    expect(loading.get('[role="status"]').text()).toBe('Loading your learning path')
    expect(loading.findAll('.learn-level-placeholder')).toHaveLength(6)
    expect(loading.findAll('button')).toHaveLength(0)
  })

  it('discards a completion from another session while preserving router state', async () => {
    window.history.replaceState({ ...finishedLessonState(lessonResult()), position: 7 }, '')
    setAccessToken('another-student')
    onTestFinished(() => setAccessToken(null))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(window.history.state.position).toBe(7)
  })

  it('says in a toast what the lesson just finished earned and unlocked, once, and pops the new level in', async () => {
    finishLesson({ nextLesson: { title: 'Your name', unlockedNow: true } })
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Lesson complete: +10 XP. “Your name” is unlocked.')
    expect(wrapper.get('[data-testid="level-13"]').element.closest('.learn-level')!.classList).toContain('is-new')
    expect((await mountPage()).find('[data-testid="toast"]').exists()).toBe(false)
    // A toast, not a banner above the map: the map keeps its height.
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('names the daily goal’s bonus in the XP of the toast', async () => {
    finishLesson({
      nextLesson: { title: 'Your name', unlockedNow: true },
      xp: xpResult({ xpEarned: 10, bonusXp: 5 }),
    })
    expect((await mountPage()).get('[data-testid="toast"]').text()).toBe(
      'Lesson complete: +15 XP. Includes +5 XP for reaching today’s goal. “Your name” is unlocked.',
    )
  })

  it('does not call a checkpoint that was not passed done', async () => {
    finishLesson({
      kind: 'CHECKPOINT',
      passed: false,
      passPercent: 70,
      accuracy: 40,
      nextLesson: null,
      xp: xpResult({ xpEarned: 0 }),
    })
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('announces a passed checkpoint as passed', async () => {
    finishLesson({ kind: 'CHECKPOINT', passPercent: 70, nextLesson: null })
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Checkpoint passed: +10 XP.')
  })

  it('keeps the map on screen with a retry when a path refresh fails', async () => {
    const wrapper = await mountPage()
    const map = wrapper.get('.learn-path-scroll').element
    api.path.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange()
    await flushPromises()
    expect(wrapper.get('.learn-path-scroll').element).toBe(map)
    const latest = deferred<LearnPath>()
    api.path.mockReturnValueOnce(latest.promise)
    await wrapper.get('.data-notice button').trigger('click')
    expect(wrapper.get('.learn-path-scroll').element).toBe(map)
    latest.resolve(learnPath())
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.get('.learn-path-scroll').element).toBe(map)
  })

  it('keeps today visible with a retry when a progress refresh fails', async () => {
    const wrapper = await mountPage()
    api.today.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(today({ todayXp: 28 }))
    receiveDataChange('progress:changed')
    await flushPromises()
    expect(wrapper.get('[data-testid="daily-goal"]').text()).toContain('20 / 30 XP')
    await wrapper.get('[data-testid="today-error"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="today-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="daily-goal"]').text()).toContain('28 / 30 XP')
  })

  it('shows a retryable error in the rail when today summary fails to load', async () => {
    api.today.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(today())
    const wrapper = await mountPage()

    const err = wrapper.get('[data-testid="today-error"]')
    await err.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="today-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="daily-goal"]').text()).toContain('20 / 30 XP')
  })
})
