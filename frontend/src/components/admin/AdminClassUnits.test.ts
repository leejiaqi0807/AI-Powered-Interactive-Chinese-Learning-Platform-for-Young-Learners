import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminClassesApi } from '@/api/adminClasses'
import { i18n } from '@/plugins/i18n'
import { apiStatusError } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { draftLesson } from '@/test/lessonEditorFixtures'
import { testRouter } from '@/test/routes'
import type { AdminClassPage, AdminUnit } from '@/types/adminClasses'

const api = vi.hoisted(() => ({
  classPage: vi.fn<typeof adminClassesApi.classPage>(),
  addUnit: vi.fn<typeof adminClassesApi.addUnit>(),
  renameUnit: vi.fn<typeof adminClassesApi.renameUnit>(),
  addLesson: vi.fn<typeof adminClassesApi.addLesson>(),
  moveLessonEarlier: vi.fn<typeof adminClassesApi.moveLessonEarlier>(),
}))

vi.mock('@/api/adminClasses', () => ({ adminClassesApi: api }))

import AdminClassUnits from './AdminClassUnits.vue'

const FIRST_UNIT: AdminUnit = {
  id: 70,
  updatedAt: 'unit-version',
  title: 'First Conversations',
  lessons: [
    { id: 11, title: 'Meeting Classmates', status: 'PUBLISHED', hasUnpublishedChanges: false },
    { id: 12, title: 'University Life', status: 'PUBLISHED', hasUnpublishedChanges: true },
  ],
}
/** A class has 2 units: these are all of them. */
const UNITS: AdminUnit[] = [FIRST_UNIT, { id: 71, updatedAt: 'unit-version', title: 'Campus Life', lessons: [] }]

function classPage(units: AdminUnit[]): AdminClassPage {
  return {
    id: 5,
    title: 'Mandarin for Campus Life',
    description: null,
    category: null,
    bestAfterUnit: null,
    status: 'PUBLISHED',
    lessonCount: 2,
    learnersJoined: 0,
    units,
    canPublish: false,
    detailsRevision: 'class-revision',
    updatedAt: 'class-version',
  }
}

/** The class is as shown here, so a refusal has a reason of its own. */
const upToDate = async () => false

async function mountUnits(units: readonly AdminUnit[] = UNITS, editable = true, showLatest = upToDate) {
  const router = await testRouter('/admin/content/classes/5')
  return mount(AdminClassUnits, {
    props: { classId: 5, units, updatedAt: 'class-version', editable, showLatest },
    global: { plugins: [router], stubs: { teleport: true } },
  })
}

