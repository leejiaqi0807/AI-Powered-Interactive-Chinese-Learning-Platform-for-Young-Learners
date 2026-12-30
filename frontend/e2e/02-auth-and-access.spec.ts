import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import {
  CONNECTION_RESET,
  API_BASE_URL,
  apiAuthHeaders,
  expect,
  failedWith,
  registerStudent,
  resetNextRequest,
  resultOf,
  saveLanguage,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  switchLanguage,
  test,
  vary,
} from './support'

/** Checks the sidebar links, in order; a link may carry a count badge ("Practice 6"). */
async function expectSidebarItems(page: Page, labels: readonly string[]): Promise<void> {
  const pattern = (label: string) => new RegExp(`^${label}\\s*\\d*$`)
  await expect(sidebar(page).getByRole('link')).toHaveText(labels.map(pattern))
}

test('a failed first page import offers a retry at the same sign-in destination', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/assets\/PublicLayout-[^/]+\.css$/)
  const destination = '/auth?redirect=%2Fstudent%2Fclasses%2Ffind'
  await page.goto(destination)
  const notice = page.getByRole('alert')
  await expect(notice).toContainText('We couldn’t open that page')
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByLabel(/^Email address/)).toBeVisible()
  await expect(page).toHaveURL(destination)
})

test('paused email is visible before a reset, an account change or an admin invitation', async ({ page }) => {
  await page.goto('/forgot-password')
  await expect(page.locator('#forgot-paused')).toBeVisible()
  await expect(page.getByTestId('forgot-submit')).toBeDisabled()
  await signIn(page, E2E_ACCOUNTS.admin)
  await page.goto('/admin/account')
  await expect(page.getByTestId('account-change-email')).toBeDisabled()
  await page.goto('/admin/users')
  await expect(page.getByTestId('admin-users-invite')).toBeDisabled()
  await expect(page.locator('#invites-paused')).toBeVisible()
})

test('a missing reset-request response offers inbox guidance without revealing account status', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await vary(page, 'public/platform-settings', { emailDeliveryAvailable: true })
  await page.goto('/forgot-password')
  await resetNextRequest(page, '**/api/v1/auth/forgot-password')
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
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(failedWith(503))
  // Signs the browser in without opening a page: the app then has only the session cookie to start from.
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

test('a service outage after sign-in lets the learner return to the interrupted page', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(failedWith(503))
  await signIn(page, E2E_ACCOUNTS.student)
  const target = '/student/learn?unit=2'
  for (const endpoint of ['students/learn/path', 'health']) {
    await page.route(`**/api/v1/${endpoint}`, (route) => route.fulfill({ status: 503, json: { success: false } }), {
      times: 1,
    })
  }
  await page.goto(target)
  await expect(page.getByRole('heading', { name: 'Can’t reach MandarinSpark' })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(target)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page).toHaveURL(target)
  await expect(page.getByRole('heading', { name: 'HSK 1 (Basic)' })).toBeVisible()
})

/** A section root has exactly one h1, named after the page but only there for assistive technology (sr-only). */
async function expectHiddenPageTitle(page: Page, title: string): Promise<void> {
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(title)
  await expect(heading).toHaveCount(1)
  await expect(heading).toHaveClass(/sr-only/)
  const box = await heading.boundingBox()
  expect(box, `the h1 "${title}" is laid out`).not.toBeNull()
  expect(box?.width, `the h1 "${title}" takes no room`).toBeLessThanOrEqual(1)
}

// Home page and sidebar of each role (frontend/src/config/navigation.ts). There are two roles: learners and admins.
const ROLES = [
  {
    role: 'learner',
    account: E2E_ACCOUNTS.student,
    home: '/student/home',
    sidebar: ['Home', 'Learn', 'Practice', 'AI Helper', 'Classes', 'Progress', 'Support'],
    pages: [
      ['/student/home', 'Welcome back, Amira'],
      ['/student/learn', 'Learn'],
      ['/student/practice/flashcards', 'Practice'],
      ['/student/ai/talk', 'AI Helper'],
      ['/student/classes', 'My classes'],
      ['/student/classes/find', 'Find classes'],
      ['/student/progress', 'Progress'],
      ['/student/support', 'Support'],
    ],
  },
  {
    role: 'admin',
    account: E2E_ACCOUNTS.admin,
    home: '/admin/dashboard',
    sidebar: ['Dashboard', 'Users', 'Content', 'AI', 'Support', 'Analytics', 'Audit log'],
    pages: [
      ['/admin/dashboard', 'Dashboard'],
      ['/admin/users', 'Users'],
      ['/admin/content', 'Classes'],
      ['/admin/ai', 'AI reports'],
      ['/admin/support', 'Support'],
      ['/admin/analytics', 'Analytics'],
      ['/admin/audit-log', 'Audit log'],
    ],
  },
] as const

