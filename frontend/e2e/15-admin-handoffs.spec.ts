import type { Locator } from '@playwright/test'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { expect, registerStudent, requiredAttribute, signIn, signOut, submitSignIn, test } from './support'

test('an administrator can follow a learner request through Users and Audit log, then reactivate the correct account', async ({
  page,
  expectedConsoleErrors,
}) => {
  const name = 'Support Visitor'
  const email = await registerStudent(page, name, 'followup')
  const learner = { name, email, password: NEW_STUDENT_PASSWORD }
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/support')
  const subject = 'I need help with my study plan'
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Where can I choose a new goal?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  await page.getByTestId('new-ticket').click()
  await expect(page.locator('#ticket-subject')).toHaveValue('')
  await page.locator('.support-heading button').click()
  await page.locator('.support-tickets a').filter({ hasText: subject }).click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/dashboard')
  const queue = page.getByTestId('admin-home-queue-support')
  // The dashboard deliberately previews the two oldest open requests.
  const oldest = queue.locator('.admin-home-row').first()
  const waiting = await oldest.locator('.admin-home-row-title').innerText()
  await oldest.click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(waiting)
  await page.goBack()
  await queue.locator('a.admin-link-action').click()
  await page.getByTestId('admin-support-item').filter({ hasText: subject }).click()
  await expect(detail).toContainText(subject)
  await detail.locator('a[href^="/admin/users"]').click()
  const selected = page.getByTestId('admin-users-detail')
  await expect(selected).toContainText(email)
  const userId = new URL(page.url()).searchParams.get('user')
  expect(userId).toMatch(/^\d+$/)
  await page.getByTestId('admin-users-deactivate').click()
  const reason = 'Verify support account ownership'
  await page.getByTestId('admin-users-reason').fill(reason)
  await page.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(page.getByTestId('admin-users-deactivation')).toContainText(reason)
  await page.locator('a.admin-home-row[href*="entry="]').first().click()
  await expect(page.getByTestId('admin-audit-reason')).toHaveText(reason)
  await page.getByTestId('admin-audit-open-target').click()
  await expect(selected).toContainText(email)
  expect(new URL(page.url()).searchParams.get('user')).toBe(userId)
  await signOut(page, E2E_ACCOUNTS.admin)
  await page.goto('/auth')
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 403\b/)
  await submitSignIn(page, learner)
  await page.getByTestId('auth-deactivated-contact').click()
  await expect(page).toHaveURL('/help#contact')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await page.getByTestId('admin-users-role').selectOption('STUDENT')
  await page.getByTestId('admin-users-account').selectOption('DEACTIVATED')
  const search = page.getByTestId('admin-users-search')
  await search.fill(email)
  await search.press('Enter')
  await page.getByRole('button', { name: 'Open ' + name }).click()
  await expect(selected).toContainText(email)
  await page.getByTestId('admin-users-reactivate').click()
  await expect(page.getByRole('button', { name: 'Open ' + name })).toHaveCount(0)
  await page.getByTestId('admin-users-account').selectOption('ACTIVE')
  await expect(page.getByRole('button', { name: 'Open ' + name })).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/support')
  await expect(page.locator('.support-tickets')).toContainText(subject)
})

test('the class library applies combined filters and connects the lesson preview, editor and parent class', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  const search = page.locator('.admin-filters input[type=search]')
  await page.getByTestId('admin-classes-type').selectOption('LESSON')
  await page.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  await search.fill('No such lesson abcdef')
  await search.press('Enter')
  await page.getByTestId('admin-classes-clear').click()
  await expect(search).toHaveValue('')
  await expect(page.getByTestId('admin-classes-type')).toHaveValue('')
  await expect(page.getByTestId('admin-classes-status')).toHaveValue('')
  await page.getByTestId('admin-classes-type').selectOption('LESSON')
  await page.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  await search.fill('Meeting Classmates')
  const row = page.getByTestId('admin-classes-row').filter({ hasText: 'Meeting Classmates' })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Published')
  await row.locator('a').click()
  const lesson = '/admin/content/classes/1/lessons/1'
  await expect(page).toHaveURL(lesson)
  await page.locator('main a[href="/admin/content/classes/1"]').first().click()
  await page.getByTestId('class-lesson').first().locator('a').first().click()
  await expect(page).toHaveURL(lesson)
  await page
    .locator('main a[href="' + lesson + '/preview"]')
    .first()
    .click()
  await expect(page).toHaveURL(lesson + '/preview')
  await expect(page.getByRole('button', { name: 'Start quiz', exact: true })).toBeDisabled()
  await page
    .locator('main a[href="' + lesson + '"]')
    .last()
    .click()
  await expect(page.locator('#lesson-title')).toHaveValue(/Meeting Classmates/)
})

test('dashboard, analytics and AI settings shortcuts preserve their filter destinations', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/dashboard')
  const all = page.locator('[data-testid^="admin-home-queue-"] > a.admin-link-action')
  await expect(all).toHaveCount(3)
  async function checkLinks(group: Locator) {
    for (const link of await group.all()) {
      const target = new URL(await requiredAttribute(link, 'href'), page.url())
      await link.click()
      // A queue can select a record automatically. Its URL must retain all filters from the original link.
      await expect(page).toHaveURL(
        (url) =>
          target.pathname === url.pathname &&
          [...target.searchParams].every(([name, value]) => url.searchParams.get(name) === value),
      )
      await expect(page.locator('main h1').first()).toBeAttached()
      await page.goBack()
    }
  }
  await checkLinks(all)
  await page.goto('/admin/analytics')
  const panels = page.locator('main .section-header a.admin-link-action')
  await expect(panels.first()).toBeVisible()
  await checkLinks(panels)
  await page.goto('/admin/ai/providers')
  await page.getByTestId('ai-providers-audit-link').click()
  const search = page.getByTestId('admin-audit-search')
  await expect(search).toHaveValue('ADMIN_AI_PROVIDER')
  await search.fill('x_invalid_event_123')
  await search.press('Enter')
  await page.getByTestId('admin-audit-clear').click()
  await expect(search).toHaveValue('')
  await page.getByTestId('admin-audit-row').first().locator('button').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto('/admin/ai/settings')
  await page.locator('a[href*="action=ADMIN_PLATFORM_SETTINGS_UPDATED"]').click()
  await expect(page.getByTestId('admin-audit-action')).toHaveValue('ADMIN_PLATFORM_SETTINGS_UPDATED')
})
