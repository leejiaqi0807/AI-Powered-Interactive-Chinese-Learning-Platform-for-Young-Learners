import type { Page } from '@playwright/test'

import { NEW_STUDENT_PASSWORD } from './accounts'
import { CONFLICT, CONNECTION_RESET, expect, registerStudent, submitSignIn, test } from './support'

test.use({ actionTimeout: 9000 })

async function refuseConfirmation(page: Page, message: string) {
  await page.route(
    '**/api/v1/students/plan/confirm?*',
    (route) => route.fulfill({ status: 409, json: { success: false, data: null, message, fieldErrors: {} } }),
    { times: 1 },
  )
  await page.getByTestId('setup-primary').click()
  await expect(page.getByTestId('plan-start-error')).toBeVisible()
}

test('custom goals survive calendar cancellation, build retries and an expired draft before path activation', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(
    CONNECTION_RESET,
    CONFLICT,
    /^Failed to load resource: the server responded with a status of 400\b/,
  )
  await registerStudent(page, 'Practice With Family', 'goals')
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="OTHER"]').click()
  const reason = page.locator('input[id$="-reason-text"]')
  await reason.fill('    ')
  await expect(next).toBeDisabled()
  await reason.fill('Read to my grandparents')
  await next.click()
  const goal = page.locator('textarea[id$="-own-words"]')
  await goal.fill('Read a short story together')
  await next.click()
  const field = page.getByTestId('date-field')
  await field.click()
  const calendar = page.getByRole('dialog', { name: 'Pick your target date' })
  const months = calendar.getByRole('region')
  const start = await months.first().innerText()
  await page.getByTestId('calendar-later').click()
  await expect.poll(() => months.first().innerText()).not.toBe(start)
  await page.getByTestId('calendar-earlier').click()
  await expect.poll(() => months.first().innerText()).toBe(start)
  await calendar.getByRole('button', { name: 'Cancel' }).click()
  await expect(next).toBeDisabled()
  await field.click()
  await page.getByTestId('calendar-no-date').click()
  await expect(next).toBeEnabled()
  await field.click()
  await months
    .last()
    .getByRole('button', { name: /^\w+ 15 \w+ \d{4}$/ })
    .click()
  await page.getByTestId('calendar-use').click()
  await next.click()
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  const daily = '**/api/v1/students/daily-goal'
  await page.context().route(daily, (route) => route.abort('connectionreset'))
  const buildUrl = '**/api/v1/students/plan'
  await page.route(
    buildUrl,
    (route) =>
      route.fulfill({
        status: 400,
        json: { success: false, message: 'Please check your goal date.', fieldErrors: {} },
      }),
    { times: 1 },
  )
  await next.click()
  await page.getByTestId('setup-edit-pace').click()
  await expect(field).toContainText('15')
  await next.click()
  await next.click()
  await page.route(buildUrl, (route) => route.abort('connectionreset'), { times: 1 })
  await next.click()
  const retry = page.getByRole('button', { name: 'Try again', exact: true })
  await expect(retry).toBeVisible()
  await retry.locator('..').locator('button').first().click()
  await page.route(buildUrl, (route) => route.abort('connectionreset'), { times: 1 })
  await next.click()
  await retry.click()
  const result = page.getByTestId('plan-result')
  await expect(result).toBeVisible()
  const retryDaily = page.locator('.plan-daily-goal .field-error button')
  await expect(retryDaily).toBeVisible()
  await page.context().unroute(daily)
  await retryDaily.click()
  await expect(page.getByTestId('plan-daily-goal-lessons')).toBeVisible()
  const edit = page.getByTestId('setup-secondary')
  await edit.click()
  const dialog = page.getByTestId('edit-goal-dialog')
  await expect(goal).toHaveValue('Read a short story together')
  await goal.fill('Do not keep this change')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await edit.click()
  await expect(goal).toHaveValue('Read a short story together')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await next.click()
  await refuseConfirmation(page, 'This plan was built more than a day ago. Build it again.')
  await page.getByTestId('setup-build-again').click()
  await expect(result).toBeVisible()
  await next.click()
  await refuseConfirmation(page, "This plan's goal date has passed. Build it again.")
  await page.getByTestId('setup-pick-new-date').click()
  const save = page.getByTestId('save-rebuild')
  await expect(save).toBeDisabled()
  await page.getByTestId('date-none').click()
  await goal.fill('Read the news with my grandparents')
  await save.click()
  await expect(result).toBeVisible()
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.goto('/student/progress/plan')
  await expect(page.getByTestId('update-goal')).toBeVisible()
  await page.getByTestId('update-goal').click()
  await expect(goal).toHaveValue('Read the news with my grandparents')
})

test('registration, password change and account closure remain recoverable when receipts are lost', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const recorded: string[] = []
  async function interrupt(path: string) {
    await page.route(
      '**/api/v1/' + path,
      async (route) => {
        const response = await route.fetch()
        expect(response.ok()).toBe(true)
        recorded.push(path)
        await route.abort('connectionreset')
      },
      { times: 1 },
    )
  }
  const name = 'Account recovery learner'
  await interrupt('auth/register/student')
  const email = await registerStudent(page, name, 'account-receipt')
  await page.getByTestId('register-error').getByRole('button').click()
  await expect(page.locator('#login-email')).toHaveValue(email)
  await expect(page.locator('#login-password')).toHaveValue('')
  await submitSignIn(page, { email, password: NEW_STUDENT_PASSWORD })
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/account')
  const password = 'Recovered-Account-2026!'
  await page.locator('#account-currentPassword').fill(NEW_STUDENT_PASSWORD)
  await page.locator('#account-newPassword').fill(password)
  await page.locator('#account-confirmPassword').fill(password)
  await interrupt('users/me/password')
  await page.getByTestId('account-change-password').click()
  await page.getByTestId('account-password-signin').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await submitSignIn(page, { email, password })
  await expect(page).toHaveURL(/\/student\//)
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(email)
  await page.getByTestId('account-delete').click()
  await page.locator('#account-delete-confirm').fill(email)
  await interrupt('users/me/delete')
  await page.getByTestId('account-delete-confirm').click()
  await page.getByTestId('account-delete-signin').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await page.goto('/student/account')
  await expect(page).toHaveURL(/\/auth\?redirect=/)
  expect(recorded).toEqual(['auth/register/student', 'users/me/password', 'users/me/delete'])
})
