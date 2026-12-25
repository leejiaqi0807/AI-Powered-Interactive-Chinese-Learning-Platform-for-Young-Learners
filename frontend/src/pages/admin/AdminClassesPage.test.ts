import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { adminClassesApi } from '@/api/adminClasses'
import type { publicClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import type { adminLearningApi } from '@/api/learn'
import * as contentCounts from '@/components/admin/adminContentCounts'
import { i18n } from '@/plugins/i18n'
import { buttonNamed, deferred, pageOf } from '@/test/helpers'
import { adminPath, adminUnit } from '@/test/learnFixtures'
import { mountAtRoute } from '@/test/routes'
import type { PageResponse } from '@/types/api'
import type { AdminClassPage, AdminContentRow } from '@/types/adminClasses'

const api = vi.hoisted(() => ({
  list: vi.fn<typeof adminClassesApi.list>(),
  create: vi.fn<typeof adminClassesApi.create>(),
  topics: vi.fn<typeof publicClassesApi.topics>(),
  path: vi.fn<typeof adminLearningApi.path>(),
}))

vi.mock('@/api/adminClasses', () => ({ adminClassesApi: { list: api.list, create: api.create } }))
vi.mock('@/api/classes', () => ({ publicClassesApi: { topics: api.topics } }))
vi.mock('@/api/learn', () => ({ adminLearningApi: { path: api.path } }))

import AdminClassesPage from './AdminClassesPage.vue'

const ROWS: AdminContentRow[] = [
  {
    type: 'CLASS',
    id: 5,
    title: 'Mandarin for Campus Life',
    classId: 5,
    classTitle: null,
    status: 'PUBLISHED',
    updatedAt: '2026-05-18T10:00:00',
    hasUnpublishedChanges: false,
  },
  {
    type: 'LESSON',
    id: 31,
    title: 'Lantern Festival',
    classId: 6,
    classTitle: 'Chinese Culture and Festivals',
    status: 'DRAFT',
    updatedAt: '2026-05-17T09:00:00',
    hasUnpublishedChanges: false,
  },
]

function created(id: number, title: string): AdminClassPage {
  return {
    id,
    title,
    description: null,
    category: null,
    bestAfterUnit: null,
    status: 'DRAFT',
    lessonCount: 0,
    learnersJoined: 0,
    units: [],
    canPublish: false,
    detailsRevision: 'class-revision',
    updatedAt: 'class-version',
  }
}

function mountPage(path = '/admin/content', options = {}) {
  return mountAtRoute(AdminClassesPage, path, options)
}

type Page = Awaited<ReturnType<typeof mountPage>>['wrapper']

const dialog = (wrapper: Page) => wrapper.get('[data-testid="new-class-dialog"]')

describe('AdminClassesPage', () => {
  beforeEach(() => {
    vi.spyOn(contentCounts, 'reloadContentCounts').mockResolvedValue()
    Object.values(api).forEach((fn) => fn.mockReset())
    api.list.mockResolvedValue(pageOf(ROWS, 0, 81))
    api.topics.mockResolvedValue([
      { id: 1, name: 'Daily life' },
      { id: 2, name: 'Study or exchange' },
    ])
    api.path.mockResolvedValue(adminPath([adminUnit(3, 'First sentences')]))
  })

  it('lists classes and lessons with their type, class, status and date, each opening its page (A3.01)', async () => {
    const { wrapper, router } = await mountPage()

    expect(api.list).toHaveBeenCalledWith({ keyword: undefined, type: undefined, status: undefined, page: 0, size: 10 })
    const rows = wrapper.findAll('[data-testid="admin-classes-row"]')
    expect(rows[0]!.findAll('td').map((cell) => cell.text())).toEqual([
      'Mandarin for Campus Life',
      'Class',
      '—',
      'Published',
      '18 May',
      'Open',
    ])
    expect(rows[1]!.text()).toContain('Chinese Culture and Festivals')
    expect(rows[1]!.text()).toContain('Draft')
    // A class opens its class page; a lesson its editor, drafts included.
    expect(rows[0]!.get('a').attributes('href')).toBe('/admin/content/classes/5')
    expect(rows[1]!.get('a').attributes('href')).toBe('/admin/content/classes/6/lessons/31')
    expect(rows[1]!.get('a').attributes('aria-label')).toBe('Open Lantern Festival')

    await rows[1]!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/admin/content/classes/6/lessons/31')
  })

  it('says which live lesson has edits that learners do not see yet', async () => {
    const live: AdminContentRow = { ...ROWS[1]!, id: 32, status: 'PUBLISHED', hasUnpublishedChanges: true }
    api.list.mockResolvedValue(pageOf([live, ...ROWS]))
    const { wrapper } = await mountPage()
    const status = wrapper.findAll('[data-testid="admin-classes-row"]').map((row) => row.findAll('td')[3]!.text())
    expect(status).toEqual([expect.stringMatching(/^Published\s*Unpublished changes$/), 'Published', 'Draft'])
  })

  it('puts New class at the right end of the tab row, and pages without a second count', async () => {
    const { wrapper } = await mountPage()

    expect(wrapper.get('.route-tabs-meta [data-testid="admin-classes-new"]').text()).toBe('New class')
    expect(wrapper.get('.admin-filters').find('button').exists()).toBe(false)
    // The Classes tab's Count badge says how many there are: the pager says only where the list is.
    expect(wrapper.get('.pagination-info').text()).toBe('Page 1 of 9')
  })

  it.each([true, false])(
    'applies a pending search only if the editor navigation is cancelled (opens: %s)',
    async (opens) => {
      const { wrapper, router } = await mountPage()
      const editorReady = deferred<boolean>()
      router.beforeResolve((to) => (to.name === 'admin-class' ? editorReady.promise : true))

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        await wrapper.get('input[type="search"]').setValue('Campus')
        await wrapper.get('[data-testid="admin-classes-row"] a').trigger('click')
        await flushPromises()
        await vi.runOnlyPendingTimersAsync()
        editorReady.resolve(opens)
        await flushPromises()
        await vi.advanceTimersByTimeAsync(300)
        await flushPromises()
        expect(router.currentRoute.value.fullPath).toBe(opens ? '/admin/content/classes/5' : '/admin/content?q=Campus')
      } finally {
        editorReady.resolve(opens)
      }
    },
  )

  it('does not replace a dashboard navigation when the class list is about to step back from an empty page', async () => {
    const response = deferred<PageResponse<AdminContentRow>>()
    api.list.mockReturnValueOnce(response.promise)
    const { router } = await mountPage('/admin/content?page=2')
    const destination = deferred<void>()
    router.beforeResolve((to) => (to.name === 'admin-dashboard' ? destination.promise : true))
    const navigation = router.push('/admin/dashboard')
    await flushPromises()
    response.resolve(pageOf([], 1, 10))
    await flushPromises()
    destination.resolve()
    await navigation

    expect(router.currentRoute.value.fullPath).toBe('/admin/dashboard')
    expect(api.list).toHaveBeenCalledOnce()
  })

  it('filters by every status, archived classes included', async () => {
    const { wrapper } = await mountPage()

    const options = wrapper.get('[data-testid="admin-classes-status"]').findAll('option')
    expect(options.map((option) => option.text())).toEqual(['All statuses', 'Published', 'Draft', 'Archived'])
  })

  it('keeps the search being typed when a status filter updates the address', async () => {
    const { wrapper, router } = await mountPage()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const search = wrapper.get<HTMLInputElement>('input[type="search"]')
    await search.setValue('Campus')
    await wrapper.get('[data-testid="admin-classes-status"]').setValue('DRAFT')
    await flushPromises()
    expect(search.element.value).toBe('Campus')

    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ q: 'Campus', status: 'DRAFT' })
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: 'Campus', status: 'DRAFT' }))
  })

  it('restores a saved search and its page when Back is used during typing', async () => {
    const { wrapper, router } = await mountPage('/admin/content?q=Campus&page=2')
    await router.push('/admin/content?q=Food')
    await flushPromises()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const search = wrapper.get<HTMLInputElement>('input[type="search"]')
    await search.setValue('Unfinished')
    router.back()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    expect(search.element.value).toBe('Campus')
    expect(router.currentRoute.value.query).toEqual({ q: 'Campus', page: '2' })
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: 'Campus', page: 1 }))
  })

  it('keeps its filters in the address and starts over from the first page when one changes', async () => {
    const { wrapper, router } = await mountPage('/admin/content?type=LESSON&status=DRAFT&page=2')

    expect(api.list).toHaveBeenLastCalledWith({
      keyword: undefined,
      type: 'LESSON',
      status: 'DRAFT',
      page: 1,
      size: 10,
    })
    expect(wrapper.get<HTMLSelectElement>('[data-testid="admin-classes-type"]').element.value).toBe('LESSON')

    await wrapper.get('[data-testid="admin-classes-status"]').setValue('PUBLISHED')
    await flushPromises()
    expect(api.list).toHaveBeenLastCalledWith({
      keyword: undefined,
      type: 'LESSON',
      status: 'PUBLISHED',
      page: 0,
      size: 10,
    })
    expect(router.currentRoute.value.query).toEqual({ type: 'LESSON', status: 'PUBLISHED' })
  })

  it('follows the address when the sidebar opens the page again without filters', async () => {
    const { wrapper, router } = await mountPage('/admin/content?status=ARCHIVED')

    await router.push('/admin/content')
    await flushPromises()

    expect(api.list).toHaveBeenLastCalledWith({
      keyword: undefined,
      type: undefined,
      status: undefined,
      page: 0,
      size: 10,
    })
    expect(wrapper.get<HTMLSelectElement>('[data-testid="admin-classes-status"]').element.selectedIndex).toBe(0)
  })

  it('says when a search finds nothing and offers Clear search (A3.02)', async () => {
    api.list.mockResolvedValueOnce(pageOf([], 0, 0))
    const { wrapper, router } = await mountPage('/admin/content?q=Calligraphy', { attachTo: document.body })

    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ keyword: 'Calligraphy' }))
    expect(wrapper.text()).toContain('No classes or lessons match “Calligraphy”')
    expect(wrapper.text()).toContain('Check the spelling, or clear the search to see all content.')
    const clear = wrapper.get('[data-testid="admin-classes-clear"]')
    expect(clear.text()).toBe('Clear search')
    expect(clear.classes()).toContain('btn-secondary')

    await clear.trigger('click')
    await flushPromises()
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: undefined }))
    expect(router.currentRoute.value.query).toEqual({})
    expect(wrapper.findAll('[data-testid="admin-classes-row"]')).toHaveLength(2)
    // The button went with the empty state.
    expect(document.activeElement).toBe(wrapper.get('#admin-classes-search').element)
    wrapper.unmount()
  })

  it('offers Clear filters when the type or status leaves nothing', async () => {
    api.list.mockResolvedValue(pageOf([], 0, 0))
    const { wrapper } = await mountPage('/admin/content?status=ARCHIVED')

    expect(wrapper.text()).toContain('No classes or lessons match')
    expect(wrapper.get('[data-testid="admin-classes-clear"]').text()).toBe('Clear filters')
  })

  it('starts the platform’s first class from the empty list', async () => {
    api.list.mockResolvedValue(pageOf([], 0, 0))
    const { wrapper } = await mountPage()

    const empty = wrapper.get('.state-panel')
    expect(empty.text()).toContain('No classes yet')
    const start = empty.get('button')
    expect(start.text()).toBe('New class')
    expect(start.classes()).toContain('btn-primary')
    await start.trigger('click')
    expect(dialog(wrapper).get('h2').text()).toBe('New class')
  })

  it('creates a draft class from New class and opens it (A3.03)', async () => {
    api.create.mockResolvedValue(created(9, 'Hawker Food Mandarin'))
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
    await flushPromises()
    expect(dialog(wrapper).text()).toContain('It starts as a draft.')
    // The dialog renders again on every change, so each field is looked up when it is used.
    const select = (index: number) => dialog(wrapper).findAll('select')[index]!
    expect(
      select(0)
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(['Not set', 'Daily life', 'Study or exchange'])
    const bestAfterOptions = select(1)
      .findAll('option')
      .map((option) => option.text())
    expect(bestAfterOptions).toContain('Unit 3 · First sentences')
    expect(bestAfterOptions).toContain('Unit 4')

    await dialog(wrapper).get('[data-testid="class-title"]').setValue('  Hawker Food Mandarin ')
    await dialog(wrapper).get('textarea').setValue('Order at hawker stalls.')
    await select(0).setValue(1)
    await select(1).setValue(3)
    await dialog(wrapper).get('form').trigger('submit')
    await flushPromises()

    expect(api.create).toHaveBeenCalledWith(
      {
        title: 'Hawker Food Mandarin',
        description: 'Order at hawker stalls.',
        categoryId: 1,
        bestAfterUnit: 3,
      },
      expect.any(String),
    )
    expect(router.currentRoute.value.fullPath).toBe('/admin/content/classes/9')
  })

  it('asks for a title before it creates the class, and holds Create class back until there is one (A3.04)', async () => {
    const { wrapper } = await mountPage()

    await wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
    await dialog(wrapper).get('form').trigger('submit')

    expect(api.create).not.toHaveBeenCalled()
    expect(dialog(wrapper).get('[role="alert"]').text()).toBe('Add a class title.')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="new-class-create"]').element.disabled).toBe(true)

    await dialog(wrapper).get('[data-testid="class-title"]').setValue('Hawker Food Mandarin')
    expect(dialog(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="new-class-create"]').element.disabled).toBe(false)
  })

  it('keeps the dialog open with the reason when the class cannot be created', async () => {
    api.create.mockRejectedValue({
      response: { status: 400, data: { message: 'Selected learning category does not exist.' } },
    })
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
    await dialog(wrapper).get('[data-testid="class-title"]').setValue('Hawker Food Mandarin')
    await dialog(wrapper).get('form').trigger('submit')
    await flushPromises()

    expect(dialog(wrapper).get('[role="alert"]').text()).toBe('Selected learning category does not exist.')
    expect(router.currentRoute.value.path).toBe('/admin/content')
  })

  async function submitClass(path?: string) {
    const page = await mountPage(path)
    await page.wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
    await dialog(page.wrapper).get('[data-testid="class-title"]').setValue('Campus')
    await dialog(page.wrapper).get('form').trigger('submit')
    return page
  }

  it.each(['success', 'failure'])('ignores a late creation %s after switching accounts', async (outcome) => {
    const pending = deferred<AdminClassPage>()
    api.create.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await submitClass()
    expect(api.create).toHaveBeenCalledOnce()
    setAccessToken('new-session')
    onTestFinished(() => setAccessToken(null))
    if (outcome === 'success') pending.resolve(created(12, 'Campus'))
    else pending.reject(new Error('offline'))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/admin/content')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(api.list).toHaveBeenCalledOnce()
  })

  it.each(['aborted', 'rejected'])(
    'opens a created class after %s navigation without creating another',
    async (mode) => {
      const pending = deferred<AdminClassPage>()
      api.create.mockReturnValueOnce(pending.promise)
      const { wrapper, router } = await submitClass()
      const unblock = router.beforeResolve(() => {
        if (mode === 'aborted') return false
        throw new Error('could not load editor')
      })
      router.onError(() => undefined)
      pending.resolve(created(12, 'Campus'))
      await flushPromises()
      expect(wrapper.find('[data-testid="new-class-dialog"]').exists()).toBe(false)
      expect(wrapper.get('.data-notice').text()).toContain('“Campus” created.')
      unblock()
      await wrapper.get('.data-notice button').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/admin/content/classes/12')
      expect(api.create).toHaveBeenCalledOnce()
    },
  )

  it('asks before a new class with typed details is dropped, by the dialog or by leaving the page', async () => {
    const { wrapper, router } = await mountPage()
    const open = () => wrapper.find('[data-testid="new-class-dialog"]').exists()
    await wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
    await buttonNamed(dialog(wrapper), 'Cancel').trigger('click')
    expect(open()).toBe(false)

    await wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
    await dialog(wrapper).get('[data-testid="class-title"]').setValue('Hawker Food Mandarin')
    await buttonNamed(dialog(wrapper), 'Cancel').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Leave without saving?')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(dialog(wrapper).get<HTMLInputElement>('[data-testid="class-title"]').element.value).toBe(
      'Hawker Food Mandarin',
    )

    await router.push('/admin/users')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/users')
    expect(api.create).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'refreshes the list and total after an unconfirmed class creation (filtered: %s)',
    async (filtered) => {
      api.create.mockRejectedValueOnce({ request: {} })
      const { wrapper } = await submitClass(filtered ? '/admin/content?status=PUBLISHED' : undefined)
      await flushPromises()
      const loads = api.list.mock.calls.length
      await buttonNamed(dialog(wrapper), 'Cancel').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="new-class-dialog"]').exists()).toBe(false)
      expect(api.list).toHaveBeenCalledTimes(loads + 1)
      const totalRequests = vi
        .mocked(contentCounts.reloadContentCounts)
        .mock.calls.filter(([options]) => options?.only === 'classes')
      expect(totalRequests).toHaveLength(filtered ? 1 : 0)
    },
  )

  it('translates a class creation failure without losing the title or sending again', async () => {
    api.create.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await submitClass()
    await flushPromises()
    expect(dialog(wrapper).get('[role="alert"]').text()).toBe('The class could not be created.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(dialog(wrapper).get('[role="alert"]').text()).toBe('Kelas tidak dapat dicipta.')
    expect(dialog(wrapper).get<HTMLInputElement>('[data-testid="class-title"]').element.value).toBe('Campus')
    expect(api.create).toHaveBeenCalledOnce()
  })

  it('says once that a class was deleted, and takes that out of the address', async () => {
    const { wrapper, router } = await mountPage('/admin/content?deleted=Hawker%20Food%20Mandarin')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast"]').text()).toBe('“Hawker Food Mandarin” deleted.')
    expect(router.currentRoute.value.query.deleted).toBeUndefined()
  })

  it.each([
    ['saved', false, 1],
    ['lost', false, 1],
    ['refused', false, 0],
    ['saved', true, 0],
    ['lost', true, 0],
  ] as const)(
    'updates shared totals after leaving during creation (%s, switched account: %s)',
    async (outcome, switchSession, expectedReloads) => {
      const reloadSpy = vi.mocked(contentCounts.reloadContentCounts)
      const pending = deferred<AdminClassPage>()
      api.create.mockReturnValueOnce(pending.promise)
      const { wrapper } = await mountPage()
      reloadSpy.mockClear()

      await wrapper.get('[data-testid="admin-classes-new"]').trigger('click')
      await dialog(wrapper).get('[data-testid="class-title"]').setValue('In-flight class')
      await dialog(wrapper).get('form').trigger('submit')
      wrapper.unmount()
      if (switchSession) {
        setAccessToken('another-admin-session')
        onTestFinished(() => setAccessToken(null))
      }
      if (outcome === 'saved') pending.resolve(created(12, 'In-flight class'))
      else pending.reject(outcome === 'lost' ? new Error('Offline') : { response: { status: 422 } })
      await flushPromises()

      expect(reloadSpy).toHaveBeenCalledTimes(expectedReloads)
      if (expectedReloads > 0) {
        expect(reloadSpy).toHaveBeenCalledWith({ only: 'classes' })
      }
    },
  )
})
