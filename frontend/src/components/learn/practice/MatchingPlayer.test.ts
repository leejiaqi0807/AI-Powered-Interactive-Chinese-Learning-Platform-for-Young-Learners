import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi, practiceApi } from '@/api/learn'
import { progressVersion } from '@/composables/dataChanges'
import { buttonElsewhere, deferred, mountPlayer } from '@/test/helpers'
import { answerCheck, flashcardSet, hintSettings, hintStep, practiceItem, practiceResult } from '@/test/learnFixtures'
import type { PracticeSet } from '@/types/learn'
import { storageKeys } from '@/utils/storage'

const matchingSet: PracticeSet = {
  ...flashcardSet(),
  id: 9,
  type: 'MATCHING',
  items: [practiceItem('1', { hanzi: '妈妈', pinyin: 'māma' }), practiceItem('2', { hanzi: '爸爸', pinyin: 'bàba' })],
  matchingChoices: ['dad', 'mum'],
}

const fourPairs: PracticeSet = {
  ...matchingSet,
  items: [
    ...matchingSet.items,
    practiceItem('3', { hanzi: '学生', pinyin: 'xuésheng' }),
    practiceItem('4', { hanzi: '老师', pinyin: 'lǎoshī' }),
  ],
  matchingChoices: [...matchingSet.matchingChoices, 'student', 'teacher'],
}

