import { chromium, type Page } from '@playwright/test'

import { E2E_ACCOUNTS, E2E_FRONTEND_URL } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  observeAudit,
  postponeSetup,
  registerStudent,
  sidebar,
  resetNextRequest,
  signIn,
  signOut,
  submitSignIn,
  switchLanguage,
  test,
} from './support'

async function accountHome(page: Page, label: string) {
  const learner = await registerStudent(page, 'Learner ' + label, label)
  await postponeSetup(page)
  return learner
}

test('registration recovers from a duplicate address and enforces character and UTF-8 byte boundaries', async ({
  page,
  expectedConsoleErrors,
}) => {
  const name = '林'.repeat(120)
  const user = { ...newStudent(name, 'boundaries'), password: '学'.repeat(24) }
  await page.goto('/')
  await page.getByRole('banner').getByRole('link', { name: 'Create account' }).click()
  const address = page.locator('#register-email')
  const password = page.locator('#register-password')
  const confirm = page.locator('#register-confirm-password')
  const send = page.getByTestId('register-submit')
  await page.locator('#register-full-name').fill(name + '林')
  await expect(page.locator('#register-full-name')).toHaveValue(name)
  await address.fill(E2E_ACCOUNTS.student.email.toUpperCase())
  for (const [invalid, error] of [
    ['1234567', 'at least 8 characters'],
    ['😀💧🐏🍍', 'at least 8 characters'],
    ['abc123𠮷', 'at least 8 characters'],
    [user.password + 'a', '72 bytes'],
  ] as const) {
    await password.fill(invalid)
    await password.press('Tab')
    await expect(page.locator('#register-password-error')).toContainText(error)
    await expect(send).toBeDisabled()
  }
  await password.fill(user.password)
  await confirm.fill(user.password)
  await page.getByTestId('register-consent').check()
  expectedConsoleErrors.push(failedWith(400))
  await send.click()
  await expect(page.locator('#register-email-error')).toContainText('already registered')
  await expect(send).toBeDisabled()
  await address.fill('  ' + user.email.toUpperCase() + '  ')
  await send.click()
  await expect(page).toHaveURL('/student/setup')
  expect(
    fixtureSql(`SELECT CHAR_LENGTH(display_name),preferred_language,COUNT(r.id),MIN(r.name)
    FROM users u JOIN user_roles ur ON u.id=ur.user_id JOIN roles r ON r.id=ur.role_id
    WHERE u.email='${user.email}' GROUP BY u.id`).trim(),
  ).toBe('120\ten\t1\tSTUDENT')
  await page.goto('/student/account')
  await expect(page.locator('#account-name')).toHaveValue(name)
  await expect(page.locator('#account-email')).toHaveValue(user.email)
  await page.getByTestId('account-sign-out').click()
  await expect(page).toHaveURL('/')
  await signIn(page, user, '/student/account')
  await expect(page.locator('#account-name')).toHaveValue(name)
})

test('a real browser restart remembers only the selected session and sign out clears it across tabs', async ({
  page,
}, info) => {
  const learner = await accountHome(page, 'persist')
  const directory = info.outputPath('disposable-profile')
  const restart = async () => {
    const device = await chromium.launchPersistentContext(directory, {
      baseURL: E2E_FRONTEND_URL,
      headless: true,
      ...(process.env.E2E_DESKTOP_EDGE === '1' ? { channel: 'msedge' } : {}),
    })
    await observeAudit(device)
    return device
  }
  const path = '/student/account'
  for (const keep of [false, true]) {
    const device = await restart()
    try {
      const first = await device.newPage()
      await first.goto(path)
      await expect(first.getByTestId('login-submit')).toBeVisible()
      await first.getByTestId('keep-signed-in').setChecked(keep)
      await submitSignIn(first, learner)
      await expect(first.locator('#account-email')).toHaveValue(learner.email)
      const cookie = (await device.cookies()).find((c) => c.httpOnly && c.name === 'mandarin_spark_refresh')
      expect(cookie?.sameSite).toBe('Strict')
      if (keep) {
        const ttl = (cookie?.expires ?? 0) - Date.now() / 1000
        expect(ttl).toBeGreaterThan(6 * 86400)
        expect(ttl).toBeLessThanOrEqual(7 * 86400 + 2)
      } else expect(cookie?.expires).toBe(-1)
    } finally {
      await device.close()
    }
  }
  const remembered = await restart()
  try {
    const resumed = await remembered.newPage()
    await resumed.goto(path)
    await expect(resumed.locator('#account-email')).toHaveValue(learner.email)
    const otherTab = await remembered.newPage()
    await otherTab.goto('/student/progress')
    await expect(sidebar(otherTab)).toBeVisible()
    await resumed.getByTestId('account-sign-out').click()
    await expect(resumed).toHaveURL('/')
    await expect(sidebar(otherTab)).toHaveCount(0)
    await otherTab.reload()
    await expect(otherTab.locator('#login-email')).toHaveValue('')
  } finally {
    await remembered.close()
  }
  const signedOut = await restart()
  try {
    const reopened = await signedOut.newPage()
    await reopened.goto(path)
    await expect(reopened.getByTestId('login-submit')).toBeVisible()
    await expect(reopened.locator('#account-email')).toHaveCount(0)
  } finally {
    await signedOut.close()
  }
  // A different device still has its own login and can read the profile.
  await page.goto(path)
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
  await signOut(page, learner)
})

