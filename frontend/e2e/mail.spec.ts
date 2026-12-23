import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'

import { E2E_ACCOUNTS, E2E_FRONTEND_PORT, E2E_SMTP_PORT, NEW_STUDENT_PASSWORD } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  expect,
  registerStudent,
  resultOf,
  signIn,
  signOut,
  submitSignIn,
  test,
} from './support'

// A receiving mailbox for the application's SimpleMailMessage transport. No forwarding or disk storage.
const inbox: { to: string; body: string }[] = []
const mailbox = createServer((socket) => {
  let to = ''
  let message: string[] | null = null
  socket.write('220 localhost ready\r\n')
  createInterface({ input: socket, crlfDelay: Infinity }).on('line', (line) => {
    if (message) {
      if (line !== '.') {
        message.push(line.replace(/^\.\./, '.'))
        return
      }
      const raw = message.join('\n')
      const body = raw.slice(raw.indexOf('\n\n') + 2)
      inbox.push({
        to,
        body: /Content-Transfer-Encoding: base64/i.test(raw) ? Buffer.from(body, 'base64').toString() : body,
      })
      message = null
    } else if (line.startsWith('RCPT TO:')) {
      to = line.match(/<(.+)>/)?.[1] ?? ''
    } else if (line === 'DATA') {
      message = []
      socket.write('354 send message\r\n')
      return
    } else if (line === 'QUIT') {
      socket.end('221 bye\r\n')
      return
    }
    socket.write('250 OK\r\n')
  })
})

test.beforeAll(async () => {
  mailbox.listen(E2E_SMTP_PORT, '127.0.0.1')
  await once(mailbox, 'listening')
})
test.afterAll(() => mailbox.close())

async function nextMail(to: string) {
  await expect.poll(() => inbox.some((mail) => mail.to === to)).toBe(true)
  return inbox.splice(
    inbox.findIndex((mail) => mail.to === to),
    1,
  )[0]!.body
}

async function nextLink(to: string, path: string) {
  const body = await nextMail(to)
  const prefix = 'http://127.0.0.1:' + E2E_FRONTEND_PORT + '/' + path + '?'
  const link = body.split(/\s+/).find((word) => word.startsWith(prefix))
  if (!link) throw new Error('Missing local ' + path + ' link')
  return link
}

test('signup confirmation, email replacement, password reset and account deletion use the same learner', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  test.setTimeout(140_000)
  const name = 'Mail Learner'
  const email = await registerStudent(page, name, 'mail')
  await expect(page).toHaveURL(/\/student\/setup/)
  const initial = await nextLink(email, 'confirm-email')
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 429\b/)
  await page.getByTestId('send-again').click()
  await expect(page.getByRole('alert').filter({ hasText: 'Please wait a minute' })).toBeVisible()
  expect(inbox.some((entry) => entry.to === email)).toBe(false)
  // The one-minute cooldown uses the real server clock, independent of the browser.
  await wait(60_000)
  await page.getByTestId('send-again').click()
  const resent = await nextLink(email, 'confirm-email')
  expect(resent).not.toBe(initial)
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
  await page.goto(initial)
  await expect(page.getByTestId('confirm-email-error')).toBeVisible()
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await expect(page).toHaveURL('/student/home')
  await page.goto(resent)
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await expect(page).toHaveURL('/student/home')
  await page.goto('/student/account')
  await page.getByTestId('account-change-email').click()
  await page.getByRole('dialog').getByRole('link', { name: 'Forgot your password?' }).click()
  await expect(page).toHaveURL('/forgot-password')
  await expect(page.locator('#forgot-email')).toHaveValue(email)
  await page.getByRole('link', { name: 'Open Account' }).click()
  await expect(page).toHaveURL('/student/account')
  const replacement = 'updated.' + email
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(replacement)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('account-email-pending')).toBeHidden()
  async function changeEmail() {
    await page.getByTestId('account-change-email').click()
    await page.locator('#account-new-email').fill(replacement)
    await page.locator('#account-email-password').fill(NEW_STUDENT_PASSWORD)
    await page.getByTestId('account-email-send').click()
    await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
    return nextLink(replacement, 'confirm-email')
  }
  const cancelled = await changeEmail()
  await page.getByTestId('account-email-cancel').click()
  await expect(page.getByTestId('account-email-pending')).toBeHidden()
  const superseded = await changeEmail()
  await page.getByTestId('account-email-resend').click()
  const current = await nextLink(replacement, 'confirm-email')
  for (const stale of [cancelled, superseded]) {
    const tab = await context.newPage()
    await tab.goto(stale)
    await expect(tab.getByTestId('confirm-email-error')).toBeVisible()
    await tab.locator('.confirm-email a[href="/student/account"]').click()
    await expect(tab.getByTestId('account-email-pending')).toContainText(replacement)
    await tab.close()
  }
  await page.goto(current)
  await expect(page.getByTestId('confirm-email-done')).toContainText(replacement)
  await page.locator('.confirm-email a[href^="/auth"]').click()
  await expect(page).toHaveURL(/\/auth\?/)
  await page.goto('/student/account')
  await expect(page).toHaveURL(/\/auth\?redirect=/)
  await page.goto('/forgot-password')
  await page.locator('#forgot-email').fill(replacement)
  await page.getByTestId('forgot-submit').click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
  await page.goto(await nextLink(replacement, 'reset-password'))
  await expect(page.getByTestId('link-email')).toContainText(replacement)
  const password = 'Renewed-Mail-2026!'
  await page.locator('#reset-password').fill(password)
  await page.locator('#reset-confirm').fill(password + 'x')
  const save = page.locator('form button[type=submit]')
  await expect(save).toBeDisabled()
  await page.locator('#reset-confirm').fill(password)
  await save.click()
  await expect(page).toHaveURL(/\/auth\?reset=done/)
  await submitSignIn(page, { email: replacement, password })
  // Choosing Set up later before the resend persists across address and password changes.
  await expect(page).toHaveURL(/\/student\/home/)
  await page.goto('/student/account')
  await expect(page.locator('#account-name')).toHaveValue(name)
  await expect(page.locator('#account-email')).toHaveValue(replacement)
  await page.getByTestId('account-delete').click()
  await page.locator('#account-delete-confirm').fill(email)
  await expect(page.getByTestId('account-delete-confirm')).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByTestId('account-delete').click()
  await page.locator('#account-delete-confirm').fill(replacement)
  await page.getByTestId('account-delete-confirm').click()
  await expect(page.getByText('Your account was deleted.', { exact: true })).toBeVisible()
  await page.goto('/student/home')
  await expect(page).toHaveURL(/\/auth\?redirect=/)
})

