import type { Page } from '@playwright/test'

import type { EmailChangeResponse } from '../src/types/ops'
import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { inbox, localLink, mailbox, nextLink, nextMail, startMailbox, whileMailboxOffline } from './localMailbox'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  numberIn,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  resultOf,
  saveLanguage,
  signIn,
  signOut,
  submitRegistration,
  submitSignIn,
  switchLanguage,
  test,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

const lockouts = () => Number(fixtureSql("SELECT COUNT(*) FROM audit_logs WHERE action_type='LOGIN_LOCKOUT'"))

async function requestReset(page: Page, email: string) {
  await page.goto('/forgot-password')
  await page.locator('#forgot-email').fill(email)
  await page.getByTestId('forgot-submit').click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
}

test('sign-in pause on a new test account leads to a one-use password reset and immediate return', async ({
  page,
  expectedConsoleErrors,
}) => {
  const user = await registerStudent(page, 'Access Recovery', 'access-recovery')
  const confirmation = await nextLink(user.email, 'confirm-email')
  await page.goto('/student/account')
  await signOut(page, user)
  await page.goto('/auth')
  await page.getByTestId('login-submit').click()
  await expect(page.locator('#login-email')).toBeFocused()
  const error = page.getByTestId('auth-error')
  const invalid = { email: user.email, password: 'Known-incorrect-fixture' }
  await submitSignIn(page, { ...invalid, email: 'unused.' + user.email })
  await expect(error).toContainText('email or password is incorrect')
  const generic = await error.innerText()
  const before = lockouts()
  for (let count = 1; count <= 5; count++) {
    const refused = page.waitForResponse('**/api/v1/auth/login')
    await submitSignIn(page, invalid)
    expect((await refused).status()).toBe(401)
    await expect(error).toHaveText(generic)
    await expect(page.locator('#login-password')).toHaveValue('')
  }
  expect(lockouts()).toBe(before + 1)
  expectedConsoleErrors.push(failedWith(429), failedWith(400))
  const paused = page.waitForResponse('**/api/v1/auth/login')
  await submitSignIn(page, user)
  const blocked = await paused
  expect(blocked.status()).toBe(429)
  expect(Number(blocked.headers()['retry-after'])).toBeGreaterThan(840)
  await expect(page.getByTestId('auth-locked')).toContainText('15 minutes')
  await expect(page.getByTestId('login-submit')).toBeDisabled()
  await page.getByRole('link', { name: 'Forgot password?' }).click()
  await expect(page.locator('#forgot-email')).toHaveValue(user.email)
  await page.getByTestId('forgot-submit').click()
  const link = await nextLink(user.email, 'reset-password')
  await page.goto(link)
  const password = 'Reset-Access-2026'
  await page.locator('#reset-password').fill('😀💧🐏🍍')
  await page.locator('#reset-confirm').fill('😀💧🐏🍍')
  await expect(page.locator('#reset-readiness li').first()).not.toHaveClass(/is-met/)
  await expect(page.locator('form button[type=submit]')).toBeDisabled()
  await page.locator('#reset-password').fill('爱'.repeat(25))
  await expect(page.locator('#reset-password-error')).toContainText('72 bytes')
  await page.locator('#reset-password').fill(password)
  await page.locator('#reset-confirm').fill(password)
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/\/auth\?reset=done/)
  await submitSignIn(page, { ...user, password })
  await expect(page).toHaveURL('/student/setup')
  await page.goto(link)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  await page.goto(confirmation)
  await expect(page.getByTestId('confirm-email-error')).toBeVisible()
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(user.email)
  expect(fixtureSql(`SELECT email_verified_at IS NOT NULL FROM users WHERE email='${user.email}'`).trim()).toBe('1')
})

