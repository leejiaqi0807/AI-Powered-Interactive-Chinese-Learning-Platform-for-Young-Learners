import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { aiHelperApi as aiApi } from '@/api/ai'
import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi, practiceApi } from '@/api/learn'
import { receiveDataChange } from '@/composables/dataChanges'
import { stubSpeech } from '@/test/fakeSpeech'
import { acceptReport, apiStatusError, buttonElsewhere, buttonNamed, deferred, mountPlayer } from '@/test/helpers'
import { answerCheck, flashcardSet, hintSettings, hintStep, practiceItem, practiceResult } from '@/test/learnFixtures'
import type { AnswerCheck, HintStep, PracticeItemAnswer, PracticeSet } from '@/types/learn'

const sentencesSet: PracticeSet = {
  ...flashcardSet(),
  id: 11,
  type: 'DRAG_DROP',
  items: [practiceItem('1', { meaning: 'I go to the library.', tiles: ['图书馆', '我', '去'] })],
}

const listeningSet: PracticeSet = {
  ...flashcardSet(),
  id: 12,
  type: 'LISTENING',
  items: [
    practiceItem('0', {
      prompt: 'Which phrase did you hear?',
      audioText: '一杯茶',
      options: [
        { text: '一杯茶', pinyin: 'yì bēi chá' },
        { text: '一碗米饭', pinyin: 'yì wǎn mǐfàn' },
      ],
    }),
  ],
}

/** Two listening questions with four answers each (the audio is left out: the strip above them is not under test). */
const menuSet: PracticeSet = {
  ...flashcardSet(),
  id: 14,
  type: 'LISTENING',
  items: ['1', '2'].map((key) =>
    practiceItem(key, {
      prompt: `Question ${key}`,
      options: [
        { text: 'Bill', pinyin: null },
        { text: 'Menu', pinyin: null },
        { text: 'Rice', pinyin: null },
        { text: 'Cup', pinyin: null },
      ],
    }),
  ),
}

const typingSet: PracticeSet = {
  ...flashcardSet(),
  id: 15,
  type: 'TYPING',
  items: [practiceItem('0', { meaning: 'Thank you' })],
}

async function enterSpelling(wrapper: VueWrapper, text: string): Promise<void> {
  await wrapper.get('[data-testid="typing-input"]').setValue(text)
  vi.advanceTimersByTime(300)
  await flushPromises()
}

