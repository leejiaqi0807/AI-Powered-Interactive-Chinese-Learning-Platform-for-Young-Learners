import { fixtureSql, studentId, userId } from './localDatabase'
import { mailbox, nextLink, startMailbox } from './localMailbox'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  resetNextRequest,
  signIn,
  signOut,
  submitRegistration,
  submitSignIn,
  test,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

test('the public class survives an interrupted preview, a sign-in pause and a registration before the first lesson', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150000)
  const title = 'Mandarin for Campus Life'
  const account = newStudent('Campus Visitor', 'public-class')
  await page.goto('/')
  await page.getByRole('main').getByRole('link', { name: 'Explore classes' }).click()
  const preview = page.getByRole('link', { name: title })
  const path = await requiredAttribute(preview, 'href')
  expect(path).toMatch(/^\/classes\/\d+$/)
  const classId = Number(path.split('/').at(-1))
  const endpoint = '**/api/v1/public' + path
  expectedConsoleErrors.push(CONNECTION_RESET, failedWith(429))
  await resetNextRequest(page, endpoint)
  await preview.click()
  await expect(page).toHaveURL(path)
  const retry = page.getByRole('button', { name: /^(Try again|Retry)$/ })
  await expect(retry).toBeVisible()
  const recovered = page.waitForResponse(endpoint)
  await retry.click()
  expect((await recovered).status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click()
  const wrong = { ...account, password: 'Interrupted-Attempt-2026!' }
  await resetNextRequest(page, '**/api/v1/auth/login')
  await submitSignIn(page, wrong)
  await expect(page.getByTestId('auth-error')).toBeVisible()
  await expect(page.locator('#login-email')).toHaveValue(account.email)
  await expect(page.locator('#login-password')).toHaveValue(wrong.password)
  await page.getByTestId('login-submit').click()
  await expect(page.locator('#login-password')).toHaveValue('')
  for (let i = 1; i < 6; i++) {
    await submitSignIn(page, { ...wrong, password: wrong.password + i })
    await expect(page.getByTestId(i === 5 ? 'auth-locked' : 'auth-error')).toBeVisible()
    if (i < 5) await expect(page.locator('#login-password')).toHaveValue('')
  }
  await page.getByRole('tab', { name: 'Create account' }).click()
  await submitRegistration(page, account)
  const target = '/student' + path
  await expect(page).toHaveURL(target)
  const profile = studentId(account.email)
  const memberships = () =>
    fixtureSql('SELECT course_package_id FROM class_enrolments WHERE student_id=' + profile).trim()
  expect(memberships()).toBe('')
  const join = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/classes/' + classId + '/join'),
  )
  await page.getByTestId('join-class').click()
  expect((await join).status()).toBe(200)
  await page.getByRole('link', { name: 'Open class: ' + title, exact: true }).click()
  await expect(page).toHaveURL(target)
  expect(memberships()).toBe(String(classId))
  const lesson = page.locator('a.student-class-lesson').filter({ hasText: 'Meeting Classmates' })
  const saved = await requiredAttribute(lesson, 'href')
  await lesson.click()
  await expect(page).toHaveURL(saved)
  await expect(page.getByRole('heading', { level: 1, name: 'Meeting Classmates' })).toBeVisible()
  await page.goto(await nextLink(account.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(account.email)
  await page.goto('/student/account')
  await signOut(page, account)
  await signIn(page, account, saved)
  await expect(page.getByRole('heading', { level: 1, name: 'Meeting Classmates' })).toBeVisible()
  expect(memberships()).toBe(String(classId))
})

