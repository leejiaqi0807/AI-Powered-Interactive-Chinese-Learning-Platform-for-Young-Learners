import type { SupportRequestCreated } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { CONNECTION_RESET, deliverTwice, expect, signIn, signOut, test } from './support'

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
  otherDevice,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const email = 'lost.receipt@example.test'
  const subject = 'Please help me find the starting level for a beginner.'
  const message = `\uFE0F\n${subject}\nI have never studied Mandarin.`
  await page.goto('/help#contact')
  await expect(page.getByText(/Email replies are paused/)).toBeVisible()
  const sent = page.getByTestId('help-sent')
  const submit = page.getByTestId('help-send')
  const deliveries = await deliverTwice<SupportRequestCreated>(page, '**/api/v1/public/support')
  await page.locator('#help-email').fill(email)
  await page.locator('#help-message').fill(message)
  await submit.click()
  await expect(page.locator('#help-send-error')).toBeVisible()
  await expect(page.locator('#help-message')).toHaveValue(message)
  await submit.click()
  await expect(sent).toContainText(email)
  await expect(sent).not.toContainText('within 2 working days')
  expect(deliveries).toHaveLength(2)
  expect(deliveries[1]).toEqual(deliveries[0])
  const reference = '#' + deliveries[0]?.result.number
  await expect(sent).toContainText(reference)
  await page.getByTestId('help-send-another').click()
  await expect(page.locator('#help-email')).toHaveValue(email)
  await expect(page.locator('#help-message')).toHaveValue('')
  await expect(page.locator('#help-message')).toBeFocused()

  // The first line contains only a variation selector. The queue uses the first visible line.
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/support')
  const search = admin.getByTestId('admin-support-search')
  await search.fill(reference)
  await search.press('Enter')
  const item = admin.getByTestId('admin-support-item')
  await expect(item).toHaveCount(1)
  await expect(item.locator('strong')).toHaveText(subject)
  await expect(admin.getByTestId('admin-support-detail')).toContainText('I have never studied Mandarin.')
})
