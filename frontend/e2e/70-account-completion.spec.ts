import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { activeSessions, fixtureSql, userId } from './localDatabase'
import { inbox, localLink, mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  loseNextReply,
  newStudent,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  switchLanguage,
  test,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

const account = '/student/account'
const changes = (id: number, action: string) =>
  Number(fixtureSql('SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=' + id + " AND action_type='" + action + "'"))

async function confirm(page: Page, email: string) {
  await page.goto(await nextLink(email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
}

test('a real sign-in survives a lost refresh and unavailable health check before returning to the protected unit', async ({
  page,
  expectedConsoleErrors,
}) => {
  const owner = await registerStudent(page, 'Paused Reader', 'protected-unit')
  await postponeSetup(page)
  await confirm(page, owner.email)
  await signOutFromAccount(page)
  await signIn(page, owner, account)
  const id = userId(owner.email)
  expect(activeSessions(id)).toBe(1)
  const target = '/student/learn?unit=2'
  expectedConsoleErrors.push(CONNECTION_RESET)
  const refresh = '**/api/v1/auth/refresh'
  const health = '**/api/v1/health'
  let offline = true
  let checks = 0
  await page.route(refresh, (route) => (offline ? route.abort('connectionreset') : route.continue()))
  await page.route(health, (route) => {
    checks++
    return offline ? route.abort('connectionreset') : route.continue()
  })
  await page.goto(target)
  const retry = page.getByRole('button', { name: 'Try again' })
  await retry.click()
  await expect(page.getByTestId('system-still-down')).toContainText('Still unavailable')
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(target)
  expect(checks).toBe(1)
  expect(activeSessions(id)).toBe(1)
  offline = false
  const renewed = page.waitForResponse(refresh)
  await retry.click()
  expect((await renewed).status()).toBe(200)
  await expect(page).toHaveURL(target)
  await expect(sidebar(page)).toBeVisible()
  await page.goto(account)
  await expect(page.locator('#account-email')).toHaveValue(owner.email)
  expect(activeSessions(id)).toBe(1)
})

async function signOutFromAccount(page: Page) {
  await page.goto(account)
  await page.getByTestId('account-sign-out').click()
  await expect(page).toHaveURL('/')
}

test('a password change, cancelled suspension and reactivation never revive either retired student session', async ({
  page,
  otherDevice,
}) => {
  const peer = otherDevice.page
  const original = await registerStudent(page, 'Library Reader', 'two-sessions')
  const owner = { ...original, password: 'New-Library-Reader-2026!' }
  await postponeSetup(page)
  await confirm(page, owner.email)
  await page.goto(account)
  const id = userId(owner.email)
  const name = () => fixtureSql('SELECT display_name FROM users WHERE id=' + id).trim()
  await signIn(peer, original, account)
  await peer.locator('#account-name').fill('Superseded change')
  expect(activeSessions(id)).toBe(2)
  await page.locator('#account-currentPassword').fill(original.password)
  await page.locator('#account-newPassword').fill(owner.password)
  await page.locator('#account-confirmPassword').fill(owner.password)
  await page.getByTestId('account-change-password').click()
  await expect(page.getByText('Password changed.', { exact: true })).toBeVisible()
  expect(activeSessions(id)).toBe(1)
  expect(changes(id, 'PASSWORD_CHANGED')).toBe(1)
  const rejectStale = async () => {
    const denied = peer.waitForResponse('**/api/v1/users/me/profile')
    const renewed = peer.waitForResponse('**/api/v1/auth/refresh')
    await peer.getByTestId('account-save').click()
    expect((await denied).status()).toBe(401)
    expect((await renewed).status()).toBe(401)
    await expect(peer.getByTestId('login-submit')).toBeVisible()
    expect(name()).toBe(owner.name)
    expect(changes(id, 'PROFILE_UPDATED')).toBe(0)
  }
  await rejectStale()
  await page.reload()
  await expect(page.locator('#account-email')).toHaveValue(owner.email)
  await submitSignIn(peer, owner)
  await expect(peer.locator('#account-name')).toHaveValue(owner.name)
  expect(activeSessions(id)).toBe(2)
  await signOut(page, owner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await page.getByTestId('admin-users-search').fill(owner.email)
  await page.getByRole('button', { name: 'Open ' + owner.name }).click()
  const pause = page.getByTestId('admin-users-deactivate')
  const save = page.getByTestId('admin-users-status-dialog-confirm')
  await pause.click()
  await save.click()
  await expect(page.locator('#admin-users-reason-error')).toBeVisible()
  await page.getByTestId('admin-users-status-dialog-cancel').click()
  await peer.reload()
  await expect(peer.locator('#account-email')).toHaveValue(owner.email)
  expect(activeSessions(id)).toBe(1)
  await peer.locator('#account-name').fill('Unsent while disabled')
  await pause.click()
  await page.getByTestId('admin-users-reason').fill('Duplicate account review')
  await save.click()
  await expect(page.getByTestId('admin-users-deactivation')).toContainText('Duplicate account review')
  expect(activeSessions(id)).toBe(0)
  await page.getByTestId('admin-users-reactivate').click()
  await expect(pause).toBeVisible()
  expect(activeSessions(id)).toBe(0)
  await rejectStale()
  await page.getByTestId('admin-users-audit-all').click()
  await expect(page.getByTestId('admin-audit-user-chip')).toContainText(owner.name)
  await expect(page.getByTestId('admin-audit-row').first()).toBeVisible()
  expect(
    fixtureSql(
      "SELECT GROUP_CONCAT(action_type ORDER BY id) FROM audit_logs WHERE target_type='User' AND target_id=" +
        id +
        " AND action_type IN ('ADMIN_USER_DEACTIVATE','ADMIN_USER_REACTIVATE')",
    ).trim(),
  ).toBe('ADMIN_USER_DEACTIVATE,ADMIN_USER_REACTIVATE')
  await submitSignIn(peer, owner)
  await expect(peer.locator('#account-name')).toHaveValue(owner.name)
  expect(activeSessions(id)).toBe(1)
})

for (const [label, locale, welcome, change, reset] of [
  ['中文', 'zh-CN', '你好，欢迎来到 MandarinSpark', '有效期 60 分钟', '重置你 MandarinSpark 账号密码'],
  ['BM', 'ms', 'selamat datang ke MandarinSpark', 'alamat ini bagi akaun', 'Kami menerima permintaan'],
] as const) {
  test(
    locale + ' mail keeps the owner language through a cancelled address and a lost English reset receipt',
    async ({ page, otherDevice, expectedConsoleErrors }) => {
      const owner = newStudent('Siti 林', 'locale-' + locale.toLowerCase())
      const { email, password } = owner
      const replacement = 'changed.' + email
      await page.goto('/auth?tab=register')
      await switchLanguage(page, label)
      await page.locator('#register-full-name').fill(owner.name)
      await page.locator('#register-email').fill(email)
      await page.locator('#register-password').fill(password)
      await page.locator('#register-confirm-password').fill(password)
      await page.getByTestId('register-consent').check()
      await page.getByTestId('register-submit').click()
      await expect(page).toHaveURL('/student/setup')
      const signup = await nextMail(email)
      expect(signup).toContain(welcome)
      await page.goto(localLink(signup, 'confirm-email'))
      await expect(page.getByTestId('confirm-email-done')).toContainText(email)
      const id = userId(email)
      await page.goto(account)
      await page.getByTestId('account-change-email').click()
      await page.locator('#account-new-email').fill(replacement)
      await page.locator('#account-email-password').fill(password)
      await page.getByTestId('account-email-send').click()
      await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
      const proposed = await nextMail(replacement)
      expect(proposed).toContain(change)
      await page.getByTestId('account-email-cancel').click()
      await expect(page.getByTestId('account-email-pending')).toHaveCount(0)
      expect(changes(id, 'EMAIL_CHANGE_CANCELLED')).toBe(1)
      expectedConsoleErrors.push(failedWith(400))
      await page.goto(localLink(proposed, 'confirm-email'))
      await expect(page.getByTestId('confirm-email-error')).toBeVisible()
      await page.locator('.confirm-email a[href="/student/account"]').click()
      await expect(page.locator('#account-email')).toHaveValue(email)
      expect(activeSessions(id)).toBe(1)

      const visitor = otherDevice.page
      otherDevice.expectedConsoleErrors.push(CONNECTION_RESET, failedWith(400))
      const request = '**/api/v1/auth/forgot-password'
      const submit = visitor.getByTestId('forgot-submit')
      const problem = visitor.getByRole('alert')
      const unused = 'missing.' + email
      const messages: string[] = []
      for (const address of [unused, email]) {
        await visitor.goto('/forgot-password')
        await expect(visitor.locator('html')).toHaveAttribute('lang', 'en')
        await visitor.locator('#forgot-email').fill(address)
        await loseNextReply(visitor, request)
        await submit.click()
        await expect(problem).toContainText('Check your inbox and spam folder before requesting another link.')
        await expect(visitor.getByTestId('forgot-sent')).toHaveCount(0)
        messages.push(await problem.innerText())
      }
      expect(messages[0]).toBe(messages[1])
      expect(inbox.some((m) => m.to === unused)).toBe(false)
      const first = await nextMail(email)
      expect(first).toContain(reset)
      expect(changes(id, 'PASSWORD_RESET_REQUESTED')).toBe(1)
      await switchLanguage(visitor, '中文')
      await expect(problem).toContainText('只有最新的链接有效。')
      await switchLanguage(visitor, 'EN')
      await submit.click()
      await expect(visitor.getByTestId('forgot-sent')).toBeVisible()
      const second = await nextMail(email)
      expect(second).toContain(reset)
      expect(changes(id, 'PASSWORD_RESET_REQUESTED')).toBe(2)
      await visitor.goto(localLink(first, 'reset-password'))
      await expect(visitor.getByTestId('link-invalid')).toBeVisible()
      const current = localLink(second, 'reset-password')
      await visitor.goto(current)
      await expect(visitor.getByTestId('link-email')).toContainText(email)
      const fresh = { ...owner, password: 'Returned-Owner-2026!' }
      await visitor.locator('#reset-password').fill(fresh.password)
      await visitor.locator('#reset-confirm').fill(fresh.password)
      await visitor.locator('form button[type=submit]').click()
      await expect(visitor).toHaveURL('/auth?reset=done')
      expect(changes(id, 'PASSWORD_RESET_COMPLETED')).toBe(1)
      expect(activeSessions(id)).toBe(0)
      await page.reload()
      await expect(page.getByTestId('login-submit')).toBeVisible()
      await signIn(visitor, fresh, account)
      await expect(visitor.locator('html')).toHaveAttribute('lang', locale)
      await expect(visitor.locator('#account-email')).toHaveValue(email)
      expect(userId(email)).toBe(id)
      expect(activeSessions(id)).toBe(1)
      await page.goto(current)
      await expect(page.getByTestId('link-invalid')).toBeVisible()
      expect(changes(id, 'PASSWORD_RESET_COMPLETED')).toBe(1)
    },
  )
}

test('a withdrawn invitation can be undone but an open copy cannot be accepted after reissue', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const peer = otherDevice.page
  const email = 'invited.' + Date.now() + '@example.test'
  const password = NEW_STUDENT_PASSWORD
  const name = 'Returning Reviewer'
  const state = () =>
    fixtureSql(
      "SELECT cancelled_at IS NOT NULL,accepted_at IS NOT NULL,(SELECT COUNT(*) FROM users WHERE email='" +
        email +
        "') FROM admin_invites WHERE email='" +
        email +
        "'",
    ).trim()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(email)
  await page.getByTestId('admin-users-send-invite').click()
  const old = await nextLink(email, 'reset-password')
  const invite = page.locator('.admin-users-invite').filter({ hasText: email })
  await expect(invite).toBeVisible()
  expect(state()).toBe('0\t0\t0')
  await peer.goto(old)
  await expect(peer.getByTestId('link-email')).toContainText(email)
  const form = async () => {
    await peer.locator('#invite-full-name').fill(name)
    await peer.locator('#reset-password').fill(password)
    await peer.locator('#reset-confirm').fill(password)
  }
  await form()
  const cancel = invite.getByTestId('admin-users-cancel-invite')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/admin\/admin-invites\/\d+\?/)
  await cancel.click()
  await expect(page.getByTestId('admin-users-invite-error')).toBeVisible({ timeout: 30000 })
  expect(state()).toBe('0\t0\t0')
  await cancel.click()
  await expect(invite).toHaveCount(0)
  expect(state()).toBe('1\t0\t0')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(invite).toBeVisible()
  expect(state()).toBe('0\t0\t0')
  await invite.getByTestId('admin-users-resend-invite').click()
  const current = await nextLink(email, 'reset-password')
  expect(current).not.toBe(old)
  otherDevice.expectedConsoleErrors.push(failedWith(400), CONNECTION_RESET)
  const accept = peer.locator('form button[type=submit]')
  await accept.click()
  await expect(peer.getByTestId('link-invalid')).toBeVisible()
  expect(state()).toBe('0\t0\t0')
  await resetNextRequest(peer, '**/api/v1/auth/admin-invite/check')
  await peer.goto(current)
  await peer.getByTestId('link-retry').click()
  await expect(peer.getByTestId('link-email')).toContainText(email)
  await form()
  await accept.click()
  await expect(peer).toHaveURL('/auth?invite=done')
  expect(state()).toBe('0\t1\t1')
  await submitSignIn(peer, { email, password })
  await expect(peer).toHaveURL('/admin/dashboard')
  await page.reload()
  await expect(page.getByTestId('admin-users-invite')).toBeVisible()
  await expect(invite).toHaveCount(0)
  await page.getByTestId('admin-users-search').fill(email)
  await page.getByRole('button', { name: 'Open ' + name }).click()
  await expect(page.getByTestId('admin-users-deactivate')).toBeVisible()
  await peer.goto(current)
  await expect(peer.getByTestId('link-invalid')).toBeVisible()
  expect(state()).toBe('0\t1\t1')
  expect(changes(userId(email), 'ADMIN_INVITE_ACCEPTED')).toBe(1)
})
