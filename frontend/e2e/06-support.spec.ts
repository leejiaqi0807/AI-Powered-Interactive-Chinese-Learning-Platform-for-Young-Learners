import { E2E_ACCOUNTS } from './accounts'
import { AMIRA, signInAmira } from './studentSupport'
import {
  CONNECTION_RESET,
  expect,
  expectLeaveStep,
  registerStudent,
  sidebar,
  resetNextRequest,
  signIn,
  signOut,
  test,
} from './support'

test('a visitor can keep an unfinished support message or discard it to sign in', async ({ page }) => {
  await page.goto('/help#contact')
  const message = page.locator('#help-message')
  await message.fill('I cannot play my first lesson.')
  const topic = page.locator('#help-topic')
  await topic.selectOption('CLASSES')
  const signInLink = page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })
  await signInLink.click()
  const dialog = await expectLeaveStep(page, 'Leave without saving?', 'Leave without saving', 'Keep editing')
  await dialog.getByTestId('confirm-dialog-cancel').click()
  await expect(message).toHaveValue('I cannot play my first lesson.')
  await expect(topic).toHaveValue('CLASSES')
  await signInLink.click()
  await dialog.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL(/\/auth$/)
})

test('keyboard focus on the screenshot picker is visible in normal and forced colors', async ({ page }) => {
  await signInAmira(page, '/student/support')
  const picker = page.locator('.file-field')
  const unfocused = await picker.evaluate((node) => node.ownerDocument.defaultView!.getComputedStyle(node).boxShadow)

  await page.locator('#ticket-body').press('Tab')
  await expect(page.locator('#ticket-file')).toBeFocused()
  // The input is visually hidden. Its label must show focus, even in the minified production stylesheet.
  await expect(picker).not.toHaveCSS('box-shadow', unfocused)
  await page.emulateMedia({ forcedColors: 'active' })
  await expect(picker).toHaveCSS('outline-style', 'solid')
})

test('a learner and support exchange messages in the same ticket with email turned off', async ({
  page,
  expectedConsoleErrors,
}) => {
  const subject = 'Help with a typing exercise'
  await signInAmira(page, '/student/support')
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('How do I enter the third tone?')
  await page.locator('#ticket-file').setInputFiles({
    name: 'typing.png',
    mimeType: 'image/png',
    buffer: await page.locator('#ticket-body').screenshot(),
  })
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  const leave = await expectLeaveStep(page, 'Leave without saving?', 'Leave without saving', 'Keep editing')
  await leave.getByTestId('confirm-dialog-cancel').click()
  await expect(page.locator('#ticket-file')).toHaveValue(/typing\.png$/)
  await expect(page.locator('#ticket-body')).toHaveValue('How do I enter the third tone?')
  await page.getByTestId('ticket-send').click()
  const title = page.getByTestId('ticket-title')
  await expect(title).toContainText(subject)
  const number = new URL(page.url()).searchParams.get('request')
  expect(number).toMatch(/^\d+$/)
  await expect(page.locator('.support-messages')).toContainText('third tone')
  await signOut(page, AMIRA)

  await signIn(page, E2E_ACCOUNTS.admin, '/admin/notifications')
  const notification = page.getByTestId('notification-item').filter({ hasText: '#' + number })
  await notification.first().getByTestId('notification-open').click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(subject)
  const attachment = page.waitForEvent('popup')
  await detail.getByRole('button', { name: /screenshot\.png/ }).click()
  const image = await attachment
  await expect(image.locator('img')).toBeVisible()
  await expect.poll(() => image.locator('img').evaluate((element) => element.naturalWidth)).toBeGreaterThan(0)
  await image.close()
  await detail.getByTestId('admin-support-reply').fill('Use the tone marks above the keyboard.')
  await sidebar(page).getByRole('link', { name: 'Audit log' }).click()
  const warning = await expectLeaveStep(page, 'Leave without saving?', 'Leave without saving', 'Keep editing')
  await warning.getByTestId('confirm-dialog-cancel').click()
  await expect(detail.getByTestId('admin-support-reply')).toHaveValue('Use the tone marks above the keyboard.')
  await detail.getByTestId('admin-support-send').click()
  await expect(detail).toContainText('Delivered in Support')
  await signOut(page, E2E_ACCOUNTS.admin)

  await signInAmira(page, '/student/notifications')
  await notification.getByTestId('notification-open').click()
  await expect(title).toContainText(subject)
  await expect(page.locator('.support-messages')).toContainText('tone marks')
  await page.locator('#ticket-body').fill('Can I also use numbers?')
  await page.locator('#ticket-file').setInputFiles({
    name: 'keyboard.png',
    mimeType: 'image/png',
    buffer: await page.locator('#ticket-body').screenshot(),
  })
  await page.getByTestId('ticket-send').click()
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  // While the request waits, the learner can add to it.
  await expect(page.locator('#ticket-body')).toHaveValue('')
  await expect(page.getByTestId('ticket-send')).toBeVisible()
  await page.reload()
  await expect(page.locator('.support-messages')).toContainText('use numbers')
  await expect(page.locator('.support-panel').last()).toContainText('Waiting for a reply')
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.locator('.support-panel').last()).toContainText('Waiting for a reply')
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  await page.reload()
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
  await expect(page.getByTestId('ticket-screenshot')).toHaveCount(2)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/users/me/support/*/attachments/*')
  await page.getByTestId('ticket-screenshot').last().click()
  const failure = page.locator('.support-messages [role=alert]')
  await expect(failure).toBeVisible()
  await expect(page.locator('.support-messages li').last()).toContainText(await failure.innerText())
  const preview = page.waitForEvent('popup')
  await page.getByTestId('ticket-screenshot').last().click()
  const screenshot = await preview
  await expect(screenshot.locator('img')).toBeVisible()
  await expect(failure).toBeHidden()
  await screenshot.close()
  expect(await page.locator('html').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('an administrator finds a request by its sender, and the learner is told when it is closed without a reply', async ({
  page,
}) => {
  const subject = 'Please ignore my last message'
  const learner = await registerStudent(page, 'Closed Request', 'support-search')
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('I found the answer myself.')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  await signOut(page, learner)

  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  const search = page.getByTestId('admin-support-search')
  const items = page.getByTestId('admin-support-item')
  await search.fill('nobody-has-this-address@example.test')
  await search.press('Enter')
  await expect(items).toHaveCount(0)
  await search.fill(learner.email)
  await search.press('Enter')
  await expect(items).toHaveCount(1)
  await page.reload()
  await expect(search).toHaveValue(learner.email)
  await expect(items).toHaveCount(1)
  await expect(items).toContainText(subject)
  await items.click()
  await page.getByTestId('admin-support-solve').click()
  await expect(page.getByTestId('admin-support-reopen')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)

  await signIn(page, learner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'Support request closed' })
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
})

test('an AI review notification opens its answer, including when the provider is offline', async ({ page }) => {
  await signInAmira(page, '/student/notifications')
  const notification = page.getByTestId('notification-item').filter({ hasText: 'An admin replied to your AI report' })
  await notification.first().getByTestId('notification-open').click()
  await expect(page).toHaveURL(/\/student\/ai\/ask\?report=\d+$/)
  const reports = page.getByTestId('ai-my-reports')
  await expect(reports).toContainText('Thanks — the answer was too short. SparkBot now explains both.')
  await expect(reports.locator('.ai-report-item')).toHaveCount(1)
  await reports.getByRole('link', { name: 'All reports' }).click()
  await expect(reports).toContainText('How do I introduce myself in Mandarin?')
})
