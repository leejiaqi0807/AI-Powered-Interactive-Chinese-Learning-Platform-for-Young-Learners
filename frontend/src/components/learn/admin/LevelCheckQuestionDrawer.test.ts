import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminLearningApi } from '@/api/learn'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import type { LevelCheckQuestionDetail } from '@/types/learn'
import { localizeServerMessage } from '@/utils/serverMessages'

const api = vi.hoisted(() => ({
  question: vi.fn<typeof adminLearningApi.question>(),
  saveQuestion: vi.fn<typeof adminLearningApi.saveQuestion>(),
}))
vi.mock('@/api/learn', () => ({ adminLearningApi: api }))

import LevelCheckQuestionDrawer from './LevelCheckQuestionDrawer.vue'

const question: LevelCheckQuestionDetail = {
  updatedAt: '2026-05-10T08:00:00Z',
  revision: 'first-read',
  id: 1,
  prompt: 'Which means hello?',
  hanzi: null,
  pinyin: null,
  audioText: null,
  skill: 'VOCABULARY',
  difficulty: 'EASY',
  level: 'BEGINNER_1',
  status: 'DRAFT',
  answeredCount: 0,
  correctPercent: null,
  options: [
    { text: '再见', correct: false, explanation: null },
    { text: '你好', correct: true, explanation: null },
    { text: '谢谢', correct: false, explanation: null },
  ],
}

async function mountDrawer(questionId: number | null = 1) {
  const wrapper = mount(LevelCheckQuestionDrawer, {
    props: { questionId },
    global: { stubs: { teleport: true } },
  })
  await flushPromises()
  return wrapper
}

const promptText = (wrapper: VueWrapper) =>
  wrapper.get<HTMLInputElement>('[data-testid="question-prompt"]').element.value

async function savePrompt(wrapper: VueWrapper, prompt: string): Promise<void> {
  await wrapper.get('[data-testid="question-prompt"]').setValue(prompt)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  api.question.mockResolvedValue(question)
  api.saveQuestion.mockResolvedValue(question)
})

