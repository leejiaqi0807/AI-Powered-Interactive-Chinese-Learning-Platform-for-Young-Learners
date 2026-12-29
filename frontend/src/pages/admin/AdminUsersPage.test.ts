import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminUsersApi } from '@/api/ops'
import type { publicApi } from '@/api/services'
import type { PageResponse } from '@/types/api'
import type { AdminInvite, AdminUserDetail, AdminUserListItem, AdminUserQuery, AuditEntry } from '@/types/ops'

import { i18n } from '@/plugins/i18n'
import {
  apiStatusError,
  buttonNamed,
  deferred,
  EXPANDING_EMAIL,
  pageOf,
  pressEscape,
  publicSettings,
} from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { mountAtRoute } from '@/test/routes'

const usersApi = vi.hoisted(() => ({
  list: vi.fn<typeof adminUsersApi.list>(),
  get: vi.fn<typeof adminUsersApi.get>(),
  deactivate: vi.fn<typeof adminUsersApi.deactivate>(),
  reactivate: vi.fn<typeof adminUsersApi.reactivate>(),
  invites: vi.fn<typeof adminUsersApi.invites>(),
  inviteStatus: vi.fn<typeof adminUsersApi.inviteStatus>(),
  invite: vi.fn<typeof adminUsersApi.invite>(),
  cancelInvite: vi.fn<typeof adminUsersApi.cancelInvite>(),
  restoreInvite: vi.fn<typeof adminUsersApi.restoreInvite>(),
}))
vi.mock('@/api/ops', () => ({ adminUsersApi: usersApi }))
const platformSettings = vi.hoisted(() => vi.fn<typeof publicApi.platformSettings>())
vi.mock('@/api/services', () => ({ publicApi: { platformSettings } }))

import AdminUsersPage from './AdminUsersPage.vue'

const farah: AdminUserListItem = {
  id: 7,
  fullName: 'Farah Aziz',
  email: 'farah@example.com',
  role: 'STUDENT',
  active: true,
  joinedAt: '2026-05-01T09:00:00',
}
const daniel: AdminUserListItem = {
  id: 9,
  fullName: 'Daniel Tan',
  email: 'daniel@example.com',
  role: 'STUDENT',
  active: false,
  joinedAt: '2026-05-03T09:00:00',
}
const olivia: AdminUserListItem = {
  id: 1,
  fullName: 'Olivia Tan',
  email: 'olivia@example.com',
  role: 'ADMIN',
  active: true,
  joinedAt: '2026-03-01T10:00:00',
}
const inviteForMei: AdminInvite = {
  id: 3,
  email: 'mei@example.com',
  sentAt: '2026-05-18T10:00:00',
  expiresAt: '2099-05-25T10:00:00',
}

function detailOf(user: AdminUserListItem, overrides: Partial<AdminUserDetail> = {}): AdminUserDetail {
  return {
    ...user,
    updatedAt: 'v1',
    deactivation: null,
    self: false,
    deleted: false,
    recentAudit: [],
    ...overrides,
  }
}

function auditEntry(
  id: number,
  actionType: string,
  actor: Pick<AdminUserListItem, 'id' | 'email'>,
  createdAt: string,
): AuditEntry {
  return {
    id,
    actionType,
    category: 'ACCOUNT',
    actorUserId: actor.id,
    actorName: null,
    actorEmail: actor.email,
    targetLabel: 'Farah Aziz',
    targetEmail: 'farah@example.com',
    targetUserId: 7,
    reason: null,
    description: null,
    createdAt,
  }
}

/** The queries of the page's list requests (the tabs ask for one row, for the number of accounts). */
function listQueries(): AdminUserQuery[] {
  return usersApi.list.mock.calls.map(([query]) => query).filter((query) => query.size === 10)
}

/** Deactivate asks for a reason in its dialog; Reactivate runs at once. */
async function submitAccessChange(wrapper: VueWrapper, action: 'deactivate' | 'reactivate', reason = 'Reviewed') {
  await wrapper.get(`[data-testid="admin-users-${action}"]`).trigger('click')
  if (action === 'reactivate') return
  await wrapper.get('[data-testid="admin-users-reason"]').setValue(reason)
  await wrapper.get('[data-testid="admin-users-status-dialog-confirm"]').trigger('click')
}

async function fillInvite(wrapper: VueWrapper) {
  await wrapper.get('[data-testid="admin-users-invite"]').trigger('click')
  await wrapper.get('[data-testid="admin-users-invite-email"]').setValue(inviteForMei.email)
  return wrapper.get('#admin-users-invite-form')
}

async function startInvite() {
  const invite = deferred<AdminInvite>()
  usersApi.invite.mockReturnValue(invite.promise)
  const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
  const form = await fillInvite(wrapper)
  await form.trigger('submit')
  return { wrapper, form, invite }
}

