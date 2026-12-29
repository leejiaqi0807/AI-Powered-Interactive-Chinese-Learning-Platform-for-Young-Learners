import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { aiHelperApi as aiApi } from '@/api/ai'
import type { studentClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi } from '@/api/learn'
import { reloadHintSettings } from '@/composables/useHintSettings'
import { i18n } from '@/plugins/i18n'
import { acceptReport, apiStatusError, buttonNamed, deferred } from '@/test/helpers'
import { hintSettings } from '@/test/learnFixtures'
import type { HintMode } from '@/types/learn'
import type { ActivityOutcome } from '@/types/classes'
import { storageKeys } from '@/utils/storage'

const api = vi.hoisted(() => ({
  checkMatching: vi.fn<typeof studentClassesApi.checkMatching>(),
  matchingHint: vi.fn<typeof studentClassesApi.matchingHint>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))
const aiHelperApi = vi.hoisted(() => ({ report: vi.fn<typeof aiApi.report>() }))

vi.mock('@/api/classes', () => ({ studentClassesApi: api }))
vi.mock('@/api/learn', () => ({ hintApi }))
vi.mock('@/api/ai', () => ({ aiHelperApi }))

import ClassMatching from './ClassMatching.vue'

const words = [
  { id: 1, chinese: '妈妈', pinyin: 'māma' },
  { id: 2, chinese: '爸爸', pinyin: 'bàba' },
]

const BOTH_WRONG: ActivityOutcome = {
  done: false,
  pairs: [
    { wordId: 1, correct: false },
    { wordId: 2, correct: false },
  ],
  lessonCompletedNow: false,
}

/** The learner's hint setting, as the Account page would have saved it. */
function useMode(mode: HintMode): Promise<void> {
  hintApi.settings.mockResolvedValue(hintSettings({ mode, delaySeconds: 4 }))
  return reloadHintSettings()
}

interface MatchingOptions {
  hintsAllowed?: boolean
  meanings?: string[]
  attachTo?: HTMLElement
}

function mountMatching({ hintsAllowed = true, meanings = ['dad', 'mum'], attachTo }: MatchingOptions = {}) {
  return mount(ClassMatching, {
    attachTo,
    props: {
      title: 'Family',
      activityId: 5,
      revision: 'board',
      lessonTitle: 'My Family',
      words,
      meanings,
      hintsAllowed,
      done: false,
    },
    global: { stubs: { teleport: true } },
  })
}

async function pair(wrapper: ReturnType<typeof mountMatching>, wordId: number, meaning: string) {
  await wrapper.get(`[data-testid="match-word-${wordId}"]`).trigger('click')
  await buttonNamed(wrapper, meaning).trigger('click')
}

describe('ClassMatching', () => {
  beforeEach(async () => {
    setAccessToken(null)
    await useMode('OFF')
  })

  it('checks a full board on the server at once, marks the wrong pairs and finishes when every pair is right', async () => {
    const wrapper = mountMatching()
    api.checkMatching.mockResolvedValueOnce(BOTH_WRONG)
    await pair(wrapper, 1, 'dad')
    // No Check button; nothing is sent before the board is full.
    expect(wrapper.find('[data-testid="activity-finish"]').exists()).toBe(false)
    expect(api.checkMatching).not.toHaveBeenCalled()
    await pair(wrapper, 2, 'mum')
    expect(wrapper.text()).toContain('2 of 2 paired')
    await flushPromises()

    expect(api.checkMatching).toHaveBeenCalledWith(
      5,
      [
        { wordId: 1, meaning: 'dad' },
        { wordId: 2, meaning: 'mum' },
      ],
      'board',
      expect.any(String),
    )
    // Wrong pairs stay on show, marked, until the learner changes them.
    expect(wrapper.get('[data-testid="match-word-1"]').classes()).toContain('is-wrong')
    expect(wrapper.text()).toContain('2 of 2 pairs are wrong')
    expect(wrapper.text()).toContain('Click a marked pair to fix it.')
    expect(wrapper.emitted('outcome')).toBeUndefined()
    expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()

    // Try again takes the wrong pairs apart. The same button then reads Reset, off with nothing paired: the focus stays.
    const footerStart = buttonNamed(wrapper, 'Try again')
    await footerStart.trigger('click')
    expect(wrapper.text()).toContain('0 of 2 paired')
    expect(wrapper.text()).not.toContain('pairs are wrong')
    expect(buttonNamed(wrapper, 'Reset').element).toBe(footerStart.element)
    expect(footerStart.attributes('aria-disabled')).toBe('true')

    const outcome: ActivityOutcome = {
      done: true,
      pairs: [
        { wordId: 1, correct: true },
        { wordId: 2, correct: true },
      ],
      lessonCompletedNow: false,
    }
    api.checkMatching.mockResolvedValueOnce(outcome)
    await pair(wrapper, 1, 'mum')
    await pair(wrapper, 2, 'dad')
    await flushPromises()

    expect(api.checkMatching).toHaveBeenCalledTimes(2)
    expect(api.checkMatching.mock.calls[1]?.[3]).not.toBe(api.checkMatching.mock.calls[0]?.[3])
    expect(wrapper.emitted('outcome')?.[0]).toEqual([outcome])
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
    expect(wrapper.get('[data-testid="match-word-1"]').classes()).toContain('is-right')
  })

  it('undoes a marked pair when it is tapped, and checks again only once no marked pair is left', async () => {
    const wrapper = mountMatching()
    api.checkMatching.mockResolvedValue(BOTH_WRONG)
    await pair(wrapper, 1, 'dad')
    await pair(wrapper, 2, 'mum')
    await flushPromises()

    await wrapper.get('[data-testid="match-word-1"]').trigger('click')

    expect(wrapper.get('[data-testid="match-word-1"]').classes()).not.toContain('is-wrong')
    expect(wrapper.text()).toContain('1 of 2 paired')
    expect(wrapper.text()).toContain('1 of 2 pairs is wrong')

    // The board is full again, but 爸爸 is still marked wrong: checking the same pair again would only mark it again.
    await pair(wrapper, 1, 'dad')
    await flushPromises()
    expect(api.checkMatching).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="match-word-2"]').trigger('click')
    await pair(wrapper, 2, 'mum')
    expect(api.checkMatching).toHaveBeenCalledTimes(2)
  })

  it('moves focus back to the unpaired word and clears an unconfirmed board on Reset', async () => {
    api.checkMatching.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountMatching({ attachTo: document.body })
    await pair(wrapper, 1, 'mum')
    await pair(wrapper, 2, 'dad')
    await flushPromises()
    expect(wrapper.find('[data-testid="matching-check-again"]').exists()).toBe(true)

    const meaning = wrapper.get<HTMLButtonElement>('.class-matching-column:last-child button:first-of-type')
    meaning.element.focus()
    await meaning.trigger('click')
    await flushPromises()
    expect(meaning.element.disabled).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="match-word-2"]').element)
    expect(wrapper.find('[data-testid="matching-check-again"]').exists()).toBe(false)
    expect(wrapper.emitted('error')?.at(-1)).toEqual([null])

    await buttonNamed(wrapper, 'Reset').trigger('click')
    expect(wrapper.text()).toContain('0 of 2 paired')
    expect(buttonNamed(wrapper, 'Reset').attributes('aria-disabled')).toBe('true')
    expect(api.checkMatching).toHaveBeenCalledOnce()
  })

  it('hands an obsolete board back to the page without offering to resubmit it', async () => {
    const changed = apiStatusError(409, 'Activity changed.')
    api.checkMatching.mockRejectedValueOnce(changed)
    const wrapper = mountMatching()
    await pair(wrapper, 1, 'mum')
    await pair(wrapper, 2, 'dad')
    await flushPromises()
    expect(wrapper.emitted('stale')).toEqual([[changed]])
    expect(wrapper.find('[data-testid="matching-check-again"]').exists()).toBe(false)
    expect(wrapper.emitted('outcome')).toBeUndefined()
  })

  it('names the columns after questions and answers when the answers are in Chinese', () => {
    const wrapper = mountMatching({ meanings: ['你好', '再见'] })

    expect(wrapper.text()).toContain('Question')
    expect(wrapper.text()).toContain('Click a question, then its answer.')
  })

  it('keeps "Chinese" and "Meaning" when only one meaning names a Chinese word', () => {
    const wrapper = mountMatching({ meanings: ['you (polite form of 你)', 'goodbye'] })

    expect(wrapper.text()).toContain('Meaning')
    expect(wrapper.text()).not.toContain('Click a question, then its answer.')
  })

  it('offers a SparkBot hint to a stuck learner after their delay, and a pair made starts the wait again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await useMode('AUTOMATIC')
    const wrapper = mountMatching()
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(3000)
    await pair(wrapper, 1, 'dad')
    await vi.advanceTimersByTimeAsync(3000)
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('[data-testid="class-hint-offer"]').text()).toContain('Stuck? SparkBot can give you a hint.')
  })

  it('shows the hint for the first word not paired yet, with the AI note, and lets the learner report it', async () => {
    await useMode('ON_REQUEST')
    api.matchingHint.mockResolvedValue({ wordId: 1, meaning: 'mum' })
    aiHelperApi.report.mockImplementation(acceptReport)
    const wrapper = mountMatching()
    await flushPromises()

    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()

    expect(api.matchingHint).toHaveBeenCalledWith(5, 1, 'board')
    const card = wrapper.get('[data-testid="class-hint"]')
    expect(card.text()).toContain('SparkBot hint')
    expect(card.text()).toContain('妈妈 means “mum”.')
    expect(card.text()).toContain('AI can make mistakes.')
    // A plain footnote; a link would leave the activity.
    const footnote = card.get('[data-testid="class-hint-settings"]')
    expect(footnote.text()).toBe('You can change hints in Account.')
    expect(footnote.element.tagName).toBe('P')

    await wrapper.get('[data-testid="class-hint-report"]').trigger('click')
    await wrapper.get('[data-testid="hint-report-form"]').trigger('submit')
    await flushPromises()

    expect(aiHelperApi.report).toHaveBeenCalledWith(
      expect.objectContaining({
        featureKey: 'HINT',
        promptSnapshot: expect.stringContaining('My Family · Family'),
        aiResponseSnapshot: '妈妈 means “mum”.',
        reasonCategory: 'INCORRECT_CONTENT',
      }),
      expect.any(String),
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'Report sent. An admin replies in AI Helper › Ask SparkBot › My reports.',
    )
    expect(wrapper.get('[data-testid="class-hint-report"]').text()).toBe('Reported')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('.hint-panel-text').text()).toBe('妈妈 bermaksud “mum”.')
    expect(wrapper.get('[data-testid="class-hint-report"]').attributes('disabled')).toBeDefined()
  })

  it('offers no hint when the lesson does not allow hints or the learner turned them off', async () => {
    await useMode('ON_REQUEST')
    const disabled = mountMatching({ hintsAllowed: false })
    await flushPromises()
    expect(disabled.find('[data-testid="class-hint-offer"]').exists()).toBe(false)

    await useMode('OFF')
    const off = mountMatching()
    await flushPromises()
    expect(off.find('[data-testid="class-hint-offer"]').exists()).toBe(false)
  })

  it('updates hint availability on the same board without losing a pair or restoring an old hint', async () => {
    await useMode('ON_REQUEST')
    api.matchingHint.mockResolvedValue({ wordId: 2, meaning: 'dad' })
    const wrapper = mountMatching({ hintsAllowed: false })
    await pair(wrapper, 1, 'mum')
    await wrapper.setProps({ hintsAllowed: true })
    await flushPromises()
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.hint-panel-text').text()).toBe('爸爸 means “dad”.')
    await useMode('OFF')
    expect(wrapper.find('.hint-panel').exists()).toBe(false)
    await useMode('ON_REQUEST')
    expect(wrapper.get('.hint-panel-text').text()).toBe('爸爸 means “dad”.')
    expect(api.matchingHint).toHaveBeenCalledOnce()
    await wrapper.setProps({ hintsAllowed: false })
    expect(wrapper.find('.hint-panel').exists()).toBe(false)
    await wrapper.setProps({ hintsAllowed: true })
    await flushPromises()
    expect(wrapper.find('.hint-panel-text').exists()).toBe(false)
    expect(wrapper.find('[data-testid="class-hint-show"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="match-word-1"]').text()).toContain('mum')
  })

  it('keeps the hint tied to the selected word when requests finish out of order', async () => {
    await useMode('ON_REQUEST')
    const first = deferred<{ wordId: number; meaning: string }>()
    api.matchingHint.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ wordId: 2, meaning: 'dad' })
    const wrapper = mountMatching()
    await flushPromises()
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await wrapper.get('[data-testid="match-word-2"]').trigger('click')
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    expect(api.matchingHint).toHaveBeenLastCalledWith(5, 2, 'board')
    first.resolve({ wordId: 1, meaning: 'mum' })
    await flushPromises()
    expect(wrapper.get('.hint-panel-text').text()).toBe('爸爸 means “dad”.')
    await wrapper.get('[data-testid="match-word-1"]').trigger('click')
    expect(wrapper.find('[data-testid="class-hint"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="class-hint-show"]').exists()).toBe(true)
  })

  it('keeps the hint offer available when the requested word was paired before its hint arrived', async () => {
    await useMode('ON_REQUEST')
    const pending = deferred<{ wordId: number; meaning: string }>()
    api.matchingHint.mockReturnValueOnce(pending.promise)
    const wrapper = mountMatching()
    await flushPromises()

    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await pair(wrapper, 1, 'mum')
    pending.resolve({ wordId: 1, meaning: 'mum' })
    await flushPromises()

    expect(wrapper.find('[data-testid="class-hint"]').exists()).toBe(false)
    const showHint = wrapper.get('[data-testid="class-hint-show"]')
    expect(showHint.attributes('aria-disabled')).toBeUndefined()
    expect(showHint.attributes('aria-busy')).toBe('false')
    api.matchingHint.mockResolvedValueOnce({ wordId: 2, meaning: 'dad' })
    await showHint.trigger('click')
    await flushPromises()
    expect(api.matchingHint).toHaveBeenLastCalledWith(5, 2, 'board')
  })

  it('says when a check fails, and clears it when the next check starts', async () => {
    api.checkMatching.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(BOTH_WRONG)
    const wrapper = mountMatching()

    await pair(wrapper, 1, 'dad')
    await pair(wrapper, 2, 'mum')
    await flushPromises()
    expect(wrapper.emitted('error')).toEqual([['Your answers could not be checked.']])

    // A check that did not reach the server offers to send the same pairs again; a successful check with wrong pairs
    // emits no outcome, but still clears the old failure.
    await wrapper.get('[data-testid="matching-check-again"]').trigger('click')
    await flushPromises()
    expect(api.checkMatching).toHaveBeenCalledTimes(2)
    expect(api.checkMatching.mock.calls[1]).toEqual(api.checkMatching.mock.calls[0])
    expect(wrapper.emitted('error')?.at(-1)).toEqual([null])
    expect(wrapper.find('[data-testid="matching-check-again"]').exists()).toBe(false)
  })

  it('says in place that a hint failed, and drops that once a pair is made, as the offer then waits again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await useMode('AUTOMATIC')
    api.matchingHint.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountMatching()
    await vi.advanceTimersByTimeAsync(4000)
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('The hint could not be loaded. Try again.')
    expect(wrapper.emitted('error')).toBeUndefined()

    await pair(wrapper, 1, 'dad')
    expect(wrapper.find('[data-testid="class-hint-offer"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('The hint could not be loaded.')
  })

  it.each(['confirmed', 'lost'])(
    'refreshes other tabs even if the learner left before the correct board was confirmed (%s response)',
    async (response) => {
      const pending = deferred<ActivityOutcome>()
      api.checkMatching.mockReturnValueOnce(pending.promise)
      const wrapper = mountMatching()
      await pair(wrapper, 1, 'mum')
      await pair(wrapper, 2, 'dad')
      wrapper.unmount()
      if (response === 'confirmed') pending.resolve({ done: true, pairs: [], lessonCompletedNow: true })
      else pending.reject(new Error('Response lost'))
      await flushPromises()
      expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
    },
  )

  it('does not request a hint for a board from another session', async () => {
    await useMode('ON_REQUEST')
    const wrapper = mountMatching()
    await flushPromises()
    setAccessToken('other-session')
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    expect(api.matchingHint).not.toHaveBeenCalled()
  })

  it('ignores a matching result returned after the learner signed out', async () => {
    setAccessToken('first-learner')
    const checked = deferred<ActivityOutcome>()
    api.checkMatching.mockReturnValueOnce(checked.promise)
    const wrapper = mountMatching()
    await pair(wrapper, 1, 'mum')
    await pair(wrapper, 2, 'dad')
    setAccessToken(null)
    checked.resolve({ done: true, pairs: [], lessonCompletedNow: true })
    await flushPromises()
    expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()
    expect(wrapper.emitted('outcome')).toBeUndefined()
    expect(wrapper.emitted('busy')?.at(-1)).toEqual([false])
  })

  it('updates the displayed failure when the language changes without resubmission', async () => {
    api.checkMatching.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountMatching()
    await pair(wrapper, 1, 'dad')
    await pair(wrapper, 2, 'mum')
    await flushPromises()
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.emitted('error')?.at(-1)).toEqual(['Jawapan anda tidak dapat disemak.'])
    expect(api.checkMatching).toHaveBeenCalledOnce()
  })

  it('keeps submitted pairs unchanged while their result is pending', async () => {
    const checked = deferred<ActivityOutcome>()
    api.checkMatching.mockReturnValueOnce(checked.promise)
    const wrapper = mountMatching()
    await pair(wrapper, 1, 'dad')
    await pair(wrapper, 2, 'mum')

    await wrapper.get('[data-testid="match-word-1"]').trigger('click')
    await wrapper.get('.class-matching-column:last-child button:last-child').trigger('click')
    expect(wrapper.text()).toContain('2 of 2 paired')

    checked.resolve(BOTH_WRONG)
    await flushPromises()
    expect(wrapper.get('[data-testid="match-word-1"]').text()).toContain('dad')
    expect(wrapper.get('[data-testid="match-word-2"]').text()).toContain('mum')
    expect(wrapper.text()).toContain('2 of 2 pairs are wrong')
    expect(wrapper.get('[data-testid="match-word-1"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps Reported hint state across a wrong-check cycle and keeps the confirmation toast after completion', async () => {
    await useMode('ON_REQUEST')
    api.matchingHint.mockResolvedValue({ wordId: 1, meaning: 'mum' })
    aiHelperApi.report.mockImplementation(acceptReport)
    api.checkMatching.mockResolvedValueOnce(BOTH_WRONG)
    const wrapper = mountMatching()
    await flushPromises()

    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="class-hint-report"]').trigger('click')
    await wrapper.get('[data-testid="hint-report-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('Report sent')

    // Wrong check unmounts HintPanel; Try again remounts it and must remember that word 1's hint was reported.
    await pair(wrapper, 1, 'dad')
    await pair(wrapper, 2, 'mum')
    await flushPromises()
    expect(wrapper.text()).toContain('2 of 2 pairs are wrong')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await wrapper.get('[data-testid="class-hint-show"]').trigger('click')
    await flushPromises()
    const reportButton = wrapper.get('[data-testid="class-hint-report"]')
    expect(reportButton.attributes('disabled')).toBeDefined()
    expect(reportButton.text()).toContain('Reported')

    // Toast remains mounted at root even once the board finishes and FocusFooter unmounts.
    await wrapper.setProps({ done: true })
    expect(wrapper.text()).toContain('Report sent')
  })
})
