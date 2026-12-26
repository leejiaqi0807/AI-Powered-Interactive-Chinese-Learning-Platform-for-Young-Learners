import { E2E_ACCOUNTS } from './accounts'
import { signInAmira } from './studentSupport'
import { CONNECTION_RESET, expect, requiredAttribute, signIn, test } from './support'

test('visitors and learners can leave denied and missing pages, an unavailable AI feature and a failed lesson', async ({
  page,
  expectedConsoleErrors,
}) => {
  await page.goto('/unauthorized')
  await page.getByTestId('system-home').click()
  await expect(page).toHaveURL('/')
  await page.goto('/unauthorized')
  await page.getByTestId('system-sign-in').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await page.goto('/reset-password')
  await page.locator('.auth-panel-top a[href="/auth"]').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await signInAmira(page)
  for (const path of ['/admin/dashboard', '/student/classes/0']) {
    await page.goto(path)
    await page.getByTestId('system-home').click()
    await expect(page).toHaveURL('/student/home')
  }
  await page.goto('/student/ai/ask')
  await page.getByTestId('ai-blocked').getByRole('link').click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/students/classes/lessons/1', (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto('/student/classes/1/lessons/1')
  await page.locator('main a[href="/student/classes/1"]').click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
})

test('cancelling course creation, unit rename and lesson publication leaves live content untouched', async ({
  page,
}) => {
  const root = '/admin/content/classes'
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  await page.getByTestId('admin-classes-new').click()
  await page.getByTestId('new-class-dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('new-class-dialog')).toBeHidden()
  await page.goto(root + '/1')
  const unit = page.getByTestId('class-unit').first()
  const rename = unit.getByRole('button', { name: /^Rename / }).first()
  const old = await requiredAttribute(rename, 'aria-label')
  await rename.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Unsaved name')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(rename).toHaveAttribute('aria-label', old)
  await page.goto(root + '/1/lessons/1')
  const remove = page.locator('button[data-row-remove]')
  await expect(remove.first()).toBeVisible()
  const count = await remove.count()
  await remove.last().click()
  await expect(remove).toHaveCount(count - 1)
  await page.getByTestId('open-publish').click()
  await page.getByTestId('publish-dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(remove).toHaveCount(count - 1)
  await page.reload()
  await expect(remove).toHaveCount(count)
  await expect(page.getByTestId('discard-changes')).toBeHidden()
})