test('password correction keeps the current device and expires the other device with its original return path', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await accountHome(page, 'credential')
  const other = otherDevice.page
  await signIn(other, learner, '/student/progress')
  await page.goto('/student/account')
  const current = page.locator('#account-currentPassword')
  const next = page.locator('#account-newPassword')
  const repeat = page.locator('#account-confirmPassword')
  const change = page.getByTestId('account-change-password')
  await current.fill(learner.password)
  for (const invalid of ['1234567', 'abc123𠮷', learner.password, '文'.repeat(25)]) {
    await next.fill(invalid)
    await repeat.fill(invalid)
    await change.click()
    await expect(next).toBeFocused()
    await expect(page.locator('#account-newPassword-error')).toBeVisible()
  }
  const password = '文'.repeat(7) + '𠮷'
  await next.fill(password)
  await change.click()
  await expect(repeat).toBeFocused()
  await expect(page.locator('#account-confirmPassword-error')).toBeVisible()
  await repeat.fill(password)
  expectedConsoleErrors.push(failedWith(400))
  await current.fill('Wrong old password')
  await change.click()
  await expect(page.locator('#account-currentPassword-error')).toBeVisible()
  await expect(change).toBeDisabled()
  await current.fill(learner.password)
  await change.click()
  await expect(page.getByText('Password changed.', { exact: true })).toBeVisible()
  await expect(current).toHaveValue('')
  await expect(next).toHaveValue('')
  await expect(repeat).toHaveValue('')
  await page.reload()
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
  await sidebar(other).getByRole('link', { name: 'Learn', exact: true }).click()
  await expect(other.getByTestId('auth-notice')).toContainText('session ended')
  await expect(other).toHaveURL((url) => url.searchParams.get('redirect') === '/student/learn')
  await submitSignIn(other, learner)
  await expect(other.getByTestId('auth-error')).toContainText('incorrect')
  await submitSignIn(other, { ...learner, password })
  await expect(other).toHaveURL('/student/learn')
  await expect(other.getByRole('link', { name: 'Account: ' + learner.name })).toBeVisible()
  await signOut(other, learner)
  await page.reload()
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
})

