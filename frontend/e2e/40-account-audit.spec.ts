import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { mailbox, nextLink, startMailbox } from './localMailbox'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  loseNextReply,
  postponeSetup,
  registerStudent,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  test,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

async function openAccount(page: Page, name: string) {
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + name, exact: true })
    .click()
  await expect(page.locator('#account-name')).toHaveValue(name)
}

test('a stale name draft must be reviewed before overwriting the name saved on another device', async ({
  page,
  otherDevice,
}) => {
  const learner = await registerStudent(page, 'Original Name', 'stale-name')
  await postponeSetup(page)
  await openAccount(page, learner.name)
  const second = otherDevice.page
  await signIn(second, learner)
  await openAccount(second, learner.name)
  const id = userId(learner.email)
  const stored = () => fixtureSql(`SELECT display_name FROM users WHERE id=${id}`).trim()
  const changes = () =>
    Number(fixtureSql(`SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=${id} AND action_type='PROFILE_UPDATED'`))
  const draft = second.locator('#account-name')
  const save = second.getByTestId('account-save')
  await draft.fill('Reviewed Name')
  await page.locator('#account-name').fill('First Device')
  await saveAndWait(page.getByTestId('account-save'))
  expect(stored()).toBe('First Device')
  const previous = changes()
  otherDevice.expectedConsoleErrors.push(CONFLICT, CONNECTION_RESET)
  const conflict = second.waitForResponse('**/api/v1/users/me/profile')
  await save.click()
  expect((await conflict).status()).toBe(409)
  await expect(second.getByTestId('account-save-error')).toContainText('First Device')
  await expect(draft).toHaveValue('Reviewed Name')
  expect(stored()).toBe('First Device')
  expect(changes()).toBe(previous)
  await loseNextReply(second, '**/api/v1/users/me/profile')
  await save.click()
  await expect(second.getByTestId('account-save-error')).toContainText('Couldn’t confirm')
  expect(stored()).toBe('Reviewed Name')
  await saveAndWait(save)
  await expect(second.getByTestId('account-save-error')).toHaveCount(0)
  expect(changes()).toBe(previous + 1)
  await signOut(second, { ...learner, name: 'Reviewed Name' })
  await signIn(second, learner)
  await openAccount(second, 'Reviewed Name')
  await signOut(page, { ...learner, name: 'First Device' })
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  await page.getByTestId('admin-users-search').fill(learner.email)
  await page.getByTestId('admin-users-search').press('Enter')
  await page.getByTestId('admin-users-row').filter({ hasText: learner.email }).getByRole('button').click()
  await expect(page.getByTestId('admin-users-detail')).toContainText('Reviewed Name')
})

for (const interrupted of [false, true]) {
  test(`signup confirmation in a new tab retires the open Home prompt (reply lost: ${interrupted})`, async ({
    page,
    context,
    expectedConsoleErrors,
  }) => {
    const learner = await registerStudent(page, 'Confirmation Reader', 'signup-tab')
    const link = await nextLink(learner.email, 'confirm-email')
    await postponeSetup(page)
    const prompt = page.getByTestId('home-email')
    await expect(prompt).toContainText(learner.email)
    const tab = await context.newPage()
    if (interrupted) {
      expectedConsoleErrors.push(CONNECTION_RESET)
      await loseNextReply(tab, '**/api/v1/auth/confirm-signup-email')
    }
    await tab.goto(link)
    if (interrupted) {
      await expect(tab.getByTestId('confirm-email-retry')).toBeVisible()
      expectedConsoleErrors.push(failedWith(400))
      await tab.getByTestId('confirm-email-retry').click()
      await expect(tab.getByTestId('confirm-email-error')).toBeVisible()
    } else {
      await expect(tab.getByTestId('confirm-email-done')).toContainText(learner.email)
    }
    const id = userId(learner.email)
    expect(fixtureSql(`SELECT email_verified_at IS NOT NULL FROM users WHERE id=${id}`).trim()).toBe('1')
    await expect(prompt).toHaveCount(0)
    await expect(page.getByTestId('home-next')).toBeVisible()
    await tab.close()
    await signOut(page, learner)
    await signIn(page, learner)
    await expect(page.getByTestId('home-next')).toBeVisible()
    await expect(prompt).toHaveCount(0)
  })
}

