import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  expect,
  registerStudent,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  switchLanguage,
  test,
} from './support'

/** Checks the sidebar links, in order; a link may carry a count badge ("Practice 6"). */
async function expectSidebarItems(page: Page, labels: readonly string[]): Promise<void> {
  const pattern = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\d*$`)
  await expect(sidebar(page).getByRole('link')).toHaveText(labels.map(pattern))
}

test('a missing reset-request response offers inbox guidance without revealing account status', async ({
  page,
  allowConsoleError,
}) => {
  allowConsoleError(/^Failed to load resource: net::ERR_(CONNECTION_RESET|FAILED)/)
  await page.goto('/forgot-password')
  await page.route('**/api/v1/auth/forgot-password', (route) => route.abort('connectionreset'), { times: 1 })
  await page.getByLabel(/^Email address/).fill('reset-receipt@example.test')
  await page.getByRole('button', { name: 'Send reset link' }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Check your inbox and spam folder before requesting another link.')
  await expect(page.getByTestId('forgot-sent')).toHaveCount(0)
  await switchLanguage(page, '中文')
  await expect(alert).toContainText('只有最新的链接有效。')
})

test('retries a protected link after both session restoration and service health are unavailable', async ({
  page,
  allowConsoleError,
}) => {
  allowConsoleError(/^Failed to load resource: the server responded with a status of 503\b/)
  await apiAuthHeaders(page.request, E2E_ACCOUNTS.student)
  const target = '/student/learn?unit=2'
  let offline = true
  let healthChecks = 0
  await page.route('**/api/v1/auth/refresh', (route) =>
    offline ? route.fulfill({ status: 503, json: { success: false } }) : route.continue(),
  )
  await page.route('**/api/v1/health', (route) => {
    healthChecks++
    return offline ? route.fulfill({ status: 503, json: { success: false } }) : route.continue()
  })

  await page.goto(target)
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  await retry.click()
  await expect(page.getByTestId('system-still-down')).toContainText('Still unavailable')
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(target)
  expect(healthChecks).toBe(1)

  offline = false
  await retry.click()
  await expect(page).toHaveURL(target)
  await expect(sidebar(page)).toBeVisible()
})

test('a mid-session service outage returns the learner to the complete Home bookmark after recovery', async ({
  page,
  context,
  allowConsoleError,
}) => {
  allowConsoleError(/^Failed to load resource: the server responded with a status of 503\b/)
  const target = '/student/home?from=bookmark#today'
  await signIn(page, E2E_ACCOUNTS.student, target)
  const greeting = page.getByRole('heading', { name: 'Welcome back, Amira', level: 1 })
  await expect(greeting).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByTestId('home-offline')).toBeVisible()
  const outage = { status: 503, json: { success: false } }
  await page.route('**/api/v1/students/home', (route) => route.fulfill(outage), { times: 1 })
  await page.route('**/api/v1/health', (route) => route.fulfill(outage), { times: 1 })

  // Reconnection refreshes the currently open Home and a failed health check confirms the outage.
  await context.setOffline(false)
  await expect(page.getByRole('heading', { name: 'Can’t reach MandarinSpark' })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(target)
  const healthy = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/health')
  const home = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/students/home')
  await page.getByRole('button', { name: 'Try again' }).click()
  expect((await healthy).ok()).toBe(true)
  expect((await home).ok()).toBe(true)
  await expect(page).toHaveURL(target)
  await expect(greeting).toBeVisible()
})

async function expectPageTitle(page: Page, title: string, visible = false): Promise<void> {
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(title)
  await expect(heading).toHaveCount(1)
  if (visible) {
    await expect(heading).not.toHaveClass(/sr-only/)
    await expect(heading).toBeVisible()
    return
  }
  await expect(heading).toHaveClass(/sr-only/)
  const box = await heading.boundingBox()
  expect(box, `the h1 "${title}" is laid out`).not.toBeNull()
  expect(box!.width, `the h1 "${title}" takes no room`).toBeLessThanOrEqual(1)
}

// Home page and sidebar of each role (frontend/src/config/navigation.ts). There are two roles: learners and admins.
const ROLES = [
  {
    role: 'learner',
    account: E2E_ACCOUNTS.student,
    home: '/student/home',
    sidebar: ['Home', 'Learn', 'Practice', 'AI Helper', 'Classes', 'Progress'],
  },
  {
    role: 'admin',
    account: E2E_ACCOUNTS.admin,
    home: '/admin/dashboard',
    sidebar: ['Dashboard', 'Users', 'Content', 'AI', 'Support', 'Analytics', 'Audit log'],
  },
] as const

for (const { role, account, home, sidebar } of ROLES) {
  test(`the ${role} signs in, lands on their home with their sidebar, and signs out`, async ({ page }) => {
    await signIn(page, account)

    await expect(page).toHaveURL(new RegExp(`${home}$`))
    await expect(page.getByRole('heading', { level: 1 })).toBeAttached()
    const accountLink = page.getByRole('banner').getByRole('link', { name: `Account: ${account.name}`, exact: true })
    await expect(accountLink).toBeVisible()
    await expect(accountLink).toContainText(account.name)
    await expectSidebarItems(page, sidebar)

    await signOut(page, account)
  })
}

test('saving a name in an open tab keeps the language chosen in another tab', async ({ page, context }) => {
  await registerStudent(page, 'Siti Hassan', 'profile')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/account')
  const name = page.locator('#account-name')
  await expect(name).toHaveValue('Siti Hassan')

  const otherTab = await context.newPage()
  await otherTab.goto('/student/account')
  await expect(otherTab.locator('#account-name')).toHaveValue('Siti Hassan')
  const profilePath = '/api/v1/users/me/profile'
  const languageSaved = otherTab.waitForResponse(
    (response) => response.url().endsWith(profilePath) && response.request().method() === 'PUT',
  )
  await switchLanguage(otherTab, 'BM')
  expect((await languageSaved).ok()).toBe(true)

  await name.fill('Siti Aminah')
  const nameSaved = page.waitForResponse(
    (response) => response.url().endsWith(profilePath) && response.request().method() === 'PUT',
  )
  await page.getByTestId('account-save').click()
  const response = await nameSaved
  expect(response.ok()).toBe(true)
  expect((await response.json()).data).toMatchObject({ fullName: 'Siti Aminah', preferredLanguage: 'ms' })
  const updatedAccountLink = page.getByRole('banner').getByRole('link', { name: 'Account: Siti Aminah', exact: true })
  await expect(updatedAccountLink).toBeVisible()
  await expect(updatedAccountLink).toContainText('Siti Aminah')
  await page.reload()
  await expect(page.locator('#account-name')).toHaveValue('Siti Aminah')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ms')
})

test('a wrong password shows an error on the sign-in page', async ({ page }) => {
  await page.goto('/auth')
  await submitSignIn(page, { email: 'chen.hao@fyp.local', password: 'Not-The-Right-Password-1' })

  await expect(page.getByRole('alert')).toContainText('The email or password is incorrect.')
  await expect(page).toHaveURL(/\/auth$/)
})

test('a visitor opening a learner page signs in first and is sent back to it', async ({ page }) => {
  await page.goto('/student/home')
  await expect(page).toHaveURL(/\/auth\?redirect=\/student\/home$/)

  await submitSignIn(page, E2E_ACCOUNTS.student)
  await expect(page).toHaveURL(/\/student\/home$/)
})

for (const [role, account, path] of [
  ['admin', E2E_ACCOUNTS.admin, '/student/home'],
  ['learner', E2E_ACCOUNTS.student, '/admin/dashboard'],
] as const) {
  test(`a ${role} gets the No access page for the other role's pages`, async ({ page }) => {
    await signIn(page, account)

    await page.goto(path)
    // The refused page rides along, so "Use another account" can sign in to it.
    await expect(page).toHaveURL(`/unauthorized?redirect=${path}`)
    await expect(page.getByRole('heading', { name: 'You don’t have access to this page' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Go to my home' })).toBeVisible()
  })
}

test('the teacher, live-session and learner support pages are gone', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.student)
  for (const path of ['/teacher/dashboard', '/student/classes/live', '/student/support']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page could not be found')
  }
})

