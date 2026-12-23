import { execFileSync } from 'node:child_process'

import { NEW_STUDENT_PASSWORD } from './accounts'
import { CONNECTION_RESET, expect, registerStudent, signIn, signOut, test } from './support'

// Dual-role users exist in the data model but there is no public role-grant endpoint. This fixture is
// limited to a newly registered disposable user and the loopback Playwright database.
test('an account with both roles can reach either workspace from Account without signing out', async ({ page }) => {
  const name = 'Workspace Learner'
  const email = await registerStudent(page, name, 'workspaces')
  const account = { name, email, password: NEW_STUDENT_PASSWORD }
  await expect(page).toHaveURL(/\/student\/setup/)
  await page.goto('/student/account')
  const link = page.getByTestId('account-switch-workspace')
  await expect(page.getByTestId('account-delete')).toBeVisible()
  await expect(link).toHaveCount(0)
  await signOut(page, account)
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env
  if (!['localhost', '127.0.0.1'].includes(DB_HOST ?? 'localhost') || !DB_USERNAME || !DB_PASSWORD) {
    throw new Error('The dual-role fixture requires local disposable database credentials')
  }
  if (!/^e2e\.workspaces\.\d+@example\.test$/.test(email)) throw new Error('Unexpected fixture address')
  function fixture(sql: string) {
    execFileSync(
      'mysql',
      [
        '--no-defaults',
        '--host=127.0.0.1',
        '--port=' + (DB_PORT ?? '3307'),
        '--user=' + DB_USERNAME,
        'ai_chinese_learning_e2e',
      ],
      {
        env: { ...process.env, MYSQL_PWD: DB_PASSWORD },
        input: sql,
      },
    )
  }
  try {
    fixture(
      `INSERT INTO user_roles (user_id,role_id) SELECT u.id,r.id FROM users u CROSS JOIN roles r WHERE u.email='${email}' AND r.name='ADMIN';`,
    )
    await signIn(page, account)
    await expect(page).toHaveURL(/\/admin\/dashboard$/)
    for (const [from, to, label] of [
      ['admin', '/student/home', 'Learner'],
      ['student', '/admin/dashboard', 'Admin'],
    ] as const) {
      await page.getByTestId('topbar-account').click()
      await expect(page).toHaveURL((url) => url.pathname === '/' + from + '/account')
      await expect(page.getByTestId('account-pref-daily-summary')).toBeVisible()
      await expect(page.getByTestId('account-hints')).toBeVisible()
      await expect(page.getByTestId('account-delete')).toHaveCount(0)
      await expect(link).toHaveAttribute('href', to)
      await link.click()
      if (from === 'admin') {
        // First visit to learner Home still honours onboarding for an account with both roles.
        await expect(page).toHaveURL(/\/student\/setup$/)
        await page.getByRole('button', { name: 'Set up later' }).click()
        await page.getByTestId('confirm-dialog-confirm').click()
      }
      await expect(page).toHaveURL((url) => url.pathname === to)
      await expect(page.getByTestId('sidebar-role')).toHaveText(label)
      await page.reload()
      await expect(page.getByTestId('sidebar-role')).toHaveText(label)
    }
    await signOut(page, account)
  } finally {
    fixture(
      `DELETE ur FROM user_roles ur JOIN users u ON u.id=ur.user_id JOIN roles r ON r.id=ur.role_id WHERE u.email='${email}' AND r.name='ADMIN';`,
    )
  }
})

test('a missing lesson download after joining can be reopened without enrolling twice', async ({
  page,
  expectedConsoleErrors,
}) => {
  await registerStudent(page, 'Lesson Recovery', 'lesson-recovery')
  await expect(page).toHaveURL('/student/setup')
  const lesson = '/student/classes/1/lessons/1'
  await page.goto('/unauthorized?redirect=' + encodeURIComponent(lesson))
  let joins = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/students/classes/1/join')) joins++
  })
  expectedConsoleErrors.push(CONNECTION_RESET)
  const lessonDownload = '**/assets/StudentClassLessonPage-*.js'
  await page.route(lessonDownload, (route) => route.abort('connectionreset'))
  await page.getByTestId('system-join').click()
  const reopen = page.getByTestId('system-open-lesson')
  await expect(reopen).toBeVisible()
  await expect(page).not.toHaveURL(lesson)
  await page.unroute(lessonDownload)
  await reopen.click()
  await expect(page).toHaveURL(lesson)
  await expect(page.getByTestId('quiz-start')).toBeVisible()
  expect(joins).toBe(1)
})

test('signing out hides private data and keeps a working sign-in link while the public page is stalled', async ({
  page,
}) => {
  await registerStudent(page, 'Private Workspace', 'workspace-exit')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/account')
  await expect(page.locator('#account-name')).toHaveValue('Private Workspace')
  // Hold the lazy route download until the user leaves the page.
  let release!: () => void
  const stalled = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/assets/LandingPage-*.js',
    async (route) => {
      await stalled
      await route.continue()
    },
    { times: 1 },
  )
  try {
    await page.getByRole('button', { name: 'Sign out' }).click()
    const fallback = page.locator('.route-fallback a[href="/auth"]')
    await expect(fallback).toBeVisible()
    await expect(page.locator('#account-name')).toHaveCount(0)
    await fallback.click()
    await expect(page.getByTestId('login-submit')).toBeVisible()
  } finally {
    release()
  }
  await page.goto('/student/account')
  await expect(page).toHaveURL(/\/auth\?redirect=/)
})
