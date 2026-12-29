import type { Locator, Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { inbox, mailbox, nextLink, startMailbox, whileMailboxOffline } from './localMailbox'
import { expect, failedWith, postponeSetup, registerStudent, signIn, submitSignIn, test } from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

async function checkImage(tab: Page, button: Locator, path: RegExp, original: Buffer) {
  const popup = tab.waitForEvent('popup')
  const file = tab.waitForResponse(path)
  await button.click()
  const image = await popup
  const download = await file
  expect(download.status()).toBe(200)
  expect((await download.body()).equals(original)).toBe(true)
  await expect.poll(() => image.locator('img').evaluate((element) => element.naturalWidth)).toBeGreaterThan(0)
  await image.close()
}

test('resending a new address keeps the private screenshot with its owner through a failed email, in-app reply and closure', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const owner = await registerStudent(page, 'Tea Reader', 'tea-reader')
  await postponeSetup(page)
  await page.goto(await nextLink(owner.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await page
    .getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('link', { name: 'Support', exact: true })
    .click()
  const title = 'Private lesson screenshot'
  await page.locator('#ticket-topic').selectOption('ACCOUNT')
  await page.locator('#ticket-subject').fill(title)
  await page.locator('#ticket-body').fill('Where will I find this thread if I update my account?')
  const original = await page.locator('#ticket-body').screenshot()
  await page
    .locator('#ticket-file')
    .setInputFiles({ name: 'lesson-screen.png', mimeType: 'image/png', buffer: original })
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(title)
  const number = Number(new URL(page.url()).searchParams.get('request'))
  expect(number).toBeGreaterThan(0)
  const id = userId(owner.email)
  const attachment = () =>
    fixtureSql(
      'SELECT r.requester_user_id,f.file_name,f.content_type,f.file_size FROM support_requests r JOIN support_messages m ON r.id=m.request_id JOIN uploaded_files f ON m.attachment_file_id=f.id WHERE r.request_number=' +
        number,
    ).trim()
  const file = [id, 'lesson-screen.png', 'image/png', original.length].join('\t')
  expect(attachment()).toBe(file)

  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + owner.name })
    .click()
  const email = 'next.' + owner.email
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(email)
  await page.locator('#account-email-password').fill(owner.password)
  await page.getByTestId('account-email-send').click()
  const pending = page.getByTestId('account-email-pending')
  await expect(pending).toContainText(email)
  const stale = await nextLink(email, 'confirm-email')
  const openId = () => Number(fixtureSql('SELECT id FROM email_change_tokens WHERE used_at IS NULL AND user_id=' + id))
  const first = openId()
  expect(first).toBeGreaterThan(0)
  await page.reload()
  const resent = page.waitForResponse(/\/users\/me\/email-change\/resend\?/)
  await page.getByTestId('account-email-resend').click()
  expect((await resent).status()).toBe(200)
  const current = await nextLink(email, 'confirm-email')
  expect(current).not.toBe(stale)
  const second = openId()
  expect(second).toBeGreaterThan(first)
  expectedConsoleErrors.push(failedWith(400))
  await page.goto(stale)
  await expect(page.getByTestId('confirm-email-error')).toBeVisible()
  await page.locator('.confirm-email a[href="/student/account"]').click()
  await expect(pending).toContainText(email)
  expect(openId()).toBe(second)
  expect(userId(owner.email)).toBe(id)
  await page.goto(current)
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
  expect(openId()).toBe(0)
  expect(userId(email)).toBe(id)
  expect(
    fixtureSql("SELECT COUNT(*) FROM audit_logs WHERE action_type='EMAIL_CHANGED' AND actor_user_id=" + id).trim(),
  ).toBe('1')
  await page.locator('.confirm-email a[href^="/auth"]').click()
  await expect(page).toHaveURL(/\/auth\?/)
  await submitSignIn(page, { ...owner, email })
  await expect(page).toHaveURL('/student/home')
  expect(attachment()).toBe(file)

  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/notifications')
  await admin.getByTestId('notification-item').filter({ hasText: title }).getByTestId('notification-open').click()
  const detail = admin.getByTestId('admin-support-detail')
  await expect(detail).toContainText(email)
  await checkImage(
    admin,
    detail.getByRole('button', { name: /lesson-screen\.png/ }),
    /\/admin\/support\/attachments\/\d+$/,
    original,
  )
  const answer = 'You can open this conversation from Support after you sign in.'
  await detail.getByTestId('admin-support-reply').fill(answer)
  const delivery = () =>
    fixtureSql(
      'SELECT r.request_status,COUNT(*),GROUP_CONCAT(m.delivery_status ORDER BY m.id) FROM support_requests r JOIN support_messages m ON m.request_id=r.id WHERE r.request_number=' +
        number +
        ' GROUP BY r.id',
    ).trim()
  await whileMailboxOffline(async () => {
    await detail.getByTestId('admin-support-send').click()
    await expect(detail).toContainText('Email delivery could not be confirmed.')
    expect(delivery()).toBe('OPEN\t2\tUNCONFIRMED')
  })
  const published = admin.waitForResponse(/\/admin\/support\/\d+\/replies\/\d+\/publish$/)
  await admin.getByRole('button', { name: 'Publish in Support', exact: true }).click()
  expect((await published).status()).toBe(200)
  expect(delivery()).toBe('ANSWERED\t2\tIN_APP')
  expect(inbox.some((m) => m.to === email || m.to === owner.email)).toBe(false)
  await page.getByTestId('topbar-notifications').click()
  await page
    .getByTestId('notification-item')
    .filter({ hasText: '#' + number })
    .getByTestId('notification-open')
    .click()
  await expect(page.locator('.support-messages')).toContainText(answer)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  const status = page.locator('.support-panel').last()
  await expect(status).toContainText('This request is closed.')
  await page.reload()
  await expect(status).toContainText('This request is closed.')
  await checkImage(
    page,
    page.getByTestId('ticket-screenshot'),
    /\/users\/me\/support\/\d+\/attachments\/\d+$/,
    original,
  )
  expect(attachment()).toBe(file)
  expect(delivery()).toBe('SOLVED\t2\tIN_APP')
  await admin.reload()
  await expect(detail).toContainText(answer)
  await expect(detail.getByTestId('admin-support-send')).toHaveCount(0)
})
