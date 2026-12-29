import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS, type E2eAccount } from './accounts'
import { activeSessions, fixtureSql, savedProfile, userId } from './localDatabase'
import { inbox, mailbox, nextLink, startMailbox } from './localMailbox'
import {
  CONNECTION_RESET,
  downloadCsvRows,
  expect,
  failedWith,
  newStudent,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  saveAndWait,
  signIn,
  signOut,
  submitRegistration,
  submitSignIn,
  test,
  toast,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

const register = '**/api/v1/auth/register/student'
const identity = '**/api/v1/auth/me'
const accountPath = '/student/account'
const redirect = '/auth?redirect=' + encodeURIComponent(accountPath)

async function fallback(page: Page, learner: E2eAccount) {
  await expect(page.getByTestId('auth-notice')).toContainText('Your account is ready. Sign in to continue.')
  await expect(page.locator('#login-email')).toHaveValue(learner.email)
  await expect(page.locator('#login-password')).toHaveValue('')
  await expect(page.getByTestId('keep-signed-in')).not.toBeChecked()
  await expect(page.getByTestId('auth-locked')).toHaveCount(0)
  expect(activeSessions(userId(learner.email))).toBe(0)
}

async function account(page: Page, learner: E2eAccount) {
  await expect(page).toHaveURL(accountPath)
  await expect(page.locator('#account-name')).toHaveValue(learner.name)
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
  expect(activeSessions(userId(learner.email))).toBe(1)
}

for (const interrupted of ['before login', 'after login', 'after a pause']) {
  test(
    'registration succeeds but automatic sign-in breaks ' +
      interrupted +
      ' and resumes without creating a second account',
    async ({ page, expectedConsoleErrors }) => {
      const learner = newStudent('Returning Student', 'registration')
      await page.goto('/auth')
      await page.getByTestId('keep-signed-in').check()
      if (interrupted === 'after a pause') {
        expectedConsoleErrors.push(failedWith(429))
        for (let i = 0; i < 6; i++) {
          await submitSignIn(page, { email: learner.email, password: 'MistypedPass' + i })
          await expect(page.getByTestId(i === 5 ? 'auth-locked' : 'auth-error')).toBeVisible()
          if (i < 5) await expect(page.locator('#login-password')).toHaveValue('')
        }
      }
      await page.getByRole('tab', { name: 'Create account' }).click()
      const writes: string[] = []
      page.on('request', (r) => {
        if (r.method() === 'POST' && r.url().includes('/auth/'))
          writes.push(new URL(r.url()).pathname.split('/').at(-1) ?? '')
      })
      expectedConsoleErrors.push(CONNECTION_RESET)
      await resetNextRequest(page, interrupted === 'after login' ? identity : '**/api/v1/auth/login')
      const created = page.waitForResponse(register)
      await submitRegistration(page, { ...learner, email: learner.email.toUpperCase() })
      expect((await created).ok()).toBe(true)
      await fallback(page, learner)
      expect(writes.filter((x) => x === 'logout')).toHaveLength(interrupted === 'after login' ? 1 : 0)
      const link = await nextLink(learner.email, 'confirm-email')
      const id = userId(learner.email)
      await submitSignIn(page, learner)
      await expect(page).toHaveURL('/student/setup')
      await postponeSetup(page)
      await expect(page.getByTestId('home-email')).toContainText(learner.email)
      expect(activeSessions(id)).toBe(1)
      expect(writes.filter((x) => x === 'student')).toHaveLength(1)
      expect(inbox.filter((m) => m.to === learner.email)).toHaveLength(0)
      const confirmation = await page.context().newPage()
      await confirmation.goto(link)
      await expect(confirmation.getByTestId('confirm-email-done')).toContainText(learner.email)
      await expect(page.getByTestId('home-email')).toHaveCount(0)
      expect(fixtureSql('SELECT email_verified_at IS NOT NULL FROM users WHERE id=' + id).trim()).toBe('1')
      await confirmation.close()
      await signOut(page, learner)
      expect(activeSessions(id)).toBe(0)
      await signIn(page, learner, accountPath)
      await account(page, learner)
    },
  )
}

test('a duplicate registration follows the same signed-in learner and preserves the original profile and destination', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  const learner = newStudent('Original Profile', 'duplicate')
  await page.goto(redirect + '&tab=register')
  await page.locator('#register-full-name').fill('Other Profile')
  const first = await context.newPage()
  await first.goto('/auth?tab=register')
  await submitRegistration(first, learner)
  await expect(first).toHaveURL('/student/setup')
  await postponeSetup(first)
  const link = await nextLink(learner.email, 'confirm-email')
  await page.bringToFront()
  await expect(page.locator('#register-full-name')).toHaveValue('Other Profile')
  const attempts: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/auth/login')) attempts.push(r.method())
  })
  const duplicate = page.waitForResponse(register)
  expectedConsoleErrors.push(failedWith(400))
  await submitRegistration(page, { ...learner, name: 'Other Profile', password: 'DistinctOtherPass-57' })
  expect((await duplicate).status()).toBe(400)
  await account(page, learner)
  expect(attempts).toHaveLength(0)
  expect(inbox.filter((m) => m.to === learner.email)).toHaveLength(0)
  await first.goto(link)
  await expect(first.getByTestId('confirm-email-done')).toContainText(learner.email)
  await signOut(page, learner)
  await signIn(page, learner, accountPath)
  await account(page, learner)
})