test.describe('page titles', () => {
  const SECTION_ROOTS = [
    {
      role: 'learner',
      account: E2E_ACCOUNTS.student,
      pages: [
        ['/student/home', 'Welcome back, Amira', true],
        ['/student/learn', 'Your learning path', true],
        ['/student/practice/flashcards', 'Practice', true],
        ['/student/ai/talk', 'AI Helper', true],
        ['/student/classes', 'Classes', true],
        ['/student/classes/find', 'Classes', true],
        ['/student/progress', 'Progress', true],
      ],
    },
    {
      role: 'admin',
      account: E2E_ACCOUNTS.admin,
      pages: [
        ['/admin/dashboard', 'Dashboard', true],
        ['/admin/users', 'Users', true],
        ['/admin/content', 'Classes', true],
        ['/admin/ai', 'AI reports', true],
        ['/admin/support', 'Support', true],
        ['/admin/analytics', 'Analytics', true],
        ['/admin/audit-log', 'Audit log', true],
      ],
    },
  ] as const

  for (const { role, account, pages } of SECTION_ROOTS) {
    test(`the ${role}’s section roots keep one h1 for assistive technology`, async ({ page }) => {
      await signIn(page, account)
      for (const [path, title, visible] of pages) {
        await page.goto(path)
        await expectPageTitle(page, title, visible)
      }
    })
  }

  test('the plan header shows its title once and links back to Progress', async ({ page }) => {
    await signIn(page, E2E_ACCOUNTS.student)
    await page.goto('/student/progress/plan')

    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toHaveText('My learning plan')
    const header = title.locator('xpath=ancestor::header[1]')
    await expect(header.getByText('My learning plan', { exact: true })).toHaveCount(1)
    await expect(header.getByRole('link', { name: 'Progress', exact: true })).toHaveAttribute(
      'href',
      '/student/progress',
    )
    await expect(title).not.toHaveClass(/sr-only/)
    const box = await title.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThan(1)
  })
})

