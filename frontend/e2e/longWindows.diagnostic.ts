/**
 * Supplemental diagnostic with SIMULATED dates. This is deliberately outside normal *.spec.ts discovery.
 * Only a disposable demo copy may read this offset. The ordinary backend, OS, DB, JWT and cookie clocks
 * stay untouched. Each business mutation below comes from the UI. SQL only observes the resulting rows.
 */
import { existsSync, writeFileSync } from 'node:fs'

import type { Page } from '@playwright/test'

import type { AdminInvite, LearnerConversation, SupportRequestCreated, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import {
  CONFLICT,
  expect,
  failedWith,
  newStudent,
  postponeSetup,
  registerStudent,
  resultOf,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  test,
} from './support'

if (process.env.E2E_LONG_WINDOWS !== '1' || process.env.E2E_LOCAL_MAIL !== '1') {
  throw new Error('This simulated time diagnostic requires an isolated E2E_LONG_WINDOWS=1 demo and E2E_LOCAL_MAIL=1.')
}
if (!existsSync('../.disposable') || existsSync('../.git') || process.env.DB_HOST !== '127.0.0.1') {
  throw new Error('This diagnostic requires the disposable code copy and a loopback database.')
}

const shiftFile = '../backend/target-e2e/time-shift.txt'
const day = 24 * 60

test.beforeAll(startMailbox)
test.afterAll(() => {
  writeFileSync(shiftFile, '0')
  mailbox.close()
})

function response(page: Page, path: string, method = 'POST') {
  return page.waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname === '/api/v1' + path)
}