test('changing a password on the signed-in device retires two reset links and the pending mailbox on another device', async ({
  page,
  otherDevice,
}) => {
  const visitor = otherDevice.page
  const owner = await registerStudent(page, 'Mailbox Reader', 'mailbox-return')
  await postponeSetup(page)
  await page.goto(await nextLink(owner.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
  const id = userId(owner.email)
  const proposed = 'change.' + owner.email
  await page.goto('/student/account')
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(proposed)
  await page.locator('#account-email-password').fill(owner.password)
  await page.getByTestId('account-email-send').click()
  await expect(page.getByTestId('account-email-pending')).toContainText(proposed)
  const change = await nextLink(proposed, 'confirm-email')
  const reset = async () => {
    await visitor.goto('/forgot-password')
    await visitor.locator('#forgot-email').fill(owner.email)
    await visitor.getByTestId('forgot-submit').click()
    await expect(visitor.getByTestId('forgot-sent')).toBeVisible()
    return nextLink(owner.email, 'reset-password')
  }
  const first = await reset()
  const newer = await reset()
  expect(first).not.toBe(newer)
  otherDevice.expectedConsoleErrors.push(failedWith(400))
  await visitor.goto(first)
  await expect(visitor.getByTestId('link-invalid')).toBeVisible()
  await visitor.goto(newer)
  await expect(visitor.getByTestId('link-email')).toContainText(owner.email)
  const pending = () =>
    ['password_reset_tokens', 'email_change_tokens'].map((table) =>
      Number(fixtureSql('SELECT COUNT(*) FROM ' + table + ' WHERE used_at IS NULL AND user_id=' + id)),
    )
  expect(pending()).toEqual([1, 1])
  const otherPassword = 'Pending-Choice-2026!'
  await visitor.locator('#reset-password').fill(otherPassword)
  await visitor.locator('#reset-confirm').fill(otherPassword)
  const current = { ...owner, password: 'Current-Choice-2026!' }
  await page.locator('#account-currentPassword').fill(owner.password)
  await page.locator('#account-newPassword').fill(current.password)
  await page.locator('#account-confirmPassword').fill(current.password)
  await page.getByTestId('account-change-password').click()
  await expect(page.getByText('Password changed. Your email change to ' + proposed + ' was cancelled.')).toBeVisible()
  await expect(page.getByTestId('account-email-pending')).toHaveCount(0)
  expect(pending()).toEqual([0, 0])
  const refused = visitor.waitForResponse('**/api/v1/auth/reset-password')
  await visitor.locator('form button[type=submit]').click()
  expect((await refused).status()).toBe(400)
  await expect(visitor.getByTestId('link-invalid')).toBeVisible()
  await visitor.goto(change)
  await expect(visitor.getByTestId('confirm-email-error')).toBeVisible()
  expect(userId(owner.email)).toBe(id)
  expect(
    fixtureSql(
      'SELECT GROUP_CONCAT(action_type ORDER BY id) FROM audit_logs WHERE actor_user_id=' +
        id +
        " AND action_type IN ('PASSWORD_CHANGED','PASSWORD_RESET_COMPLETED','EMAIL_CHANGED')",
    ).trim(),
  ).toBe('PASSWORD_CHANGED')
  await signOut(page, owner)
  await signIn(visitor, current, '/student/account')
  await expect(visitor.locator('#account-email')).toHaveValue(owner.email)
  expect(pending()).toEqual([0, 0])
})

test('a failed sign-in page download after a committed reset reopens the destination without a second write', async ({
  page,
  otherDevice,
}) => {
  const visitor = otherDevice.page
  const owner = await registerStudent(page, 'Returning Reader', 'asset-reentry')
  await postponeSetup(page)
  await page.goto(await nextLink(owner.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(owner.email)
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(owner.email)
  const id = userId(owner.email)
  const resets = () =>
    Number(
      fixtureSql(
        "SELECT COUNT(*) FROM audit_logs WHERE action_type='PASSWORD_RESET_COMPLETED' AND actor_user_id=" + id,
      ),
    )
  expect(resets()).toBe(0)
  await visitor.goto('/forgot-password')
  await visitor.locator('#forgot-email').fill(owner.email)
  await visitor.getByTestId('forgot-submit').click()
  await expect(visitor.getByTestId('forgot-sent')).toBeVisible()
  const reset = await nextLink(owner.email, 'reset-password')
  await visitor.goto(reset)
  await expect(visitor.getByTestId('link-email')).toContainText(owner.email)
  const fresh = { ...owner, password: 'Read-After-Reset-2026!' }
  await visitor.locator('#reset-password').fill(fresh.password)
  await visitor.locator('#reset-confirm').fill(fresh.password)
  const events: string[] = []
  otherDevice.expectedConsoleErrors.push(CONNECTION_RESET, failedWith(400))
  visitor.on('response', (response) => {
    const url = new URL(response.url())
    const request = response.request()
    if (url.pathname === '/api/v1/auth/reset-password' && request.method() === 'POST') {
      events.push('reset ' + response.status())
    } else if (url.pathname + url.search === '/auth?reset=done' && request.isNavigationRequest()) {
      events.push('document ' + response.status())
    }
  })
  // The browser may retry a failed module preload as a separate dynamic import.
  // Keep the route unavailable for this document so only a real document reload can recover.
  let interrupted = 0
  await visitor.route(/\/assets\/AuthPage-[^/]+\.js$/, async (route) => {
    if (events.includes('document 200')) {
      await route.fallback()
      return
    }
    if (interrupted++ === 0) events.push('lost script')
    await route.abort('connectionreset')
  })
  await visitor.locator('form button[type=submit]').click()
  await expect(visitor).toHaveURL('/auth?reset=done')
  await expect(visitor.getByTestId('login-submit')).toBeVisible()
  expect(interrupted).toBeGreaterThan(0)
  expect(events).toEqual(['reset 200', 'lost script', 'document 200'])
  expect(resets()).toBe(1)
  await page.reload()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await submitSignIn(visitor, fresh)
  await expect(visitor).toHaveURL('/student/home')
  await visitor.goto('/student/account')
  await expect(visitor.locator('#account-email')).toHaveValue(owner.email)
  await visitor.goto(reset)
  await expect(visitor.getByTestId('link-invalid')).toBeVisible()
  expect(resets()).toBe(1)
  expect(events.filter((e) => e.startsWith('reset '))).toEqual(['reset 200'])
})
