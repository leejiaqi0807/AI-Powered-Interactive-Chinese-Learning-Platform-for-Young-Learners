import { setTimeout as wait } from 'node:timers/promises'
import type { Page } from '@playwright/test'

import type { AdminAiResponseReportResponse, StudentAiResponseReportResponse } from '../src/types/ai'
import type { SupportRequestCreated, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_FRONTEND_URL } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { inbox, mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import { model, startProvider, stopProvider } from './localProvider'
import { confirmedStudent } from './mailAccounts'
import {
  expect,
  newStudent,
  requireFixture,
  resultOf,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  test,
  waitForApi,
} from './support'

// Fresh installation with scheduling enabled and a platform time after 08:00.
// The application owns both the schedule and its marker. All setup goes through the two desktop sessions.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const owner = E2E_ACCOUNTS.admin
const question = 'How do I greet my teacher in the morning?'
const feedback = 'Please explain how to pronounce the greeting.'
const decision = 'Say zao shang hao before noon.'
const subject = 'Practising greetings'
const request = 'Where can I practise the words I have learned?'
const reply = 'Open Practice and choose Flashcards.'

async function createQueues(page: Page) {
  const learner = await confirmedStudent(page, 'Morning Reader', 'digest-reader')
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Ask SparkBot' }).click()
  const input = page.locator('.ai-ask-bar textarea')
  await input.fill(question)
  await input.press('Enter')
  await expect(page.locator('.ai-thread .ai-answer')).toHaveText(model.answer)
  await page.locator('.ai-message-actions button').click()
  const form = page.getByTestId('ai-report-dialog')
  await form.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await form.getByRole('textbox').fill(feedback)
  const reportSent = waitForApi(page, 'POST', '/ai/reports')
  await page.getByTestId('ai-report-send').click()
  const report = await resultOf<StudentAiResponseReportResponse>(reportSent)
  expect(report).toMatchObject({
    featureKey: 'CHAT_TUTOR',
    status: 'PENDING_REVIEW',
    promptSnapshot: question,
    aiResponseSnapshot: model.answer,
  })
  await expect(page.locator('.ai-thread .ai-reported')).toBeVisible()
  await sidebar(page).locator('a[href="/student/support"]').click()
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill(request)
  const ticketSent = waitForApi(page, 'POST', '/users/me/support')
  await page.getByTestId('ticket-send').click()
  const ticket = await resultOf<SupportRequestCreated>(ticketSent)
  expect(ticket.email).toBe(learner.email)
  await expect(page.getByTestId('ticket-title')).toContainText('#' + ticket.number)
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  return { learner, reportId: report.id, number: ticket.number }
}

async function changeRecipients(page: Page) {
  const reviewer = newStudent('Morning Reviewer', 'digest-reviewer')
  await signIn(page, owner, '/admin/account')
  const summary = page.getByTestId('account-pref-daily-summary')
  await expect(summary).toBeChecked()
  const preference = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/v1/users/me/notification-preferences',
  )
  await summary.click()
  expect(await resultOf(preference)).toMatchObject({ reviewQueues: false })
  await expect(summary).not.toBeChecked()
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(reviewer.email)
  await page.getByTestId('admin-users-send-invite').click()
  const invite = await nextLink(reviewer.email, 'reset-password')
  await signOut(page, owner)
  await page.goto(invite)
  await expect(page.getByTestId('link-email')).toContainText(reviewer.email)
  await page.locator('#invite-full-name').fill(reviewer.name)
  await page.locator('#reset-password').fill(reviewer.password)
  await page.locator('#reset-confirm').fill(reviewer.password)
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL('/auth?invite=done')
  await submitSignIn(page, reviewer)
  await expect(page).toHaveURL('/admin/dashboard')
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + reviewer.name, exact: true })
    .click()
  await expect(summary).toBeChecked()
  return reviewer
}

