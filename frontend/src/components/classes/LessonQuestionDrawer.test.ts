import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { editorQuestion } from '@/test/lessonEditorFixtures'
import type { EditorQuestion } from '@/types/adminClasses'

import LessonQuestionDrawer from './LessonQuestionDrawer.vue'

function question(correctText: string, overrides: Partial<EditorQuestion> = {}): EditorQuestion {
  return editorQuestion({
    text: 'Which one?',
    points: 3,
    options: ['A', 'B', 'C'].map((text, index) => ({
      id: index + 1,
      text,
      correct: text === correctText,
      feedback: text === correctText ? null : `That’s not ${text}.`,
    })),
    ...overrides,
  })
}

function mountDrawer(current: EditorQuestion | null) {
  return mount(LessonQuestionDrawer, {
    props: { question: current, busy: false, error: null },
    global: { stubs: { teleport: true } },
  })
}

async function reviewSavedQuestionAndSubmit(wrapper: ReturnType<typeof mountDrawer>, saved: EditorQuestion) {
  await wrapper.setProps({ saved })
  await wrapper.get('form section button').trigger('click')
  await wrapper.setProps({ question: saved, saved: null })
  await wrapper.get('form').trigger('submit')
}

async function removeFirstOptionAndSave(correctText: string) {
  const wrapper = mountDrawer(question(correctText))
  await wrapper.get('button[aria-label="Remove answer 1"]').trigger('click')
  await wrapper.get('form').trigger('submit')
  return wrapper.emitted('save')![0]![0]
}