test('an email link belonging to a different learner offers both staying and switching accounts', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  for (const mode of ['stay', 'switch', 'check-failed'] as const) {
    const name = 'Mail Owner'
    const email = await registerStudent(page, name, 'mail-owner')
    const replacement = 'changed.' + email
    await expect(page).toHaveURL('/student/setup')
    await page.goto(await nextLink(email, 'confirm-email'))
    await expect(page.getByTestId('confirm-email-done')).toContainText(email)
    await page.goto('/student/account')
    await page.getByTestId('account-change-email').click()
    await page.locator('#account-new-email').fill(replacement)
    await page.locator('#account-email-password').fill(NEW_STUDENT_PASSWORD)
    await page.getByTestId('account-email-send').click()
    await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
    const link = await nextLink(replacement, 'confirm-email')
    await signOut(page, { name, email, password: NEW_STUDENT_PASSWORD })
    await signIn(page, E2E_ACCOUNTS.student, '/student/account')
    if (mode === 'switch') {
      await page.route('**/api/v1/auth/confirm-email', (route) => route.abort('connectionreset'), { times: 1 })
      await page.goto(link)
      await expect(page.getByTestId('confirm-email-retry')).toBeVisible()
      await page.getByTestId('confirm-email-switch-account').click()
      await expect(page.getByTestId('login-submit')).toBeVisible()
      await signIn(page, E2E_ACCOUNTS.student, '/student/account')
    }
    if (mode === 'check-failed') {
      // Only the session check following a successful confirmation is unavailable.
      await page.route(
        '**/api/v1/auth/confirm-email',
        async (route) => {
          const response = await route.fetch()
          expect(response.ok()).toBe(true)
          await page.route('**/api/v1/auth/refresh', (pending) => pending.abort('connectionreset'), { times: 1 })
          await route.fulfill({ response })
        },
        { times: 1 },
      )
    }
    await page.goto(link)
    await expect(page.getByTestId('confirm-email-done')).toContainText(replacement)
    if (mode === 'stay') {
      await page.locator('.confirm-email a[href="/student/home"]').click()
      await page.goto('/student/account')
      await expect(page.locator('#account-email')).toHaveValue(E2E_ACCOUNTS.student.email)
      await signOut(page, E2E_ACCOUNTS.student)
    } else {
      await page.getByTestId(mode === 'switch' ? 'confirm-email-switch-account' : 'confirm-email-sign-in').click()
      await expect(page).toHaveURL(/\/auth\?/)
      await submitSignIn(page, { email: replacement, password: NEW_STUDENT_PASSWORD })
      await expect(page).toHaveURL('/student/setup')
      await page.goto('/student/account')
      await expect(page.locator('#account-email')).toHaveValue(replacement)
      await signOut(page, { name, email: replacement, password: NEW_STUDENT_PASSWORD })
    }
  }
})