test('a signup link confirms its owner while the signed-in learner can keep learning in their own account', async ({
  page,
  otherDevice,
}) => {
  const owner = await registerStudent(otherDevice.page, 'Mail Recipient', 'recipient')
  const link = await nextLink(owner.email, 'confirm-email')
  await postponeSetup(otherDevice.page)
  const current = await registerStudent(page, 'Current Learner', 'current-learner')
  await postponeSetup(page)
  const confirmed = (email: string) =>
    fixtureSql(`SELECT email_verified_at IS NOT NULL FROM users WHERE id=${userId(email)}`).trim()
  expect(confirmed(owner.email)).toBe('0')
  const response = page.waitForResponse('**/api/v1/auth/confirm-signup-email')
  await page.goto(link)
  expect((await response).status()).toBe(200)
  const receipt = page.getByTestId('confirm-email-done')
  await expect(receipt).toContainText(owner.email)
  await expect(receipt).toContainText('signed in to another account')
  await expect(page.getByTestId('confirm-email-switch-account')).toHaveText('Sign out and go to sign in')
  expect(confirmed(owner.email)).toBe('1')
  expect(confirmed(current.email)).toBe('0')
  await page.getByRole('main').getByRole('link', { name: 'Open my home' }).click()
  await expect(page.getByTestId('home-email')).toContainText(current.email)
  await openAccount(page, current.name)
  await expect(page.locator('#account-email')).toHaveValue(current.email)
  await otherDevice.page.reload()
  await expect(otherDevice.page.getByTestId('home-next')).toBeVisible()
  await expect(otherDevice.page.getByTestId('home-email')).toHaveCount(0)
})

test('an admin can explicitly switch to the learner after a signup link succeeds or has been used', async ({
  page,
  expectedConsoleErrors,
}) => {
  const owner = await registerStudent(page, 'Signup Reader', 'signup-switch')
  const link = await nextLink(owner.email, 'confirm-email')
  await postponeSetup(page)
  await signOut(page, owner)
  const id = userId(owner.email)
  for (const used of [false, true]) {
    await signIn(page, E2E_ACCOUNTS.admin)
    if (used) expectedConsoleErrors.push(failedWith(400))
    const response = page.waitForResponse('**/api/v1/auth/confirm-signup-email')
    await page.goto(link)
    expect((await response).status()).toBe(used ? 400 : 200)
    if (used) {
      await expect(page.getByTestId('confirm-email-error')).toBeVisible()
    } else {
      await expect(page.getByTestId('confirm-email-done')).toContainText('signed in to another account')
      await expect(page.getByRole('main').getByRole('link')).toHaveAttribute('href', '/admin/dashboard')
    }
    await expect(page.getByRole('banner').locator('a[href="/admin/dashboard"]')).toBeVisible()
    const change = page.getByTestId('confirm-email-switch-account')
    await expect(change).toHaveText('Sign out and go to sign in')
    const logout = page.waitForResponse('**/api/v1/auth/logout')
    await change.click()
    expect((await logout).ok()).toBe(true)
    await expect(page).toHaveURL('/auth')
    await submitSignIn(page, owner)
    await expect(page.getByTestId('home-next')).toBeVisible()
    await expect(page.getByTestId('home-email')).toHaveCount(0)
    expect(fixtureSql(`SELECT email_verified_at IS NOT NULL FROM users WHERE id=${id}`).trim()).toBe('1')
    if (!used) await signOut(page, owner)
  }
})

async function acceptPassword(page: Page, password: string, path: string) {
  await page.locator('#reset-password').fill(password)
  await page.locator('#reset-confirm').fill(password)
  const submit = page.locator('form button[type=submit]')
  await expect(submit).toHaveAttribute('aria-describedby', 'link-signout-notice')
  const response = page.waitForResponse('**/api/v1/auth/' + path)
  await submit.click()
  expect((await response).ok()).toBe(true)
}

for (const another of [false, true]) {
  test(`resetting a password explains which sessions will end (other account: ${another})`, async ({
    page,
    otherDevice,
  }) => {
    const learner = await registerStudent(page, 'Reset Reader', 'reset-reader')
    await page.goto(await nextLink(learner.email, 'confirm-email'))
    await expect(page.getByTestId('confirm-email-done')).toContainText(learner.email)
    await page.getByRole('main').getByRole('link').click()
    await postponeSetup(page)
    await openAccount(page, learner.name)
    await page.locator('a[href="/forgot-password"]').click()
    await expect(page.locator('#forgot-email')).toHaveValue(learner.email)
    await page.getByTestId('forgot-submit').click()
    await expect(page.getByTestId('forgot-sent')).toBeVisible()
    const reset = await nextLink(learner.email, 'reset-password')
    const browser = another ? otherDevice.page : page
    if (another) await signIn(browser, E2E_ACCOUNTS.admin)
    await browser.goto(reset)
    await expect(browser.getByTestId('link-email')).toContainText(learner.email)
    await expect(browser.locator('#link-signout-notice')).toContainText(
      another ? 'signs it out of this browser' : 'signs you out on all devices',
    )
    const id = userId(learner.email)
    const links = () =>
      fixtureSql(`SELECT COUNT(*) FROM password_reset_tokens WHERE user_id=${id} AND used_at IS NULL`).trim()
    expect(links()).toBe('1')
    const password = 'Reset-Reader-2026!'
    await acceptPassword(browser, password, 'reset-password')
    await expect(browser).toHaveURL('/auth?reset=done')
    expect(links()).toBe('0')
    await submitSignIn(browser, { email: learner.email, password })
    await openAccount(browser, learner.name)
    await expect(browser.locator('#account-email')).toHaveValue(learner.email)
  })
}

