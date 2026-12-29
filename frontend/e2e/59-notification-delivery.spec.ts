import type { Locator, Page } from '@playwright/test'

import type { NotificationPageResponse, NotificationReadResult } from '../src/types/api'
import type { LearnerConversation, SupportRequestCreated, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  loseNextReply,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  resultOf,
  sidebar,
  signIn,
  test,
} from './support'

// A standalone demo with mail off. Read only the real notifications and support records created from the UI.
const readOne = /\/api\/v1\/notifications\/[0-9]+\/read$/
const readAll = '**/api/v1/notifications/read-all'
const undoRead = '**/api/v1/notifications/unread'
const unread = 'UNREAD\t0\t0'
const reversible = 'READ\t1\t1'
const history = 'READ\t1\t0'

function item(page: Page, number: number) {
  return page.getByTestId('notification-item').filter({ hasText: new RegExp('#' + number + '(?![0-9])') })
}

function undo(page: Page) {
  return page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true })
}

function stored(user: number, number: number) {
  return fixtureSql(
    "SELECT n.notification_status,n.read_at IS NOT NULL,n.read_undoable+0 FROM notifications n JOIN support_requests r ON n.target_type='SupportRequest' AND n.target_id=r.id WHERE n.user_id=" +
      user +
      ' AND r.request_number=' +
      number,
  ).trim()
}

function feed(page: Page) {
  return page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1/notifications',
  )
}

async function networkChange(page: Page, button: Locator, pattern: string | RegExp, when: 'before' | 'after') {
  // Forward the original browser write only in the lost-receipt case. Both paths trigger the application's own GET.
  if (when === 'before') await resetNextRequest(page, pattern)
  else await loseNextReply(page, pattern)
  const refreshed = feed(page)
  await button.click()
  const current = await resultOf<NotificationPageResponse>(refreshed)
  await expect(page.getByTestId('notifications-filter-unread')).toHaveText('Unread · ' + current.counts.unread)
  await expect(page.getByTestId('notifications-filter-read')).toHaveText('Read · ' + current.counts.read)
  const error = page.locator('.data-notice[role=alert]')
  if (when === 'before') await expect(error).toBeVisible()
  else await expect(error).toHaveCount(0)
  await expect(undo(page)).toHaveCount(0)
  return current
}

async function markRead(page: Page, number: number) {
  const saved = page.waitForResponse(readOne)
  await item(page, number).getByTestId('notification-mark-read').click()
  expect(await resultOf<NotificationReadResult>(saved)).toMatchObject({ changed: true, status: 'READ' })
  await undo(page).hover()
}

async function openTicket(page: Page, subject: string) {
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Can you explain ' + subject + '?')
  const sent = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/users/me/support',
  )
  await page.getByTestId('ticket-send').click()
  const { number } = await resultOf<SupportRequestCreated>(sent)
  await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
  return number
}

async function closeTicket(page: Page, number: number) {
  await page.getByTestId('ticket-close').click()
  const closed = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/users/me/support/' + number + '/solve',
  )
  await page.getByTestId('confirm-dialog-confirm').click()
  expect((await resultOf<LearnerConversation>(closed)).request).toMatchObject({ number, status: 'SOLVED' })
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
}

