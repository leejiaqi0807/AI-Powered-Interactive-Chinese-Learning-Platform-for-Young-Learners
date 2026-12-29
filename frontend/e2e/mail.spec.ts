import { setTimeout as wait } from 'node:timers/promises'

import type { Page } from '@playwright/test'

import type { AdminInvite, AdminInviteStatus } from '../src/types/ops'
import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD, type E2eAccount } from './accounts'
import { fixtureSql } from './localDatabase'
import { inbox, localLink, mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  expect,
  failedWith,
  loseNextReply,
  newStudent,
  postponeSetup,
  registerStudent,
  requireFixture,
  resetNextRequest,
  resultOf,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  submitRegistration,
  test,
  vary,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

async function requestEmailChange(page: Page, replacement: string): Promise<void> {
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(replacement)
  await page.locator('#account-email-password').fill(NEW_STUDENT_PASSWORD)
  await page.getByTestId('account-email-send').click()
}

test('signup confirmation, email replacement, password reset and account deletion use the same learner', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  test.setTimeout(190_000)
  const { name, email } = await registerStudent(page, 'Mail Learner', 'mail')
  const initial = await nextLink(email, 'confirm-email')
  await postponeSetup(page)
  expectedConsoleErrors.push(failedWith(429))
  await page.getByTestId('send-again').click()
  await expect(page.getByRole('alert').filter({ hasText: 'Please wait a minute' })).toBeVisible()
  expect(inbox.some((entry) => entry.to === email)).toBe(false)
  // The one-minute cooldown uses the real server clock, independent of the browser.
  await wait(60_000)
  await page.getByTestId('send-again').click()
  const resent = await nextLink(email, 'confirm-email')
  expect(resent).not.toBe(initial)
  expectedConsoleErrors.push(failedWith(400))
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
    await requestEmailChange(page, replacement)
    await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
    return nextLink(replacement, 'confirm-email')
  }
  const cancelled = await changeEmail()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/users\/me\/email-change\?/)
  await page.getByTestId('account-email-cancel').click()
  await expect(page.getByTestId('account-email-pending-error')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
  await page.getByTestId('account-email-cancel').click()
  await expect(page.getByTestId('account-email-pending')).toBeHidden()
  const superseded = await changeEmail()
  await resetNextRequest(page, /\/users\/me\/email-change\/resend\?/)
  await page.getByTestId('account-email-resend').click()
  await expect(page.getByTestId('account-email-pending-error')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
  expect(inbox.some((item) => item.to === replacement)).toBe(false)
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
  let writes = 0
  let interrupted = false
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/auth/reset-password')) writes++
  })
  // The password is changed already when the sign-in page's code fails to load.
  await resetNextRequest(page, '**/assets/AuthPage-*.js', () => {
    interrupted = true
  })
  await save.click()
  await expect(page).toHaveURL(/\/auth\?reset=done/)
  await submitSignIn(page, { email: replacement, password })
  expect(interrupted).toBe(true)
  expect(writes).toBe(1)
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

/** The link that confirms a learner's new address, in a browser where another learner is signed in. */
async function linkOfAnotherLearner(page: Page): Promise<{ owner: E2eAccount; link: string }> {
  const learner = await registerStudent(page, 'Mail Owner', 'mail-owner')
  const owner = { ...learner, email: 'changed.' + learner.email }
  await page.goto(await nextLink(learner.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(learner.email)
  await page.goto('/student/account')
  await requestEmailChange(page, owner.email)
  await expect(page.getByTestId('account-email-pending')).toContainText(owner.email)
  const link = await nextLink(owner.email, 'confirm-email')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.student, '/student/account')
  return { owner, link }
}

/** The sign-in page takes the owner in at the new address. */
async function expectSignInAtNewAddress(page: Page, owner: E2eAccount): Promise<void> {
  await expect(page).toHaveURL(/\/auth\?/)
  await submitSignIn(page, owner)
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(owner.email)
}

test('a learner who opens the email link of another learner can stay signed in', async ({ page }) => {
  const { owner, link } = await linkOfAnotherLearner(page)
  await page.goto(link)
  await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(E2E_ACCOUNTS.student.email)
})

test('the email link of another learner leads to their account, before and after the address is confirmed', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const { owner, link } = await linkOfAnotherLearner(page)
  await resetNextRequest(page, '**/api/v1/auth/confirm-email')
  await page.goto(link)
  await expect(page.getByTestId('confirm-email-retry')).toBeVisible()
  await page.getByTestId('confirm-email-switch-account').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()

  await signIn(page, E2E_ACCOUNTS.student, '/student/account')
  await page.goto(link)
  await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
  await page.getByTestId('confirm-email-switch-account').click()
  await expectSignInAtNewAddress(page, owner)
})

