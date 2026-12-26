import { E2E_ACCOUNTS } from './accounts'
import { CONNECTION_RESET, expect, signIn, test } from './support'

// Fail only the first download. The user resumes the same page with the original role and server data.
const entries = [
  ['public', '/classes', 'public/classes', '.class-catalogue-card-link'],
  ['student', '/student/home', 'students/home', '$home-next'],
  ['student', '/student/learn', 'students/today', '$daily-goal'],
  ['student', '/student/practice/listening', 'students/practice/listening/sets/1', '$listening-player'],
  ['student', '/student/practice/revision', 'students/mistakes', '$revision-row'],
  ['student', '/student/classes', 'students/classes', '$my-class-next'],
  ['student', '/student/classes/1', 'students/classes/1', '$leave-class'],
  [
    'student',
    '/student/classes/1/lessons/1/activities/matching/6',
    'students/classes/activities/matching/6',
    '.class-matching',
  ],
  ['student', '/student/progress', 'students/progress/overview', '$xp-level'],
  ['student', '/student/progress', 'students/progress/skills', '.progress-skills-foot'],
  ['student', '/student/notifications', 'notifications', '$notification-item'],
  ['admin', '/admin/dashboard', 'admin/dashboard', '[data-testid^=admin-home-queue-]'],
  ['admin', '/admin/analytics', 'admin/analytics', '$admin-insights-users'],
  ['admin', '/admin/users', 'admin/users', '$admin-users-row'],
  ['admin', '/admin/ai/usage', 'admin/ai/usage/summary', '.admin-ai-totals'],
  ['admin', '/admin/notifications', 'notifications', '$notification-item'],
] as const

for (const [role, entry, path, selector] of entries) {
  test(`${role} retries ${path} after the initial download fails at ${entry}`, async ({
    page,
    expectedConsoleErrors,
  }) => {
    const endpoint = '/api/v1/' + path
    let failures = 0
    expectedConsoleErrors.push(CONNECTION_RESET)
    await page.route(
      (url) => url.pathname === endpoint,
      async (route) => {
        failures++
        await route.abort('connectionreset')
      },
      { times: 1 },
    )
    if (role === 'public') await page.goto(entry)
    else await signIn(page, E2E_ACCOUNTS[role], entry)
    const content = (selector.startsWith('$') ? page.getByTestId(selector.slice(1)) : page.locator(selector)).first()
    const retry = page.getByRole('button', { name: 'Try again', exact: true })
    await expect(retry).toBeVisible()
    await expect(content).toBeHidden()
    expect(failures).toBe(1)
    const loaded = page.waitForResponse(
      (response) => new URL(response.url()).pathname === endpoint && response.request().method() === 'GET',
    )
    await retry.click()
    expect((await loaded).status()).toBe(200)
    await expect(retry).toBeHidden()
    await expect(content).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === entry)
  })
}
