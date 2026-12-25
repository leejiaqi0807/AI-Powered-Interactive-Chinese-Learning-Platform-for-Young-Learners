import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { adminLearningApi } from '@/api/learn'
import { i18n } from '@/plugins/i18n'
import * as contentCounts from '@/components/admin/adminContentCounts'
import { buttonNamed, deferred, pageOf } from '@/test/helpers'
import { adminPracticeItem, tracingSet } from '@/test/learnFixtures'
import { mountAtRoute } from '@/test/routes'
import type { AdminPracticeSetDetail, AdminPracticeSetRow } from '@/types/learn'

const api = vi.hoisted(() => ({
  practiceSets: vi.fn<typeof adminLearningApi.practiceSets>(),
  practiceSet: vi.fn<typeof adminLearningApi.practiceSet>(),
  savePracticeSet: vi.fn<typeof adminLearningApi.savePracticeSet>(),
  changePracticeSet: vi.fn<typeof adminLearningApi.changePracticeSet>(),
}))

vi.mock('@/api/learn', () => ({ adminLearningApi: api }))

import AdminPracticeLibraryPage from './AdminPracticeLibraryPage.vue'

const publishedSet = {
  id: 4,
  type: 'LISTENING',
  title: 'Ordering food',
  hskLevel: 1,
  status: 'PUBLISHED',
} satisfies Omit<AdminPracticeSetRow, 'updatedAt'>
const row: AdminPracticeSetRow = { ...publishedSet, updatedAt: new Date(2026, 4, 10, 12).toISOString() }
const archivedRow: AdminPracticeSetRow = { ...row, status: 'ARCHIVED' }
const otherRow: AdminPracticeSetRow = { ...row, id: 5, title: 'Numbers 1 to 10', status: 'DRAFT' }

function detail(overrides: Partial<AdminPracticeSetDetail> = {}): AdminPracticeSetDetail {
  return {
    revision: 'listening-revision',
    updatedAt: row.updatedAt,
    ...publishedSet,
    createdBy: null,
    stage: 'SCAFFOLDED',
    xpReward: 15,
    playedBy: 12,
    items: [
      adminPracticeItem({
        prompt: 'Which one is rice?',
        audioText: '米饭',
        options: [
          { text: '米饭', pinyin: 'mǐfàn' },
          { text: '面条', pinyin: 'miàntiáo' },
        ],
        correctIndex: 0,
      }),
    ],
    strokeCount: null,
    characterStrokes: null,
    history: [
      { action: 'CREATED', actor: null, at: '2026-05-08T03:00:00Z' },
      { action: 'PUBLISHED', actor: null, at: '2026-05-10T03:00:00Z' },
    ],
    ...overrides,
  }
}

/** A set nobody can play yet (A4.17): its history is its creation. */
function draft(overrides: Partial<AdminPracticeSetDetail> = {}): AdminPracticeSetDetail {
  return detail({
    status: 'DRAFT',
    playedBy: 0,
    history: [{ action: 'CREATED', actor: null, at: '2026-05-08T03:00:00Z' }],
    ...overrides,
  })
}

async function mountPage() {
  return (await mountAtRoute(AdminPracticeLibraryPage, '/admin/content/practice')).wrapper
}

/** Mounts the page and opens the first row's set in its drawer. */
async function openFirstSet() {
  const wrapper = await mountPage()
  await wrapper.get('[data-testid="library-row"]').trigger('click')
  await flushPromises()
  return wrapper
}

/** How often the list was asked for. */
function listLoads(): number {
  return api.practiceSets.mock.calls.length
}

function toast(wrapper: VueWrapper) {
  return wrapper.get('[data-testid="toast"]')
}

function footerButtons(wrapper: VueWrapper): string[] {
  return wrapper.findAll('[data-testid="set-details"] .overlay-footer button').map((button) => button.text())
}

/** A new flashcard set with its title and first card, ready to be sent. */
async function nameNewActivity(wrapper: VueWrapper, title: string) {
  await wrapper.get('[data-testid="new-activity"]').trigger('click')
  await wrapper.get('[data-testid="editor-title"]').setValue(title)
  const [chinese, , meaning] = wrapper.findAll('[data-testid="editor-item"] input')
  await chinese!.setValue('茶')
  await meaning!.setValue('tea')
}

/** Restores archived set 4 from its row and opens set `id` in the drawer while the restore is on its way. */
async function restoreThenOpen(id: number, current = detail({ status: 'ARCHIVED' })) {
  const restoration = deferred<AdminPracticeSetDetail>()
  api.changePracticeSet.mockReturnValue(restoration.promise)
  api.practiceSets.mockResolvedValue(pageOf([archivedRow, otherRow]))
  const wrapper = await mountPage()
  await wrapper.get('[data-testid="library-restore"]').trigger('click')
  api.practiceSet.mockResolvedValue(id === 4 ? current : draft({ id: 5, title: 'Numbers 1 to 10' }))
  await wrapper.findAll('[data-testid="library-row"]')[id === 4 ? 0 : 1]!.trigger('click')
  await flushPromises()
  return { wrapper, restoration }
}

