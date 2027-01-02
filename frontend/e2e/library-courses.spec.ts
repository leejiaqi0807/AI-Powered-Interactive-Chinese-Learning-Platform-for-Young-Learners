import { E2E_ACCOUNTS } from './accounts'
import { finishCourse } from './courseJourney'
import { fixtureSql } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  registerStudent,
  resetNextRequest,
  signIn,
  signOut,
  test,
} from './support'

// The local profile seeds this separate content library, with embedded videos and fill-in questions.
const library = [
  'First meetings in Mandarin',
  'Mandarin for the classroom',
  'Planning a weekend with friends',
  'Ordering tea and dining out',
  'Shopping from market to mall',
  'From the airport to your hotel',
  'Your first week at work',
] as const

// The base library commits before the 27 scene courses. Wait for both transactions.
test.beforeAll(async () => {
  await expect
    .poll(() => Number(fixtureSql("SELECT COUNT(*) FROM course_packages WHERE content_status='PUBLISHED'")), {
      timeout: 60_000,
    })
    .toBe(library.length + 27)
  expect(Number(fixtureSql('SELECT COUNT(*) FROM learn_units'))).toBe(52)
})

for (const title of library) {
  test('installed library from join to completion: ' + title, async ({ page }) => {
    test.setTimeout(180_000)
    await finishCourse(page, title, 4)
  })
}

test('an installed library with no demo queues shows real empty states and returns to zero after a new support case', async ({
  page,
  expectedConsoleErrors,
}) => {
  const path = '/admin/dashboard'
  await signIn(page, E2E_ACCOUNTS.admin, path)
  const drafts = page.getByTestId('admin-home-queue-class-drafts')
  const reports = page.getByTestId('admin-home-queue-reports')
  const support = page.getByTestId('admin-home-queue-support')
  await expect(drafts).toContainText('No class drafts.')
  await drafts.getByRole('link').click()
  await expect(page.getByTestId('admin-classes-row').first()).toBeVisible()
  await expect(page.getByTestId('admin-classes-status')).toHaveValue('')
  await page.goto(path)
  await expect(reports).toContainText('Nothing waiting.')
  await reports.getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'No reports', exact: true })).toBeVisible()
  expectedConsoleErrors.push(failedWith(404))
  const missingReport = '**/admin/ai/reports/92831'
  const lookup = page.waitForResponse(missingReport)
  await page.goto('/admin/ai?report=92831')
  expect((await lookup).status()).toBe(404)
  const retryReport = page.getByRole('button', { name: 'Try again' })
  const reread = page.waitForResponse(missingReport)
  await retryReport.click()
  expect((await reread).status()).toBe(404)
  await expect(retryReport).toBeVisible()
  await expect(page.getByTestId('admin-ai-report-detail')).toHaveCount(0)
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'No reports', exact: true })).toBeVisible()
  await page.goto('/admin/ai/settings')
  await expect(page.getByText('Not changed since the platform was set up.')).toBeVisible()
  await page.goto('/admin/ai/usage')
  await expect(page.getByRole('heading', { name: 'No requests', exact: true })).toBeVisible()
  await page.goto(path)
  await expect(support).toContainText('Nothing waiting.')
  await support.getByRole('link').click()
  await expect(page.getByText('All caught up', { exact: true })).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  const learner = await registerStudent(page, 'Library Reader', 'library-support')
  const topic = 'Question about the first lesson ' + Date.now()
  await page.goto('/student/support')
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(topic)
  await page.locator('#ticket-body').fill('Where can I find a list of greetings?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(topic)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, path)
  await expect(support.locator('.count-badge')).toHaveText('1')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/admin\/support\/\d+(?:\?.*)?$/)
  await support.getByRole('link').filter({ hasText: topic }).click()
  const panel = page.getByTestId('admin-support-detail')
  const retry = page.locator('.admin-detail-slot').getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('admin-support-send')).toHaveCount(0)
  await retry.click()
  await expect(panel).toContainText(learner.email)
  const reply = 'Open the first unit guidebook for its greetings.'
  await page.getByTestId('admin-support-reply').fill(reply)
  await page.getByTestId('admin-support-send').click()
  await expect(panel).toContainText(reply)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'Support replied' })
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ticket-title')).toContainText(topic)
  await expect(page.locator('.support-messages')).toContainText(reply)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, path)
  await expect(support).toContainText('Nothing waiting.')
  await expect(support.locator('.count-badge')).toHaveCount(0)
  expect(fixtureSql("SELECT COUNT(*) FROM support_requests WHERE request_status='OPEN'").trim()).toBe('0')
})