describe('LessonQuestionDrawer', () => {
  it('starts a new multiple-choice question with four answers to tick (A3.19)', () => {
    const wrapper = mountDrawer(null)

    expect(wrapper.get('h2').text()).toBe('New question')
    expect(wrapper.text()).toContain('Answers · tick the right one')
    expect(wrapper.get('.lesson-answer-row.is-head').text()).toBe('AnswerRight or wrongFeedback')
    expect(wrapper.findAll('[data-testid="answer-row"]')).toHaveLength(4)
    expect(wrapper.findAll('label').map((label) => label.text())).not.toContainEqual(expect.stringMatching(/hint/i))
  })

  it('writes the feedback of each answer, and says which answer is right (A3.19)', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('textarea').setValue('What does 茶 mean?')
    const rows = wrapper.findAll('[data-testid="answer-row"]')
    for (const [index, [answer, feedback]] of [
      ['Tea', 'chá = tea'],
      ['Noodles', 'That’s 面'],
      ['Rice', ' '],
    ].entries()) {
      await rows[index]!.get('input[aria-label^="Answer"]').setValue(answer)
      await rows[index]!.get(`input[aria-label="Feedback for answer ${index + 1}"]`).setValue(feedback)
    }

    // The first answer is ticked to start with: it reads Right answer, the others Wrong.
    expect(rows.map((row) => row.get('.choice [aria-hidden="true"]').text())).toEqual([
      'Right answer',
      'Wrong',
      'Wrong',
      'Wrong',
    ])
    expect(rows[1]!.get('input[type="radio"]').attributes('aria-label')).toBeUndefined()
    expect(rows[1]!.get('.choice').text()).toContain('Answer 2 is the right answer')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.emitted('save')![0]![0]).toMatchObject({
      options: [
        { optionText: 'Tea', correctOption: true, feedback: 'chá = tea' },
        { optionText: 'Noodles', correctOption: false, feedback: 'That’s 面' },
        { optionText: 'Rice', correctOption: false, feedback: null },
      ],
    })
  })

  it('keeps the right answer and the feedback on their option when an option before it is removed', async () => {
    expect(await removeFirstOptionAndSave('B')).toMatchObject({
      points: 3,
      options: [
        { optionText: 'B', correctOption: true, feedback: null },
        { optionText: 'C', correctOption: false, feedback: 'That’s not C.' },
      ],
    })
    expect(await removeFirstOptionAndSave('C')).toMatchObject({
      options: [
        { optionText: 'B', correctOption: false, feedback: 'That’s not B.' },
        { optionText: 'C', correctOption: true, feedback: null },
      ],
    })
  })

  it('requires text for the correct answer and for any answer with feedback', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('textarea').setValue('Which one?')
    const form = wrapper.get('form')
    await wrapper.get('input[aria-label="Answer 2"]').setValue('Distractor')
    await form.trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.get('input[aria-label="Answer 1"]').setValue('Correct')
    await wrapper.get('input[aria-label="Feedback for answer 3"]').setValue('Try again')
    await wrapper.get('input[aria-label="Answer 3"]').setValue('  ')
    await form.trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.get('input[aria-label="Answer 3"]').setValue('Another option')
    await form.trigger('submit')
    expect(wrapper.emitted('save')![0]![0]).toMatchObject({
      options: [
        { optionText: 'Correct', correctOption: true },
        { optionText: 'Distractor', correctOption: false },
        { optionText: 'Another option', correctOption: false, feedback: 'Try again' },
      ],
    })
  })

  it('keeps the hint an older question carries, which the form no longer shows', async () => {
    const wrapper = mountDrawer(question('A', { hint: 'Think of the canteen.', explanation: '食堂 is the canteen.' }))

    expect(wrapper.get('h2').text()).toBe('Edit question')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')![0]![0]).toMatchObject({
      hint: 'Think of the canteen.',
      explanation: '食堂 is the canteen.',
    })
  })

  it('requires the editor to choose a replacement when the correct answer is removed', async () => {
    const wrapper = mountDrawer(question('B'))
    await wrapper.get('button[aria-label="Remove answer 2"]').trigger('click')
    expect(wrapper.find('input[type="radio"]:checked').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.findAll('input[type="radio"]')[1]!.setValue()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')![0]![0]).toMatchObject({
      options: [
        { optionText: 'A', correctOption: false },
        { optionText: 'C', correctOption: true },
      ],
    })
  })

  it.each([
    ['LISTEN_CHOOSE', 'Audio link'],
    ['MATCH_WORD_IMAGE', 'Picture link'],
  ])('asks for the link a %s question needs before it can be saved, as the server does', async (type, label) => {
    const wrapper = mountDrawer(null)
    await wrapper.get('select').setValue(type)
    await wrapper.get('textarea').setValue('Which word do you hear?')
    await wrapper.get('input[aria-label="Answer 1"]').setValue('Tea')
    await wrapper.get('input[aria-label="Answer 2"]').setValue('Water')
    const save = () => wrapper.get('[data-testid="question-save"]')

    const field = wrapper.findAll('.field').find((candidate) => candidate.text().startsWith(label))!
    expect(field.find('.required-mark').exists()).toBe(true)
    expect(field.get('input').attributes('required')).toBeDefined()
    expect(save().attributes('disabled')).toBeDefined()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await field.get('input').setValue('https://example.com/media/1')
    expect(save().attributes('disabled')).toBeUndefined()
  })

  it('keeps the audio and picture drafts separate and submits only the active link', async () => {
    const wrapper = mountDrawer(question('A'))
    const type = wrapper.get('select')
    await type.setValue('LISTEN_CHOOSE')
    await wrapper.get('input[type="url"]').setValue('https://example.com/recording')
    await type.setValue('MATCH_WORD_IMAGE')
    const picture = wrapper.get<HTMLInputElement>('input[type="url"]')
    expect(picture.element.value).toBe('')
    await picture.setValue('https://example.com/picture')
    await wrapper.get('form').trigger('submit')
    const imagePayload = wrapper.emitted('save')![0]![0]
    expect(imagePayload).toMatchObject({ imageUrl: 'https://example.com/picture' })
    expect(imagePayload).not.toHaveProperty('audioUrl')

    await type.setValue('LISTEN_CHOOSE')
    expect(wrapper.get<HTMLInputElement>('input[type="url"]').element.value).toBe('https://example.com/recording')
    await wrapper.get('form').trigger('submit')
    const audioPayload = wrapper.emitted('save')![1]![0]
    expect(audioPayload).toMatchObject({ audioUrl: 'https://example.com/recording' })
    expect(audioPayload).not.toHaveProperty('imageUrl')
  })

  it('asks for the answer of a typed question', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('select').setValue('FILL_BLANK')
    await wrapper.get('textarea').setValue('我___学生。')

    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('input.input').setValue('是')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')![0]![0]).toMatchObject({
      questionType: 'FILL_BLANK',
      questionText: '我___学生。',
      correctAnswerText: '是',
      options: [],
    })
  })

  it.each([false, true])(
    'reviews a saved question type while respecting a local typed answer (edited: %s)',
    async (edited) => {
      const original = question('A', { type: 'FILL_BLANK', correctAnswerText: '是', options: [] })
      const saved = question('B', { text: 'Choose the right character.', revision: 'saved' })
      const wrapper = mountDrawer(original)
      if (edited) await wrapper.get('input[id$="-answer"]').setValue('有')
      await reviewSavedQuestionAndSubmit(wrapper, saved)

      const payload = wrapper.emitted('save')![0]![0]
      expect(payload).toMatchObject({ questionText: saved.text })
      if (edited) expect(payload).toMatchObject({ questionType: 'FILL_BLANK', correctAnswerText: '有', options: [] })
      else
        expect(payload).toMatchObject({
          questionType: 'MULTIPLE_CHOICE',
          options: expect.arrayContaining([{ optionText: 'B', correctOption: true, feedback: null }]),
        })
    },
  )

  it('keeps a locally edited recording when another editor changes the question type', async () => {
    const original = question('A', { type: 'LISTEN_CHOOSE', audioUrl: 'https://example.com/old.mp3' })
    const saved = question('B', { explanation: 'A newer explanation.', revision: 'saved' })
    const wrapper = mountDrawer(original)
    await wrapper.get('input[type="url"]').setValue('https://example.com/new.mp3')
    await reviewSavedQuestionAndSubmit(wrapper, saved)

    expect(wrapper.emitted('save')![0]![0]).toMatchObject({
      questionType: 'LISTEN_CHOOSE',
      audioUrl: 'https://example.com/new.mp3',
      explanation: saved.explanation,
    })
  })

  it('requires at least 2 non-blank options for option-based questions and preserves custom options across TRUE_FALSE switches', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('textarea').setValue('Which word means tea?')
    await wrapper.get('input[aria-label="Answer 1"]').setValue('茶')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeDefined()

    await wrapper.get('input[aria-label="Answer 2"]').setValue('水')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('select').setValue('TRUE_FALSE')
    expect(wrapper.findAll('[data-testid="answer-row"]')).toHaveLength(2)

    await wrapper.get('select').setValue('MULTIPLE_CHOICE')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="Answer 1"]').element.value).toBe('茶')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="Answer 2"]').element.value).toBe('水')
  })
})
