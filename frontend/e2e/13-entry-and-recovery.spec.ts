import type { SupportRequestCreated } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { CONNECTION_RESET, expect, resultOf, signIn, signOut, test } from './support'

test('workspace and section shortcuts and old bookmarks open the intended destination', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.student)
  for (const [shortcut, target] of [
    ['/student', '/student/home'],
    ['/student/practice', '/student/practice/flashcards'],
    ['/student/practice/mistakes?source=LEARN', '/student/practice/revision?source=LEARN'],
    ['/student/ai', '/student/ai/talk'],
  ] as const) {
    await page.goto(shortcut)
    await expect(page).toHaveURL(target)
    await expect(page.getByTestId('system-copy')).toHaveCount(0)
  }
  await signOut(page, E2E_ACCOUNTS.student)
  await signIn(page, E2E_ACCOUNTS.admin)
  await page.goto('/admin')
  await expect(page).toHaveURL('/admin/dashboard')
})

test('a visitor recovers the same request number after losing the response while email is paused', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const email = 'lost.receipt@example.test'
  const message = 'Please help me find the starting level for a beginner.'
  await page.goto('/help#contact')
  await expect(page.getByText(/Email replies are paused/)).toBeVisible()
  const sent = page.getByTestId('help-sent')
  const submit = page.getByTestId('help-send')
  const numbers: number[] = []
  await page.route('**/api/v1/public/support', async (route) => {
    const response = await route.fetch()
    numbers.push((await resultOf<SupportRequestCreated>(response)).number)
    if (numbers.length === 1) await route.abort('connectionreset')
    else await route.fulfill({ response })
  })
  await page.locator('#help-email').fill(email)
  await page.locator('#help-message').fill(message)
  await submit.click()
  await expect(page.locator('#help-send-error')).toBeVisible()
  await expect(page.locator('#help-message')).toHaveValue(message)
  await submit.click()
  await expect(sent).toContainText(email)
  await expect(sent).not.toContainText('within 2 working days')
  expect(numbers).toHaveLength(2)
  expect(numbers[1]).toBe(numbers[0])
  await expect(sent).toContainText('#' + numbers[0])
  await page.getByTestId('help-send-another').click()
  await expect(page.locator('#help-email')).toHaveValue(email)
  await expect(page.locator('#help-message')).toHaveValue('')
  await expect(page.locator('#help-message')).toBeFocused()
})
