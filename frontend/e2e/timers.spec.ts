import { setTimeout as wait } from 'node:timers/promises'

import { E2E_ACCOUNTS, E2E_FRONTEND_URL } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { inbox, mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import { buildSetupDraft, selectPracticeSet } from './studentSupport'
import { expect, failedWith, registerStudent, sidebar, signIn, submitSignIn, test } from './support'

// No demo watermarks, clock overrides, direct API actions or SQL writes. The first reminder scan runs
// one minute after server startup. Every condition for sending a reminder is created through the UI.
test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

test('a fresh installation schedules reminders and a support digest, then removes expired sessions', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(410_000)
  const started = Date.now()
  const learner = await registerStudent(page, 'Scheduled Reader', 'scheduled-reader')
  const initial = await nextLink(learner.email, 'confirm-email')
  const start = await buildSetupDraft(page)
  await start.click()
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await selectPracticeSet(page, 'Travel Words')
  const cards = [
    ['机场', 'airport'],
    ['飞机', 'plane'],
    ['酒店', 'hotel'],
    ['护照', 'passport'],
    ['地铁', 'underground train'],
    ['出租车', 'taxi'],
  ] as const
  for (const [word] of cards) {
    await expect(page.getByTestId('flashcard')).toContainText(word)
    await page.getByTestId('flip').click()
    await page.getByTestId('rate-learning').click()
  }
  await expect(page.getByTestId('set-done')).toContainText('6 added to Revision')
  await sidebar(page).locator('a[href="/student/support"]').click()
  const topic = 'Which words should I review?'
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(topic)
  await page.locator('#ticket-body').fill('How can I work through the six words in my travel set?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(topic)
  const owner = userId(learner.email)
  const profile = studentId(learner.email)
  const waiting = () =>
    Number(fixtureSql(`SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${profile} AND cleared_at IS NULL`))
  expect(waiting()).toBe(6)
  const reminders = `FROM notifications WHERE user_id=${owner} AND notification_type IN ('DAILY_GOAL_REMINDER','MISTAKES_TO_REVIEW')`
  const count = (where: string) => Number(fixtureSql('SELECT COUNT(*) ' + where))
  expect(count(reminders)).toBe(0)
  await expect.poll(() => count(reminders), { intervals: [1500], timeout: 90_000 }).toBe(2)
  const digest = await nextMail(E2E_ACCOUNTS.admin.email)
  expect(digest).toContain('Support requests: 1')
  const supportLink = E2E_FRONTEND_URL + '/admin/support'
  expect(digest.split(/\s+/).filter((word) => word.startsWith('http'))).toEqual([supportLink])
  const admin = otherDevice.page
  await admin.goto(supportLink)
  await submitSignIn(admin, E2E_ACCOUNTS.admin)
  await expect(admin.getByTestId('admin-support-detail')).toContainText(topic)
  const answer = 'Open Revision and select Start review to practise your six words.'
  await admin.getByTestId('admin-support-reply').fill(answer)
  await admin.getByTestId('admin-support-send').click()
  await expect(admin.getByTestId('admin-support-detail')).toContainText(answer)
  expect(await nextMail(learner.email)).toContain(answer)
  const bell = page.getByTestId('topbar-notifications')
  const note = (title: string) => page.getByTestId('notification-item').filter({ hasText: title })
  await bell.click()
  await note('Support replied').getByTestId('notification-open').click()
  await expect(page.locator('.support-messages')).toContainText(answer)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  const adminSessions = 'FROM refresh_tokens WHERE user_id=' + userId(E2E_ACCOUNTS.admin.email)
  expect(count(adminSessions)).toBeGreaterThan(0)
  await bell.click()
  await expect(note('Daily goal reminder')).toContainText('5 XP')
  await note('Daily goal reminder').getByTestId('notification-open').click()
  await expect(page.getByRole('region', { name: 'Daily goal' })).toContainText(/15\s*\/\s*20 XP/)
  await bell.click()
  await expect(note('Revision reminder')).toContainText('6 items to review')
  await note('Revision reminder').getByTestId('notification-open').click()
  await expect(page.getByTestId('revision-row')).toHaveCount(6)
  await page.getByTestId('start-review').click()
  const question = page.getByRole('region', { name: 'Select the correct meaning' })
  for (const [word, meaning] of cards) {
    await expect(question).toContainText(word)
    await question.getByRole('button', { name: meaning, exact: true }).click()
    await page.getByTestId('check').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('review-complete')).toContainText('30 / 20 XP today')
  await page.getByTestId('review-done').click()
  expect(waiting()).toBe(0)
  expect(count(reminders + " AND notification_status='READ' AND read_at IS NOT NULL")).toBe(2)
  await sidebar(page).getByRole('link', { name: 'Home' }).click()

  // Observe real one-minute cooldowns while the scheduler ticks again. Reloading Home exercises
  // refresh after access-token expiry. The administrator remains idle until the whole session expires.
  const resend = page.getByTestId('send-again')
  let last = initial
  for (let n = 2; n <= 5; n++) {
    if (n === 2) await wait(Math.max(0, started + 65_000 - Date.now()))
    else await wait(60_100)
    await page.reload()
    await resend.click()
    const next = await nextLink(learner.email, 'confirm-email')
    expect(next).not.toBe(last)
    last = next
    expect(count(`FROM email_confirmation_tokens WHERE user_id=${owner}`)).toBe(n)
  }
  expectedConsoleErrors.push(failedWith(429), failedWith(400))
  await resend.click()
  await expect(page.getByTestId('home-email').getByRole('alert')).toContainText(/limit for the past day/i)
  await page.goto(initial)
  await expect(page.getByTestId('confirm-email-error')).toBeVisible()
  await page.goto(last)
  await expect(page.getByTestId('confirm-email-done')).toContainText(learner.email)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  await expect(resend).toHaveCount(0)
  expect(count(`FROM email_confirmation_tokens WHERE user_id=${owner} AND used_at IS NOT NULL`)).toBe(5)
  expect(inbox.filter((m) => m.to === E2E_ACCOUNTS.admin.email)).toHaveLength(0)
  expect(count(reminders)).toBe(2)
  await admin.reload()
  await expect(admin.getByTestId('login-submit')).toBeVisible()
  // The real cleanup task first fires five minutes after startup. Expired rotations in the
  // learner's still-active family must remain available for its session start and replay checks.
  await expect.poll(() => count(adminSessions), { intervals: [2000], timeout: 100_000 }).toBe(0)
  expect(count(`FROM refresh_tokens WHERE user_id=${owner}`)).toBeGreaterThan(1)
  await page.reload()
  await expect(page.getByTestId('home-next')).toBeVisible()
  await signIn(admin, E2E_ACCOUNTS.admin)
  await expect(admin.getByTestId('admin-home-queue-support')).toContainText('Nothing waiting.')
  expect(
    count(
      `FROM support_requests WHERE requester_user_id=${owner} AND request_status='SOLVED' AND closed_by='REQUESTER'`,
    ),
  ).toBe(1)
})