test.describe('backend authorisation', () => {
  const ADMIN_API = `${API_BASE_URL}/admin/users`
  const AUTHORING_API = `${API_BASE_URL}/admin/classes`
  const LEARNER_API = `${API_BASE_URL}/students/classes`
  const AI_STATUS_API = `${API_BASE_URL}/ai/status`

  test('a learner token is refused by the admin and class-authoring APIs', async ({ request }) => {
    const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.student)

    expect((await request.get(ADMIN_API, { headers })).status()).toBe(403)
    expect((await request.get(AUTHORING_API, { headers })).status()).toBe(403)
    expect((await request.get(LEARNER_API, { headers })).status()).toBe(200)
  })

  test('an admin token is accepted by the admin and class-authoring APIs and refused by learner APIs', async ({
    request,
  }) => {
    const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)

    expect((await request.get(ADMIN_API, { headers })).status()).toBe(200)
    expect((await request.get(AUTHORING_API, { headers })).status()).toBe(200)
    expect((await request.get(LEARNER_API, { headers })).status()).toBe(403)
    expect((await request.get(AI_STATUS_API, { headers })).status()).toBe(403)
  })

  test('the teacher API and teacher sign-up no longer exist', async ({ request }) => {
    const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
    expect((await request.get(`${API_BASE_URL}/teachers/classes`, { headers })).status()).toBe(404)
    expect((await request.post(`${API_BASE_URL}/auth/register/teacher`, { headers, data: {} })).status()).toBe(404)
    // Unauthenticated callers are rejected before routing (not whitelisted as a public registration endpoint).
    expect((await request.post(`${API_BASE_URL}/auth/register/teacher`, { data: {} })).status()).toBe(401)
  })

  test('a request without a token is unauthorised', async ({ request }) => {
    expect((await request.get(ADMIN_API)).status()).toBe(401)
    expect((await request.get(AUTHORING_API)).status()).toBe(401)
    expect((await request.get(LEARNER_API)).status()).toBe(401)
    expect((await request.get(AI_STATUS_API)).status()).toBe(401)
  })
})