test('newest, expired and retired links never override a later password change', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Recovery Owner', 'recovery-owner')
  const email = learner.email
  await page.goto(await nextLink(email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toBeVisible()
  await page.goto('/student/account')
  const replacement = 'unused.' + email
  await page.getByTestId('account-change-email').click()
  await page.locator('#account-new-email').fill(replacement)
  await page.locator('#account-email-password').fill(learner.password)
  await page.getByTestId('account-email-send').click()
  await expect(page.getByTestId('account-email-pending')).toContainText(replacement)
  const change = await nextLink(replacement, 'confirm-email')
  await requestReset(page, 'missing.' + email)
  const generic = await page.getByTestId('forgot-sent').innerText()
  await requestReset(page, email)
  const first = await nextLink(email, 'reset-password')
  expect(inbox.some((m) => m.to === 'missing.' + email)).toBe(false)
  expect(await page.getByTestId('forgot-sent').innerText()).toBe(generic)
  await page.getByTestId('forgot-submit').click()
  const second = await nextLink(email, 'reset-password')
  expect(first).not.toBe(second)
  expectedConsoleErrors.push(failedWith(400))
  await page.goto(first)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  await page.goto(second)
  await expect(page.getByTestId('link-email')).toContainText(email)
  const uid = userId(email)
  expect(
    Number(
      fixtureSql(`SELECT TIMESTAMPDIFF(SECOND, created_at, expires_at)
    FROM password_reset_tokens WHERE user_id=${uid} AND used_at IS NULL`),
    ),
  ).toBeGreaterThanOrEqual(3598)
  fixtureSql(
    `UPDATE password_reset_tokens SET expires_at=NOW()-INTERVAL 1 SECOND WHERE user_id=${uid} AND used_at IS NULL`,
  )
  await page.locator('#reset-password').fill('Too-Late-2026')
  await page.locator('#reset-confirm').fill('Too-Late-2026')
  await page.locator('form button[type=submit]').click()
  await expect(page.getByTestId('link-invalid')).toContainText('more than 60 minutes old')
  await page.getByRole('link', { name: 'Request a new link' }).click()
  await page.locator('#forgot-email').fill(email)
  await page.getByTestId('forgot-submit').click()
  const pending = await nextLink(email, 'reset-password')
  await page.getByRole('link', { name: 'Open Account' }).click()
  const password = 'New-Choice-2026'
  await page.locator('#account-currentPassword').fill(learner.password)
  await page.locator('#account-newPassword').fill(password)
  await page.locator('#account-confirmPassword').fill(password)
  await page.getByTestId('account-change-password').click()
  await expect(page.getByText(`Password changed. Your email change to ${replacement} was cancelled.`)).toBeVisible()
  await expect(page.getByTestId('account-email-pending')).toHaveCount(0)
  await page.goto(pending)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  await page.goto(change)
  await expect(page.getByTestId('confirm-email-error')).toBeVisible()
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(email)
  await signOut(page, learner)
  await signIn(page, { ...learner, password }, '/student/account')
  await expect(page.locator('#account-email')).toHaveValue(email)
  for (const table of ['email_change_tokens', 'password_reset_tokens']) {
    expect(Number(fixtureSql(`SELECT COUNT(*) FROM ${table} WHERE user_id=${uid} AND used_at IS NULL`))).toBe(0)
  }
})

test('five signup messages in one day allow learning but only the last valid link confirms', async ({
  page,
  expectedConsoleErrors,
}) => {
  const { email } = await registerStudent(page, 'Mail Limits', 'mail-limits')
  const uid = userId(email)
  const original = await nextLink(email, 'confirm-email')
  const table = 'email_confirmation_tokens'
  const ttl = Number(
    fixtureSql(`SELECT TIMESTAMPDIFF(SECOND,created_at,expires_at) FROM ${table} WHERE user_id=${uid}`),
  )
  expect(ttl).toBeGreaterThanOrEqual(3 * 86400 - 2)
  expect(ttl).toBeLessThanOrEqual(3 * 86400)
  fixtureSql(`UPDATE ${table} SET expires_at=NOW()-INTERVAL 1 SECOND WHERE user_id=${uid}`)
  expectedConsoleErrors.push(failedWith(400), failedWith(429))
  await page.goto(original)
  await expect(page.getByTestId('confirm-email-error')).toContainText(/expired/i)
  await page.goto('/student/setup')
  await postponeSetup(page)
  const resend = page.getByTestId('send-again')
  let last = original
  for (let sent = 2; sent <= 5; sent++) {
    // Age the isolated fixture between real requests. The one-minute boundary is also tested in real time in mail.spec.
    fixtureSql(`UPDATE ${table} SET created_at=created_at-INTERVAL 2 MINUTE WHERE user_id=${uid}`)
    await resend.click()
    const next = await nextLink(email, 'confirm-email')
    expect(next).not.toBe(last)
    last = next
    expect(Number(fixtureSql(`SELECT COUNT(*) FROM ${table} WHERE user_id=${uid}`))).toBe(sent)
  }
  await resend.click()
  await expect(page.getByRole('alert').filter({ hasText: /limit for the past day/i })).toBeVisible()
  await page.goto(original)
  await page.getByTestId('confirm-email-send').click({ timeout: 15_000 })
  await expect(page.getByTestId('confirm-email-send-error')).toContainText(/limit for the past day/i)
  expect(Number(fixtureSql(`SELECT COUNT(*) FROM ${table} WHERE user_id=${uid}`))).toBe(5)
  await page.goto('/student/home')
  await page.getByTestId('home-next').getByRole('link').first().click()
  await expect(page.getByTestId('check')).toBeVisible()
  expect(inbox.some((item) => item.to === email)).toBe(false)
  await page.goto(last)
  await expect(page.getByTestId('confirm-email-done')).toContainText(email)
  await page.goto('/student/home')
  await expect(resend).toHaveCount(0)
  expect(fixtureSql(`SELECT COUNT(*),COUNT(used_at) FROM ${table} WHERE user_id=${uid}`).trim()).toBe('5\t5')
})

test('learner registration retires a pending invitation and cannot turn it into an administrator login', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = newStudent('Ordinary Member', 'invite-replaced')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await saveLanguage(page, '中文', 'zh-CN')
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(learner.email)
  await page.getByTestId('admin-users-send-invite').click()
  const body = await nextMail(learner.email)
  expect(body).toContain('邀请你')
  const invite = localLink(body, 'reset-password')
  expect(invite).toContain('/reset-password?invite=')
  await saveLanguage(page, 'EN', 'en')
  await signOut(page, E2E_ACCOUNTS.admin)
  await page.goto('/auth?tab=register')
  await submitRegistration(page, learner)
  await expect(page).toHaveURL('/student/setup')
  await nextMail(learner.email)
  await page.goto('/student/account')
  await signOut(page, learner)
  expectedConsoleErrors.push(failedWith(400))
  await page.goto(invite)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  await expect(page.locator('#invite-full-name')).toHaveCount(0)
  await signIn(page, learner, '/student/account')
  await page.goto('/admin/users')
  await expect(page).toHaveURL(/unauthorized/)
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM admin_invites WHERE email='${learner.email}' AND accepted_at IS NULL AND cancelled_at IS NOT NULL`,
    ).trim(),
  ).toBe('1')
  expect(
    fixtureSql(
      `SELECT r.name FROM user_roles ur JOIN users u ON u.id=ur.user_id JOIN roles r ON ur.role_id=r.id WHERE u.email='${learner.email}'`,
    ).trim(),
  ).toBe('STUDENT')
})

test('all six visitor topics reach the right queue and replies use the requester’s language through retry and expiry', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const visitor = newStudent('Visitor', 'public-help').email
  const languages = [
    ['EN', 'en', 'For more help with request #'],
    ['BM', 'ms', 'Untuk pertanyaan lanjut tentang permintaan #'],
    ['中文', 'zh-CN', '如需跟进请求 #'],
  ] as const
  const tickets: { number: number; prefix: string; message: string }[] = []
  await page.goto('/help#contact')
  const address = page.locator('#help-email')
  const message = page.locator('#help-message')
  const topic = page.locator('#help-topic')
  const send = page.getByTestId('help-send')
  await address.fill('incomplete@')
  await address.press('Tab')
  await expect(page.locator('#help-email-error')).toBeVisible()
  await message.fill('   ')
  await message.press('Tab')
  await expect(page.locator('#help-message-error')).toBeVisible()
  await address.fill(visitor)
  for (const [index, kind] of ['ACCOUNT', 'AI_HELPER', 'CLASSES', 'LEARNING', 'OTHER', 'SAFETY'].entries()) {
    const [label, language, prefix] = languages[index % languages.length]!
    if (index) {
      await page.getByTestId('help-send-another').click()
      await expect(address).toHaveValue(visitor)
      await expect(message).toHaveValue('')
      await expect(message).toBeFocused()
      await switchLanguage(page, label)
    }
    await topic.selectOption(kind)
    const question = 'Help with ' + kind + ' in MandarinSpark.'
    await message.fill(index ? question : question.padEnd(4001, 'a'))
    if (!index) await expect(message).toHaveValue(question.padEnd(4000, 'a'))
    await send.click()
    const receipt = page.getByTestId('help-sent')
    await expect(receipt).toContainText(visitor)
    const number = await numberIn(receipt.innerText(), /#(\d+)/)
    expect(tickets.some((item) => item.number === number)).toBe(false)
    expect(
      fixtureSql(`SELECT request_topic, requester_language, requester_role, request_status, CHAR_LENGTH(m.body)
      FROM support_requests r JOIN support_messages m ON m.request_id=r.id
      WHERE r.request_number=${number} AND r.requester_email='${visitor}'`).trim(),
    ).toBe([kind, language, 'VISITOR', 'OPEN', index ? question.length : 4000].join('\t'))
    tickets.push({ number, prefix, message: question })
  }
  await switchLanguage(page, 'EN')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  const detail = page.getByTestId('admin-support-detail')
  const input = detail.getByTestId('admin-support-reply')
  const answer = detail.getByTestId('admin-support-send')
  const search = page.getByTestId('admin-support-search')
  let followUp = ''
  for (const [index, ticket] of tickets.entries()) {
    const reference = '#' + ticket.number
    await search.fill(reference)
    await search.press('Enter')
    await expect(page.getByTestId('admin-support-item')).toHaveCount(1)
    await expect(detail).toContainText(ticket.message)
    await expect(detail).toContainText(visitor)
    const reply = 'Follow these steps for ' + reference + '.'
    await input.fill(reply)
    if (!index) {
      await whileMailboxOffline(async () => {
        await answer.click()
        await expect(detail).toContainText('Email delivery could not be confirmed.')
        await expect(detail.getByRole('button', { name: 'Publish in Support' })).toHaveCount(0)
        await expect(detail.locator('header')).toContainText('Open')
        await page.reload()
        await detail.getByRole('button', { name: 'Use this reply again' }).click()
        await expect(input).toHaveValue(reply)
        expect(inbox.some((item) => item.to === visitor)).toBe(false)
      })
    }
    await answer.click()
    const body = await nextMail(visitor)
    expect(body).toContain(ticket.prefix + ticket.number)
    expect(body).toContain(reply)
    const link = localLink(body, 'help')
    expect(link).toContain('/help?request=' + ticket.number + '#contact')
    followUp = link
    await expect(detail).toContainText('Email accepted by the mail server.')
    await expect(detail.locator('header')).toContainText('Answered')
    expect(
      fixtureSql(`SELECT request_status, TIMESTAMPDIFF(SECOND, last_support_reply_at, closes_at),
        (SELECT GROUP_CONCAT(delivery_status ORDER BY id) FROM support_messages WHERE request_id=r.id)
        FROM support_requests r WHERE request_number=${ticket.number}`).trim(),
    ).toBe('ANSWERED\t604800\t' + (index ? 'ACCEPTED' : 'UNCONFIRMED,ACCEPTED'))
  }
  // Only one deadline has elapsed. Reloading the queue must close that request and preserve the rest.
  const due = tickets[0]!.number
  fixtureSql(
    `UPDATE support_requests SET last_support_reply_at=NOW()-INTERVAL 8 DAY,closes_at=NOW()-INTERVAL 1 DAY WHERE request_number=${due}`,
  )
  await page.goto('/admin/support?status=SOLVED')
  await search.fill('#' + due)
  await search.press('Enter')
  await expect(detail).toContainText('Closed by itself on')
  await expect(input).toHaveCount(0)
  expect(
    fixtureSql(`SELECT request_status, COALESCE(closed_by,'-'),COUNT(*) FROM support_requests
    WHERE requester_email='${visitor}' GROUP BY request_status,closed_by ORDER BY request_status`)
      .trim()
      .split(/\r?\n/),
  ).toEqual(['ANSWERED\t-\t5', 'SOLVED\tAUTO\t1'])
  await detail.getByTestId('admin-support-reopen').click()
  await expect(detail.locator('header')).toContainText('Answered')
  await expect(input).toBeEditable()
  expect(
    Number(
      fixtureSql(`SELECT TIMESTAMPDIFF(SECOND,NOW(),closes_at) FROM support_requests WHERE request_number=${due}`),
    ),
  ).toBeGreaterThan(604780)
  await signOut(page, E2E_ACCOUNTS.admin)
  await page.goto(followUp)
  await expect(message).toHaveValue('About request #' + tickets.at(-1)!.number + ': ')
  await message.press('Tab')
  await expect(page.locator('#help-message-error')).toBeVisible()
  await address.fill(visitor)
  const last = tickets.at(-1)!.number
  for (let n = 1; n <= 4; n++) {
    await message.fill(`About request #${last}: Follow-up question ${n}.`)
    await send.click()
    await expect(page.getByTestId('help-sent')).toContainText('#' + (last + n))
    await page.getByTestId('help-send-another').click()
  }
  expectedConsoleErrors.push(failedWith(429))
  const draft = 'One more question beyond the limit.'
  await message.fill(draft)
  for (const email of [visitor, 'another.' + visitor]) {
    await address.fill(email)
    const refusal = page.waitForResponse('**/api/v1/public/support')
    await send.click()
    const result = await refusal
    expect(result.status()).toBe(429)
    expect(Number(result.headers()['retry-after'])).toBeGreaterThan(0)
    await expect(page.locator('#help-send-error')).toBeVisible()
    await expect(message).toHaveValue(draft)
    await expect(page.getByTestId('help-sent')).toHaveCount(0)
  }
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM support_requests WHERE requester_email IN ('${visitor}', 'another.${visitor}')`,
    ).trim(),
  ).toBe('10')
})

for (const [label, language, greeting, changeHint, resetHint] of [
  ['中文', 'zh-CN', '你好，欢迎来到 MandarinSpark', '有效期 60 分钟', '重置你 MandarinSpark 账号密码'],
  ['BM', 'ms', 'selamat datang ke MandarinSpark', 'alamat ini bagi akaun', 'Kami menerima permintaan'],
] as const) {
  test(`${language} account mail follows the owner even when the requester uses English`, async ({
    page,
    expectedConsoleErrors,
  }) => {
    const learner = newStudent('Siti 林', 'mail-' + language.toLowerCase())
    const { email, password } = learner
    const destination = 'change.' + email
    await page.goto('/auth?tab=register')
    await switchLanguage(page, label)
    await page.locator('#register-full-name').fill(learner.name)
    await page.locator('#register-email').fill(email)
    await page.locator('#register-password').fill(password)
    await page.locator('#register-confirm-password').fill(password)
    await page.getByTestId('register-consent').check()
    await page.getByTestId('register-submit').click()
    await expect(page).toHaveURL('/student/setup')
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    const signup = await nextMail(email)
    expect(signup).toContain(learner.name)
    expect(signup).toContain(greeting)
    await page.goto(localLink(signup, 'confirm-email'))
    await expect(page.getByTestId('confirm-email-done')).toContainText(email)
    await page.goto('/student/account')
    await page.getByTestId('account-change-email').click()
    const replacement = page.locator('#account-new-email')
    const current = page.locator('#account-email-password')
    const send = page.getByTestId('account-email-send')
    for (const value of [email.toUpperCase(), 'not-a-mailbox']) {
      await replacement.fill(value)
      await current.fill(password)
      await expect(page.locator('#account-new-email-error')).toBeVisible()
      await expect(send).toBeDisabled()
    }
    expectedConsoleErrors.push(failedWith(400))
    await replacement.fill(E2E_ACCOUNTS.student.email)
    await send.click()
    await expect(replacement).toHaveAttribute('aria-invalid', 'true')
    await replacement.fill(destination)
    await current.fill('Wrong-Current')
    await send.click()
    await expect(current).toHaveAttribute('aria-invalid', 'true')
    expect(inbox.some((m) => m.to === destination)).toBe(false)
    await current.fill(password)
    await send.click()
    await expect(page.getByTestId('account-email-pending')).toContainText(destination)
    const body = await nextMail(destination)
    expect(body).toContain(changeHint)
    const link = localLink(body, 'confirm-email')
    const remaining = Number(
      fixtureSql(`SELECT TIMESTAMPDIFF(SECOND,created_at,expires_at)
      FROM email_change_tokens WHERE new_email='${destination}' AND used_at IS NULL`),
    )
    expect(remaining).toBeGreaterThanOrEqual(3598)
    expect(remaining).toBeLessThanOrEqual(3600)
    fixtureSql(`UPDATE email_change_tokens SET expires_at=NOW()-INTERVAL 1 SECOND WHERE new_email='${destination}'`)
    await page.goto(link)
    await expect(page.getByTestId('confirm-email-error')).toBeVisible()
    await page.locator('.confirm-email a[href="/student/account"]').click()
    await expect(page.getByTestId('account-email-pending')).toHaveCount(0)
    await expect(page.locator('#account-email')).toHaveValue(email)
    await page.getByTestId('account-sign-out').click()
    await expect(page).toHaveURL('/')
    await switchLanguage(page, 'EN')
    await requestReset(page, email)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    const reset = await nextMail(email)
    expect(reset).toContain(resetHint)
    expect(reset).toContain('/reset-password?')
    await page.getByTestId('forgot-contact').getByRole('link').click()
    await expect(page).toHaveURL('/help#contact')
    await expect(page.locator('#help-email')).toBeVisible()
    await signIn(page, learner, '/student/account')
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    await expect(page.locator('#account-email')).toHaveValue(email)
    expect(
      fixtureSql(`SELECT preferred_language, email_verified_at IS NOT NULL FROM users WHERE email='${email}'`).trim(),
    ).toBe(language + '\t1')
    expect(fixtureSql(`SELECT COUNT(*) FROM users WHERE email='${destination}'`).trim()).toBe('0')
  })
}

// Keep the four invite actions in this fresh server window so the normal per-IP limit remains enabled.
test('a lost invitation acceptance receipt leads to sign-in without allowing the invitation to be used again', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  const email = 'acceptance.' + Date.now() + '@example.test'
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(email)
  await page.getByTestId('admin-users-send-invite').click()
  const url = await nextLink(email, 'reset-password')
  await expect(page.locator('.admin-users-invite').filter({ hasText: email })).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await page.goto(url)
  await expect(page.getByTestId('link-email')).toContainText(email)
  await page.locator('#invite-full-name').fill('Inbox Reviewer')
  await page.locator('#reset-password').fill(NEW_STUDENT_PASSWORD)
  await page.locator('#reset-confirm').fill(NEW_STUDENT_PASSWORD)
  let writes = 0
  expectedConsoleErrors.push(CONNECTION_RESET, failedWith(400))
  await page.route('**/api/v1/auth/admin-invite/accept', async (route) => {
    await resultOf(route.fetch())
    writes++
    await route.abort('connectionreset')
  })
  await page.locator('form button[type=submit]').click()
  await page.getByTestId('link-recheck').click()
  await expect(page.getByTestId('link-recheck')).toHaveCount(0)
  await expect(page.locator('main a[href="/forgot-password"]')).toHaveCount(0)
  await expect(page.locator('#invite-full-name')).toHaveCount(0)
  await page.getByTestId('link-unconfirmed-signin').click()
  await submitSignIn(page, { email, password: NEW_STUDENT_PASSWORD })
  await expect(page).toHaveURL('/admin/dashboard')
  await page.goto('/admin/users')
  await expect(page.getByTestId('admin-users-invite')).toBeVisible()
  await expect(page.locator('.admin-users-invite').filter({ hasText: email })).toHaveCount(0)
  await page.goto(url)
  await expect(page.getByTestId('link-invalid')).toBeVisible()
  expect(writes).toBe(1)
  expect(
    fixtureSql(`SELECT COUNT(*),MAX(r.name) FROM users u JOIN user_roles ur ON ur.user_id=u.id
      JOIN roles r ON r.id=ur.role_id JOIN admin_invites i ON i.email=u.email
      WHERE u.email='${email}' AND i.accepted_at IS NOT NULL AND i.cancelled_at IS NULL`).trim(),
  ).toBe('1\tADMIN')
})

test('a current-password pause keeps the account intact and recovers through its own forgot link', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Password Recovery', 'paused-change')
  await page.goto(await nextLink(learner.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toBeVisible()
  await page.goto('/student/account')
  const replacement = 'Changed-Access-2026'
  const passwordHash = () => fixtureSql(`SELECT password_hash FROM users WHERE email='${learner.email}'`).trim()
  const initial = passwordHash()
  expect(initial).toBeTruthy()
  const before = lockouts()
  const current = page.locator('#account-currentPassword')
  const change = page.getByTestId('account-change-password')
  await page.locator('#account-newPassword').fill(replacement)
  await page.locator('#account-confirmPassword').fill(replacement)
  expectedConsoleErrors.push(failedWith(400), failedWith(429))
  for (let attempt = 1; attempt <= 5; attempt++) {
    await current.fill('Wrong current password ' + attempt)
    const response = page.waitForResponse('**/api/v1/users/me/password')
    await change.click()
    expect((await response).status()).toBe(400)
    await expect(page.locator('#account-currentPassword-error')).toBeVisible()
    await expect(current).toBeFocused()
  }
  await current.fill(learner.password)
  const response = page.waitForResponse('**/api/v1/users/me/password')
  await change.click()
  const paused = await response
  expect(paused.status()).toBe(429)
  expect(Number(paused.headers()['retry-after'])).toBeGreaterThan(840)
  await expect(page.locator('#account-password-form [role=alert]')).toContainText('15 min')
  await expect(page.getByTestId('account-password-signin')).toHaveCount(0)
  expect(passwordHash() === initial).toBe(true)
  expect(lockouts()).toBe(before + 1)
  const record = fixtureSql(
    "SELECT id FROM audit_logs WHERE action_type='LOGIN_LOCKOUT' AND actor_email IS NULL AND actor_user_id IS NULL ORDER BY id DESC LIMIT 1",
  ).trim()
  expect(record).toMatch(/^\d+$/)
  await page.locator('#account-password-form a[href="/forgot-password"]').click()
  await expect(page).toHaveURL('/forgot-password')
  await page.locator('#forgot-email').fill(learner.email)
  await page.getByTestId('forgot-submit').click()
  await page.goto(await nextLink(learner.email, 'reset-password'))
  await expect(page.getByTestId('link-email')).toContainText(learner.email)
  await page.locator('#reset-password').fill(replacement)
  await page.locator('#reset-confirm').fill(replacement)
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/\/auth\?reset=done/)
  expect(passwordHash() === initial).toBe(false)
  await submitSignIn(page, { ...learner, password: replacement })
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/account')
  await expect(page.locator('#account-email')).toHaveValue(learner.email)
  await expect(page.locator('#account-currentPassword')).toHaveValue('')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/audit-log')
  await page.getByTestId('admin-audit-action').selectOption('LOGIN_LOCKOUT')
  const rows = page.getByTestId('admin-audit-row')
  await expect(rows).toHaveCount(before + 1)
  await expect(rows.first()).toContainText('Sign-in paused after failed attempts')
  await expect(rows.first()).toContainText('System')
  await expect(rows.first()).not.toContainText(learner.email)
  await rows.first().getByRole('button').click()
  await expect(page).toHaveURL((url) => url.searchParams.get('entry') === record)
  const drawer = page.getByTestId('admin-audit-drawer')
  await expect(drawer.locator('dd').first()).toHaveText('System')
  await expect(drawer).not.toContainText(learner.email)
  await page.reload()
  await expect(drawer.locator('dd').first()).toHaveText('System')
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(page.getByTestId('admin-audit-action')).toHaveValue('LOGIN_LOCKOUT')
})

test('a stale change form cannot retire a newer email link, and a reviewed replacement can be confirmed', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Mail Concurrency', 'address-race')
  await postponeSetup(page)
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  const second = otherDevice.page
  await signIn(second, learner, '/student/account')
  const staleTab = await page.context().newPage()
  await staleTab.goto('/student/account')
  const desired = 'reviewed.' + learner.email
  const first = 'first.' + learner.email
  for (const tab of [second, staleTab, page]) {
    await tab.getByTestId('account-change-email').click()
    await tab.locator('#account-new-email').fill(tab === page ? first : desired)
    await tab.locator('#account-email-password').fill(learner.password)
  }
  const change = '**/users/me/email-change'
  const issued = page.waitForResponse(change)
  await page.getByTestId('account-email-send').click()
  const { pendingChangeId } = await resultOf<EmailChangeResponse>(issued)
  const initial = await nextLink(first, 'confirm-email')
  await expect(page.getByTestId('account-email-pending')).toContainText(first)

  // An interrupted request must reconcile the competing link before a retry, even without a 409.
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(staleTab, change)
  const retry = staleTab.getByTestId('account-email-send')
  await retry.click()
  await expect(staleTab.locator('#account-email-error')).toHaveText(
    `We couldn’t confirm the request. Check ${desired} for a link before sending another request. Waiting for confirmation: ${first}`,
  )
  await expect(staleTab.locator('#account-new-email')).toHaveValue(desired)
  await expect(staleTab.getByTestId('account-email-pending')).toContainText(first)
  // Observe the retried version without issuing another link or using another rate-limit slot.
  const retriedChange = /\/users\/me\/email-change(?:\?|$)/
  await resetNextRequest(staleTab, retriedChange)
  const attempted = staleTab.waitForRequest(retriedChange)
  await retry.click()
  expect(new URL((await attempted).url()).searchParams.get('expectedChangeId')).toBe(String(pendingChangeId))
  await expect(retry).toBeEnabled()
  await staleTab.close()

  otherDevice.expectedConsoleErrors.push(failedWith(409))
  const send = second.getByTestId('account-email-send')
  const conflict = second.waitForResponse(change)
  await send.click()
  expect((await conflict).status()).toBe(409)
  await expect(second.locator('#account-email-error')).toContainText(first)
  await expect(second.locator('#account-new-email')).toHaveValue(desired)
  const owner = userId(learner.email)
  const pending = () =>
    fixtureSql('SELECT new_email FROM email_change_tokens WHERE user_id=' + owner + ' AND used_at IS NULL').trim()
  expect(pending()).toBe(first)
  expect(inbox.some((mail) => mail.to === desired)).toBe(false)

  await send.click()
  const replacement = await nextLink(desired, 'confirm-email')
  await expect(second.getByTestId('account-email-pending')).toContainText(desired)
  expect(pending()).toBe(desired)
  expectedConsoleErrors.push(failedWith(409))
  await page.getByTestId('account-email-cancel').click()
  await expect(page.getByTestId('account-email-pending')).toContainText(desired)
  expect(pending()).toBe(desired)
  otherDevice.expectedConsoleErrors.push(failedWith(400))
  await second.goto(initial)
  await expect(second.getByTestId('confirm-email-error')).toBeVisible()
  await second.goto(replacement)
  await expect(second.getByTestId('confirm-email-done')).toContainText(desired)
  await second.locator('.confirm-email a[href^="/auth"]').click()
  await expect(second).toHaveURL('/auth?email=changed')
  await submitSignIn(second, { ...learner, email: desired })
  await expect(second).toHaveURL('/student/home')
  await second
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  await expect(second.locator('#account-email')).toHaveValue(desired)
  await expect(second.getByTestId('account-email-pending')).toHaveCount(0)
  expect(pending()).toBe('')
  expect(fixtureSql('SELECT email FROM users WHERE id=' + owner).trim()).toBe(desired)
})

test('deactivating an invited admin retires their pending links and preserves the invitation another admin reissued', async ({
  page,
  otherDevice,
}) => {
  const secondary = otherDevice.page
  const delegate = newStudent('Invited Administrator', 'delegate')
  const withdrawn = 'withdrawn.' + delegate.email
  const retained = 'retained.' + delegate.email
  const invitation = (tab: Page, email: string) => tab.locator('.admin-users-invite').filter({ hasText: email })
  async function invite(tab: Page, email: string) {
    await tab.getByTestId('admin-users-invite').click()
    await tab.getByTestId('admin-users-invite-email').fill(email)
    await tab.getByTestId('admin-users-send-invite').click()
    await expect(invitation(tab, email)).toBeVisible()
    return nextLink(email, 'reset-password')
  }
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await secondary.goto(await invite(page, delegate.email))
  await expect(secondary.getByTestId('link-email')).toContainText(delegate.email)
  await secondary.locator('#invite-full-name').fill(delegate.name)
  await secondary.locator('#reset-password').fill(delegate.password)
  await secondary.locator('#reset-confirm').fill(delegate.password)
  await secondary.locator('form button[type=submit]').click()
  await expect(secondary).toHaveURL(/\/auth\?invite=done/)
  await submitSignIn(secondary, delegate)
  await expect(secondary).toHaveURL('/admin/dashboard')
  await secondary
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: /^Users/ })
    .click()
  const oldLink = await invite(secondary, withdrawn)
  const previous = await invite(secondary, retained)
  await page.reload()
  await expect(invitation(page, withdrawn)).toBeVisible()
  await invitation(page, retained).getByTestId('admin-users-resend-invite').click()
  const replacement = await nextLink(retained, 'reset-password')
  expect(replacement).not.toBe(previous)
  await page.getByTestId('admin-users-search').fill(delegate.email)
  await page.getByRole('button', { name: 'Open ' + delegate.name, exact: true }).click()
  await expect(page.getByTestId('admin-users-detail')).toContainText(delegate.email)
  await page.getByTestId('admin-users-deactivate').click()
  await expect(page.getByTestId('admin-users-impact')).toContainText('Admin invites')
  await page.getByTestId('admin-users-reason').fill('Temporary administrator handover')
  await page.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(page.getByTestId('admin-users-reactivate')).toBeVisible()
  await expect(invitation(page, withdrawn)).toHaveCount(0)
  await expect(invitation(page, retained)).toBeVisible()
  await secondary.reload()
  await expect(secondary.getByTestId('login-submit')).toBeVisible()
  await page.getByTestId('admin-users-reactivate').click()
  await expect(page.getByTestId('admin-users-deactivate')).toBeVisible()
  otherDevice.expectedConsoleErrors.push(failedWith(400))
  await secondary.goto(oldLink)
  await expect(secondary.getByTestId('link-invalid')).toBeVisible()
  await secondary.goto(replacement)
  await expect(secondary.getByTestId('link-email')).toContainText(retained)
  expect(
    fixtureSql(`SELECT email, cancelled_at IS NOT NULL FROM admin_invites
    WHERE email IN ('${withdrawn}','${retained}') ORDER BY email`)
      .trim()
      .split(/\r?\n/),
  ).toEqual([retained + '\t0', withdrawn + '\t1'])
  await invitation(page, retained).getByTestId('admin-users-cancel-invite').click()
  await expect(invitation(page, retained)).toHaveCount(0)
  await signIn(secondary, delegate, '/admin/users')
  await expect(secondary.getByTestId('admin-users-row').filter({ hasText: delegate.email })).toContainText('Active')
  await expect(invitation(secondary, withdrawn)).toHaveCount(0)
  await expect(invitation(secondary, retained)).toHaveCount(0)
})