test('a disabled learner can ask for help, then re-enter through the original class after reactivation', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await accountHome(page, 'reactivation')
  const staff = otherDevice.page
  await signIn(staff, E2E_ACCOUNTS.admin, '/admin/users')
  const id = userId(learner.email)
  const active = () => Number(fixtureSql(`SELECT active+0 FROM users WHERE id=${id}`))
  otherDevice.expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(staff, '**/admin/users/' + id)
  await staff.goto('/admin/users?user=' + id)
  await staff
    .locator('.admin-detail-slot')
    .getByRole('button', { name: /try again|retry/i })
    .click({ timeout: 30_000 })
  await expect(staff.getByTestId('admin-users-detail')).toContainText(learner.email)
  await staff.getByTestId('admin-users-deactivate').click()
  const reason = staff.getByTestId('admin-users-reason')
  await reason.fill('Review registration')
  await resetNextRequest(staff, /\/admin\/users\/\d+\/deactivate(?:\?|$)/)
  await staff.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(staff.getByRole('alertdialog').getByRole('alert')).toBeVisible({ timeout: 30_000 })
  await expect(reason).toHaveValue('Review registration')
  expect(active()).toBe(1)
  await staff.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(staff.getByTestId('admin-users-deactivation')).toContainText('Review registration')
  await page.goto('/student/classes/1')
  expectedConsoleErrors.push(failedWith(403))
  await submitSignIn(page, learner)
  await expect(page.getByTestId('auth-deactivated')).toBeVisible()
  await expect(page.getByTestId('login-submit')).toBeDisabled()
  await expect(page.locator('#login-password')).toHaveValue('')
  await page.getByTestId('auth-deactivated-contact').click()
  await expect(page).toHaveURL('/help#contact')
  await page.locator('#help-email').fill(learner.email)
  await page.locator('#help-message').fill('Please review this learner registration.')
  await page.getByRole('button', { name: 'Send message' }).click()
  const sent = page.getByTestId('help-sent')
  await expect(sent).toContainText('Request #')
  const number = (await sent.innerText()).match(/#\d+/)?.[0]
  if (!number) throw new Error('Missing help request number')
  await staff.goto('/admin/support')
  const findTicket = staff.getByTestId('admin-support-search')
  await findTicket.fill(learner.email)
  await findTicket.press('Enter')
  await expect(staff.getByTestId('admin-support-item')).toContainText(number)
  await expect(staff.getByTestId('admin-support-detail')).toContainText('Please review this learner registration.')
  const ticket = staff.url()
  await staff.goto('/admin/users')
  await staff.getByTestId('admin-users-search').fill(learner.email)
  await staff.getByRole('button', { name: 'Open ' + learner.name }).click()
  const reactivate = staff.getByTestId('admin-users-reactivate')
  await resetNextRequest(staff, /\/admin\/users\/\d+\/reactivate(?:\?|$)/)
  await reactivate.click()
  await expect(staff.getByTestId('admin-users-access-error')).toBeVisible({ timeout: 30_000 })
  expect(active()).toBe(0)
  await reactivate.click()
  await expect(staff.getByTestId('admin-users-deactivate')).toBeVisible()
  expect(active()).toBe(1)
  await staff.goto(ticket)
  await expect(staff.getByTestId('admin-support-detail')).toContainText(number)
  await staff.getByTestId('admin-support-solve').click()
  await expect(staff.getByTestId('admin-support-reopen')).toBeVisible()
  await page.goto('/student/classes/1')
  await submitSignIn(page, learner)
  await expect(page.getByTestId('join-class')).toBeVisible()
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(page.getByTestId('my-class-next')).toContainText('Meeting Classmates')
  await page.goto('/student/notifications')
  await expect(page.getByTestId('notification-item').filter({ hasText: /reactivat/i })).toBeVisible()
  await page.goto('/classes/1')
  await page.locator('.pub-class-actions a').click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
  await staff.goto('/classes/1')
  await staff.locator('.pub-class-actions a').click()
  await expect(staff).toHaveURL('/admin/content/classes/1')
})

test('a failed language save can be confirmed, and an offline settings page supports retry and sign out', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await accountHome(page, 'language')
  const profile = '**/api/v1/users/me/profile'
  const account = '**/api/v1/users/me/account'
  const lang = () => fixtureSql(`SELECT preferred_language FROM users WHERE email='${learner.email}'`).trim()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, profile)
  await switchLanguage(page, '中文')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByRole('alert').filter({ hasText: '账号偏好尚未确认' })).toBeVisible()
  expect(lang()).toBe('en')
  const saved = page.waitForResponse(profile)
  await switchLanguage(page, '中文')
  expect((await saved).ok()).toBe(true)
  await expect(page.locator('.language-notice')).toHaveCount(0)
  expect(lang()).toBe('zh-CN')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByTestId('home-next')).toBeVisible()
  // While the first request is in flight, the last choice must win, including after reloading.
  const waiting = Promise.withResolvers<void>()
  await page.route(
    profile,
    async (route) => {
      await waiting.promise
      await route.continue()
    },
    { times: 1 },
  )
  const first = page.waitForRequest(profile)
  await switchLanguage(page, 'BM')
  await first
  try {
    await switchLanguage(page, '中文')
    await switchLanguage(page, 'EN')
  } finally {
    waiting.resolve()
  }
  await expect.poll(lang).toBe('en')
  await expect(page.getByRole('link', { name: 'Account: ' + learner.name })).toBeVisible()
  for (const action of ['retry', 'logout']) {
    await page.route(account, (route) => route.abort('connectionreset'))
    await page.getByRole('link', { name: 'Account: ' + learner.name }).click()
    await expect(page.getByText('We couldn’t load your account settings')).toBeVisible()
    await expect(page.locator('#account-email')).toHaveCount(0)
    await page.unroute(account)
    if (action === 'retry') {
      await page.locator('main .btn-primary').click()
      await expect(page.locator('#account-email')).toHaveValue(learner.email)
      await page.locator('#account-email').focus()
      await expect(page.locator('#account-email')).toHaveAttribute('readonly', '')
      await page.locator('a.account-forgot').click()
      await expect(page).toHaveURL('/forgot-password')
      await expect(page.locator('#forgot-email')).toHaveValue(learner.email)
      await page.goto('/student/home')
    } else {
      await page.getByTestId('account-sign-out').click()
      await expect(page).toHaveURL('/')
      await page.goto('/student/account')
      await expect(page.getByTestId('login-submit')).toBeVisible()
      await submitSignIn(page, learner)
      await expect(page.locator('#account-email')).toHaveValue(learner.email)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    }
  }
})

