import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  signIn,
  signOut,
  submitSignIn,
  test,
} from './support'

test('keyboard navigation and brand links return to the correct home through sign-in and sign-out', async ({
  page,
}) => {
  await page.goto('/help')
  await page.locator('.skip-to-main').press('Enter')
  await expect(page.locator('main')).toBeFocused()
  await page.locator('.public-brand').click()
  await expect(page).toHaveURL('/')
  await page.locator('.public-sign-in').click()
  const signIn = page.getByRole('tab', { name: 'Sign in' })
  const register = page.getByRole('tab', { name: 'Create account' })
  for (const [from, key, to, form] of [
    [signIn, 'ArrowRight', register, 'register-submit'],
    [register, 'ArrowLeft', signIn, 'login-submit'],
    [signIn, 'End', register, 'register-submit'],
    [register, 'Home', signIn, 'login-submit'],
  ] as const) {
    await from.press(key)
    await expect(to).toBeFocused()
    await expect(to).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId(form)).toBeVisible()
  }
  await page.locator('.auth-side .brand').click()
  await expect(page).toHaveURL('/')
  for (const [account, home, other] of [
    [E2E_ACCOUNTS.student, '/student/home', '/admin/users'],
    [E2E_ACCOUNTS.admin, '/admin/dashboard', '/student/progress'],
  ] as const) {
    await page.locator('.public-sign-in').click()
    await submitSignIn(page, account)
    await expect(page).toHaveURL(home)
    await page.getByTestId('topbar-notifications').click()
    await expect(page).toHaveURL(/\/notifications$/)
    await page.locator('.sidebar-brand').click()
    await expect(page).toHaveURL(home)
    await page.goto(other)
    await expect(page.getByTestId('system-switch-account')).toBeVisible()
    await page.locator('.system-top .brand').click()
    await expect(page).toHaveURL(home)
    await signOut(page, account)
    await expect(page).toHaveURL('/')
  }
})

test('a learner can reopen a support request from history, recover a failed refresh and confirm closure', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Request Owner', 'history-return')
  await postponeSetup(page)
  await page.locator('.sidebar a[href="/student/support"]').click()
  const subject = 'Pinyin keyboard in the classroom'
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('How do I type the character for tea?')
  await page.getByTestId('ticket-send').click()
  const title = page.getByTestId('ticket-title')
  await expect(title).toContainText(subject)
  const address = page.url()
  const number = new URL(address).searchParams.get('request')
  expect(number).toMatch(/^\d+$/)
  await page.getByTestId('new-ticket').click()
  await expect(page.locator('#ticket-subject')).toHaveValue('')
  await page.locator('.support-link').filter({ hasText: subject }).click()
  await expect(page).toHaveURL(address)
  const messages = page.locator('.support-messages li')
  await expect(messages).toHaveCount(1)
  const refresh = page.locator('.support-refresh')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/users/me/support/' + number)
  await refresh.click()
  const retry = page.locator('.support-panel').last().getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  await expect(messages).toContainText('character for tea')
  await retry.click()
  await expect(retry).toBeHidden()
  await expect(title).toContainText(subject)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  await page.reload()
  await expect(title).toContainText(subject)
  await expect(messages).toHaveCount(1)
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
  const owner = userId(learner.email)
  expect(
    fixtureSql(
      `SELECT request_number, request_status, closed_by FROM support_requests WHERE requester_user_id=${owner}`,
    ).trim(),
  ).toBe(`${number}\tSOLVED\tREQUESTER`)

  // Digits can be both the number of the solved request and part of an open request's subject.
  const followUp = 'Another keyboard question about request ' + number
  await page.getByTestId('new-ticket').click()
  await page.locator('#ticket-subject').fill(followUp)
  await page.locator('#ticket-body').fill('I have figured out the keyboard. Please close this too.')
  await page.getByTestId('ticket-send').click()
  await expect(title).toContainText(followUp)
  const staff = otherDevice.page
  await signIn(staff, E2E_ACCOUNTS.admin, '/admin/support')
  const search = staff.getByTestId('admin-support-search')
  const items = staff.getByTestId('admin-support-item')
  const detail = staff.getByTestId('admin-support-detail')
  await search.fill(String(number))
  await search.press('Enter')
  await expect(items.filter({ hasText: followUp })).toBeVisible()
  await staff.getByTestId('admin-support-tab-solved').click()
  await items.filter({ hasText: subject }).click()
  await expect(detail).toContainText(subject)
  await expect(staff.getByTestId('admin-support-reopen')).toBeVisible()
  await staff.getByTestId('admin-support-tab-open').click()
  await items.filter({ hasText: followUp }).click()
  await expect(detail).toContainText(followUp)
  await search.fill('#' + number)
  await search.press('Enter')
  await expect(staff.getByTestId('admin-support-tab-solved')).toHaveAttribute('aria-pressed', 'true')
  await expect(items).toHaveCount(1)
  await expect(detail).toContainText(subject)
  await search.fill(followUp)
  await search.press('Enter')
  await expect(detail).toContainText(followUp)
  await staff.getByTestId('admin-support-solve').click()
  await expect(staff.getByTestId('admin-support-reopen')).toBeVisible()
  await page.getByTestId('topbar-notifications').click()
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'Support request closed' })
    .getByTestId('notification-open')
    .click()
  await expect(title).toContainText(followUp)
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  expect(
    fixtureSql(`SELECT closed_by FROM support_requests WHERE requester_user_id=${owner} ORDER BY id`)
      .trim()
      .split(/\s+/),
  ).toEqual(['REQUESTER', 'SUPPORT'])
})