async function holdDelivery(page: Page, pattern: string) {
  const reached = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(
    pattern,
    async (route) => {
      reached.resolve()
      await release.promise
      await route.continue()
    },
    { times: 1 },
  )
  return { reached: reached.promise, release: release.resolve }
}

test('registration finishing after a different tab signs in an administrator waits for an explicit learner sign-in', async ({
  page,
  context,
}) => {
  const learner = newStudent('Pending Student', 'late-registration')
  await page.goto('/auth?tab=register')
  const admin = await context.newPage()
  await admin.goto('/auth')
  const pending = await holdDelivery(page, register)
  const response = page.waitForResponse(register)
  await submitRegistration(page, learner)
  await pending.reached
  try {
    await submitSignIn(admin, E2E_ACCOUNTS.admin)
    await expect(admin).toHaveURL(/\/admin\//)
    await expect(page.getByTestId('register-submit')).toBeDisabled()
  } finally {
    pending.release()
  }
  expect((await response).ok()).toBe(true)
  await fallback(page, learner)
  await admin.reload()
  await expect(
    admin.getByRole('banner').getByRole('link', { name: 'Account: ' + E2E_ACCOUNTS.admin.name }),
  ).toBeVisible()
  await signOut(admin, E2E_ACCOUNTS.admin)
  await submitSignIn(page, learner)
  await expect(page).toHaveURL('/student/setup')
  await postponeSetup(page)
  await expect(page.getByTestId('home-email')).toContainText(learner.email)
  expect(activeSessions(userId(learner.email))).toBe(1)
  await page.reload()
  await expect(page.getByTestId('home-next')).toBeVisible()
})

for (const outcome of ['untouched', 'draft', 'disconnected']) {
  test(
    'sign-in from a second tab while the original form is ' + outcome,
    async ({ page, context, expectedConsoleErrors }) => {
      await page.goto(redirect)
      await expect(page.locator('#login-email')).toBeVisible()
      const second = await context.newPage()
      const learner = E2E_ACCOUNTS.student
      const id = userId(learner.email)
      const before = activeSessions(id)
      const typed = 'draft@example.test'
      if (outcome === 'disconnected') {
        expectedConsoleErrors.push(CONNECTION_RESET)
        await resetNextRequest(page, identity)
      }
      const held = outcome === 'draft' ? await holdDelivery(page, identity) : null
      const checked =
        outcome === 'disconnected'
          ? page.waitForEvent('requestfailed', (request) => request.url().endsWith('/auth/me'))
          : page.waitForResponse(identity)
      try {
        await signIn(second, learner, accountPath)
        await page.bringToFront()
        if (held) {
          await held.reached
          await page.locator('#login-email').fill(typed)
        }
      } finally {
        held?.release()
      }
      await checked
      if (outcome !== 'untouched') {
        await expect(page.locator('#login-email')).toHaveValue(held ? typed : '')
        await page.getByRole('tab', { name: 'Create account' }).click()
        await expect(page.locator('#register-full-name')).toBeVisible()
        await page.getByRole('tab', { name: 'Sign in' }).click()
        await expect(page.locator('#login-email')).toHaveValue(held ? typed : '')
        await page.goto(accountPath)
      }
      await expect(page).toHaveURL(accountPath)
      await expect(page.locator('#account-email')).toHaveValue(learner.email)
      expect(activeSessions(id)).toBe(before + 1)
      await signOut(page, learner)
      await expect(second).toHaveURL(/\/auth/)
      expect(activeSessions(id)).toBe(before)
    },
  )
}

for (const discarded of ['name', 'goal']) {
  test(
    'taking back the ' +
      discarded +
      ' during a split save reports only the field written and preserves it across a dirty sign-out',
    async ({ page, expectedConsoleErrors }) => {
      const learner = await registerStudent(page, 'Draft Profile', 'takeback')
      await postponeSetup(page)
      await page
        .getByRole('banner')
        .getByRole('link', { name: 'Account: ' + learner.name })
        .click()
      await account(page, learner)
      const id = userId(learner.email)
      const start = savedProfile(id).goal
      const next = start === 10 ? 20 : 10
      const name = page.locator('#account-name')
      const save = page.getByTestId('account-save')
      const goal = (n: number) => page.getByTestId('account-goal-' + n)
      await expect(goal(start)).toHaveAttribute('aria-pressed', 'true')
      await name.fill('Updated Student')
      await goal(next).click()
      const cancelName = discarded === 'name'
      const pending = Promise.withResolvers<void>()
      const finish = Promise.withResolvers<void>()
      const namePath = '**/api/v1/users/me/profile'
      const goalPath = '**/api/v1/students/daily-goal'
      expectedConsoleErrors.push(CONNECTION_RESET)
      await resetNextRequest(page, cancelName ? namePath : goalPath, async () => {
        pending.resolve()
        await finish.promise
      })
      const written = page.waitForResponse(cancelName ? goalPath : namePath)
      try {
        await save.click()
        await pending.promise
        expect((await written).status()).toBe(200)
        await expect(save).toHaveAttribute('aria-busy', 'true')
        if (cancelName) await name.fill(learner.name)
        else await goal(start).click()
      } finally {
        finish.resolve()
      }
      const feedback = page.getByTestId('account-save-error')
      await expect(feedback).toContainText(cancelName ? 'Daily goal saved.' : 'Name saved.')
      await expect(feedback).toContainText('Couldn’t confirm the change to ' + (cancelName ? 'Name' : 'Daily goal'))
      await expect(save).toHaveAttribute('aria-busy', 'false')
      await expect(save).toBeEnabled()
      const savedName = cancelName ? learner.name : 'Updated Student'
      const savedGoal = cancelName ? next : start
      expect(savedProfile(id)).toEqual({ name: savedName, goal: savedGoal })
      const retries: string[] = []
      page.on('request', (r) => {
        if (r.method() === 'PUT') retries.push(new URL(r.url()).pathname)
      })
      await saveAndWait(save)
      expect(retries).toEqual([cancelName ? '/api/v1/users/me/profile' : '/api/v1/students/daily-goal'])
      await expect(feedback).toHaveCount(0)
      await page.reload()
      await expect(name).toHaveValue(savedName)
      await expect(goal(savedGoal)).toHaveAttribute('aria-pressed', 'true')
      await name.fill('Unsaved Draft')
      await page.getByTestId('account-sign-out').click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Your profile changes aren’t saved yet.')
      await dialog.getByTestId('confirm-dialog-cancel').click()
      await expect(name).toHaveValue('Unsaved Draft')
      expect(activeSessions(id)).toBe(1)
      await page.getByTestId('account-sign-out').click()
      await dialog.getByTestId('confirm-dialog-confirm').click()
      await expect(page).toHaveURL('/')
      expect(activeSessions(id)).toBe(0)
      await signIn(page, learner, accountPath)
      await account(page, { ...learner, name: savedName })
      await expect(goal(savedGoal)).toHaveAttribute('aria-pressed', 'true')
      expect(savedProfile(id)).toEqual({ name: savedName, goal: savedGoal })
    },
  )
}

test('a rejected name already reconciled with the second device leaves only the successful goal receipt', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'First Version', 'reconciled')
  await postponeSetup(page)
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  await account(page, learner)
  const peer = otherDevice.page
  await signIn(peer, learner, accountPath)
  const name = 'Shared Version'
  const nameField = page.locator('#account-name')
  await nameField.fill('Stale Draft')
  const choice = page.getByTestId('account-goal-30')
  await expect(choice).toHaveAttribute('aria-pressed', 'false')
  await choice.click()
  await peer.locator('#account-name').fill(name)
  await saveAndWait(peer.getByTestId('account-save'))
  const path = '**/api/v1/users/me/profile'
  const held = await holdDelivery(page, path)
  const refused = page.waitForResponse(path)
  const success = page.waitForResponse('**/api/v1/students/daily-goal')
  expectedConsoleErrors.push(failedWith(409))
  const save = page.getByTestId('account-save')
  try {
    await save.click()
    await held.reached
    expect((await success).status()).toBe(200)
    await nameField.fill(name)
  } finally {
    held.release()
  }
  expect((await refused).status()).toBe(409)
  await expect(toast(page, 'Daily goal saved.')).toBeVisible()
  await expect(save).toBeDisabled()
  await expect(page.getByTestId('account-save-error')).toHaveCount(0)
  await expect(nameField).toHaveValue(name)
  expect(savedProfile(userId(learner.email))).toEqual({ name, goal: 30 })
  await peer.reload()
  await expect(peer.getByTestId('account-goal-30')).toHaveAttribute('aria-pressed', 'true')
  await expect(peer.locator('#account-name')).toHaveValue(name)
})