test('an invite warns about the active session before the new admin takes over the browser', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  const email = 'handoff.' + Date.now() + '@example.test'
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(email)
  await page.getByTestId('admin-users-send-invite').click()
  const invite = await nextLink(email, 'reset-password')
  await expect(page.locator('.admin-users-invite').filter({ hasText: email })).toBeVisible()
  await page.goto(invite)
  await expect(page.getByTestId('link-email')).toContainText(email)
  await expect(page.locator('#link-signout-notice')).toContainText('signs it out of this browser')
  const accepted = () => fixtureSql(`SELECT accepted_at IS NOT NULL FROM admin_invites WHERE email='${email}'`).trim()
  expect(accepted()).toBe('0')
  const password = 'Invite-Reader-2026!'
  const name = 'Invited Reader'
  await page.locator('#invite-full-name').fill(name)
  await acceptPassword(page, password, 'admin-invite/accept')
  await expect(page).toHaveURL('/auth?invite=done')
  expect(accepted()).toBe('1')
  await submitSignIn(page, { email, password })
  await expect(page).toHaveURL('/admin/dashboard')
  await openAccount(page, name)
  await expect(page.locator('#account-email')).toHaveValue(email)
})

test('the daily summary switch in another admin tab follows both enable and disable', async ({ page, context }) => {
  const admin = E2E_ACCOUNTS.admin
  await signIn(page, admin)
  await openAccount(page, admin.name)
  const second = await context.newPage()
  await second.goto(page.url())
  const control = (tab: Page) => tab.getByTestId('account-pref-daily-summary')
  const before = await control(second).isChecked()
  const id = userId(admin.email)
  for (const [source, destination] of [
    [page, second],
    [second, page],
  ] as const) {
    const next = !(await control(source).isChecked())
    const receipt = source.waitForResponse('**/api/v1/users/me/notification-preferences')
    await control(source).click()
    expect((await receipt).status()).toBe(200)
    expect(fixtureSql(`SELECT notify_review_queues+0 FROM users WHERE id=${id}`).trim()).toBe(String(Number(next)))
    await expect(control(destination)).toBeChecked({ checked: next })
  }
  await page.reload()
  await expect(control(page)).toBeChecked({ checked: before })
})

test('a second tab follows clean name changes and keeps an unsaved draft until the user reviews it', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Account Reader', 'name-sync')
  await postponeSetup(page)
  await openAccount(page, learner.name)
  const second = await context.newPage()
  await second.goto(page.url())
  const input = second.locator('#account-name')
  const secondSave = second.getByTestId('account-save')
  await expect(input).toHaveValue(learner.name)
  const rename = async (name: string) => {
    await page.locator('#account-name').fill(name)
    await saveAndWait(page.getByTestId('account-save'))
    await expect(second.getByRole('banner').getByRole('link', { name: 'Account: ' + name })).toBeVisible()
  }
  await rename('First Change')
  await expect(input).toHaveValue('First Change')
  await expect(secondSave).toBeDisabled()
  await input.fill('Private Draft')
  await rename('Second Change')
  await expect(input).toHaveValue('Private Draft')
  expectedConsoleErrors.push(CONFLICT)
  await secondSave.click()
  await expect(second.getByTestId('account-save-error')).toContainText('Second Change')
  await input.fill('Second Change')
  await expect(secondSave).toBeDisabled()
  await expect(second.getByTestId('account-save-error')).toHaveCount(0)
  await input.fill('Another Draft')
  await rename('Third Change')
  await expect(input).toHaveValue('Another Draft')
  // Undoing my draft must reveal the current saved value, even when the other tab saved during the edit.
  await input.fill('Second Change')
  await expect(input).toHaveValue('Third Change')
  await expect(secondSave).toBeDisabled()
  await second.reload()
  await expect(input).toHaveValue('Third Change')
  expect(fixtureSql(`SELECT display_name FROM users WHERE id=${userId(learner.email)}`).trim()).toBe('Third Change')
})