test('the email link of another learner leads to sign-in when the session check after it fails', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const { owner, link } = await linkOfAnotherLearner(page)
  // Only the session check following a successful confirmation is unavailable.
  await page.route(
    '**/api/v1/auth/confirm-email',
    async (route) => {
      const response = await route.fetch()
      await resultOf(response)
      await resetNextRequest(page, '**/api/v1/auth/refresh')
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await page.goto(link)
  await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
  await page.getByTestId('confirm-email-sign-in').click()
  await expectSignInAtNewAddress(page, owner)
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
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(field).toBeHidden()
  // The first status arrives late, while the invitation is being edited. The retry reads the real relay status.
  const gate = Promise.withResolvers<void>()
  await vary(page, 'public/platform-settings', { emailDeliveryAvailable: false }, { times: 1 })
  await page.route(
    '**/api/v1/public/platform-settings',
    async (route) => {
      await gate.promise
      await route.fallback()
    },
    { times: 1 },
  )
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByTestId('admin-users-invite').click()
    await expect(field).toHaveValue('')
    await field.fill('invitation@')
    await field.press('Tab')
    await expect(page.locator('#admin-users-invite-error')).toBeVisible()
    await expect(page.getByTestId('admin-users-send-invite')).toBeDisabled()
    await field.fill(email)
    await expect(page.getByTestId('admin-users-send-invite')).toBeEnabled()
  } finally {
    gate.resolve()
  }
  const check = page.getByRole('dialog').getByRole('button', { name: 'Check status' })
  await expect(check).toBeVisible()
  await expect(page.getByTestId('admin-users-send-invite')).toBeDisabled()
  await check.click()
  await expect(check).toBeHidden()
  await expect(field).toHaveValue(email)
  await page.getByTestId('admin-users-send-invite').click()
  const original = await nextLink(email, 'reset-password')
  const invite = page.locator('.admin-users-invite').filter({ hasText: email })
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const path = API_BASE_URL + '/admin/admin-invites'
  const pending = await resultOf<AdminInvite[]>(request.get(path, { headers }))
  const { id } = requireFixture(
    pending.find((row) => row.email === email),
    'pending admin invitation',
  )
  const status = () => resultOf<AdminInviteStatus>(request.get(path + '/' + id, { headers }))
  expect((await status()).state).toBe('PENDING')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/admin\/admin-invites\/\d+\?/)
  await invite.getByTestId('admin-users-cancel-invite').click()
  await expect(page.getByTestId('admin-users-invite-error')).toBeVisible({ timeout: 30_000 })
  await expect(invite).toBeVisible()
  expect((await status()).state).toBe('PENDING')
  await invite.getByTestId('admin-users-cancel-invite').click()
  await expect(invite).toHaveCount(0)
  expect((await status()).state).toBe('CANCELLED')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await invite.getByTestId('admin-users-resend-invite').click()
  const current = await nextLink(email, 'reset-password')
  expect(current).not.toBe(original)
  await signOut(page, E2E_ACCOUNTS.admin)
  expectedConsoleErrors.push(failedWith(400))
  await page.goto(original)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  await resetNextRequest(page, '**/api/v1/auth/admin-invite/check')
  await page.goto(current)
  await page.getByTestId('link-retry').click()
  await expect(page.getByTestId('link-email')).toContainText(email)
  // The address no longer holds the link's token. Reloading asks for the invitation again, not for a password reset.
  await page.reload()
  await expect(page.getByTestId('link-invalid')).toContainText('Open the link in your invitation email again')
  await expect(page.getByRole('link', { name: 'Request a new link' })).toHaveCount(0)
  await page.goto(current)
  await page.locator('#invite-full-name').fill('   ')
  await page.locator('#invite-full-name').press('Tab')
  await expect(page.locator('#invite-name-error')).toBeVisible()
  await page.locator('#invite-full-name').fill('Invited Reviewer')
  await page.locator('#reset-password').fill('abc123𠮷')
  await page.locator('#reset-confirm').fill('abc123𠮷')
  await expect(page.locator('form button[type=submit]')).toBeDisabled()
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

test('a lapsed invitation can be renewed and a cancellation with a missing receipt is reconciled once', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  const email = 'lapsed.' + Date.now() + '@example.test'
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(email)
  await page.getByTestId('admin-users-send-invite').click()
  const original = await nextLink(email, 'reset-password')
  const row = page.locator('.admin-users-invite').filter({ hasText: email })
  const cancel = row.getByTestId('admin-users-cancel-invite')
  await expect(cancel).toBeEnabled()
  // Advance only this local fixture to expiry. The browser and the server use their real clocks.
  fixtureSql(`UPDATE admin_invites SET expires_at=NOW()-INTERVAL 1 MINUTE WHERE email='${email}'`)
  await page.reload()
  await expect(row).toContainText('expired')
  await expect(cancel).toHaveCount(0)
  const earlier = await context.newPage()
  await earlier.goto('/admin/users')
  const previous = earlier.locator('.admin-users-invite').filter({ hasText: email })
  await expect(previous).toContainText('expired')
  await row.getByTestId('admin-users-resend-invite').click()
  const replacement = await nextLink(email, 'reset-password')
  expect(replacement).not.toBe(original)
  await expect(cancel).toBeEnabled()
  // Renewing from an old list must not replace the link just sent by the first tab.
  expectedConsoleErrors.push(failedWith(409))
  const renewal = earlier.waitForResponse(
    (r) => r.url().includes('/admin/admin-invites?') && r.request().method() === 'POST',
  )
  await previous.getByTestId('admin-users-resend-invite').click()
  expect((await renewal).status()).toBe(409)
  await expect(earlier.getByTestId('admin-users-invite-error')).toBeVisible()
  await expect(previous.getByTestId('admin-users-cancel-invite')).toBeEnabled()
  await earlier.close()
  const endpoint = /\/admin\/admin-invites\/\d+$/
  const checked = page.waitForResponse((r) => endpoint.test(r.url()) && r.request().method() === 'GET')
  expectedConsoleErrors.push(CONNECTION_RESET, failedWith(400))
  await loseNextReply(page, /\/admin\/admin-invites\/\d+\?expectedSentAt=/)
  await cancel.click()
  expect((await resultOf<AdminInviteStatus>(checked)).state).toBe('CANCELLED')
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(cancel).toBeEnabled()
  await page.reload()
  await expect(cancel).toBeEnabled()
  const invited = await context.newPage()
  await invited.goto(replacement)
  await expect(invited.getByTestId('link-email')).toContainText(email)
  await invited.close()
  await cancel.click()
  await expect(row).toHaveCount(0)
  await signOut(page, E2E_ACCOUNTS.admin)
  for (const link of [original, replacement]) {
    await page.goto(link)
    await expect(page.getByTestId('link-invalid')).toBeVisible()
    await expect(page.locator('#invite-full-name')).toHaveCount(0)
  }
  expect(fixtureSql(`SELECT COUNT(*) FROM users WHERE email='${email}'`).trim()).toBe('0')
  expect(inbox.some((item) => item.to === email)).toBe(false)
})

