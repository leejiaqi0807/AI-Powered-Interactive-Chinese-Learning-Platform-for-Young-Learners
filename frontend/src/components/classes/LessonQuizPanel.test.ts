import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'

import { deferred } from '@/test/helpers'
import { draftLesson, editorQuestion } from '@/test/lessonEditorFixtures'
import type { EditorQuestion, EditorQuiz, LessonEditor } from '@/types/adminClasses'
import type { AiQuizGeneratorResponse } from '@/types/api'

const api = vi.hoisted(() => ({
  get: vi.fn(),
  addQuestion: vi.fn(),
  addQuiz: vi.fn(),
  updateQuiz: vi.fn(),
  updateQuestion: vi.fn(),
  deleteQuestion: vi.fn(),
  keepQuestion: vi.fn(),
}))

const generator = vi.hoisted(() => ({ availability: async () => ({ available: true }), draft: vi.fn() }))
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
    quizzes: quiz === null ? [] : [{ id: 3, hintsAllowed: false, questionsLocked: false, questions: [], ...quiz }],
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

describe('LessonQuizPanel', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    generator.draft.mockReset()
    api.get.mockResolvedValue(lesson())
  })

  it('reconciles a reviewed quiz question with the prompt still being typed', async () => {
    const original = question(100, 1)
    const latest = { ...original, revision: 'new-question', explanation: 'Saved elsewhere' }
    const wrapper = mountPanel(lesson({ questions: [original] }))
    await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
    const drawer = wrapper.getComponent({ name: 'LessonQuestionDrawer' })
    await drawer.get('input[id$="-text"],textarea[id$="-text"]').setValue('My wording')
    api.updateQuestion.mockRejectedValueOnce({ response: { status: 409 } })
    await drawer.get('form').trigger('submit')
    await flushPromises()
    await wrapper.setProps({ editor: lesson({ questions: [latest] }) })
    expect(drawer.text()).toContain('Saved elsewhere')
    await drawer
      .findAll('button')
      .find((button) => button.text() === 'Continue with reviewed changes')!
      .trigger('click')
    api.updateQuestion.mockResolvedValueOnce(lesson({ questions: [latest] }))
    await drawer.get('form').trigger('submit')
    await flushPromises()
    expect(api.updateQuestion).toHaveBeenLastCalledWith(
      11,
      100,
      expect.objectContaining({ questionText: 'My wording', explanation: 'Saved elsewhere' }),
      'new-question',
    )
  })

  it('reviews only the identified copy when another question has the same wording and original revision', async () => {
    const first = question(101, 1, 'Which one?')
    const original = { ...first, id: 102, number: 2 }
    const saved = {
      ...original,
      id: 202,
      sourceQuestionId: 102,
      number: 1,
      revision: 'reviewed-version',
      text: 'Updated prompt',
      explanation: 'Newest explanation',
      points: 7,
      hint: 'Current hint',
      options: [
        { id: 77, text: 'A', correct: false, feedback: 'Try B' },
        { id: 78, text: 'B', correct: true, feedback: null },
      ],
    }
    const other = { ...first, id: 201, sourceQuestionId: 101, number: 2 }
    const wrapper = mountPanel(lesson({ questions: [first, original] }))
    await wrapper.get('button[aria-label="Edit question 2"]').trigger('click')
    const drawer = wrapper.getComponent({ name: 'LessonQuestionDrawer' })
    await drawer.get('textarea[id$="-text"]').setValue('My unsaved prompt')
    api.updateQuestion.mockRejectedValueOnce({ response: { status: 409 } })
    await drawer.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.emitted('stale')).toHaveLength(1)
    await drawer.get('form').trigger('submit')
    expect(api.updateQuestion).toHaveBeenCalledTimes(1)

    const fresh = lesson({ questions: [saved, other] })
    await wrapper.setProps({ editor: fresh })
    const comparison = drawer.get('section[aria-live]')
    expect(comparison.text()).toContain('Newest explanation')
    expect(comparison.text()).toContain('Try B')
    expect(comparison.text()).not.toContain('Which one?')
    await drawer.get('form').trigger('submit')
    expect(api.updateQuestion).toHaveBeenCalledTimes(1)
    await comparison.get('button').trigger('click')
    api.updateQuestion.mockResolvedValueOnce(fresh)
    await drawer.get('form').trigger('submit')
    await flushPromises()
    expect(api.updateQuestion).toHaveBeenLastCalledWith(
      11,
      202,
      expect.objectContaining({
        questionText: 'My unsaved prompt',
        explanation: 'Newest explanation',
        points: 7,
        hint: 'Current hint',
        options: [
          { optionText: 'A', correctOption: false, feedback: 'Try B' },
          { optionText: 'B', correctOption: true, feedback: null },
        ],
      }),
      'reviewed-version',
    )
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it.each([404, 409])('keeps edits without selecting an unlinked replacement after HTTP %i', async (status) => {
    const original = question(102, 1)
    const replacement = { ...original, id: 202 }
    const wrapper = mountPanel(lesson({ questions: [original] }))
    await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
    const drawer = wrapper.getComponent({ name: 'LessonQuestionDrawer' })
    const input = drawer.get<HTMLTextAreaElement>('textarea[id$="-text"]')
    await input.setValue('Text to keep')
    api.updateQuestion.mockRejectedValueOnce({ response: { status } })
    await drawer.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.emitted('stale')).toHaveLength(1)
    const reload = drawer.findAll('button').find((button) => button.text() === 'Reload saved questions')!
    await reload.trigger('click')
    expect(wrapper.emitted('stale')).toHaveLength(2)
    await wrapper.setProps({ editor: lesson({ questions: [replacement] }) })
    expect(input.element.value).toBe('Text to keep')
    expect(drawer.get('[role="alert"]').text()).toContain('select a question from the list')
    expect(drawer.find('section[aria-live]').exists()).toBe(false)
    expect(drawer.get<HTMLButtonElement>('[data-testid="question-save"]').element.disabled).toBe(true)
    await drawer.get('form').trigger('submit')
    expect(api.updateQuestion).toHaveBeenCalledTimes(1)

    await drawer
      .findAll('button')
      .find((button) => button.text() === 'Cancel')!
      .trigger('click')
    await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('textarea[id$="-text"]').element.value).toBe(replacement.text)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="question-save"]').element.disabled).toBe(false)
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
      11,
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
    await wrapper.setProps({ editor: wrapper.emitted<[LessonEditor]>('updated')!.at(-1)![0] })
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
    expect(rows[4]!.findAll('.row-list-actions button').map((button) => button.text())).toEqual(['', 'Keep', 'Edit'])
  })

  it('retries just the unconfirmed AI questions using the same submission for a lost reply', async () => {
    const wrapper = mountPanel()
    const first = lesson({ questions: questions(1) })
    const second = lesson({ questions: questions(2) })
    const third = lesson({ questions: questions(3) })
    api.addQuestion
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new Error('lost acknowledgement'))
      .mockResolvedValueOnce(second)
      .mockResolvedValueOnce(third)
    generator.draft.mockResolvedValueOnce(draft(3))
    await flushPromises()
    const panel = draftPanel(wrapper)
    await panel.get('[data-testid="quiz-draft-topic"]').setValue('Food')
    await panel.get('[data-testid="quiz-draft-count"]').setValue(3)
    await panel.get('form').trigger('submit')
    await flushPromises()
    await wrapper.setProps({ editor: first })
    expect(wrapper.get('[role="alert"]').text()).toContain('Questions awaiting confirmation: 2.')
    expect(draftPanel(wrapper).props('disabled')).toBe(true)
    await panel.get('form').trigger('submit')
    expect(generator.draft).toHaveBeenCalledTimes(1)
    expect(api.addQuestion).toHaveBeenCalledTimes(2)
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Try again')!
      .trigger('click')
    await flushPromises()
    expect(generator.draft).toHaveBeenCalledTimes(1)
    const calls = api.addQuestion.mock.calls
    expect(calls.map((call) => call[2].questionText)).toEqual(
      [1, 2, 2, 3].map((index) => `What does word ${index} mean?`),
    )
    expect(calls[1]![3]).toBe(calls[2]![3])
    expect(new Set(calls.map((call) => call[3])).size).toBe(3)
    expect(wrapper.emitted('updated')).toEqual([[first], [second], [third]])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(draftPanel(wrapper).props('disabled')).toBe(false)
  })

  it('keeps an AI draft as it is: the tag and Keep go, and focus moves to its Edit', async () => {
    const current = lesson({ questions: [...questions(4), question(200, 5, 'What does 教室 mean?', true)] })
    // A first working copy can return the kept question at a different position.
    const kept = lesson({
      questions: [
        { ...question(304, 1, 'What does 教室 mean?'), sourceQuestionId: 200 },
        ...questions(4, 300).map((row) => ({ ...row, number: row.number + 1 })),
      ],
    })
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

    expect(api.keepQuestion).toHaveBeenCalledWith(11, 200, 'question-version')
    expect(wrapper.find('[data-testid="ai-draft-tag"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="keep-question"]').exists()).toBe(false)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Edit question 1')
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

  it.each(['Delete', 'Keep'] as const)(
    'refreshes the quiz once when %s finds a question removed elsewhere',
    async (action) => {
      const removed = question(200, 5, 'Removed elsewhere', true)
      const editor = shallowRef(lesson({ questions: [...questions(4), removed] }))
      const refresh = deferred<LessonEditor>()
      api.get.mockReturnValueOnce(refresh.promise)
      const write = action === 'Delete' ? api.deleteQuestion : api.keepQuestion
      const failure = { response: { status: 404, data: { message: 'Requested quiz question was not found.' } } }
      write.mockRejectedValueOnce(failure)
      const Editor = defineComponent(
        () => () =>
          h(LessonQuizPanel, {
            editor: editor.value,
            onStale: async () => {
              editor.value = await api.get(editor.value.lessonId, editor.value.classId)
            },
          }),
      )
      const wrapper = mount(Editor, { global: { stubs: { teleport: true } }, attachTo: document.body })
      try {
        const panel = wrapper.getComponent(LessonQuizPanel)
        expect(panel.get<HTMLButtonElement>('[data-testid="add-question"]').element.disabled).toBe(true)
        const button = panel.get<HTMLButtonElement>(`button[aria-label="${action} question 5"]`)
        button.element.focus()
        await button.trigger('click')
        await flushPromises()
        expect(write).toHaveBeenCalledExactlyOnceWith(11, removed.id, removed.revision)
        expect(panel.emitted('error')).toEqual([[failure, 'lessonEditor.quiz.error']])
        expect(api.get).toHaveBeenCalledExactlyOnceWith(11, 5)
        refresh.resolve(lesson({ questions: questions(4) }))
        await flushPromises()
        expect(panel.findAll('[data-testid="quiz-question"]')).toHaveLength(4)
        expect(panel.text()).not.toContain(removed.text)
        expect(panel.emitted('deleted')).toBeUndefined()
        expect(panel.emitted('notice')).toBeUndefined()
        expect(panel.element.contains(document.activeElement)).toBe(true)
        const add = panel.get<HTMLButtonElement>('[data-testid="add-question"]')
        expect(add.element.disabled).toBe(false)
        await add.trigger('click')
        expect(panel.get('[role="dialog"]').text()).toContain('New question')
        expect(write).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
      }
    },
  )

  it.each(['Delete', 'Keep'] as const)('ignores a late %s 404 after switching lessons', async (action) => {
    const pending = deferred<LessonEditor>()
    const write = action === 'Delete' ? api.deleteQuestion : api.keepQuestion
    write.mockReturnValueOnce(pending.promise)
    const original = question(200, 1, 'Original question', true)
    const wrapper = mountPanel(lesson({ questions: [original] }))
    await wrapper.get(`button[aria-label="${action} question 1"]`).trigger('click')
    await wrapper.setProps({
      editor: lesson({ questions: [question(300, 1, 'Other lesson question', true)] }, { lessonId: 99 }),
    })
    pending.reject({ response: { status: 404 } })
    await flushPromises()
    expect(write).toHaveBeenCalledExactlyOnceWith(11, original.id, original.revision)
    expect(wrapper.emitted('stale')).toBeUndefined()
    expect(wrapper.emitted('error')).toBeUndefined()
    expect(wrapper.emitted('updated')).toBeUndefined()
    expect(wrapper.emitted('deleted')).toBeUndefined()
    expect(wrapper.text()).toContain('Other lesson question')
    expect(addQuestionButton(wrapper).element.disabled).toBe(false)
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
      11,
      200,
      expect.objectContaining({ questionText: 'Question 5?' }),
      'question-version',
    )
    expect(wrapper.emitted('updated')?.at(-1)).toEqual([after])
    expect(wrapper.emitted('notice')?.at(-1)).toEqual(['Question saved.'])
  })

  it('gives a new lesson its quiz, hints off, with its first AI questions', async () => {
    const withQuiz = lesson({ questions: [] })
    api.addQuiz.mockResolvedValue(withQuiz)
    api.addQuestion.mockResolvedValue(lesson({ questions: questions(1) }))
    const wrapper = mountPanel(lesson(null))

    draftPanel(wrapper).vm.$emit('quiz-draft', draft(1))
    await flushPromises()

    expect(api.addQuiz).toHaveBeenCalledWith(11, { title: 'University Life', hintsAllowed: false }, expect.any(String))
    expect(api.addQuestion).toHaveBeenCalledWith(
      11,
      3,
      expect.objectContaining({ questionText: 'What does word 1 mean?' }),
      expect.any(String),
    )
  })

  it('saves "Allow SparkBot hints" on the quiz, or makes the quiz with it, and says so', async () => {
    api.updateQuiz.mockResolvedValue(lesson({ hintsAllowed: true }))
    const wrapper = mountPanel()
    const toggle = wrapper.get<HTMLInputElement>('[data-testid="quiz-hints"]')
    expect(toggle.element.checked).toBe(false)
    expect(wrapper.text()).toContain('Off for this lesson. New lessons start with hints off.')

    await toggle.setValue(true)
    await flushPromises()
    expect(api.updateQuiz).toHaveBeenCalledWith(11, 3, { hintsAllowed: true })
    expect(wrapper.emitted('notice')?.at(-1)).toEqual(['Hint setting saved.'])

    api.addQuiz.mockResolvedValue(lesson({ hintsAllowed: true }))
    const noQuiz = mountPanel(lesson(null))
    await noQuiz.get('[data-testid="quiz-hints"]').setValue(true)
    await flushPromises()
    expect(api.addQuiz).toHaveBeenCalledWith(11, { title: 'University Life', hintsAllowed: true }, expect.any(String))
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

  it('recovers the saved quiz settings if the update response is lost', async () => {
    api.updateQuiz.mockRejectedValueOnce(new Error('offline'))
    api.get.mockResolvedValueOnce(lesson({ hintsAllowed: true }))
    const wrapper = mountPanel()
    await wrapper.get('[data-testid="quiz-hints"]').setValue(true)
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith(11, 5)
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

    expect(api.deleteQuestion).toHaveBeenCalledWith(11, 104, 'question-version')
    expect(wrapper.emitted('updated')?.[0]).toEqual([after])
    expect(wrapper.emitted('deleted')?.[0]).toEqual([current.quizzes[0]!.questions[4], 3])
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

  it('resets state and suppresses late emissions when switching to another lesson mid-mutation', async () => {
    const pendingDelete = deferred<LessonEditor>()
    api.deleteQuestion.mockReturnValueOnce(pendingDelete.promise)
    const wrapper = mountPanel(lesson({ questions: questions(2) }))

    await wrapper.get('button[aria-label="Delete question 1"]').trigger('click')
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([true])

    await wrapper.setProps({ editor: lesson({ questions: questions(1) }, { lessonId: 99 }) })
    expect(wrapper.emitted('saving')?.at(-1)).toEqual([false])

    pendingDelete.resolve(lesson({ questions: questions(1) }))
    await flushPromises()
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