test('an invitation can be cancelled, restored, reissued and accepted once', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  const email = 'invited.' + Date.now() + '@example.test'
  await page.getByTestId('admin-users-invite').click()
  const field = page.getByTestId('admin-users-invite-email')
  await field.fill('cancelled-invite@example.test')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(field).toBeHidden()
  await page.getByTestId('admin-users-invite').click()
  await expect(field).toHaveValue('')
  await field.fill(email)
  await page.getByTestId('admin-users-send-invite').click()
  const original = await nextLink(email, 'reset-password')
  const invite = page.locator('.admin-users-invite').filter({ hasText: email })
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const path = API_BASE_URL + '/admin/admin-invites'
  const pending: { email: string; id: number }[] = await resultOf(request.get(path, { headers }))
  const id = pending.find((row) => row.email === email)?.id
  expect(id).toBeDefined()
  const status = () => resultOf(request.get(path + '/' + id, { headers }))
  expect((await status()).state).toBe('PENDING')
  await invite.getByTestId('admin-users-cancel-invite').click()
  await expect(invite).toHaveCount(0)
  expect((await status()).state).toBe('CANCELLED')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await invite.getByTestId('admin-users-resend-invite').click()
  const current = await nextLink(email, 'reset-password')
  expect(original !== current).toBe(true)
  await signOut(page, E2E_ACCOUNTS.admin)
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
  await page.goto(original)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/auth/admin-invite/check', (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto(current)
  await page.getByTestId('link-retry').click()
  await expect(page.getByTestId('link-email')).toContainText(email)
  // The address no longer holds the link's token. Reloading asks for the invitation again, not for a password reset.
  await page.reload()
  await expect(page.getByTestId('link-invalid')).toContainText('Open the link in your invitation email again')
  await expect(page.getByRole('link', { name: 'Request a new link' })).toHaveCount(0)
  await page.goto(current)
  await page.locator('#invite-full-name').fill('Invited Reviewer')
  await page.locator('#reset-password').fill(NEW_STUDENT_PASSWORD)
  await page.locator('#reset-confirm').fill(NEW_STUDENT_PASSWORD)
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/\/auth\?invite=done/)
  await submitSignIn(page, { email, password: NEW_STUDENT_PASSWORD })
  await expect(page).toHaveURL(/\/admin\/dashboard/)
  await page.goto('/admin/account')
  await expect(page.getByTestId('account-delete')).toHaveCount(0)
  await expect(page.locator('#account-email')).toHaveValue(email)
  await page.goto(current)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
})

test('a lost reset confirmation and a spent link allow a replacement request or sign-in with the new password', async ({
  page,
  expectedConsoleErrors,
}) => {
  const name = 'Reset Recovery'
  const email = await registerStudent(page, name, 'reset-recovery')
  await expect(page).toHaveURL('/student/setup')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/auth/confirm-signup-email', (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto(await nextLink(email, 'confirm-email'))
  await page.getByTestId('confirm-email-retry').click()
  await expect(page.getByTestId('confirm-email-done')).toBeVisible()
  await page.goto('/student/account')
  await signOut(page, { name, email, password: NEW_STUDENT_PASSWORD })
  await page.goto('/forgot-password')
  await page.locator('#forgot-email').fill(email)
  await page.getByTestId('forgot-submit').click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
  await page.goto(await nextLink(email, 'reset-password'))
  const password = 'Reset-Recovery-2026!'
  await page.locator('#reset-password').fill(password)
  await page.locator('#reset-confirm').fill(password)
  expectedConsoleErrors.push(CONNECTION_RESET, /^Failed to load resource: the server responded with a status of 400\b/)
  let writes = 0
  await page.route('**/api/v1/auth/reset-password', async (route) => {
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    writes++
    await route.abort('connectionreset')
  })
  await page.locator('form button[type=submit]').click()
  await page.getByTestId('link-recheck').click()
  await expect(page.getByTestId('link-unconfirmed-signin')).toBeVisible()
  const opened = page.context().waitForEvent('page')
  await page.locator('a[href="/forgot-password"]').click({ modifiers: ['ControlOrMeta'] })
  const replacement = await opened
  await expect(replacement.getByTestId('forgot-submit')).toBeVisible()
  await replacement.close()
  await page.getByTestId('link-unconfirmed-signin').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await submitSignIn(page, { email, password })
  await expect(page).toHaveURL('/student/setup')
  expect(writes).toBe(1)
})

