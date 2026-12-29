import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { adminClassesApi } from '@/api/adminClasses'
import type { publicClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import type { adminLearningApi } from '@/api/learn'
import ClassDetailsFields from '@/components/classes/admin/ClassDetailsFields.vue'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { adminClassPage, draftLesson } from '@/test/lessonEditorFixtures'
import { mountAtRoute } from '@/test/routes'
import type { AdminClassPage as ClassPage, AdminUnit } from '@/types/adminClasses'

const api = vi.hoisted(() => ({
  classPage: vi.fn<typeof adminClassesApi.classPage>(),
  saveDetails: vi.fn<typeof adminClassesApi.saveDetails>(),
  publish: vi.fn<typeof adminClassesApi.publish>(),
  archive: vi.fn<typeof adminClassesApi.archive>(),
  restore: vi.fn<typeof adminClassesApi.restore>(),
  remove: vi.fn<typeof adminClassesApi.remove>(),
  addUnit: vi.fn<typeof adminClassesApi.addUnit>(),
  addLesson: vi.fn<typeof adminClassesApi.addLesson>(),
  moveLessonEarlier: vi.fn<typeof adminClassesApi.moveLessonEarlier>(),
  topics: vi.fn<typeof publicClassesApi.topics>(),
  path: vi.fn<typeof adminLearningApi.path>(),
}))

vi.mock('@/api/adminClasses', () => ({ adminClassesApi: api }))
vi.mock('@/api/classes', () => ({ publicClassesApi: { topics: api.topics } }))
vi.mock('@/api/learn', () => ({ adminLearningApi: { path: api.path } }))

import AdminClassPage from './AdminClassPage.vue'

const FIRST_UNIT: AdminUnit = {
  id: 70,
  updatedAt: 'unit-version',
  title: 'First Conversations',
  lessons: [
    {
      id: 11,
      title: 'Meeting Classmates',
      status: 'PUBLISHED',
      updatedAt: 'lesson-version',
      hasUnpublishedChanges: false,
    },
    { id: 12, title: 'Room Numbers', status: 'PUBLISHED', updatedAt: 'lesson-version', hasUnpublishedChanges: false },
    {
      id: 13,
      title: 'University Life',
      status: 'PUBLISHED',
      updatedAt: 'lesson-version',
      hasUnpublishedChanges: false,
    },
  ],
}
const SECOND_UNIT: AdminUnit = {
  id: 71,
  updatedAt: 'unit-version',
  title: 'Campus Life',
  lessons: [
    {
      id: 14,
      title: 'Ordering Food at the Canteen',
      status: 'PUBLISHED',
      updatedAt: 'lesson-version',
      hasUnpublishedChanges: false,
    },
    { id: 15, title: 'Finding Places', status: 'DRAFT', updatedAt: 'lesson-version', hasUnpublishedChanges: false },
  ],
}
const UNITS = [FIRST_UNIT, SECOND_UNIT]

/** A published class that learners have joined. */
function classPage(id: number, overrides: Partial<ClassPage> = {}): ClassPage {
  return adminClassPage({
    id,
    title: id === 5 ? 'Mandarin for Campus Life' : `Class ${id}`,
    description: 'Campus scenarios for exchange students.',
    category: { id: 2, name: 'Study or exchange' },
    bestAfterUnit: 3,
    status: 'PUBLISHED',
    lessonCount: 5,
    learnersJoined: 12,
    units: UNITS,
    ...overrides,
  })
}

function draft(overrides: Partial<ClassPage> = {}): ClassPage {
  return adminClassPage({ category: { id: 1, name: 'Daily life' }, ...overrides })
}

/** A draft that has its shape: it can be published. */
const READY_DRAFT = draft({ units: UNITS, lessonCount: 5, canPublish: true })

function mountPage(path = '/admin/content/classes/5') {
  return mountAtRoute(AdminClassPage, path)
}

const confirmDialog = (wrapper: VueWrapper) => wrapper.get('[data-testid="confirm-dialog"]')

async function confirmClassPublication(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="publish-class"]').trigger('click')
  await wrapper.get('[data-testid="publish-class-confirm"]').trigger('click')
  await flushPromises()
}

