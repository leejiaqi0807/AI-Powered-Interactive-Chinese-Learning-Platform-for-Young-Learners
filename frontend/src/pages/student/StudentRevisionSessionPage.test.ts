import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { hintApi as learnHintApi, revisionApi } from '@/api/learn'
import { setAccessToken } from '@/api/http'
import { apiStatusError, checkChoice, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { answerCheck, hintSettings, hintStep, lessonPlay, xpResult } from '@/test/learnFixtures'
import { mountAtRoute } from '@/test/routes'
import type { RevisionSession, RevisionResult } from '@/types/learn'

const api = vi.hoisted(() => ({
  review: vi.fn<typeof revisionApi.review>(),
  check: vi.fn<typeof revisionApi.check>(),
  complete: vi.fn<typeof revisionApi.complete>(),
  hint: vi.fn<typeof revisionApi.hint>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))

vi.mock('@/api/learn', () => ({ revisionApi: api, hintApi }))

import StudentRevisionSessionPage from './StudentRevisionSessionPage.vue'

const RUN = '2026-05-18T03:00:00.000001'
const SIGNATURE = 'c2lnbmVkLWJ5LXRoZS1zZXJ2ZXI'

function review(context: Partial<RevisionSession['context'][number]> = {}): RevisionSession {
  const first = itemAt(lessonPlay().questions, 0)
  return {
    questions: [{ ...first, id: 7 }],
    context: [
      {
        sourceTitle: 'Polite phrases',
        fromLearn: true,
        yourAnswer: 'teacher',
        stillLearning: false,
        wrongCount: 1,
        ...context,
      },
    ],
    runStartedAt: RUN,
    runSignature: SIGNATURE,
  }
}

const NOTHING_TO_REVIEW: RevisionSession = { ...review(), questions: [], context: [] }

/** One item cleared and none left, from Learn; `overrides` say otherwise. */
function reviewed(overrides: Partial<RevisionResult> = {}): RevisionResult {
  return { cleared: 1, left: 0, learnLeft: 0, practiceLeft: 0, changed: 0, xp: xpResult(), ...overrides }
}

async function mountPage() {
  return (await mountAtRoute(StudentRevisionSessionPage, '/student/practice/review')).wrapper
}

/** Checks an answer and goes on, which finishes the review after its last item. */
async function answerAndContinue(wrapper: VueWrapper, option = 0): Promise<void> {
  await checkChoice(wrapper, option)
  await wrapper.get('[data-testid="continue"]').trigger('click')
  await flushPromises()
}

describe('StudentRevisionSessionPage (focus mode review)', () => {
  beforeEach(() => {
    api.review.mockResolvedValue(review())
    // A new sign-in, so the shared hint settings are read again: hints are off unless a test turns them on.
    setAccessToken(null)
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
  })

  it('only advertises single digit shortcuts even when a typing review offers more choices', async () => {
    const run = review()
    const options = Array.from('一二三四五六七八九十', (text) => ({ text, pinyin: null }))
    api.review.mockResolvedValue({ ...run, questions: [{ ...itemAt(run.questions, 0), options }] })
    const wrapper = await mountPage()
    expect(wrapper.get('.focus-footer-middle').text()).toContain('Press 1–9 to choose')
    expect(wrapper.findAll('.option-keycap')).toHaveLength(9)
    await wrapper.get('[data-testid="option-9"]').trigger('click')
    expect(wrapper.get('[data-testid="option-9"]').attributes('aria-pressed')).toBe('true')
  })

  it('keeps the submitted choice pending and allows a new answer after a failed check', async () => {
    const checked = deferred<never>()
    api.check.mockReturnValue(checked.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="check"]').trigger('click')
    await wrapper.get('[data-testid="option-1"]').trigger('click')
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')

    checked.reject(new Error('offline'))
    await flushPromises()
    await wrapper.get('[data-testid="option-1"]').trigger('click')
    expect(wrapper.get('[data-testid="option-1"]').attributes('aria-pressed')).toBe('true')
    api.check.mockResolvedValue(answerCheck())
    await wrapper.get('[data-testid="check"]').trigger('click')
    await flushPromises()
    expect(api.check).toHaveBeenLastCalledWith({ questionId: 7, expectedWrongCount: 1, answer: 'teacher' })
  })

  it('asks each waiting mistake again with where it came from and clears it when answered right', async () => {
    api.check.mockResolvedValue(answerCheck({ explanation: '名字 (míngzi) means “name”.' }))
    const saving = deferred<RevisionResult>()
    api.complete.mockReturnValueOnce(saving.promise)
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Revision · 1 of 1')
    // Where it came from follows the word's pinyin.
    expect(wrapper.get('.learn-question-pinyin').text()).toBe(
      'míngzi · Learn · Polite phrases · you answered “teacher” last time',
    )
    expect(wrapper.get('.focus-topbar [role="progressbar"]').attributes('aria-valuenow')).toBe('0')
    expect(wrapper.get('.focus-footer-middle').text()).toBe('Press 1–2 to choose · Enter to check')

    await checkChoice(wrapper, 0)
    expect(api.check).toHaveBeenCalledWith({ questionId: 7, expectedWrongCount: 1, answer: 'name' })
    // Checked: the right option is marked and the footer says why.
    expect(wrapper.get('[data-testid="option-0"]').classes()).toContain('is-correct')
    const bar = wrapper.get('[data-testid="check-bar"]')
    expect(bar.get('.learn-checkbar-title').text()).toBe('Correct!')
    expect(bar.text()).toContain('名字 (míngzi) means “name”.')

    const finish = wrapper.get<HTMLButtonElement>('[data-testid="continue"]').element
    finish.click()
    finish.click()
    await flushPromises()
    expect(api.complete).toHaveBeenCalledTimes(1)
    expect(api.complete).toHaveBeenCalledWith(
      [{ questionId: 7, expectedWrongCount: 1, answer: 'name' }],
      expect.any(String),
    )
    const close = wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]')
    expect(close.element.disabled).toBe(true)
    saving.resolve(reviewed({ left: 5 }))
    await flushPromises()
    expect(close.element.disabled).toBe(false)
    const done = wrapper.get('[data-testid="review-complete"]')
    expect(done.get('h2').text()).toBe('Review complete!')
    expect(done.findAll('dt').map((term) => term.text())).toEqual(['XP earned', 'cleared', 'left for later'])
    expect(done.findAll('dd').map((value) => value.text())).toEqual(['+10', '1', '5'])
    expect(done.get('.practice-review-streak').text()).toBe('2-day streak · 10 / 20 XP today')
    expect(wrapper.get('[data-testid="review-done"]').attributes('href')).toBe('/student/practice/revision')
    expect(wrapper.get('.focus-topbar [role="progressbar"]').attributes('aria-valuenow')).toBe('100')
  })

  it('keeps the original review operation and explains an unconfirmed result on exit', async () => {
    api.check.mockResolvedValue(answerCheck())
    api.complete
      .mockRejectedValueOnce(new Error('Response lost'))
      .mockRejectedValueOnce({ response: { status: 429 } })
      .mockResolvedValueOnce(reviewed())
    const wrapper = await mountPage()
    await checkChoice(wrapper, 0)
    for (let attempt = 0; attempt < 2; attempt++) {
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
    }
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain(
      'We couldn’t confirm whether your result was saved.',
    )
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await wrapper.get('[data-testid="continue"]').trigger('click')
    await flushPromises()
    const key = api.complete.mock.calls[0]![1]
    expect(key).toEqual(expect.any(String))
    expect(api.complete.mock.calls.map((call) => call[1])).toEqual([key, key, key])
    expect(wrapper.get('[data-testid="review-complete"] h2').text()).toBe('All fixed!')
  })

  it('names a flashcard marked “Still learning” as where the mistake came from', async () => {
    api.review.mockResolvedValue(
      review({ sourceTitle: 'Greetings', fromLearn: false, yourAnswer: null, stillLearning: true }),
    )
    const wrapper = await mountPage()

    expect(wrapper.get('.learn-question-pinyin').text()).toBe('míngzi · marked “Still learning” in Flashcards')
  })

  it('shows the right answer after Skip, and that the mistake stays on the list', async () => {
    api.check.mockResolvedValue(
      answerCheck({ correct: false, correctAnswer: 'name', explanation: '名字 (míngzi) means “name”.' }),
    )
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()

    expect(api.check).toHaveBeenCalledWith({ questionId: 7, expectedWrongCount: 1, answer: null })
    const bar = wrapper.get('[data-testid="check-bar"]')
    expect(bar.get('.learn-checkbar-title').text()).toBe('Skipped')
    expect(bar.get('.learn-checkbar-explanation').text()).toBe('名字 (míngzi) means “name”.')
    expect(bar.get('[data-testid="answer-note"]').text()).toBe('It stays on your Revision list.')
    // No pick of the learner's is marked: only the right answer, in place, so the band does not write it again.
    expect(wrapper.get('[data-testid="option-0"]').classes()).toContain('is-correct')
    expect(wrapper.findAll('.option-row.is-wrong')).toHaveLength(0)
    expect(bar.find('.learn-checkbar-answer').exists()).toBe(false)
  })

  it('says a wrong answer stays on the Revision list too', async () => {
    api.check.mockResolvedValue(answerCheck({ correct: false, correctAnswer: 'name', explanation: null }))
    const wrapper = await mountPage()

    await checkChoice(wrapper, 1)
    expect(api.check).toHaveBeenCalledWith({ questionId: 7, expectedWrongCount: 1, answer: 'teacher' })
    const bar = wrapper.get('[data-testid="check-bar"]')
    expect(bar.get('.learn-checkbar-title').text()).toBe('Not quite.')
    expect(bar.get('.learn-checkbar-explanation').text()).toBe('It stays on your Revision list.')
  })

  it('picks with the number keys and checks with Enter, as a lesson does', async () => {
    api.check.mockResolvedValue(answerCheck())
    const wrapper = await mountPage()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }))
    await flushPromises()
    expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flushPromises()
    expect(api.check).toHaveBeenCalledWith({ questionId: 7, expectedWrongCount: 1, answer: 'name' })
  })

  // The server reads a built answer as the lesson shows it (Chinese tiles close up, other words keep their spaces).
  it.each(['Good night', 'mā bà dú hē', '我叫'])('shows the last answer “%s” as the server reads it', async (sent) => {
    api.review.mockResolvedValue(review({ yourAnswer: sent }))
    expect((await mountPage()).text()).toContain(`you answered “${sent}” last time`)
  })

  it('leaves without asking when nothing was answered', async () => {
    const { wrapper, router } = await mountAtRoute(StudentRevisionSessionPage, '/student/practice/review')

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/student/practice/revision')
  })

  it('asks before leaving once something was answered', async () => {
    api.check.mockResolvedValue(answerCheck())
    const { wrapper, router } = await mountAtRoute(StudentRevisionSessionPage, '/student/practice/review')
    await checkChoice(wrapper, 0)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave the review?')
    expect(dialog.text()).toContain(
      'If you leave now, your progress in this review isn’t saved. Your items stay on the Revision list.',
    )
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep going')
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Leave')

    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-practice-review')

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/practice/revision')
  })

  it('checks before history replaces the current answers with another group', async () => {
    const { wrapper, router } = await mountAtRoute(StudentRevisionSessionPage, '/student/practice/review?source=LEARN')
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(true)

    await router.replace({ query: { source: 'PRACTICE' } })
    await flushPromises()
    expect(router.currentRoute.value.query.source).toBe('LEARN')
    expect(api.review).toHaveBeenCalledOnce()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.review).toHaveBeenLastCalledWith('PRACTICE')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
  })

  it('reviews one selected item, then offers the remaining batch and remembers the list page', async () => {
    api.check.mockResolvedValue(answerCheck())
    api.complete.mockResolvedValue(reviewed({ left: 8, learnLeft: 8 }))
    const { wrapper } = await mountAtRoute(
      StudentRevisionSessionPage,
      '/student/practice/review?source=learn&page=2&revisionItemId=7',
    )
    expect(api.review).toHaveBeenCalledWith('LEARN', 7)
    await answerAndContinue(wrapper)
    expect(wrapper.get('[data-testid="review-done"]').attributes('href')).toBe(
      '/student/practice/revision?source=LEARN&page=2',
    )
    await wrapper.get('[data-testid="review-more"]').trigger('click')
    await flushPromises()
    expect(api.review).toHaveBeenLastCalledWith('LEARN')
    expect(wrapper.find('[data-testid="review-complete"]').exists()).toBe(false)
  })

  it.each(['other', 'LEARN&source=PRACTICE'])('requires a new selection for an invalid source %s', async (source) => {
    const { wrapper, router } = await mountAtRoute(
      StudentRevisionSessionPage,
      '/student/practice/review?source=' + source,
    )
    expect(api.review).not.toHaveBeenCalled()
    expect(wrapper.get('a').attributes('href')).toBe('/student/practice/revision')
    await router.replace({ query: { source: 'all' } })
    await flushPromises()
    expect(api.review).toHaveBeenCalledWith(null)
  })

  it('never falls back to an unrelated batch for a malformed selection or a cleared row', async () => {
    const { wrapper, router } = await mountAtRoute(
      StudentRevisionSessionPage,
      '/student/practice/review?revisionItemId=bad',
    )
    expect(api.review).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('This item is no longer available')
    api.review.mockResolvedValueOnce(NOTHING_TO_REVIEW)
    await router.replace({ query: { revisionItemId: 8 } })
    await flushPromises()
    expect(api.review).toHaveBeenCalledWith(null, 8)
    expect(wrapper.text()).toContain('This item is no longer available')
  })

  it('moves from a cleared group to the other source and starts a fresh batch on repeat', async () => {
    api.check.mockResolvedValue(answerCheck())
    api.complete
      .mockResolvedValueOnce(reviewed({ left: 2, practiceLeft: 2 }))
      .mockResolvedValueOnce(reviewed({ cleared: 0, left: 2, practiceLeft: 2, changed: 1 }))
    const { wrapper, router } = await mountAtRoute(StudentRevisionSessionPage, '/student/practice/review?source=LEARN')
    await answerAndContinue(wrapper)
    const more = '[data-testid="review-more"]'
    expect(wrapper.get(more).text()).toBe('Review items from Practice (2)')
    await wrapper.get(more).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.source).toBe('PRACTICE')
    expect(api.review).toHaveBeenLastCalledWith('PRACTICE')
    await answerAndContinue(wrapper)
    expect(wrapper.text()).toContain('One answer changed elsewhere')
    await wrapper.get(more).trigger('click')
    await flushPromises()
    expect(api.review).toHaveBeenCalledTimes(3)
    expect(wrapper.find('[data-testid="review-complete"]').exists()).toBe(false)
    expect(api.complete.mock.calls[1]?.[1]).not.toBe(api.complete.mock.calls[0]?.[1])
  })

  it('celebrates an empty list once the last mistake is fixed', async () => {
    api.check.mockResolvedValue(answerCheck())
    api.complete.mockResolvedValue(reviewed())
    const wrapper = await mountPage()

    await answerAndContinue(wrapper)
    expect(wrapper.get('[data-testid="review-complete"] h2').text()).toBe('All fixed!')
    expect(wrapper.find('[data-testid="review-more"]').exists()).toBe(false)
    await wrapper.get('.focus-footer a[href="/student/learn"]').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe('/student/learn')
  })

  it.each([
    [1, { xpEarned: 0 }, 'You already earned today’s Revision XP.'],
    [0, { xpEarned: 0 }, 'First item cleared each day earns +10 XP'],
    [1, { xpEarned: 10, bonusXp: 5 }, 'Includes +5 XP for reaching today’s goal.'],
  ])('explains the XP of a review (%s cleared, %o)', async (cleared, xp, note) => {
    api.check.mockResolvedValue(answerCheck())
    api.complete.mockResolvedValue(reviewed({ cleared, left: 2, xp: xpResult(xp) }))
    const wrapper = await mountPage()

    await answerAndContinue(wrapper)
    expect(wrapper.get('[data-testid="review-xp-note"]').text()).toBe(note)
  })

  it('opens the rank-up dialog a moment after a review that passed a rank', async () => {
    api.check.mockResolvedValue(answerCheck())
    api.complete.mockResolvedValue(
      reviewed({ left: 5, xp: xpResult({ currentStreak: 8, rankUp: { rank: 4, rankXp: 300, nextRankXp: 400 } }) }),
    )
    const wrapper = await mountPage()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await answerAndContinue(wrapper)
    expect(wrapper.find('[data-testid="rank-up"]').exists()).toBe(false)

    vi.advanceTimersByTime(600)
    await flushPromises()
    expect(wrapper.get('[data-testid="rank-up"]').text()).toContain('You reached 300 XP with today’s practice.')
    await wrapper.get('[data-testid="rank-up-keep-going"]').trigger('click')
    expect(wrapper.find('[data-testid="rank-up"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="review-complete"]').exists()).toBe(true)
  })

  it.each([
    ['listening set gets the listening wording', '一杯茶', 'Click Slow and listen to the start: it begins with “y…”.'],
    ['choice keeps the plain wording', null, 'The answer starts with the sound “y…”.'],
  ])('words the hint of a mistake from a Practice %s, in the footer', async (_case, audioText, sentence) => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.hint.mockResolvedValue(hintStep({ kind: 'FIRST_SOUND', text: 'y', count: 3 }))
    // As the server sends a Practice mistake: no question type; a listening one has its audio and no characters.
    api.review.mockResolvedValue({
      questions: [
        {
          id: 9,
          answerKind: 'CHOICE',
          type: null,
          prompt: 'Which phrase did you hear?',
          hanzi: null,
          pinyin: null,
          meaning: null,
          audioText,
          options: [
            { text: '一杯茶', pinyin: 'yì bēi chá' },
            { text: '一碗米饭', pinyin: 'yì wǎn mǐfàn' },
          ],
          tiles: [],
        },
      ],
      context: [
        { sourceTitle: 'At the café', fromLearn: false, yourAnswer: '一碗米饭', stillLearning: false, wrongCount: 3 },
      ],
      runStartedAt: RUN,
      runSignature: SIGNATURE,
    })
    const wrapper = await mountPage()

    expect(wrapper.get('.focus-footer-middle [data-testid="hint-offer"]').text()).toContain('Ask SparkBot')
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    // The hint names the review's run: the server counts its hints against the level's limit.
    expect(api.hint).toHaveBeenCalledWith(9, expect.objectContaining({ runStartedAt: RUN, runSignature: SIGNATURE }), 3)
    const card = wrapper.get('.focus-footer-middle [data-testid="hint-card"]')
    expect(card.get('.hint-panel-text').text()).toBe(sentence)
    expect(card.get('.hint-panel-note').text()).toBe('Hints never cost XP.')
  })

  it('says why the server refused a hint and offers none more for that mistake, as Practice does', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 2 }))
    api.hint.mockRejectedValueOnce(apiStatusError(400, 'There are no hints left in this set.'))
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()

    expect(api.hint).toHaveBeenCalledWith(7, expect.objectContaining({ runStartedAt: RUN, runSignature: SIGNATURE }), 1)
    expect(wrapper.get('[data-testid="hint-failed"]').text()).toBe('There are no hints left in this set.')
    expect(wrapper.find('[data-testid="hint-offer"]').exists()).toBe(false)
    expect(api.hint).toHaveBeenCalledTimes(1)
  })

  it('offers to reload a changed mistake immediately when asking for a hint', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.hint.mockRejectedValueOnce(apiStatusError(409, 'This item changed. Reload Revision to continue.'))
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="review-reload"]').text()).toBe('Reload Revision')
    expect(wrapper.find('[data-testid="hint-offer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="skip"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="option-0"]').attributes('disabled')).toBeDefined()
  })

  it('replaces an earlier check error when a hint confirms the mistake has changed', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.check.mockRejectedValueOnce(apiStatusError(503, 'Check unavailable'))
    api.hint.mockRejectedValueOnce(apiStatusError(409, 'This item changed. Reload Revision to continue.'))
    const wrapper = await mountPage()
    await checkChoice(wrapper, 0)
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="review-reload"]').text()).toBe('Reload Revision')
    expect(wrapper.get('[role="alert"]').text()).toContain('This item changed')
    expect(wrapper.find('[data-testid="check"]').exists()).toBe(false)
  })

  it('says there is nothing to review when no mistake is waiting', async () => {
    api.review.mockResolvedValue(NOTHING_TO_REVIEW)
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Nothing to review')
    expect(wrapper.get('a').text()).toBe('Open Revision')
    expect(wrapper.get('a').attributes('href')).toBe('/student/practice/revision')
    expect(wrapper.find('[data-testid="check-bar"]').exists()).toBe(false)
    expect(wrapper.find('.focus-topbar [role="progressbar"]').exists()).toBe(false)
  })

  it('sends the version of each mistake the learner actually saw when checking and finishing', async () => {
    const batch = review({ wrongCount: 2 })
    api.review.mockResolvedValueOnce({
      ...batch,
      questions: [...batch.questions, { ...itemAt(batch.questions, 0), id: 9 }],
      context: [...batch.context, { ...itemAt(batch.context, 0), wrongCount: 5 }],
    })
    api.check.mockResolvedValue(answerCheck())
    api.complete.mockResolvedValue(reviewed({ left: 1 }))
    const wrapper = await mountPage()
    const expected = [
      { questionId: 7, answer: 'name', expectedWrongCount: 2 },
      { questionId: 9, answer: 'teacher', expectedWrongCount: 5 },
    ]
    await answerAndContinue(wrapper, 0)
    await answerAndContinue(wrapper, 1)
    expect(api.check.mock.calls.map(([submitted]) => submitted)).toEqual(expected)
    expect(api.complete).toHaveBeenCalledWith(expected, expect.any(String))
  })

  it('omits changed items, keeps the original versions and retries the earlier answers after a lost receipt', async () => {
    const batch = review()
    api.review.mockResolvedValue({
      ...batch,
      questions: [7, 8, 9, 10].map((id) => ({ ...itemAt(batch.questions, 0), id })),
      context: [1, 3, 4, 5].map((wrongCount) => ({ ...itemAt(batch.context, 0), wrongCount })),
    })
    api.check
      .mockResolvedValueOnce(answerCheck())
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce(answerCheck())
      .mockRejectedValueOnce({ response: { status: 404 } })
    api.complete.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(reviewed({ cleared: 2, left: 1 }))
    const wrapper = await mountPage()
    for (const id of [7, 8, 9, 10]) {
      await checkChoice(wrapper, 0)
      const action = id % 2 ? 'continue' : 'review-omit'
      await wrapper.get(`[data-testid="${action}"]`).trigger('click')
      await flushPromises()
    }
    const payload = [
      { questionId: 7, expectedWrongCount: 1, answer: 'name' },
      { questionId: 9, expectedWrongCount: 4, answer: 'name' },
    ]
    expect(api.complete).toHaveBeenCalledWith(payload, expect.any(String))
    await wrapper.get('[data-testid="review-omit"]').trigger('click')
    await flushPromises()
    expect(api.complete).toHaveBeenLastCalledWith(payload, api.complete.mock.calls[0]![1])
    expect(wrapper.find('[data-testid="review-complete"]').exists()).toBe(true)
    expect(api.review).toHaveBeenCalledOnce()
  })

  it('gives the focus back to Finish when the receipt of the earlier answers is lost', async () => {
    const batch = review()
    api.review.mockResolvedValue({
      ...batch,
      questions: [...batch.questions, { ...itemAt(batch.questions, 0), id: 9 }],
      context: [...batch.context, ...batch.context],
    })
    api.check.mockResolvedValueOnce(answerCheck()).mockRejectedValueOnce({ response: { status: 409 } })
    const saving = deferred<never>()
    api.complete.mockReturnValueOnce(saving.promise)
    const { wrapper } = await mountAtRoute(StudentRevisionSessionPage, '/student/practice/review', {
      attachTo: document.body,
    })
    await answerAndContinue(wrapper)
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    wrapper.get<HTMLButtonElement>('[data-testid="check"]').element.focus()
    await wrapper.get('[data-testid="check"]').trigger('click')
    await flushPromises()
    const finish = wrapper.get<HTMLButtonElement>('[data-testid="review-omit"]')
    expect(document.activeElement).toBe(finish.element)

    await finish.trigger('click')
    // Disabled while it saves, the button drops the focus.
    expect(finish.element.disabled).toBe(true)
    finish.element.blur()
    saving.reject(new Error('offline'))
    await flushPromises()
    expect(document.activeElement).toBe(finish.element)
  })

  it.each([404, 409])('offers Reload Revision when a concurrent change returns %i', async (status) => {
    api.check.mockRejectedValueOnce(apiStatusError(status, 'This item is no longer on your Revision list.'))
    const wrapper = await mountPage()
    await checkChoice(wrapper, 0)

    const reload = wrapper.get('[data-testid="review-reload"]')
    expect(reload.text()).toBe('Reload Revision')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flushPromises()
    expect(api.check).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="check"]').exists()).toBe(false)
    api.review.mockResolvedValueOnce(NOTHING_TO_REVIEW)
    await reload.trigger('click')
    await flushPromises()

    expect(api.review).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Nothing to review')
  })
})
