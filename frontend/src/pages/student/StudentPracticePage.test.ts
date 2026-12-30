import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterView } from 'vue-router'

import type { practiceApi, revisionApi, xpApi } from '@/api/learn'
import { setAccessToken } from '@/api/http'
import { receiveDataChange } from '@/composables/dataChanges'

import { apiStatusError, buttonNamed, canUnload, deferred, pageOf, rateFlashcard } from '@/test/helpers'
import { mountAtRoute, testRouter } from '@/test/routes'
import {
  answerCheck,
  flashcardSet,
  hintSettings,
  practiceItem,
  practiceResult,
  today,
  xpResult,
} from '@/test/learnFixtures'
import type { RevisionList, RevisionItem, PracticeSet, PracticeSetSummary } from '@/types/learn'

const api = vi.hoisted(() => ({
  sets: vi.fn<typeof practiceApi.sets>(),
  set: vi.fn<typeof practiceApi.set>(),
  check: vi.fn<typeof practiceApi.check>(),
  complete: vi.fn<typeof practiceApi.complete>(),
  today: vi.fn<typeof xpApi.today>(),
  revisionList: vi.fn<typeof revisionApi.list>(),
}))

vi.mock('@/api/learn', () => ({
  practiceApi: { sets: api.sets, set: api.set, check: api.check, complete: api.complete },
  hintApi: { settings: async () => hintSettings({ mode: 'OFF' }) },
  xpApi: { today: api.today },
  revisionApi: { list: api.revisionList },
}))

import StudentPracticePage from './StudentPracticePage.vue'

function summary(id: number, title: string, done = false): PracticeSetSummary {
  return { id, title, hskLevel: 1, itemCount: 2, xpReward: 10, done, started: false }
}

/** Listening set 8, `count` questions on rice; `copy` names the copy of the set read, in each prompt. */
function foodListening(copy = 'First', count = 2): PracticeSet {
  return {
    ...flashcardSet(),
    id: 8,
    type: 'LISTENING',
    items: Array.from({ length: count }, (_, index) =>
      practiceItem(String(index + 1), {
        prompt: `${copy} question ${index + 1}`,
        audioText: '米饭',
        options: [
          { text: '米饭', pinyin: 'mǐfàn' },
          { text: '面条', pinyin: 'miàntiáo' },
        ],
      }),
    ),
  }
}

function mountAt(path: string) {
  return mountAtRoute(StudentPracticePage, path)
}

function oneCardSet(overrides: Partial<PracticeSet> = {}): PracticeSet {
  const set = flashcardSet(overrides)
  return { ...set, items: set.items.slice(0, 1) }
}

async function finishListeningItems(wrapper: VueWrapper, count: number) {
  for (let item = 0; item < count; item++) {
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="answer-sure"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
  }
}

async function missListeningItem() {
  api.check.mockResolvedValue(answerCheck({ correct: false, correctAnswer: '面条' }))
  api.complete.mockResolvedValue(
    practiceResult({
      type: 'LISTENING',
      correctCount: 0,
      itemCount: 1,
      allCorrect: false,
      xp: xpResult({ xpEarned: 0 }),
    }),
  )
  const { wrapper } = await mountAt('/student/practice/listening')
  await finishListeningItems(wrapper, 1)
  return wrapper
}