describe('AdminClassPage', () => {
  beforeEach(() => {
    api.classPage.mockImplementation(async (id: number) => classPage(id))
    api.topics.mockResolvedValue([
      { id: 1, name: 'Daily life' },
      { id: 2, name: 'Study or exchange' },
    ])
    api.path.mockResolvedValue({ unitCount: 0, levels: [] })
  })

  it('shows a draft class learners can’t see yet, with Publish held back until the class has its shape', async () => {
    api.classPage.mockResolvedValue(draft())
    const { wrapper } = await mountPage()

    expect(wrapper.get('h1').text()).toBe('Hawker Food Mandarin')
    expect(wrapper.get('.page-header').text()).toContain('Draft')
    expect(wrapper.get('.page-header p').text()).toBe('Daily life')
    const notice = wrapper.get('[data-testid="class-notice"]')
    expect(notice.text()).toBe(
      'Learners can’t see this class yet. To publish it, add 2 units with 4–6 published lessons in all, at least one in each unit.',
    )
    const publish = wrapper.get<HTMLButtonElement>('[data-testid="publish-class"]')
    expect(publish.element.disabled).toBe(true)
    expect(publish.attributes('aria-describedby')).toBe(notice.attributes('id'))
    expect(wrapper.get('[data-testid="delete-class"]').classes()).toContain('btn-ghost')
    expect(wrapper.find('[data-testid="archive-class"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Add your first unit')
  })

  it('says in the header that a draft has no theme yet', async () => {
    api.classPage.mockResolvedValue(draft({ category: null }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('.page-header p').text()).toBe('No theme yet')
  })

  it('publishes a draft class once it has its shape, after a checklist', async () => {
    api.classPage.mockResolvedValue(READY_DRAFT)
    api.publish.mockResolvedValue(classPage(5, { title: 'Hawker Food Mandarin' }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="class-notice"]').text()).toBe('Learners can’t see this class yet.')
    await wrapper.get('[data-testid="publish-class"]').trigger('click')
    const dialog = wrapper.get('[data-testid="publish-class-dialog"]')
    expect(dialog.get('h2').text()).toBe('Publish “Hawker Food Mandarin”?')
    expect(dialog.findAll('.authoring-checklist li').map((row) => row.text())).toEqual([
      '2 units',
      '4 published lessons',
      '1 draft lesson stays hidden until you publish it',
    ])
    await buttonNamed(dialog, 'Cancel').trigger('click')
    expect(wrapper.find('[data-testid="publish-class-dialog"]').exists()).toBe(false)
    expect(api.publish).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="publish-class"]').trigger('click')
    await wrapper.get('[data-testid="publish-class-confirm"]').trigger('click')
    await flushPromises()

    expect(api.publish).toHaveBeenCalledWith(5, 'class-version')
    expect(wrapper.find('[data-testid="publish-class-dialog"]').exists()).toBe(false)
    expect(wrapper.get('.page-header').text()).toContain('Published')
    expect(wrapper.find('[data-testid="class-notice"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      '“Hawker Food Mandarin” is published. Learners can join it now.',
    )
  })

  it.each([
    ['publish', true],
    ['archive', true],
    ['delete', true],
    ['publish', false],
  ] as const)(
    'keeps %s confirmation tied to the reviewed class after an unconfirmed edit (changed = %s)',
    async (action, changed) => {
      const before = action === 'archive' ? classPage(5) : READY_DRAFT
      const latest = deferred<ClassPage>()
      api.classPage.mockResolvedValueOnce(before).mockReturnValueOnce(latest.promise)
      api.addLesson.mockRejectedValueOnce({ request: {} })
      const { wrapper } = await mountPage()
      await wrapper.get('button[aria-label="Add lesson to Campus Life"]').trigger('click')
      const dialog = wrapper.get('[data-testid="unit-dialog"]')
      await dialog.get('input').setValue('Finding places')
      await dialog.get('form').trigger('submit')
      await flushPromises()
      await buttonNamed(dialog, 'Cancel').trigger('click')
      await wrapper.get(`[data-testid="${action}-class"]`).trigger('click')

      latest.resolve(changed ? { ...before, title: 'Revised in another tab', updatedAt: 'newer' } : { ...before })
      await flushPromises()
      if (!changed) {
        expect(wrapper.find('[data-testid="publish-class-dialog"]').exists()).toBe(true)
        expect(wrapper.find('.data-notice').exists()).toBe(false)
        return
      }
      expect(wrapper.get('h1').text()).toBe('Revised in another tab')
      expect(wrapper.get('.data-notice').text()).toContain('Review the latest version')
      expect(wrapper.find('[data-testid="publish-class-dialog"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
      expect(api.publish).not.toHaveBeenCalled()
      expect(api.archive).not.toHaveBeenCalled()
      expect(api.remove).not.toHaveBeenCalled()
    },
  )

  it('keeps the publish dialog open with the reason when publishing is refused', async () => {
    api.classPage.mockResolvedValue(READY_DRAFT)
    api.publish.mockRejectedValue(
      apiStatusError(
        400,
        'To publish a class, give it 2 units with 4 to 6 published lessons in all, at least one in each unit.',
      ),
    )
    const { wrapper } = await mountPage()

    await confirmClassPublication(wrapper)

    expect(wrapper.get('[data-testid="publish-class-dialog"] [role="alert"]').text()).toBe(
      'To publish a class, give it 2 units with 4 to 6 published lessons in all, at least one in each unit.',
    )
    expect(wrapper.get('.page-header').text()).toContain('Draft')
  })

  it('shows the latest version after another tab has changed the class, and the next try is about that one', async () => {
    const elsewhere = (title: string, updatedAt: string) => ({
      ...READY_DRAFT,
      units: [{ ...FIRST_UNIT, title }, SECOND_UNIT],
      updatedAt,
    })
    const refused = apiStatusError(409, 'This content has changed. Reload the page to review the latest version.')
    const explained = 'This class has changed. Review the latest version, then try again.'
    api.classPage.mockResolvedValueOnce(READY_DRAFT).mockResolvedValueOnce(elsewhere('First Talks', 'version-2'))
    api.publish.mockRejectedValueOnce(refused)
    const { wrapper } = await mountPage()

    await confirmClassPublication(wrapper)
    expect(wrapper.find('[data-testid="publish-class-dialog"]').exists()).toBe(false)
    expect(wrapper.get('.data-notice').text()).toContain(explained)
    expect(wrapper.text()).toContain('First Talks')

    // The lesson list below asks the page to do the same, and a change that works settles what the page said.
    api.classPage.mockResolvedValueOnce(elsewhere('Small Talk', 'version-3'))
    api.moveLessonEarlier.mockRejectedValueOnce(refused).mockResolvedValueOnce(elsewhere('Small Talk', 'version-4'))
    for (const [version, notice] of [
      ['version-2', true],
      ['version-3', false],
    ] as const) {
      await wrapper.get('[data-testid="move-earlier-12"]').trigger('click')
      await flushPromises()
      expect(api.moveLessonEarlier).toHaveBeenLastCalledWith(5, 12, { unitId: 70, index: 0 }, version)
      expect(wrapper.find('.data-notice').exists()).toBe(notice)
      expect(wrapper.text()).toContain('Small Talk')
    }

    api.publish.mockResolvedValueOnce(classPage(5, { title: 'Hawker Food Mandarin' }))
    await confirmClassPublication(wrapper)
    expect(api.publish).toHaveBeenLastCalledWith(5, 'version-4')
    expect(wrapper.get('.page-header').text()).toContain('Published')
  })

  it.each([
    ['published', 'publish'],
    ['given a lesson', 'addLesson'],
  ] as const)('says that a class deleted elsewhere is gone when it is %s here', async (_, action) => {
    const gone = apiStatusError(404, 'Class was not found.')
    api.classPage.mockResolvedValueOnce(READY_DRAFT).mockRejectedValue(gone)
    api[action].mockRejectedValueOnce(action === 'publish' ? gone : apiStatusError(404, 'Unit was not found.'))
    const { wrapper } = await mountPage()
    if (action === 'publish') await confirmClassPublication(wrapper)
    else {
      await wrapper.get('button[aria-label="Add lesson to Campus Life"]').trigger('click')
      await wrapper.get('[data-testid="unit-dialog"] input').setValue('One more')
      await wrapper.get('[data-testid="unit-dialog"] form').trigger('submit')
      await flushPromises()
    }

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="publish-class"]').exists()).toBe(false)
    expect(wrapper.get('.state-panel').text()).toContain('Class was not found.')
    expect(wrapper.get('a.btn-primary').attributes('href')).toBe('/admin/content')
  })

  it('keeps details typed for a class that was deleted elsewhere, so they can be copied', async () => {
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('A long description.')
    const gone = apiStatusError(404, 'Class was not found.')
    api.saveDetails.mockRejectedValueOnce(gone)
    api.classPage.mockRejectedValue(gone)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.data-notice').text()).toContain('Class was not found.')
    expect(wrapper.get<HTMLTextAreaElement>('form textarea').element.value).toBe('A long description.')
  })

  it('saves unsaved details before it publishes, and publishes nothing when they cannot be saved', async () => {
    api.classPage.mockResolvedValue(READY_DRAFT)
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    const details = { title: 'Updated Hawker Mandarin', description: null, categoryId: 1, bestAfterUnit: null }
    await wrapper.get('[data-testid="class-title"]').setValue(details.title)
    await wrapper.get('[data-testid="publish-class"]').trigger('click')
    const dialog = wrapper.get('[data-testid="publish-class-dialog"]')
    expect(dialog.get('h2').text()).toBe('Publish “Updated Hawker Mandarin”?')
    expect(dialog.text()).toContain('Your unsaved class details will be saved first.')

    api.saveDetails.mockRejectedValueOnce(new Error('save failed'))
    await wrapper.get('[data-testid="publish-class-confirm"]').trigger('click')
    await flushPromises()
    expect(api.saveDetails).toHaveBeenCalledExactlyOnceWith(5, details, 'class-revision', 'class-version')
    expect(api.publish).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="publish-class-dialog"] [role="alert"]').text()).toBe(
      'The changes could not be saved.',
    )

    const saved = { ...READY_DRAFT, title: details.title, updatedAt: 'saved-version' }
    api.saveDetails.mockResolvedValueOnce(saved)
    api.publish.mockResolvedValueOnce({ ...saved, status: 'PUBLISHED' })
    await wrapper.get('[data-testid="publish-class-confirm"]').trigger('click')
    await flushPromises()
    expect(api.saveDetails).toHaveBeenCalledTimes(2)
    expect(api.saveDetails).toHaveBeenLastCalledWith(5, details, 'class-revision', 'class-version')
    // It publishes the version that the save has answered with.
    expect(api.publish).toHaveBeenCalledExactlyOnceWith(5, 'saved-version')
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('Updated Hawker Mandarin')
  })

  it('stops after saving class details if the administrator changed before publishing', async () => {
    const pending = deferred<ClassPage>()
    api.classPage.mockResolvedValue(READY_DRAFT)
    api.saveDetails.mockReturnValueOnce(pending.promise)
    api.publish.mockResolvedValue(classPage(5))
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('[data-testid="class-title"]').setValue('Edited class')
    await wrapper.get('[data-testid="publish-class"]').trigger('click')
    await wrapper.get('[data-testid="publish-class-confirm"]').trigger('click')
    expect(api.saveDetails).toHaveBeenCalledOnce()
    setAccessToken('different-session')
    onTestFinished(() => setAccessToken(null))
    pending.resolve({ ...READY_DRAFT, title: 'Edited class' })
    await flushPromises()
    expect(api.publish).not.toHaveBeenCalled()
    expect(wrapper.get('h1').text()).toBe(READY_DRAFT.title)
  })

  it.each([
    ['empty', '请填写课堂标题。'],
    ['save', '无法保存修改。'],
    ['publish', '无法发布课堂。'],
  ])('translates a %s error while the publish dialog stays open', async (step, message) => {
    api.classPage.mockResolvedValue(READY_DRAFT)
    api.saveDetails.mockRejectedValue(new Error('offline'))
    api.publish.mockRejectedValue(new Error('offline'))
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    if (step !== 'publish') await wrapper.get('[data-testid="class-title"]').setValue(step === 'empty' ? '  ' : 'New')
    await confirmClassPublication(wrapper)
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[data-testid="publish-class-dialog"] [role="alert"]').text()).toBe(message)
    expect(api.saveDetails).toHaveBeenCalledTimes(step === 'save' ? 1 : 0)
    expect(api.publish).toHaveBeenCalledTimes(step === 'publish' ? 1 : 0)
  })

  it.each(['aborted', 'rejected'])('retires the deleted draft even after %s list navigation', async (mode) => {
    api.classPage.mockResolvedValue(draft())
    api.remove.mockResolvedValue(undefined)
    const { wrapper, router } = await mountPage()
    const unblock = router.beforeResolve(() => {
      if (mode === 'aborted') return false
      throw new Error('list could not load')
    })
    router.onError(() => undefined)
    await wrapper.get('[data-testid="delete-class"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="delete-class"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('“Hawker Food Mandarin” deleted.')
    expect(wrapper.text()).toContain('open that page')
    expect(wrapper.find('a[href="/admin/content"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Try again')
    expect(api.remove).toHaveBeenCalledTimes(1)

    unblock()
    await router.push('/admin/content/classes/6')
    await flushPromises()
    expect(wrapper.text()).not.toContain('“Hawker Food Mandarin” deleted.')
  })

  it('deletes a draft class after asking, and goes back to the list without it', async () => {
    api.classPage.mockResolvedValue(draft())
    api.remove.mockResolvedValue(undefined)
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="delete-class"]').trigger('click')
    expect(confirmDialog(wrapper).get('h2').text()).toBe('Delete “Hawker Food Mandarin”?')
    expect(confirmDialog(wrapper).text()).toContain('The draft class is removed. You can’t undo this.')
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep class')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.remove).toHaveBeenCalledWith(5, 'class-version')
    expect(router.currentRoute.value.path).toBe('/admin/content')
    expect(router.currentRoute.value.query).toEqual({ deleted: 'Hawker Food Mandarin' })
  })

  it.each<[AdminUnit[], string]>([
    [[{ ...FIRST_UNIT, lessons: [] }], 'The draft class and its unit are removed. You can’t undo this.'],
    [
      [
        {
          ...FIRST_UNIT,
          lessons: [
            { id: 21, title: 'Ordering', status: 'DRAFT', updatedAt: 'lesson-version', hasUnpublishedChanges: false },
            { id: 22, title: 'Paying', status: 'DRAFT', updatedAt: 'lesson-version', hasUnpublishedChanges: false },
          ],
        },
      ],
      'The draft class, its unit and 2 draft lessons are removed. You can’t undo this.',
    ],
    [UNITS, 'The draft class, its 2 units and 5 lessons are removed. You can’t undo this.'],
  ])('counts what deleting a draft class removes', async (units, message) => {
    api.classPage.mockResolvedValue(draft({ units }))
    const { wrapper } = await mountPage()

    await wrapper.get('[data-testid="delete-class"]').trigger('click')
    expect(confirmDialog(wrapper).text()).toContain(message)
  })

  it('archives a published class after saying what happens to its learners, then shows it read-only', async () => {
    api.archive.mockResolvedValue(classPage(5, { status: 'ARCHIVED' }))
    const { wrapper } = await mountPage()

    expect(wrapper.get('.page-header p').text()).toBe('Study or exchange · 5 lessons · 12 learners joined')
    expect(wrapper.find('[data-testid="class-notice"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="archive-class"]').classes()).toContain('btn-ghost')
    await wrapper.get('[data-testid="archive-class"]').trigger('click')
    expect(confirmDialog(wrapper).get('h2').text()).toBe('Archive “Mandarin for Campus Life”?')
    expect(confirmDialog(wrapper).text()).toContain(
      'New learners can’t join it. Learners who already joined can still open its lessons and results, but not study them further. You can restore it later.',
    )
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.archive).toHaveBeenCalledWith(5, 'class-version')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Class archived.')
    expect(wrapper.get('.page-header').text()).toContain('Archived')
    expect(wrapper.get('[data-testid="class-notice"]').text()).toBe(
      'Archived. New learners can’t join it. Learners who joined can still open its lessons and results. Restore it to edit.',
    )
    expect(wrapper.find('[data-testid="restore-class"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="add-unit"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="class-lesson"] a').exists()).toBe(false)
  })

  it('restores an archived class at once, and says so', async () => {
    api.classPage.mockResolvedValue(classPage(5, { status: 'ARCHIVED' }))
    api.restore.mockResolvedValue(classPage(5))
    const { wrapper } = await mountPage()

    await wrapper.get('[data-testid="restore-class"]').trigger('click')
    await flushPromises()

    expect(api.restore).toHaveBeenCalledWith(5, 'class-version')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('“Mandarin for Campus Life” is restored and published.')
    expect(wrapper.find('[data-testid="archive-class"]').exists()).toBe(true)
  })

  it('ignores a delayed restore after leaving and reopening the same class', async () => {
    const restore = deferred<ClassPage>()
    api.restore.mockReturnValueOnce(restore.promise)
    api.classPage.mockResolvedValueOnce(classPage(5, { status: 'ARCHIVED' }))
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="restore-class"]').trigger('click')
    expect(api.restore).toHaveBeenCalledOnce()
    await router.push('/admin/content/classes/6')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Class 6')
    await router.push('/admin/content/classes/5')
    await flushPromises()
    restore.resolve(classPage(5, { title: 'Obsolete response' }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Mandarin for Campus Life')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('says when a class archived as a draft comes back as one', async () => {
    api.classPage.mockResolvedValue(classPage(5, { status: 'ARCHIVED' }))
    api.restore.mockResolvedValue(classPage(5, { status: 'DRAFT' }))
    const { wrapper } = await mountPage()

    await wrapper.get('[data-testid="restore-class"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast"]').text()).toBe('“Mandarin for Campus Life” is restored as a draft.')
  })

  it('shows the details of an archived class without a way to change them', async () => {
    api.classPage.mockResolvedValue(classPage(5, { status: 'ARCHIVED' }))
    const { wrapper } = await mountPage('/admin/content/classes/5/details')

    expect(wrapper.get<HTMLInputElement>('[data-testid="class-title"]').element.disabled).toBe(true)
    expect(wrapper.find('[data-testid="save-details"]').exists()).toBe(false)
  })

  it('protects unsaved details when another admin archives the class during editing', async () => {
    const { wrapper, router } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('My local description')
    api.saveDetails.mockRejectedValueOnce({ response: { status: 409 } })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const archived = classPage(5, { status: 'ARCHIVED', updatedAt: 'archived' })
    api.classPage.mockResolvedValueOnce(archived)
    await buttonNamed(wrapper, 'Review saved details').trigger('click')
    await flushPromises()

    const description = wrapper.get<HTMLTextAreaElement>('form textarea')
    expect(description.element.value).toBe('My local description')
    expect(description.element.disabled).toBe(true)
    expect(wrapper.get('[data-testid="class-notice"]').text()).toContain('your unsaved changes')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.saveDetails).toHaveBeenCalledOnce()
    await router.push('/admin/content')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/details')
    expect(confirmDialog(wrapper).text()).toContain('Leave without saving?')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')

    api.restore.mockResolvedValueOnce(classPage(5, { updatedAt: 'restored' }))
    await wrapper.get('[data-testid="restore-class"]').trigger('click')
    await flushPromises()
    expect(description.element.value).toBe('My local description')
    expect(description.element.disabled).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="save-details"]').element.disabled).toBe(false)
  })

  it('saves the details at once, also on a published class', async () => {
    api.saveDetails.mockImplementation(async (id: number) => classPage(id, { description: 'Words for campus life.' }))
    const { wrapper } = await mountAtRoute(AdminClassPage, '/admin/content/classes/5/details', {
      attachTo: document.body,
    })

    expect(wrapper.get('h2.card-title').text()).toBe('What learners see in the class catalogue')
    const save = () => wrapper.get<HTMLButtonElement>('[data-testid="save-details"]')
    expect(save().element.disabled).toBe(true)
    await wrapper.get('form textarea').setValue('  Words for campus life. ')
    expect(save().element.disabled).toBe(false)
    // Enter in the title saves, and the field cannot keep the focus while it is disabled.
    const title = wrapper.get<HTMLInputElement>('[data-testid="class-title"]')
    title.element.focus()
    await wrapper.get('form').trigger('submit')
    title.element.blur()
    await flushPromises()

    expect(api.saveDetails).toHaveBeenCalledExactlyOnceWith(
      5,
      {
        title: 'Mandarin for Campus Life',
        description: 'Words for campus life.',
        categoryId: 2,
        bestAfterUnit: 3,
      },
      'class-revision',
      undefined,
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Changes saved.')
    expect(save().element.disabled).toBe(true)
    expect(document.activeElement).toBe(title.element)
  })

  it('merges a revision conflict field by field and retries against the reviewed revision', async () => {
    const { wrapper } = await mountAtRoute(AdminClassPage, '/admin/content/classes/5/details', {
      attachTo: document.body,
    })
    await wrapper.get('[data-testid="class-title"]').setValue('Local title')
    await wrapper.get('form textarea').setValue('Local description')
    await wrapper.get('form select[id$="-best-after"]').setValue(4)
    api.saveDetails.mockRejectedValueOnce({ response: { status: 409 } })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const latest = classPage(5, { title: 'Shared title', category: null, detailsRevision: 'latest' })
    api.classPage.mockResolvedValueOnce(latest)
    await buttonNamed(wrapper, 'Review saved details').trigger('click')
    await flushPromises()
    const title = wrapper.get<HTMLInputElement>('[data-testid="class-title"]').element
    expect(title.value).toBe('Shared title')
    expect(document.activeElement).toBe(title)
    expect(wrapper.get<HTMLTextAreaElement>('form textarea').element.value).toBe('Local description')
    api.saveDetails.mockResolvedValueOnce({ ...latest, description: 'Local description', bestAfterUnit: 4 })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.saveDetails).toHaveBeenLastCalledWith(
      5,
      { title: 'Shared title', description: 'Local description', categoryId: null, bestAfterUnit: 4 },
      'latest',
      undefined,
    )
  })

  it('can save the original title again when an intervening save was not acknowledged', async () => {
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    const title = wrapper.get<HTMLInputElement>('[data-testid="class-title"]')
    const original = title.element.value
    const save = wrapper.get<HTMLButtonElement>('[data-testid="save-details"]')
    api.saveDetails.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(classPage(5))

    await title.setValue('Unconfirmed edit')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await title.setValue(original)
    expect(save.element.disabled).toBe(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(api.saveDetails).toHaveBeenLastCalledWith(
      5,
      expect.objectContaining({ title: original }),
      'class-revision',
      undefined,
    )
    expect(save.element.disabled).toBe(true)
  })

  it('forgets earlier unconfirmed edits after the admin reviews the saved details', async () => {
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    const other = classPage(5, { description: 'Shared.', detailsRevision: 'other' })
    api.saveDetails.mockRejectedValueOnce({ request: {} }).mockRejectedValue({ response: { status: 409 } })
    api.classPage
      .mockResolvedValueOnce(other)
      .mockResolvedValueOnce(other)
      .mockResolvedValueOnce(classPage(5, { description: 'First.', detailsRevision: 'later' }))
    async function submit(text: string) {
      await wrapper.get('form textarea').setValue(text)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
    }
    await submit('First.')
    await submit('Second.')
    await buttonNamed(wrapper, 'Review saved details').trigger('click')
    await flushPromises()
    await submit('Third.')
    expect(api.saveDetails.mock.calls.map(([, , revision]) => revision)).toEqual([
      'class-revision',
      'class-revision',
      'other',
    ])
  })

  it.each([
    { way: 'details', text: 'First version. And a second sentence.', classVersions: [undefined, undefined] },
    // Publishing names the version of the class it was asked for as well.
    { way: 'publish', text: 'First version.', classVersions: ['class-version', 'own-version'] },
  ])('goes on after its own details save whose answer was lost ($way)', async ({ way, text, classVersions }) => {
    const stored = { ...READY_DRAFT, description: 'First version.', detailsRevision: 'own', updatedAt: 'own-version' }
    api.classPage.mockResolvedValueOnce(READY_DRAFT).mockResolvedValueOnce(stored)
    api.saveDetails
      .mockRejectedValueOnce({ request: {} })
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockImplementationOnce(async (_id, payload: object) => ({ ...stored, ...payload, updatedAt: 'saved' }))
    api.publish.mockResolvedValue({ ...stored, status: 'PUBLISHED' })
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    const description = wrapper.get<HTMLTextAreaElement>('form textarea')
    await description.setValue('First version.')
    if (way === 'publish') await wrapper.get('[data-testid="publish-class"]').trigger('click')
    const save = async () => {
      if (way === 'publish') await wrapper.get('[data-testid="publish-class-confirm"]').trigger('click')
      else await wrapper.get('form').trigger('submit')
      await flushPromises()
    }

    await save()
    await description.setValue(text)
    await save()
    expect(api.saveDetails.mock.calls.slice(1).map((call) => call.slice(1))).toEqual([
      [expect.objectContaining({ description: text }), 'class-revision', classVersions[0]],
      [expect.objectContaining({ description: text }), 'own', classVersions[1]],
    ])
    expect(description.element.value).toBe(text)
    expect(wrapper.text()).not.toContain('Another admin changed this class')
    expect(api.publish.mock.calls).toEqual(way === 'publish' ? [[5, 'saved']] : [])
  })

  it('requires a new confirmation if a lesson was republished after a lost details save', async () => {
    const latest = {
      ...READY_DRAFT,
      description: 'My edit.',
      updatedAt: 'new-class-version',
      detailsRevision: 'my-edit',
      units: [
        {
          ...FIRST_UNIT,
          lessons: FIRST_UNIT.lessons.map((row) => (row.id === 11 ? { ...row, updatedAt: 'republished' } : row)),
        },
        SECOND_UNIT,
      ],
    }
    api.classPage.mockResolvedValueOnce(READY_DRAFT).mockResolvedValue(latest)
    api.saveDetails.mockRejectedValueOnce({ request: {} }).mockRejectedValueOnce({ response: { status: 409 } })
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue(latest.description)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await confirmClassPublication(wrapper)

    // Our details were saved, but the original confirmation did not include the new lesson content.
    expect(api.saveDetails).toHaveBeenCalledTimes(2)
    expect(api.publish).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="publish-class-dialog"]').exists()).toBe(false)
    await buttonNamed(wrapper, 'Review saved details').trigger('click')
    await flushPromises()
    api.publish.mockResolvedValueOnce({ ...latest, status: 'PUBLISHED' })
    await confirmClassPublication(wrapper)
    expect(api.publish).toHaveBeenCalledExactlyOnceWith(5, latest.updatedAt)
  })

  it('does not overwrite newer edits reverted to the pre-save value while saveDetails is in flight', async () => {
    const save = deferred<ClassPage>()
    api.saveDetails.mockReturnValueOnce(save.promise)
    const { wrapper } = await mountPage('/admin/content/classes/5/details')

    const title = wrapper.get<HTMLInputElement>('[data-testid="class-title"]')
    const originalTitle = title.element.value
    const fields = wrapper.getComponent(ClassDetailsFields)
    const initialModel = fields.props('modelValue')
    await title.setValue('Updated Class Title')
    await wrapper.get('form').trigger('submit')
    // Simulate a concurrent form update reverting to the pre-save value before the in-flight save settles.
    fields.vm.$emit('update:modelValue', { ...initialModel, title: originalTitle })
    await wrapper.vm.$nextTick()

    save.resolve(classPage(5, { title: 'Updated Class Title' }))
    await flushPromises()

    expect(title.element.value).toBe(originalTitle)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="save-details"]').element.disabled).toBe(false)
  })

  it('asks for a title when it is emptied, and saves nothing until it has one', async () => {
    const { wrapper } = await mountPage('/admin/content/classes/5/details')

    await wrapper.get('[data-testid="class-title"]').setValue('  ')
    await wrapper.get('[data-testid="class-title"]').trigger('blur')
    expect(wrapper.get('form [role="alert"]').text()).toBe('Add a class title.')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="save-details"]').element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(api.saveDetails).not.toHaveBeenCalled()
  })

  it('asks before leaving the class with unsaved details, and leaves only when told', async () => {
    const { wrapper, router } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('Words for campus life.')

    // The Lessons tab keeps the form: no question.
    await router.push('/admin/content/classes/5')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)

    await router.push('/admin/content')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5')
    expect(confirmDialog(wrapper).text()).toContain('Leave without saving?')
    expect(confirmDialog(wrapper).text()).toContain(
      'This class has changes you haven’t saved. Keep editing to save them, or leave and lose them.',
    )
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep editing')
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Leave without saving')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5')

    await router.push('/admin/content')
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content')
    expect(api.saveDetails).not.toHaveBeenCalled()
  })

  it('limits discard confirmation to the destination the editor agreed to', async () => {
    const { wrapper, router } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('Keep this draft')
    await router.push('/admin/content')
    const destination = deferred<boolean>()
    router.beforeResolve((to) => (to.name === 'admin-classes' ? destination.promise : true))
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    await router.push('/admin/content/classes/6')
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/details')
    expect(confirmDialog(wrapper).text()).toContain('Leave without saving?')
  })

  it('waits for a details save before allowing another class write on the Lessons tab', async () => {
    const course = draft({ units: [FIRST_UNIT] })
    const save = deferred<ClassPage>()
    api.classPage.mockResolvedValue(course)
    api.saveDetails.mockReturnValueOnce(save.promise)
    const { wrapper, router } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('New description')
    await wrapper.get('form').trigger('submit')
    await router.push('/admin/content/classes/5')
    await flushPromises()
    const actions = wrapper.findAll<HTMLButtonElement>('.authoring-card button')
    // Between them, the icon buttons that move the second and third lesson earlier.
    expect(actions.map((button) => button.text()).filter(Boolean)).toEqual(['Add unit', 'Rename', 'Add lesson'])
    expect(actions.every((button) => button.element.disabled)).toBe(true)
    save.resolve({ ...course, description: 'New description' })
    await flushPromises()
    expect(actions.every((button) => !button.element.disabled)).toBe(true)
  })

  it.each(['success', 'failure'])(
    'holds the Lessons tab and class actions until a move finishes with %s',
    async (outcome) => {
      const pending = deferred<ClassPage>()
      api.moveLessonEarlier.mockReturnValueOnce(pending.promise)
      const { wrapper, router } = await mountPage()
      const archive = wrapper.get<HTMLButtonElement>('[data-testid="archive-class"]')
      await wrapper.get('[data-testid="move-earlier-12"]').trigger('click')
      expect(archive.element.disabled).toBe(true)
      expect(wrapper.get('.route-tab[aria-disabled="true"]').text()).toBe('Details')
      expect(wrapper.get<HTMLButtonElement>('button[aria-label="Rename First Conversations"]').element.disabled).toBe(
        true,
      )
      await router.push('/admin/content/classes/5/details')
      expect(router.currentRoute.value.path).toBe('/admin/content/classes/5')
      if (outcome === 'success') {
        const lessons = [1, 0, 2].map((index) => itemAt(FIRST_UNIT.lessons, index))
        pending.resolve(classPage(5, { units: [{ ...FIRST_UNIT, lessons }, SECOND_UNIT], updatedAt: 'moved' }))
      } else pending.reject(new Error('offline'))
      await flushPromises()
      expect(archive.element.disabled).toBe(false)
      if (outcome === 'success') {
        expect(wrapper.get('[data-testid="class-lesson"]').text()).toContain('Room Numbers')
        api.archive.mockResolvedValueOnce(classPage(5, { status: 'ARCHIVED' }))
        await archive.trigger('click')
        await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
        await flushPromises()
        expect(api.archive).toHaveBeenCalledWith(5, 'moved')
      } else {
        expect(wrapper.get('[role="alert"]').text()).toContain('The lesson could not be moved.')
        expect(wrapper.get<HTMLButtonElement>('[data-testid="move-earlier-12"]').element.disabled).toBe(false)
      }
      await router.push('/admin/content/classes/5/details')
      expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/details')
    },
  )

  it('keeps the details typed on the Details tab when a unit is added on the Lessons tab', async () => {
    api.classPage.mockResolvedValue(draft())
    api.addUnit.mockResolvedValue(
      draft({ units: [{ id: 72, updatedAt: 'unit-version', title: 'At the Hawker Stall', lessons: [] }] }),
    )
    const { wrapper, router } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('Order at hawker stalls.')

    await router.push('/admin/content/classes/5')
    await flushPromises()
    await wrapper.get('[data-testid="add-first-unit"]').trigger('click')
    await wrapper.get('[data-testid="unit-dialog"] input').setValue('At the Hawker Stall')
    await wrapper.get('[data-testid="unit-dialog"] form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Unit added.')
    expect(wrapper.get('[data-testid="class-unit"]').text()).toContain('At the Hawker Stall')

    await router.push('/admin/content/classes/5/details')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('form textarea').element.value).toBe('Order at hawker stalls.')
  })

  it('adds a lesson and opens it in the editor, saying it was just created', async () => {
    api.addLesson.mockResolvedValue(draftLesson({ lessonId: 21 }))
    const { wrapper, router } = await mountPage()

    await wrapper.get('button[aria-label="Add lesson to Campus Life"]').trigger('click')
    const dialog = wrapper.get('[data-testid="unit-dialog"]')
    expect(dialog.get('h2').text()).toBe('Add a lesson')
    await dialog.get('input').setValue('Finding Places')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(api.addLesson).toHaveBeenCalledWith(71, 'Finding Places', expect.any(String))
    expect(router.currentRoute.value.fullPath).toBe('/admin/content/classes/5/lessons/21?created=1')
  })

  it('keeps unsaved details and translates a failed save when the language changes', async () => {
    api.saveDetails.mockRejectedValue(new Error('offline'))
    const { wrapper } = await mountPage('/admin/content/classes/5/details')
    const description = wrapper.get<HTMLTextAreaElement>('form textarea')
    await description.setValue('My draft text')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const notice = wrapper.get('.data-notice')
    expect(notice.text()).toContain('The changes could not be saved.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(notice.text()).toContain('Perubahan tidak dapat disimpan.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(notice.text()).toContain('无法保存修改。')
    expect(description.element.value).toBe('My draft text')
    expect(api.saveDetails).toHaveBeenCalledOnce()
  })

  it('shows the created lesson when unsaved class details keep the editor from opening', async () => {
    const unit: AdminUnit = { id: 72, updatedAt: 'unit-version', title: 'At the Hawker Stall', lessons: [] }
    const added = {
      id: 90,
      title: 'Ordering lunch',
      status: 'DRAFT',
      updatedAt: 'lesson-version',
      hasUnpublishedChanges: false,
    } as const
    api.classPage.mockResolvedValueOnce(draft({ units: [unit] }))
    api.classPage.mockResolvedValue(draft({ units: [{ ...unit, lessons: [added] }], lessonCount: 1 }))
    api.addLesson.mockResolvedValue(draftLesson({ lessonId: added.id }))
    const { wrapper, router } = await mountPage('/admin/content/classes/5/details')
    await wrapper.get('form textarea').setValue('Order at hawker stalls.')
    await router.push('/admin/content/classes/5')
    await flushPromises()
    await buttonNamed(wrapper, 'Add lesson').trigger('click')
    const dialog = wrapper.get('[data-testid="unit-dialog"]')
    await dialog.get('input').setValue(added.title)
    await dialog.get('form').trigger('submit')
    await flushPromises()

    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get('[data-testid="class-lesson"] a').attributes('href')).toBe('/admin/content/classes/5/lessons/90')
    expect(api.addLesson).toHaveBeenCalledTimes(1)
    await router.push('/admin/content/classes/5/details')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('form textarea').element.value).toBe('Order at hawker stalls.')
  })

  it.each([true, false])('keeps class edits until the save settles before leaving (saved: %s)', async (success) => {
    const saved = deferred<ClassPage>()
    api.saveDetails.mockReturnValueOnce(saved.promise)
    const source = '/admin/content/classes/5/details'
    const target = '/admin/content/classes/6/details'
    const { wrapper, router } = await mountPage(source)
    await wrapper.get('form textarea').setValue('Words for campus life.')
    await wrapper.get('form').trigger('submit')

    const navigation = router.push(target)
    await flushPromises()
    if (success) saved.resolve(classPage(5, { description: 'Words for campus life.' }))
    else saved.reject(new Error('save failed'))
    await navigation
    await flushPromises()

    expect(api.saveDetails).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe(success ? target : source)
    if (success) {
      expect(wrapper.get('h1').text()).toBe('Class 6')
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    } else {
      expect(wrapper.get<HTMLTextAreaElement>('form textarea').element.value).toBe('Words for campus life.')
      expect(wrapper.text()).toContain('The changes could not be saved.')
    }
  })

  it('offers only the way back to Classes when there is no such class', async () => {
    api.classPage.mockRejectedValueOnce(apiStatusError(404, 'Class was not found.'))
    const { wrapper } = await mountPage()
    expect(wrapper.text()).toContain('Class was not found.')
    expect(wrapper.get('a.btn-primary').attributes('href')).toBe('/admin/content')
    expect(wrapper.text()).not.toContain('Try again')
  })

  it('offers a retry and the way back to Classes when the class cannot be loaded', async () => {
    api.classPage.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage()

    expect(wrapper.text()).toContain('This class could not be loaded')
    expect(wrapper.get('a.btn-primary').attributes('href')).toBe('/admin/content')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Mandarin for Campus Life')
  })
})
