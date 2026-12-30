import { setTimeout as wait } from 'node:timers/promises'

import { fixtureSql, userId } from './localDatabase'
import { mailbox, nextLink, startMailbox } from './localMailbox'
import { expect, failedWith, postponeSetup, registerStudent, signIn, submitSignIn, test } from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

test('the real one-hour deadlines protect both a pending email change and an already opened reset form', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(3_840_000)
  const learner = await registerStudent(page, 'Timed Reader', 'timed-reader')
  const { email } = learner
  const owner = userId(email)
  const address = () => fixtureSql(`SELECT email FROM users WHERE id=${owner}`).trim()
  const confirmation = await nextLink(email, 'confirm-email')
  await postponeSetup(page)
  await page.goto(confirmation)
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  const replacement = 'new.' + email
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(replacement)
  await page.locator('#account-email-password').fill(learner.password)
  await page.getByTestId('account-email-send').click()
  await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
  const change = await nextLink(replacement, 'confirm-email')
  const reset = otherDevice.page
  const request = async () => {
    await reset.locator('#forgot-email').fill(email)
    await reset.getByTestId('forgot-submit').click()
    await expect(reset.getByTestId('forgot-sent')).toBeVisible()
    return nextLink(email, 'reset-password')
  }
  await reset.goto('/forgot-password')
  const first = await request()
  await reset.goto(first)
  await expect(reset.getByTestId('link-email')).toContainText(email)
  for (const table of ['password_reset_tokens', 'email_change_tokens']) {
    const lifetime = Number(
      fixtureSql(
        `SELECT TIMESTAMPDIFF(SECOND,created_at,expires_at) FROM ${table} WHERE user_id=${owner} AND used_at IS NULL`,
      ),
    )
    expect(lifetime).toBeGreaterThanOrEqual(3595)
    expect(lifetime).toBeLessThanOrEqual(3600)
  }
  const started = Date.now()
  // No fixture writes or clock adjustments. Both pages are left open across the real deadlines.
  await wait(3_602_000)
  expect(Date.now() - started).toBeGreaterThanOrEqual(3_600_000)
  const send = async (password: string) => {
    await reset.locator('#reset-password').fill(password)
    await reset.locator('#reset-confirm').fill(password)
    const reply = reset.waitForResponse('**/api/v1/auth/reset-password')
    await reset.locator('form button[type=submit]').click()
    return (await reply).status()
  }
  otherDevice.expectedConsoleErrors.push(failedWith(400))
  expect(await send('Too-Late-2026!')).toBe(400)
  await expect(reset.getByTestId('link-invalid')).toContainText('more than 60 minutes old')
  expectedConsoleErrors.push(failedWith(400))
  await page.goto(change)
  await expect(page.getByTestId('confirm-email-error')).toBeVisible()
  expect(address()).toBe(email)
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(email)
  await expect(page.getByTestId('account-email-pending')).toHaveCount(0)
  await expect(page.getByTestId('account-change-email')).toBeEnabled()
  await reset.getByRole('link', { name: 'Request a new link' }).click()
  const next = await request()
  expect(next).not.toBe(first)
  await reset.goto(next)
  await expect(reset.getByTestId('link-email')).toContainText(email)
  const password = 'Current-Reader-2026!'
  expect(await send(password)).toBe(200)
  await expect(reset).toHaveURL('/auth?reset=done')
  await submitSignIn(reset, { email, password })
  await expect(reset.getByTestId('home-next')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await signIn(page, { ...learner, password }, '/student/account')
  await expect(page.locator('#account-email')).toHaveValue(email)
  expect(address()).toBe(email)
  expect(
    fixtureSql(`SELECT COUNT(*) FROM password_reset_tokens WHERE user_id=${owner} AND used_at IS NULL`).trim(),
  ).toBe('0')
})