describe('AdminClassUnits', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
  })

  it('moves a lesson earlier in its unit; the first one has nowhere to go', async () => {
    const wrapper = await mountUnits()
    expect(wrapper.find('[data-testid="move-earlier-11"]').exists()).toBe(false)
    const move = wrapper.get('[data-testid="move-earlier-12"]')
    expect(move.attributes('aria-label')).toBe('Move University Life earlier')

    api.moveLessonEarlier.mockRejectedValueOnce({ response: { status: 409, data: {} } })
    await move.trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('The lesson could not be moved.')

    const moved = classPage([{ ...FIRST_UNIT, lessons: [...FIRST_UNIT.lessons].reverse() }])
    api.moveLessonEarlier.mockResolvedValueOnce(moved)
    await move.trigger('click')
    await flushPromises()
    expect(api.moveLessonEarlier).toHaveBeenLastCalledWith(5, 12, { unitId: 70, index: 0 }, 'class-version')
    expect(wrapper.emitted('updated')).toEqual([[moved]])
    expect(wrapper.emitted('notice')).toEqual([['Lesson order saved.']])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('leaves it to the page to show and explain a version made elsewhere', async () => {
    const showLatest = vi.fn(async () => true)
    const wrapper = await mountUnits(UNITS, true, showLatest)
    const refused = apiStatusError(409, 'This content has changed.')
    api.moveLessonEarlier.mockRejectedValueOnce(refused)
    await wrapper.get('[data-testid="move-earlier-12"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    api.renameUnit.mockRejectedValueOnce(refused)
    await wrapper.get('button[aria-label="Rename First Conversations"]').trigger('click')
    await wrapper.get('[data-testid="unit-dialog"] input').setValue('First Talks')
    await wrapper.get('[data-testid="unit-dialog"] form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[data-testid="unit-dialog"]').exists()).toBe(false)
    expect(showLatest).toHaveBeenCalledTimes(2)

    // Another failure stays until the class changes.
    api.moveLessonEarlier.mockRejectedValueOnce({ response: { status: 400, data: {} } })
    await wrapper.get('[data-testid="move-earlier-12"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('The lesson could not be moved.')
    await wrapper.setProps({ updatedAt: 'class-version-2' })
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('keeps the keyboard focus on the row of a lesson that became the first', async () => {
    const moved = classPage([{ ...FIRST_UNIT, lessons: [...FIRST_UNIT.lessons].reverse() }])
    api.moveLessonEarlier.mockResolvedValueOnce(moved)
    const router = await testRouter('/admin/content/classes/5')
    const wrapper = mount(AdminClassUnits, {
      attachTo: document.body,
      props: {
        classId: 5,
        units: UNITS,
        updatedAt: 'class-version',
        editable: true,
        showLatest: upToDate,
        onUpdated: (page: AdminClassPage) => void wrapper.setProps({ units: page.units }),
      },
      global: { plugins: [router], stubs: { teleport: true } },
    })
    const move = wrapper.get<HTMLButtonElement>('[data-testid="move-earlier-12"]')
    move.element.focus()
    await move.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="move-earlier-12"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="edit-lesson-12"]').element)
    wrapper.unmount()
  })

  it('offers no reordering in an archived class', async () => {
    expect((await mountUnits(UNITS, false)).find('[data-testid^="move-earlier"]').exists()).toBe(false)
  })

  it('lists the numbered units with their lessons, statuses and Edit', async () => {
    const wrapper = await mountUnits()

    const units = wrapper.findAll('[data-testid="class-unit"]')
    expect(units.map((unit) => unit.get('.authoring-tile').text())).toEqual(['1', '2'])
    expect(units.map((unit) => unit.get('h3').text())).toEqual(['First Conversations', 'Campus Life'])
    expect(itemAt(units, 1).text()).toContain('No lessons yet')
    const lessons = itemAt(units, 0).findAll('[data-testid="class-lesson"]')
    const firstLesson = itemAt(lessons, 0)
    expect(firstLesson.text()).toContain('Meeting Classmates')
    expect(firstLesson.text()).toContain('Published')
    expect(itemAt(lessons, 1).text()).toContain('Unpublished changes')
    expect(firstLesson.get('a').attributes('href')).toBe('/admin/content/classes/5/lessons/11')
    expect(firstLesson.get('a').text()).toBe('Edit')
  })

  it('starts a class without units with a primary Add unit', async () => {
    const wrapper = await mountUnits([])

    const empty = wrapper.get('.state-panel')
    expect(empty.text()).toContain('Add your first unit')
    expect(empty.get('[data-testid="add-first-unit"]').classes()).toContain('btn-primary')
    expect(wrapper.find('[data-testid="add-unit"]').exists()).toBe(false)
  })

  it('adds the second unit (X2.08) and says so (X1.09)', async () => {
    const added = classPage(UNITS)
    api.addUnit.mockResolvedValue(added)
    const wrapper = await mountUnits([FIRST_UNIT])

    expect(wrapper.find('[data-testid="units-full"]').exists()).toBe(false)
    await wrapper.get('[data-testid="add-unit"]').trigger('click')
    const dialog = wrapper.get('[data-testid="unit-dialog"]')
    expect(dialog.get('h2').text()).toBe('Add a unit')
    expect(dialog.get('input').attributes('placeholder')).toBe('e.g. Around town')
    await dialog.get('input').setValue('  Campus Life ')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(api.addUnit).toHaveBeenCalledWith(5, 'Campus Life', expect.any(String))
    expect(wrapper.emitted('updated')).toEqual([[added]])
    expect(wrapper.emitted('notice')).toEqual([['Unit added.']])
    expect(wrapper.find('[data-testid="unit-dialog"]').exists()).toBe(false)
  })

  it('holds Add unit back once the class has its 2 units, and says why', async () => {
    const wrapper = await mountUnits()

    const add = wrapper.get<HTMLButtonElement>('[data-testid="add-unit"]')
    expect(add.element.disabled).toBe(true)
    const note = wrapper.get('[data-testid="units-full"]')
    expect(note.text()).toBe('A class has 2 units.')
    expect(add.attributes('aria-describedby')).toBe(note.attributes('id'))
    await add.trigger('click')
    expect(wrapper.find('[data-testid="unit-dialog"]').exists()).toBe(false)
    // Lessons still go into the units it has.
    expect(wrapper.findAll('button').filter((button) => button.text() === 'Add lesson')).toHaveLength(2)
  })

  it('renames a unit from a dialog that holds its name (X2.12) and says so (X1.10)', async () => {
    api.renameUnit.mockResolvedValue(classPage(UNITS))
    const wrapper = await mountUnits()

    await wrapper.get('button[aria-label="Rename First Conversations"]').trigger('click')
    const dialog = wrapper.get('[data-testid="unit-dialog"]')
    expect(dialog.get('h2').text()).toBe('Rename unit')
    expect(dialog.get<HTMLInputElement>('input').element.value).toBe('First Conversations')
    await dialog.get('input').setValue('Hello')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(api.renameUnit).toHaveBeenCalledWith(70, 'Hello', 'unit-version')
    expect(wrapper.emitted('notice')).toEqual([['Unit name saved.']])
  })

  it('asks for a title when the field is left empty, and holds the button back until it has one', async () => {
    const wrapper = await mountUnits([FIRST_UNIT])

    await wrapper.get('[data-testid="add-unit"]').trigger('click')
    const field = wrapper.get('[data-testid="unit-dialog"] input')
    await field.trigger('blur')
    expect(wrapper.get('[data-testid="unit-dialog"] [role="alert"]').text()).toBe('Add a unit title.')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="unit-dialog-confirm"]').element.disabled).toBe(true)

    await field.setValue('Campus Life')
    expect(wrapper.find('[data-testid="unit-dialog"] [role="alert"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="unit-dialog-confirm"]').element.disabled).toBe(false)
  })

  it('keeps the dialog open with the server’s reason when the unit cannot be saved', async () => {
    // Another admin added the second unit meanwhile.
    api.addUnit.mockRejectedValue(apiStatusError(409, 'A class has 2 units.'))
    const wrapper = await mountUnits([FIRST_UNIT])

    await wrapper.get('[data-testid="add-unit"]').trigger('click')
    await wrapper.get('[data-testid="unit-dialog"] input').setValue('Campus Life')
    await wrapper.get('[data-testid="unit-dialog"] form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[data-testid="unit-dialog"] [role="alert"]').text()).toBe('A class has 2 units.')
    expect(wrapper.emitted('updated')).toBeUndefined()
    i18n.global.locale.value = 'zh-CN'
    document.documentElement.lang = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[data-testid="unit-dialog"] [role="alert"]').text()).toBe('一个课堂有 2 个单元。')
    expect(api.addUnit).toHaveBeenCalledOnce()
  })

  it('asks for the class again when a unit is given up whose answer was lost', async () => {
    api.addUnit.mockRejectedValueOnce({ request: {} })
    const wrapper = await mountUnits([FIRST_UNIT])
    const give = async (send: boolean) => {
      await wrapper.get('[data-testid="add-unit"]').trigger('click')
      await wrapper.get('[data-testid="unit-dialog"] input').setValue('Campus Life')
      if (send) await wrapper.get('[data-testid="unit-dialog"] form').trigger('submit')
      await flushPromises()
      // A corrected title takes the message away, not what is known.
      await wrapper.get('[data-testid="unit-dialog"] input').setValue('Campus')
      await wrapper.get('[data-testid="unit-dialog"] button.btn-secondary').trigger('click')
    }
    await give(false)
    expect(wrapper.emitted('reload')).toBeUndefined()
    await give(true)
    expect(wrapper.emitted('reload')).toHaveLength(1)
    await give(false)
    expect(wrapper.emitted('reload')).toHaveLength(1)
  })

  it('goes on from its own new name whose answer was lost', async () => {
    const showLatest = vi.fn(async () => true)
    const wrapper = await mountUnits(UNITS, true, showLatest)
    const rename = async (title: string) => {
      await wrapper.get('[data-testid="unit-dialog"] input').setValue(title)
      await wrapper.get('[data-testid="unit-dialog"] form').trigger('submit')
      await flushPromises()
    }
    const renamed = classPage([{ ...FIRST_UNIT, title: 'First Talks' }])
    api.renameUnit
      .mockRejectedValueOnce({ request: {} })
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce(renamed)
    api.classPage.mockResolvedValueOnce(classPage([{ ...FIRST_UNIT, title: 'First Talk', updatedAt: 'mine' }]))
    await wrapper.get('button[aria-label="Rename First Conversations"]').trigger('click')
    await rename('First Talk ')
    await rename('First Talks')
    expect(api.renameUnit.mock.calls).toEqual([
      [70, 'First Talk', 'unit-version'],
      [70, 'First Talks', 'unit-version'],
      [70, 'First Talks', 'mine'],
    ])
    expect(wrapper.emitted('updated')).toEqual([[renamed]])
    expect(showLatest).not.toHaveBeenCalled()
  })

  it('adds a lesson inside a unit and emits lessonCreated with its id', async () => {
    api.addLesson.mockResolvedValue(draftLesson({ lessonId: 99 }))
    const wrapper = await mountUnits()

    await wrapper.get('button[aria-label="Add lesson to Campus Life"]').trigger('click')
    const dialog = wrapper.get('[data-testid="unit-dialog"]')
    expect(dialog.get('h2').text()).toBe('Add a lesson')
    await dialog.get('input').setValue('  At the Hawker Stall ')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(api.addLesson).toHaveBeenCalledWith(71, 'At the Hawker Stall', expect.any(String))
    expect(wrapper.emitted('lessonCreated')).toEqual([[99]])
    expect(wrapper.find('[data-testid="unit-dialog"]').exists()).toBe(false)
  })

  it('shows Open instead of Edit for an archived lesson inside an editable class', async () => {
    const unitsWithArchived: AdminUnit[] = [
      {
        id: 70,
        updatedAt: 'unit-version',
        title: 'First Conversations',
        lessons: [{ id: 13, title: 'Archived Lesson', status: 'ARCHIVED', hasUnpublishedChanges: false }],
      },
    ]
    const wrapper = await mountUnits(unitsWithArchived, true)
    const link = wrapper.get('[data-testid="class-lesson"] a')
    expect(link.text()).toBe('Open')
    expect(link.attributes('aria-label')).toBe('Open Archived Lesson')
  })

  it('shows an archived class read-only: no Add, Rename or Edit', async () => {
    const wrapper = await mountUnits(UNITS, false)

    expect(wrapper.find('[data-testid="add-unit"]').exists()).toBe(false)
    expect(wrapper.findAll('button').filter((button) => button.text().includes('Rename'))).toHaveLength(0)
    expect(wrapper.findAll('button').filter((button) => button.text().includes('Add lesson'))).toHaveLength(0)
    expect(wrapper.find('[data-testid="class-lesson"] a').exists()).toBe(false)
    expect(wrapper.get('[data-testid="class-lesson"]').text()).toContain('Published')
  })
})
