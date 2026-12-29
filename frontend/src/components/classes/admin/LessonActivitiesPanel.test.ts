import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { lessonEditorApi } from '@/api/adminClasses'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, buttonNamed, deferred } from '@/test/helpers'
import { draftLesson, editorActivity } from '@/test/lessonEditorFixtures'
import type { LessonEditor } from '@/types/adminClasses'

const api = vi.hoisted(() => ({
  get: vi.fn<typeof lessonEditorApi.get>(),
  addActivity: vi.fn<typeof lessonEditorApi.addActivity>(),
  updateActivity: vi.fn<typeof lessonEditorApi.updateActivity>(),
}))

vi.mock('@/api/adminClasses', () => ({ lessonEditorApi: api }))

import LessonActivitiesPanel from './LessonActivitiesPanel.vue'

/** No answer came back: the change may be saved all the same. */
const LOST = { request: {} }
/** The lesson was changed elsewhere since it was read. */
const REFUSED = { response: { status: 409 } }

function mountPanel(editor: LessonEditor, onSaving?: (saving: boolean) => void) {
  return mount(LessonActivitiesPanel, { props: { editor, onSaving }, global: { stubs: { teleport: true } } })
}

async function saveActivityTitle(wrapper: ReturnType<typeof mountPanel>, title: string) {
  await wrapper.get('[data-testid="activity-title"]').setValue(title)
  await wrapper.get('[data-testid="activity-drawer"] form').trigger('submit')
  await flushPromises()
}

const cancelActivity = (wrapper: ReturnType<typeof mountPanel>) =>
  buttonNamed(wrapper.get('[data-testid="activity-drawer"]'), 'Cancel').trigger('click')

/** Each slot as "number title meta button". */
const slotTexts = (wrapper: ReturnType<typeof mountPanel>) =>
  wrapper
    .findAll('[data-testid="activity-slot"]')
    .map((slot) =>
      [
        slot.get('.authoring-tile').text(),
        slot.get('.row-list-title').text(),
        slot.get('.row-list-meta').text(),
        ...slot.findAll('button').map((button) => button.text()),
      ].join(' '),
    )