const api = vi.hoisted(() => ({
  check: vi.fn<typeof practiceApi.check>(),
  complete: vi.fn<typeof practiceApi.complete>(),
  hint: vi.fn<typeof practiceApi.hint>(),
  candidates: vi.fn<typeof practiceApi.candidates>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))
const aiHelperApi = vi.hoisted(() => ({ report: vi.fn<typeof aiApi.report>() }))

vi.mock('@/api/learn', () => ({ practiceApi: api, hintApi }))
vi.mock('@/api/ai', () => ({ aiHelperApi }))

import AnswerPlayer from './AnswerPlayer.vue'

describe('AnswerPlayer', () => {
  beforeEach(() => {
    // A new sign-in: the shared hint settings are loaded again.
    setAccessToken(null)
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
    api.complete.mockResolvedValue(practiceResult({ type: 'LISTENING' }))
  })

  describe('Drag & Drop', () => {
    it.each([
      ['FIRST_TILE', ['我']],
      ['ORDER_START', ['我', '去']],
    ] as const)('suggests one possible sentence opening for %s', async (kind, words) => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
      api.hint.mockResolvedValue(hintStep({ kind, words: [...words], ruledOut: [] }))
      const wrapper = await mountPlayer(AnswerPlayer, sentencesSet)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="hint-card"]').text()).toContain(`Try starting with “${words.join(' ')}”.`)
    })

    it('builds the sentence by click or by dragging, resets it, and is answered with how sure the student is', async () => {
      api.check.mockResolvedValue(
        answerCheck({ correctAnswer: '我去图书馆。', pinyin: 'Wǒ qù túshūguǎn.', meaning: null }),
      )
      const wrapper = await mountPlayer(AnswerPlayer, sentencesSet)
      const sure = () => wrapper.get('[data-testid="answer-sure"]')

      expect(sure().attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="answer-guess"]').attributes('disabled')).toBeDefined()
      await wrapper.get('[data-testid="tile-1"]').trigger('click')
      expect(wrapper.get('[data-testid="build-answer"]').text()).toContain('我')
      await wrapper.get('[data-testid="reset"]').trigger('click')
      expect(wrapper.find('[data-testid="build-answer"] .learn-tile').exists()).toBe(false)

      // Dragging a tile to the sentence places it, dragging it back to the bank takes it out.
      expect(wrapper.get('[data-testid="tile-2"]').attributes('draggable')).toBe('true')
      await wrapper.get('[data-testid="tile-2"]').trigger('dragstart')
      await wrapper.get('[data-testid="build-answer"]').trigger('drop')
      expect(wrapper.get('[data-testid="build-answer"]').text()).toContain('去')
      await wrapper.get('[data-testid="build-answer"] .learn-tile').trigger('dragstart')
      await wrapper.get('.learn-build-bank').trigger('drop')
      expect(wrapper.find('[data-testid="build-answer"] .learn-tile').exists()).toBe(false)

      for (const tile of ['tile-1', 'tile-2', 'tile-0']) await wrapper.get(`[data-testid="${tile}"]`).trigger('click')
      expect(wrapper.text()).toContain('How sure are you?')
      await sure().trigger('click')
      await flushPromises()

      expect(api.check).toHaveBeenCalledWith(
        'DRAG_DROP',
        11,
        {
          itemKey: '1',
          answer: '我 去 图书馆',
          confidence: 'SURE',
        },
        expect.any(String),
        'set-v1',
      )
      const bar = wrapper.get('[data-testid="check-bar"]')
      expect(bar.text()).toContain('Correct!')
      expect(bar.text()).toContain('Wǒ qù túshūguǎn.')
      expect(bar.text()).not.toContain('XP')
      expect(api.complete).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="reset"]').exists()).toBe(false)
    })

    it('starts the next sentence with an empty answer', async () => {
      api.check.mockResolvedValue(answerCheck())
      const wrapper = await mountPlayer(AnswerPlayer, {
        ...sentencesSet,
        items: [
          practiceItem('1', { meaning: 'I go.', tiles: ['我', '去'] }),
          practiceItem('2', { meaning: 'You go.', tiles: ['你', '去'] }),
        ],
      })

      await wrapper.get('[data-testid="tile-0"]').trigger('click')
      await wrapper.get('[data-testid="tile-1"]').trigger('click')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="continue"]').element)
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-testid="build-answer"] .learn-tile').exists()).toBe(false)
      expect(wrapper.get('[data-testid="tile-0"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()
      // Continue went away with the sentence answered: the next sentence's instruction takes the focus.
      expect(document.activeElement).toBe(wrapper.get('[data-testid="question-stage"] h2').element)
    })

    it('does not accept an unrelated drop after a sentence drag is cancelled', async () => {
      const wrapper = await mountPlayer(AnswerPlayer, sentencesSet)
      await wrapper.get('[data-testid="tile-1"]').trigger('dragstart')
      await wrapper.get('[data-testid="tile-1"]').trigger('dragend')
      await wrapper.get('[data-testid="build-answer"]').trigger('drop')

      expect(wrapper.find('[data-testid="build-answer"] .learn-tile').exists()).toBe(false)
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()
    })

    it('keeps the submitted sentence visible while its check is pending', async () => {
      const checked = deferred<AnswerCheck>()
      api.check.mockReturnValue(checked.promise)
      const wrapper = await mountPlayer(AnswerPlayer, sentencesSet)
      await wrapper.get('[data-testid="tile-1"]').trigger('click')
      await wrapper.get('[data-testid="answer-guess"]').trigger('click')
      await wrapper.get('[data-testid="reset"]').trigger('click')

      expect(wrapper.get('[data-testid="build-answer"]').text()).toContain('我')
      checked.resolve(answerCheck({ correct: false, correctAnswer: '我去' }))
      await flushPromises()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(api.complete).toHaveBeenCalledWith(
        'DRAG_DROP',
        11,
        [{ itemKey: '1', answer: '我' }],
        undefined,
        expect.any(String),
        'set-v1',
      )
    })
  })

  describe('Listening', () => {
    it('checks only once the student says how sure they are; wrong and sure leads the Revision list', async () => {
      api.check.mockResolvedValue(
        answerCheck({
          correct: false,
          correctAnswer: '一杯茶',
          explanation: 'Chá is tea.',
          effectiveConfidence: 'SURE',
        }),
      )
      const wrapper = await mountPlayer(AnswerPlayer, listeningSet)

      await wrapper.get('[data-testid="option-1"]').trigger('click')
      expect(api.check).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="skip"]').exists()).toBe(true)
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()

      expect(api.check).toHaveBeenCalledWith(
        'LISTENING',
        12,
        {
          itemKey: '0',
          answer: '一碗米饭',
          confidence: 'SURE',
        },
        expect.any(String),
        'set-v1',
      )
      const bar = wrapper.get('[data-testid="check-bar"]')
      expect(bar.classes()).toContain('is-wrong')
      expect(bar.text()).toContain('Not quite, and you were sure.')
      expect(bar.text()).toContain('一杯茶')
      expect(bar.text()).toContain('It goes to the top of your Revision list.')
      expect(bar.text()).toContain('Chá is tea.')
      expect(bar.text()).not.toContain('XP')
      expect(wrapper.find('[data-testid="skip"]').exists()).toBe(false)
    })

    it('leaves focus on the control the learner moved to while an answer was graded', async () => {
      const checked = deferred<AnswerCheck>()
      api.check.mockReturnValue(checked.promise)
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      const elsewhere = buttonElsewhere()
      await wrapper.get('[data-testid="option-1"]').trigger('click')
      const submit = wrapper.get<HTMLButtonElement>('[data-testid="answer-sure"]')
      submit.element.focus()
      await submit.trigger('click')
      elsewhere.focus()
      checked.resolve(answerCheck())
      await flushPromises()
      expect(wrapper.find('[data-testid="continue"]').exists()).toBe(true)
      expect(document.activeElement).toBe(elsewhere)
    })

    it('gives the focus back to the answer button when the check fails', async () => {
      const checked = deferred<AnswerCheck>()
      api.check.mockReturnValue(checked.promise)
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      await wrapper.get('[data-testid="option-1"]').trigger('click')
      const submit = wrapper.get<HTMLButtonElement>('[data-testid="answer-sure"]')
      submit.element.focus()
      await submit.trigger('click')
      expect(submit.element.disabled).toBe(true)
      // A browser takes the focus from a disabled button. jsdom does not.
      submit.element.blur()
      checked.reject(new Error('offline'))
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
      expect(document.activeElement).toBe(submit.element)
    })

    it('brings a right guess back once more at the end of the run, grading only its first answer', async () => {
      // The server records the confidence each answer was given with.
      api.check.mockImplementation(async (_type: string, _setId: number, sent: PracticeItemAnswer) =>
        answerCheck({
          correct: true,
          correctAnswer: 'Menu',
          pinyin: null,
          meaning: null,
          effectiveConfidence: sent.confidence ?? null,
        }),
      )
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      expect(wrapper.text()).toContain('Question 1 of 2')
      expect(wrapper.find('[data-testid="once-more"]').exists()).toBe(false)

      await wrapper.get('[data-testid="option-1"]').trigger('click')
      await wrapper.get('[data-testid="answer-guess"]').trigger('click')
      await flushPromises()
      const bar = wrapper.get('[data-testid="check-bar"]')
      expect(bar.text()).toContain('Correct, counted as a guess.')
      expect(bar.text()).toContain('It comes back once more to make sure.')
      expect(wrapper.text()).toContain('Question 1 of 3')

      await wrapper.get('[data-testid="continue"]').trigger('click')
      await wrapper.get('[data-testid="option-1"]').trigger('click')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      expect(wrapper.text()).toContain('Question 3 of 3')
      expect(wrapper.get('[data-testid="once-more"]').text()).toBe('Once more, to make sure')
      expect(wrapper.text()).toContain('Question 1')

      await wrapper.get('[data-testid="option-1"]').trigger('click')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="check-bar"]').text()).not.toContain('comes back')
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(api.complete).toHaveBeenCalledWith(
        'LISTENING',
        14,
        [
          { itemKey: '1', answer: 'Menu' },
          { itemKey: '2', answer: 'Menu' },
        ],
        undefined,
        expect.any(String),
        'set-v1',
      )
      // Both answered, and nothing went to Revision: the done card says so.
      expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ tally: { answered: 2, revisionItems: 0 } })
    })

    it.each([
      ['another answer', 1, true],
      ['the same answer', 0, false],
    ] as const)('remembers an unconfirmed check that was followed by %s', async (_case, option, unsure) => {
      api.check.mockRejectedValueOnce({ request: {} }).mockResolvedValue(answerCheck())
      const wrapper = await mountPlayer(AnswerPlayer, { ...menuSet, items: menuSet.items.slice(0, 1) })
      await wrapper.get('[data-testid="option-0"]').trigger('click')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()
      if (option !== 0) await wrapper.get(`[data-testid="option-${option}"]`).trigger('click')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ tally: { answered: 1, revisionItems: 0, unsure } })
    })

    it('keeps an earlier uncertain miss when the replacement answer also needs a retry', async () => {
      api.check
        .mockRejectedValueOnce(new Error('First receipt lost'))
        .mockRejectedValueOnce(new Error('Second receipt lost'))
        .mockResolvedValue(answerCheck())
      const wrapper = await mountPlayer(AnswerPlayer, { ...menuSet, items: menuSet.items.slice(0, 1) })
      for (const option of [0, 1, 1]) {
        await wrapper.get(`[data-testid="option-${option}"]`).trigger('click')
        await wrapper.get('[data-testid="answer-sure"]').trigger('click')
        await flushPromises()
      }
      expect(api.check.mock.calls[1]).toEqual(api.check.mock.calls[2])
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ tally: { unsure: true } })
    })

    it('counts every check that went to Revision, and the first answers given, for the done card', async () => {
      api.check
        .mockResolvedValueOnce(answerCheck({ correct: false, correctAnswer: 'Menu' }))
        .mockResolvedValueOnce(answerCheck({ correct: false, correctAnswer: 'Menu' }))
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)

      await wrapper.get('[data-testid="option-0"]').trigger('click')
      await wrapper.get('[data-testid="answer-guess"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('It was Menu')
      expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('It’s on your Revision list.')
      await wrapper.get('[data-testid="continue"]').trigger('click')
      // A skip whose audio played (here: there is none to play) is a mistake too.
      await wrapper.get('[data-testid="option-0"]').trigger('click')
      await wrapper.get('[data-testid="skip"]').trigger('click')
      await flushPromises()
      expect(api.check).toHaveBeenLastCalledWith(
        'LISTENING',
        14,
        { itemKey: '2', answer: null, confidence: null },
        expect.any(String),
        'set-v1',
      )
      expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Skipped.')
      expect(wrapper.find('.learn-option.is-wrong').exists()).toBe(false)
      expect(wrapper.find('.learn-option[aria-pressed="true"]').exists()).toBe(false)
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()

      expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ tally: { answered: 1, revisionItems: 2 } })
    })

    it('honors server effectiveConfidence when an earlier abandoned-run hint downgrades Sure to Guess', async () => {
      api.check.mockResolvedValue(
        answerCheck({
          correct: true,
          correctAnswer: 'Menu',
          pinyin: null,
          meaning: null,
          effectiveConfidence: 'GUESS',
        }),
      )
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)

      await wrapper.get('[data-testid="option-1"]').trigger('click')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()

      const bar = wrapper.get('[data-testid="check-bar"]')
      expect(bar.text()).toContain('Correct, counted as a guess.')
      expect(bar.text()).toContain('It comes back once more to make sure.')
      expect(wrapper.text()).toContain('Question 1 of 3')
    })

    describe('audio that does not play', () => {
      it.each([
        ['no speech API', null],
        ['Cantonese only', 'zh-HK'],
        ['English only', 'en-US'],
      ])('shows the answer and counts no mistake with %s', async (_, lang) => {
        const speech = lang ? stubSpeech([{ lang }]) : null
        api.check.mockResolvedValue(
          answerCheck({ correct: false, correctAnswer: '一杯茶', pinyin: 'yì bēi chá', meaning: 'a cup of tea' }),
        )
        const wrapper = await mountPlayer(AnswerPlayer, listeningSet)

        expect(wrapper.get('[data-testid="audio-failed"] [role="alert"]').text()).toBe('Audio didn’t load')
        const retry = wrapper.find('[data-testid="audio-retry"]')
        expect(retry.exists()).toBe(Boolean(speech))
        if (speech) {
          await retry.trigger('click')
          expect(speech.speak).not.toHaveBeenCalled()
        }

        await wrapper.get('[data-testid="skip"]').trigger('click')
        await flushPromises()
        expect(api.check).toHaveBeenCalledWith(
          'LISTENING',
          12,
          {
            itemKey: '0',
            answer: null,
            confidence: null,
            audioFailed: true,
          },
          expect.any(String),
          'set-v1',
        )
        // A voice returning after submission cannot turn an exempt skip into a mistake.
        if (speech) {
          speech.setVoices([{ lang: 'cmn' }])
          await flushPromises()
          expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(false)
        }
        const bar = wrapper.get('[data-testid="check-bar"]')
        expect(bar.get('.practice-feedback-title').text()).toBe('Skipped.')
        expect(bar.text()).toContain('It was 一杯茶 · yì bēi chá · a cup of tea')
        expect(bar.get('.practice-feedback-note').text()).toBe('The audio didn’t play, so it isn’t counted.')
        expect(bar.text()).not.toContain('Revision')

        await wrapper.get('[data-testid="continue"]').trigger('click')
        await flushPromises()
        expect(api.complete).toHaveBeenCalledWith(
          'LISTENING',
          12,
          [{ itemKey: '0', answer: null }],
          undefined,
          expect.any(String),
          'set-v1',
        )
        expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ tally: { answered: 0, revisionItems: 0 } })
      })

      it('says so with Retry when the speech fails before it starts; a skip counts again once Retry plays', async () => {
        const synthesis = stubSpeech()
        api.check.mockResolvedValue(answerCheck({ correct: false, correctAnswer: '一杯茶' }))
        const wrapper = await mountPlayer(AnswerPlayer, listeningSet)
        expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(false)

        await wrapper.get('.learn-listen-play').trigger('click')
        expect(synthesis.utterance().text).toBe('一杯茶')
        synthesis.utterance().onerror?.()
        await flushPromises()
        expect(wrapper.get('[data-testid="audio-failed"]').text()).toContain('Audio didn’t load')
        expect(wrapper.find('.learn-listen-play').exists()).toBe(false)

        synthesis.setVoices([{ lang: 'cmn' }])
        await wrapper.get('[data-testid="audio-retry"]').trigger('click')
        expect(synthesis.speak).toHaveBeenCalledTimes(2)
        synthesis.utterance().onstart?.()
        await flushPromises()
        expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(false)
        expect(wrapper.find('.learn-listen-play').exists()).toBe(true)

        // Losing the voice later prevents replay, but the learner already heard this item.
        synthesis.setVoices([{ lang: 'yue-HK' }])
        await flushPromises()
        await wrapper.get('[data-testid="audio-retry"]').trigger('click')
        expect(synthesis.speak).toHaveBeenCalledTimes(2)
        await wrapper.get('[data-testid="skip"]').trigger('click')
        await flushPromises()
        expect(api.check).toHaveBeenCalledWith(
          'LISTENING',
          12,
          { itemKey: '0', answer: null, confidence: null },
          expect.any(String),
          'set-v1',
        )
        expect(wrapper.get('.practice-feedback-note').text()).toBe('It’s on your Revision list.')
      })

      it('waits for the browser to list its voices, and offers the speaker again when a Mandarin one comes later', async () => {
        const synthesis = stubSpeech()
        const wrapper = await mountPlayer(AnswerPlayer, listeningSet)
        expect(wrapper.find('.learn-listen-play').exists()).toBe(true)

        synthesis.setVoices([{ lang: 'en-US' }])
        await flushPromises()
        expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(true)
        expect(wrapper.find('.learn-listen-play').exists()).toBe(false)

        synthesis.setVoices([{ lang: 'en-US' }, { lang: 'zh-CN' }])
        await flushPromises()
        expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(false)
        await wrapper.get('.learn-listen-play').trigger('click')
        expect(synthesis.utterance().voice).toEqual({ lang: 'zh-CN' })
      })

      it('does not count a skip after an English voice read the word in silence before the voices were listed', async () => {
        const synthesis = stubSpeech()
        api.check.mockResolvedValue(answerCheck({ correct: false, correctAnswer: '一杯茶' }))
        const wrapper = await mountPlayer(AnswerPlayer, listeningSet)
        await wrapper.get('.learn-listen-play').trigger('click')
        synthesis.utterance().onstart?.()
        synthesis.utterance().onend?.()
        synthesis.setVoices([{ lang: 'en-US' }])
        await flushPromises()

        await wrapper.get('[data-testid="skip"]').trigger('click')
        await flushPromises()
        expect(api.check.mock.lastCall?.[2]).toMatchObject({ answer: null, audioFailed: true })
      })

      it('does not take a line cut off by the next one for audio that failed', async () => {
        const synthesis = stubSpeech()
        const wrapper = await mountPlayer(AnswerPlayer, listeningSet)

        await wrapper.get('.learn-listen-play').trigger('click')
        const first = synthesis.utterance()
        await wrapper.get('.learn-listen-slow').trigger('click')
        // Slow cancels the normal line before it starts.
        first.onerror?.()
        synthesis.utterance().onstart?.()
        synthesis.utterance().onend?.()
        await flushPromises()

        expect(wrapper.find('[data-testid="audio-failed"]').exists()).toBe(false)
        expect(synthesis.utterance().rate).toBe(0.55)
      })
    })
  })

  describe('Typing', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })

    it('offers the words the pinyin spells, chooses one by its number and asks how sure the student is', async () => {
      api.candidates.mockResolvedValue(['写', '谢', '谢谢', '写写'])
      api.check.mockResolvedValue(
        answerCheck({
          correct: false,
          correctAnswer: '谢谢',
          pinyin: 'xièxie',
          meaning: 'Thank you',
          effectiveConfidence: 'SURE',
        }),
      )
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      expect(wrapper.text()).toContain('Word 1 of 1')
      expect(wrapper.text()).toContain('“Thank you”')

      await enterSpelling(wrapper, 'xiexie')
      expect(api.candidates).toHaveBeenCalledWith(15, '0', 'xiexie', 'set-v1')
      expect(wrapper.findAll('[data-testid^="candidate-"]').map((chip) => chip.text())).toEqual([
        '1写',
        '2谢',
        '3谢谢',
        '4写写',
      ])

      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()
      await wrapper.get('[data-testid="typing-input"]').trigger('keydown', { key: '2' })
      expect(wrapper.get('[data-testid="candidate-1"]').attributes('aria-pressed')).toBe('true')
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()

      expect(api.check).toHaveBeenCalledWith(
        'TYPING',
        15,
        {
          itemKey: '0',
          answer: '谢',
          confidence: 'SURE',
        },
        expect.any(String),
        'set-v1',
      )
      expect(wrapper.get('[data-testid="candidate-1"]').classes()).toContain('is-wrong')
      expect(wrapper.get('[data-testid="candidate-2"]').classes()).toContain('is-correct')
      expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Not quite, and you were sure.')
    })

    it('offers words only for the spelling in the field, not one changed or cleared during its lookup', async () => {
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      const input = wrapper.get('[data-testid="typing-input"]')
      const offered = () => wrapper.findAll('[data-testid^="candidate-"]').map((chip) => chip.text())

      // Cleared while the words of “xie” are on their way.
      const cleared = deferred<string[]>()
      api.candidates.mockReturnValue(cleared.promise)
      await input.setValue('xie')
      vi.advanceTimersByTime(300)
      await input.setValue('')
      cleared.resolve(['写', '谢'])
      await flushPromises()
      expect(api.candidates).toHaveBeenCalledWith(15, '0', 'xie', 'set-v1')
      expect(offered()).toEqual([])

      // Typed on while they are on their way: only the new spelling's words, once its own lookup answers.
      const earlier = deferred<string[]>()
      api.candidates.mockReturnValue(earlier.promise)
      await input.setValue('xie')
      vi.advanceTimersByTime(300)
      await input.setValue('xiexie')
      earlier.resolve(['写', '谢'])
      await flushPromises()
      expect(offered()).toEqual([])

      api.candidates.mockResolvedValue(['谢谢'])
      vi.advanceTimersByTime(300)
      await flushPromises()
      expect(api.candidates).toHaveBeenLastCalledWith(15, '0', 'xiexie', 'set-v1')
      expect(offered()).toEqual(['1谢谢'])

      await input.setValue('xie')
      expect(offered()).toEqual([])
      await input.trigger('keydown', { key: '1' })
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()
    })

    it('waits again before offering a hint while the learner is typing', async () => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'AUTOMATIC', delaySeconds: 15 }))
      api.candidates.mockResolvedValue([])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      const offered = () => wrapper.find('[data-testid="hint-offer"]').exists()
      vi.advanceTimersByTime(14_000)
      await wrapper.get('[data-testid="typing-input"]').setValue('xie')
      vi.advanceTimersByTime(14_000)
      await flushPromises()
      expect(offered()).toBe(false)
      vi.advanceTimersByTime(1_000)
      await flushPromises()
      expect(offered()).toBe(true)
    })

    it('ignores a late lookup during a skip and resumes the spelling if the skip fails', async () => {
      const words = deferred<string[]>()
      const skip = deferred<AnswerCheck>()
      api.candidates.mockReturnValueOnce(words.promise).mockResolvedValueOnce(['谢谢'])
      api.check.mockReturnValueOnce(skip.promise)
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'xiexie')
      await wrapper.get('[data-testid="skip"]').trigger('click')
      words.resolve(['写写'])
      await flushPromises()
      expect(wrapper.find('[data-testid="candidates"]').exists()).toBe(false)
      skip.reject(new Error('offline'))
      await flushPromises()
      expect(wrapper.get('[data-testid="candidate-0"]').text()).toContain('谢谢')
      expect(api.candidates).toHaveBeenCalledTimes(2)
    })

    it('does not send a queued spelling to a new login', async () => {
      api.candidates.mockResolvedValue(['谢'])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await wrapper.get('[data-testid="typing-input"]').setValue('xie')
      setAccessToken('next')
      vi.advanceTimersByTime(300)
      await flushPromises()
      expect(api.candidates).not.toHaveBeenCalled()
    })

    it('keeps a late list of candidates out of the next login', async () => {
      const words = deferred<string[]>()
      api.candidates.mockReturnValueOnce(words.promise)
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'xie')
      setAccessToken('next')
      words.resolve(['谢'])
      await flushPromises()
      expect(wrapper.find('[data-testid="candidates"]').exists()).toBe(false)
    })

    it('explains when the spelling has no match for the prompt', async () => {
      api.candidates.mockResolvedValue([])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'xiexi')
      expect(wrapper.text()).toContain('“xiexi” has no match for this prompt. Try the pinyin for the given meaning.')
      expect(wrapper.find('[data-testid="candidates"]').exists()).toBe(false)
    })

    it('counts textbook and full-width letters, ignoring tones and separators in a short prefix', async () => {
      api.candidates.mockResolvedValue([])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)

      await enterSpelling(wrapper, "ɡɑ\u0304'1")
      expect(wrapper.text()).not.toContain('has no match')
      await enterSpelling(wrapper, 'ɡɑ\u0304ｎ')
      expect(wrapper.text()).toContain('“ɡɑ\u0304ｎ” has no match')
    })

    it('keeps additional candidates clickable without advertising a two-digit shortcut', async () => {
      api.candidates.mockResolvedValue(Array.from('一二三四五六七八九十'))
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'shi')
      expect(wrapper.findAll('.practice-candidate-key')).toHaveLength(9)
      const tenth = wrapper.get('[data-testid="candidate-9"]')
      await tenth.trigger('click')
      expect(tenth.attributes('aria-pressed')).toBe('true')
    })

    it('looks up authored pinyin up to the full 200-character limit', async () => {
      api.candidates.mockResolvedValue(['你好'])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      const input = wrapper.get<HTMLInputElement>('[data-testid="typing-input"]')
      expect(input.element.maxLength).toBe(200)

      const pinyin = 'nihao'.repeat(40)
      await enterSpelling(wrapper, pinyin)
      expect(api.candidates).toHaveBeenCalledExactlyOnceWith(15, '0', pinyin, 'set-v1')
      expect(wrapper.get('[data-testid="candidate-0"]').text()).toContain('你好')
    })

    it('retries a failed candidate lookup without changing the spelling', async () => {
      api.candidates.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(['写', '谢'])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'xie')
      expect(wrapper.get('[role="alert"]').text()).toBe('Couldn’t load the words for this spelling.')
      await buttonNamed(wrapper, 'Try again').trigger('click')
      await flushPromises()
      expect(api.candidates).toHaveBeenLastCalledWith(15, '0', 'xie', 'set-v1')
      expect(wrapper.find('[data-testid="candidates"]').exists()).toBe(true)
    })

    it('leaves composing, shifted and held number keys to the input', async () => {
      api.candidates.mockResolvedValue(['写', '谢'])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'xie')
      const input = wrapper.get('[data-testid="typing-input"]')
      await input.trigger('keydown', { key: '2', isComposing: true })
      await input.trigger('keydown', { key: '2', shiftKey: true })
      await input.trigger('keydown', { key: '2', repeat: true })
      expect(wrapper.get('[data-testid="candidate-1"]').attributes('aria-pressed')).toBe('false')
      await input.trigger('keydown', { key: '2' })
      expect(wrapper.get('[data-testid="candidate-1"]').attributes('aria-pressed')).toBe('true')
    })

    it('keeps typing feedback separate from the reward confirmed on completion', async () => {
      const completed = practiceResult({ type: 'TYPING' })
      api.complete.mockResolvedValueOnce(completed)
      api.candidates.mockResolvedValue(['写写', '谢谢'])
      api.check.mockResolvedValue(answerCheck({ correct: true, correctAnswer: '谢谢', pinyin: 'xièxie' }))
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      await enterSpelling(wrapper, 'xiexie')
      await wrapper.get('[data-testid="typing-input"]').trigger('keydown', { key: '2' })
      await wrapper.get('[data-testid="answer-sure"]').trigger('click')
      await flushPromises()

      const bar = wrapper.get('[data-testid="check-bar"]')
      expect(bar.text()).toContain('Correct!')
      expect(bar.text()).not.toContain('XP')
      expect(api.complete).not.toHaveBeenCalled()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ result: completed })
    })

    it('Reset empties the field and the chosen word, as Reset does in the other activities', async () => {
      api.candidates.mockResolvedValue(['写写', '谢谢'])
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)
      const reset = () => wrapper.get('[data-testid="reset"]')
      expect(reset().text()).toBe('Reset')
      expect(reset().attributes('aria-disabled')).toBe('true')

      await enterSpelling(wrapper, 'xiexie')
      await wrapper.get('[data-testid="typing-input"]').trigger('keydown', { key: '2' })
      expect(reset().attributes('aria-disabled')).toBe('false')

      await reset().trigger('click')
      expect(wrapper.get<HTMLInputElement>('[data-testid="typing-input"]').element.value).toBe('')
      expect(wrapper.find('[data-testid="candidates"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="typing-input"]').element)
    })

    it('allows skipping a word when the learner cannot recall the pinyin spelling', async () => {
      api.check.mockResolvedValue(
        answerCheck({
          correct: false,
          correctAnswer: '谢谢',
          pinyin: 'xièxie',
          meaning: 'Thank you',
          effectiveConfidence: null,
        }),
      )
      const wrapper = await mountPlayer(AnswerPlayer, typingSet)

      await wrapper.get('[data-testid="skip"]').trigger('click')
      await flushPromises()
      expect(api.check).toHaveBeenCalledWith(
        'TYPING',
        15,
        { itemKey: '0', answer: null, confidence: null },
        expect.any(String),
        'set-v1',
      )
      expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('Skipped.')
      expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('谢谢')
      await wrapper.get('[data-testid="continue"]').trigger('click')
      await flushPromises()
      expect(api.complete).toHaveBeenCalledWith(
        'TYPING',
        15,
        [{ itemKey: '0', answer: null }],
        undefined,
        expect.any(String),
        'set-v1',
      )
    })
  })

  describe('Hints and reporting', () => {
    async function startWithPendingHint(perSet: number) {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet }))
      const late = deferred<HintStep>()
      api.hint.mockReturnValueOnce(late.promise)
      api.check.mockResolvedValue(answerCheck({ correct: false, correctAnswer: 'Menu' }))
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      return { wrapper, late }
    }

    it('offers a hint only after the level’s wait, then rules out an answer and makes the answer a guess', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'AUTOMATIC', delaySeconds: 15 }))
      api.hint.mockResolvedValue(hintStep())
      api.check.mockResolvedValue(answerCheck({ correct: true, correctAnswer: 'Menu' }))
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)

      vi.advanceTimersByTime(14_000)
      await flushPromises()
      expect(wrapper.find('[data-testid="hint-offer"]').exists()).toBe(false)
      vi.advanceTimersByTime(1_000)
      await flushPromises()
      expect(wrapper.get('[data-testid="hint-offer"]').text()).toContain('Stuck? SparkBot can give you a hint.')

      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      await flushPromises()
      // With the run it belongs to, as the server signed it: the server counts a run's hints against the level's limit.
      expect(api.hint).toHaveBeenCalledWith(
        'LISTENING',
        14,
        '1',
        expect.objectContaining({ runStartedAt: menuSet.runStartedAt, runSignature: menuSet.runSignature }),
      )
      const card = wrapper.get('[data-testid="hint-card"]')
      expect(card.get('.hint-panel-title').text()).toBe('SparkBot hint')
      expect(card.text()).toContain('AI can make mistakes.')
      expect(card.text()).toContain('It isn’t answer 4: Cup.')
      // That the answer is now a guess is said once, where the learner answers.
      expect(card.text()).not.toContain('counts as a guess')
      expect(card.get('.hint-panel-note').text()).toBe('Hints never cost XP.')
      expect(wrapper.get('[data-testid="option-3"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="option-3"]').classes()).toContain('is-ruled-out')
      // Until an answer is picked the footer only asks, with both buttons off.
      expect(wrapper.get('.practice-confidence-label').text()).toBe('How sure are you?')
      expect(wrapper.get('[data-testid="answer-guess"]').attributes('disabled')).toBeDefined()

      await wrapper.get('[data-testid="option-1"]').trigger('click')
      expect(wrapper.get('[data-testid="answer-guess"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('.practice-confidence-label').text()).toBe('Hint used · counts as a guess')
      await wrapper.get('[data-testid="answer-guess"]').trigger('click')
      await flushPromises()
      expect(api.check).toHaveBeenCalledWith(
        'LISTENING',
        14,
        {
          itemKey: '1',
          answer: 'Menu',
          confidence: 'GUESS',
        },
        expect.any(String),
        'set-v1',
      )
    })

    it('offers a hint from the start in “Only when I ask”, and none when hints are off', async () => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 3 }))
      const asked = await mountPlayer(AnswerPlayer, menuSet)
      expect(asked.get('[data-testid="hint-offer"]').text()).toContain('Want a hint? Ask SparkBot whenever you like.')
      expect(asked.get('[data-testid="hint-offer"]').text()).toContain('3 hints left in this set')

      setAccessToken(null)
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
      const off = await mountPlayer(AnswerPlayer, menuSet)
      expect(off.find('[data-testid="hint-offer"]').exists()).toBe(false)
    })

    it('says why the server refused a hint and offers none more for that question', async () => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 2 }))
      api.hint.mockRejectedValueOnce(apiStatusError(400, 'There are no hints left in this set.'))
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-testid="hint-failed"]').text()).toBe('There are no hints left in this set.')
      expect(wrapper.find('[data-testid="hint-offer"]').exists()).toBe(false)
      expect(api.hint).toHaveBeenCalledTimes(1)
    })

    it('preserves the selection when a hint arrives after another tab turned hints off', async () => {
      const { wrapper, late } = await startWithPendingHint(2)
      const cup = wrapper.get<HTMLButtonElement>('[data-testid="option-3"]')
      await cup.trigger('click')
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
      receiveDataChange('study')
      await flushPromises()
      late.resolve(hintStep())
      await flushPromises()

      expect(wrapper.find('[data-testid="hint-card"]').exists()).toBe(false)
      expect(cup.element.disabled).toBe(false)
      expect(cup.attributes('aria-pressed')).toBe('true')
      // The accepted request still counts on the server.
      expect(wrapper.get('[data-testid="answer-guess"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()

      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST', perSet: 2 }))
      receiveDataChange('study')
      await flushPromises()
      expect(wrapper.get('[data-testid="hint-card"]').text()).toContain('It isn’t answer 4: Cup.')
      expect(cup.element.disabled).toBe(true)
      expect(cup.attributes('aria-pressed')).toBe('false')
      expect(api.hint).toHaveBeenCalledOnce()
    })

    it('keeps a hint that arrives after its question was left off the next question', async () => {
      const { wrapper, late } = await startWithPendingHint(3)

      // While the hint is on its way the answer waits for it: it decides whether the answer can still be Sure.
      await wrapper.get('[data-testid="option-1"]').trigger('click')
      expect(wrapper.get('[data-testid="answer-guess"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeDefined()

      // The first question is skipped and left before its hint (ruling out “Cup”) arrives.
      await wrapper.get('[data-testid="skip"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      expect(wrapper.text()).toContain('Question 2 of 2')
      late.resolve(hintStep())
      await flushPromises()

      expect(wrapper.find('[data-testid="hint-card"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="option-3"]').attributes('disabled')).toBeUndefined()
      await wrapper.get('[data-testid="option-3"]').trigger('click')
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeUndefined()
      // The server gave that hint, so it still counts against the set's hints.
      expect(wrapper.get('[data-testid="hint-offer"]').text()).toContain('2 hints left in this set')
    })

    it('takes the offer back when the hint of the question left uses up the set’s hints', async () => {
      const { wrapper, late } = await startWithPendingHint(1)

      await wrapper.get('[data-testid="skip"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      expect(wrapper.get('[data-testid="hint-offer"]').text()).toContain('1 hint left in this set')

      late.resolve(hintStep())
      await flushPromises()
      expect(wrapper.find('[data-testid="hint-offer"]').exists()).toBe(false)
      expect(api.hint).toHaveBeenCalledOnce()
    })

    it('lets the next question be answered while the hint of the question left is still on its way', async () => {
      const { wrapper, late } = await startWithPendingHint(3)

      await wrapper.get('[data-testid="skip"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="continue"]').trigger('click')
      expect(wrapper.text()).toContain('Question 2 of 2')

      await wrapper.get('[data-testid="option-1"]').trigger('click')
      expect(wrapper.get('[data-testid="answer-sure"]').attributes('disabled')).toBeUndefined()
      const hintShow = wrapper.get('[data-testid="hint-show"]')
      expect(hintShow.attributes('aria-disabled')).toBeUndefined()
      expect(hintShow.attributes('aria-busy')).toBe('false')
      late.resolve(hintStep())
      await flushPromises()
      expect(wrapper.find('[data-testid="hint-card"]').exists()).toBe(false)
    })

    it('drops a hint received after sign-out and prevents requests under the new login', async () => {
      const { wrapper, late } = await startWithPendingHint(2)
      setAccessToken('next')
      late.resolve(hintStep())
      await flushPromises()
      expect(wrapper.find('[data-testid="hint-card"]').exists()).toBe(false)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      expect(api.hint).toHaveBeenCalledOnce()
    })

    it('stops scheduling hints when the player closes during a request', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'AUTOMATIC', delaySeconds: 15 }))
      const pending = deferred<HintStep>()
      api.hint.mockReturnValueOnce(pending.promise)
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      vi.advanceTimersByTime(15_000)
      await flushPromises()
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      expect(api.hint).toHaveBeenCalledOnce()
      wrapper.unmount()

      // Isolate the offer timer from the storage event that refreshes other tabs.
      const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {})
      pending.resolve(hintStep())
      await flushPromises()
      expect(storage).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/^answers:/))
      expect(vi.getTimerCount()).toBe(0)
    })

    it('offers a hint again after one that did not arrive', async () => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
      api.hint.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(hintStep())
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="hint-failed"]').text()).toBe('The hint could not be loaded. Please try again.')

      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="hint-card"]').text()).toContain('It isn’t answer 4: Cup.')
    })

    it('reports a hint as an AI answer, and only a sent report makes the hint say Reported', async () => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
      api.hint.mockResolvedValueOnce(hintStep())
      aiHelperApi.report.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(acceptReport)
      const wrapper = await mountPlayer(AnswerPlayer, menuSet)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      await flushPromises()

      // "AI can make mistakes." and a quiet Report at the end of the card's title row.
      const report = () => wrapper.get<HTMLButtonElement>('[data-testid="hint-report"]')
      expect(wrapper.get('.hint-panel-head .hint-panel-ai').text()).toBe('AI can make mistakes.')
      expect(report().text()).toBe('Report')
      expect(report().attributes('aria-label')).toBe('Report this hint')
      expect(report().classes()).toEqual(expect.arrayContaining(['btn-ghost', 'btn-sm']))

      // (The stubbed teleport renders the dialog anew on every update, so its parts are looked up each time.)
      const dialog = () => wrapper.get('[data-testid="hint-report-dialog"]')
      const send = async () => {
        await dialog().get('[data-testid="hint-report-form"]').trigger('submit')
        await flushPromises()
      }
      await report().trigger('click')
      await flushPromises()
      expect(dialog().get('h2').text()).toBe('Report this hint')

      // A failed send leaves the hint reportable (the form's own retry handling is in AiReportDialog.test).
      await dialog().get('textarea').setValue('Cup is the right answer.')
      await send()
      expect(report().element.disabled).toBe(false)

      await send()
      expect(aiHelperApi.report).toHaveBeenCalledTimes(2)
      expect(aiHelperApi.report.mock.calls[1]?.[0]).toMatchObject({
        featureKey: 'HINT',
        reasonCategory: 'INCORRECT_CONTENT',
        description: 'Cup is the right answer.',
        promptSnapshot: expect.stringMatching(/^Greetings · Question 1 · LISTENING #14 \/ 1 · \//),
        aiResponseSnapshot: 'It isn’t answer 4: Cup.',
      })

      // Closed, confirmed by the shared toast, and this hint cannot be reported twice.
      expect(wrapper.find('[data-testid="hint-report-dialog"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="toast"]').text()).toBe(
        'Report sent. An admin replies in AI Helper › Ask SparkBot › My reports.',
      )
      expect(report().text()).toBe('Reported')
      expect(report().element.disabled).toBe(true)
      expect(document.activeElement).toBe(wrapper.get('[data-testid="hint-card"]').element)
      // A question has one hint: nothing further is offered after it.
      expect(wrapper.find('[data-testid="hint-show"]').exists()).toBe(false)
    })
  })
})