test('an old signup recovery page recognises a confirmation completed on another device without a second letter', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Already Verified', 'signup-resend')
  const link = await nextLink(learner.email, 'confirm-email')
  await postponeSetup(page)
  await page.goto('/confirm-email?kind=signup')
  const send = page.getByTestId('confirm-email-send')
  await expect(send).toBeEnabled()
  await otherDevice.page.goto(link)
  await expect(otherDevice.page.getByTestId('confirm-email-done')).toContainText(learner.email)
  const id = userId(learner.email)
  const changes = () =>
    fixtureSql(
      'SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=' + id + " AND action_type='EMAIL_CONFIRMED'",
    ).trim()
  expect(changes()).toBe('1')
  const reply = page.waitForResponse('**/api/v1/users/me/email-confirmation')
  expectedConsoleErrors.push(failedWith(400))
  await send.click()
  expect((await reply).status()).toBe(400)
  await expect(page.getByTestId('confirm-email-done')).toContainText(learner.email)
  await expect(send).toHaveCount(0)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  await expect(page.getByTestId('home-email')).toHaveCount(0)
  expect(changes()).toBe('1')
  expect(inbox.filter((m) => m.to === learner.email)).toHaveLength(0)
})

for (const attempt of ['cancel', 'resend']) {
  test(
    'a second device tries to ' + attempt + ' an email replacement that was cancelled since opening Account',
    async ({ page, otherDevice, expectedConsoleErrors }) => {
      const learner = await registerStudent(page, 'Cancelled Address', 'email-gone')
      await postponeSetup(page)
      await page
        .getByRole('banner')
        .getByRole('link', { name: 'Account: ' + learner.name })
        .click()
      const peer = otherDevice.page
      const replacement = 'new.' + learner.email
      await page.getByTestId('account-change-email').click()
      await page.locator('#account-new-email').fill(replacement)
      await page.locator('#account-email-password').fill(learner.password)
      await page.getByTestId('account-email-send').click()
      const letter = await nextLink(replacement, 'confirm-email')
      const pending = page.getByTestId('account-email-pending')
      await expect(pending).toContainText(replacement)
      await signIn(peer, learner, accountPath)
      await expect(peer.getByTestId('account-email-pending')).toContainText(replacement)
      const id = userId(learner.email)
      const audit = () =>
        fixtureSql(
          'SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=' + id + " AND action_type='EMAIL_CHANGE_CANCELLED'",
        ).trim()
      const open = () =>
        fixtureSql('SELECT COUNT(*) FROM email_change_tokens WHERE used_at IS NULL AND user_id=' + id).trim()
      expect(open()).toBe('1')
      await peer.getByTestId('account-email-cancel').click()
      await expect(peer.getByTestId('account-email-pending')).toHaveCount(0)
      expect(audit()).toBe('1')
      expect(open()).toBe('0')
      expectedConsoleErrors.push(failedWith(400))
      const reply = page.waitForResponse(
        (r) =>
          r.url().includes('/users/me/email-change') &&
          r.request().method() === (attempt === 'resend' ? 'POST' : 'DELETE'),
      )
      await page.getByTestId('account-email-' + attempt).click()
      expect((await reply).status()).toBe(attempt === 'resend' ? 400 : 200)
      await expect(pending).toHaveCount(0)
      if (attempt === 'resend') await expect(page.getByTestId('account-email-pending-error')).toBeVisible()
      await page.goto(letter)
      await expect(page.getByTestId('confirm-email-error')).toBeVisible()
      await page.goto(accountPath)
      await expect(page.locator('#account-email')).toHaveValue(learner.email)
      await expect(pending).toHaveCount(0)
      expect(open()).toBe('0')
      expect(audit()).toBe('1')
      expect(inbox.filter((m) => m.to === replacement)).toHaveLength(0)
      expect(activeSessions(id)).toBe(2)
    },
  )
}