test('partial profile saves keep the rejected field editable without repeating a successful write', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const learner = await accountHome(page, 'partial')
  const id = userId(learner.email)
  const stored = () =>
    fixtureSql(
      `SELECT u.display_name,p.daily_goal_xp FROM users u JOIN student_profiles p ON p.user_id=u.id WHERE u.id=${id}`,
    ).trim()
  const goalPath = '**/api/v1/students/daily-goal'
  const namePath = '**/api/v1/users/me/profile'
  const start = Number(stored().split('\t')[1])
  const a = start === 10 ? 20 : 10
  const b = 30
  const homeGoal = page.getByTestId('daily-goal-' + a)
  await expect(homeGoal).toHaveAttribute('aria-pressed', 'false')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, goalPath)
  await homeGoal.click()
  await expect(page.getByTestId('home-week').getByRole('alert')).toBeVisible({ timeout: 30_000 })
  expect(stored()).toBe(learner.name + '\t' + start)
  await expect(homeGoal).toHaveAttribute('aria-pressed', 'false')
  await homeGoal.click()
  await expect(homeGoal).toHaveAttribute('aria-pressed', 'true')
  expect(stored()).toBe(learner.name + '\t' + a)

  await page.goto('/student/account')
  const name = page.locator('#account-name')
  const save = page.getByTestId('account-save')
  const message = page.getByTestId('account-save-error')
  const choice = (value: number) => page.getByTestId('account-goal-' + value)
  await expect(choice(a)).toHaveAttribute('aria-pressed', 'true')
  await name.fill('    ')
  await name.press('Tab')
  await expect(page.locator('#account-name-error')).toBeVisible()
  await expect(save).toBeDisabled()
  const writes: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'PUT' && /\/(?:profile|daily-goal)$/.test(path)) writes.push(path.split('/').at(-1) ?? '')
  })
  await name.fill('   First Save   ')
  await choice(b).click()
  await resetNextRequest(page, goalPath)
  await save.click()
  await expect(message.locator('p')).toHaveCount(2, { timeout: 30_000 })
  await expect(choice(b)).toHaveAttribute('aria-pressed', 'true')
  expect(stored()).toBe('First Save\t' + a)
  await save.click()
  await expect(message).toHaveCount(0)
  await expect(save).toBeDisabled()
  expect(stored()).toBe('First Save\t' + b)
  expect(writes.filter((field) => field === 'profile')).toHaveLength(1)
  expect(writes.filter((field) => field === 'daily-goal')).toHaveLength(2)

  await name.fill('Second Save')
  await choice(a).click()
  await resetNextRequest(page, namePath)
  await save.click()
  await expect(message.locator('p')).toHaveCount(2, { timeout: 30_000 })
  expect(stored()).toBe('First Save\t' + a)
  await expect(name).toHaveValue('Second Save')
  await save.click()
  await expect(message).toHaveCount(0)
  await expect(save).toBeDisabled()
  expect(writes.filter((field) => field === 'profile')).toHaveLength(3)
  expect(writes.filter((field) => field === 'daily-goal')).toHaveLength(3)
  expect(stored()).toBe('Second Save\t' + a)
  await page.reload()
  await expect(name).toHaveValue('Second Save')
  await expect(choice(a)).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/student/home')
  await expect(homeGoal).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/student/account')
  await page.getByTestId('account-delete').click()
  await page.locator('#account-delete-confirm').fill(learner.email)
  await page.getByTestId('account-delete-confirm').click()
  await expect(page.getByText('Your account was deleted.', { exact: true })).toBeVisible()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users?user=' + id)
  const panel = page.getByTestId('admin-users-detail')
  await expect(page.getByTestId('admin-users-access-hint')).toBeVisible()
  await expect(panel).not.toContainText('Second Save')
  await expect(panel).not.toContainText(learner.email)
  await expect(panel.getByTestId('admin-users-reactivate')).toHaveCount(0)
  expect(fixtureSql(`SELECT deleted_at IS NOT NULL, active+0 FROM users WHERE id=${id}`).trim()).toBe('1\t0')
})

