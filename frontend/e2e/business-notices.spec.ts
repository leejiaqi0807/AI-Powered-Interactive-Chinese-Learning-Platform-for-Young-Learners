import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { expect, numberIn, postponeSetup, registerStudent, resultOf, signIn, signOut, test } from './support'

function notice(page: Page, text: string) {
  return page.getByTestId('notification-item').filter({ hasText: text })
}

async function readBeforeChange(page: Page, text: string) {
  const item = notice(page, text)
  await item.getByTestId('notification-mark-read').click()
  const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo' })
  await undo.hover()
  await expect(item.getByTestId('notification-mark-read')).toHaveCount(0)
  return async () => {
    const response = page.waitForResponse('**/notifications/unread')
    await undo.click()
    expect(await resultOf(response)).toEqual([])
    await page.reload()
    await expect(item).toBeVisible()
    await expect(item.getByTestId('notification-mark-read')).toHaveCount(0)
  }
}

test('undo after a practice withdrawal keeps the announcement read and republication still opens it', async ({
  page,
  otherDevice,
}) => {
  const student = await registerStudent(page, 'Word Reader', 'notice-study')
  const id = userId(student.email)
  await postponeSetup(page)
  await page.goto('/student/practice/flashcards')
  const total = await numberIn(page.getByTestId('practice-counter').innerText(), /of (\d+)/)
  for (let i = 0; i < total; i++) {
    await page.getByTestId('flip').click()
    await page.getByTestId('rate-known').click()
  }
  await expect(page.getByTestId('set-done')).toBeVisible()
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const title = 'Finding a classroom'
  await admin.getByTestId('new-activity').click()
  await admin.getByTestId('editor-title').fill(title)
  for (const [i, [word, meaning]] of (
    [
      ['门', 'door'],
      ['窗', 'window'],
    ] as const
  ).entries()) {
    if (i) await admin.getByRole('button', { name: 'Add card' }).click()
    const fields = admin.getByTestId('editor-item').nth(i).getByRole('textbox')
    await fields.nth(0).fill(word)
    await fields.nth(2).fill(meaning)
  }
  await admin.getByTestId('editor-save').click()
  await expect(admin.getByTestId('set-editor')).toBeHidden()
  await admin.getByTestId('library-search').fill(title)
  const row = admin.getByTestId('library-row').filter({ hasText: title })
  await row.click()
  await admin.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await row.click()
  await page.goto('/student/notifications')
  const undo = await readBeforeChange(page, title)
  await admin.getByTestId('set-unpublish').click()
  await expect(row).toContainText('Draft')
  await undo()
  await row.click()
  await admin.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await page.reload()
  const history = notice(page, title)
  await expect(history).toHaveCount(1)
  expect(
    fixtureSql(
      'SELECT notification_status FROM notifications WHERE user_id=' + id + " AND notification_type='NEW_PRACTICE_SET'",
    ).trim(),
  ).toBe('READ')
  await history.getByTestId('notification-open').click()
  await expect(page).toHaveURL(/\/student\/practice\/flashcards\?set=\d+/)
  for (const meaning of ['door', 'window']) {
    await page.getByTestId('flip').click()
    await expect(page.getByTestId('flashcard')).toContainText(meaning)
    await page.getByTestId('rate-known').click()
  }
  await expect(page.getByTestId('set-done')).toBeVisible()
  await row.click()
  await admin.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
})

test('undo after support reopens a case restores no closure beside the correction', async ({ page, otherDevice }) => {
  const student = await registerStudent(page, 'Notice Reader', 'notice-followup')
  const id = userId(student.email)
  await postponeSetup(page)
  await page.goto('/student/support')
  const subject = 'What can I practise before class?'
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Are the new flashcards available?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/notifications')
  await notice(admin, subject).getByTestId('notification-open').click()
  const staff = admin.getByTestId('admin-support-detail')
  await staff.getByTestId('admin-support-solve').click()
  await expect(staff.getByTestId('admin-support-reopen')).toBeVisible()
  await page.goto('/student/notifications')
  const undo = await readBeforeChange(page, 'Support request closed')
  await staff.getByTestId('admin-support-reopen').click()
  await expect(staff.getByTestId('admin-support-solve')).toBeVisible()
  await undo()
  const correction = notice(page, 'Support request reopened')
  await expect(correction.getByTestId('notification-mark-read')).toBeVisible()
  expect(
    fixtureSql(
      'SELECT title FROM notifications WHERE user_id=' +
        id +
        " AND notification_type='SUPPORT_REQUEST' AND notification_status='UNREAD'",
    ).trim(),
  ).toBe('Support request reopened')
  await correction.getByTestId('notification-open').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  await expect(page.getByTestId('ticket-close')).toBeVisible()
  const answer = 'Open Practice, then Flashcards.'
  await staff.getByTestId('admin-support-reply').fill(answer)
  await staff.getByTestId('admin-support-send').click()
  await expect(staff).toContainText('Delivered in Support')
  await page.goto('/student/notifications')
  await notice(page, 'Support replied').getByTestId('notification-open').click()
  await expect(page.locator('.support-messages li').last()).toContainText(answer)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
})