test('a visitor receives the staff reply for the request submitted from Help', async ({ page }) => {
  const email = 'visitor.' + Date.now() + '@example.test'
  await page.goto('/help#contact')
  await page.locator('#help-email').fill(email)
  await page.locator('#help-message').fill('How do I join a Mandarin class?')
  await page.getByTestId('help-send').click()
  const sent = page.getByTestId('help-sent')
  await expect(sent).toBeVisible()
  const number = (await sent.innerText()).match(/#\d+/)?.[0]
  if (!number) throw new Error('Missing request number')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: number })
    .first()
    .getByTestId('notification-open')
    .click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(email)
  const reply = 'Sign in and open Find classes.'
  await detail.getByTestId('admin-support-reply').fill(reply)
  await detail.getByTestId('admin-support-send').click()
  const body = await nextMail(email)
  expect(body).toContain(reply)
  await page.reload()
  await expect(detail).toContainText(reply)
  await signOut(page, E2E_ACCOUNTS.admin)

  // The link in the e-mail opens the form on this request, so the follow-up says what it is about.
  const link = body.match(/https?:\S*\/help\?request=\d+#contact/)?.[0]
  if (!link) throw new Error('Missing contact link')
  await page.goto(link)
  const message = page.locator('#help-message')
  await expect(message).toHaveValue(`About request ${number}: `)
  await message.press('End')
  await message.pressSequentially('I cannot find that page.')
  await page.locator('#help-email').fill(email)
  await page.getByTestId('help-send').click()
  await expect(sent).toBeVisible()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  const search = page.getByTestId('admin-support-search')
  await search.fill(email)
  await search.press('Enter')
  await expect(page.getByTestId('admin-support-item')).toHaveCount(1)
  await expect(detail).toContainText(`About request ${number}: I cannot find that page.`)
})

test('an answer whose email cannot be sent still reaches the learner in Support', async ({ page }) => {
  const name = 'Unreachable Mailbox'
  const email = await registerStudent(page, name, 'no-mail')
  await expect(page).toHaveURL(/\/student\/setup/)
  await nextMail(email)
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill('Where is my certificate?')
  await page.locator('#ticket-body').fill('I finished every lesson.')
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/request=\d+$/)
  const inboxUrl = new URL(page.url())
  await signOut(page, { email, password: NEW_STUDENT_PASSWORD, name })

  // The relay stops answering, then comes back for the tests after this one.
  mailbox.close()
  try {
    await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
    const search = page.getByTestId('admin-support-search')
    await search.fill(email)
    await search.press('Enter')
    const detail = page.getByTestId('admin-support-detail')
    await expect(detail).toContainText('Where is my certificate?')
    await detail.getByTestId('admin-support-reply').fill('MandarinSpark has no certificates.')
    await detail.getByTestId('admin-support-send').click()
    await expect(detail).toContainText('Email delivery could not be confirmed.')
    await detail.getByRole('button', { name: 'Publish in Support' }).click()
    await expect(detail).toContainText('Delivered in Support, without a confirmed email.')
    await expect(detail.locator('header')).toContainText('Answered')
    await signOut(page, E2E_ACCOUNTS.admin)
  } finally {
    mailbox.listen(E2E_SMTP_PORT, '127.0.0.1')
    await once(mailbox, 'listening')
  }

  await signIn(page, { email, password: NEW_STUDENT_PASSWORD, name }, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'Support replied' })
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL(inboxUrl.pathname + inboxUrl.search)
  await expect(page.locator('main')).toContainText('MandarinSpark has no certificates.')
  await page.locator('#ticket-body').fill('Thank you.')
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('main')).toContainText('Waiting for a reply')
})

test('an email change confirmed on another device does not leave the old address on the sign-in page', async ({
  page,
  browser,
}) => {
  const email = await registerStudent(page, 'Two Devices', 'two-devices')
  await expect(page).toHaveURL(/\/student\/setup/)
  await nextMail(email)
  await page.goto('/student/account')
  const replacement = 'updated.' + email
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(replacement)
  await page.locator('#account-email-password').fill(NEW_STUDENT_PASSWORD)
  await page.getByTestId('account-email-send').click()
  const link = await nextLink(replacement, 'confirm-email')
  const phone = await browser.newContext()
  const other = await phone.newPage()
  await other.goto(link)
  await expect(other.getByTestId('confirm-email-done')).toContainText(replacement)
  await phone.close()

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Learn', exact: true }).click()
  await expect(page).toHaveURL(/\/auth\?/)
  await expect(page.getByLabel(/^Email address/)).toHaveValue('')
  await submitSignIn(page, { email: replacement, password: NEW_STUDENT_PASSWORD })
  await expect(page).toHaveURL(/\/student\//)
})