test('a lost reset confirmation and a spent link allow a replacement request or sign-in with the new password', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Reset Recovery', 'reset-recovery')
  const { email } = learner
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/api/v1/auth/confirm-signup-email')
  await page.goto(await nextLink(email, 'confirm-email'))
  await page.getByTestId('confirm-email-retry').click()
  await expect(page.getByTestId('confirm-email-done')).toBeVisible()
  await page.goto('/student/account')
  await signOut(page, learner)
  await page.goto('/forgot-password')
  await page.locator('#forgot-email').fill(email)
  await page.getByTestId('forgot-submit').click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
  await page.goto(await nextLink(email, 'reset-password'))
  const password = 'Reset-Recovery-2026!'
  await page.locator('#reset-password').fill(password)
  await page.locator('#reset-confirm').fill(password)
  expectedConsoleErrors.push(failedWith(400))
  let writes = 0
  await page.route('**/api/v1/auth/reset-password', async (route) => {
    await resultOf(route.fetch())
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

test('an interrupted reset before delivery keeps the link usable until a retry really changes the password', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Reset Interrupted', 'reset-before')
  const { email } = learner
  const openLinks = () =>
    Number(
      fixtureSql(`SELECT COUNT(*) FROM password_reset_tokens t JOIN users u ON t.user_id=u.id
      WHERE u.email='${email}' AND t.used_at IS NULL`),
    )
  await page.goto(await nextLink(email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
  await page.goto('/student/account')
  await signOut(page, learner)
  await page.goto('/forgot-password')
  const forgot = page.locator('#forgot-email')
  for (const invalid of ['   ', 'missing@', 'x y@example.test']) {
    await forgot.fill(invalid)
    await forgot.press('Tab')
    await expect(page.locator('#forgot-email-error')).toBeVisible()
    await expect(page.getByTestId('forgot-submit')).toBeDisabled()
    expect(openLinks()).toBe(0)
  }
  await forgot.fill(email)
  await page.getByTestId('forgot-submit').click()
  const reset = await nextLink(email, 'reset-password')
  await page.goto(reset)
  const password = 'Reset-Retry-2026!'
  await page.locator('#reset-password').fill(password)
  await page.locator('#reset-confirm').fill(password)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/api/v1/auth/reset-password')
  const save = page.locator('form button[type=submit]')
  await save.click()
  await expect(page.getByTestId('link-recheck')).toBeVisible()
  expect(openLinks()).toBe(1)
  await resetNextRequest(page, '**/api/v1/auth/reset-password/check')
  await page.getByTestId('link-recheck').click()
  await expect(page.locator('.auth-form .field-error[role="alert"]')).toBeVisible({ timeout: 30_000 })
  expect(openLinks()).toBe(1)
  await page.getByTestId('link-recheck').click()
  await expect(page.getByTestId('link-email')).toContainText(email)
  await expect(save).toBeEnabled()
  // Simulate a definite form rejection. No token has been consumed and the next real submission must succeed.
  expectedConsoleErrors.push(failedWith(422))
  await page.route(
    '**/api/v1/auth/reset-password',
    (route) => route.fulfill({ status: 422, json: { message: 'Check your password and try again.' } }),
    { times: 1 },
  )
  await save.click()
  await expect(page.locator('#reset-submit-error')).toBeVisible()
  expect(openLinks()).toBe(1)
  await save.click()
  await expect(page).toHaveURL(/\/auth\?reset=done/)
  expect(openLinks()).toBe(0)
  await submitSignIn(page, { email, password })
  await expect(page).toHaveURL('/student/setup')
})

test('deleting a verified learner removes both visitor and learner support history and its screenshot', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = newStudent('Erasure Learner', 'erasure')
  const { email } = learner
  await page.goto('/help#contact')
  await page.locator('#help-email').fill(email)
  await page.locator('#help-message').fill('Help opening a learner account.')
  await page.getByTestId('help-send').click()
  await expect(page.getByTestId('help-sent')).toBeVisible()
  await page.goto('/auth?tab=register')
  await submitRegistration(page, learner)
  await expect(page).toHaveURL('/student/setup')
  await page.goto(await nextLink(email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
  await page.goto('/student/support')
  const subject = 'Erasure example about my lesson'
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('My lesson stops here.')
  await page.locator('#ticket-file').setInputFiles({
    name: 'lesson-help.png',
    mimeType: 'image/png',
    buffer: await page.locator('#ticket-body').screenshot(),
  })
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  const userId = Number(fixtureSql(`SELECT id FROM users WHERE email='${email}' AND email_verified_at IS NOT NULL`))
  expect(userId).toBeGreaterThan(0)
  const history = () =>
    fixtureSql(`SELECT
      (SELECT COUNT(*) FROM support_requests WHERE requester_email='${email}'),
      (SELECT COUNT(*) FROM uploaded_files WHERE owner_user_id=${userId}),
      (SELECT COUNT(*) FROM users WHERE id=${userId} AND deleted_at IS NOT NULL AND NOT active)`).trim()
  expect(history()).toBe('2\t1\t0')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  const search = page.getByTestId('admin-support-search')
  await search.fill(email)
  await search.press('Enter')
  const rows = page.getByTestId('admin-support-item')
  await expect(rows).toHaveCount(2)
  await rows.filter({ hasText: subject }).click()
  await expect(page.getByTestId('admin-support-detail')).toContainText('lesson-help.png')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/account')
  await page.getByTestId('account-delete').click()
  await page.locator('#account-delete-confirm').fill(email)
  // A definite refusal must leave the account and both tickets intact, without a false success.
  expectedConsoleErrors.push(failedWith(422))
  await page.route(
    '**/users/me/delete',
    (route) => route.fulfill({ status: 422, json: { message: 'Check your email address.' } }),
    { times: 1 },
  )
  await page.getByTestId('account-delete-confirm').click()
  await expect(page.getByTestId('account-delete-dialog').getByRole('alert')).toBeVisible()
  expect(history()).toBe('2\t1\t0')
  await page.getByTestId('account-delete-confirm').click()
  await expect(page.getByText('Your account was deleted.', { exact: true })).toBeVisible()
  expect(history()).toBe('0\t0\t1')
  expect(
    Number(
      fixtureSql(`SELECT COUNT(*) FROM audit_logs
    WHERE actor_email='${email}' OR target_label LIKE '%${subject}%' OR description LIKE '%${email}%'`),
    ),
  ).toBe(0)
  await page.goto('/auth')
  await submitSignIn(page, learner)
  await expect(page.getByRole('alert')).toContainText('The email or password is incorrect.')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  await expect(rows.first()).toBeVisible()
  const reply = page.getByTestId('admin-support-reply')
  await reply.fill('Only for this request.')
  const opened = new URL(page.url()).searchParams.get('request')
  expect(opened).toMatch(/^\d+$/)
  await search.fill(email)
  await search.press('Enter')
  await expect(page.getByRole('main')).toContainText('No request matches')
  await expect(rows).toHaveCount(0)
  await expect(page.getByTestId('admin-support-detail')).toHaveCount(0)
  expect(new URL(page.url()).searchParams.has('request')).toBe(false)
  await search.clear()
  await search.press('Enter')
  await expect(reply).toHaveValue('Only for this request.')
  expect(new URL(page.url()).searchParams.get('request')).toBe(opened)
  await reply.clear()
  await page.reload()
  await expect(reply).toHaveValue('')
  await expect(page.getByRole('main')).not.toContainText(subject)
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
  const link = localLink(body, 'help')
  expect(link).toContain('/help?request=' + number.slice(1) + '#contact')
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
  const learner = await registerStudent(page, 'Unreachable Mailbox', 'no-mail')
  await nextMail(learner.email)
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill('Where is my certificate?')
  await page.locator('#ticket-body').fill('I finished every lesson.')
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/request=\d+$/)
  const inboxUrl = new URL(page.url())
  await signOut(page, learner)

  // The relay stops answering, then comes back for the tests after this one.
  mailbox.close()
  try {
    await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
    const search = page.getByTestId('admin-support-search')
    await search.fill(learner.email)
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
    await startMailbox()
  }

  await signIn(page, learner, '/student/notifications')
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
  otherDevice,
}) => {
  const { email } = await registerStudent(page, 'Two Devices', 'two-devices')
  await nextMail(email)
  await page.goto('/student/account')
  const replacement = 'updated.' + email
  await requestEmailChange(page, replacement)
  const link = await nextLink(replacement, 'confirm-email')
  const other = otherDevice.page
  await other.goto(link)
  await expect(other.getByTestId('confirm-email-done')).toContainText(replacement)

  await sidebar(page).getByRole('link', { name: 'Learn', exact: true }).click()
  await expect(page).toHaveURL(/\/auth\?/)
  await expect(page.getByLabel(/^Email address/)).toHaveValue('')
  await submitSignIn(page, { email: replacement, password: NEW_STUDENT_PASSWORD })
  await expect(page).toHaveURL(/\/student\//)
})

test('the confirmation page follows the changed account signing in and out in a sibling tab', async ({
  page,
  context,
}) => {
  const { owner, link } = await linkOfAnotherLearner(page)
  await signOut(page, E2E_ACCOUNTS.student)
  await page.goto(link)
  const receipt = page.getByTestId('confirm-email-done')
  const next = page.locator('.confirm-email a')
  await expect(receipt).toContainText(owner.email)
  await expect(next).toHaveText('Sign in')

  const sibling = await context.newPage()
  await signIn(sibling, owner, '/student/account')
  await page.bringToFront()
  await expect(next).toHaveAttribute('href', '/student/home')
  await expect(receipt).toContainText('You’re signed in with this address.')
  await expect(page.getByTestId('confirm-email-switch-account')).toHaveCount(0)

  await signOut(sibling, owner)
  await expect(next).toHaveText('Sign in')
  await expect(receipt).toContainText('sign in with the new address')
})

test('reassigning a verified email keeps each owner’s tickets, delivery address and deletion separate', async ({
  page,
  otherDevice,
}) => {
  const original = newStudent('Original Learner', 'address-history')
  const replacement = { ...original, email: 'moved.' + original.email }
  const next = { ...original, name: 'Next Learner' }
  async function guest(text: string) {
    await page.goto('/help#contact')
    await page.locator('#help-email').fill(original.email)
    await page.locator('#help-message').fill(text)
    await page.getByTestId('help-send').click()
    const sent = page.getByTestId('help-sent')
    await expect(sent).toBeVisible()
    return requireFixture((await sent.innerText()).match(/#(\d+)/)?.[1], 'guest ticket')
  }
  async function accountTicket(owner: E2eAccount, subject: string) {
    await page.goto('/auth?tab=register')
    await submitRegistration(page, owner)
    await expect(page).toHaveURL('/student/setup')
    await page.goto(await nextLink(owner.email, 'confirm-email'))
    await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
    await page.goto('/student/support')
    await page.locator('#ticket-subject').fill(subject)
    await page.locator('#ticket-body').fill('Can you explain how to start this activity?')
    await page.getByTestId('ticket-send').click()
    await expect(page.getByTestId('ticket-title')).toContainText(subject)
    const number = new URL(page.url()).searchParams.get('request')
    if (!number || !/^\d+$/.test(number)) throw new Error('Missing ticket number')
    return number
  }
  async function remove(email: string) {
    await page.goto('/student/account')
    await page.getByTestId('account-delete').click()
    await page.locator('#account-delete-confirm').fill(email)
    await page.getByTestId('account-delete-confirm').click()
    await expect(page.getByText('Your account was deleted.', { exact: true })).toBeVisible()
  }
  const before = await guest('I need help getting started with flashcards.')
  const subject = 'First learner flashcards'
  const first = await accountTicket(original, subject)
  await page.goto('/student/account')
  await requestEmailChange(page, replacement.email)
  await page.goto(await nextLink(replacement.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(replacement.email)
  await page.locator('.confirm-email a[href^="/auth"]').click()
  await expect(page).toHaveURL(/\/auth\?/)
  const after = await guest('I need help getting started with listening.')
  const second = await accountTicket(next, 'Next learner listening')
  const remaining = () =>
    fixtureSql(
      'SELECT request_number FROM support_requests WHERE request_number IN (' +
        [before, first, after, second].join(',') +
        ') ORDER BY request_number',
    )
      .trim()
      .split(/\s+/)
      .filter(Boolean)
  expect(remaining()).toEqual([before, first, after, second])
  const agent = otherDevice.page
  await signIn(agent, E2E_ACCOUNTS.admin, '/admin/notifications')
  await agent.getByTestId('notification-item').filter({ hasText: subject }).getByTestId('notification-open').click()
  const detail = agent.getByTestId('admin-support-detail')
  await expect(detail).toContainText(replacement.email)
  const reply = 'Your flashcards are in Practice.'
  await detail.getByTestId('admin-support-reply').fill(reply)
  await detail.getByTestId('admin-support-send').click()
  expect(await nextMail(replacement.email)).toContain(reply)
  expect(inbox.some((entry) => entry.to === original.email)).toBe(false)
  await page.reload()
  await expect(page.getByTestId('ticket-title')).toContainText('Next learner listening')
  await expect(page.locator('main')).not.toContainText(subject)
  await expect(page.locator('main')).not.toContainText(reply)
  await remove(next.email)
  expect(remaining()).toEqual([before, first])
  await signIn(page, replacement, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'Support replied' })
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL('/student/support?request=' + first)
  await expect(page.locator('.support-messages')).toContainText(reply)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  await remove(replacement.email)
  expect(remaining()).toEqual([])
  await agent.goto('/admin/support')
  await agent.getByTestId('admin-support-search').fill(subject)
  await agent.getByTestId('admin-support-search').press('Enter')
  await expect(agent.getByRole('main')).toContainText('No request matches')
})
