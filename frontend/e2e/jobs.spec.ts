import { E2E_ACCOUNTS, E2E_FRONTEND_PORT } from './accounts'
import { fixtureSql } from './localDatabase'
import { inbox, mailbox, nextMail, startMailbox } from './localMailbox'
import { expect, signIn, signOut, submitSignIn, test } from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

test('scheduled reminders reach the right learner and the daily email links to both pending admin queues', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const { admin, student } = E2E_ACCOUNTS
  const last = Number(fixtureSql('SELECT MAX(id) FROM notifications'))
  expect(last).toBeGreaterThan(0)
  const markerKeys = "'daily_goal_reminder_last_day','mistakes_reminder_last_week','review_queue_digest_last_day'"
  // The demo marks the seeded notices as already delivered. Simulate the next period without changing the clock.
  fixtureSql(`UPDATE system_settings SET setting_value='2000-01-03'
    WHERE setting_key IN ('daily_goal_reminder_last_day','mistakes_reminder_last_week')`)

  await signIn(page, admin, '/admin/account')
  await expect(page.getByTestId('account-pref-daily-summary')).toBeChecked()
  await signOut(page, admin)
  const counts = fixtureSql(`SELECT (SELECT COUNT(*) FROM ai_response_reports WHERE status='PENDING_REVIEW'),
    (SELECT COUNT(*) FROM support_requests WHERE request_status='OPEN')`)
    .trim()
    .split('\t')
  expect(counts.every((count) => Number(count) > 0)).toBe(true)
  await expect.poll(() => inbox.filter((m) => m.to === admin.email).length, { timeout: 90_000 }).toBe(1)
  const summary = await nextMail(admin.email)
  expect(summary).toContain('AI reports: ' + counts[0])
  expect(summary).toContain('Support requests: ' + counts[1])
  const links = summary.split(/\s+/).filter((part) => part.startsWith('http'))
  const origin = 'http://127.0.0.1:' + E2E_FRONTEND_PORT
  expect(links).toEqual([origin + '/admin/ai', origin + '/admin/support'])
  await page.goto(links[0]!)
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await submitSignIn(page, admin)
  await expect(page).toHaveURL('/admin/ai')
  await expect(page.getByTestId('admin-ai-report-detail').getByRole('textbox')).toBeVisible()
  await page.goto(links[1]!)
  await expect(page.getByTestId('admin-support-item')).toHaveCount(Number(counts[1]))
  await expect(page.getByTestId('admin-support-detail')).toBeVisible()
  await signOut(page, admin)

  const markers = () =>
    Number(
      fixtureSql(`SELECT COUNT(*) FROM system_settings
    WHERE setting_key IN (${markerKeys}) AND setting_value > '2000-01-03'`),
    )
  await expect.poll(markers).toBe(3)
  const delivered = `FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.id>${last}
    AND u.email='student@fyp.local' AND n.notification_type IN ('DAILY_GOAL_REMINDER','MISTAKES_TO_REVIEW')`
  expect(fixtureSql('SELECT COUNT(DISTINCT notification_type) ' + delivered).trim()).toBe('2')
  await signIn(page, student, '/student/notifications')
  const unread = page.locator('[data-testid="notification-item"].is-unread')
  const goal = unread.filter({ hasText: 'Daily goal reminder' })
  const revision = unread.filter({ hasText: 'Revision reminder' })
  await expect(goal).toHaveCount(1)
  await expect(goal).toContainText('10 XP')
  await expect(revision).toHaveCount(1)
  await expect(revision).toContainText('6 items to review')
  await goal.getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/home')
  await expect(page.getByRole('region', { name: 'Daily goal' })).toContainText(/20\s*\/\s*30 XP/)
  await page.goto('/student/notifications')
  await expect(goal).toHaveCount(0)
  await revision.getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/practice/revision')
  await expect(page.getByTestId('review-one').first()).toBeVisible()
  await page.goto('/student/notifications')
  await expect(revision).toHaveCount(0)
  expect(fixtureSql(`SELECT COUNT(*) ${delivered} AND notification_status='READ' AND read_at IS NOT NULL`).trim()).toBe(
    '2',
  )
  expect(inbox).toHaveLength(0)
})