test('a failed notification preference rereads the saved setting before retrying', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/account')
  const control = page.getByTestId('account-pref-daily-summary')
  const previous = await control.isChecked()
  const stored = () => Boolean(Number(fixtureSql('SELECT notify_review_queues+0 FROM users WHERE id=1')))
  const path = '**/api/v1/users/me/notification-preferences'
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, path)
  const check = page.waitForResponse('**/api/v1/users/me/account')
  await control.click()
  expect((await check).ok()).toBe(true)
  await expect(page.locator('main .field-error[role="alert"]')).toBeVisible()
  await expect(control).toBeChecked({ checked: previous })
  expect(stored()).toBe(previous)
  for (const checked of [!previous, previous]) {
    const reply = page.waitForResponse(path)
    await control.click()
    expect((await reply).ok()).toBe(true)
    await page.reload()
    await expect(control).toBeChecked({ checked })
    expect(stored()).toBe(checked)
  }
})

test('a disconnected sign out closes local access across tabs until an explicit sign-in and an online session reset', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await accountHome(page, 'offline-exit')
  const liveSessions = () =>
    Number(
      fixtureSql(`SELECT COUNT(DISTINCT r.family_id) FROM refresh_tokens r JOIN users u ON u.id=r.user_id
    WHERE u.email='${learner.email}' AND r.revoked_at IS NULL AND r.rotated_at IS NULL AND r.expires_at>NOW()`),
    )
  const peer = await page.context().newPage()
  const path = '/student/account'
  await peer.goto('/student/progress')
  await expect(sidebar(peer)).toBeVisible()
  await page.goto(path)
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
  expect(liveSessions()).toBe(1)
  expectedConsoleErrors.push(CONNECTION_RESET)
  let lost = 0
  await page.route('**/auth/logout', async (route) => {
    lost++
    await route.abort('connectionreset')
  })
  await page.getByTestId('account-sign-out').click()
  await expect(page).toHaveURL('/')
  await expect(sidebar(peer)).toHaveCount(0)
  expect(lost).toBe(1)
  await page.unroute('**/auth/logout')
  // The offline request never reached the server, so this local check must work even with an unexpired cookie.
  expect(liveSessions()).toBe(1)
  let refreshes = 0
  page.context().on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/auth/refresh')) refreshes++
  })
  await peer.reload()
  await expect(peer.locator('#login-email')).toHaveValue('')
  await page.goto(path)
  await expect(page.getByTestId('login-submit')).toBeEnabled()
  await page.reload()
  await expect(page.locator('#login-email')).toHaveValue('')
  await expect(page.locator('#account-email')).toHaveCount(0)
  expect(refreshes).toBe(0)
  await peer.close()
  await submitSignIn(page, learner)
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
  const replacement = 'Study-again-2026!'
  await page.locator('#account-currentPassword').fill(learner.password)
  await page.locator('#account-newPassword').fill(replacement)
  await page.locator('#account-confirmPassword').fill(replacement)
  await page.getByTestId('account-change-password').click()
  await expect(page.getByText('Password changed.', { exact: true })).toBeVisible()
  expect(liveSessions()).toBe(1)
  await signOut(page, learner)
  expect(liveSessions()).toBe(0)
  await page.goto(path)
  await expect(page.getByTestId('login-submit')).toBeVisible()
})

test('Home waits for a pending password change and saves the daily goal in the new session', async ({ page }) => {
  const learner = await accountHome(page, 'password-navigation')
  await page.getByRole('link', { name: 'Account: ' + learner.name }).click()
  await page.locator('#account-currentPassword').fill(learner.password)
  await page.locator('#account-newPassword').fill('New-Password-2026!')
  await page.locator('#account-confirmPassword').fill('New-Password-2026!')

  const password = '**/api/v1/users/me/password'
  const release = Promise.withResolvers<void>()
  await page.route(password, async (route) => {
    await release.promise
    await route.continue()
  })
  const order: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/students/home')) order.push('home')
  })
  const changed = page.waitForResponse(password).then((response) => {
    order.push('changed')
    return response.ok()
  })
  try {
    await Promise.all([page.waitForRequest(password), page.getByTestId('account-change-password').click()])
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
  } finally {
    release.resolve()
  }
  expect(await changed).toBe(true)
  const goal = page.getByTestId('daily-goal-30')
  await expect(goal).toHaveAttribute('aria-pressed', 'false')
  expect(order).toEqual(['changed', 'home'])
  await goal.click()
  await expect(goal).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(goal).toHaveAttribute('aria-pressed', 'true')
})
