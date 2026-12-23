import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'

import { setAccessToken } from '@/api/http'
import { i18n } from '@/plugins/i18n'
import { buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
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
    quiz: quiz === null ? null : { id: 3, hintsAllowed: false, questionsLocked: false, questions: [], ...quiz },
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
    generator.draft.mockResolvedValueOnce(draft(3))
    await flushPromises()
    const panel = draftPanel(wrapper)
    await panel.get('[data-testid="quiz-draft-topic"]').setValue('Food')
    await panel.get('[data-testid="quiz-draft-count"]').setValue(3)
    await panel.get('form').trigger('submit')
    await flushPromises()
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