describe('LevelCheckQuestionDrawer', () => {
  it('counts another right answer alone as an edit, and the old one ticked again as none', async () => {
    const wrapper = await mountDrawer()
    const options = wrapper.findAll('input[type="radio"]')
    await itemAt(options, 0).setValue()
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await itemAt(options, 1).setValue()
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(api.saveQuestion).not.toHaveBeenCalled()
  })

  it('goes on after its own save whose answer was lost', async () => {
    const wrapper = await mountDrawer()
    api.question.mockResolvedValueOnce({ ...question, prompt: 'First?', revision: 'own' })
    api.saveQuestion
      .mockRejectedValueOnce({ request: {} })
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ ...question, prompt: 'First? Or second?' })
    await savePrompt(wrapper, 'First?')
    await savePrompt(wrapper, 'First? Or second?')
    expect(
      api.saveQuestion.mock.calls.map(([, payload, options]) => [payload.prompt, options?.expectedRevision]),
    ).toEqual([
      ['First?', 'first-read'],
      ['First? Or second?', 'first-read'],
      ['First? Or second?', 'own'],
    ])
    expect(wrapper.emitted('saved')).toHaveLength(1)
  })

  it.each([
    ['a new question', null],
    ['an edited question', 1],
  ])('tells the page on closing that %s may be stored after the answer to its save was lost', async (_, questionId) => {
    api.saveQuestion.mockRejectedValue({ request: {} })
    const wrapper = await mountDrawer(questionId)
    for (const [index, input] of wrapper.findAll('input[aria-label^="Answer"]').entries()) {
      await input.setValue('A' + index)
    }
    await savePrompt(wrapper, 'Which one?')
    expect(api.saveQuestion).toHaveBeenCalledOnce()

    await buttonNamed(wrapper, 'Cancel').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(wrapper.emitted('close')).toEqual([[true]])
  })

  it('keeps a conflict when a stored answer has different internal spacing', async () => {
    const wrapper = await mountDrawer()
    api.saveQuestion.mockRejectedValueOnce({ request: {} }).mockRejectedValueOnce({ response: { status: 409 } })
    api.question.mockResolvedValueOnce({
      ...question,
      revision: 'other',
      options: [{ text: 'See  you', correct: false, explanation: null }, ...question.options.slice(1)],
    })
    await wrapper.get('[data-testid="answer-0"]').setValue('See you')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await savePrompt(wrapper, 'Hello?')
    expect(api.saveQuestion).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('forgets pending saves when the editor discards its changes and reopens the question', async () => {
    const wrapper = await mountDrawer()
    api.saveQuestion.mockRejectedValueOnce({ request: {} }).mockRejectedValue({ response: { status: 409 } })
    api.question
      .mockResolvedValueOnce({ ...question, prompt: 'Other?', revision: 'other' })
      .mockResolvedValueOnce({ ...question, prompt: 'Reopened?', revision: 'reopened' })
      .mockResolvedValueOnce({ ...question, prompt: 'First?', revision: 'other-again' })
    await savePrompt(wrapper, 'First?')
    await savePrompt(wrapper, 'Second?')
    await buttonNamed(wrapper, 'Discard my edits and reopen question').trigger('click')
    await flushPromises()
    expect(promptText(wrapper)).toBe('Reopened?')
    await savePrompt(wrapper, 'Third?')
    expect(api.saveQuestion).toHaveBeenCalledTimes(3)
    expect(api.question).toHaveBeenCalledTimes(3)
  })

  it('loads an existing question when it mounts', async () => {
    const wrapper = await mountDrawer()
    expect(api.question).toHaveBeenCalledWith(1)
    expect(promptText(wrapper)).toBe(question.prompt)
  })

  it('offers Try again instead of an empty form and a Save that does nothing when the question cannot be opened', async () => {
    api.question.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountDrawer()

    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.get('[role="alert"] h3').text()).toBe('The question could not be opened')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeDefined()

    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.question).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(promptText(wrapper)).toBe(question.prompt)
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledOnce()
  })

  it('names no status while the question loads or after it could not be opened, then the status it has', async () => {
    const opening = deferred<LevelCheckQuestionDetail>()
    api.question.mockReturnValueOnce(opening.promise).mockResolvedValueOnce({ ...question, status: 'PUBLISHED' })
    const wrapper = await mountDrawer()
    expect(wrapper.find('.overlay-subtitle').exists()).toBe(false)

    opening.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.find('.overlay-subtitle').exists()).toBe(false)

    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('.overlay-subtitle').text()).toBe('Level check · Published · new learners get your changes')
  })

  it('starts a new question as a draft and names its levels as HSK levels', async () => {
    const wrapper = await mountDrawer(null)

    expect(api.question).not.toHaveBeenCalled()
    expect(wrapper.get('.overlay-subtitle').text()).toBe('Level check · saved as a draft until you publish it')
    const levels = wrapper.findAll<HTMLOptionElement>('select[id$="-level"] option')
    expect(levels.map((option) => [option.element.value, option.text()])).toEqual([
      ['BEGINNER_1', 'HSK 1'],
      ['BEGINNER_2', 'HSK 2'],
      ['ELEMENTARY', 'HSK 3'],
      ['INTERMEDIATE', 'HSK 4'],
    ])
    expect(wrapper.get<HTMLSelectElement>('select[id$="-status"]').element.value).toBe('DRAFT')
  })

  it('keeps the selected answer when an earlier option is removed', async () => {
    const wrapper = await mountDrawer()
    await wrapper.get('[aria-label="Remove answer 1"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        options: [
          { text: '你好', correct: true, explanation: null },
          { text: '谢谢', correct: false, explanation: null },
        ],
      }),
      { expectedRevision: 'first-read' },
    )
  })

  it('keeps the editor draft visible when another editor has changed the question', async () => {
    const message = 'This question changed. Reopen it before saving your edits.'
    api.saveQuestion.mockRejectedValueOnce(apiStatusError(409, message))
    const wrapper = await mountDrawer()
    await savePrompt(wrapper, 'My unsaved wording')
    expect(wrapper.get('[role="alert"]').text()).toBe(message)
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(localizeServerMessage(message, 'ms'))
    expect(promptText(wrapper)).toBe('My unsaved wording')
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(api.saveQuestion).toHaveBeenCalledWith(
      question.id,
      expect.objectContaining({ prompt: 'My unsaved wording' }),
      { expectedRevision: 'first-read' },
    )
  })

  it('blocks stale writes and keeps the draft until the saved question can be reopened', async () => {
    api.saveQuestion.mockRejectedValueOnce({ response: { status: 409 } })
    const wrapper = await mountDrawer()
    await savePrompt(wrapper, 'My edit')
    expect(wrapper.get('[data-testid="question-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledOnce()
    api.question.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      ...question,
      revision: 'second-read',
      prompt: 'Saved edit',
    })
    const reopen = () => buttonNamed(wrapper, 'Discard my edits and reopen question').trigger('click')
    await reopen()
    await flushPromises()
    expect(promptText(wrapper)).toBe('My edit')
    expect(wrapper.get('[role="alert"]').text()).toContain('could not be opened')
    await reopen()
    await flushPromises()
    expect(promptText(wrapper)).toBe('Saved edit')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenLastCalledWith(1, expect.anything(), { expectedRevision: 'second-read' })
  })

  it('requires a new selection after the right answer is removed', async () => {
    const wrapper = await mountDrawer()
    await wrapper.get('[aria-label="Remove answer 2"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toBe('Tick exactly one right answer.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('请只勾选一个正确答案。')
    await wrapper.get('input[type="radio"]').setValue()
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledOnce()
  })

  it('asks for the question before saving a prompt made of invisible controls', async () => {
    const wrapper = await mountDrawer()
    await wrapper.get('[data-testid="question-prompt"]').setValue('\u200B　\u2060')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="question-prompt"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="alert"]').text()).toBe('Write the question first.')
  })

  it('keeps the question open until a repeated answer has different visible text', async () => {
    const wrapper = await mountDrawer()
    const otherAnswer = wrapper.get('[data-testid="answer-0"]')
    await otherAnswer.setValue('  你好  ')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toBe('The answers of a question must all be different.')
    const duplicate = wrapper.get('[data-testid="answer-1"]')
    const alertId = wrapper.get('.overlay-footer [role="alert"]').attributes('id')
    expect(alertId).toBeTruthy()
    expect(duplicate.attributes('aria-invalid')).toBe('true')
    expect(duplicate.attributes('aria-errormessage')).toBe(alertId)
    expect(api.saveQuestion).not.toHaveBeenCalled()

    await otherAnswer.setValue('\u200b')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toBe('Every answer needs text.')

    await otherAnswer.setValue('ma\u0304')
    await duplicate.setValue('mā')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toBe('The answers of a question must all be different.')
    expect(api.saveQuestion).not.toHaveBeenCalled()

    await otherAnswer.setValue('mǎ')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledOnce()
  })

  it('submits only once while a save is pending', async () => {
    const saved = deferred<LevelCheckQuestionDetail>()
    api.saveQuestion.mockReturnValue(saved.promise)
    const wrapper = await mountDrawer()
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledOnce()
    saved.resolve(question)
    await flushPromises()
  })

  it('requires read-aloud text for a published listening question but allows a draft', async () => {
    api.question.mockResolvedValue({ ...question, skill: 'LISTENING', status: 'PUBLISHED' })
    const wrapper = await mountDrawer()
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toBe('Every listening question needs the Chinese that is read aloud.')
    await wrapper.get('input[id$="-audio"]').setValue('\u200B\u2060')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).not.toHaveBeenCalled()
    expect(wrapper.get('input[id$="-audio"]').attributes('aria-invalid')).toBe('true')
    await wrapper.get('select[id$="-status"]').setValue('DRAFT')
    await wrapper.get('form').trigger('submit')
    expect(api.saveQuestion).toHaveBeenCalledOnce()
  })

  it.each(['ms', 'zh-CN'] as const)('words its own check in %s as the same rule of the server', async (locale) => {
    const english = 'Every listening question needs the Chinese that is read aloud.'
    const translated = localizeServerMessage(english, locale)
    expect(translated).not.toBe(english)
    api.question.mockResolvedValue({ ...question, skill: 'LISTENING', status: 'PUBLISHED' })
    i18n.global.locale.value = locale
    const wrapper = await mountDrawer()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toBe(translated)
  })
})