describe('AdminUsersPage', () => {
  beforeEach(() => {
    platformSettings.mockResolvedValue(publicSettings({ emailDeliveryAvailable: true }))
    usersApi.list.mockResolvedValue(pageOf([farah, daniel]))
    usersApi.invites.mockResolvedValue([])
    usersApi.get.mockImplementation(async (id: number) => detailOf(id === farah.id ? farah : daniel))
  })

  it('lists users and sends only the filters that are set', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')

    expect(wrapper.findAll('[data-testid="admin-users-row"]')).toHaveLength(2)
    // The tab's count says how many there are; one page needs no pager.
    expect(wrapper.find('nav.pagination').exists()).toBe(false)
    expect(listQueries()).toEqual([{ page: 0, size: 10 }])
    // One tab, All users, with the number of accounts.
    expect(wrapper.findAll('.route-tab')).toHaveLength(1)
    expect(wrapper.get('[data-testid="admin-users-tab-all"] .route-tab-count').text()).toBe('2')
    // Roles are Learner and Admin.
    const roles = wrapper.findAll('[data-testid="admin-users-role"] option').map((option) => option.text())
    expect(roles).toEqual(['All roles', 'Learner', 'Admin'])
    // Without a choice in the address, the first user opens beside the list, not in a drawer.
    expect(wrapper.get('[data-testid="admin-users-detail"]').attributes('role')).toBeUndefined()
    expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain('Farah Aziz')

    await wrapper.get('[data-testid="admin-users-search"]').setValue('  Farah ')
    vi.advanceTimersByTime(300)
    await flushPromises()
    await wrapper.get('[data-testid="admin-users-role"]').setValue('ADMIN')
    await flushPromises()
    await wrapper.get('[data-testid="admin-users-account"]').setValue('DEACTIVATED')
    await flushPromises()

    expect(listQueries().at(-1)).toEqual({ keyword: 'Farah', role: 'ADMIN', active: false, page: 0, size: 10 })
  })

  it('gives every column a name of its own, the chevron column the details it opens', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')

    const headers = wrapper.findAll('.admin-users-table thead th').map((header) => header.text())
    expect(headers).toEqual(['User', 'Role', 'Account', 'Joined', 'Details'])
  })

  it('starts from the search, filters and page in the address, so a reload keeps the list', async () => {
    usersApi.list.mockResolvedValue(pageOf([daniel], 1, 12))
    const { wrapper, router } = await mountAtRoute(
      AdminUsersPage,
      '/admin/users?q=Dan&role=STUDENT&account=DEACTIVATED&page=2&user=9',
    )

    expect(listQueries()).toEqual([{ keyword: 'Dan', role: 'STUDENT', active: false, page: 1, size: 10 }])
    expect(wrapper.get<HTMLInputElement>('[data-testid="admin-users-search"]').element.value).toBe('Dan')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="admin-users-role"]').element.value).toBe('STUDENT')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="admin-users-account"]').element.value).toBe('DEACTIVATED')
    expect(wrapper.get('nav.pagination').text()).toContain('Page 2 of 2')
    expect(router.currentRoute.value.query).toEqual({
      q: 'Dan',
      role: 'STUDENT',
      account: 'DEACTIVATED',
      page: '2',
      user: '9',
    })
  })

  it('retries the filtered list and missing account count together after going offline', async () => {
    usersApi.list
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async (query) => (query.size === 1 ? pageOf([olivia], 0, 23, 1) : pageOf([farah])))
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users?role=STUDENT')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()

    const query = { page: 0, size: 10, role: 'STUDENT' }
    expect(listQueries()).toEqual([query, query])
    expect(wrapper.get('[data-testid="admin-users-tab-all"] .route-tab-count').text()).toBe('23')
    expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain(farah.fullName)
    expect(router.currentRoute.value.query).toEqual({ role: 'STUDENT', user: '7' })
  })

  it('ignores filter values in the address that are not options', async () => {
    await mountAtRoute(AdminUsersPage, '/admin/users?role=OWNER&account=maybe&page=zero')

    expect(listQueries()).toEqual([{ page: 0, size: 10 }])
  })

  it('writes the page and every filter change to the address, back to the first page', async () => {
    usersApi.list.mockImplementation(async (query) => pageOf(query.page === 1 ? [daniel] : [farah], query.page, 11))
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users')

    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    await flushPromises()
    expect(listQueries().at(-1)).toEqual({ page: 1, size: 10 })
    expect(router.currentRoute.value.query.page).toBe('2')
    expect(router.currentRoute.value.query.user).toBe('7')

    await wrapper.get('[data-testid="admin-users-role"]').setValue('ADMIN')
    await flushPromises()
    expect(listQueries().at(-1)).toEqual({ role: 'ADMIN', page: 0, size: 10 })
    expect(router.currentRoute.value.query).toEqual({ role: 'ADMIN', user: '7' })
  })

  it('follows the address when the Users link opens the page again without a query', async () => {
    usersApi.list.mockImplementation(async (query) => pageOf([query.page === 1 ? daniel : farah], query.page, 11))
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users?q=Tan&role=STUDENT&page=2')
    expect(listQueries().at(-1)).toEqual({ keyword: 'Tan', role: 'STUDENT', page: 1, size: 10 })

    await router.push('/admin/users')
    await flushPromises()

    expect(listQueries().at(-1)).toEqual({ page: 0, size: 10 })
    expect(wrapper.get<HTMLInputElement>('[data-testid="admin-users-search"]').element.value).toBe('')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="admin-users-role"]').element.value).toBe('')
    expect(router.currentRoute.value.query).toEqual({ user: '7' })

    // Only the page in the address changes: the same list, that page.
    await router.push('/admin/users?page=2&user=7')
    await flushPromises()
    expect(listQueries().at(-1)).toEqual({ page: 1, size: 10 })

    await router.push('/admin/users?role=ADMIN&page=2&user=7')
    await flushPromises()

    expect(listQueries().at(-1)).toEqual({ role: 'ADMIN', page: 1, size: 10 })
    expect(router.currentRoute.value.query).toEqual({ role: 'ADMIN', page: '2', user: '7' })
  })

  it('steps back to the last page with accounts when its page is left empty', async () => {
    usersApi.list.mockImplementation(async (query) =>
      (query.page ?? 0) >= 1 ? pageOf([], query.page, 10) : pageOf([farah, daniel], 0, 10),
    )
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users?account=ACTIVE&page=2')

    expect(listQueries().map((query) => query.page)).toEqual([1, 0])
    expect(wrapper.findAll('[data-testid="admin-users-row"]')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('No users match')
    expect(router.currentRoute.value.query.page).toBeUndefined()
    expect(router.currentRoute.value.query.account).toBe('ACTIVE')
  })

  it('steps back a page when deactivating its last account leaves it empty', async () => {
    let deactivated = false
    usersApi.list.mockImplementation(async (query) => {
      const total = deactivated ? 10 : 11
      return query.page === 1 ? pageOf(deactivated ? [] : [farah], 1, total) : pageOf([daniel], 0, total)
    })
    usersApi.deactivate.mockImplementation(async () => {
      deactivated = true
      return detailOf({ ...farah, active: false })
    })
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users?account=ACTIVE&page=2&user=7')

    await submitAccessChange(wrapper, 'deactivate', 'Spam')
    await flushPromises()

    expect(listQueries().at(-1)).toEqual({ active: true, page: 0, size: 10 })
    expect(wrapper.findAll('[data-testid="admin-users-row"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain('Farah Aziz')
    expect(router.currentRoute.value.query).toEqual({ account: 'ACTIVE', user: '7' })
  })

  it('opens the user named in the address and asks for a reason before deactivating', async () => {
    usersApi.deactivate.mockResolvedValue(
      detailOf(
        { ...farah, active: false },
        {
          deactivation: {
            actorName: 'Nur Admin',
            reason: 'Repeated spam',
            at: '2026-05-10T10:00:00',
          },
        },
      ),
    )
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')

    expect(usersApi.get).toHaveBeenCalledWith(7)
    const detail = wrapper.get('[data-testid="admin-users-detail"]')
    expect(detail.text()).toContain('Farah Aziz')
    expect(detail.text()).toContain('Learner')
    expect(wrapper.get('[data-testid="admin-users-access-hint"]').text()).toBe(
      'Signs them out. Their progress and learning plan are kept.',
    )

    await wrapper.get('[data-testid="admin-users-deactivate"]').trigger('click')
    const dialog = wrapper.get('[data-testid="admin-users-status-dialog"]')
    expect(dialog.attributes('role')).toBe('alertdialog')
    expect(dialog.get('h2').text()).toBe('Deactivate Farah Aziz?')
    expect(dialog.text()).toContain('farah@example.com · Learner')
    expect(dialog.get('[data-testid="admin-users-status-dialog-confirm"]').classes()).toContain('btn-danger')
    expect(dialog.get('[data-testid="admin-users-status-dialog-confirm"]').text()).toBe('Deactivate')
    expect(wrapper.get('[data-testid="admin-users-impact"]').text()).toBe(
      'Farah Aziz will be signed out and can’t sign in until an admin reactivates the account.' +
        'Their progress, learning plan and class history are kept.',
    )
    expect(dialog.get('#admin-users-reason-hint').text()).toBe('Saved to the audit log. Email addresses are left out.')
    expect(wrapper.get('[data-testid="admin-users-reason"]').attributes('placeholder')).toBe(
      'e.g. Asked by email to pause the account',
    )

    // Untouched, the reason shows no error and Deactivate can be pressed: the press is what checks it.
    expect(wrapper.find('#admin-users-reason-error').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-status-dialog-confirm"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="admin-users-status-dialog-confirm"]').trigger('click')
    expect(wrapper.get('#admin-users-reason-error').text()).toBe('Enter a reason before you deactivate this account.')
    expect(wrapper.get('[data-testid="admin-users-reason"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-testid="admin-users-reason"]').attributes('aria-describedby')).toBe(
      'admin-users-reason-error admin-users-reason-hint',
    )
    expect(wrapper.get('[data-testid="admin-users-status-dialog-confirm"]').attributes('disabled')).toBeDefined()
    expect(usersApi.deactivate).not.toHaveBeenCalled()

    // Spaces are not a reason; real text clears the error as it is typed and frees the button.
    await wrapper.get('[data-testid="admin-users-reason"]').setValue('   ')
    expect(wrapper.find('#admin-users-reason-error').exists()).toBe(true)
    await wrapper.get('[data-testid="admin-users-reason"]').setValue('\u200b \u2060')
    expect(wrapper.find('#admin-users-reason-error').exists()).toBe(true)
    await wrapper.get('[data-testid="admin-users-reason"]').setValue('  Repeated spam  ')
    expect(wrapper.find('#admin-users-reason-error').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-status-dialog-confirm"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="admin-users-status-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(usersApi.deactivate).toHaveBeenCalledWith(7, 'Repeated spam', 'v1')
    expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Farah Aziz is deactivated.')
    const reason = wrapper.get('[data-testid="admin-users-deactivation"]').text()
    expect(reason).toContain('Repeated spam')
    expect(reason).toContain('by Nur Admin')
    expect(wrapper.find('[data-testid="admin-users-reactivate"]').exists()).toBe(true)
  })

  it('links "View all" to the audit log of exactly this account, not to a search for its name', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=9')

    const viewAll = wrapper.get('[data-testid="admin-users-audit-all"]')
    expect(viewAll.attributes('href')).toBe('/admin/audit-log?user=9')
    expect(viewAll.attributes('aria-label')).toBe('View all audit entries for Daniel Tan')
  })

  it('lists the account’s own recent events, naming who acted only when it was someone else', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    usersApi.get.mockResolvedValue(
      detailOf(
        { ...farah, active: false },
        {
          deactivation: { actorName: 'Olivia Tan', reason: 'Asked to pause the account', at: '2026-05-18T14:00:00' },
          recentAudit: [
            auditEntry(31, 'ADMIN_USER_DEACTIVATE', olivia, '2026-05-18T14:00:00'),
            // Written before the account changed its address: still its own event.
            auditEntry(30, 'ACCOUNT_CREATED', { ...farah, email: 'old@example.com' }, '2026-03-20T09:12:00'),
          ],
        },
      ),
    )
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')

    const rows = wrapper
      .findAll('.row-list li')
      .map((row) => [row.get('.row-list-title'), ...row.findAll('.row-list-meta')].map((part) => part.text()))
    expect(rows).toEqual([
      ['Account deactivated', '18 May, 2:00 PM · olivia@example.com'],
      ['Account created', '20 Mar, 9:12 AM', 'Signed up as a learner'],
    ])
    expect(wrapper.find('a[href="/admin/audit-log?entry=31"]').exists()).toBe(true)
    // An admin's own account was not signed up as a learner.
    usersApi.get.mockResolvedValue(
      detailOf(olivia, { recentAudit: [auditEntry(40, 'ACCOUNT_CREATED', olivia, '2026-03-01T10:00:00')] }),
    )
    const admin = (await mountAtRoute(AdminUsersPage, '/admin/users?user=1')).wrapper
    expect(admin.get('.row-list').text()).toContain('Account created')
    expect(admin.text()).not.toContain('Signed up as a learner')
  })

  it('shows who deactivated an account and reactivates it at once, without a question or a reason', async () => {
    usersApi.get.mockResolvedValue(
      detailOf(daniel, {
        deactivation: {
          actorName: 'Nur Admin',
          reason: 'Spam',
          at: '2026-05-10T10:00:00',
        },
      }),
    )
    const reactivation = deferred<AdminUserDetail>()
    usersApi.reactivate.mockReturnValue(reactivation.promise)
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users')

    await itemAt(wrapper.findAll('[data-testid="admin-users-row"]'), 1).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.user).toBe('9')
    const deactivation = wrapper.get('[data-testid="admin-users-deactivation"]').text()
    expect(deactivation).toContain('by Nur Admin')
    expect(deactivation).toContain('Spam')
    expect(wrapper.get('[data-testid="admin-users-access-hint"]').text()).toBe('They can sign in again straight away.')

    const reactivate = wrapper.get('[data-testid="admin-users-reactivate"]')
    expect(reactivate.classes()).toContain('btn-primary')
    await reactivate.trigger('click')
    expect(usersApi.reactivate).toHaveBeenCalledExactlyOnceWith(9, 'v1')
    expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
    // It cannot be pressed again while it runs.
    expect(reactivate.attributes('aria-busy')).toBe('true')
    expect(reactivate.attributes('disabled')).toBeDefined()

    reactivation.resolve(detailOf({ ...daniel, active: true }))
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Daniel Tan is reactivated. They can sign in again.')
    expect(wrapper.find('[data-testid="admin-users-deactivate"]').exists()).toBe(true)
  })

  it.each(['deactivate', 'reactivate'] as const)(
    'confirms the saved account state after a lost %s response',
    async (kind) => {
      const user = kind === 'deactivate' ? farah : daniel
      const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=' + user.id)
      usersApi[kind].mockRejectedValueOnce({ response: { status: 504 } })
      usersApi.get.mockResolvedValueOnce(detailOf({ ...user, active: !user.active }))
      await submitAccessChange(wrapper, kind)
      await flushPromises()
      expect(usersApi[kind]).toHaveBeenCalledOnce()
      expect(usersApi.get.mock.calls).toEqual([[user.id], [user.id]])
      expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="toast"]').text()).toContain(user.fullName)
      expect(wrapper.find('[data-testid="admin-users-access-error"]').exists()).toBe(false)
      expect(listQueries()).toHaveLength(2)
    },
  )

  it.each(['unchanged', 'unavailable'])('keeps the reason when a deactivation read-back is %s', async (outcome) => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')
    usersApi.deactivate.mockRejectedValueOnce({ request: {} })
    if (outcome === 'unavailable') usersApi.get.mockRejectedValueOnce(new Error('offline'))
    await submitAccessChange(wrapper, 'deactivate', 'Keep this reason')
    await flushPromises()
    const dialog = wrapper.get('[data-testid="admin-users-status-dialog"]')
    expect(dialog.get('[role="alert"]').text()).toContain('We could not confirm the account status.')
    expect(dialog.get<HTMLTextAreaElement>('textarea').element.value).toBe('Keep this reason')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-status-dialog"] [role="alert"]').text()).toContain(
      '暂时无法确认账号状态。',
    )
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="admin-users-reason"]').element.value).toBe(
      'Keep this reason',
    )
    expect(usersApi.get.mock.calls).toEqual([[7], [7]])
    expect(usersApi.deactivate).toHaveBeenCalledOnce()
  })

  it('shows a deleted account without crediting the admin with its deactivation', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')
    usersApi.deactivate.mockRejectedValueOnce({ request: {} })
    usersApi.get.mockResolvedValueOnce(detailOf({ ...farah, active: false }, { deleted: true }))
    await submitAccessChange(wrapper, 'deactivate')
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-users-reactivate"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-users-deactivate"]').exists()).toBe(false)
    expect(usersApi.deactivate).toHaveBeenCalledOnce()
  })

  it('keeps a failed reactivation in the current interface language without resubmitting', async () => {
    usersApi.reactivate.mockRejectedValue({ response: { status: 404 } })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=9')
    await submitAccessChange(wrapper, 'reactivate')
    await flushPromises()
    const notice = wrapper.get('[data-testid="admin-users-access-error"]')
    expect(notice.text()).toBe('The account could not be reactivated.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(notice.text()).toBe('无法重新启用该账号。')
    expect(usersApi.reactivate).toHaveBeenCalledOnce()
  })

  it('says under Reactivate why the account could not be reactivated', async () => {
    usersApi.reactivate.mockRejectedValue(apiStatusError(400, "A deleted account can't be reactivated."))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=9')

    await submitAccessChange(wrapper, 'reactivate')
    await flushPromises()

    expect(wrapper.get('[data-testid="admin-users-access-error"]').text()).toBe(
      "A deleted account can't be reactivated.",
    )
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-reactivate"]').attributes('disabled')).toBeUndefined()
  })

  it.each([
    ['ms', 'Kemajuan, pelan pembelajaran dan sejarah kelas mereka disimpan.'],
    ['zh-CN', '对方的学习进度、学习计划和课堂记录都会保留。'],
  ] as const)('says in %s what deactivating keeps', async (language, line) => {
    i18n.global.locale.value = language
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')
    await wrapper.get('[data-testid="admin-users-deactivate"]').trigger('click')
    expect(wrapper.get('[data-testid="admin-users-impact"]').text()).toContain(line)
  })
  it.each([
    [
      'en',
      'Olivia Tan will be signed out and can’t sign in until an admin reactivates the account.',
      'Admin invites they sent that are still open are cancelled.',
    ],
    [
      'ms',
      'Olivia Tan akan dilog keluar dan tidak boleh log masuk sehingga pentadbir mengaktifkan semula akaun itu.',
      'Jemputan pentadbir yang mereka hantar dan masih menunggu akan dibatalkan.',
    ],
    [
      'zh-CN',
      'Olivia Tan 将被退出登录，在管理员重新启用账号前无法登录。',
      '对方发出的、尚未被接受的管理员邀请会一并取消。',
    ],
  ] as const)(
    'says in %s what another administrator loses, their open invites too',
    async (language, impact, invites) => {
      i18n.global.locale.value = language
      usersApi.list.mockResolvedValue(pageOf([olivia]))
      usersApi.get.mockResolvedValue(detailOf(olivia))
      const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=1')
      expect(wrapper.get('[data-testid="admin-users-access-hint"]').text()).toBe(impact)
      await wrapper.get('[data-testid="admin-users-deactivate"]').trigger('click')
      expect(wrapper.get('[data-testid="admin-users-impact"]').text()).toBe(impact + invites)
      expect(usersApi.deactivate).not.toHaveBeenCalled()
    },
  )

  it('lists the pending invites again once an administrator is deactivated', async () => {
    usersApi.list.mockResolvedValue(pageOf([olivia]))
    usersApi.get.mockResolvedValue(detailOf(olivia))
    usersApi.invites.mockResolvedValueOnce([inviteForMei])
    usersApi.deactivate.mockResolvedValue(detailOf({ ...olivia, active: false }))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=1')
    expect(wrapper.get('[data-testid="admin-users-invites"]').text()).toContain(inviteForMei.email)

    await submitAccessChange(wrapper, 'deactivate')
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-users-invites"]').exists()).toBe(false)
  })

  it('keeps pending invites cancellable while sending and resending are paused', async () => {
    platformSettings.mockResolvedValueOnce(publicSettings({ emailDeliveryAvailable: false }))
    usersApi.invites.mockResolvedValue([inviteForMei])
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users', { attachTo: document.body })
    // Only a setting on the server ends this pause, so the notice names it instead of asking to try later.
    expect(wrapper.get('#invites-paused').text()).toContain(
      'email is switched off on the server (SMTP_ENABLED is false)',
    )
    expect(wrapper.get('[data-testid="admin-users-invite"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="admin-users-resend-invite"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="admin-users-cancel-invite"]').attributes('disabled')).toBeUndefined()
    const check = wrapper.get<HTMLButtonElement>('#invites-paused button')
    check.element.focus()
    await check.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-resend-invite"]').attributes('disabled')).toBeUndefined()
    // The notice took its button with it.
    expect(document.activeElement).toBe(wrapper.get('[data-testid="admin-users-invite"]').element)
    expect(usersApi.invite).not.toHaveBeenCalled()
  })

  it('preserves an open invite when a late mail check pauses sending, then waits for explicit submission', async () => {
    const check = deferred<ReturnType<typeof publicSettings>>()
    platformSettings.mockReturnValueOnce(check.promise)
    usersApi.invite.mockResolvedValue(inviteForMei)
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    await fillInvite(wrapper)
    check.resolve(publicSettings({ emailDeliveryAvailable: false }))
    await flushPromises()
    const dialog = () => wrapper.get('[data-testid="admin-users-invite-dialog"]')
    const send = () => dialog().get<HTMLButtonElement>('[data-testid="admin-users-send-invite"]')
    expect(send().element.disabled).toBe(true)
    await dialog().get('form').trigger('submit')
    expect(usersApi.invite).not.toHaveBeenCalled()

    await dialog().get('[role="status"] button').trigger('click')
    await flushPromises()
    expect(platformSettings).toHaveBeenCalledTimes(2)
    expect(dialog().get<HTMLInputElement>('#admin-users-invite-email').element.value).toBe(inviteForMei.email)
    expect(send().element.disabled).toBe(false)
    expect(usersApi.invite).not.toHaveBeenCalled()
    await dialog().get('form').trigger('submit')
    expect(usersApi.invite).toHaveBeenCalledExactlyOnceWith(inviteForMei.email, expect.any(String))
  })

  it('still shows a confirmed invitation if a mail pause arrives after submission', async () => {
    const check = deferred<ReturnType<typeof publicSettings>>()
    platformSettings.mockReturnValueOnce(check.promise)
    const { wrapper, invite } = await startInvite()
    check.resolve(publicSettings({ emailDeliveryAvailable: false }))
    await flushPromises()
    usersApi.invites.mockResolvedValue([inviteForMei])
    invite.resolve(inviteForMei)
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toContain(inviteForMei.email)
    expect(wrapper.get('[data-testid="admin-users-resend-invite"]').attributes('disabled')).toBeDefined()
    expect(usersApi.invite).toHaveBeenCalledOnce()
  })

  it('refreshes a changed account and requires a fresh decision without replaying the old one', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')
    const message = 'This account changed. Review the latest details before changing access.'
    usersApi.deactivate.mockRejectedValueOnce(apiStatusError(409, message))
    const refresh = deferred<AdminUserDetail>()
    usersApi.get.mockReturnValueOnce(refresh.promise)
    await submitAccessChange(wrapper, 'deactivate', 'Review')
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-users-deactivate"]').exists()).toBe(false)
    refresh.resolve(detailOf(farah, { updatedAt: 'v3', active: false }))
    await flushPromises()
    expect(usersApi.deactivate).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-access-error"]').text()).toBe(message)
    expect(wrapper.find('[data-testid="admin-users-reactivate"]').exists()).toBe(true)
  })

  it('keeps the dialog open with the server’s message when the change fails', async () => {
    usersApi.deactivate.mockRejectedValue(apiStatusError(409, 'The last admin stays active.'))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')

    await submitAccessChange(wrapper, 'deactivate', 'Testing')
    // The dialog asks for the deactivation only; a failure keeps it open with the server's reason.
    await flushPromises()

    const dialog = wrapper.get('[data-testid="admin-users-status-dialog"]')
    expect(dialog.get('[role="alert"]').text()).toBe('The last admin stays active.')

    // Cancel closes only the dialog; the person stays open beside the list.
    await wrapper.get('[data-testid="admin-users-status-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-users-detail"]').exists()).toBe(true)
    expect(usersApi.deactivate).toHaveBeenCalledTimes(1)
  })

  it('does not offer to deactivate your own account', async () => {
    usersApi.get.mockResolvedValue(detailOf(farah, { self: true }))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users?user=7')

    expect(wrapper.find('[data-testid="admin-users-deactivate"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('This is your account.')
  })

  it('names the search that matched nobody and clears it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users', { attachTo: document.body })

    usersApi.list.mockResolvedValue(pageOf([]))
    await wrapper.get('[data-testid="admin-users-search"]').setValue('Zhao Min')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(wrapper.text()).toContain('No users match “Zhao Min”')
    expect(wrapper.text()).toContain('Check the spelling, or clear the search to see everyone.')
    expect(wrapper.find('[data-testid="admin-users-detail"]').exists()).toBe(false)
    // Only the search narrows the list, so that is what the button clears; the filters above stay the way forward.
    expect(wrapper.get('[data-testid="admin-users-clear"]').text()).toBe('Clear search')
    expect(wrapper.get('[data-testid="admin-users-clear"]').classes()).toContain('btn-secondary')

    // With a filter set as well, the button says what it clears: all of them.
    await wrapper.get('[data-testid="admin-users-role"]').setValue('ADMIN')
    await flushPromises()
    expect(wrapper.text()).toContain('No users match “Zhao Min”')
    expect(wrapper.text()).toContain('Try another name, role or account filter.')
    expect(wrapper.get('[data-testid="admin-users-clear"]').text()).toBe('Clear filters')

    usersApi.list.mockResolvedValue(pageOf([farah, daniel]))
    await wrapper.get('[data-testid="admin-users-clear"]').trigger('click')
    await flushPromises()
    expect(listQueries().at(-1)).toEqual({ page: 0, size: 10 })
    expect(wrapper.findAll('[data-testid="admin-users-row"]')).toHaveLength(2)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="admin-users-search"]').element)
  })

  it('opens the first match of a new search, and nobody from the last list while it loads', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const searched = deferred<PageResponse<AdminUserListItem>>()
    usersApi.list.mockImplementation(async (query) =>
      query.keyword === 'Daniel' ? searched.promise : pageOf([farah, daniel]),
    )
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users')
    expect(router.currentRoute.value.query.user).toBe('7')

    await wrapper.get('[data-testid="admin-users-search"]').setValue('Daniel')
    expect(wrapper.find('[data-testid="admin-users-row"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-users-deactivate"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-users-detail"]').exists()).toBe(false)
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(router.currentRoute.value.query.user).toBeUndefined()
    expect(wrapper.find('[data-testid="admin-users-detail"]').exists()).toBe(false)

    searched.resolve(pageOf([daniel]))
    await flushPromises()
    expect(router.currentRoute.value.query.user).toBe('9')
    expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain('Daniel Tan')
  })

  it('chooses nobody when a new search finds no one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const searched = deferred<PageResponse<AdminUserListItem>>()
    usersApi.list.mockImplementation(async (query) => (query.keyword ? searched.promise : pageOf([farah, daniel])))
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users')
    expect(router.currentRoute.value.query.user).toBe('7')

    // The address changes before the list answers, as it does in the app.
    await wrapper.get('[data-testid="admin-users-search"]').setValue('Zhao Min')
    vi.advanceTimersByTime(300)
    await flushPromises()
    searched.resolve(pageOf([]))
    await flushPromises()

    expect(wrapper.text()).toContain('No users match “Zhao Min”')
    expect(router.currentRoute.value.query.user).toBeUndefined()
  })

  it('names the filters, not a search, when only filters leave the list empty', async () => {
    usersApi.list.mockImplementation(async (query) => pageOf(query.role ? [] : [farah, daniel]))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')

    await wrapper.get('[data-testid="admin-users-role"]').setValue('ADMIN')
    await flushPromises()

    expect(wrapper.get('.state-panel.is-empty h3').text()).toBe('No users match')
    expect(wrapper.get('[data-testid="admin-users-clear"]').text()).toBe('Clear filters')
    expect(wrapper.get('[data-testid="admin-users-clear"]').classes()).toContain('btn-secondary')
  })

  it('retries a failed invite list independently of the user table', async () => {
    usersApi.invites.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce([inviteForMei])
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    expect(wrapper.get('.data-notice').text()).toContain('Pending invites could not be loaded')
    expect(wrapper.findAll('[data-testid="admin-users-row"]')).toHaveLength(2)
    await wrapper.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-invites"]').text()).toContain(inviteForMei.email)
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('invites an admin and lists the invites waiting for a password', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    usersApi.invite.mockResolvedValue(inviteForMei)
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    expect(wrapper.find('[data-testid="admin-users-invites"]').exists()).toBe(false)

    await wrapper.get('[data-testid="admin-users-invite"]').trigger('click')
    const dialog = wrapper.get('[data-testid="admin-users-invite-dialog"]')
    expect(dialog.get('h2').text()).toBe('Invite admin')
    expect(dialog.text()).toContain('Admins manage classes, users and AI settings.')
    expect(dialog.text()).toContain('They get an email link to set a password.')
    // The field names the fix under itself, and Send invite waits until it is fixed.
    await wrapper.get('[data-testid="admin-users-invite-email"]').setValue('not-an-email')
    await wrapper.get('#admin-users-invite-form').trigger('submit')
    expect(wrapper.get('#admin-users-invite-error').text()).toBe('Enter a full email address, like name@example.com.')
    expect(wrapper.get('[data-testid="admin-users-send-invite"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="admin-users-invite-email"]').setValue(EXPANDING_EMAIL)
    await wrapper.get('#admin-users-invite-form').trigger('submit')
    expect(usersApi.invite).not.toHaveBeenCalled()

    usersApi.invites.mockResolvedValue([inviteForMei])
    await wrapper.get('[data-testid="admin-users-invite-email"]').setValue(' Mei@Example.com ')
    expect(wrapper.find('#admin-users-invite-error').exists()).toBe(false)
    await wrapper.get('#admin-users-invite-form').trigger('submit')
    await flushPromises()

    expect(usersApi.invite).toHaveBeenCalledWith('mei@example.com', expect.any(String))
    expect(wrapper.find('[data-testid="admin-users-invite-dialog"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Invitation requested for mei@example.com.')
    const invites = wrapper.get('[data-testid="admin-users-invites"]').text()
    expect(invites).toContain('Admin invite pending')
    expect(invites).toContain('mei@example.com · requested 18 May, 10:00 AM')
  })

  it('cancels a pending invite at once, says its link no longer works, and lists the rest', async () => {
    const farid = { ...inviteForMei, id: 4, email: 'farid.admin@example.com', sentAt: '2026-05-18T14:00:00' }
    usersApi.invites.mockResolvedValue([inviteForMei, farid])
    usersApi.cancelInvite.mockResolvedValue(null)
    usersApi.restoreInvite.mockResolvedValue(farid)
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    expect(wrapper.get('[data-testid="admin-users-invites"]').text()).toContain('2 admin invites pending')

    usersApi.invites.mockResolvedValue([inviteForMei])
    const cancel = itemAt(wrapper.findAll('[data-testid="admin-users-cancel-invite"]'), 1)
    expect(cancel.attributes('aria-label')).toBe('Cancel the invite to farid.admin@example.com')
    await cancel.trigger('click')
    await flushPromises()

    expect(usersApi.cancelInvite).toHaveBeenCalledExactlyOnceWith(4, farid.sentAt)
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.text()).toContain('Invite cancelled. The link no longer works.')
    const invites = wrapper.get('[data-testid="admin-users-invites"]').text()
    expect(invites).toContain('Admin invite pending')
    expect(invites).not.toContain('farid.admin@example.com')

    // Undo brings the invite back, with the link already sent.
    usersApi.invites.mockResolvedValue([inviteForMei, farid])
    expect(toast.get('.toast-action').text()).toBe('Undo')
    await toast.get('.toast-action').trigger('click')
    await flushPromises()
    expect(usersApi.restoreInvite).toHaveBeenCalledExactlyOnceWith(4, farid.sentAt)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Invite restored. The link works again.')
    expect(wrapper.get('[data-testid="admin-users-invites"]').text()).toContain('farid.admin@example.com')
  })

  it('sends a pending invite again, beside Cancel invite', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    usersApi.invites.mockResolvedValue([inviteForMei])
    usersApi.invite.mockResolvedValue({ ...inviteForMei, sentAt: '2026-05-19T09:00:00' })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')

    const row = wrapper.get('.admin-users-invite')
    expect(row.findAll('button').map((button) => button.text())).toEqual(['Resend', 'Cancel invite'])
    const resend = row.get('[data-testid="admin-users-resend-invite"]')
    expect(resend.attributes('aria-label')).toBe('Send the invite to mei@example.com again')
    usersApi.invites.mockResolvedValue([{ ...inviteForMei, sentAt: '2026-05-19T09:00:00' }])
    await resend.trigger('click')
    await flushPromises()

    expect(usersApi.invite).toHaveBeenCalledExactlyOnceWith(
      inviteForMei.email,
      expect.any(String),
      inviteForMei.sentAt,
      false,
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('New invitation link requested.')
    expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-invites"]').text()).toContain('requested 19 May, 9:00 AM')
  })

  it('keeps an invite nobody used in time, to send it again as a new one', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    const unused = { ...inviteForMei, expiresAt: '2026-05-25T10:00:00' }
    usersApi.invites.mockResolvedValue([unused])
    usersApi.invite.mockResolvedValue(inviteForMei)
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const strip = () => wrapper.get('[data-testid="admin-users-invites"]')
    expect(strip().get('strong').text()).toBe('Admin invite expired')
    expect(strip().text()).toContain('mei@example.com · expired 25 May, 10:00 AM without being used')
    // Its link is dead already: there is nothing to cancel.
    expect(
      strip()
        .findAll('button')
        .map((button) => button.text()),
    ).toEqual(['Resend'])

    usersApi.invites.mockResolvedValue([inviteForMei])
    await strip().get('button').trigger('click')
    await flushPromises()
    expect(usersApi.invite).toHaveBeenCalledExactlyOnceWith(unused.email, expect.any(String), unused.sentAt, true)
    expect(strip().get('strong').text()).toBe('Admin invite pending')
  })

  it('expires an invite on screen and treats a send after expiry as a new operation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-05-25T09:59:59Z'))
    const expiring = { ...inviteForMei, expiresAt: '2026-05-25T10:00:00Z' }
    usersApi.invites.mockResolvedValue([expiring])
    usersApi.invite.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(inviteForMei)
    usersApi.inviteStatus.mockRejectedValueOnce(new Error('Offline'))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const resend = wrapper.get('[data-testid="admin-users-resend-invite"]')
    await resend.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-users-cancel-invite"]').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.find('[data-testid="admin-users-cancel-invite"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-invites"] strong').text()).toBe('Admin invite expired')
    expect(usersApi.invites).toHaveBeenCalledTimes(2)
    await resend.trigger('click')
    await flushPromises()
    expect(usersApi.invite).toHaveBeenLastCalledWith(expiring.email, expect.any(String), expiring.sentAt, true)
    expect(itemAt(usersApi.invite.mock.calls, 1)[1]).not.toBe(itemAt(usersApi.invite.mock.calls, 0)[1])
  })

  it('checks the link generation after a lost resend and finishes only a confirmed submission', async () => {
    usersApi.invites.mockResolvedValue([inviteForMei])
    usersApi.invite.mockRejectedValue({ request: {} })
    usersApi.inviteStatus
      .mockResolvedValueOnce({ state: 'PENDING', sentAt: inviteForMei.sentAt })
      .mockResolvedValueOnce({ state: 'PENDING', sentAt: '2026-05-19T09:00:00' })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const resend = wrapper.get('[data-testid="admin-users-resend-invite"]')
    await resend.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toContain('could not confirm')
    await resend.trigger('click')
    await flushPromises()
    expect(itemAt(usersApi.invite.mock.calls, 1)).toEqual(itemAt(usersApi.invite.mock.calls, 0))
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('New invitation link requested.')
    usersApi.invite.mockResolvedValue(inviteForMei)
    await resend.trigger('click')
    await flushPromises()
    expect(itemAt(usersApi.invite.mock.calls, 2)[1]).not.toBe(itemAt(usersApi.invite.mock.calls, 0)[1])
  })

  it('keeps an unconfirmed resend retryable after sending a different invitation', async () => {
    const other = { ...inviteForMei, id: 4, email: 'other@example.com' }
    usersApi.invites.mockResolvedValue([inviteForMei, other])
    usersApi.invite.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(other).mockResolvedValue(inviteForMei)
    usersApi.inviteStatus.mockResolvedValue({ state: 'PENDING', sentAt: inviteForMei.sentAt })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    for (const index of [0, 1, 0]) {
      await itemAt(wrapper.findAll('[data-testid="admin-users-resend-invite"]'), index).trigger('click')
      await flushPromises()
    }
    const [first, second, retry] = usersApi.invite.mock.calls
    expect(second![1]).not.toBe(first![1])
    expect(retry).toEqual(first)
  })

  it('starts a new resend for a new link even if the previous receipt and status were lost', async () => {
    const updated = { ...inviteForMei, sentAt: '2026-05-19T09:00:00' }
    usersApi.invites.mockResolvedValueOnce([inviteForMei]).mockResolvedValue([updated])
    usersApi.invite.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(updated)
    vi.mocked(usersApi.inviteStatus, { partial: true }).mockResolvedValueOnce({ state: 'PENDING' })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const resend = wrapper.get('[data-testid="admin-users-resend-invite"]')
    await resend.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toContain('could not confirm')
    await resend.trigger('click')
    await flushPromises()
    expect(itemAt(usersApi.invite.mock.calls, 1)[1]).not.toBe(itemAt(usersApi.invite.mock.calls, 0)[1])
  })

  it('runs one invite change at a time', async () => {
    const sending = deferred<AdminInvite>()
    usersApi.invites.mockResolvedValue([inviteForMei])
    usersApi.invite.mockReturnValue(sending.promise)
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')

    await wrapper.get('[data-testid="admin-users-resend-invite"]').trigger('click')
    const buttons = wrapper.findAll<HTMLButtonElement>('.admin-users-invite button')
    expect(buttons.map((button) => button.element.disabled)).toEqual([true, true])
    expect(buttons.map((button) => button.attributes('aria-busy'))).toEqual(['true', 'false'])

    sending.resolve(inviteForMei)
    await flushPromises()
    expect(wrapper.findAll<HTMLButtonElement>('.admin-users-invite button').map((b) => b.element.disabled)).toEqual([
      false,
      false,
    ])
  })

  it('says why an invite accepted meanwhile cannot be cancelled, and shows the new admin', async () => {
    usersApi.invites.mockResolvedValue([inviteForMei])
    usersApi.cancelInvite.mockRejectedValue(apiStatusError(409, 'This invite was already accepted.'))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const lists = usersApi.list.mock.calls.length

    usersApi.invites.mockResolvedValue([])
    await wrapper.get('[data-testid="admin-users-cancel-invite"]').trigger('click')
    await flushPromises()

    expect(usersApi.invites).toHaveBeenCalledTimes(2)
    expect(usersApi.list.mock.calls.length).toBeGreaterThan(lists)
    expect(wrapper.find('[data-testid="admin-users-invites"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toBe('This invite was already accepted.')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('keeps the invite listed with the reason when it cannot be cancelled', async () => {
    usersApi.invites.mockResolvedValue([inviteForMei])
    usersApi.inviteStatus.mockResolvedValue({ state: 'PENDING', sentAt: inviteForMei.sentAt })
    usersApi.cancelInvite.mockRejectedValue(apiStatusError(500, 'Server error'))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')

    await wrapper.get('[data-testid="admin-users-cancel-invite"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toContain('could not confirm')
    expect(wrapper.get('[data-testid="admin-users-invites"]').text()).toContain('mei@example.com')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('offers Undo after a lost cancellation reply and checks whether restoring the same link succeeded', async () => {
    usersApi.invites
      .mockResolvedValueOnce([inviteForMei])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([inviteForMei])
    usersApi.cancelInvite.mockRejectedValue({ request: {} })
    usersApi.restoreInvite.mockRejectedValue({ response: { status: 504 } })
    usersApi.inviteStatus
      .mockResolvedValueOnce({ state: 'CANCELLED', sentAt: inviteForMei.sentAt })
      .mockResolvedValueOnce({ state: 'PENDING', sentAt: inviteForMei.sentAt })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    await wrapper.get('[data-testid="admin-users-cancel-invite"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.admin-users-invite').exists()).toBe(false)
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()
    expect(wrapper.get('.admin-users-invite').text()).toContain(inviteForMei.email)
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('Invite restored.')
    expect(usersApi.cancelInvite).toHaveBeenCalledTimes(1)
    expect(usersApi.restoreInvite).toHaveBeenCalledTimes(1)
  })

  it('does not offer to undo a cancellation of a different link generation', async () => {
    usersApi.invites.mockResolvedValueOnce([inviteForMei]).mockResolvedValueOnce([])
    usersApi.cancelInvite.mockRejectedValue({ response: { status: 504 } })
    usersApi.inviteStatus.mockResolvedValueOnce({ state: 'CANCELLED', sentAt: '2026-05-27T09:00:00' })
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    await wrapper.get('[data-testid="admin-users-cancel-invite"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toContain('could not confirm')
    expect(wrapper.find('[data-testid="toast"] .toast-action').exists()).toBe(false)
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toContain(
      'Perubahan ini belum dapat disahkan.',
    )
    expect(usersApi.cancelInvite).toHaveBeenCalledOnce()
  })

  it('says under the strip when the cancel cannot be undone', async () => {
    usersApi.invites.mockResolvedValue([inviteForMei])
    usersApi.cancelInvite.mockResolvedValue(null)
    usersApi.restoreInvite.mockRejectedValue(apiStatusError(409, 'This invite was already accepted.'))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    usersApi.invites.mockResolvedValue([])
    await wrapper.get('[data-testid="admin-users-cancel-invite"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()
    expect(usersApi.restoreInvite).toHaveBeenCalledExactlyOnceWith(inviteForMei.id, inviteForMei.sentAt)
    expect(wrapper.get('[data-testid="admin-users-invite-error"]').text()).toBe('This invite was already accepted.')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('checks the invite email when the field is left, then on every change until it is fixed', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    await wrapper.get('[data-testid="admin-users-invite"]').trigger('click')
    const email = () => wrapper.get('[data-testid="admin-users-invite-email"]')
    const send = () => wrapper.get('[data-testid="admin-users-send-invite"]')

    // Nothing is checked while the admin is still typing for the first time.
    await email().setValue('mei@')
    expect(wrapper.find('#admin-users-invite-error').exists()).toBe(false)
    expect(send().attributes('disabled')).toBeUndefined()

    await email().trigger('blur')
    expect(wrapper.get('#admin-users-invite-error').text()).toBe('Enter a full email address, like name@example.com.')
    expect(email().attributes('aria-invalid')).toBe('true')
    expect(email().attributes('aria-describedby')).toBe('admin-users-invite-error admin-users-invite-hint')
    expect(send().attributes('disabled')).toBeDefined()

    // While the error shows, each change is checked: an empty field says so, a full address clears it.
    await email().setValue('')
    expect(wrapper.get('#admin-users-invite-error').text()).toBe('Enter the email address to invite.')
    expect(send().attributes('disabled')).toBeDefined()
    await email().setValue('mei@example.com')
    expect(wrapper.find('#admin-users-invite-error').exists()).toBe(false)
    expect(email().attributes('aria-describedby')).toBe('admin-users-invite-hint')
    expect(send().attributes('disabled')).toBeUndefined()
    expect(usersApi.invite).not.toHaveBeenCalled()
  })

  it('starts the invite form clean again after it was closed with an error', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    await wrapper.get('[data-testid="admin-users-invite"]').trigger('click')
    await wrapper.get('[data-testid="admin-users-invite-email"]').trigger('blur')
    expect(wrapper.find('#admin-users-invite-error').exists()).toBe(true)
    await buttonNamed(wrapper.get('[data-testid="admin-users-invite-dialog"]'), 'Cancel').trigger('click')

    await wrapper.get('[data-testid="admin-users-invite"]').trigger('click')
    expect(wrapper.find('#admin-users-invite-error').exists()).toBe(false)
    expect(wrapper.get('[data-testid="admin-users-send-invite"]').attributes('disabled')).toBeUndefined()
  })

  it('sends an invite only once while the form is pending', async () => {
    const { form, invite } = await startInvite()
    await form.trigger('submit')
    invite.resolve(inviteForMei)
    await flushPromises()

    expect(usersApi.invite).toHaveBeenCalledTimes(1)
  })

  it('keeps the submitted invite draft locked until a failure permits retry', async () => {
    const { wrapper, invite } = await startInvite()
    const dialog = wrapper.get('[data-testid="admin-users-invite-dialog"]')
    expect(dialog.findAll('button').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    expect(wrapper.get('[data-testid="admin-users-invite-email"]').attributes('disabled')).toBeDefined()
    pressEscape()
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-users-invite-dialog"]').exists()).toBe(true)

    invite.reject(new Error('Invite service unavailable'))
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-invite-email"]').attributes('aria-invalid')).toBe('false')
    expect(wrapper.get('#admin-users-invite-error').text()).toContain('could not confirm')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('#admin-users-invite-error').text()).toContain('暂时无法确认邀请请求')
    expect(wrapper.get<HTMLInputElement>('[data-testid="admin-users-invite-email"]').element.value).toBe(
      'mei@example.com',
    )
    expect(wrapper.get('[data-testid="admin-users-send-invite"]').attributes('disabled')).toBeUndefined()
    usersApi.invite.mockResolvedValue(inviteForMei)
    await wrapper.get('#admin-users-invite-form').trigger('submit')
    await flushPromises()
    expect(usersApi.invite).toHaveBeenCalledTimes(2)
    expect(itemAt(usersApi.invite.mock.calls, 1)).toEqual(itemAt(usersApi.invite.mock.calls, 0))
    expect(wrapper.find('[data-testid="admin-users-invite-dialog"]').exists()).toBe(false)
  })

  it('refreshes conflicting invitations and uses a fresh ID only after another explicit submission', async () => {
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const form = await fillInvite(wrapper)
    const message = 'This invite has changed. Check the latest invitation before trying again.'
    usersApi.invite.mockRejectedValueOnce(apiStatusError(409, message)).mockResolvedValue(inviteForMei)
    usersApi.invites.mockResolvedValue([inviteForMei])
    await form.trigger('submit')
    await flushPromises()
    expect(wrapper.get('#admin-users-invite-error').text()).toBe(message)
    expect(wrapper.get('.admin-users-invite').text()).toContain(inviteForMei.email)
    expect(usersApi.invite).toHaveBeenCalledOnce()
    await form.trigger('submit')
    await flushPromises()
    expect(itemAt(usersApi.invite.mock.calls, 1)[1]).not.toBe(itemAt(usersApi.invite.mock.calls, 0)[1])
  })

  it('shows why the server refused an invite without blocking a retry, until the address changes', async () => {
    usersApi.invite.mockRejectedValue(apiStatusError(409, 'This email already has an account.'))
    const { wrapper } = await mountAtRoute(AdminUsersPage, '/admin/users')
    const form = await fillInvite(wrapper)
    await form.trigger('submit')
    await flushPromises()

    // The server's answer sits under the field like any error, but the address itself is fine: Send invite stays free.
    expect(wrapper.get('#admin-users-invite-error').text()).toBe('This email already has an account.')
    expect(wrapper.get('[data-testid="admin-users-send-invite"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="admin-users-invite-email"]').trigger('blur')
    expect(wrapper.get('#admin-users-invite-error').text()).toBe('This email already has an account.')

    await wrapper.get('[data-testid="admin-users-invite-email"]').setValue('lin@example.com')
    expect(wrapper.find('#admin-users-invite-error').exists()).toBe(false)
  })

  it.each(['deactivate', 'reactivate'] as const)(
    'does not reload page data when a pending %s finishes after unmount',
    async (kind) => {
      const change = deferred<AdminUserDetail>()
      usersApi[kind].mockReturnValue(change.promise)
      const user = kind === 'deactivate' ? farah : daniel
      const { wrapper } = await mountAtRoute(AdminUsersPage, `/admin/users?user=${user.id}`)
      await submitAccessChange(wrapper, kind)
      const listCalls = usersApi.list.mock.calls.length
      wrapper.unmount()
      const changed = detailOf({ ...user, active: !user.active })
      change.resolve(changed)
      await flushPromises()
      expect(usersApi.list).toHaveBeenCalledTimes(listCalls)
    },
  )

  it.each(['success', 'failure'] as const)(
    'keeps the new selection and its dialog after an earlier reactivation’s %s',
    async (outcome) => {
      const change = deferred<AdminUserDetail>()
      usersApi.reactivate.mockReturnValue(change.promise)
      const { wrapper, router } = await mountAtRoute(AdminUsersPage, `/admin/users?user=${daniel.id}`)
      await submitAccessChange(wrapper, 'reactivate')
      // Back/forward or an address change can switch users while the change runs.
      await router.replace(`/admin/users?user=${farah.id}`)
      await flushPromises()
      await wrapper.get('[data-testid="admin-users-deactivate"]').trigger('click')
      await wrapper.get('[data-testid="admin-users-reason"]').setValue('New draft')
      if (outcome === 'success') change.resolve(detailOf({ ...daniel, active: true }))
      else change.reject(new Error('Earlier decision failed'))
      await flushPromises()

      expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain(farah.fullName)
      const dialog = wrapper.get('[data-testid="admin-users-status-dialog"]')
      expect(dialog.get('h2').text()).toContain(farah.fullName)
      expect(dialog.get<HTMLTextAreaElement>('[data-testid="admin-users-reason"]').element.value).toBe('New draft')
      expect(dialog.find('[role="alert"]').exists()).toBe(false)
      expect(dialog.get('[data-testid="admin-users-status-dialog-confirm"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    },
  )

  it.each(['success', 'failure'] as const)(
    'closes the dialog on another selection and frees its Reactivate after an earlier deactivation’s %s',
    async (outcome) => {
      const change = deferred<AdminUserDetail>()
      usersApi.deactivate.mockReturnValue(change.promise)
      const { wrapper, router } = await mountAtRoute(AdminUsersPage, `/admin/users?user=${farah.id}`)
      await submitAccessChange(wrapper, 'deactivate', 'First decision')
      await router.replace(`/admin/users?user=${daniel.id}`)
      await flushPromises()
      expect(wrapper.find('[data-testid="admin-users-status-dialog"]').exists()).toBe(false)
      if (outcome === 'success') change.resolve(detailOf({ ...farah, active: false }))
      else change.reject(new Error('Earlier decision failed'))
      await flushPromises()

      expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain(daniel.fullName)
      expect(wrapper.get('[data-testid="admin-users-reactivate"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.find('[data-testid="admin-users-access-error"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    },
  )

  it.each(['success', 'failure'] as const)('keeps a reopened account current after a late %s', async (outcome) => {
    const change = deferred<AdminUserDetail>()
    usersApi.reactivate.mockReturnValue(change.promise)
    const { wrapper, router } = await mountAtRoute(AdminUsersPage, '/admin/users?user=9')
    await submitAccessChange(wrapper, 'reactivate')
    await router.replace('/admin/users?user=7')
    await flushPromises()
    usersApi.get.mockResolvedValue(detailOf(daniel, { updatedAt: 'v3', fullName: 'New display name' }))
    await router.replace('/admin/users?user=9')
    await flushPromises()
    if (outcome === 'success') change.resolve(detailOf({ ...daniel, active: true }, { updatedAt: 'v2' }))
    else change.reject({ response: { status: 400 } })
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-users-detail"]').text()).toContain('New display name')
    expect(wrapper.get('[data-testid="admin-users-reactivate"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="admin-users-access-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('does not reload invites when a pending invitation finishes after unmount', async () => {
    const { wrapper, invite } = await startInvite()
    const calls = usersApi.invites.mock.calls.length
    wrapper.unmount()
    invite.resolve(inviteForMei)
    await flushPromises()
    expect(usersApi.invites).toHaveBeenCalledTimes(calls)
  })
})
