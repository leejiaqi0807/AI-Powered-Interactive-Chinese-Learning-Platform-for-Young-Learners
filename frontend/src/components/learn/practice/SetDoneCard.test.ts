import { mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { flashcardSet, practiceResult, xpResult } from '@/test/learnFixtures'
import type { PracticeResult, PracticeType } from '@/types/learn'

import type { RunTally } from './practiceTypes'
import SetDoneCard from './SetDoneCard.vue'

/** The card after a run of a set that is worth 15 XP. */
function mountCard(result: PracticeResult, tally: RunTally | null) {
  return mount(SetDoneCard, {
    props: { result, set: flashcardSet({ xpReward: 15 }), tally, available: true },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

/** The card's lines: the stage's counter, the title, the line under it and the XP. */
function lines(wrapper: ReturnType<typeof mountCard>): string[] {
  return wrapper.findAll('.practice-counter, .practice-done-title, .practice-done-sub, .tag').map((line) => line.text())
}

describe('SetDoneCard (a finished set)', () => {
  it('uses the singular after reviewing a single flashcard', () => {
    const result = practiceResult({ itemCount: 1, correctCount: 1, allCorrect: true })
    expect(lines(mountCard(result, null))[0]).toBe('1 of 1 card')
  })

  it('does not say that nothing went to Revision when an unconfirmed answer was changed', () => {
    const result = practiceResult({ type: 'LISTENING', correctCount: 5, itemCount: 5, xp: xpResult({ xpEarned: 15 }) })
    expect(lines(mountCard(result, { answered: 5, revisionItems: 0, unsure: true }))).toEqual([
      '5 of 5 answered',
      '5 of 5 correct',
      '+15 XP',
    ])
  })

  it('says which part of the XP is the bonus for the daily goal', () => {
    const result = practiceResult({ xp: xpResult({ xpEarned: 10, bonusXp: 5 }) })
    expect(lines(mountCard(result, null)).slice(-2)).toEqual(['+15 XP', 'Includes +5 XP for reaching today’s goal.'])
  })

  it('announces a badge the set earned', () => {
    const result = practiceResult({ xp: xpResult({ newBadges: ['FIRST_STEPS'] }) })
    expect(mountCard(result, null).get('[data-testid="new-badges"]').text()).toBe('New badge: First Steps')
    expect(mountCard(practiceResult(), null).find('[data-testid="new-badges"]').exists()).toBe(false)
  })

  it('distinguishes a full matching board from a run with no correct first attempts', () => {
    const result = practiceResult({
      type: 'MATCHING',
      itemCount: 2,
      correctCount: 0,
      allCorrect: false,
      xp: xpResult({ xpEarned: 0 }),
    })
    const card = mountCard(result, null)
    expect(lines(card)).toEqual([
      '2 of 2 paired',
      '0 of 2 correct on the first try',
      '2 items saved to Revision.',
      'Get every item right for +15 XP.',
    ])
    expect(card.get('.practice-done-stamp').classes()).toContain('is-open')
  })

  it.each<[PracticeType, number, string]>([
    ['LISTENING', 5, '5 of 5 correct'],
    ['DRAG_DROP', 4, '4 of 4 sentences correct'],
    ['TYPING', 6, '6 of 6 words correct'],
  ])('%s with nothing new on the Revision list counts the items answered and correct', (type, count, title) => {
    const result = practiceResult({ type, correctCount: count, itemCount: count, xp: xpResult({ xpEarned: 15 }) })
    const wrapper = mountCard(result, { answered: count, revisionItems: 0, unsure: false })

    expect(lines(wrapper)).toEqual([
      `${count} of ${count} answered`,
      title,
      'Nothing new on your Revision list.',
      '+15 XP',
    ])
    expect(wrapper.get('[data-testid="practise-again"]').text()).toBe('Practise again')
    expect(wrapper.get('[data-testid="next-set"]').text()).toBe('Next set: Food cards')
    expect(wrapper.get('[data-testid="next-set"]').classes()).toContain('btn-wrap')
  })

  it('does not count an item skipped because its audio did not play, and keeps the XP for every item right', () => {
    const result = practiceResult({
      type: 'LISTENING',
      correctCount: 4,
      itemCount: 5,
      allCorrect: false,
      xp: xpResult({ xpEarned: 0 }),
    })
    const wrapper = mountCard(result, { answered: 4, revisionItems: 0, unsure: false })

    expect(lines(wrapper)).toEqual([
      '4 of 5 answered',
      '4 of 5 correct',
      'Nothing new on your Revision list.',
      'Get every item right for +15 XP.',
    ])
    expect(wrapper.get('.practice-done-stamp').classes()).toContain('is-open')
  })

  it('keeps the count of what went to Revision, once-more answers included', () => {
    const skipped = practiceResult({
      type: 'LISTENING',
      correctCount: 3,
      itemCount: 5,
      allCorrect: false,
      xp: xpResult({ xpEarned: 0 }),
    })
    expect(lines(mountCard(skipped, { answered: 4, revisionItems: 2, unsure: false }))).toEqual([
      '4 of 5 answered',
      '3 of 5 right',
      '2 items saved to Revision.',
      'Get every item right for +15 XP.',
    ])

    // Every first answer right, but a guess that came back once more was answered wrong.
    const again = practiceResult({ type: 'TYPING', correctCount: 6, itemCount: 6, xp: xpResult({ xpEarned: 15 }) })
    expect(lines(mountCard(again, { answered: 6, revisionItems: 1, unsure: false }))).toEqual([
      '6 of 6 answered',
      '6 of 6 words correct',
      '1 item saved to Revision.',
      '+15 XP',
    ])
  })

  it('says how a flashcard set was rated, and omits Revision when every card was known', () => {
    const withMistake = practiceResult({
      correctCount: 5,
      itemCount: 6,
      allCorrect: false,
      xp: xpResult({ xpEarned: 10 }),
    })
    expect(lines(mountCard(withMistake, null))).toEqual([
      '6 of 6 cards',
      'Set reviewed',
      '5 got it · 1 added to Revision',
      '+10 XP',
    ])

    const allKnown = practiceResult({ correctCount: 6, itemCount: 6, allCorrect: true, xp: xpResult({ xpEarned: 10 }) })
    expect(lines(mountCard(allKnown, null))).toEqual(['6 of 6 cards', 'Set reviewed', '6 got it', '+10 XP'])
  })
})