test('SIMULATED dates on a disposable demo copy: three-day verification, seven-day Support and invitations, 30 days of expired listings', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(180_000)
  const admin = otherDevice.page
  async function advanceTo(minutes: number) {
    writeFileSync(shiftFile, String(minutes))
    const date = new Date(Date.now() + minutes * 60_000)
    await Promise.all([page.clock.setFixedTime(date), admin.clock.setFixedTime(date)])
  }
  await advanceTo(0)
  const learner = await registerStudent(page, 'Window Reader', 'window-reader')
  const confirmation = await nextLink(learner.email, 'confirm-email')
  const owner = userId(learner.email)
  const verified = () => fixtureSql('SELECT email_verified_at IS NOT NULL FROM users WHERE id=' + owner).trim()
  const tokens = ' FROM email_confirmation_tokens WHERE user_id=' + owner
  const lifetime = Number(fixtureSql('SELECT TIMESTAMPDIFF(SECOND,created_at,expires_at)' + tokens))
  expect(lifetime).toBeGreaterThanOrEqual(3 * 86400 - 5)
  expect(lifetime).toBeLessThanOrEqual(3 * 86400)
  await postponeSetup(page)
  await expect(page.getByTestId('send-again')).toHaveText('Send the link again')
  await sidebar(page).getByRole('link', { name: 'Support' }).click()
  const subject = 'How to return to a lesson'
  const question = 'Can I review a lesson I already finished?'
  const body = page.locator('#ticket-body')
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(subject)
  await body.fill(question)
  const created = response(page, '/users/me/support')
  await page.getByTestId('ticket-send').click()
  const { number } = await resultOf<SupportRequestCreated>(created)
  await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
  const mine = '/users/me/support/' + number
  const conversation = page.locator('.support-panel').last()
  const openNotice = async (tab: Page, text: string) => {
    await tab.getByTestId('topbar-notifications').click()
    const item = tab
      .getByTestId('notification-item')
      .filter({ hasText: '#' + number })
      .filter({ hasText: text })
      .first()
    await item.getByTestId('notification-open').click()
  }
  await signIn(admin, E2E_ACCOUNTS.admin)
  await openNotice(admin, 'New support request')
  const detail = admin.getByTestId('admin-support-detail')
  await expect(detail).toContainText(question)
  const id = Number(new URL(admin.url()).searchParams.get('request'))
  expect(id).toBeGreaterThan(0)
  const thread =
    ' FROM support_requests WHERE id=' + id + ' AND request_number=' + number + ' AND requester_user_id=' + owner
  const staff = '/admin/support/' + id
  const deadline = () => fixtureSql('SELECT closes_at' + thread).trim()
  const reply = async (answer: string) => {
    await detail.getByTestId('admin-support-reply').fill(answer)
    const sent = response(admin, staff + '/replies')
    await detail.getByTestId('admin-support-send').click()
    const saved = await resultOf<SupportRequestDetail>(sent)
    expect(saved.request).toMatchObject({ number, status: 'ANSWERED', requesterEmail: learner.email })
    expect(saved.messages.at(-1)).toMatchObject({ body: answer, deliveryStatus: 'ACCEPTED' })
    expect(await nextMail(learner.email)).toContain(answer)
    await expect(detail).toContainText('Email accepted by the mail server.')
    expect(fixtureSql('SELECT TIMESTAMPDIFF(SECOND,last_support_reply_at,closes_at)' + thread).trim()).toBe('604800')
    return deadline()
  }
  const answer = 'Open Learn and choose the lesson.'
  const firstDeadline = await reply(answer)
  const users = async () => {
    await sidebar(admin)
      .getByRole('link', { name: /^Users/ })
      .click()
    await expect(admin.getByTestId('admin-users-invite')).toBeEnabled()
  }
  await users()
  const delegate = newStudent('Window Reviewer', 'window-reviewer')
  const waiting = newStudent('Absent Reviewer', 'window-absent')
  const row = (email: string) => admin.locator('.admin-users-invite').filter({ hasText: email })
  const invites = '/admin/admin-invites'
  const issue = async (email: string) => {
    await admin.getByTestId('admin-users-invite').click()
    await admin.getByTestId('admin-users-invite-email').fill(email)
    const sent = response(admin, invites)
    await admin.getByTestId('admin-users-send-invite').click()
    const invite = await resultOf<AdminInvite>(sent)
    expect(invite.email).toBe(email)
    await expect(row(email).getByTestId('admin-users-cancel-invite')).toBeEnabled()
    return { invite, link: await nextLink(email, 'reset-password') }
  }
  const first = await issue(delegate.email)
  const untouched = await issue(waiting.email)
  const list = async () => {
    const pending = response(admin, invites, 'GET')
    await admin.reload()
    return resultOf<AdminInvite[]>(pending)
  }
  const unclaimed =
    ' FROM admin_invites WHERE id=' + untouched.invite.id + ' AND accepted_at IS NULL AND cancelled_at IS NULL'
  const accountCount = (email: string) => fixtureSql("SELECT COUNT(*) FROM users WHERE email='" + email + "'").trim()
  expectedConsoleErrors.push(failedWith(400), CONFLICT)

  await test.step('Simulated day 3: Home changes the available action, the original link expires and the new one confirms exactly once', async () => {
    await advanceTo(3 * day - 5)
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    await expect(page.getByTestId('send-again')).toHaveText('Send the link again')
    await advanceTo(3 * day + 1)
    await page.reload()
    await expect(page.getByTestId('send-again')).toHaveText('Send a link')
    const check = () => response(page, '/auth/confirm-signup-email')
    const expired = check()
    await page.goto(confirmation)
    expect((await expired).status()).toBe(400)
    await expect(page.getByTestId('confirm-email-error')).toContainText('expired')
    expect(verified()).toBe('0')
    expect(fixtureSql('SELECT COUNT(*)' + tokens + ' AND used_at IS NULL').trim()).toBe('1')
    const sent = response(page, '/users/me/email-confirmation')
    await page.getByTestId('confirm-email-send').click()
    expect(await resultOf(sent)).toMatchObject({ email: learner.email, confirmed: false, linkOpen: true })
    await expect(page.getByTestId('confirm-email-sent')).toContainText(learner.email)
    const replacement = await nextLink(learner.email, 'confirm-email')
    expect(replacement).not.toBe(confirmation)
    const confirmed = check()
    await page.goto(replacement)
    expect(await resultOf(confirmed)).toMatchObject({ email: learner.email })
    await expect(page.getByTestId('confirm-email-done')).toContainText(learner.email)
    expect(verified()).toBe('1')
    expect(fixtureSql('SELECT COUNT(*),COUNT(used_at)' + tokens).trim()).toBe('2\t2')
    const replay = check()
    await page.goto(replacement)
    expect((await replay).status()).toBe(400)
    await expect(page.getByTestId('confirm-email-error')).toBeVisible()
    await page.locator('.confirm-email a[href="/student/home"]').click()
    await expect(page.getByTestId('home-next')).toBeVisible()
    await expect(page.getByTestId('home-email')).toHaveCount(0)
    expect(
      fixtureSql(
        "SELECT COUNT(*) FROM audit_logs WHERE action_type='EMAIL_CONFIRMED' AND actor_user_id=" + owner,
      ).trim(),
    ).toBe('1')
  })

  const solvedInQueue = async (expectedDeadline: string) => {
    await sidebar(admin)
      .getByRole('link', { name: /^Support/ })
      .click()
    await admin.getByTestId('admin-support-tab-solved').click()
    const search = admin.getByTestId('admin-support-search')
    await search.fill('#' + number)
    await search.press('Enter')
    const item = admin.getByTestId('admin-support-item').filter({ hasText: subject })
    await item.click()
    await expect(detail).toContainText('Closed by itself')
    await expect(detail).toContainText('because nobody replied.')
    expect(fixtureSql('SELECT request_status,closed_by,solved_at,closes_at IS NULL' + thread).trim()).toBe(
      'SOLVED\tAUTO\t' + expectedDeadline + '\t1',
    )
  }
  const secondDeadline =
    await test.step('Simulated day 7: the old editor cannot keep a request open, and a deliberate reopen grants a fresh window', async () => {
      await advanceTo(7 * day - 5)
      await list()
      await expect(row(delegate.email).getByTestId('admin-users-cancel-invite')).toBeEnabled()
      await openNotice(page, 'Support replied')
      await expect(conversation).toContainText(answer)
      await expect(conversation).toContainText('Reply before')
      const followUp = 'Can I also review an earlier unit?'
      await body.fill(followUp)
      await advanceTo(7 * day + 1)
      const refused = response(page, mine + '/replies')
      await page.getByTestId('ticket-send').click()
      expect((await refused).status()).toBe(409)
      await expect(page.locator('#ticket-draft')).toHaveValue(followUp)
      await expect(page.locator('#ticket-draft')).toHaveJSProperty('readOnly', true)
      await expect(conversation).toContainText('This request is closed.')
      await expect(page.getByTestId('ticket-send')).toBeHidden()
      expect(fixtureSql('SELECT COUNT(*) FROM support_messages WHERE request_id=' + id).trim()).toBe('2')
      // The learner read honours the deadline. Opening the real queue persists the automatic closure.
      await solvedInQueue(firstDeadline)
      const reopened = response(admin, staff + '/reopen')
      await detail.getByTestId('admin-support-reopen').click()
      const fresh = await resultOf<SupportRequestDetail>(reopened)
      expect(fresh.request).toMatchObject({ number, status: 'ANSWERED', closedBy: null, solvedAt: null })
      expect(fresh.request.closesAt).toBeTruthy()
      await expect(detail).toContainText('Closes by itself')
      expect(deadline()).not.toBe(firstDeadline)
      const windowSeconds = Number(fixtureSql('SELECT TIMESTAMPDIFF(SECOND,updated_at,closes_at)' + thread))
      expect(windowSeconds).toBeGreaterThanOrEqual(604795)
      expect(windowSeconds).toBeLessThanOrEqual(604800)
      await page.locator('.support-heading button').click()
      await expect(body).toHaveValue(followUp)
      await expect(conversation).toContainText('Reply before')
      const sent = response(page, mine + '/replies')
      await page.getByTestId('ticket-send').click()
      const resumed = await resultOf<LearnerConversation>(sent)
      expect(resumed.request).toMatchObject({ number, status: 'OPEN', closesAt: null })
      expect(resumed.messages.map((message) => message.body)).toEqual([question, answer, followUp])
      await expect(conversation).toContainText('Waiting for a reply')
      await openNotice(admin, 'Support follow-up')
      await expect(detail).toContainText(followUp)
      const updated = await reply('Yes. Choose the earlier unit in Learn.')
      await signOut(page, learner)
      return updated
    })

  const invalidInvite = async (url: string) => {
    const checked = response(page, '/auth/admin-invite/check')
    await page.goto(url)
    expect((await checked).status()).toBe(400)
    await expect(page.getByTestId('link-invalid')).toContainText('Ask an admin to send a new invite.')
    await expect(page.locator('#invite-full-name')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Request a new link' })).toHaveCount(0)
  }
  await test.step('Simulated day 7: an expired admin link creates no account, renewal creates only one and leaves the other invitation expired', async () => {
    await users()
    for (const { email } of [delegate, waiting]) {
      await expect(row(email)).toContainText('expired')
      await expect(row(email).getByTestId('admin-users-cancel-invite')).toHaveCount(0)
    }
    await invalidInvite(first.link)
    expect(accountCount(delegate.email)).toBe('0')
    const renewing = response(admin, invites)
    await row(delegate.email).getByTestId('admin-users-resend-invite').click()
    const renewed = await renewing
    expect(new URL(renewed.url()).searchParams.get('renewExpired')).toBe('true')
    const current = await resultOf<AdminInvite>(renewed)
    expect(current).toMatchObject({ id: first.invite.id, email: delegate.email })
    expect(current.sentAt).not.toBe(first.invite.sentAt)
    expect(current.expiresAt).not.toBe(first.invite.expiresAt)
    await expect(row(delegate.email).getByTestId('admin-users-cancel-invite')).toBeEnabled()
    const link = await nextLink(delegate.email, 'reset-password')
    expect(link).not.toBe(first.link)
    await invalidInvite(first.link)
    await page.goto(link)
    await expect(page.getByTestId('link-email')).toContainText(delegate.email)
    await page.locator('#invite-full-name').fill(delegate.name)
    await page.locator('#reset-password').fill(delegate.password)
    await page.locator('#reset-confirm').fill(delegate.password)
    const accepted = response(page, '/auth/admin-invite/accept')
    await page.locator('form button[type=submit]').click()
    expect(await resultOf(accepted)).toMatchObject({ email: delegate.email })
    await expect(page).toHaveURL('/auth?invite=done')
    await submitSignIn(page, delegate)
    await expect(page).toHaveURL('/admin/dashboard')
    await expect(sidebar(page).getByRole('link', { name: /^Users/ })).toBeVisible()
    const pending = await list()
    expect(pending.some((item) => item.id === current.id)).toBe(false)
    await expect(row(waiting.email)).toContainText('expired')
    await expect(row(delegate.email)).toHaveCount(0)
    await admin.getByTestId('admin-users-search').fill(delegate.email)
    const account = admin.getByTestId('admin-users-row').filter({ hasText: delegate.email })
    await expect(account).toContainText('Active')
    await expect(account).toContainText('Admin')
    expect(
      fixtureSql(
        'SELECT COUNT(*),MAX(r.name) FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id JOIN admin_invites i ON i.email=u.email WHERE i.id=' +
          current.id +
          ' AND i.accepted_at IS NOT NULL AND i.cancelled_at IS NULL',
      ).trim(),
    ).toBe('1\tADMIN')
    await signOut(page, delegate)
    await invalidInvite(link)
    expect(accountCount(delegate.email)).toBe('1')
  })

  await test.step('Simulated day 37: 30 days after expiry the unused invitation leaves both the response and the UI without creating an account', async () => {
    await advanceTo(37 * day - 5)
    expect(await list()).toContainEqual(untouched.invite)
    await expect(row(waiting.email)).toContainText('expired')
    await advanceTo(37 * day + 1)
    expect((await list()).some((item) => item.id === untouched.invite.id)).toBe(false)
    await expect(admin.getByTestId('admin-users-row').first()).toBeVisible()
    await expect(row(waiting.email)).toHaveCount(0)
    expect(fixtureSql('SELECT COUNT(*)' + unclaimed).trim()).toBe('1')
    await invalidInvite(untouched.link)
    expect(accountCount(waiting.email)).toBe('0')
    await signIn(page, learner)
    await expect(page.getByTestId('home-next')).toBeVisible()
    await expect(page.getByTestId('home-email')).toHaveCount(0)
    await openNotice(page, 'Support replied')
    await expect(conversation).toContainText('This request is closed.')
    await expect(conversation).toContainText('Choose the earlier unit')
    await expect(conversation.locator('.support-messages li')).toHaveCount(4)
    await solvedInQueue(secondDeadline)
    expect(
      fixtureSql(
        "SELECT action_type FROM audit_logs WHERE target_type='SupportRequest' AND target_id=" + id + ' ORDER BY id',
      )
        .trim()
        .split(/\r?\n/),
    ).toEqual(['SUPPORT_REPLY_SENT', 'SUPPORT_REQUEST_REOPENED', 'SUPPORT_REPLY_SENT'])
  })
})
