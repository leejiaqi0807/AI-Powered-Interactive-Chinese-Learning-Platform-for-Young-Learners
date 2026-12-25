import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'

import type { adminQuizDraftApi, lessonEditorApi } from '@/api/adminClasses'
import { setAccessToken } from '@/api/http'
import { i18n } from '@/plugins/i18n'
import { buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { draftLesson, editorQuestion } from '@/test/lessonEditorFixtures'
import type { EditorQuestion, EditorQuiz, LessonEditor } from '@/types/adminClasses'
import type { AiQuizGeneratorResponse } from '@/types/api'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const api = vi.hoisted(() => ({
  get: vi.fn<typeof lessonEditorApi.get>(),
  addQuestion: vi.fn<typeof lessonEditorApi.addQuestion>(),
  addQuiz: vi.fn<typeof lessonEditorApi.addQuiz>(),
  updateQuiz: vi.fn<typeof lessonEditorApi.updateQuiz>(),
  updateQuestion: vi.fn<typeof lessonEditorApi.updateQuestion>(),
  deleteQuestion: vi.fn<typeof lessonEditorApi.deleteQuestion>(),
  keepQuestion: vi.fn<typeof lessonEditorApi.keepQuestion>(),
}))

const generator = vi.hoisted(() => ({
  availability: async () => ({ available: true }),
  draft: vi.fn<typeof adminQuizDraftApi.draft>(),
}))
vi.mock('@/api/adminClasses', () => ({ lessonEditorApi: api, adminQuizDraftApi: generator }))

import LessonQuizPanel from './LessonQuizPanel.vue'

function question(id: number, number: number, text = `Question ${number}?`, aiDraft = false): EditorQuestion {
  return editorQuestion({
    id,
    number,
    text,
    explanation: `Explanation ${number}`,
    options: [
      { id: id * 10, text: 'yes', correct: true, feedback: null },
      { id: id * 10 + 1, text: 'no', correct: false, feedback: null },
    ],
    aiDraft,
  })
}

function questions(count: number, firstId = 100): EditorQuestion[] {
  return Array.from({ length: count }, (_, index) => question(firstId + index, index + 1))
}

function lesson(quiz: Partial<EditorQuiz> | null = {}, overrides: Partial<LessonEditor> = {}): LessonEditor {
  return draftLesson({
    lessonId: 11,
    title: 'University Life',
    quiz:
      quiz === null
        ? null
        : { id: 3, hintsAllowed: false, questionsLocked: false, correctionsWaiting: false, questions: [], ...quiz },
    ...overrides,
  })
}

function draft(count: number): AiQuizGeneratorResponse {
  return {
    title: 'Campus',
    status: 'SUCCESS',
    questions: Array.from({ length: count }, (_, index) => ({
      questionText: `What does word ${index + 1} mean?`,
      questionType: 'MULTIPLE_CHOICE',
      options: ['Library', 'Canteen'],
      correctAnswer: 'Library',
    })),
  }
}

function mountPanel(current: LessonEditor = lesson()) {
  return mount(LessonQuizPanel, {
    props: { editor: current },
    global: { stubs: { teleport: true } },
  })
}

type Panel = ReturnType<typeof mountPanel>

const draftPanel = (wrapper: Panel) => wrapper.findComponent({ name: 'AdminQuizDraftPanel' })
const addQuestionButton = (wrapper: Panel) => wrapper.get<HTMLButtonElement>('[data-testid="add-question"]')

async function saveQuestionText(wrapper: Panel, text: string) {
  await wrapper.get('[role="dialog"] textarea').setValue(text)
  await wrapper.get('[role="dialog"] form').trigger('submit')
  await flushPromises()
}

async function submitThreeQuestionDraft(wrapper: Panel) {
  generator.draft.mockResolvedValueOnce(draft(3))
  await flushPromises()
  const panel = draftPanel(wrapper)
  await panel.get('[data-testid="quiz-draft-topic"]').setValue('Food')
  await panel.get('[data-testid="quiz-draft-count"]').setValue(3)
  await panel.get('form').trigger('submit')
  await flushPromises()
  return panel
}

describe('LessonQuizPanel', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    generator.draft.mockReset()
    api.get.mockResolvedValue(lesson())
  })

  it('starts empty with a primary Add question, and offers AI drafts for all 5 questions', async () => {
    const wrapper = mountPanel()

    const empty = wrapper.get('.state-panel')
    expect(empty.text()).toContain('Add your first question')
    expect(empty.get('[data-testid="add-first-question"]').classes()).toContain('btn-primary')
    expect(draftPanel(wrapper).props('remaining')).toBe(5)
    expect(draftPanel(wrapper).props('lessonId')).toBe(11)

    await empty.get('[data-testid="add-first-question"]').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('New question')
  })

  it('stops adding at exactly 5 questions: Add question and AI drafts wait until one is deleted', () => {
    const wrapper = mountPanel(lesson({ questions: questions(5) }))

    const add = addQuestionButton(wrapper)
    expect(add.element.disabled).toBe(true)
    // The note under the AI draft's count says why, and the disabled button points to it.
    expect(add.attributes('aria-describedby')).toBe(draftPanel(wrapper).props('countHintId'))
    expect(draftPanel(wrapper).props('remaining')).toBe(0)
  })

  it('has room for the questions a quiz still needs below 5', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(4) }))

    expect(addQuestionButton(wrapper).element.disabled).toBe(false)
    expect(addQuestionButton(wrapper).attributes('aria-describedby')).toBeUndefined()
    expect(draftPanel(wrapper).props('remaining')).toBe(1)
    await addQuestionButton(wrapper).trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('New question')
  })

  it('adds no more AI questions than the quiz has room for, each saved as an AI draft', async () => {
    const before = lesson({ questions: questions(4) })
    const after = lesson({ questions: [...questions(4), question(200, 5, 'What does word 1 mean?', true)] })
    api.addQuestion.mockResolvedValue(after)
    const wrapper = mountPanel(before)

    draftPanel(wrapper).vm.$emit('quiz-draft', draft(3))
    await flushPromises()

    expect(api.addQuestion).toHaveBeenCalledOnce()
    expect(api.addQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      3,
      {
        questionType: 'MULTIPLE_CHOICE',
        questionText: 'What does word 1 mean?',
        points: 2,
        correctAnswerText: 'Library',
        explanation: null,
        options: [
          { optionText: 'Library', correctOption: true },
          { optionText: 'Canteen', correctOption: false },
        ],
        aiDraft: true,
      },
      expect.any(String),
    )
    expect(wrapper.emitted('notice')?.at(-1)).toEqual(['AI questions added. Check each one before publishing.'])
    expect(wrapper.emitted('updated')).toEqual([[after]])
    await wrapper.setProps({ editor: after })
    const rows = wrapper.findAll('[data-testid="quiz-question"]')
    expect(rows.map((row) => row.find('[data-testid="ai-draft-tag"]').exists())).toEqual([
      false,
      false,
      false,
      false,
      true,
    ])
    // Only the AI draft has Keep, before its Edit (A3.28).
    expect(rows.map((row) => row.find('[data-testid="keep-question"]').exists())).toEqual([
      false,
      false,
      false,
      false,
      true,
    ])
    expect(
      itemAt(rows, 4)
        .findAll('.row-list-actions button')
        .map((button) => button.text()),
    ).toEqual(['', 'Keep', 'Edit'])
  })

  it('adds the AI questions to the latest version after the lesson changed in another tab', async () => {
    const wrapper = mountPanel()
    const latest = lesson({ questions: questions(1) }, { updatedAt: 'changed-elsewhere' })
    const saved = lesson({ questions: questions(2) }, { updatedAt: 'after-draft' })
    api.addQuestion.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce(saved)
    api.get.mockResolvedValueOnce(latest)
    generator.draft.mockResolvedValueOnce(draft(1))
    await flushPromises()
    await draftPanel(wrapper).get('[data-testid="quiz-draft-topic"]').setValue('Food')
    await draftPanel(wrapper).get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.emitted('updated')).toEqual([[latest]])
    await wrapper.setProps({ editor: latest })
    expect(wrapper.get('[role="alert"]').text()).toContain('Questions awaiting confirmation: 1.')

    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.addQuestion.mock.calls.map((call) => call[0].updatedAt)).toEqual(['lesson-version', 'changed-elsewhere'])
    expect(wrapper.emitted('updated')?.at(-1)).toEqual([saved])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('retries just the unconfirmed AI questions using the same submission for a lost reply', async () => {
    const wrapper = mountPanel()
    const first = lesson({ questions: questions(1) }, { updatedAt: 'after-first' })
    const second = lesson({ questions: questions(2) }, { updatedAt: 'after-second' })
    const third = lesson({ questions: questions(3) })
    api.addQuestion
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new Error('lost acknowledgement'))
      .mockResolvedValueOnce(second)
      .mockResolvedValueOnce(third)
    const panel = await submitThreeQuestionDraft(wrapper)
    await wrapper.setProps({ editor: first })
    expect(wrapper.get('[role="alert"]').text()).toContain('Questions awaiting confirmation: 2.')
    expect(draftPanel(wrapper).props('disabled')).toBe(true)
    await panel.get('form').trigger('submit')
    expect(generator.draft).toHaveBeenCalledTimes(1)
    expect(api.addQuestion).toHaveBeenCalledTimes(2)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(generator.draft).toHaveBeenCalledTimes(1)
    const calls = api.addQuestion.mock.calls
    expect(calls.map((call) => call[2].questionText)).toEqual(
      [1, 2, 2, 3].map((index) => `What does word ${index} mean?`),
    )
    expect(calls.map((call) => call[0].updatedAt)).toEqual([
      'lesson-version',
      'after-first',
      'after-first',
      'after-second',
    ])
    expect(itemAt(calls, 1)[3]).toBe(itemAt(calls, 2)[3])
    expect(new Set(calls.map((call) => call[3])).size).toBe(3)
    expect(wrapper.emitted('updated')).toEqual([[first], [second], [third]])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(draftPanel(wrapper).props('disabled')).toBe(false)
  })

  it('discards only the remaining draft after the first question has been saved', async () => {
    const wrapper = mountPanel()
    const first = lesson({ questions: questions(1) }, { updatedAt: 'after-first' })
    api.addQuestion.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('offline'))
    await submitThreeQuestionDraft(wrapper)
    await wrapper.setProps({ editor: first })
    api.get.mockResolvedValueOnce(first)
    await buttonNamed(wrapper, 'Discard remaining draft').trigger('click')
    await flushPromises()
    expect(api.addQuestion).toHaveBeenCalledTimes(2)
    expect(api.get).toHaveBeenCalledWith(first.lessonId)
    expect(wrapper.emitted('updated')).toEqual([[first], [first]])
    expect(draftPanel(wrapper).props('remaining')).toBe(4)
    expect(draftPanel(wrapper).props('disabled')).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })
  it('keeps the draft for a second discard when a lost save cannot be checked, without writing again', async () => {
    const saved = lesson({ questions: [question(1, 1, 'Saved before disconnect', true)] })
    api.addQuestion.mockRejectedValueOnce(new Error('lost receipt'))
    api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(saved)
    const wrapper = mountPanel()
    draftPanel(wrapper).vm.$emit('quiz-draft', draft(2))
    await flushPromises()
    await buttonNamed(wrapper, 'Discard remaining draft').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Your draft is still here.')
    expect(wrapper.emitted('updated')).toBeUndefined()
    expect(wrapper.emitted('draftPending')).toEqual([[true]])
    await buttonNamed(wrapper, 'Discard remaining draft').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('updated')).toEqual([[saved]])
    expect(wrapper.emitted('draftPending')).toEqual([[true], [false]])
    expect(api.addQuestion).toHaveBeenCalledOnce()
  })

  it('ignores a late discard read after switching lessons', async () => {
    const pending = deferred<LessonEditor>()
    api.addQuestion.mockRejectedValueOnce(new Error('lost receipt'))
    api.get.mockReturnValueOnce(pending.promise)
    const wrapper = mountPanel()
    draftPanel(wrapper).vm.$emit('quiz-draft', draft(2))
    await flushPromises()
    await buttonNamed(wrapper, 'Discard remaining draft').trigger('click')
    expect(api.get).toHaveBeenCalledOnce()
    await wrapper.setProps({ editor: lesson({}, { lessonId: 12 }) })
    pending.resolve(lesson({ questions: questions(1) }))
    await flushPromises()
    expect(wrapper.emitted('updated')).toBeUndefined()
    expect(wrapper.emitted('notice')).toBeUndefined()
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([false])
    expect(draftPanel(wrapper).props('disabled')).toBe(false)
  })

  it('stops a partially saved batch before writing to another session', async () => {
    setAccessToken('admin')
    const pending = deferred<LessonEditor>()
    api.addQuestion.mockReturnValueOnce(pending.promise)
    const wrapper = mountPanel()
    draftPanel(wrapper).vm.$emit('quiz-draft', draft(3))
    await flushPromises()
    expect(api.addQuestion).toHaveBeenCalledOnce()
    setAccessToken(null)
    pending.resolve(lesson({ questions: questions(1) }))
    await flushPromises()
    expect(api.addQuestion).toHaveBeenCalledOnce()
    expect(wrapper.emitted('updated')).toBeUndefined()
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([false])
  })

  it('keeps the current error translated after a draft fails to save', async () => {
    api.addQuestion.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountPanel()
    draftPanel(wrapper).vm.$emit('quiz-draft', draft(1))
    await flushPromises()
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Soalan tidak dapat disimpan.')
    expect(api.addQuestion).toHaveBeenCalledOnce()
  })

  it('keeps an AI draft as it is: the tag and Keep go, and focus moves to its Edit', async () => {
    const current = lesson({ questions: [...questions(4), question(200, 5, 'What does 教室 mean?', true)] })
    // A published lesson's first change gives the quiz new ids: the row is found by its number.
    const kept = lesson({ questions: [...questions(4, 300), question(304, 5, 'What does 教室 mean?')] })
    api.keepQuestion.mockResolvedValue(kept)
    // The lesson editor takes the new lesson at once, as the page does.
    const Editor = defineComponent(() => {
      const editor = shallowRef(current)
      return () =>
        h(LessonQuizPanel, { editor: editor.value, onUpdated: (next: LessonEditor) => (editor.value = next) })
    })
    const wrapper = mount(Editor, {
      global: { stubs: { teleport: true } },
      attachTo: document.body,
    })

    await wrapper.get('[data-testid="keep-question"]').trigger('click')
    await flushPromises()

    expect(api.keepQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      200,
    )
    expect(wrapper.find('[data-testid="ai-draft-tag"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="keep-question"]').exists()).toBe(false)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Edit question 5')
  })

  it('keeps the write precondition of an open question through a refresh', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(1) }))
    await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
    const latest = lesson({ questions: [question(100, 1, 'Their question?')] }, { updatedAt: 'newer' })
    await wrapper.setProps({ editor: latest })
    api.updateQuestion.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(latest)

    await saveQuestionText(wrapper, 'My edit')
    expect(api.updateQuestion.mock.calls.map(([version]) => version.updatedAt)).toEqual(['lesson-version'])
    expect(wrapper.get<HTMLTextAreaElement>('[role="dialog"] textarea').element.value).toBe('My edit')
    expect(wrapper.get('[role="dialog"] [role="alert"]').text()).toContain('Copy your edits before reloading the page.')
  })

  it('saves an edited question although the lesson was changed elsewhere, unless it was that question', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(5) }))
    const edit = async () => {
      await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
      await saveQuestionText(wrapper, 'My question?')
    }
    // A working copy made in another tab gives every question a new id.
    api.updateQuestion.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce(lesson())
    api.get.mockResolvedValueOnce(lesson({ questions: questions(5, 300) }, { updatedAt: 'theirs' }))
    await edit()
    expect(api.updateQuestion.mock.calls.map((call) => [call[0].updatedAt, call[1]])).toEqual([
      ['lesson-version', 101],
      ['theirs', 301],
    ])
    expect(wrapper.emitted('notice')).toEqual([['Question saved.']])

    const changed = questions(5).map((item) => (item.number === 2 ? { ...item, text: 'Their question?' } : item))
    api.updateQuestion.mockReset().mockRejectedValue({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(lesson({ questions: changed }, { updatedAt: 'theirs again' }))
    await edit()
    expect(api.updateQuestion).toHaveBeenCalledOnce()
    expect(wrapper.get('[role="dialog"] [role="alert"]').text()).toContain('Copy your edits before reloading the page.')
    expect(wrapper.get<HTMLTextAreaElement>('[role="dialog"] textarea').element.value).toBe('My question?')
  })

  it.each([
    ['text', { text: 'Changed elsewhere' }],
    ['points', { points: 4 }],
  ] as const)(
    'protects the selected row after a concurrent %s change even with an identical neighbour',
    async (_, edit) => {
      const first = question(100, 1)
      const second = { ...first, id: 101, number: 2 }
      const wrapper = mountPanel(lesson({ questions: [first, second] }))
      api.updateQuestion.mockRejectedValueOnce({ response: { status: 409 } })
      api.get.mockResolvedValueOnce(lesson({ questions: [first, { ...second, ...edit }] }, { updatedAt: 'theirs' }))

      await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
      await saveQuestionText(wrapper, 'My edit')

      expect(api.updateQuestion).toHaveBeenCalledOnce()
      expect(wrapper.get<HTMLTextAreaElement>('[role="dialog"] textarea').element.value).toBe('My edit')
      expect(wrapper.emitted('notice')).toBeUndefined()
    },
  )

  it('does not mistake a matching neighbour for the edit whose reply was lost', async () => {
    const first = question(100, 1)
    const second = { ...first, id: 101, number: 2, text: 'Another question?' }
    const current = lesson({ questions: [first, second] })
    const wrapper = mountPanel(current)
    api.updateQuestion.mockRejectedValueOnce({ request: {} })
    api.get.mockResolvedValueOnce(current)

    await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
    await saveQuestionText(wrapper, first.text)

    expect(wrapper.emitted('notice')).toBeUndefined()
    expect(wrapper.find('[role="dialog"] [role="alert"]').exists()).toBe(true)
  })

  it('goes on from its own save whose answer was lost, and shows it when the question is given up', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(5) }))
    // Neither the answer nor the lesson read again arrives. The save made a working copy, where every id is new.
    api.updateQuestion.mockRejectedValueOnce({ request: {} })
    api.get.mockRejectedValueOnce({ request: {} })
    await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
    await saveQuestionText(wrapper, 'My question?')
    const mine = questions(5, 300).map((item) => (item.number === 2 ? { ...item, text: 'My question?' } : item))
    const stored = lesson({ questions: mine }, { updatedAt: 'mine' })

    api.updateQuestion.mockRejectedValueOnce({ response: { status: 409 } }).mockRejectedValueOnce({ request: {} })
    api.get.mockResolvedValueOnce(stored)
    await saveQuestionText(wrapper, 'My better question?')
    expect(api.updateQuestion.mock.calls.map((call) => [call[0].updatedAt, call[1], call[2].questionText])).toEqual([
      ['lesson-version', 101, 'My question?'],
      ['lesson-version', 101, 'My better question?'],
      ['mine', 301, 'My better question?'],
    ])
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)

    api.get.mockResolvedValueOnce(stored)
    await buttonNamed(wrapper.get('[role="dialog"]'), 'Cancel').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.emitted('updated')).toEqual([[stored]])
  })

  it('takes over the lesson read again only once no question is open, whose save must notice a change elsewhere', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(5) }))
    const cancel = () => buttonNamed(wrapper.get('[role="dialog"]'), 'Cancel').trigger('click')
    api.updateQuestion.mockRejectedValueOnce({ request: {} })
    api.get.mockRejectedValueOnce({ request: {} })
    await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
    await saveQuestionText(wrapper, 'My question?')

    const reread = deferred<LessonEditor>()
    api.get.mockReturnValueOnce(reread.promise)
    await cancel()
    await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
    const theirs = lesson({ questions: questions(5, 300) }, { updatedAt: 'theirs' })
    reread.resolve(theirs)
    await flushPromises()
    expect(wrapper.emitted('updated')).toBeUndefined()

    api.get.mockResolvedValueOnce(theirs)
    await cancel()
    await flushPromises()
    expect(wrapper.emitted('updated')).toEqual([[theirs]])
    // Shown now, nothing is left to read again.
    api.get.mockClear()
    await wrapper.get('button[aria-label="Edit question 3"]').trigger('click')
    await cancel()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('saves the same question opened again before the lesson was read again, unless somebody else has changed it', async () => {
    const lost = { request: {} }
    const refused = { response: { status: 409 } }
    const wrapper = mountPanel(lesson({ questions: questions(5) }))
    const lostSaveThenReopen = async () => {
      api.updateQuestion.mockRejectedValueOnce(lost)
      // Neither the check nor the reading after Cancel arrives.
      api.get.mockRejectedValueOnce(lost).mockRejectedValueOnce(lost)
      await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
      await saveQuestionText(wrapper, 'My question?')
      await buttonNamed(wrapper.get('[role="dialog"]'), 'Cancel').trigger('click')
      await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
    }
    const stored = (text: string) =>
      lesson(
        { questions: questions(5, 300).map((item) => (item.number === 2 ? { ...item, text } : item)) },
        {
          updatedAt: 'stored',
        },
      )

    await lostSaveThenReopen()
    api.updateQuestion.mockRejectedValueOnce(refused)
    api.get.mockResolvedValueOnce(stored('Their question?'))
    await saveQuestionText(wrapper, 'My better question?')
    expect(wrapper.get('[role="dialog"] [role="alert"]').text()).toContain('Copy your edits before reloading the page.')
    api.get.mockResolvedValueOnce(lesson({ questions: questions(5) }))
    await buttonNamed(wrapper.get('[role="dialog"]'), 'Cancel').trigger('click')
    await flushPromises()

    await lostSaveThenReopen()
    const saved = stored('My better question?')
    api.updateQuestion.mockRejectedValueOnce(refused).mockResolvedValueOnce(saved)
    api.get.mockResolvedValueOnce(stored('My question?'))
    await saveQuestionText(wrapper, 'My better question?')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(api.updateQuestion.mock.lastCall!.slice(0, 2)).toEqual([
      expect.objectContaining({ updatedAt: 'stored' }),
      301,
    ])
    expect(wrapper.emitted('updated')!.at(-1)).toEqual([saved])
  })

  it('names the quiz and its questions as the version read again has them', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(4) }))
    const theirs = lesson({ id: 9, questions: questions(4, 300) }, { updatedAt: 'theirs' })
    const refused = { response: { status: 409 } }
    api.get.mockResolvedValue(theirs)
    api.deleteQuestion.mockRejectedValueOnce(refused).mockResolvedValueOnce(lesson())
    await wrapper.get('button[aria-label="Delete question 2"]').trigger('click')
    await flushPromises()
    expect(api.deleteQuestion).toHaveBeenLastCalledWith(theirs, 301)

    api.updateQuiz.mockRejectedValueOnce(refused).mockResolvedValueOnce(lesson())
    await wrapper.get('input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(api.updateQuiz).toHaveBeenLastCalledWith(theirs, 9, { hintsAllowed: true })

    api.addQuestion.mockRejectedValueOnce(refused).mockResolvedValueOnce(lesson())
    await wrapper.get('[data-testid="add-question"]').trigger('click')
    await wrapper.get('[role="dialog"] select').setValue('FILL_BLANK')
    await wrapper.get('[role="dialog"] textarea').setValue('我＿＿茶。')
    await wrapper.get('[role="dialog"] input.cjk-text').setValue('喝')
    await wrapper.get('[role="dialog"] form').trigger('submit')
    await flushPromises()
    expect(api.addQuestion).toHaveBeenLastCalledWith(theirs, 9, expect.anything(), expect.any(String))
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('shows the lock and keeps the typed text when learners take the quiz while a question is edited', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(5) }))
    const locked = lesson({ questions: questions(5), questionsLocked: true })
    api.updateQuestion.mockRejectedValueOnce({
      response: { status: 400, data: { message: SERVER_MESSAGE.QUIZ_QUESTIONS_LOCKED } },
    })
    api.get.mockResolvedValueOnce(locked)
    await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
    await saveQuestionText(wrapper, 'A corrected question?')

    expect(wrapper.emitted('updated')).toEqual([[locked]])
    await wrapper.setProps({ editor: locked })
    expect(wrapper.find('[data-testid="copy-lesson"]').exists()).toBe(true)
    const drawer = wrapper.get('[role="dialog"]')
    expect(drawer.get('[role="alert"]').text()).toContain('its questions are locked')
    expect(drawer.get('textarea').element.value).toBe('A corrected question?')
    await drawer.get('form').trigger('submit')
    expect(api.updateQuestion).toHaveBeenCalledOnce()
    expect(wrapper.get('[role="dialog"] [role="alert"]').text()).toContain('its questions are locked')
  })

  it('puts the first question into the quiz that another tab made', async () => {
    const wrapper = mountPanel(lesson(null))
    const theirs = lesson({ id: 9, questions: questions(1) }, { updatedAt: 'theirs' })
    const saved = lesson({ id: 9, questions: questions(2) })
    api.addQuiz.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(theirs)
    api.addQuestion.mockResolvedValueOnce(saved)
    await wrapper.get('[data-testid="add-first-question"]').trigger('click')
    await wrapper.get('[role="dialog"] select').setValue('FILL_BLANK')
    await wrapper.get('[role="dialog"] textarea').setValue('我＿＿茶。')
    await wrapper.get('[role="dialog"] input.cjk-text').setValue('喝')
    await wrapper.get('[role="dialog"] form').trigger('submit')
    await flushPromises()
    expect(api.addQuiz).toHaveBeenCalledOnce()
    expect(api.addQuestion).toHaveBeenCalledWith(theirs, 9, expect.anything(), expect.any(String))
    expect(wrapper.emitted('updated')).toEqual([[theirs], [saved]])
  })

  it('deletes just the selected copy of a repeated question after a revision or lost reply', async () => {
    const first = question(100, 1)
    const second = { ...first, id: 101, number: 2 }
    const wrapper = mountPanel(lesson({ questions: [first, second] }))
    const cloned = [
      { ...first, id: 300 },
      { ...second, id: 301 },
    ]
    const revision = lesson({ id: 9, questions: cloned }, { updatedAt: 'revision' })
    const after = lesson({ id: 9, questions: cloned.slice(0, 1) }, { updatedAt: 'after' })
    api.deleteQuestion.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce(after)
    api.get.mockResolvedValueOnce(revision)
    await wrapper.get('button[aria-label="Delete question 2"]').trigger('click')
    await flushPromises()
    expect(api.deleteQuestion).toHaveBeenLastCalledWith(revision, 301)

    await wrapper.setProps({ editor: revision })
    api.deleteQuestion.mockRejectedValueOnce({ request: {} })
    api.get.mockResolvedValueOnce(after)
    await wrapper.get('button[aria-label="Delete question 2"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('deleted')).toHaveLength(2)
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('does not delete a question that was rewritten elsewhere', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(5) }))
    const rewritten = questions(5).map((item) => (item.number === 2 ? { ...item, text: 'Their question?' } : item))
    const latest = lesson({ questions: rewritten }, { updatedAt: 'theirs' })
    api.deleteQuestion.mockRejectedValueOnce({ response: { status: 409 } })
    api.get.mockResolvedValueOnce(latest)
    await wrapper.get('button[aria-label="Delete question 2"]').trigger('click')
    await flushPromises()
    expect(api.deleteQuestion).toHaveBeenCalledOnce()
    expect(wrapper.emitted('deleted')).toBeUndefined()
    // The page shows the latest lesson from it.
    expect(wrapper.emitted('error')).toEqual([[expect.objectContaining({ latest }), 'lessonEditor.quiz.error']])
  })

  it('says when Keep fails and leaves the AI draft as it was', async () => {
    api.keepQuestion.mockRejectedValue(new Error('offline'))
    const wrapper = mountPanel(lesson({ questions: [...questions(4), question(200, 5, 'Question 5?', true)] }))

    await wrapper.get('[data-testid="keep-question"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('error')?.[0]).toEqual([expect.any(Error), 'lessonEditor.quiz.error'])
    expect(wrapper.emitted('updated')).toBeUndefined()
    expect(wrapper.get<HTMLButtonElement>('[data-testid="keep-question"]').element.disabled).toBe(false)
  })

  it('saves an edited AI draft, which the server then counts as checked', async () => {
    const current = lesson({ questions: [...questions(4), question(200, 5, 'Question 5?', true)] })
    const after = lesson({ questions: questions(5) })
    api.updateQuestion.mockResolvedValue(after)
    const wrapper = mountPanel(current)

    await wrapper.get('button[aria-label="Edit question 5"]').trigger('click')
    await wrapper.get('[role="dialog"] form').trigger('submit')
    await flushPromises()

    expect(api.updateQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      200,
      expect.objectContaining({ questionText: 'Question 5?' }),
    )
    expect(wrapper.emitted('updated')?.at(-1)).toEqual([after])
    expect(wrapper.emitted('notice')?.at(-1)).toEqual(['Question saved.'])
  })

  it('gives a new lesson its quiz, hints off, with its first AI questions', async () => {
    const withQuiz = lesson({ questions: [] }, { updatedAt: 'quiz-added' })
    api.addQuiz.mockResolvedValue(withQuiz)
    api.addQuestion.mockResolvedValue(lesson({ questions: questions(1) }))
    const wrapper = mountPanel(lesson(null))

    draftPanel(wrapper).vm.$emit('quiz-draft', draft(1))
    await flushPromises()

    expect(api.addQuiz).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      { title: 'University Life', hintsAllowed: false },
      expect.any(String),
    )
    expect(api.addQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'quiz-added' }),
      3,
      expect.objectContaining({ questionText: 'What does word 1 mean?' }),
      expect.any(String),
    )
  })

  it('says that allowed hints have nothing to offer until a question has one', async () => {
    const without = mountPanel(lesson({ questions: questions(5), hintsAllowed: true }))
    expect(without.text()).toContain('No quiz question has a hint yet.')
    const [first, ...others] = questions(5)
    const withHint = mountPanel(
      lesson({ questions: [{ ...first!, hint: 'Think of food.' }, ...others], hintsAllowed: true }),
    )
    expect(withHint.text()).not.toContain('No quiz question has a hint yet.')
    expect(mountPanel(lesson({ questions: questions(5) })).text()).not.toContain('No quiz question has a hint yet.')
    // Once a learner has started the quiz its questions stay as they are.
    const locked = mountPanel(lesson({ questions: questions(5), hintsAllowed: true, questionsLocked: true }))
    expect(locked.text()).not.toContain('No quiz question has a hint yet.')
  })

  it('saves "Allow SparkBot hints" on the quiz, or makes the quiz with it, and says so', async () => {
    api.updateQuiz.mockResolvedValue(lesson({ hintsAllowed: true }))
    const wrapper = mountPanel()
    const toggle = wrapper.get<HTMLInputElement>('[data-testid="quiz-hints"]')
    expect(toggle.element.checked).toBe(false)
    expect(wrapper.text()).toContain('Off for this lesson. New lessons start with hints off.')

    await toggle.setValue(true)
    await flushPromises()
    expect(api.updateQuiz).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      3,
      { hintsAllowed: true },
    )
    expect(wrapper.emitted('notice')?.at(-1)).toEqual(['Hint setting saved.'])

    api.addQuiz.mockResolvedValue(lesson({ hintsAllowed: true }))
    const noQuiz = mountPanel(lesson(null))
    await noQuiz.get('[data-testid="quiz-hints"]').setValue(true)
    await flushPromises()
    expect(api.addQuiz).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      { title: 'University Life', hintsAllowed: true },
      expect.any(String),
    )
  })

  it('shows the switch as it is being saved, and the saved setting again when the save fails', async () => {
    const save = deferred<LessonEditor>()
    api.updateQuiz.mockReturnValue(save.promise)
    const wrapper = mountPanel()
    const toggle = wrapper.get<HTMLInputElement>('[data-testid="quiz-hints"]')

    await toggle.setValue(true)
    expect(toggle.element.checked).toBe(true)
    expect(toggle.element.disabled).toBe(true)
    save.reject(new Error('offline'))
    await flushPromises()

    expect(toggle.element.checked).toBe(false)
    expect(wrapper.emitted('error')?.[0]).toEqual([expect.any(Error), 'lessonEditor.quiz.error'])
  })

  it('does not replace the quiz after a denied change to the hint setting', async () => {
    const denial = { response: { status: 403 } }
    api.updateQuiz.mockRejectedValueOnce(denial)
    const wrapper = mountPanel()
    await wrapper.get('[data-testid="quiz-hints"]').setValue(true)
    await flushPromises()
    expect(api.get).not.toHaveBeenCalled()
    expect(wrapper.emitted('error')?.[0]).toEqual([denial, 'lessonEditor.quiz.error'])
  })

  it('recovers the saved quiz settings if the update response is lost', async () => {
    api.updateQuiz.mockRejectedValueOnce(new Error('offline'))
    api.get.mockResolvedValueOnce(lesson({ hintsAllowed: true }))
    const wrapper = mountPanel()
    await wrapper.get('[data-testid="quiz-hints"]').setValue(true)
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith(11)
    expect(wrapper.emitted('updated')?.at(-1)).toEqual([lesson({ hintsAllowed: true })])
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('deletes a question at once and hands it to the editor for Undo', async () => {
    const current = lesson({ questions: questions(5) })
    const after = lesson({ questions: questions(4) })
    api.deleteQuestion.mockResolvedValue(after)
    const wrapper = mountPanel(current)

    await wrapper.get('button[aria-label="Delete question 5"]').trigger('click')
    await flushPromises()

    expect(api.deleteQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 11, updatedAt: 'lesson-version' }),
      104,
    )
    expect(wrapper.emitted('updated')?.[0]).toEqual([after])
    expect(wrapper.emitted('deleted')?.[0]).toEqual([current.quiz?.questions[4], 3])
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
  })

  it('keeps the questions of a quiz learners have taken, but still lets the hint setting change', () => {
    const wrapper = mountPanel(lesson({ questions: questions(5), questionsLocked: true }))

    expect(wrapper.text()).toContain('Learners have taken this quiz')
    expect(wrapper.find('[data-testid="add-question"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Edit question 1"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Delete question 1"]').exists()).toBe(false)
    expect(draftPanel(wrapper).exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('[data-testid="quiz-hints"]').element.disabled).toBe(false)
  })

  it('shows an archived lesson read-only', () => {
    const wrapper = mountPanel(lesson({ questions: questions(5), hintsAllowed: true }, { editable: false }))

    expect(wrapper.find('[data-testid="add-question"]').exists()).toBe(false)
    expect(draftPanel(wrapper).exists()).toBe(false)
    const toggle = wrapper.get<HTMLInputElement>('[data-testid="quiz-hints"]')
    expect(toggle.element.checked).toBe(true)
    expect(toggle.element.disabled).toBe(true)
  })

  it('waits for an AI draft before another change starts', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(2) }))

    draftPanel(wrapper).vm.$emit('generating', true)
    await flushPromises()
    expect(addQuestionButton(wrapper).element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('button[aria-label="Delete question 1"]').element.disabled).toBe(true)
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([true])

    draftPanel(wrapper).vm.$emit('generating', false)
    await flushPromises()
    expect(addQuestionButton(wrapper).element.disabled).toBe(false)
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([false])
  })

  it.each(['saved', 'locked'])('ignores a late %s result after switching lessons', async (outcome) => {
    const pendingDelete = deferred<LessonEditor>()
    api.deleteQuestion.mockReturnValueOnce(pendingDelete.promise)
    const wrapper = mountPanel(lesson({ questions: questions(2) }))

    await wrapper.get('button[aria-label="Delete question 1"]').trigger('click')
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([true])

    await wrapper.setProps({ editor: lesson({ questions: questions(1) }, { lessonId: 99 }) })
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([false])

    if (outcome === 'locked') {
      pendingDelete.reject({ response: { status: 400, data: { message: SERVER_MESSAGE.QUIZ_QUESTIONS_LOCKED } } })
    } else {
      pendingDelete.resolve(lesson({ questions: questions(1) }))
    }
    await flushPromises()
    expect(api.get).not.toHaveBeenCalled()
    expect(wrapper.emitted('error')).toBeUndefined()
    expect(wrapper.emitted('deleted')).toBeUndefined()
    expect(wrapper.emitted('updated')).toBeUndefined()
  })

  it('emits saving false on unmount while a quiz mutation or AI draft is in flight', async () => {
    const wrapper = mountPanel(lesson({ questions: questions(2) }))
    draftPanel(wrapper).vm.$emit('generating', true)
    await flushPromises()
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([true])

    wrapper.unmount()
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([false])
  })
})