const api = vi.hoisted(() => ({
  check: vi.fn<typeof practiceApi.check>(),
  complete: vi.fn<typeof practiceApi.complete>(),
  hint: vi.fn<typeof practiceApi.hint>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))

vi.mock('@/api/learn', () => ({ practiceApi: api, hintApi }))

import MatchingPlayer from './MatchingPlayer.vue'

const right = answerCheck({ correct: true })
const wrong = answerCheck({ correct: false, correctAnswer: 'mum' })
const tile = (wrapper: VueWrapper, id: string) => wrapper.get<HTMLButtonElement>(`[data-testid="${id}"]`)

async function pair(wrapper: VueWrapper, key: string, meaning: string) {
  await tile(wrapper, `word-${key}`).trigger('click')
  await tile(wrapper, `meaning-${meaning}`).trigger('click')
  await flushPromises()
}

describe('MatchingPlayer', () => {
  beforeEach(() => {
    setAccessToken(null)
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
    api.check.mockResolvedValue(right)
    api.complete.mockResolvedValue(practiceResult({ type: 'MATCHING' }))
  })

  it('grades one pair per click, numbers and locks both tiles, then finishes once in set order', async () => {
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    // No button checks the board: a pair is graded as soon as its meaning is picked.
    expect(wrapper.find('.practice-footer').exists()).toBe(false)
    expect(tile(wrapper, 'meaning-mum').element.disabled).toBe(true)
    await pair(wrapper, '2', 'dad')

    expect(api.check).toHaveBeenCalledExactlyOnceWith(
      'MATCHING',
      9,
      { itemKey: '2', answer: 'dad' },
      expect.any(String),
      'set-v1',
    )
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Correct! 爸爸 — dad')
    expect(wrapper.text()).toContain('1 of 2 paired')
    for (const id of ['word-2', 'meaning-dad']) {
      const button = tile(wrapper, id)
      expect(button.classes()).toContain('is-correct')
      expect(button.get('.practice-match-index').text()).toBe('1')
      expect(button.element.disabled).toBe(true)
    }
    expect(tile(wrapper, 'meaning-dad').attributes('aria-label')).toBe('dad, paired with 爸爸 — correct pair')
    expect(document.activeElement).toBe(tile(wrapper, 'word-1').element)
    expect(wrapper.find('[data-testid="continue"]').exists()).toBe(false)
    expect(api.complete).not.toHaveBeenCalled()

    await tile(wrapper, 'word-1').trigger('click')
    await tile(wrapper, 'meaning-dad').trigger('click')
    expect(api.check).toHaveBeenCalledTimes(1)
    await tile(wrapper, 'meaning-mum').trigger('click')
    await flushPromises()
    expect(api.check).toHaveBeenCalledTimes(2)
    expect(api.check.mock.calls[1]![3]).not.toBe(api.check.mock.calls[0]![3])
    expect(wrapper.get('[data-testid="check-bar"]').text()).toBe('2 of 2 pairs right')
    expect(document.activeElement).toBe(tile(wrapper, 'continue').element)
    expect(api.complete).not.toHaveBeenCalled()
    await tile(wrapper, 'continue').trigger('click')
    await flushPromises()
    expect(api.complete).toHaveBeenCalledExactlyOnceWith(
      'MATCHING',
      9,
      [
        { itemKey: '1', answer: 'mum' },
        { itemKey: '2', answer: 'dad' },
      ],
      undefined,
      expect.any(String),
      'set-v1',
    )
    expect(wrapper.emitted('finished')).toHaveLength(1)
    expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ recap: '妈妈 mum · 爸爸 dad' })
  })

  it('marks a mismatch immediately, keeps the word selected and scores its first try even after correction', async () => {
    api.check.mockResolvedValueOnce(wrong)
    api.complete.mockResolvedValue(practiceResult({ type: 'MATCHING', correctCount: 1, allCorrect: false }))
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    const before = progressVersion.value
    await pair(wrapper, '1', 'dad')
    expect(progressVersion.value).toBeGreaterThan(before)
    expect(wrapper.text()).toContain('0 of 2 paired')
    expect(wrapper.text()).toContain('妈妈 · 2 tries left')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Try another meaning for 妈妈')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Saved to Revision.')
    expect(tile(wrapper, 'word-1').attributes('aria-pressed')).toBe('true')
    expect(tile(wrapper, 'word-1').classes()).toContain('is-wrong')
    expect(tile(wrapper, 'meaning-dad').classes()).toContain('is-wrong')
    expect(tile(wrapper, 'meaning-dad').attributes('aria-label')).toBe('dad, paired with 妈妈 — wrong pair')
    expect(document.activeElement).toBe(tile(wrapper, 'meaning-mum').element)
    await tile(wrapper, 'meaning-dad').trigger('click')
    expect(api.check).toHaveBeenCalledTimes(1)
    await tile(wrapper, 'meaning-mum').trigger('click')
    await flushPromises()
    expect(tile(wrapper, 'word-1').classes()).toContain('is-correct')
    expect(tile(wrapper, 'meaning-dad').classes()).not.toContain('is-wrong')
    expect(wrapper.text()).toContain('1 of 2 paired')
    await pair(wrapper, '2', 'dad')
    expect(api.check).toHaveBeenCalledTimes(3)
    expect(wrapper.get('[data-testid="check-bar"]').text()).toBe('1 of 2 correct on the first try')
    await tile(wrapper, 'continue').trigger('click')
    await flushPromises()
    expect(api.complete.mock.calls[0]![2]).toEqual([
      { itemKey: '1', answer: 'dad' },
      { itemKey: '2', answer: 'dad' },
    ])
    expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ result: { correctCount: 1, allCorrect: false } })
  })

  it('counts misses per word, even when switching words, and locks only the revealed answer on miss three', async () => {
    const wrapper = await mountPlayer(MatchingPlayer, fourPairs)
    api.check
      .mockResolvedValueOnce(wrong)
      .mockResolvedValueOnce(answerCheck({ correct: false, correctAnswer: 'dad' }))
      .mockResolvedValueOnce(wrong)
      .mockResolvedValueOnce(wrong)
    await pair(wrapper, '1', 'dad')
    await pair(wrapper, '2', 'mum')
    expect(wrapper.text()).toContain('爸爸 · 2 tries left')
    await tile(wrapper, 'word-1').trigger('click')
    expect(wrapper.text()).toContain('妈妈 · 2 tries left')
    await tile(wrapper, 'meaning-student').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('妈妈 · 1 try left')
    expect(wrapper.find('.is-revealed').exists()).toBe(false)
    await tile(wrapper, 'meaning-teacher').trigger('click')
    await flushPromises()
    expect(api.check).toHaveBeenCalledTimes(4)
    expect(wrapper.text()).toContain('1 of 4 paired')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Answer shown · 妈妈 — mum')
    for (const id of ['word-1', 'meaning-mum']) {
      const button = tile(wrapper, id)
      expect(button.element.disabled).toBe(true)
      expect(button.classes()).toContain('is-revealed')
      expect(button.classes()).not.toContain('is-correct')
      expect(button.get('.practice-match-index').text()).toBe('1')
    }
    expect(document.activeElement).toBe(tile(wrapper, 'word-2').element)
    await tile(wrapper, 'word-2').trigger('click')
    expect(wrapper.text()).toContain('爸爸 · 2 tries left')
    expect(tile(wrapper, 'meaning-teacher').element.disabled).toBe(false)
    await tile(wrapper, 'meaning-mum').trigger('click')
    expect(api.check).toHaveBeenCalledTimes(4)
    await tile(wrapper, 'meaning-dad').trigger('click')
    await flushPromises()
    await pair(wrapper, '3', 'student')
    await pair(wrapper, '4', 'teacher')
    expect(wrapper.get('[data-testid="check-bar"]').text()).toBe('2 of 4 correct on the first try')
    await tile(wrapper, 'continue').trigger('click')
    await flushPromises()
    expect(api.complete.mock.calls[0]![2]).toEqual([
      { itemKey: '1', answer: 'dad' },
      { itemKey: '2', answer: 'mum' },
      { itemKey: '3', answer: 'student' },
      { itemKey: '4', answer: 'teacher' },
    ])
  })

  it('allows a correct third try and does not use another try for a lost reply', async () => {
    const wrapper = await mountPlayer(MatchingPlayer, fourPairs)
    api.check.mockResolvedValueOnce(wrong).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(wrong)
    await tile(wrapper, 'word-1').trigger('click')
    expect(wrapper.text()).toContain('妈妈 · 3 tries left')
    await tile(wrapper, 'meaning-dad').trigger('click')
    await flushPromises()
    await tile(wrapper, 'meaning-student').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('妈妈 · 2 tries left')
    await tile(wrapper, 'retry-pair').trigger('click')
    await flushPromises()
    expect(api.check.mock.calls[2]).toEqual(api.check.mock.calls[1])
    expect(wrapper.text()).toContain('妈妈 · 1 try left')
    await tile(wrapper, 'meaning-mum').trigger('click')
    await flushPromises()
    expect(tile(wrapper, 'word-1').classes()).toContain('is-correct')
    expect(wrapper.find('.is-revealed').exists()).toBe(false)
    expect(wrapper.text()).toContain('1 of 4 paired')
  })

  it('allows switching words after a miss without losing an earlier match or counting the miss as paired', async () => {
    const wrapper = await mountPlayer(MatchingPlayer, {
      ...matchingSet,
      items: [...matchingSet.items, practiceItem('3', { hanzi: '学生', pinyin: 'xuésheng' })],
      matchingChoices: [...matchingSet.matchingChoices, 'student'],
    })
    await pair(wrapper, '1', 'mum')
    api.check.mockResolvedValueOnce(wrong)
    await pair(wrapper, '2', 'student')
    expect(wrapper.text()).toContain('1 of 3 paired')
    await pair(wrapper, '3', 'student')
    expect(tile(wrapper, 'word-1').element.disabled).toBe(true)
    expect(tile(wrapper, 'word-2').element.disabled).toBe(false)
    expect(tile(wrapper, 'word-3').element.disabled).toBe(true)
    expect(wrapper.text()).toContain('2 of 3 paired')
    expect(wrapper.find('[data-testid="continue"]').exists()).toBe(false)
  })

  it('blocks changes and clicks while checking, and keeps focus if the learner moved away', async () => {
    const pending = deferred<typeof right>()
    api.check.mockReturnValueOnce(pending.promise)
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    const elsewhere = buttonElsewhere()
    await pair(wrapper, '1', 'mum')
    expect(wrapper.findAll('.practice-match-tile:enabled')).toHaveLength(0)
    await pair(wrapper, '2', 'dad')
    expect(api.check).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('0 of 2 paired')
    elsewhere.focus()
    pending.resolve(right)
    await flushPromises()
    expect(wrapper.text()).toContain('1 of 2 paired')
    expect(document.activeElement).toBe(elsewhere)
  })

  it('discards late grades and prevents an old board from submitting as another learner', async () => {
    const pending = deferred<typeof right>()
    api.check.mockReturnValue(pending.promise)
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    await pair(wrapper, '1', 'dad')
    const before = progressVersion.value
    setAccessToken('another-learner')
    pending.resolve(wrong)
    await flushPromises()
    expect(progressVersion.value).toBe(before)
    expect(wrapper.find('[data-testid="check-bar"]').exists()).toBe(false)
    await pair(wrapper, '2', 'dad')
    expect(api.check).toHaveBeenCalledTimes(1)
  })

  it('retries only the unconfirmed pair with its original operation ID', async () => {
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    await pair(wrapper, '1', 'mum')
    api.check.mockRejectedValueOnce(new Error('offline'))
    await pair(wrapper, '2', 'dad')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="check-bar"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('1 of 2 paired')
    expect(wrapper.findAll('.practice-match-tile:enabled')).toHaveLength(0)
    expect(document.activeElement).toBe(tile(wrapper, 'retry-pair').element)
    await tile(wrapper, 'retry-pair').trigger('click')
    await flushPromises()
    expect(api.check).toHaveBeenCalledTimes(3)
    expect(api.check.mock.calls[2]).toEqual(api.check.mock.calls[1])
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^answers:/)
    expect(wrapper.get('[data-testid="check-bar"]').text()).toBe('2 of 2 pairs right')
    expect(api.complete).not.toHaveBeenCalled()
  })

  it('retries a lost completion without checking pairs again', async () => {
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    await pair(wrapper, '1', 'mum')
    await pair(wrapper, '2', 'dad')
    api.complete.mockRejectedValueOnce(new Error('offline'))
    await tile(wrapper, 'continue').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.emitted('finished')).toBeUndefined()
    await tile(wrapper, 'continue').trigger('click')
    await flushPromises()
    expect(api.complete.mock.calls[1]).toEqual(api.complete.mock.calls[0])
    expect(api.check).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('finished')).toHaveLength(1)
  })

  it('only shows the one hint alongside its own unresolved word', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 3 }))
    api.hint.mockResolvedValueOnce(hintStep({ kind: 'PAIR', words: ['爸爸', 'dad'], ruledOut: [] }))
    const wrapper = await mountPlayer(MatchingPlayer, fourPairs)
    await tile(wrapper, 'word-2').trigger('click')
    expect(wrapper.text()).toContain('one hint for this board')
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    expect(api.hint.mock.calls[0]![2]).toBe('2')
    const hintVisible = () => wrapper.find('[data-testid="hint-card"]').exists()
    expect(hintVisible()).toBe(true)
    await tile(wrapper, 'word-3').trigger('click')
    expect(hintVisible()).toBe(false)
    await tile(wrapper, 'word-2').trigger('click')
    expect(hintVisible()).toBe(true)
    await tile(wrapper, 'meaning-dad').trigger('click')
    await flushPromises()
    expect(hintVisible()).toBe(false)
    expect(wrapper.find('[data-testid="hint-show"]').exists()).toBe(false)
  })

  it('asks again for the word whose hint was lost, not for the one picked since', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 3 }))
    api.hint
      .mockRejectedValueOnce({ request: {} })
      .mockResolvedValueOnce(hintStep({ kind: 'PAIR', words: ['妈妈', 'mum'], ruledOut: [] }))
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    await tile(wrapper, 'word-2').trigger('click')
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    // The server gives the board's one hint again only for the word it was given for.
    expect(api.hint.mock.calls.map((call) => call[2])).toEqual(['1', '1'])
    expect(wrapper.find('[data-testid="hint-card"]').exists()).toBe(true)
    expect(tile(wrapper, 'word-1').attributes('aria-pressed')).toBe('true')
  })

  it('releases a wrong meaning when a lost hint switches back to the previous word', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.hint
      .mockRejectedValueOnce({ request: {} })
      .mockResolvedValueOnce(hintStep({ kind: 'PAIR', words: ['妈妈', 'mum'], ruledOut: [] }))
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()

    api.check.mockResolvedValueOnce(answerCheck({ correct: false, correctAnswer: 'dad' }))
    await pair(wrapper, '2', 'mum')
    expect(tile(wrapper, 'meaning-mum').element.disabled).toBe(true)
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()

    expect(tile(wrapper, 'word-1').attributes('aria-pressed')).toBe('true')
    expect(tile(wrapper, 'meaning-mum').element.disabled).toBe(false)
    expect(wrapper.find('[data-testid="check-bar"]').exists()).toBe(false)
    await tile(wrapper, 'meaning-mum').trigger('click')
    await flushPromises()
    expect(tile(wrapper, 'word-1').classes()).toContain('is-correct')
    await tile(wrapper, 'word-2').trigger('click')
    expect(wrapper.text()).toContain('爸爸 · 2 tries left')
  })

  it('offers one hint for the first unmatched word and waits for a pending hint before checking', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 3 }))
    const step = deferred<ReturnType<typeof hintStep>>()
    api.hint.mockReturnValueOnce(step.promise)
    const wrapper = await mountPlayer(MatchingPlayer, matchingSet)
    await pair(wrapper, '1', 'mum')
    expect(wrapper.get('[data-testid="hint-offer"]').text()).not.toContain('left in this set')
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    expect(api.hint).toHaveBeenCalledExactlyOnceWith(
      'MATCHING',
      9,
      '2',
      expect.objectContaining({ runStartedAt: matchingSet.runStartedAt, runSignature: matchingSet.runSignature }),
    )
    expect(tile(wrapper, 'word-2').element.disabled).toBe(true)
    step.resolve(hintStep({ kind: 'PAIR', words: ['爸爸', 'dad'], ruledOut: [] }))
    await flushPromises()
    const card = wrapper.get('[data-testid="hint-card"]')
    expect(card.text()).toContain('SparkBot hint')
    expect(card.get('.hint-panel-note').text()).toBe('Hints never cost XP.')
    expect(wrapper.find('[data-testid="hint-show"]').exists()).toBe(false)
    await pair(wrapper, '2', 'dad')
    expect(wrapper.find('[data-testid="hint-card"]').exists()).toBe(false)
  })
})