describe('AdminPracticeLibraryPage', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    vi.spyOn(contentCounts, 'reloadContentCounts').mockResolvedValue()
    api.practiceSets.mockResolvedValue(pageOf([row]))
    api.practiceSet.mockResolvedValue(detail())
  })

  it('lists the sets by title, type, level, status and date, and filters them by type on the server', async () => {
    const wrapper = await mountPage()

    expect(api.practiceSets).toHaveBeenCalledWith({
      q: undefined,
      type: undefined,
      status: undefined,
      page: 0,
      size: 10,
    })
    expect(wrapper.findAll('.admin-library-table th').map((cell) => cell.text())).toEqual([
      'Title',
      'Type',
      'Level',
      'Status',
      'Updated',
      'Actions',
    ])
    const rows = wrapper.findAll('[data-testid="library-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.findAll('td').map((cell) => cell.text())).toEqual([
      'Ordering food',
      'Listening',
      'HSK 1',
      'Published',
      '10 May',
      'Open',
    ])
    expect(api.practiceSet).not.toHaveBeenCalled()
    expect(wrapper.findAll('#library-type option').map((option) => option.text())).toEqual([
      'All types',
      'Flashcards',
      'Listening',
      'Tracing',
      'Drag & Drop',
      'Matching',
      'Typing',
    ])

    await wrapper.get('#library-type').setValue('TYPING')
    await flushPromises()
    expect(api.practiceSets).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'TYPING', page: 0 }))
  })

  it('counts pages, not activities: the Practice tab already says how many there are', async () => {
    api.practiceSets.mockResolvedValue(pageOf([row], 0, 81))
    const wrapper = await mountPage()

    const pages = wrapper.get('nav[aria-label="Practice library pages"]')
    expect(pages.get('.pagination-info').text()).toBe('Page 1 of 9')
    await pages.get('button[aria-label="Next"]').trigger('click')
    await flushPromises()
    expect(api.practiceSets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, size: 10 }))
  })

  it('names the search that matched nothing; the button says what it clears and is not the primary action', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const wrapper = await mountPage()
    api.practiceSets.mockResolvedValue(pageOf([]))

    await wrapper.get('[data-testid="library-search"]').setValue('  Calligraphy ')
    vi.advanceTimersByTime(300)
    await flushPromises()

    const empty = () => wrapper.get('.state-panel.is-empty')
    const clear = () => wrapper.get('[data-testid="library-clear"]')
    expect(empty().get('h3').text()).toBe('No activities match “Calligraphy”')
    expect(empty().text()).toContain('Check the spelling, or clear the search to see all activities.')
    expect(clear().text()).toBe('Clear search')
    // New activity is this page's primary action; the filters above stay the way forward.
    expect(clear().classes()).toContain('btn-secondary')
    expect(wrapper.get('[data-testid="new-activity"]').classes()).toContain('btn-primary')

    // With a filter as well, the button clears, and says it clears, the filters too.
    await wrapper.get('#library-type').setValue('TRACING')
    await flushPromises()
    expect(empty().get('h3').text()).toBe('No activities match “Calligraphy”')
    expect(empty().text()).toContain('Try another search or clear the filters.')
    expect(clear().text()).toBe('Clear filters')

    api.practiceSets.mockResolvedValue(pageOf([row]))
    await clear().trigger('click')
    await flushPromises()
    expect(api.practiceSets).toHaveBeenLastCalledWith({
      q: undefined,
      type: undefined,
      status: undefined,
      page: 0,
      size: 10,
    })
    expect(wrapper.findAll('[data-testid="library-row"]')).toHaveLength(1)
  })

  it('opens an archived set from the keyboard as a button does: the space bar when it is let go, Enter at once', async () => {
    api.practiceSets.mockResolvedValue(pageOf([archivedRow]))
    for (const [pressed, released] of [
      ['keydown.space', 'keyup.space'],
      ['keyup.enter', 'keydown.enter'],
    ] as const) {
      const wrapper = await mountPage()
      const title = wrapper.get('[data-testid="library-row"] [role="button"]')
      await title.trigger(pressed)
      expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
      await title.trigger('keydown.enter', { repeat: true })
      expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
      await title.trigger(released)
      await flushPromises()
      expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(true)
      wrapper.unmount()
    }
  })

  it('returns to a populated page after restoring the last archived set on the current page', async () => {
    let restored = false
    api.practiceSets.mockImplementation(async ({ page }: { page: number }) => {
      const lastPage = restored ? [] : [archivedRow]
      return pageOf(page === 0 ? [{ ...archivedRow, id: 2 }] : lastPage, page, restored ? 10 : 11)
    })
    api.changePracticeSet.mockImplementation(async () => {
      restored = true
      return draft()
    })
    const wrapper = await mountPage()
    await wrapper.get('#library-status').setValue('ARCHIVED')
    await flushPromises()
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="library-restore"]').trigger('click')
    await flushPromises()

    expect(api.changePracticeSet).toHaveBeenCalledWith('LISTENING', 4, 'restore', row.updatedAt)
    expect(api.practiceSets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, status: 'ARCHIVED' }))
    expect(wrapper.find('[data-testid="library-row"]').exists()).toBe(true)
  })

  it('offers the first activity editor in a library with no data and no filters', async () => {
    api.practiceSets.mockResolvedValue(pageOf([]))
    const wrapper = await mountPage()
    await wrapper.get('.state-panel.is-empty button.btn-primary').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('')
    expect(wrapper.find('[data-testid="library-clear"]').exists()).toBe(false)
  })
  it('says no activity matched the filters when there is no search', async () => {
    const wrapper = await mountPage()
    api.practiceSets.mockResolvedValue(pageOf([]))

    await wrapper.get('#library-status').setValue('ARCHIVED')
    await flushPromises()

    expect(wrapper.get('.state-panel.is-empty h3').text()).toBe('No activities match')
    expect(wrapper.get('[data-testid="library-clear"]').text()).toBe('Clear filters')
  })

  it('shows who played a published set, its history, then Archive, Unpublish and Edit (A4.10)', async () => {
    const wrapper = await openFirstSet()

    expect(api.practiceSet).toHaveBeenCalledWith('LISTENING', 4)
    const drawer = wrapper.get('[data-testid="set-details"]')
    expect(drawer.text()).toContain('Practice activity · Listening')
    expect(drawer.text()).toContain('Played by')
    expect(drawer.text()).toContain('12 learners')
    expect(drawer.text()).toContain('Created as a draft')
    expect(drawer.text()).toContain('MandarinSpark team')
    expect(footerButtons(wrapper)).toEqual(['Archive', 'Unpublish', 'Edit'])
    expect(wrapper.get('[data-testid="set-edit"]').classes()).toContain('btn-primary')
    expect(wrapper.get('[data-testid="set-archive"]').classes()).toContain('btn-ghost')
  })

  it('reloads stale details and the library when a different draft was saved before publishing', async () => {
    const refresh = deferred<AdminPracticeSetDetail>()
    api.practiceSet.mockResolvedValueOnce(draft()).mockReturnValueOnce(refresh.promise)
    api.changePracticeSet.mockRejectedValue({ response: { status: 409 } })
    const wrapper = await openFirstSet()
    const loads = listLoads()
    await wrapper.get('[data-testid="set-publish"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="set-publish"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="set-edit"]').exists()).toBe(false)
    refresh.resolve(draft({ title: 'Revised questions' }))
    await flushPromises()
    expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe('Revised questions')
    expect(wrapper.find('[data-testid="set-details"] .overlay-footer [role="alert"]').exists()).toBe(true)
    expect(listLoads()).toBe(loads + 1)
    expect(api.changePracticeSet).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('shows a draft with its history only, and publishes it at once; Undo unpublishes it (A4.17, A4.18)', async () => {
    api.practiceSet.mockResolvedValue(draft())
    const publishedAt = '2026-05-10T12:00:02.123456+08:00'
    api.changePracticeSet.mockResolvedValue(detail({ updatedAt: publishedAt }))
    const wrapper = await openFirstSet()

    const drawer = wrapper.get('[data-testid="set-details"]')
    // Nobody has played a draft: it has no "Played by".
    expect(drawer.text()).not.toContain('Played by')
    expect(drawer.text()).toContain('Created as a draft')
    expect(footerButtons(wrapper)).toEqual(['Archive', 'Edit', 'Publish'])
    expect(wrapper.get('[data-testid="set-edit"]').classes()).toContain('btn-secondary')
    expect(wrapper.get('[data-testid="set-publish"]').classes()).toContain('btn-primary')

    const loads = listLoads()
    await wrapper.get('[data-testid="set-publish"]').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledWith('LISTENING', 4, 'publish', row.updatedAt)
    // Back on the list, which shows the set's new status.
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
    expect(listLoads()).toBe(loads + 1)
    expect(toast(wrapper).text()).toContain('Ordering food is published. Learners can find it in Practice.')

    api.changePracticeSet.mockResolvedValue(draft())
    await toast(wrapper).get('button').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenLastCalledWith('LISTENING', 4, 'unpublish', publishedAt)
    expect(listLoads()).toBe(loads + 2)
    // The Undo's own toast offers no Undo.
    expect(toast(wrapper).text()).toBe('Unpublished: “Ordering food”.')
  })

  it('reflects an archive confirmed by a later read without offering an unverified Undo', async () => {
    api.changePracticeSet.mockResolvedValueOnce({ ...detail({ status: 'ARCHIVED' }), fromReadback: true })
    const wrapper = await openFirstSet()
    await wrapper.get('[data-testid="set-archive"]').trigger('click')
    await flushPromises()
    expect(toast(wrapper).text()).toBe('Archived: “Ordering food”.')
    expect(toast(wrapper).find('button').exists()).toBe(false)
  })

  it('archives a published set at once, without a question; Undo puts it back published (A4.14)', async () => {
    api.changePracticeSet.mockResolvedValue(detail({ status: 'ARCHIVED' }))
    const wrapper = await openFirstSet()

    await wrapper.get('[data-testid="set-archive"]').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledWith('LISTENING', 4, 'archive', row.updatedAt)
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
    expect(toast(wrapper).text()).toContain('Archived: “Ordering food”.')
    expect(toast(wrapper).get('button').text()).toBe('Undo')

    // Not Restore, which would make it a draft: the server puts it back as it was.
    api.changePracticeSet.mockResolvedValue(detail())
    await toast(wrapper).get('button').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenLastCalledWith('LISTENING', 4, 'unarchive', row.updatedAt)
    expect(toast(wrapper).text()).toBe('Restored: “Ordering food”.')
  })

  it('unpublishes a published set at once; Undo publishes it again (A4.13)', async () => {
    api.changePracticeSet.mockResolvedValue(draft())
    const wrapper = await openFirstSet()

    const loads = listLoads()
    await wrapper.get('[data-testid="set-unpublish"]').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledExactlyOnceWith('LISTENING', 4, 'unpublish', row.updatedAt)
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
    expect(listLoads()).toBe(loads + 1)
    expect(toast(wrapper).text()).toContain('Unpublished: “Ordering food”.')
    expect(toast(wrapper).get('button').text()).toBe('Undo')

    api.changePracticeSet.mockResolvedValue(detail())
    await toast(wrapper).get('button').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenLastCalledWith('LISTENING', 4, 'publish', row.updatedAt)
    // The Undo's own toast offers none.
    expect(toast(wrapper).text()).toBe('Ordering food is published. Learners can find it in Practice.')
  })

  it.each([
    ['DRAFT', 'Ordering food is restored as a draft.'],
    ['PUBLISHED', 'Restored: “Ordering food”.'],
  ] as const)(
    'restores an archived set from its row, as the server puts it back (%s); Undo archives it (A4.14, A4.19)',
    async (status, message) => {
      api.practiceSets.mockResolvedValue(pageOf([archivedRow]))
      api.changePracticeSet.mockResolvedValue(detail({ status }))
      const wrapper = await mountPage()

      // An archived row offers Restore in place of Open.
      const restore = wrapper.get('[data-testid="library-row"] button')
      expect(restore.text()).toBe('Restore')
      expect(restore.attributes('aria-label')).toBe('Restore Ordering food')
      const loads = listLoads()
      await restore.trigger('click')
      await flushPromises()
      expect(api.changePracticeSet).toHaveBeenCalledWith('LISTENING', 4, 'restore', row.updatedAt)
      expect(api.practiceSet).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
      expect(listLoads()).toBe(loads + 1)
      expect(toast(wrapper).text()).toContain(message)

      api.changePracticeSet.mockResolvedValue(detail({ status: 'ARCHIVED' }))
      await toast(wrapper).get('button').trigger('click')
      await flushPromises()
      expect(api.changePracticeSet).toHaveBeenLastCalledWith('LISTENING', 4, 'archive', row.updatedAt)
      expect(toast(wrapper).text()).toBe('Archived: “Ordering food”.')
    },
  )

  it('runs one change at a time: until it is done the drawer stays open and its buttons wait', async () => {
    const publication = deferred<AdminPracticeSetDetail>()
    api.practiceSet.mockResolvedValue(draft())
    api.changePracticeSet.mockReturnValue(publication.promise)
    const wrapper = await openFirstSet()

    await wrapper.get('[data-testid="set-publish"]').trigger('click')
    expect(wrapper.get('[data-testid="set-publish"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="set-edit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="set-details"] button[aria-label="Close"]').attributes('disabled')).toBeDefined()

    publication.resolve(detail())
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
  })

  it('says in the open drawer, not under its scrim, when publishing a set fails, and Publish tries again', async () => {
    api.practiceSet.mockResolvedValue(draft())
    api.changePracticeSet.mockRejectedValue(new Error('offline'))
    const wrapper = await openFirstSet()

    await wrapper.get('[data-testid="set-publish"]').trigger('click')
    await flushPromises()
    // In the footer, by the button pressed: always in view, however long the history above it.
    expect(wrapper.get('[data-testid="set-details"] .overlay-footer [role="alert"]').text()).toBe(
      'Your changes could not be saved. Please try again.',
    )
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)

    api.changePracticeSet.mockResolvedValue(detail())
    await wrapper.get('[data-testid="set-publish"]').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
    expect(toast(wrapper).text()).toContain('Ordering food is published. Learners can find it in Practice.')
  })

  it.each(['archive', 'unpublish'])('says in the open drawer when %s fails', async (action) => {
    api.changePracticeSet.mockRejectedValue(new Error('offline'))
    const wrapper = await openFirstSet()

    await wrapper.get(`[data-testid="set-${action}"]`).trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledWith('LISTENING', 4, action, row.updatedAt)
    expect(wrapper.get('[data-testid="set-details"] .overlay-footer [role="alert"]').text()).toBe(
      'Your changes could not be saved. Please try again.',
    )
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('keeps a failed Restore from the list on the page, where no drawer covers it', async () => {
    api.practiceSets.mockResolvedValue(pageOf([archivedRow]))
    api.changePracticeSet.mockRejectedValue(new Error('offline'))
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="library-restore"]').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenCalledWith('LISTENING', 4, 'restore', row.updatedAt)
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
    expect(wrapper.get('.data-notice').text()).toContain('Your changes could not be saved. Please try again.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('.data-notice').text()).toContain('Perubahan anda tidak dapat disimpan. Sila cuba lagi.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('.data-notice').text()).toContain('无法保存你的修改，请重试。')
    expect(api.changePracticeSet).toHaveBeenCalledOnce()
  })

  it('says on the page when an Undo fails', async () => {
    api.changePracticeSet.mockResolvedValue(detail({ status: 'ARCHIVED' }))
    const wrapper = await openFirstSet()
    await wrapper.get('[data-testid="set-archive"]').trigger('click')
    await flushPromises()

    api.changePracticeSet.mockRejectedValue(new Error('offline'))
    await toast(wrapper).get('button').trigger('click')
    await flushPromises()
    expect(api.changePracticeSet).toHaveBeenLastCalledWith('LISTENING', 4, 'unarchive', row.updatedAt)
    expect(wrapper.get('.data-notice').text()).toContain('Your changes could not be saved. Please try again.')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it.each([
    [4, 'the drawer'],
    [5, 'the page'],
  ])('shows a restore that fails once set %i was opened meanwhile in %s', async (id, where) => {
    const { wrapper, restoration } = await restoreThenOpen(id)

    restoration.reject(new Error('offline'))
    await flushPromises()
    // The restored set's own drawer shows its failure; another set's drawer does not take it, so the page keeps it.
    const inDrawer = wrapper.find('[data-testid="set-details"] .overlay-footer [role="alert"]')
    const onPage = wrapper.find('.data-notice')
    expect(inDrawer.exists()).toBe(where === 'the drawer')
    expect(onPage.exists()).toBe(where === 'the page')
    expect((where === 'the drawer' ? inDrawer : onPage).text()).toContain(
      'Your changes could not be saved. Please try again.',
    )
  })

  it.each([4, 5])('keeps a drawer opened during a restore open when the restore is done: set %i', async (id) => {
    const { wrapper, restoration } = await restoreThenOpen(id)

    restoration.resolve(detail())
    await flushPromises()
    // The restored set's drawer shows its new status without a redundant refetch; another set's drawer is left as it was.
    expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe(id === 4 ? 'Ordering food' : 'Numbers 1 to 10')
    expect(wrapper.get('[data-testid="set-details"] .status-pill').text()).toBe(id === 4 ? 'Published' : 'Draft')
    expect(api.practiceSet).toHaveBeenCalledTimes(1)
    expect(toast(wrapper).text()).toContain('Restored: “Ordering food”.')
  })

  it.each(['drawer', 'list'])(
    'keeps an edit seen in the %s before an older restore receipt is applied',
    async (source) => {
      const current = detail({ title: 'Edited after restore', updatedAt: '2026-05-14T09:00:00Z' })
      const { wrapper, restoration } = await restoreThenOpen(4, source === 'drawer' ? current : undefined)
      api.practiceSet.mockResolvedValue(current)
      api.practiceSets.mockResolvedValue(pageOf(source === 'list' ? [current] : []))
      restoration.resolve(draft({ updatedAt: '2026-05-14T08:59:59Z' }))
      await flushPromises()

      expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe(current.title)
      expect(wrapper.get('[data-testid="set-details"] .status-pill').text()).toBe('Published')
      expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
      expect(api.changePracticeSet).toHaveBeenCalledOnce()
    },
  )

  it('keeps the local draft on a stale revision until the editor chooses to view the saved version', async () => {
    api.savePracticeSet.mockRejectedValue({ response: { status: 409 } })
    const wrapper = await openFirstSet()
    await wrapper.get('[data-testid="set-edit"]').trigger('click')
    const title = wrapper.get<HTMLInputElement>('[data-testid="editor-title"]')
    await title.setValue('My local edit')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()
    expect(title.element.value).toBe('My local edit')
    expect(wrapper.get('[data-testid="editor-save"]').attributes('disabled')).toBeDefined()
    api.practiceSet.mockResolvedValue(detail({ title: 'Saved in the other editor' }))
    const viewSaved = wrapper
      .get('[data-testid="set-editor"]')
      .findAll('button')
      .find((button) => button.text() === 'Discard my edits and view saved activity')
    expect(viewSaved).toBeDefined()
    api.practiceSet.mockRejectedValueOnce(new Error('offline'))
    await viewSaved!.trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('My local edit')
    expect(wrapper.get('[data-testid="set-editor"] [role="alert"]').text()).toContain('could not be opened')
    await viewSaved!.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe('Saved in the other editor')
    expect(api.savePracticeSet).toHaveBeenCalledOnce()
  })

  it.each([
    detail(),
    tracingSet({ items: [adminPracticeItem({ hanzi: '茶' })], strokeCount: 9, characterStrokes: [9] }),
    tracingSet({ characterStrokes: null }),
    draft({
      type: 'DRAG_DROP',
      items: [adminPracticeItem({ hanzi: '我 爱 茶', meaning: 'I love tea', distractors: '水 果' })],
    }),
    draft({
      type: 'TYPING',
      items: [adminPracticeItem({ hanzi: '茶', pinyin: 'chá', meaning: 'tea', distractors: '查 察' })],
    }),
  ])('continues a lost $type save after confirming the stored content', async (original) => {
    api.practiceSets.mockResolvedValue(pageOf([original]))
    api.practiceSet
      .mockResolvedValueOnce(original)
      .mockResolvedValueOnce({ ...original, title: 'First title', revision: 'own' })
    const wrapper = await openFirstSet()
    await wrapper.get('[data-testid="set-edit"]').trigger('click')
    const inputs = wrapper.findAll('[data-testid="editor-item"] input')
    if (original.type === 'DRAG_DROP') {
      // TextUtils.splitSpaces accepts Java record separators and the Unicode next-line character.
      await inputs[0]!.setValue('我\u001e爱   茶')
      await inputs[3]!.setValue('水\u0085果')
    }
    if (original.type === 'TYPING') await inputs[3]!.setValue('查\u001f察   查!')
    api.savePracticeSet
      .mockRejectedValueOnce({ request: {} })
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ ...original, title: 'First title, longer' })
    for (const title of ['First title', 'First title, longer']) {
      await wrapper.get('[data-testid="editor-title"]').setValue(title)
      await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
      await flushPromises()
    }
    expect(
      api.savePracticeSet.mock.calls.map(([, , payload, options]) => [payload.title, options?.expectedRevision]),
    ).toEqual([
      ['First title', original.revision],
      ['First title, longer', original.revision],
      ['First title, longer', 'own'],
    ])
    expect(wrapper.find('[data-testid="set-editor"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe('First title, longer')
  })

  it.each([
    ['published the draft', draft(), { status: 'PUBLISHED' as const }],
    ['edited the spacing', draft(), { title: 'First  title' }],
    ['added per-character strokes', tracingSet({ characterStrokes: null }), { characterStrokes: [7, 6] }],
  ] as const)('does not replay a lost save after another editor %s', async (_, original, change) => {
    api.practiceSets.mockResolvedValue(pageOf([original]))
    api.practiceSet.mockResolvedValueOnce(original).mockResolvedValueOnce({
      ...original,
      title: 'First title',
      revision: 'another-editor',
      ...change,
    })
    api.savePracticeSet.mockRejectedValueOnce({ request: {} }).mockRejectedValue({ response: { status: 409 } })
    const wrapper = await openFirstSet()
    await wrapper.get('[data-testid="set-edit"]').trigger('click')
    for (const title of ['First title', 'Second title']) {
      await wrapper.get('[data-testid="editor-title"]').setValue(title)
      await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
      await flushPromises()
    }
    expect(api.practiceSet).toHaveBeenCalledTimes(2)
    expect(api.savePracticeSet).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="editor-save"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('Second title')
  })

  it.each([true, false])(
    'refreshes the library and total after an unconfirmed creation (filtered: %s)',
    async (filtered) => {
      const wrapper = await mountPage()
      if (filtered) {
        await wrapper.get('#library-status').setValue('PUBLISHED')
        await flushPromises()
      }
      vi.mocked(contentCounts.reloadContentCounts).mockClear()
      await nameNewActivity(wrapper, 'Numbers')
      for (const input of wrapper.findAll('[data-testid="set-editor"] fieldset input')) await input.setValue('米饭')
      const loads = listLoads()
      api.savePracticeSet.mockRejectedValue({ request: {} })
      await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
      await flushPromises()
      expect(api.savePracticeSet).toHaveBeenCalledOnce()
      expect(listLoads()).toBe(loads)
      await buttonNamed(wrapper.get('[data-testid="set-editor"]'), 'Cancel').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="set-editor"]').exists()).toBe(false)
      expect(listLoads()).toBe(loads + 1)
      expect(contentCounts.reloadContentCounts).toHaveBeenCalledTimes(filtered ? 1 : 0)
      if (filtered) expect(contentCounts.reloadContentCounts).toHaveBeenCalledWith({ only: 'practice' })
    },
  )

  it('reads the library again when an edit is given up whose answer was lost', async () => {
    const wrapper = await openFirstSet()
    await wrapper.get('[data-testid="set-edit"]').trigger('click')
    api.savePracticeSet.mockRejectedValueOnce({ request: {} })
    await wrapper.get('[data-testid="editor-title"]').setValue('Ordering food at a stall')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()
    const loads = listLoads()
    await buttonNamed(wrapper.get('[data-testid="set-editor"]'), 'Cancel').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(listLoads()).toBe(loads + 1)
  })

  it('edits a published set from its drawer, says the activity is saved and goes back to its details', async () => {
    const saved = detail({
      title: 'Ordering food at a stall',
      history: [{ action: 'UPDATED', actor: 'Olivia Tan', at: '2026-05-12T03:00:00Z' }, ...detail().history],
    })
    api.savePracticeSet.mockResolvedValue(saved)
    const wrapper = await openFirstSet()
    vi.mocked(contentCounts.reloadContentCounts).mockClear()

    await wrapper.get('[data-testid="set-edit"]').trigger('click')
    expect(wrapper.find('[data-testid="set-details"]').exists()).toBe(false)
    const editor = wrapper.get('[data-testid="set-editor"]')
    expect(editor.text()).toContain('Published · changes go live when you save')
    expect(editor.text()).toContain('Created by MandarinSpark team · played by 12 learners')
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('Ordering food')

    await wrapper.get('[data-testid="editor-title"]').setValue('Ordering food at a stall')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()
    expect(api.savePracticeSet).toHaveBeenCalledWith(
      'LISTENING',
      4,
      expect.objectContaining({ title: 'Ordering food at a stall', stage: 'SCAFFOLDED', characterStrokes: [] }),
      { expectedRevision: 'listening-revision' },
    )
    expect(api.savePracticeSet.mock.calls[0]![2]).not.toHaveProperty('xpReward')
    expect(contentCounts.reloadContentCounts).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="set-editor"]').exists()).toBe(false)
    // Back on the set's details, as the save answered: its History has the edit, with nothing loaded again.
    const drawer = wrapper.get('[data-testid="set-details"]')
    expect(drawer.get('h2').text()).toBe('Ordering food at a stall')
    // Said by the drawer's buttons, not in a toast under its scrim.
    expect(drawer.get('.overlay-footer [role="status"]').text()).toBe('Activity saved.')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(drawer.text()).toContain('Edited')
    expect(api.practiceSet).toHaveBeenCalledTimes(1)
  })

  it('says what saving a draft does, and goes back to the draft’s details after the save', async () => {
    api.practiceSet.mockResolvedValue(draft())
    api.savePracticeSet.mockResolvedValue(draft({ title: 'Ordering food 2' }))
    const wrapper = await openFirstSet()

    await wrapper.get('[data-testid="set-edit"]').trigger('click')
    expect(wrapper.get('[data-testid="set-editor"]').text()).toContain(
      'Draft · learners can’t see it until you publish',
    )
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()

    const drawerStatus = () => wrapper.get('[data-testid="set-details"] .overlay-footer [role="status"]').text()
    expect(drawerStatus()).toBe('Activity saved.')
    expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe('Ordering food 2')
    expect(wrapper.get('[data-testid="set-details"]').text()).toContain('Created as a draft')

    // The next action has its own outcome: a failure does not stand beside "saved".
    api.changePracticeSet.mockRejectedValue(new Error('offline'))
    await wrapper.get('[data-testid="set-publish"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="set-details"] .overlay-footer [role="alert"]').exists()).toBe(true)
    expect(drawerStatus()).toBe('')
    // Opened again from the list, the drawer has nothing new to say.
    await wrapper.get('[data-testid="set-details"] button[aria-label="Close"]').trigger('click')
    await wrapper.get('[data-testid="library-row"] .col-actions button').trigger('click')
    await flushPromises()
    expect(drawerStatus()).toBe('')
  })

  it('allows publishing the new draft directly from a filtered list without losing the filter', async () => {
    const title = 'Afternoon greetings'
    api.savePracticeSet.mockResolvedValue(draft({ id: 89, type: 'FLASHCARDS', title }))
    const wrapper = await mountPage()
    await wrapper.get('#library-status').setValue('PUBLISHED')
    await flushPromises()
    await nameNewActivity(wrapper, title)
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-testid="set-editor"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="set-details"] h2').text()).toBe(title)
    expect(wrapper.get('[data-testid="set-details"] [role="status"]').text()).toBe('Activity saved.')
    expect(wrapper.get('[data-testid="set-publish"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.get<HTMLSelectElement>('#library-status').element.value).toBe('PUBLISHED')
    expect(api.practiceSet).not.toHaveBeenCalled()
  })

  it('creates a flashcard set from the editor as a draft', async () => {
    api.savePracticeSet
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValue(detail({ type: 'FLASHCARDS', title: 'Colours', status: 'DRAFT' }))
    const wrapper = await mountPage()
    vi.mocked(contentCounts.reloadContentCounts).mockClear()

    await wrapper.get('[data-testid="new-activity"]').trigger('click')
    await wrapper.get('[data-testid="editor-type"]').setValue('FLASHCARDS')
    await wrapper.get('[data-testid="set-editor"] input.input').setValue('Colours')
    // The stubbed Teleport re-creates its content on every update, so each field is looked up again.
    const itemInputs = () => wrapper.get('[data-testid="editor-item"]').findAll('input')
    await itemInputs()[0]!.setValue('红色')
    await itemInputs()[2]!.setValue('red')
    // A card has an example sentence with its meaning, which the back of the card shows.
    expect(itemInputs()[3]!.attributes('aria-label')).toBe('Example sentence, card 1')
    await itemInputs()[3]!.setValue('我喜欢红色。')
    await itemInputs()[4]!.setValue('I like red.')
    const addCard = wrapper
      .get('[data-testid="set-editor"]')
      .findAll('button')
      .find((button) => button.text() === 'Add card')!
    await addCard.trigger('click')
    const secondCard = () => wrapper.findAll('[data-testid="editor-item"]')[1]!.findAll('input')
    await secondCard()[0]!.setValue('蓝色')
    await secondCard()[2]!.setValue('blue')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[data-testid="set-editor"] [role="alert"]').exists()).toBe(true)
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await flushPromises()

    expect(api.savePracticeSet.mock.calls[1]).toEqual(api.savePracticeSet.mock.calls[0])
    expect(api.savePracticeSet).toHaveBeenCalledWith(
      'FLASHCARDS',
      null,
      expect.objectContaining({
        title: 'Colours',
        stage: 'GUIDED',
        items: [
          expect.objectContaining({
            hanzi: '红色',
            meaning: 'red',
            example: '我喜欢红色。',
            exampleMeaning: 'I like red.',
          }),
          expect.objectContaining({ hanzi: '蓝色', meaning: 'blue' }),
        ],
      }),
      { operationId: expect.any(String) },
    )
    expect(wrapper.text()).toContain('Activity saved.')
    expect(contentCounts.reloadContentCounts).not.toHaveBeenCalled()
  })

  it('protects an activity draft during navigation or close until the author discards it', async () => {
    api.practiceSets.mockResolvedValue(pageOf([]))
    const { wrapper, router } = await mountAtRoute(AdminPracticeLibraryPage, '/admin/content/practice')
    await nameNewActivity(wrapper, 'Tea and coffee')
    await router.push({ name: 'admin-learning-path' })
    expect(router.currentRoute.value.name).toBe('admin-practice-library')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('Tea and coffee')
    await wrapper.get('[data-testid="set-editor"] button[aria-label="Close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(wrapper.find('[data-testid="set-editor"]').exists()).toBe(false)
    expect(api.savePracticeSet).not.toHaveBeenCalled()
  })

  it.each(['saved', 'lost', 'refused'])(
    'updates the total after leaving during a new activity save (%s)',
    async (outcome) => {
      const save = deferred<AdminPracticeSetDetail>()
      api.savePracticeSet.mockReturnValueOnce(save.promise)
      const wrapper = await mountPage()
      await nameNewActivity(wrapper, 'Numbers')
      vi.mocked(contentCounts.reloadContentCounts).mockClear()
      const loads = listLoads()
      await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
      wrapper.unmount()
      if (outcome === 'saved') save.resolve(draft())
      else save.reject(outcome === 'lost' ? new Error('Offline') : { response: { status: 422 } })
      await flushPromises()
      expect(listLoads()).toBe(loads)
      if (outcome === 'refused') expect(contentCounts.reloadContentCounts).not.toHaveBeenCalled()
      else expect(contentCounts.reloadContentCounts).toHaveBeenCalledExactlyOnceWith({ only: 'practice' })
    },
  )

  it('keeps the editor open while it saves, so a save that fails still has its draft', async () => {
    const save = deferred<AdminPracticeSetDetail>()
    api.savePracticeSet.mockReturnValueOnce(save.promise)
    const wrapper = await mountPage()
    await nameNewActivity(wrapper, 'Thirty words')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await wrapper.get('[data-testid="set-editor"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.get('[data-testid="set-editor"] button[aria-label="Close"]').attributes('disabled')).toBeDefined()

    save.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('[data-testid="editor-title"]').element.value).toBe('Thirty words')
    expect(wrapper.get('[data-testid="set-editor"] [role="alert"]').text()).toContain('could not be saved')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it.each(['publish', 'save'] as const)('ignores a %s response from an earlier sign-in', async (action) => {
    const pending = deferred<AdminPracticeSetDetail>()
    api.practiceSet.mockResolvedValue(draft())
    api.changePracticeSet.mockReturnValue(pending.promise)
    api.savePracticeSet.mockReturnValue(pending.promise)
    const wrapper = await openFirstSet()
    if (action === 'publish') {
      await wrapper.get('[data-testid="set-publish"]').trigger('click')
    } else {
      await wrapper.get('[data-testid="set-edit"]').trigger('click')
      await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    }
    expect(action === 'publish' ? api.changePracticeSet : api.savePracticeSet).toHaveBeenCalledOnce()
    const before = listLoads()
    setAccessToken('newer-session')
    try {
      pending.resolve(detail())
      await flushPromises()
      expect(listLoads()).toBe(before)
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    } finally {
      setAccessToken(null)
    }
  })

  it('drops a failed status change from an earlier session', async () => {
    const { wrapper, restoration } = await restoreThenOpen(4)
    setAccessToken('newer-session')
    try {
      restoration.reject(new Error('offline'))
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    } finally {
      setAccessToken(null)
    }
  })

  it('submits a pending editor form only once', async () => {
    const save = deferred<AdminPracticeSetDetail>()
    api.savePracticeSet.mockReturnValue(save.promise)
    const wrapper = await mountPage()
    await nameNewActivity(wrapper, 'One activity')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    await wrapper.get('[data-testid="set-editor"] form').trigger('submit')
    expect(api.savePracticeSet).toHaveBeenCalledTimes(1)
    save.resolve(detail({ title: 'One activity' }))
    await flushPromises()
  })

  it('shows a dedicated empty-library state without asking to clear filters when the library has no rows', async () => {
    api.practiceSets.mockResolvedValueOnce(pageOf([], 0, 0, 10))
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('No practice activities yet')
    expect(wrapper.text()).toContain('Create an activity to start building the practice library.')
    expect(wrapper.find('[data-testid="library-clear"]').exists()).toBe(false)
  })
})