for (const { role, account, home, sidebar } of ROLES) {
  test(`the ${role} signs in, lands on their home with their sidebar, and signs out`, async ({ page }) => {
    await signIn(page, account)

    await expect(page).toHaveURL(home)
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
  await page.goto('/student/account')
  const name = page.locator('#account-name')
  await expect(name).toHaveValue('Siti Hassan')

  const otherTab = await context.newPage()
  await otherTab.goto('/student/account')
  await expect(otherTab.locator('#account-name')).toHaveValue('Siti Hassan')
  await saveLanguage(otherTab, 'BM', 'ms')

  await name.fill('Siti Aminah')
  const nameSaved = page.waitForResponse('**/api/v1/users/me/profile')
  await page.getByTestId('account-save').click()
  expect(await resultOf(nameSaved)).toMatchObject({ fullName: 'Siti Aminah', preferredLanguage: 'ms' })
  const updatedAccountLink = page.getByRole('banner').getByRole('link', { name: 'Account: Siti Aminah', exact: true })
  await expect(updatedAccountLink).toBeVisible()
  await expect(updatedAccountLink).toContainText('Siti Aminah')
  await page.reload()
  await expect(page.locator('#account-name')).toHaveValue('Siti Aminah')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ms')
})

test('registration rejects ideographic spaces alone and keeps them within a password', async ({ page }) => {
  await page.goto('/auth?tab=register')
  const password = page.locator('#register-password')
  const spaces = '\u3000'.repeat(8)
  await password.fill(spaces)
  await password.blur()
  await expect(page.locator('#register-password-error')).toHaveText('Enter a password.')
  await expect(page.getByTestId('register-submit')).toBeDisabled()
  await password.fill(spaces + 'A')
  await expect(page.locator('#register-password-error')).toHaveCount(0)
  await expect(password).toHaveValue(spaces + 'A')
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

for (const [role, account, other, path] of [
  ['admin', E2E_ACCOUNTS.admin, E2E_ACCOUNTS.student, '/student/home'],
  ['learner', E2E_ACCOUNTS.student, E2E_ACCOUNTS.admin, '/admin/dashboard'],
] as const) {
  test(`a ${role} gets the No access page for the other role's pages, and another account can sign in to them`, async ({
    page,
  }) => {
    await signIn(page, account)

    await page.goto(path)
    // The refused page rides along, so "Use another account" can sign in to it.
    await expect(page).toHaveURL(`/unauthorized?redirect=${path}`)
    await expect(page.getByRole('heading', { name: 'You don’t have access to this page' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Go to my home' })).toBeVisible()

    await page.getByRole('button', { name: 'Use another account' }).click()
    await expect(page.getByTestId('login-submit')).toBeVisible()
    // The first account is signed out: the page still asks who signs in when it is loaded again.
    await page.reload()
    await submitSignIn(page, other)
    await expect(page).toHaveURL(path)
  })
}

test.describe('page titles', () => {
  // A section root starts with its tabs or content, so its one h1 only speaks to assistive technology.
  for (const { role, account, pages } of ROLES) {
    test(`the ${role}’s section roots keep one h1 for assistive technology`, async ({ page }) => {
      await signIn(page, account)
      for (const [path, title] of pages) {
        await page.goto(path)
        await expectHiddenPageTitle(page, title)
      }
    })
  }

  test('the plan header shows its title once and links back to Progress', async ({ page }) => {
    await signIn(page, E2E_ACCOUNTS.student)
    await page.goto('/student/progress/plan')

    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toHaveText('My learning plan')
    const header = page.locator('.page-header')
    await expect(header.getByText('My learning plan', { exact: true })).toHaveCount(1)
    await expect(header.getByRole('link', { name: 'Progress', exact: true })).toHaveAttribute(
      'href',
      '/student/progress',
    )
    await expect(title).not.toHaveClass(/sr-only/)
    const box = await title.boundingBox()
    expect(box).not.toBeNull()
    expect(box?.width).toBeGreaterThan(1)
  })
})

test.describe('backend authorisation', () => {
  const endpoints = [
    { path: '/admin/users', learner: 403, admin: 200 },
    { path: '/admin/classes', learner: 403, admin: 200 },
    { path: '/students/classes', learner: 200, admin: 403 },
    { path: '/ai/status', learner: 200, admin: 403 },
  ] as const

  for (const { role, account } of ROLES) {
    test(`the ${role} can only use APIs for their role`, async ({ request }) => {
      const headers = await apiAuthHeaders(request, account)
      for (const endpoint of endpoints) {
        const response = await request.get(API_BASE_URL + endpoint.path, { headers })
        expect(response.status(), endpoint.path).toBe(endpoint[role])
      }
    })
  }

  test('a request without a token is unauthorised', async ({ request }) => {
    for (const { path } of endpoints) {
      const response = await request.get(API_BASE_URL + path)
      expect(response.status(), path).toBe(401)
    }
  })
})
