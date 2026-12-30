import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminLearningApi } from '@/api/learn'
import { i18n } from '@/plugins/i18n'
import { buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { adminPracticeItem, tracingSet } from '@/test/learnFixtures'
import type { AdminPracticeSetDetail, PracticeType } from '@/types/learn'
import { localizeServerMessage } from '@/utils/serverMessages'

import PracticeSetEditor from './PracticeSetEditor.vue'

const saveSet = vi.fn<typeof adminLearningApi.savePracticeSet>()
const MISMATCH = 'Give the strokes of each character, adding up to the total.'

/** A stored set of a type that has no strokes. */
function storedSet(type: Exclude<PracticeType, 'TRACING'>, items: AdminPracticeSetDetail['items']) {
  return tracingSet({ type, items, strokeCount: null, characterStrokes: null })
}

function mountEditor(existing: AdminPracticeSetDetail | null = null) {
  return mount(PracticeSetEditor, { props: { existing, saveSet }, global: { stubs: { teleport: true } } })
}

/** A new tracing set: its title, the characters to write, their strokes in all and, if given, those of each. */
async function newTracingSet(characters: string, strokes: string, ofEach: readonly string[] = []) {
  const wrapper = mountEditor()
  await wrapper.get('[data-testid="editor-type"]').setValue('TRACING')
  await wrapper.get('[data-testid="editor-title"]').setValue('Write it')
  await wrapper.get('input[id$="-chars"]').setValue(characters)
  await wrapper.get('input[id$="-strokes"]').setValue(strokes)
  for (const [index, count] of ofEach.entries()) await itemAt(strokeFields(wrapper), index).setValue(count)
  return wrapper
}

function strokeFields(wrapper: Pick<ReturnType<typeof mountEditor>, 'findAll'>) {
  return wrapper.findAll<HTMLInputElement>('[data-testid="editor-character-strokes"]')
}

/** What the last save sent. */
function payload() {
  return saveSet.mock.lastCall![2]
}

beforeEach(() => {
  saveSet.mockResolvedValue(tracingSet())
})

describe('PracticeSetEditor', () => {
  it('connects a missing title to its field and clears the message when the title is supplied', async () => {
    const wrapper = mountEditor()
    await wrapper.get('form').trigger('submit')
    const title = wrapper.get('[data-testid="editor-title"]')
    const titleAlertId = wrapper.get('[role="alert"]').attributes('id')
    expect(titleAlertId).toBeTruthy()
    expect(title.attributes('aria-invalid')).toBe('true')
    expect(title.attributes('aria-describedby')).toBe(titleAlertId)
    await title.setValue('\u200B　\u2060')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[data-testid="editor-title"]').attributes('aria-invalid')).toBe('true')
    await wrapper.get('[data-testid="editor-title"]').setValue('At the library')
    await flushPromises()
    expect(wrapper.get('[data-testid="editor-title"]').attributes('aria-invalid')).toBe('false')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('asks for the strokes of each character of a word, which must add up to the total once left', async () => {
    const wrapper = await newTracingSet('你好', '13', ['7', '5'])

    expect(strokeFields(wrapper).map((field) => field.attributes('aria-label'))).toEqual([
      'Strokes of 你',
      'Strokes of 好',
    ])
    // Nothing is said while the numbers are being typed.
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    await strokeFields(wrapper)[1]!.trigger('blur')
    expect(wrapper.get('[role="alert"]').text()).toBe(MISMATCH)
    expect(strokeFields(wrapper)[1]!.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-testid="editor-save"]').attributes('disabled')).toBeDefined()

    await strokeFields(wrapper)[1]!.setValue('6')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="editor-save"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveSet).toHaveBeenCalledWith(
      'TRACING',
      null,
      expect.objectContaining({
        title: 'Write it',
        strokeCount: 13,
        characterStrokes: [7, 6],
        items: [expect.objectContaining({ hanzi: '你好' })],
      }),
    )
    // The server works out the XP.
    expect(payload()).not.toHaveProperty('xpReward')
  })

  it('checks the strokes of each character against a changed total, and when a save is tried', async () => {
    const wrapper = await newTracingSet('你好', '13', ['7', '6'])

    await wrapper.get('input[id$="-strokes"]').setValue('12')
    await wrapper.get('input[id$="-strokes"]').trigger('blur')
    expect(wrapper.get('[role="alert"]').text()).toBe(MISMATCH)

    // Only some of them given: all of them or none.
    await wrapper.get('input[id$="-strokes"]').setValue('13')
    await strokeFields(wrapper)[1]!.setValue('')
    await wrapper.get('form').trigger('submit')
    expect(saveSet).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toBe(MISMATCH)
  })

  it('says, as the server does, that each character of a word has 1 to 60 strokes', async () => {
    const wrapper = await newTracingSet('你好', '13', ['0', '13'])
    await strokeFields(wrapper)[0]!.trigger('blur')
    expect(wrapper.get('[role="alert"]').text()).toBe('Each character needs 1 to 60 strokes.')

    const tooFewInAll = await newTracingSet('你好', '1')
    expect(tooFewInAll.get('input[id$="-strokes"]').attributes('min')).toBe('2')
    expect(tooFewInAll.get('input[id$="-strokes"]').attributes('max')).toBe('120')
    await tooFewInAll.get('input[id$="-strokes"]').trigger('blur')
    expect(tooFewInAll.get('[role="alert"]').text()).toBe('Each character needs 1 to 60 strokes.')
  })

  it('shows on the strokes field that a single character cannot have so many', async () => {
    const wrapper = await newTracingSet('好', '61')
    expect(wrapper.get('input[id$="-strokes"]').attributes('max')).toBe('60')
    await wrapper.get('input[id$="-strokes"]').trigger('blur')

    const strokes = wrapper.get('input[id$="-strokes"]')
    const alert = wrapper.get('[role="alert"]')
    const alertId = alert.attributes('id')
    expect(alertId).toBeTruthy()
    expect(alert.text()).toBe('Strokes must be between 1 and 60.')
    expect(strokes.attributes('aria-invalid')).toBe('true')
    expect(strokes.attributes('aria-describedby')).toBe(alertId)
    expect(wrapper.get('[data-testid="editor-save"]').attributes('disabled')).toBeDefined()
  })

  it('updates the stroke bounds and retains counts only for characters still in place', async () => {
    mount(PracticeSetEditor, { props: { existing: tracingSet(), saveSet } })
    await flushPromises()
    const wrapper = new DOMWrapper(document.body)
    const total = wrapper.get('input[id$="-strokes"]')
    const characters = wrapper.get<HTMLInputElement>('input[id$="-chars"]')
    characters.element.focus()
    await characters.setValue('你们好')
    expect(document.activeElement).toBe(characters.element)
    expect(total.attributes('min')).toBe('3')
    expect(total.attributes('max')).toBe('180')
    expect(strokeFields(wrapper).map((field) => field.element.value)).toEqual(['7', '', ''])
    await total.setValue('181')
    await total.trigger('blur')
    expect(wrapper.get('[role="alert"]').text()).toBe('Each character needs 1 to 60 strokes.')
    await characters.setValue('你')
    expect(total.attributes('min')).toBe('1')
    expect(total.attributes('max')).toBe('60')
    expect(strokeFields(wrapper)).toHaveLength(0)
    await total.setValue('7')
    await wrapper.get('form').trigger('submit')
    expect(payload()).toMatchObject({ strokeCount: 7, characterStrokes: [] })
  })

  it('counts ten visible Unicode characters, including supplementary Han characters separated by spaces', async () => {
    const ten = Array(10).fill('𠀀').join(' ')
    const wrapper = await newTracingSet(`${ten}一`, '10')
    expect(wrapper.get('[role="alert"]').text()).toBe('A tracing set has at most 10 characters.')
    await wrapper.get('form').trigger('submit')
    expect(saveSet).not.toHaveBeenCalled()

    const field = wrapper.get<HTMLInputElement>('input[id$="-chars"]')
    expect(field.element.maxLength).toBeGreaterThanOrEqual(ten.length)
    await field.setValue(ten)
    expect(strokeFields(wrapper)).toHaveLength(10)
    await wrapper.get('form').trigger('submit')
    expect(saveSet).toHaveBeenCalledWith(
      'TRACING',
      null,
      expect.objectContaining({
        items: [expect.objectContaining({ hanzi: ten })],
      }),
    )
  })

  it('saves a word without the strokes of each character, and a single character without asking for them', async () => {
    const word = await newTracingSet('你好', '13')
    await word.get('form').trigger('submit')
    await flushPromises()
    expect(payload()).toEqual(expect.objectContaining({ strokeCount: 13, characterStrokes: [] }))

    const single = await newTracingSet('好', '6')
    expect(strokeFields(single)).toHaveLength(0)
    await single.get('form').trigger('submit')
    await flushPromises()
    expect(payload()).toEqual(expect.objectContaining({ strokeCount: 6, characterStrokes: [] }))
  })

  it('starts an edited tracing set from its strokes and shows the XP the server gave it', async () => {
    const wrapper = mountEditor(tracingSet())

    expect(strokeFields(wrapper).map((field) => field.element.value)).toEqual(['7', '6'])
    expect(wrapper.text()).toContain('+10 XP the first time a learner gets every item right.')

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveSet).toHaveBeenCalledWith(
      'TRACING',
      2,
      expect.objectContaining({ stage: 'GUIDED', strokeCount: 13, characterStrokes: [7, 6] }),
    )
  })

  it('lets a new tracing set, and no other type, keep the faint character back until a hint', async () => {
    const wrapper = await newTracingSet('好', '6')
    const faint = wrapper.get<HTMLSelectElement>('[data-testid="editor-faint"]')
    expect(Array.from(faint.element.options, (option) => option.text)).toEqual(['From the start', 'After a hint'])
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(payload().stage).toBe('GUIDED')

    await faint.setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(payload().stage).toBe('INDEPENDENT')

    expect(mountEditor().find('[data-testid="editor-faint"]').exists()).toBe(false)
  })

  it.each([
    ['GUIDED', 'From the start', 'INDEPENDENT'],
    ['SCAFFOLDED', 'From the start', 'INDEPENDENT'],
    [null, 'From the start', 'INDEPENDENT'],
    ['INDEPENDENT', 'After a hint', 'GUIDED'],
  ] as const)(
    'shows a stored %s set as "%s" and changes its stage only by that choice',
    async (stage, shown, other) => {
      const wrapper = mountEditor(tracingSet({ stage }))
      const faint = wrapper.get<HTMLSelectElement>('[data-testid="editor-faint"]')
      expect(faint.element.selectedOptions[0]!.text).toBe(shown)
      await wrapper.get('[data-testid="editor-title"]').setValue('Updated')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(payload().stage).toBe(stage)

      await faint.setValue(stage !== 'INDEPENDENT')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(payload().stage).toBe(other)
    },
  )

  it('asks before a changed choice of the faint character is dropped', async () => {
    const wrapper = mountEditor(tracingSet())
    await wrapper.get('[data-testid="editor-faint"]').setValue(true)
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    const untouched = mountEditor(tracingSet({ stage: 'INDEPENDENT' }))
    await buttonNamed(untouched, 'Cancel').trigger('click')
    expect(untouched.emitted('close')).toHaveLength(1)
  })

  it('keeps a missing level on an existing activity when only the title is edited', async () => {
    const wrapper = mountEditor(tracingSet({ hskLevel: null }))
    const level = wrapper.get<HTMLSelectElement>('select[id$="-level"]')
    expect(level.element.selectedOptions[0]?.text).toBe('Not set')
    await wrapper.get('[data-testid="editor-title"]').setValue('Updated')
    await wrapper.get('form').trigger('submit')
    expect(payload().hskLevel).toBeNull()
  })

  it('names no XP for a new set: the server works it out when the set is saved', () => {
    const wrapper = mountEditor()

    expect(wrapper.text()).not.toContain('XP')
  })

  it('says what a first review of the cards earns, as long as their level and number are the stored ones', async () => {
    const wrapper = mountEditor(storedSet('FLASHCARDS', [adminPracticeItem({ hanzi: '你好', meaning: 'hello' })]))

    expect(wrapper.text()).toContain('+10 XP when a learner first finishes reviewing the cards.')
    // The server works the XP out again from the level and the number of cards.
    await wrapper.get('select[id$="-level"]').setValue(2)
    expect(wrapper.text()).not.toContain('XP')
    await wrapper.get('select[id$="-level"]').setValue(1)
    expect(wrapper.text()).toContain('+10 XP')
    await buttonNamed(wrapper, 'Add card').trigger('click')
    expect(wrapper.text()).not.toContain('XP')
  })

  it.each([
    [
      'FLASHCARDS',
      [
        ['茶', '', 'tea', ''],
        ['水', '', '', ''],
      ],
      'Every card needs Chinese and a meaning.',
    ],
    [
      'MATCHING',
      [
        ['茶', '', 'tea', ''],
        ['水', '', 'Tea!', ''],
      ],
      'Each pair needs a different meaning.',
    ],
    [
      'DRAG_DROP',
      [
        ['我 喝 茶', '', 'I drink tea', ''],
        ['茶 \u200B', '', 'tea', ''],
      ],
      'Every sentence needs at least 2 tiles and a meaning.',
    ],
    [
      'DRAG_DROP',
      [
        ['我 喝 茶', '', 'I drink tea', ''],
        ['水', '', 'water', ''],
      ],
      'Every sentence needs at least 2 tiles and a meaning.',
    ],
    [
      'DRAG_DROP',
      [
        ['我 喝 茶', '', 'I drink tea', ''],
        ['我 喝 水', '', '\u200B！？', ''],
      ],
      'Every sentence needs at least 2 tiles and a meaning.',
    ],
    [
      'TYPING',
      [
        ['茶', 'chá', 'tea', '查 察'],
        ['水', 'shuǐ', '\u200B！？', '睡 税'],
      ],
      'Every word needs Chinese, pinyin and a meaning.',
    ],
    [
      'TYPING',
      [
        ['茶', 'chá', 'tea', '查 察'],
        ['水', 'shuǐ', 'water', '睡 水'],
      ],
      'Every word needs at least 2 look-alike words that are not the answer.',
    ],
    [
      'TYPING',
      [
        // Full-width letters are letters for the server too.
        ['茶', 'ｃｈá', 'tea', '查 察'],
        ['水', '水', 'water', '睡 税'],
      ],
      'Write the pinyin in letters, for example xièxie.',
    ],
  ] as const)('shows which %s item the server would refuse', async (type, rows, message) => {
    const items = rows.map(([hanzi, pinyin, meaning, distractors]) =>
      adminPracticeItem({ hanzi, pinyin, meaning, distractors }),
    )
    const wrapper = mountEditor(storedSet(type, items))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveSet).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toBe(message)
    const refused = wrapper.findAll('[data-testid="editor-item"] [aria-invalid="true"]')
    expect(refused).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="editor-item"]')[1]!.element.contains(refused[0]!.element)).toBe(true)
    expect(refused[0]!.attributes('aria-errormessage')).toBe(wrapper.get('[role="alert"]').attributes('id'))
  })

  it('accepts a textbook pinyin vowel with a combining tone and preserves its spelling', async () => {
    const pinyin = 'ɑ\u0304'
    const item = adminPracticeItem({ hanzi: '啊', pinyin: 'a', meaning: 'ah', distractors: '阿 呵' })
    const wrapper = mountEditor(storedSet('TYPING', [item]))

    await wrapper.get('input[aria-label="Pinyin, item 1"]').setValue(pinyin)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveSet).toHaveBeenCalledOnce()
    expect(payload().items[0]?.pinyin).toBe(pinyin)
  })

  it('keeps tracing content until a type switch is confirmed and then clears only the items', async () => {
    const wrapper = await newTracingSet('好', '61')
    await wrapper.get('[data-testid="editor-faint"]').setValue(true)
    await wrapper.get('input[id$="-strokes"]').trigger('blur')
    const type = wrapper.get('[data-testid="editor-type"]')
    await type.setValue('LISTENING')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="editor-type"]').element.value).toBe('TRACING')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('input[id$="-strokes"]').element.value).toBe('61')
    expect(wrapper.get<HTMLInputElement>('input[id$="-chars"]').element.value).toBe('好')
    await type.setValue('LISTENING')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('Write it')
    expect(wrapper.get('[data-testid="editor-save"]').attributes('disabled')).toBeUndefined()
    await type.setValue('TRACING')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="editor-faint"]').element.selectedOptions[0]!.text).toBe(
      'From the start',
    )
    expect(wrapper.get<HTMLInputElement>('input[id$="-strokes"]').element.value).toBe('')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('edits a private copy of listening choices and shifts the right answer after deletion', async () => {
    const item = adminPracticeItem({
      audioText: '四',
      correctIndex: 2,
      options: ['一', '二', '三'].map((text) => ({ text, pinyin: null })),
    })
    const wrapper = mountEditor(storedSet('LISTENING', [item]))
    await wrapper.get('[aria-label="Remove answer 1"]').trigger('click')
    await wrapper.get('[aria-label="Answer 2"]').setValue('四')
    await wrapper.get('form').trigger('submit')
    expect(payload().items[0]).toMatchObject({ correctIndex: 1, options: [{ text: '二' }, { text: '四' }] })
    expect(item.options.map((option) => option.text)).toEqual(['一', '二', '三'])
    expect(item.correctIndex).toBe(2)
  })

  it('flags a listening choice that would grade the same, keeps tones and rewords the error without saving', async () => {
    mount(PracticeSetEditor, { props: { existing: null, saveSet } })
    const wrapper = new DOMWrapper(document.body)
    await wrapper.get('[data-testid="editor-type"]').setValue('LISTENING')
    await wrapper.get('[data-testid="editor-title"]').setValue('Tones')
    const form = wrapper.get('form')
    await form.trigger('submit')
    expect(saveSet).not.toHaveBeenCalled()
    expect(wrapper.get('input.cjk-text').attributes('aria-invalid')).toBe('true')
    await wrapper.get('input.cjk-text').setValue('\u200B\u2060')
    await form.trigger('submit')
    expect(wrapper.get('input.cjk-text').attributes('aria-invalid')).toBe('true')
    await wrapper.get('input.cjk-text').setValue('马')
    await wrapper.get('[aria-label="Answer 1"]').setValue('mǎ')
    const other = wrapper.get('[aria-label="Answer 2"]')
    await other.setValue('Ｍ Ǎ！')
    await form.trigger('submit')
    const duplicate = 'The answers of a question must all be different.'
    expect(wrapper.get('[role="alert"]').text()).toBe(duplicate)
    await flushPromises()
    expect(document.activeElement).toBe(other.element)
    expect(other.attributes('aria-invalid')).toBe('true')
    expect(other.attributes('aria-errormessage')).toBe(wrapper.get('[role="alert"]').attributes('id'))
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(localizeServerMessage(duplicate, 'zh-CN'))
    await other.setValue('！')
    await form.trigger('submit')
    expect(saveSet).not.toHaveBeenCalled()
    await other.setValue('mā')
    await form.trigger('submit')
    expect(saveSet).toHaveBeenCalledOnce()
  })

  it('requires an explicit replacement for a deleted correct answer', async () => {
    const wrapper = mountEditor()
    await wrapper.get('[data-testid="editor-type"]').setValue('LISTENING')
    await wrapper.get('[data-testid="editor-title"]').setValue('Listening')
    await buttonNamed(wrapper, 'Add answer').trigger('click')
    await wrapper.get('[aria-label="Remove answer 1"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    expect(saveSet).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toBe('Tick exactly one right answer.')
    await wrapper.get('input.cjk-text').setValue('二')
    await wrapper.get('[aria-label="Answer 1"]').setValue('一')
    await wrapper.get('[aria-label="Answer 2"]').setValue('二')
    await wrapper.findAll('input[type="radio"]')[1]!.setValue()
    await wrapper.get('form').trigger('submit')
    expect(saveSet).toHaveBeenCalledWith(
      'LISTENING',
      null,
      expect.objectContaining({
        items: [expect.objectContaining({ correctIndex: 1 })],
      }),
    )
  })

  it('sends a set once and stays locked until the server has answered', async () => {
    saveSet.mockReturnValueOnce(deferred<AdminPracticeSetDetail>().promise)
    const wrapper = mountEditor(storedSet('FLASHCARDS', [adminPracticeItem({ hanzi: '茶', meaning: 'tea' })]))
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(saveSet).toHaveBeenCalledOnce()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    // A refused save still needs the draft.
    expect(buttonNamed(wrapper, 'Cancel').element.disabled).toBe(true)
  })

  // A stubbed Teleport can drop focus on re-render even when the focused control survives.
  async function listeningPanelWithTwoQuestions() {
    mount(PracticeSetEditor, { props: { existing: null, saveSet } })
    await flushPromises()
    const panel = new DOMWrapper(document.body)
    await panel.get('[data-testid="editor-type"]').setValue('LISTENING')
    await buttonNamed(panel, 'Add question').trigger('click')
    return panel
  }

  it('respects focus moved elsewhere before a row removal finishes rendering', async () => {
    const panel = await listeningPanelWithTwoQuestions()
    const remove = panel.get<HTMLButtonElement>('[aria-label="Remove item 2"]').element
    const title = panel.get<HTMLInputElement>('[data-testid="editor-title"]').element
    remove.focus()
    remove.click()
    title.focus()
    expect(document.activeElement).toBe(title)
    await flushPromises()
    expect(panel.find('[aria-label="Remove item 2"]').exists()).toBe(false)
    expect(document.activeElement).toBe(title)
  })

  it('restores focus to the surviving listening question instead of nested option controls when removing a question', async () => {
    const wrapper = await listeningPanelWithTwoQuestions()
    await buttonNamed(wrapper, 'Add question').trigger('click')

    // Removing question 2 with 3 questions keeps remove buttons enabled and focuses surviving question 2's remove button.
    const removeSecond = wrapper.get<HTMLButtonElement>('[aria-label="Remove item 2"]')
    removeSecond.element.focus()
    await removeSecond.trigger('click')
    await flushPromises()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove item 2')

    // Removing down to 1 question disables question remove buttons and focuses the surviving question's first input.
    const removeLast = wrapper.get<HTMLButtonElement>('[aria-label="Remove item 2"]')
    removeLast.element.focus()
    await removeLast.trigger('click')
    await flushPromises()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Question 1')
  })
})