test('notification delivery reconciles single reads, bulk reads, lost Undo receipts and one withdrawn support task across both inboxes', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  expectedConsoleErrors.push(CONNECTION_RESET)
  otherDevice.expectedConsoleErrors.push(CONNECTION_RESET, failedWith(404))
  const admin = otherDevice.page
  const student = await registerStudent(page, 'Reading Group', 'notification-delivery')
  const owner = userId(student.email)
  const agent = userId(E2E_ACCOUNTS.admin.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Support' }).click()
  const first = await openTicket(page, 'the difference between tones')
  await page.getByTestId('new-ticket').click()
  const second = await openTicket(page, 'the review schedule')
  await page.getByTestId('new-ticket').click()
  const third = await openTicket(page, 'the lesson exercises')
  await page.getByTestId('new-ticket').click()
  const removed = await openTicket(page, 'the example I just found')
  const pending = [first, second, third]
  await signIn(admin, E2E_ACCOUNTS.admin)
  await admin.getByTestId('topbar-notifications').click()
  const mark = (n: number) => item(admin, n).getByTestId('notification-mark-read')
  for (const n of [...pending, removed]) {
    await expect(mark(n)).toBeEnabled()
    expect(stored(agent, n)).toBe(unread)
  }

  await test.step('The learner closes an unanswered request. A stale task disappears on 404 without reviving it.', async () => {
    await closeTicket(page, removed)
    expect(stored(agent, removed)).toBe('')
    const rejected = admin.waitForResponse(readOne)
    const refreshed = feed(admin)
    await mark(removed).click()
    expect((await rejected).status()).toBe(404)
    await resultOf<NotificationPageResponse>(refreshed)
    await expect(item(admin, removed)).toHaveCount(0)
    await expect(admin.locator('.data-notice[role=alert]')).toHaveCount(0)
    await expect(undo(admin)).toHaveCount(0)
    expect(stored(owner, removed)).toBe('')
  })

  await test.step('A failed read can be retried. A lost Undo and then a lost read receipt are both confirmed from the feed.', async () => {
    await networkChange(admin, mark(first), readOne, 'before')
    await expect(mark(first)).toBeEnabled()
    expect(stored(agent, first)).toBe(unread)
    await markRead(admin, first)
    expect(stored(agent, first)).toBe(reversible)
    await networkChange(admin, undo(admin), undoRead, 'after')
    await expect(mark(first)).toBeEnabled()
    expect(stored(agent, first)).toBe(unread)
    await networkChange(admin, mark(first), readOne, 'after')
    await expect(mark(first)).toHaveCount(0)
    expect(stored(agent, first)).toBe(reversible)
  })

  await test.step('Undo stopped before reaching the server keeps a read. Bulk read distinguishes a dropped request from a dropped receipt.', async () => {
    await markRead(admin, second)
    await networkChange(admin, undo(admin), undoRead, 'before')
    await expect(mark(second)).toHaveCount(0)
    expect(stored(agent, second)).toBe(reversible)
    const all = admin.getByTestId('notifications-mark-all')
    await networkChange(admin, all, readAll, 'before')
    expect(stored(agent, third)).toBe(unread)
    await expect(mark(third)).toBeEnabled()
    const read = await networkChange(admin, all, readAll, 'after')
    expect(read.counts.unread).toBe(0)
    await expect(all).toHaveCount(0)
    await admin.reload()
    await expect(admin.getByTestId('notifications-filter-unread')).toHaveText('Unread · 0')
    for (const n of pending) {
      await expect(item(admin, n)).toBeVisible()
      await expect(mark(n)).toHaveCount(0)
      expect(stored(agent, n)).toBe(reversible)
    }
  })

  const answer = (number: number) => 'Here is the worked example for request #' + number + '.'
  await test.step('Read tasks still open the correct conversation. Replying retires the task and creates only the correct student notice.', async () => {
    for (const n of pending) {
      if (n !== first) await admin.getByTestId('topbar-notifications').click()
      await admin.getByTestId('notifications-filter-read').click()
      await item(admin, n).getByTestId('notification-open').click()
      const detail = admin.getByTestId('admin-support-detail')
      await expect(detail).toContainText(student.email)
      await expect(detail.locator('header')).toContainText('#' + n)
      await detail.getByTestId('admin-support-reply').fill(answer(n))
      const submitted = admin.waitForResponse(
        (r) => r.request().method() === 'POST' && /\/admin\/support\/[0-9]+\/replies$/.test(new URL(r.url()).pathname),
      )
      await detail.getByTestId('admin-support-send').click()
      const result = await resultOf<SupportRequestDetail>(submitted)
      expect(result.request).toMatchObject({ number: n, status: 'ANSWERED', requesterEmail: student.email })
      expect(result.messages.at(-1)).toMatchObject({ body: answer(n), deliveryStatus: 'IN_APP' })
      await expect(detail).toContainText('Delivered in Support')
      expect(stored(agent, n)).toBe(history)
      expect(stored(owner, n)).toBe(unread)
    }
  })

  await test.step('The student restores the whole unread filter from an interrupted bulk Undo and reconciles a read missing from that filter.', async () => {
    await page.getByTestId('topbar-notifications').click()
    await expect(page.getByTestId('notifications-filter-unread')).toHaveText('Unread · 3')
    await page.getByTestId('notifications-filter-read').click()
    await expect(page.getByTestId('notifications-filter-empty')).toContainText('Nothing read yet')
    await page.getByTestId('notifications-filter-unread').click()
    await expect(page.getByTestId('notification-mark-read')).toHaveCount(3)
    const changed = page.waitForResponse(readAll)
    await page.getByTestId('notifications-mark-all').click()
    expect(await resultOf<number[]>(changed)).toHaveLength(3)
    await undo(page).hover()
    await expect(page.getByTestId('notifications-filter-empty')).toContainText('No unread notifications.')
    for (const n of pending) expect(stored(owner, n)).toBe(reversible)
    const restored = await networkChange(page, undo(page), undoRead, 'after')
    expect(restored.counts).toEqual({ unread: 3, read: 0 })
    await expect(page.getByTestId('notification-mark-read')).toHaveCount(3)
    for (const n of pending) expect(stored(owner, n)).toBe(unread)
    const subset = await networkChange(page, item(page, first).getByTestId('notification-mark-read'), readOne, 'after')
    expect(subset.counts).toEqual({ unread: 2, read: 1 })
    await expect(item(page, first)).toHaveCount(0)
    expect(stored(owner, first)).toBe(reversible)
    await page.getByTestId('notifications-filter-read').click()
    await expect(item(page, first)).toHaveCount(1)
  })

  await test.step('Open each answer from the correct filter, close every request and revisit both inboxes.', async () => {
    for (const n of pending) {
      if (n !== first) {
        await page.getByTestId('topbar-notifications').click()
        await page.getByTestId('notifications-filter-unread').click()
      }
      await item(page, n).getByTestId('notification-open').click()
      await expect(page.getByTestId('ticket-title')).toContainText('#' + n)
      await expect(page.locator('.support-messages li').last()).toContainText(answer(n))
      expect(stored(owner, n)).toBe(reversible)
      await closeTicket(page, n)
      expect(stored(owner, n)).toBe(history)
    }
    for (const tab of [page, admin]) {
      await tab.getByTestId('topbar-notifications').click()
      await tab.reload()
      await expect(tab.getByTestId('notifications-filter-unread')).toHaveText('Unread · 0')
      await tab.getByTestId('notifications-filter-read').click()
      for (const n of pending) await expect(item(tab, n)).toBeVisible()
      await expect(item(tab, removed)).toHaveCount(0)
    }
    const created = ' FROM support_requests WHERE requester_user_id=' + owner
    expect(
      fixtureSql('SELECT COUNT(*)' + created + " AND request_status='SOLVED' AND closed_by='REQUESTER'").trim(),
    ).toBe('4')
    expect(
      fixtureSql(
        "SELECT SUM(action_type='SUPPORT_REPLY_SENT'),SUM(action_type='SUPPORT_REQUEST_SOLVED') FROM audit_logs WHERE target_type='SupportRequest' AND target_id IN (SELECT id" +
          created +
          ')',
      ).trim(),
    ).toBe('3\t4')
    expect(
      fixtureSql(
        "SELECT COUNT(*) FROM notifications WHERE target_type='SupportRequest' AND (notification_status='UNREAD' OR read_undoable) AND target_id IN (SELECT id" +
          created +
          ')',
      ).trim(),
    ).toBe('0')
  })
})