test('a goal reached on another device retires only the daily reminder before undo', async ({ page, otherDevice }) => {
  const student = E2E_ACCOUNTS.student
  const play = otherDevice.page
  await signIn(page, student, '/student/notifications')
  await signIn(play, student, '/student/practice/flashcards')
  await expect(play.getByTestId('daily-goal')).toContainText('20 / 30 XP')
  await play.getByRole('navigation', { name: 'Practice sets' }).getByRole('searchbox').fill('Travel Words')
  await play.getByTestId('set-6').click()
  await expect(play.getByTestId('set-6')).toHaveAttribute('aria-current', 'true')
  const total = await numberIn(play.getByTestId('practice-counter').innerText(), /of (\d+)/)
  for (let i = 0; i < total; i++) {
    await play.getByTestId('flip').click()
    if (i < total - 1) await play.getByTestId('rate-known').click()
  }
  const undo = await readBeforeChange(page, 'Daily goal reminder')
  await play.getByTestId('rate-known').click()
  await expect(play.getByTestId('set-done')).toBeVisible()
  await expect(play.getByTestId('daily-goal')).toContainText('40 / 30 XP')
  await undo()
  await expect(notice(page, 'Revision reminder').getByTestId('notification-mark-read')).toBeVisible()
  await notice(page, 'Daily goal reminder').getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/home')
  await expect(page.getByRole('region', { name: 'Daily goal' })).toContainText(/40\s*\/\s*30 XP/)
  expect(
    fixtureSql(
      "SELECT notification_status,read_undoable+0 FROM notifications WHERE notification_type='DAILY_GOAL_REMINDER' AND user_id=" +
        userId(student.email),
    ).trim(),
  ).toBe('READ\t0')
})

test('replacing a lesson notice and leaving the class each retire the earlier read without losing history', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(90_000)
  const learner = await registerStudent(page, 'Class Reader', 'notice-lesson')
  const owner = userId(learner.email)
  await postponeSetup(page)
  await page.goto('/student/classes/1')
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  const staff = otherDevice.page
  await signIn(staff, E2E_ACCOUNTS.admin, '/admin/content/classes/1/lessons/1')
  const title = staff.locator('#lesson-title')
  const original = await title.inputValue()
  const revised = 'New classmates on campus'
  async function draft(name: string) {
    await title.fill(name)
    await staff.getByTestId('save-draft').click()
    await expect(staff.getByTestId('discard-changes')).toBeVisible()
    await staff.getByTestId('open-publish').click()
    await expect(staff.getByTestId('publish-confirm')).toBeVisible()
  }
  async function publish() {
    await staff.getByTestId('publish-confirm').click()
    await expect(staff.getByTestId('publish-dialog')).toBeHidden()
    await expect(staff.getByTestId('discard-changes')).toBeHidden()
  }
  await draft(revised)
  await publish()
  await page.goto('/student/notifications')
  await expect(notice(page, revised)).toBeVisible()
  await draft(original)
  const undoFirst = await readBeforeChange(page, revised)
  await publish()
  await undoFirst()
  await expect(notice(page, original).getByTestId('notification-mark-read')).toBeVisible()
  await signOut(staff, E2E_ACCOUNTS.admin)
  await signIn(staff, learner, '/student/classes/1')
  await staff.getByTestId('leave-class').click()
  const undoSecond = await readBeforeChange(page, original)
  await staff.getByTestId('confirm-dialog-confirm').click()
  await expect(staff).toHaveURL('/student/classes')
  await undoSecond()
  expect(
    fixtureSql(
      "SELECT COUNT(*) FROM notifications WHERE target_type='LESSON' AND target_id=1 AND notification_status='READ' AND NOT read_undoable AND user_id=" +
        owner,
    ).trim(),
  ).toBe('2')
  await staff.goto('/student/classes/1')
  await staff.getByTestId('join-class').click()
  await expect(staff).toHaveURL('/student/classes')
  await notice(page, revised).getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/classes/1/lessons/1')
  await expect(page.locator('h1')).toHaveText(original)
})