describe('StudentPracticePage', () => {
  beforeEach(() => {
    api.today.mockResolvedValue(today())
    api.revisionList.mockResolvedValue({ page: pageOf([]), all: 0, learn: 0, practice: 0 })
    api.complete.mockResolvedValue(practiceResult())
  })

  it('has no hub: the seven tabs, today’s goal and the first tab open straight away', async () => {
    api.sets.mockResolvedValue([summary(4, 'Numbers cards', true), summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper, router } = await mountAt('/student/practice')

    expect(wrapper.get('h1').text()).toBe('Practice')
    expect(wrapper.get('h1').classes()).toContain('sr-only')
    const tabs = wrapper.get('nav[aria-label="Practice activities"]').findAll('a')
    expect(tabs.map((tab) => tab.text())).toEqual([
      'Flashcards',
      'Listening',
      'Tracing',
      'Drag & Drop',
      'Matching',
      'Typing',
      'Revision6',
    ])
    expect(router.currentRoute.value.path).toBe('/student/practice/flashcards')
    expect(wrapper.get('[data-testid="type-flashcards"]').attributes('aria-current')).toBe('page')
    expect(api.sets).toHaveBeenCalledWith('FLASHCARDS')

    // The strip says only "X / Y XP"; the streak is shown once, in the sidebar's status card.
    const goal = wrapper.get('[data-testid="daily-goal"]')
    expect(goal.text()).toContain('Daily goal')
    expect(goal.get('strong').text()).toBe('20 / 30 XP')
    expect(goal.text()).not.toContain('streak')
    expect(goal.text()).not.toContain('to go')
    expect(goal.find('.practice-goal-note').exists()).toBe(false)
  })

  it.each(['98', 'bad'])('keeps an unavailable linked set (%s) separate from the next practice run', async (id) => {
    api.sets.mockResolvedValue([summary(4, 'Numbers cards', true), summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper, router } = await mountAt('/student/practice/flashcards?set=' + id)

    expect(api.set).not.toHaveBeenCalled()
    const notice = wrapper.get('[data-testid="unavailable-set"]')
    expect(notice.text()).toContain('This practice set is unavailable')
    const alternative = notice.get('a')
    expect(alternative.text()).toContain('Greetings cards')
    await alternative.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.set).toBe('5')
    expect(api.set).toHaveBeenCalledExactlyOnceWith('FLASHCARDS', 5)
    expect(wrapper.find('[data-testid="unavailable-set"]').exists()).toBe(false)
  })

  it('explains an unavailable link even when there are no other published sets', async () => {
    api.sets.mockResolvedValue([])
    const { wrapper } = await mountAt('/student/practice/flashcards?set=98')
    const notice = wrapper.get('[data-testid="unavailable-set"]')
    expect(notice.text()).toContain('This practice set is unavailable')
    expect(notice.find('a').exists()).toBe(false)
    expect(api.set).not.toHaveBeenCalled()
  })

  it('says “Goal reached” on the strip once today’s goal is reached', async () => {
    api.today.mockResolvedValue(today({ todayXp: 30, goalReached: true }))
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')

    const goal = wrapper.get('[data-testid="daily-goal"]')
    expect(goal.get('strong').text()).toBe('30 / 30 XP')
    expect(goal.get('.practice-goal-note').text()).toBe('Goal reached')
  })

  it('separates a claimed first review reward from flashcard mastery', async () => {
    api.sets.mockResolvedValue([summary(4, 'Numbers cards', true), { ...summary(5, 'Greetings cards'), started: true }])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    for (const selector of ['[data-testid="set-4"]', '[data-testid="set-5"]', '.practice-stage h2']) {
      expect(wrapper.get(selector).text()).toContain('XP earned')
      expect(wrapper.get(selector).text()).not.toContain('+10 XP')
    }
    expect(wrapper.get('[data-testid="set-5"]').attributes('aria-current')).toBe('true')
  })

  it('keeps the reward available after an unsuccessful listening run', async () => {
    api.sets.mockResolvedValue([{ ...summary(8, 'Food'), started: true }])
    api.set.mockResolvedValue(foodListening())
    const { wrapper } = await mountAt('/student/practice/listening')
    expect(wrapper.get('[data-testid="set-8"]').text()).toContain('+10 XP')
    expect(wrapper.get('.practice-stage h2').text()).toBe('Food · Listening · 2 questions · HSK 1 · +10 XP')
  })

  it('keeps unfinished ratings across a cancelled set switch and allows an intentional exit', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards'), summary(6, 'Food cards')])
    api.set.mockImplementation((_type, id: number) => Promise.resolve({ ...flashcardSet(), id }))
    const { wrapper, router } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    await router.push({ query: { set: '5' } })
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    await router.push({ query: { set: '6' } })
    expect(router.currentRoute.value.query.set).toBe('5')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.text()).toContain('Card 2 of 2')
    await router.push({ query: { set: '6' } })
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.set).toBe('6')
    expect(wrapper.text()).toContain('Card 1 of 2')
    expect(api.complete).not.toHaveBeenCalled()
    expect(canUnload()).toBe(true)
  })

  it('protects a listening selection before the learner chooses a confidence level', async () => {
    api.sets.mockResolvedValue([summary(8, 'Food')])
    api.set.mockResolvedValue(foodListening())
    const { wrapper, router } = await mountAt('/student/practice/listening')
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    expect(canUnload()).toBe(false)
    await router.push('/student/practice/matching')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
    expect(api.check).not.toHaveBeenCalled()
  })

  it('opens the first set not done yet; rating the last card finishes it with every rating', async () => {
    api.sets.mockResolvedValue([summary(4, 'Numbers cards', true), summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    api.complete.mockResolvedValue(practiceResult({ correctCount: 1 }))
    const { wrapper, router } = await mountAt('/student/practice/flashcards')

    expect(api.set).toHaveBeenCalledWith('FLASHCARDS', 5)
    expect(wrapper.get('[data-testid="set-5"]').attributes('aria-current')).toBe('true')
    expect(wrapper.get('[data-testid="set-4"]').text()).toContain('Completed')
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('2 cards · +10 XP')
    expect(wrapper.get('[data-testid="set-5"]').attributes('href')).toBe('/student/practice/flashcards?set=5')
    const list = wrapper.get('nav[aria-label="Practice sets"]')
    expect(list.text()).toContain('HSK 1 (Basic)')
    expect(list.text()).toContain('2 sets')
    // The open set is named for assistive technology only: the list already shows it.
    expect(wrapper.get('.practice-stage h2').text()).toBe('Greetings cards · Flashcards · 2 cards · HSK 1 · +10 XP')
    expect(wrapper.get('.practice-stage h2').classes()).toContain('sr-only')

    expect(wrapper.text()).toContain('Card 1 of 2')
    await rateFlashcard(wrapper, 'learning')
    expect(wrapper.text()).toContain('Card 2 of 2')
    expect(api.complete).not.toHaveBeenCalled()

    api.sets.mockResolvedValue([
      summary(4, 'Numbers cards', true),
      summary(5, 'Greetings cards', true),
      summary(6, 'Food cards'),
    ])
    await rateFlashcard(wrapper, 'known')
    expect(api.complete).toHaveBeenCalledWith(
      'FLASHCARDS',
      5,
      [
        { itemKey: '1', answer: 'STILL_LEARNING' },
        { itemKey: '2', answer: 'GOT_IT' },
      ],
      undefined,
      expect.any(String),
      'set-v1',
    )
    expect(router.currentRoute.value.query.set).toBe('5')
    const done = wrapper.get('[data-testid="set-done"]')
    expect(done.text()).toContain('Set reviewed')
    expect(done.text()).toContain('1 got it · 1 added to Revision')
    expect(done.text()).toContain('+15 XP')
    expect(done.text()).toContain('2 of 2 cards')
    expect(wrapper.get('[data-testid="next-set"]').text()).toContain('Next set: Food cards')
  })

  it('opens the rank-up dialog a moment after a set that passed a rank, over its result', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(oneCardSet())
    api.complete.mockResolvedValue(
      practiceResult({ xp: xpResult({ currentStreak: 8, rankUp: { rank: 4, rankXp: 300, nextRankXp: 400 } }) }),
    )
    const { wrapper } = await mountAt('/student/practice/flashcards')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await rateFlashcard(wrapper, 'known')
    expect(wrapper.find('[data-testid="set-done"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="rank-up"]').exists()).toBe(false)
    vi.advanceTimersByTime(600)
    await flushPromises()

    const dialog = wrapper.get('[data-testid="rank-up"]')
    expect(dialog.text()).toContain('You reached Rank 4 · ')
    expect(dialog.text()).toContain(
      'You reached 300 XP with today’s practice. Keep the 8-day streak going — Rank 5 opens at 400 XP.',
    )
    await wrapper.get('[data-testid="rank-up-keep-going"]').trigger('click')
    expect(wrapper.find('[data-testid="rank-up"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="set-done"]').exists()).toBe(true)
  })

  it('asks at once about a link pressed while an answer is on its way', async () => {
    api.sets.mockResolvedValue([summary(8, 'At the Café')])
    api.set.mockResolvedValue(foodListening())
    const checking = deferred<ReturnType<typeof answerCheck>>()
    api.check.mockReturnValue(checking.promise)
    const { wrapper, router } = await mountAt('/student/practice/listening')
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="answer-sure"]').trigger('click')
    await router.push('/student/home')
    await flushPromises()
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Leave this set?')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    checking.resolve(answerCheck({ correctAnswer: '米饭', pinyin: 'mǐfàn', meaning: 'rice' }))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/student/practice/listening')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Correct!')
  })

  it.each(['missed', 'lost'])('refreshes Revision after switching tabs with a pending answer (%s)', async (outcome) => {
    api.sets.mockResolvedValue([summary(8, 'At the Café')])
    api.set.mockResolvedValue(foodListening())
    const checking = deferred<ReturnType<typeof answerCheck>>()
    api.check.mockReturnValue(checking.promise)
    const { wrapper, router } = await mountAt('/student/practice/listening')
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="answer-sure"]').trigger('click')
    await router.push('/student/practice/revision')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Nothing to review yet')

    api.revisionList.mockResolvedValue({ page: pageOf([], 0, 1, 6), all: 1, learn: 0, practice: 1 })
    if (outcome === 'lost') checking.reject(new Error('Lost check response'))
    else checking.resolve(answerCheck({ correct: false, correctAnswer: '面条' }))
    await flushPromises()
    expect(api.revisionList).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="start-review"]').text()).toBe('Start review')
    expect(api.check).toHaveBeenCalledOnce()
  })

  it('practises a set again only once it is read again, as a new run on the fresh copy', async () => {
    api.sets.mockResolvedValue([summary(8, 'At the Café')])
    api.set.mockResolvedValue(foodListening())
    api.check.mockResolvedValue(answerCheck({ correctAnswer: '米饭', pinyin: 'mǐfàn', meaning: 'rice' }))
    api.complete.mockResolvedValue(practiceResult({ type: 'LISTENING' }))
    const { wrapper } = await mountAt('/student/practice/listening')
    await finishListeningItems(wrapper, 2)
    expect(api.complete).toHaveBeenCalledTimes(1)

    // Until the set is read again the result stays, its button busy: no run starts on the copy read before.
    const reread = deferred<PracticeSet>()
    api.set.mockReturnValue(reread.promise)
    await wrapper.get('[data-testid="practise-again"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="listening-player"]').exists()).toBe(false)
    const again = wrapper.get('[data-testid="practise-again"]')
    expect(again.attributes('disabled')).toBeDefined()
    expect(again.attributes('aria-busy')).toBe('true')
    expect(api.set).toHaveBeenCalledTimes(2)

    reread.resolve(foodListening('Fresh'))
    await flushPromises()
    expect(wrapper.find('[data-testid="set-done"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Question 1 of 2')
    expect(wrapper.text()).toContain('Fresh question 1')

    await finishListeningItems(wrapper, 2)
    expect(api.complete).toHaveBeenLastCalledWith(
      'LISTENING',
      8,
      [
        { itemKey: '1', answer: '米饭' },
        { itemKey: '2', answer: '米饭' },
      ],
      undefined,
      expect.any(String),
      'set-v1',
    )
  })

  it('starts a fresh run when returning to a set whose updated questions are still loading', async () => {
    api.sets.mockResolvedValue([summary(8, 'At the Café'), summary(9, 'Numbers You Hear')])
    api.set.mockResolvedValue(foodListening())
    api.check.mockResolvedValue(answerCheck({ correctAnswer: '米饭' }))
    const { wrapper, router } = await mountAt('/student/practice/listening')

    // Neither set can be answered on an older copy while its new questions are still on the way.
    const reread = deferred<PracticeSet>()
    api.set.mockImplementation((_type, id: number) => (id === 8 ? reread.promise : new Promise(() => {})))
    await router.push({ query: { set: '9' } })
    await flushPromises()
    await router.push({ query: { set: '8' } })
    await flushPromises()
    expect(wrapper.find('[data-testid="option-0"]').exists()).toBe(false)
    expect(api.check).not.toHaveBeenCalled()

    reread.resolve(foodListening('Fresh'))
    await flushPromises()
    expect(wrapper.text()).toContain('Question 1 of 2')
    expect(wrapper.text()).toContain('Fresh question 1')
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="answer-sure"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="continue"]').trigger('click')
    expect(wrapper.text()).toContain('Fresh question 2')
  })

  it('tries Practise again once more from Try again when the set could not be read again', async () => {
    const set = oneCardSet()
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(set)
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')

    api.set.mockRejectedValue(new Error('offline'))
    await wrapper.get('[data-testid="practise-again"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('The set could not be opened')
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(false)

    const reread = deferred<PracticeSet>()
    api.set.mockReturnValue(reread.promise)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="practise-again"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(false)

    reread.resolve({ ...set })
    await flushPromises()
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(true)
    expect(api.set).toHaveBeenCalledTimes(3)
  })

  it('lists the Revision items, flashcards still being learned among them, filtered by where they came from', async () => {
    const answered: RevisionItem = {
      id: 3,
      source: 'LEARN',
      type: 'MEANING',
      prompt: null,
      hanzi: '谢谢',
      meaning: 'thank you',
      yourAnswer: 'sorry',
      correctAnswer: 'thank you',
      sureWrong: false,
      stillLearning: false,
    }
    const card: RevisionItem = {
      ...answered,
      id: 4,
      source: 'PRACTICE',
      hanzi: '你好',
      meaning: 'Hello',
      yourAnswer: null,
      correctAnswer: 'Hello',
      sureWrong: false,
      stillLearning: true,
    }
    api.revisionList.mockResolvedValue({
      page: pageOf([answered, card], 0, 8, 6),
      all: 8,
      learn: 4,
      practice: 4,
    })
    const { wrapper } = await mountAt('/student/practice/revision')
    expect(wrapper.get('h1').text()).toBe('Revision')

    expect(api.sets).not.toHaveBeenCalled()
    expect(api.revisionList).toHaveBeenCalledWith(null, 6, 0)
    // The chips carry the counts; the stage's heading is for assistive technology.
    expect(wrapper.get('.practice-stage h2').text()).toBe('8 items to review')
    expect(wrapper.get('.route-tab.is-active .route-tab-count').text()).toBe('8')
    expect(wrapper.get('.practice-stage h2').classes()).toContain('sr-only')
    const rows = wrapper.findAll('[data-testid="revision-row"]')
    expect(rows[0]!.text()).toContain('What does 谢谢 mean?')
    expect(rows[0]!.text()).toContain('You answered sorry · correct: thank you')
    expect(rows[0]!.get('.tag').text()).toBe('Learn')
    expect(rows[1]!.text()).toContain('What does 你好 mean?')
    expect(rows[1]!.text()).toContain('Flashcards · marked “Still learning” · 你好 = Hello')
    expect(rows[1]!.get('.tag').text()).toBe('Practice')
    expect(rows[1]!.get('[data-testid="review-one"]').attributes('href')).toBe(
      '/student/practice/review?revisionItemId=4',
    )
    expect(wrapper.get('.pagination-info').text()).toBe('Page 1 of 2')
    // The footer says what the review takes: all 8, about half a minute each.
    expect(wrapper.get('.practice-revision-call').text()).toBe(
      'Review all 8 · about 4 min · First item cleared each day earns +10 XP',
    )
    expect(wrapper.get('[data-testid="start-review"]').text()).toBe('Start review')
    expect(wrapper.get('[data-testid="start-review"]').attributes('href')).toBe('/student/practice/review')
    expect(wrapper.get('[data-testid="filter-learn"]').text().replace(/\s+/g, ' ')).toBe('Learn · 4')

    const filtered = deferred<RevisionList>()
    api.revisionList.mockReturnValueOnce(filtered.promise)
    await wrapper.get('[data-testid="filter-practice"]').trigger('click')
    expect(api.revisionList).toHaveBeenLastCalledWith('PRACTICE', 6, 0)
    expect(wrapper.get('[data-testid="filter-practice"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('.practice-stage [role="status"]').text()).toContain('Loading your Revision list')
    expect(wrapper.find('[data-testid="revision-row"]').exists()).toBe(false)
    expect(wrapper.find('.pagination').exists()).toBe(false)
    expect(wrapper.find('[data-testid="start-review"]').exists()).toBe(false)

    filtered.resolve({ page: pageOf([card], 0, 4, 6), all: 8, learn: 4, practice: 4 })
    await flushPromises()
    expect(wrapper.findAll('[data-testid="revision-row"]').map((row) => row.get('.tag').text())).toEqual(['Practice'])
    expect(wrapper.find('.pagination').exists()).toBe(false)
    expect(wrapper.get('.practice-revision-call').text()).toContain('Review all 4')
    expect(wrapper.get('[data-testid="review-one"]').attributes('href')).toBe(
      '/student/practice/review?source=PRACTICE&revisionItemId=4',
    )
    expect(wrapper.get('[data-testid="start-review"]').attributes('href')).toBe(
      '/student/practice/review?source=PRACTICE',
    )
  })

  it('steps back from a stale page and never offers a review of an empty source', async () => {
    api.revisionList
      .mockResolvedValueOnce({ page: pageOf([], 999, 0, 6), all: 1, learn: 0, practice: 1 })
      .mockResolvedValueOnce({ page: pageOf([], 0, 0, 6), all: 1, learn: 0, practice: 1 })
    const { wrapper, router } = await mountAt('/student/practice/revision?source=LEARN&page=1000')
    expect(api.revisionList.mock.calls).toEqual([
      ['LEARN', 6, 999],
      ['LEARN', 6, 0],
    ])
    expect(router.currentRoute.value.query).toEqual({ source: 'LEARN' })
    expect(wrapper.text()).toContain('None from here')
    expect(wrapper.find('[data-testid="start-review"]').exists()).toBe(false)
  })

  it('does not promise the whole list when it is longer than one review', async () => {
    api.revisionList.mockResolvedValue({
      page: pageOf([], 0, 25, 6),
      all: 25,
      learn: 25,
      practice: 0,
    })
    const { wrapper } = await mountAt('/student/practice/revision')

    expect(wrapper.get('.pagination-info').text()).toBe('Page 1 of 5')
    // One review takes 20 of them.
    expect(wrapper.get('.practice-revision-call').text()).toBe(
      'Review 20 of 25 · about 10 min · First item cleared each day earns +10 XP',
    )
  })

  it('names a single waiting mistake as one', async () => {
    api.revisionList.mockResolvedValue({ page: pageOf([], 0, 1, 6), all: 1, learn: 1, practice: 0 })
    const { wrapper } = await mountAt('/student/practice/revision')

    expect(wrapper.get('.practice-revision-call').text()).toBe(
      'Review 1 item · about 1 min · First item cleared each day earns +10 XP',
    )
  })

  it('keeps the last list count when a slower daily summary has a stale count', async () => {
    const pending = deferred<ReturnType<typeof today>>()
    api.today.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountAt('/student/practice/revision')
    pending.resolve(today({ mistakesWaiting: 6 }))
    await flushPromises()
    expect(wrapper.text()).toContain('Nothing to review yet')
    expect(wrapper.find('.route-tab.is-active .route-tab-count').exists()).toBe(false)
    expect(api.revisionList).toHaveBeenCalledOnce()
  })

  it('offers retry instead of an outdated empty list if a refresh from another tab fails', async () => {
    const { wrapper } = await mountAt('/student/practice/revision')
    expect(wrapper.text()).toContain('Nothing to review yet')
    api.revisionList.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange()
    await flushPromises()
    expect(wrapper.text()).not.toContain('Nothing to review yet')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Nothing to review yet')
  })

  it('says so when no mistake is waiting, with one next step', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    const { wrapper } = await mountAt('/student/practice/revision')

    expect(wrapper.text()).toContain('Nothing to review yet')
    expect(wrapper.text()).toContain('Questions you miss and flashcards you mark “Still learning” appear here.')
    expect(wrapper.find('[data-testid="start-review"]').exists()).toBe(false)
    expect(wrapper.get('.practice-stage a').text()).toBe('Start with flashcards')
    expect(wrapper.get('.practice-stage a').attributes('href')).toBe('/student/practice/flashcards')
  })

  it('offers the next activity on the done card once a type has no set left', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(oneCardSet())
    api.complete.mockResolvedValue(practiceResult({ nextSet: null }))
    const { wrapper } = await mountAt('/student/practice/flashcards')

    await rateFlashcard(wrapper, 'known')
    expect(wrapper.find('[data-testid="next-set"]').exists()).toBe(false)
    const next = wrapper.get('[data-testid="next-type"]')
    expect(next.text()).toContain('Try Listening')
    expect(next.attributes('href')).toBe('/student/practice/listening')
  })

  it('keeps the receipt through a failed recommendation and stops searching at the first available activity', async () => {
    const card = summary(5, 'Greetings cards')
    let failed = false
    api.sets.mockImplementation(async (type) => {
      if (type === 'FLASHCARDS') return [card]
      if (type === 'LISTENING') return []
      if (type === 'TRACING' && !failed) {
        failed = true
        throw new Error('Offline')
      }
      return [summary(4, 'Write 学')]
    })
    api.set.mockResolvedValue(oneCardSet())
    api.complete.mockResolvedValue(practiceResult({ nextSet: null }))
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(wrapper.find('[data-testid="next-type"]').exists()).toBe(false)
    await wrapper.get('.practice-footer .data-notice button').trigger('click')
    await flushPromises()
    const next = wrapper.get('[data-testid="next-type"]')
    expect(next.attributes('href')).toBe('/student/practice/tracing')
    expect(api.sets).not.toHaveBeenCalledWith('DRAG_DROP')
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('keeps replay and offers Progress when every other activity is empty', async () => {
    api.sets.mockImplementation(async (type) => (type === 'FLASHCARDS' ? [summary(5, 'Greetings cards')] : []))
    api.set.mockResolvedValue(oneCardSet())
    api.complete.mockResolvedValue(practiceResult({ nextSet: null }))
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    expect(wrapper.get('[data-testid="next-type"]').attributes('href')).toBe('/student/progress')
    expect(wrapper.get('[data-testid="practise-again"]').isVisible()).toBe(true)
  })

  it('wraps around the list for a withdrawn typing bookmark without opening another activity automatically', async () => {
    api.sets.mockImplementation(async (type) => (type === 'FLASHCARDS' ? [summary(5, 'Greetings cards')] : []))
    const { wrapper, router } = await mountAt('/student/practice/typing?set=98')
    expect(router.currentRoute.value.fullPath).toBe('/student/practice/typing?set=98')
    expect(wrapper.get('[data-testid="unavailable-set"] a').attributes('href')).toBe('/student/practice/flashcards')
    expect(api.sets.mock.calls).toEqual([['TYPING'], ['FLASHCARDS']])
    expect(api.set).not.toHaveBeenCalled()
  })

  it('routes empty Revision to the first available type, or Learn when none are published', async () => {
    api.sets.mockImplementation(async (type) => (type === 'LISTENING' ? [summary(8, 'Food')] : []))
    const first = await mountAt('/student/practice/revision')
    expect(first.wrapper.get('.practice-stage a').attributes('href')).toBe('/student/practice/listening')
    first.wrapper.unmount()
    api.sets.mockResolvedValue([])
    const second = await mountAt('/student/practice/revision')
    expect(second.wrapper.get('.practice-stage a').attributes('href')).toBe('/student/learn')
  })

  it('does not continue searching with the next account or display a previous account’s result', async () => {
    const late = deferred<PracticeSetSummary[]>()
    api.sets.mockReturnValueOnce(late.promise)
    const { wrapper } = await mountAt('/student/practice/revision')
    setAccessToken(null)
    late.resolve([summary(5, 'Greetings cards')])
    await flushPromises()
    expect(wrapper.find('.practice-stage a').exists()).toBe(false)
    expect(api.sets).toHaveBeenCalledOnce()
  })

  it('says a set that went to Revision was not all right, and why it earned no XP', async () => {
    api.sets.mockResolvedValue([summary(8, 'At the Café')])
    api.set.mockResolvedValue(foodListening())
    api.check
      .mockResolvedValueOnce(answerCheck({ correct: false, correctAnswer: '面条' }))
      .mockResolvedValueOnce(answerCheck({ correctAnswer: '米饭' }))
    api.complete.mockResolvedValue(
      practiceResult({
        type: 'LISTENING',
        correctCount: 1,
        itemCount: 2,
        allCorrect: false,
        xp: xpResult({ xpEarned: 0 }),
      }),
    )
    const { wrapper } = await mountAt('/student/practice/listening')
    await finishListeningItems(wrapper, 2)

    const done = wrapper.get('[data-testid="set-done"]')
    expect(done.get('[data-testid="practice-counter"]').text()).toBe('2 of 2 answered')
    expect(done.get('.practice-done-title').text()).toBe('1 of 2 right')
    expect(done.text()).toContain('1 item saved to Revision.')
    expect(done.text()).toContain('Get every item right for +10 XP.')
  })

  it('says nothing new went to Revision after a set answered all right', async () => {
    api.sets.mockResolvedValue([summary(8, 'At the Café')])
    api.set.mockResolvedValue(foodListening())
    api.check.mockResolvedValue(answerCheck({ correctAnswer: '米饭' }))
    api.complete.mockResolvedValue(
      practiceResult({ type: 'LISTENING', xp: xpResult({ xpEarned: 15, bonusXp: 0 }), nextSet: null }),
    )
    const { wrapper } = await mountAt('/student/practice/listening')
    await finishListeningItems(wrapper, 2)

    const done = wrapper.get('[data-testid="set-done"]')
    expect(done.get('[data-testid="practice-counter"]').text()).toBe('2 of 2 answered')
    expect(done.get('.practice-done-title').text()).toBe('2 of 2 correct')
    expect(done.get('.practice-done-sub').text()).toBe('Nothing new on your Revision list.')
    expect(done.get('.tag').text()).toBe('+15 XP')
    expect(wrapper.get('[data-testid="practise-again"]').text()).toBe('Practise again')
  })

  it('does not promise XP again for a set done before that was not all right this time', async () => {
    api.sets.mockResolvedValue([summary(8, 'At the Café', true)])
    api.set.mockResolvedValue({ ...foodListening('First', 1), done: true })
    const wrapper = await missListeningItem()

    const done = wrapper.get('[data-testid="set-done"]')
    expect(done.text()).toContain('0 of 1 right')
    // The set's XP was paid the first time every item was right; a later run cannot earn it.
    expect(done.text()).toContain('You earned this set’s XP before.')
    expect(done.text()).not.toContain('Get every item right')
  })

  it('does not promise XP that another tab has earned since this run began', async () => {
    api.sets.mockResolvedValueOnce([summary(8, 'At the Café')]).mockResolvedValue([summary(8, 'At the Café', true)])
    api.set.mockResolvedValue(foodListening('First', 1))
    const wrapper = await missListeningItem()
    await flushPromises()
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('You earned this set’s XP before.')
  })

  it('keeps a matching check available for retry if another tab refreshes the catalogue after a lost reply', async () => {
    api.sets.mockResolvedValueOnce([summary(5, 'Greetings')]).mockResolvedValue([summary(6, 'Food')])
    api.set.mockResolvedValue(flashcardSet({ type: 'MATCHING', matchingChoices: ['hello', 'thank you'] }))
    api.check.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(answerCheck({ correct: false }))
    const { wrapper } = await mountAt('/student/practice/matching?set=5')
    await wrapper.get('[data-testid="word-1"]').trigger('click')
    await wrapper.get('[data-testid="meaning-thank you"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="retry-pair"]').exists()).toBe(true)
    receiveDataChange()
    await flushPromises()
    expect(api.sets).toHaveBeenCalledTimes(1)
    await wrapper.get('[data-testid="retry-pair"]').trigger('click')
    await flushPromises()
    expect(api.check.mock.calls[1]).toEqual(api.check.mock.calls[0])
    expect(api.sets).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="unavailable-set"]').exists()).toBe(true)
  })

  it('keeps the first skipped item available for retry after a lost receipt and a rate limit', async () => {
    api.sets.mockResolvedValueOnce([summary(5, 'Food')]).mockResolvedValue([])
    api.set.mockResolvedValue(oneCardSet({ type: 'TYPING' }))
    api.check.mockRejectedValueOnce(new Error('Lost response')).mockRejectedValueOnce(apiStatusError(429, 'Wait'))
    const { wrapper, router } = await mountAt('/student/practice/typing?set=5')
    const skip = wrapper.get('[data-testid="skip"]')
    await skip.trigger('click')
    await flushPromises()
    expect(canUnload()).toBe(false)
    await skip.trigger('click')
    await flushPromises()
    receiveDataChange()
    await flushPromises()
    expect(api.sets).toHaveBeenCalledOnce()
    expect(api.check.mock.calls[0]).toEqual(api.check.mock.calls[1])

    await router.push('/student/home')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('couldn’t confirm')
  })

  it('reopens a changed practice set on the new revision without resending old answers', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValueOnce(oneCardSet()).mockResolvedValueOnce(oneCardSet({ revision: 'set-v2' }))
    api.complete
      .mockRejectedValueOnce(apiStatusError(409, 'This practice set changed. Open the latest version to try again.'))
      .mockResolvedValueOnce(practiceResult())
    const { wrapper } = await mountAt('/student/practice/flashcards?set=5')
    await rateFlashcard(wrapper, 'known')
    expect(wrapper.text()).toContain('Open the latest version')
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(false)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.complete).toHaveBeenCalledOnce()
    await rateFlashcard(wrapper, 'known')
    expect(api.complete.mock.calls.map((args) => args[5])).toEqual(['set-v1', 'set-v2'])
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
  })

  it('keeps a committed result when the set leaves the library and offers only available actions', async () => {
    api.sets
      .mockResolvedValueOnce([summary(5, 'Greetings cards')])
      .mockImplementation(async (type) => (type === 'LISTENING' ? [summary(8, 'Food')] : []))
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(wrapper.find('[data-testid="practise-again"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="next-set"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="next-type"]').attributes('href')).toBe('/student/practice/listening')
    expect(wrapper.text()).toContain('This practice set is unavailable')
  })

  it('replaces a withdrawn suggestion with a published unfinished set and picks up a restored title', async () => {
    const current = summary(5, 'Greetings cards')
    const other = summary(7, 'Travel cards')
    api.sets
      .mockResolvedValueOnce([current, summary(6, 'Food cards'), other])
      .mockResolvedValueOnce([current, summary(4, 'Numbers cards', true), other])
      .mockResolvedValue([current, summary(6, 'Dining out'), other])
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    const next = () => wrapper.get('[data-testid="next-set"]')
    expect(next().text()).toBe('Next set: Travel cards')
    expect(next().attributes('href')).toBe('/student/practice/flashcards?set=7')
    receiveDataChange()
    await flushPromises()
    expect(next().text()).toBe('Next set: Dining out')
    expect(next().attributes('href')).toBe('/student/practice/flashcards?set=6')
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('advances past another tab’s completed suggestion, wrapping to earlier unfinished sets only', async () => {
    const earlier = summary(4, 'Numbers cards')
    const current = summary(5, 'Greetings cards', true)
    const suggested = summary(6, 'Food cards')
    const last = summary(7, 'Travel cards')
    let sets = [earlier, current, suggested, last]
    api.sets.mockResolvedValue(sets)
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards?set=5')
    await rateFlashcard(wrapper, 'known')
    const next = () => wrapper.get('[data-testid="next-set"]').text()
    expect(next()).toBe('Next set: Food cards')

    for (const [id, title] of [
      [6, 'Travel cards'],
      [7, 'Numbers cards'],
      [4, 'Food cards'],
    ] as const) {
      sets = sets.map((set) => (set.id === id ? { ...set, done: true } : set))
      api.sets.mockResolvedValue(sets)
      receiveDataChange()
      await flushPromises()
      expect(next()).toBe('Next set: ' + title)
    }
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('keeps the last receipt visible while an empty catalogue fails and retries', async () => {
    api.sets.mockResolvedValueOnce([summary(5, 'Greetings cards')]).mockResolvedValueOnce([])
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    const done = wrapper.get('[data-testid="set-done"]').element
    api.sets.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange()
    await flushPromises()
    expect(wrapper.get('[data-testid="set-done"]').element).toBe(done)
    expect(wrapper.text()).toContain('Result saved')
    const retry = deferred<PracticeSetSummary[]>()
    api.sets.mockReturnValueOnce(retry.promise)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    expect(wrapper.get('[data-testid="set-done"]').element).toBe(done)
    retry.resolve([summary(6, 'Food cards')])
    await flushPromises()
    expect(wrapper.get('[data-testid="set-6"]').text()).toContain('Food cards')
    expect(wrapper.get('[data-testid="set-done"]').element).toBe(done)
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('keeps the receipt when the catalogue removes a set while its save is in flight', async () => {
    api.sets.mockResolvedValueOnce([summary(5, 'Greetings cards')]).mockResolvedValue([])
    api.set.mockResolvedValue(oneCardSet())
    const saved = deferred<ReturnType<typeof practiceResult>>()
    api.complete.mockReturnValue(saved.promise)
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    receiveDataChange()
    await flushPromises()
    saved.resolve(practiceResult())
    await flushPromises()
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(wrapper.find('[data-testid="practise-again"]').exists()).toBe(false)
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('keeps a withdrawn receipt and allows a fresh replay once the set is published again', async () => {
    const catalogue = [summary(5, 'Greetings cards')]
    api.sets.mockResolvedValue(catalogue)
    api.set.mockResolvedValueOnce(oneCardSet()).mockRejectedValueOnce(apiStatusError(404, 'Practice set not found.'))
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    api.sets.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([])
    await wrapper.get('[data-testid="practise-again"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(wrapper.find('[data-testid="practise-again"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="set-5"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Result saved')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('This practice set is unavailable')
    expect(wrapper.find('[data-testid="practise-again"]').exists()).toBe(false)

    api.sets.mockResolvedValue([summary(5, 'Published again', true)])
    api.set.mockResolvedValue(oneCardSet({ revision: 'set-v2' }))
    receiveDataChange()
    await flushPromises()
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('Published again')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    await wrapper.get('[data-testid="practise-again"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="flashcards-player"]').isVisible()).toBe(true)
    expect(api.set).toHaveBeenCalledTimes(3)
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('keeps the result on screen when the list cannot be read again after the set', async () => {
    api.sets.mockResolvedValueOnce([summary(5, 'Greetings cards')]).mockRejectedValue(new Error('offline'))
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')

    expect(api.sets).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('The sets could not be loaded')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('Greetings cards')
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('XP earned')
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('Completed')
    expect(wrapper.text()).toContain('Result saved')
    api.sets.mockResolvedValueOnce([summary(5, 'Updated cards', true)])
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Result saved')
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('Updated cards')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('opens matching groups for a search and lets the learner fold them without changing the unfiltered list', async () => {
    api.sets.mockResolvedValue([summary(4, 'Numbers cards'), { ...summary(5, 'Greetings cards'), hskLevel: 2 }])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    const search = wrapper.get('input[type="search"]')
    const toggles = () => wrapper.findAll('.practice-set-group-toggle')

    expect(toggles().map((button) => button.attributes('aria-expanded'))).toEqual(['true', 'false'])
    await search.setValue('cards')
    expect(toggles().map((button) => button.attributes('aria-expanded'))).toEqual(['true', 'true'])
    await toggles()[0]!.trigger('click')
    expect(toggles()[0]!.attributes('aria-expanded')).toBe('false')
    await search.setValue('')
    expect(toggles().map((button) => button.attributes('aria-expanded'))).toEqual(['true', 'false'])
  })

  it('says why the search found no set and offers to clear it', async () => {
    api.sets.mockResolvedValue([summary(4, 'Numbers cards'), summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')

    await wrapper.get('input[type="search"]').setValue('pizza')
    const empty = wrapper.get('[data-testid="sets-no-match"]')
    expect(empty.text()).toContain('No sets match “pizza”')
    expect(empty.text()).toContain('Try another topic, or clear the search.')
    expect(empty.get('button').classes()).toContain('btn-secondary')

    await empty.get('button').trigger('click')
    expect(wrapper.find('[data-testid="sets-no-match"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="set-4"]').exists()).toBe(true)
  })

  it('updates the catalogue but keeps the suggested card open when another tab finishes it', async () => {
    api.sets
      .mockResolvedValueOnce([summary(5, 'Greetings cards'), summary(6, 'Food cards')])
      .mockResolvedValue([summary(5, 'Greetings cards', true), summary(6, 'Food cards')])
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await buttonNamed(wrapper, 'Show meaning').trigger('click')
    receiveDataChange()
    await flushPromises()
    expect(wrapper.get('[data-testid="set-5"]').text()).toContain('Completed')
    expect(buttonNamed(wrapper, 'Still learning').exists()).toBe(true)
    expect(api.set).toHaveBeenCalledOnce()
    expect(api.complete).not.toHaveBeenCalled()
  })

  it('keeps the receipt when pinning the set throws after a successful save', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper, router } = await mountAt('/student/practice/flashcards')
    vi.spyOn(router, 'replace').mockRejectedValueOnce(new Error('navigation failed'))
    await rateFlashcard(wrapper, 'known')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(api.complete).toHaveBeenCalledOnce()
  })

  it('recovers from a withdrawn default set after a background refresh', async () => {
    api.sets.mockResolvedValueOnce([summary(5, 'Greetings cards')]).mockResolvedValue([summary(6, 'Food cards')])
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    receiveDataChange()
    await flushPromises()
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="unavailable-set"] a').attributes('href')).toContain('set=6')
    expect(wrapper.get('[data-testid="unavailable-set"] a').classes()).toContain('btn-wrap')
    expect(api.set).toHaveBeenCalledOnce()
  })

  it('offers retry after an unsuccessful refresh without losing a rating', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper } = await mountAt('/student/practice/flashcards')
    await rateFlashcard(wrapper, 'known')
    api.sets.mockRejectedValueOnce(new Error('offline'))
    api.today.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange()
    await flushPromises()
    await wrapper.get('.practice-set-list .callout button').trigger('click')
    await wrapper.get('.practice-goal-line .data-notice button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.find('.practice-set-list .callout').exists()).toBe(false)
    expect(wrapper.text()).toContain('Card 2 of 2')
    expect(api.set).toHaveBeenCalledOnce()
  })

  it('keeps the saved receipt usable when a guard refuses to pin the default set', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards'), summary(6, 'Food cards')])
    api.set.mockResolvedValue(oneCardSet())
    const { wrapper, router } = await mountAt('/student/practice/flashcards')
    router.beforeEach(() => false)
    await rateFlashcard(wrapper, 'known')
    expect(wrapper.get('[data-testid="set-done"]').text()).toContain('Set reviewed')
    expect(api.sets).toHaveBeenCalledOnce()
    await wrapper.get('[data-testid="practise-again"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(true)
  })

  it('does not show the previous result on a new set when its pinning navigation is cancelled', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards'), summary(6, 'Food cards')])
    api.set.mockImplementation((_type, id: number) => Promise.resolve(oneCardSet({ id })))
    const { wrapper, router } = await mountAt('/student/practice/flashcards')
    const pin = deferred<void>()
    const waitForPin = vi.fn(() => pin.promise)
    router.beforeEach((to) => {
      if (to.query.set !== '5') return true
      return waitForPin()
    })
    await rateFlashcard(wrapper, 'known')
    expect(waitForPin).toHaveBeenCalledOnce()

    await router.push({ query: { set: '6' } })
    await flushPromises()
    expect(wrapper.get('.practice-stage h2').text()).toContain('Food cards')
    pin.resolve()
    await flushPromises()

    expect(router.currentRoute.value.query.set).toBe('6')
    expect(wrapper.find('[data-testid="set-done"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="flashcards-player"]').exists()).toBe(true)
    expect(api.sets).toHaveBeenCalledOnce()
  })

  it('does not reload an abandoned activity when pinning redirects to another page', async () => {
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(oneCardSet())
    const router = await testRouter('/student/progress')
    router.addRoute({ path: '/student/practice/:type', name: 'student-practice', component: StudentPracticePage })
    await router.push('/student/practice/flashcards')
    const wrapper = mount(RouterView, { global: { plugins: [router] } })
    await flushPromises()
    router.beforeEach((to) => {
      return to.query.set === '5' ? { name: 'student-progress' } : true
    })
    await rateFlashcard(wrapper, 'known')

    expect(router.currentRoute.value.name).toBe('student-progress')
    expect(wrapper.findComponent(StudentPracticePage).exists()).toBe(false)
    expect(api.sets).toHaveBeenCalledOnce()
  })

  it('retries a failed daily goal fetch when switching practice tabs', async () => {
    api.today.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(today())
    api.sets.mockResolvedValue([summary(5, 'Greetings cards')])
    api.set.mockResolvedValue(flashcardSet())
    const { wrapper, router } = await mountAt('/student/practice/flashcards')

    expect(wrapper.find('[data-testid="daily-goal"]').exists()).toBe(false)
    await router.push('/student/practice/listening')
    await flushPromises()

    expect(api.today).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="daily-goal"]').text()).toContain('20 / 30 XP')
  })
})