describe('LessonActivitiesPanel', () => {
  it('lists the 3 fixed activities of a new lesson, each still to add', () => {
    const wrapper = mountPanel(draftLesson())

    expect(wrapper.text()).toContain('Every lesson has these 3 activities, in this order.')
    expect(slotTexts(wrapper)).toEqual([
      '1 Flashcards Not added yet Add',
      '2 Tracing Not added yet Add',
      '3 Matching Not added yet Add',
    ])
    expect(wrapper.find('.state-panel').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Add activity')
    expect(wrapper.get('[data-testid="add-activity-2"]').attributes('aria-label')).toBe('Add activity 2 · Tracing')
  })

  it('adds the activity of the slot it opens from, with that type', async () => {
    const added = draftLesson({ activities: [editorActivity('FLASHCARDS', 1, 'Hawker Food Words')] })
    api.addActivity.mockResolvedValue(added)
    const wrapper = mountPanel(draftLesson())

    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    expect(wrapper.get('[data-testid="activity-drawer"] h2').text()).toBe('Activity 1 · Flashcards')
    await saveActivityTitle(wrapper, 'Hawker Food Words')

    expect(api.addActivity).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 21, updatedAt: 'lesson-version' }),
      {
        type: 'FLASHCARDS',
        title: 'Hawker Food Words',
        // The card the drawer starts with was left blank.
        cards: [],
      },
      expect.any(String),
    )
    expect(wrapper.emitted('updated')?.[0]).toEqual([added])
    expect(wrapper.emitted('notice')?.[0]).toEqual(['Activity saved.'])
    expect(wrapper.find('[data-testid="activity-drawer"]').exists()).toBe(false)

    await wrapper.setProps({ editor: added })
    expect(slotTexts(wrapper)).toEqual([
      '1 Hawker Food Words Flashcards Edit',
      '2 Tracing Not added yet Add',
      '3 Matching Not added yet Add',
    ])
  })

  it('edits an added activity in its own slot', async () => {
    const activities = [
      editorActivity('FLASHCARDS', 1, 'University Life Phrases'),
      editorActivity('TRACING', 2, 'Trace 学 and 生', {
        characters: [{ character: '学', pinyin: 'xué', meaning: 'study' }],
      }),
      editorActivity('MATCHING', 3, 'Campus Places'),
    ]
    api.updateActivity.mockResolvedValue(draftLesson({ activities }))
    const wrapper = mountPanel(draftLesson({ activities }))

    await wrapper.get('button[aria-label="Edit Trace 学 and 生"]').trigger('click')
    const drawer = wrapper.get('[data-testid="activity-drawer"]')
    expect(drawer.get('h2').text()).toBe('Activity 2 · Tracing')
    await drawer.get('form').trigger('submit')
    await flushPromises()

    expect(api.updateActivity).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 21, updatedAt: 'lesson-version' }),
      42,
      {
        type: 'TRACING',
        title: 'Trace 学 and 生',
        characters: [{ character: '学', pinyin: 'xué', meaning: 'study' }],
      },
    )
  })

  it('keeps the write precondition of an open activity through a refresh', async () => {
    const activity = editorActivity('MATCHING', 3, 'Campus Places')
    const wrapper = mountPanel(draftLesson({ activities: [activity] }))
    await wrapper.get('button[aria-label="Edit Campus Places"]').trigger('click')
    const latest = draftLesson({ updatedAt: 'newer', activities: [{ ...activity, title: 'Their places' }] })
    await wrapper.setProps({ editor: latest })
    api.updateActivity.mockRejectedValueOnce(REFUSED)
    api.get.mockResolvedValueOnce(latest)

    await saveActivityTitle(wrapper, 'My places')
    expect(api.updateActivity.mock.calls.map(([version]) => version.updatedAt)).toEqual(['lesson-version'])
    expect(wrapper.get<HTMLInputElement>('[data-testid="activity-title"]').element.value).toBe('My places')
    expect(wrapper.get('[role="alert"]').text()).toContain('Copy your edits, then close this and open it again')
  })

  it('saves an activity although the lesson was changed elsewhere, unless it was that activity', async () => {
    const activity = editorActivity('MATCHING', 3, 'Campus Places')
    const wrapper = mountPanel(draftLesson({ activities: [activity] }))
    const save = async () => {
      await wrapper.get('button[aria-label="Edit Campus Places"]').trigger('click')
      await saveActivityTitle(wrapper, 'My places')
    }
    api.updateActivity.mockRejectedValueOnce(REFUSED).mockResolvedValueOnce(draftLesson())
    api.get.mockResolvedValueOnce(draftLesson({ updatedAt: 'theirs', activities: [{ ...activity, id: 90 }] }))
    await save()
    expect(api.updateActivity.mock.calls.map((call) => [call[0].updatedAt, call[1]])).toEqual([
      ['lesson-version', activity.id],
      ['theirs', 90],
    ])
    expect(wrapper.find('[data-testid="activity-drawer"]').exists()).toBe(false)

    api.updateActivity.mockReset().mockRejectedValue(REFUSED)
    api.get.mockResolvedValueOnce(
      draftLesson({ updatedAt: 'theirs again', activities: [{ ...activity, title: 'Their places' }] }),
    )
    await save()
    expect(api.updateActivity).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="activity-drawer"] [role="alert"]').text()).toContain(
      'Copy your edits, then close this and open it again',
    )
    expect(wrapper.get<HTMLInputElement>('[data-testid="activity-title"]').element.value).toBe('My places')
    // The page takes the version that overtook this one, so the activity opens with it next time.
    expect(wrapper.emitted('updated')?.at(-1)).toEqual([expect.objectContaining({ updatedAt: 'theirs again' })])
  })

  it('goes on from its own save whose answer was lost, also of an activity that was new', async () => {
    const wrapper = mountPanel(draftLesson())
    api.addActivity.mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    api.get.mockRejectedValueOnce(LOST)
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    await saveActivityTitle(wrapper, 'Cards')
    const added = editorActivity('FLASHCARDS', 1, 'Cards')
    const stored = draftLesson({ updatedAt: 'mine', activities: [added] })
    api.get.mockResolvedValueOnce(stored)
    api.updateActivity.mockRejectedValueOnce(LOST)
    await saveActivityTitle(wrapper, 'Food cards')
    expect(api.updateActivity).toHaveBeenCalledWith(stored, added.id, expect.objectContaining({ title: 'Food cards' }))
    expect(wrapper.find('[data-testid="activity-drawer"]').exists()).toBe(true)

    // Given up, the slots show what is stored.
    api.get.mockResolvedValueOnce(stored)
    await cancelActivity(wrapper)
    await flushPromises()
    expect(wrapper.emitted('updated')).toEqual([[stored]])
  })

  it('takes over the lesson it has read again only once no activity is open', async () => {
    const wrapper = mountPanel(draftLesson())
    api.addActivity.mockRejectedValueOnce(LOST)
    api.get.mockRejectedValueOnce(LOST)
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    await saveActivityTitle(wrapper, 'Cards')

    const reread = deferred<LessonEditor>()
    api.get.mockReturnValueOnce(reread.promise)
    await cancelActivity(wrapper)
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    const theirs = draftLesson({ updatedAt: 'theirs', activities: [editorActivity('FLASHCARDS', 1, 'Their cards')] })
    reread.resolve(theirs)
    await flushPromises()
    // An open activity keeps the version it was opened from, so that its save notices a change made elsewhere.
    expect(wrapper.emitted('updated')).toBeUndefined()

    api.get.mockResolvedValueOnce(theirs)
    await cancelActivity(wrapper)
    await flushPromises()
    expect(wrapper.emitted('updated')).toEqual([[theirs]])
  })

  it('saves an activity whose slot is opened again before the lesson was read again', async () => {
    const wrapper = mountPanel(draftLesson())
    api.addActivity.mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    // Neither the check nor the reading after Cancel arrives.
    api.get.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST)
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    await saveActivityTitle(wrapper, 'Cards')
    await cancelActivity(wrapper)
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')

    const added = editorActivity('FLASHCARDS', 1, 'Cards')
    const stored = draftLesson({ updatedAt: 'mine', activities: [added] })
    api.get.mockResolvedValueOnce(stored)
    api.updateActivity.mockResolvedValueOnce(stored)
    await saveActivityTitle(wrapper, 'Food cards')
    expect(api.updateActivity).toHaveBeenCalledWith(stored, added.id, expect.objectContaining({ title: 'Food cards' }))
    expect(wrapper.find('[data-testid="activity-drawer"]').exists()).toBe(false)
  })

  it('keeps the drawer open with the reason when the save is refused', async () => {
    api.addActivity.mockRejectedValue(apiStatusError(400, 'A matching activity needs at least 2 pairs.'))
    const wrapper = mountPanel(draftLesson())

    await wrapper.get('[data-testid="add-activity-3"]').trigger('click')
    await saveActivityTitle(wrapper, 'Campus Places')

    expect(wrapper.get('[data-testid="activity-drawer"] [role="alert"]').text()).toBe(
      'A matching activity needs at least 2 pairs.',
    )
    expect(wrapper.emitted('updated')).toBeUndefined()
  })

  it('keeps the activity draft and translates a failed save', async () => {
    api.addActivity.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountPanel(draftLesson())
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    await saveActivityTitle(wrapper, 'Cards')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Aktiviti tidak dapat disimpan.')
    expect(wrapper.get<HTMLInputElement>('[data-testid="activity-title"]').element.value).toBe('Cards')
    expect(api.addActivity).toHaveBeenCalledOnce()
  })

  it('shows the slots of a read-only lesson without Add or Edit', () => {
    const wrapper = mountPanel(
      draftLesson({ activities: [editorActivity('FLASHCARDS', 1, 'Hawker Food Words')], editable: false }),
    )

    expect(slotTexts(wrapper)).toEqual([
      '1 Hawker Food Words Flashcards',
      '2 Tracing Not added yet',
      '3 Matching Not added yet',
    ])
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('gives the editor its other controls back when it goes away mid-save', async () => {
    api.addActivity.mockReturnValueOnce(deferred<LessonEditor>().promise)
    const onSaving = vi.fn()
    const wrapper = mountPanel(draftLesson(), onSaving)
    await wrapper.get('[data-testid="add-activity-1"]').trigger('click')
    await saveActivityTitle(wrapper, 'Hawker Food Words')
    expect(wrapper.emitted('saving')).toEqual([[true]])

    wrapper.unmount()
    expect(onSaving.mock.calls).toEqual([[true], [false]])
  })
})