function pending() {
  return fixtureSql(
    "SELECT (SELECT COUNT(*) FROM ai_response_reports WHERE status='PENDING_REVIEW')," +
      "(SELECT COUNT(*) FROM support_requests WHERE request_status='OPEN')," +
      "COALESCE((SELECT setting_value FROM system_settings WHERE setting_key='review_queue_digest_last_day'),'')",
  )
    .trimEnd()
    .split('\t')
}

test('only the subscribed administrator gets both live queues in one daily email and returns two decisions to the learner', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(240_000)
  const staff = otherDevice.page
  expect(pending()).toEqual(['0', '0'])
  const [{ learner, reportId, number }, reviewer] = await Promise.all([createQueues(page), changeRecipients(staff)])
  expect(pending()).toEqual(['1', '1'])
  const original = userId(owner.email)
  const agent = userId(reviewer.email)
  const student = userId(learner.email)
  expect(new Set([original, agent, student]).size).toBe(3)
  const recipients = () =>
    fixtureSql(
      "SELECT u.id,u.notify_review_queues+0,u.email_verified_at IS NOT NULL FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE r.name='ADMIN' AND u.active=1 AND u.deleted_at IS NULL ORDER BY u.id",
    )
      .trim()
      .replaceAll('\r', '')
  expect(recipients()).toBe(original + '\t0\t1\n' + agent + '\t1\t1')
  expect(fixtureSql('SELECT email_verified_at IS NOT NULL FROM users WHERE id=' + student).trim()).toBe('1')
  const ticketId = Number(
    fixtureSql('SELECT id FROM support_requests WHERE request_number=' + number + ' AND requester_user_id=' + student),
  )
  expect(ticketId).toBeGreaterThan(0)
  await Promise.all([signOut(staff, reviewer), signOut(page, learner)])

  const [reports, support] =
    await test.step('Keep both queues open across two scheduled delivery windows', async () => {
      await expect
        .poll(() => inbox.map((mail) => mail.to), { timeout: 90_000, intervals: [1000] })
        .toEqual([reviewer.email])
      const body = await nextMail(reviewer.email)
      expect(body).toContain('AI reports: 1')
      expect(body).toContain('Support requests: 1')
      const links = body.split(/\s+/).filter((part) => part.startsWith('http'))
      expect(links).toEqual([E2E_FRONTEND_URL + '/admin/ai', E2E_FRONTEND_URL + '/admin/support'])
      const first = pending()
      expect(first).toEqual(['1', '1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)])
      // The next fixed-delay run is due one minute after the first. Do not clear either queue during that period.
      await wait(68_000)
      expect(pending()).toEqual(first)
      expect(inbox).toHaveLength(0)
      return [requireFixture(links[0], 'AI queue URL'), requireFixture(links[1], 'support queue URL')] as const
    })

  await test.step('Enter through each email link and answer both pending items as the invited reviewer', async () => {
    await staff.goto(reports)
    await expect(staff.getByTestId('login-submit')).toBeVisible()
    await submitSignIn(staff, reviewer)
    await expect(staff).toHaveURL('/admin/ai')
    const detail = staff.getByTestId('admin-ai-report-detail')
    for (const text of [learner.email, question, model.answer, feedback]) await expect(detail).toContainText(text)
    await detail.getByRole('textbox').fill(decision)
    const reviewed = waitForApi(staff, 'POST', '/admin/ai/reports/' + reportId + '/review')
    await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
    expect(await resultOf<AdminAiResponseReportResponse>(reviewed)).toMatchObject({
      id: reportId,
      status: 'RESOLVED',
      reviewerNote: decision,
      studentEmail: learner.email,
    })
    await expect(detail).toContainText(decision)
    expect(pending().slice(0, 2)).toEqual(['0', '1'])
    await staff.goto(support)
    await expect(staff.getByTestId('admin-support-item')).toHaveCount(1)
    const thread = staff.getByTestId('admin-support-detail')
    for (const text of ['#' + number, learner.email, subject, request]) await expect(thread).toContainText(text)
    await thread.getByTestId('admin-support-reply').fill(reply)
    const posted = waitForApi(staff, 'POST', '/admin/support/' + ticketId + '/replies')
    await thread.getByTestId('admin-support-send').click()
    const result = await resultOf<SupportRequestDetail>(posted)
    expect(result.request).toMatchObject({ number, status: 'ANSWERED', requesterEmail: learner.email })
    expect(result.messages.at(-1)).toMatchObject({ body: reply, deliveryStatus: 'ACCEPTED' })
    expect(await nextMail(learner.email)).toContain(reply)
    await expect(thread).toContainText(reply)
    expect(pending().slice(0, 2)).toEqual(['0', '0'])
    await signOut(staff, reviewer)
  })

  const notices = () =>
    fixtureSql(
      'SELECT notification_type,target_id,notification_status,read_at IS NOT NULL FROM notifications WHERE user_id=' +
        student +
        " AND notification_type IN ('AI_REPORT_REVIEW','SUPPORT_REQUEST') ORDER BY notification_type",
    )
      .trim()
      .replaceAll('\r', '')
  const expected = (state: string) =>
    'AI_REPORT_REVIEW\t' + reportId + '\t' + state + '\nSUPPORT_REQUEST\t' + ticketId + '\t' + state
  await test.step('Open both decisions from the student inbox, close the request and revisit both records', async () => {
    expect(notices()).toBe(expected('UNREAD\t0'))
    await signIn(page, learner, '/student/notifications')
    const open = async (title: string) => {
      const row = page.getByTestId('notification-item').filter({ hasText: title })
      await expect(row).toHaveCount(1)
      await row.getByTestId('notification-open').click()
    }
    await open('An admin replied to your AI report')
    await expect(page).toHaveURL('/student/ai/ask?report=' + reportId)
    const reports = page.getByTestId('ai-my-reports')
    await expect(reports).toContainText(decision)
    await expect(reports).toContainText(question)
    await page.getByTestId('topbar-notifications').click()
    await open('Support replied')
    const messages = page.locator('.support-messages')
    await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
    await expect(messages).toContainText(reply)
    await page.getByTestId('ticket-close').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    const panel = page.locator('.support-panel').last()
    await expect(panel).toContainText('This request is closed.')
    expect(notices()).toBe(expected('READ\t1'))
    await signOut(page, learner)
    await signIn(page, learner, '/student/notifications')
    await open('Support replied')
    await expect(panel).toContainText('This request is closed.')
    await expect(messages).toContainText(reply)
    await page.getByTestId('topbar-notifications').click()
    await open('An admin replied to your AI report')
    await expect(reports).toContainText(decision)
    expect(notices()).toBe(expected('READ\t1'))
    await signOut(page, learner)
  })

  await signIn(staff, owner)
  for (const queue of ['reports', 'support'])
    await expect(staff.getByTestId('admin-home-queue-' + queue)).toContainText('Nothing waiting.')
  await staff
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + owner.name, exact: true })
    .click()
  await expect(staff.getByTestId('account-pref-daily-summary')).not.toBeChecked()
  expect(
    fixtureSql('SELECT student_user_id,status,reviewer_user_id FROM ai_response_reports WHERE id=' + reportId).trim(),
  ).toBe([student, 'RESOLVED', agent].join('\t'))
  expect(
    fixtureSql(
      'SELECT r.requester_user_id,r.request_status,r.closed_by,m.author_user_id,m.delivery_status FROM support_requests r JOIN support_messages m ON m.request_id=r.id AND m.from_support=1 WHERE r.id=' +
        ticketId,
    ).trim(),
  ).toBe([student, 'SOLVED', 'REQUESTER', agent, 'ACCEPTED'].join('\t'))
  expect(inbox).toHaveLength(0)
  await signOut(staff, owner)
})