test('a saved administrator search and a zero-row usage export respect every filter through reload and clear', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  const term = 'no-such-account@example.invalid'
  const search = page.getByTestId('admin-users-search')
  await search.fill(term)
  await search.press('Enter')
  const clear = page.getByTestId('admin-users-clear')
  await expect(clear).toHaveText('Clear search')
  await page.getByTestId('admin-users-role').selectOption('STUDENT')
  await page.getByTestId('admin-users-account').selectOption('DEACTIVATED')
  await expect(clear).toHaveText('Clear filters')
  await page.reload()
  await expect(search).toHaveValue(term)
  await expect(page.getByTestId('admin-users-role')).toHaveValue('STUDENT')
  await expect(page.getByTestId('admin-users-account')).toHaveValue('DEACTIVATED')
  await expect(page.getByText('No users match “' + term + '”')).toBeVisible()
  await expect(page.getByTestId('admin-users-row')).toHaveCount(0)
  await clear.click()
  await expect(search).toBeFocused()
  const first = page.getByTestId('admin-users-row').first()
  await expect(first).toHaveClass(/is-selected/)
  await expect(search).toHaveValue('')
  await expect(page.getByTestId('admin-users-role')).toHaveValue('')
  await expect(page.getByTestId('admin-users-account')).toHaveValue('')
  await expect(page).toHaveURL(/\/admin\/users\?user=\d+$/)
  const selected = await first.locator('.admin-cell-title span').innerText()
  await expect(page.getByTestId('admin-users-detail')).toContainText(selected)
  await page.goto('/admin/ai/usage')
  const feature = page.locator('select[id$="-feature"]')
  const rows = page.locator('.admin-ai-log tbody tr')
  await expect(rows.first()).toBeVisible()
  const all = await downloadCsvRows(page)
  expect(all.length).toBeGreaterThan(1)
  await feature.selectOption('QUIZ_DRAFT')
  await page.locator('select[id$="-result"]').selectOption('FAILED')
  await page.locator('select[id$="-role"]').selectOption('STUDENT')
  const empty = page.getByTestId('admin-ai-usage-clear')
  await expect(empty).toBeVisible()
  await expect(rows).toHaveCount(0)
  await page.reload()
  await expect(empty).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No requests', exact: true })).toBeVisible()
  expect(await downloadCsvRows(page)).toEqual(all.slice(0, 1))
  await empty.click()
  await expect(feature).toBeFocused()
  await expect(rows.first()).toBeVisible()
  await expect(page).toHaveURL('/admin/ai/usage')
  expect(await downloadCsvRows(page)).toEqual(all)
})
