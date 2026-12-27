import { DOMWrapper, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { buttonNamed } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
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

async function removeFirstOptionAndSave(correctText: string) {
  const wrapper = mountDrawer(question(correctText))
  await wrapper.get('button[aria-label="Remove answer 1"]').trigger('click')
  await wrapper.get('form').trigger('submit')
  return wrapper.emitted('save')?.[0]?.[0]
}

describe('LessonQuestionDrawer', () => {
  it('starts a new multiple-choice question with four answers to tick (A3.19)', () => {
    const wrapper = mountDrawer(null)

    expect(wrapper.get('h2').text()).toBe('New question')
    expect(wrapper.text()).toContain('Answers · tick the right one')
    expect(wrapper.get('.lesson-answer-row.is-head').text()).toBe('AnswerRight or wrongFeedback')
    expect(wrapper.findAll('[data-testid="answer-row"]')).toHaveLength(4)
    expect(wrapper.findAll('label').map((label) => label.text())).toContain('Hint (optional)')
  })

  it('keeps focus on Add until the last answer replaces it, then focuses the new answer', async () => {
    const instance = mount(LessonQuestionDrawer, { props: { question: null, busy: false, error: null } })
    const panel = new DOMWrapper(document.body)
    await instance.vm.$nextTick()
    const add = buttonNamed(panel, 'Add answer')
    add.element.focus()
    await add.trigger('click')
    expect(document.activeElement).toBe(add.element)
    await add.trigger('click')
    expect(add.element.isConnected).toBe(false)
    expect(document.activeElement).toBe(panel.get('textarea[aria-label="Answer 6"]').element)
  })

  it('says which word orders of a sentence count as right', async () => {
    const wrapper = mountDrawer(editorQuestion({ type: 'REARRANGE_SENTENCE', correctAnswerText: '我九点起床' }))
    const answer = wrapper.get<HTMLInputElement>('input[id$="-answer"]')

    expect(answer.element.value).toBe('我九点起床')
    expect(wrapper.get(`[id="${answer.attributes('aria-describedby')}"]`).text()).toContain('九点我起床 for 我九点起床')
    await wrapper.get('select').setValue('FILL_BLANK')
    expect(wrapper.text()).not.toContain('The word order you enter')
  })

  it('writes the feedback of each answer, and says which answer is right (A3.19)', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('textarea').setValue('What does 茶 mean?')
    const rows = wrapper.findAll('[data-testid="answer-row"]')
    for (const [index, [answer, feedback]] of [
      ['Tea', ''],
      ['Noodles', 'That’s 面'],
      ['Rice', ' '],
    ].entries()) {
      await itemAt(rows, index).get('textarea[aria-label^="Answer"]').setValue(answer)
      await itemAt(rows, index)
        .get(`input[aria-label="Feedback for answer ${index + 1}"]`)
        .setValue(feedback)
    }

    // Feedback is shown after a wrong pick only, so the right answer has none to write.
    const feedbackField = (row: number) =>
      itemAt(rows, row).get<HTMLInputElement>('input[aria-label^="Feedback"]').element
    expect(feedbackField(0).disabled).toBe(true)
    expect(feedbackField(0).placeholder).toBe('Use the explanation below')
    expect(feedbackField(1).disabled).toBe(false)
    // The first answer is ticked to start with: it reads Right answer, the others Wrong.
    expect(rows.map((row) => row.get('.choice [aria-hidden="true"]').text())).toEqual([
      'Right answer',
      'Wrong',
      'Wrong',
      'Wrong',
    ])
    expect(itemAt(rows, 1).get('input[type="radio"]').attributes('aria-label')).toBeUndefined()
    expect(itemAt(rows, 1).get('.choice').text()).toContain('Answer 2 is the right answer')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({
      options: [
        { optionText: 'Tea', correctOption: true, feedback: null },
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

  it('shows and keeps the second line of an answer', async () => {
    const wrapper = mountDrawer(question('B'))
    // Queried again after a change: the Teleport stub renders the drawer's content anew.
    const answer = () => wrapper.get('textarea[aria-label="Answer 1"]')
    expect(answer().attributes('rows')).toBe('1')
    await answer().setValue('你好\nnǐ hǎo')
    expect(answer().attributes('rows')).toBe('2')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ options: [{ optionText: '你好\nnǐ hǎo' }, {}, {}] })
  })

  it('requires text for the correct answer and for any answer with feedback', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('textarea').setValue('Which one?')
    const form = wrapper.get('form')
    await wrapper.get('textarea[aria-label="Answer 2"]').setValue('Distractor')
    await form.trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.get('textarea[aria-label="Answer 1"]').setValue('Correct')
    await wrapper.get('input[aria-label="Feedback for answer 3"]').setValue('Try again')
    await wrapper.get('textarea[aria-label="Answer 3"]').setValue('  ')
    await form.trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.get('textarea[aria-label="Answer 3"]').setValue('Another option')
    await form.trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({
      options: [
        { optionText: 'Correct', correctOption: true },
        { optionText: 'Distractor', correctOption: false },
        { optionText: 'Another option', correctOption: false, feedback: 'Try again' },
      ],
    })
  })

  it('marks duplicate or invisible labels without counting the unused rows, and preserves distinct tones', async () => {
    const instance = mount(LessonQuestionDrawer, { props: { question: null, busy: false, error: null } })
    const wrapper = new DOMWrapper(document.body)
    await wrapper.get('textarea').setValue('Which one?')
    await wrapper.get('textarea[aria-label="Answer 1"]').setValue('ma\u0304')
    const duplicate = wrapper.get<HTMLTextAreaElement>('textarea[aria-label="Answer 3"]')
    duplicate.element.focus()
    await duplicate.setValue(' mā ')
    expect(document.activeElement).toBe(duplicate.element)
    await wrapper.get('form').trigger('submit')
    expect(instance.emitted('save')).toBeUndefined()
    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toBe('The answers of a question must all be different.')
    expect(duplicate.attributes('aria-invalid')).toBe('true')
    expect(duplicate.attributes('aria-describedby')).toBe(alert.attributes('id'))
    i18n.global.locale.value = 'zh-CN'
    await instance.vm.$nextTick()
    expect(alert.text()).toBe('同一道题的答案不能重复。')
    await duplicate.setValue('\u200b')
    expect(wrapper.get('[role="alert"]').text()).toBe('每个答案都需要文字。')
    await duplicate.setValue('mǎ')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(duplicate.attributes('aria-invalid')).toBeUndefined()
    await wrapper.get('form').trigger('submit')
    expect(instance.emitted('save')).toHaveLength(1)
  })

  it('requires visible question and answer text before sending a typed question', async () => {
    const wrapper = mountDrawer(editorQuestion({ type: 'FILL_BLANK', correctAnswerText: '对' }))
    const save = () => wrapper.get('[data-testid="question-save"]')
    await wrapper.get('textarea').setValue('\u200B　\u2060')
    expect(save().attributes('disabled')).toBeDefined()
    await wrapper.get('textarea').setValue('Which one?')
    await wrapper.get('input[id$="-answer"]').setValue('\u200B　\u2060')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()
    await wrapper.get('input[id$="-answer"]').setValue('  nǐ hǎo  ')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ correctAnswerText: 'nǐ hǎo' })
  })

  it('shows the hint a question carries, so it can follow a change of the question or go', async () => {
    const wrapper = mountDrawer(question('A', { hint: 'Think of the canteen.', explanation: '食堂 is the canteen.' }))

    expect(wrapper.get('h2').text()).toBe('Edit question')
    const hint = wrapper.get<HTMLTextAreaElement>('textarea[id$="-hint"]')
    expect(hint.element.value).toBe('Think of the canteen.')
    await hint.setValue(' You borrow books there. ')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({
      hint: 'You borrow books there.',
      explanation: '食堂 is the canteen.',
    })
    await hint.setValue(' ')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[1]?.[0]).toMatchObject({ hint: null })
  })

  it('requires the editor to choose a replacement when the correct answer is removed', async () => {
    const wrapper = mountDrawer(question('B'))
    await wrapper.get('button[aria-label="Remove answer 2"]').trigger('click')
    expect(wrapper.find('input[type="radio"]:checked').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await itemAt(wrapper.findAll('input[type="radio"]'), 1).setValue()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({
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
    await wrapper.get('textarea[aria-label="Answer 1"]').setValue('Tea')
    await wrapper.get('textarea[aria-label="Answer 2"]').setValue('Water')
    const save = () => wrapper.get('[data-testid="question-save"]')

    const field = wrapper.findAll('.field').find((candidate) => candidate.text().startsWith(label))
    if (!field) throw new Error(`No field labelled ${label}`)
    expect(field.find('.required-mark').exists()).toBe(true)
    expect(field.get('input').attributes('required')).toBeDefined()
    expect(save().attributes('disabled')).toBeDefined()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()

    await field.get('input').setValue('https://example.com/media/1')
    expect(save().attributes('disabled')).toBeUndefined()
  })

  it.each([
    ['LISTEN_CHOOSE', 'Audio', 'https://login:pass@example.com/file'],
    ['MATCH_WORD_IMAGE', 'Picture', 'file:///example.png'],
  ])('explains an invalid %s link without sending it to the server', async (type, medium, value) => {
    const instance = mount(LessonQuestionDrawer, { props: { question: question('A'), busy: false, error: null } })
    const wrapper = new DOMWrapper(document.body)
    await wrapper.get('select').setValue(type)
    const input = wrapper.get('input[type="url"]')
    await input.setValue(value)
    await wrapper.get('form').trigger('submit')
    expect(instance.emitted('save')).toBeUndefined()
    expect(input.attributes('aria-invalid')).toBe('true')
    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toContain(medium + ' link must be a full')
    expect(input.attributes('aria-describedby')).toBe(alert.attributes('id'))
    i18n.global.locale.value = 'zh-CN'
    await instance.vm.$nextTick()
    expect(alert.text()).toContain('不能包含用户名或密码')
    await input.setValue('https://example.com/file')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(instance.emitted('save')).toHaveLength(1)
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
    const imagePayload = wrapper.emitted('save')?.[0]?.[0]
    expect(imagePayload).toMatchObject({ imageUrl: 'https://example.com/picture' })
    expect(imagePayload).not.toHaveProperty('audioUrl')

    await type.setValue('LISTEN_CHOOSE')
    expect(wrapper.get<HTMLInputElement>('input[type="url"]').element.value).toBe('https://example.com/recording')
    await wrapper.get('form').trigger('submit')
    const audioPayload = wrapper.emitted('save')?.[1]?.[0]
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
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({
      questionType: 'FILL_BLANK',
      questionText: '我___学生。',
      correctAnswerText: '是',
      options: [],
    })
  })

  it('needs 2 answers with text before a question to choose from can be saved', async () => {
    const wrapper = mountDrawer(null)
    await wrapper.get('textarea').setValue('Which word means tea?')
    await wrapper.get('textarea[aria-label="Answer 1"]').setValue('茶')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeDefined()

    await wrapper.get('textarea[aria-label="Answer 2"]').setValue('水')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps the typed answers while the type is switched to True or false and back', async () => {
    const wrapper = mountDrawer(null)
    const answers = () =>
      wrapper.findAll<HTMLTextAreaElement>('textarea[aria-label^="Answer"]').map((answer) => answer.element.value)
    await wrapper.get('textarea[aria-label="Answer 1"]').setValue('茶')
    await wrapper.get('textarea[aria-label="Answer 2"]').setValue('水')

    await wrapper.get('select').setValue('TRUE_FALSE')
    expect(answers()).toEqual(['True', 'False'])

    await wrapper.get('select').setValue('MULTIPLE_CHOICE')
    expect(answers()).toEqual(['茶', '水', '', ''])
  })
})
