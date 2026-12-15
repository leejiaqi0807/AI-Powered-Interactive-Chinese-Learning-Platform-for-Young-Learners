import {
  test as base,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from '@playwright/test'

import { E2E_BACKEND_PORT, NEW_STUDENT_PASSWORD, type E2eAccount } from './accounts'

export { expect }

export const CONNECTION_RESET = /^Failed to load resource: net::ERR_(CONNECTION_RESET|FAILED)/
export const CONFLICT = /^Failed to load resource: the server responded with a status of 409\b/

// Each test can allow its own network errors. Only unauthenticated 401 checks are expected suite-wide.
export const test = base.extend<{ expectedConsoleErrors: RegExp[] }>({
  expectedConsoleErrors: async ({ browserName }, use) => {
    await use(
      browserName === 'chromium' ? [/^Failed to load resource: the server responded with a status of 401\b/] : [],
    )
  },
  context: async ({ context, expectedConsoleErrors }, use) => {
    const failures: string[] = []
    context.on('weberror', (event) => {
      const error = event.error()
      failures.push('pageerror: ' + (error.stack ?? error.message))
    })
    context.on('console', (message) => {
      if (message.type() !== 'error') return
      const text = message.text()
      if (!expectedConsoleErrors.some((pattern) => pattern.test(text))) failures.push('console.error: ' + text)
    })
    await use(context)
    expect(failures, 'Unexpected browser runtime or console errors').toEqual([])
  },
})

/** The backend API, called directly (not through the Vite proxy) by the authorisation checks. */
export const API_BASE_URL = `http://127.0.0.1:${E2E_BACKEND_PORT}/api/v1`

/** The first number a pattern captures in a text on the page. */
export async function numberIn(text: string | Promise<string | null>, pattern: RegExp): Promise<number> {
  const captured = pattern.exec((await text) ?? '')?.[1]
  const value = Number(captured)
  if (!captured || !Number.isFinite(value)) {
    throw new Error(`Expected ${pattern} to capture a number in the page text`)
  }
  return value
}

/** Fills in and submits the sign-in form of the page that is open (/auth, possibly with a redirect). */
export async function submitSignIn(page: Page, account: { email: string; password: string }): Promise<void> {
  // The labels end in a required mark ("Password*"); /^Password/ also keeps clear of the "Show password" button.
  await page.getByLabel(/^Email address/).fill(account.email)
  await page.getByLabel(/^Password/).fill(account.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

/** Signs in through the sign-in page and waits until the app leaves it (landing on `redirect` when provided). */
export async function signIn(page: Page, account: E2eAccount, redirect?: string): Promise<void> {
  await page.goto(redirect ? `/auth?redirect=${encodeURIComponent(redirect)}` : '/auth')
  await submitSignIn(page, account)
  await expect(page).not.toHaveURL(/\/auth/)
  if (redirect) {
    const expectedPath = redirect.split(/[?#]/, 1)[0]
    await expect(page).toHaveURL((url) => url.pathname === expectedPath)
  }
}

/** Signs out from the Account page (opened from the user chip in the header) and checks the visitor landing page. */
export async function signOut(page: Page, account: E2eAccount): Promise<void> {
  await page
    .getByRole('banner')
    .getByRole('link', { name: `Account: ${account.name}`, exact: true })
    .click()
  await expect(page).toHaveURL(/\/(student|admin)\/account$/)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
}

/** The signed-in shell's sidebar navigation. */
export function sidebar(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Main' })
}

/** Focus mode (lesson player, review, setup, class activity, quiz): the task fills the screen, without the sidebar. */
export async function expectFocusMode(page: Page): Promise<void> {
  await expect(sidebar(page)).toHaveCount(0)
}

/**
 * The focus-mode or confirm "Leave …?" step (ConfirmDialog): an alert dialog with `stay` (default "Keep going") on the
 * left, which has the focus so Enter never leaves by accident, and `leave` on the right.
 */
export async function expectLeaveStep(page: Page, title: string, leave: string, stay = 'Keep going'): Promise<Locator> {
  const dialog = page.getByRole('alertdialog', { name: title })
  await expect(dialog).toBeVisible()
  // The header's × backs out too; the footer holds the two choices.
  await expect(dialog.locator('.overlay-footer').getByRole('button')).toHaveText([stay, leave])
  await expect(dialog.getByRole('button', { name: stay })).toBeFocused()
  return dialog
}

/** The toast of a page, found by its message. */
export function toast(page: Page, message: string): Locator {
  return page.getByRole('status').filter({ hasText: message })
}

/** Registers the named learner through the form and returns their new email address. */
export async function registerStudent(page: Page, name: string, label: string): Promise<string> {
  const email = `e2e.${label}.${Date.now()}@example.test`
  await page.goto('/auth?tab=register')
  await expect(page.getByRole('tab', { name: 'Create account' })).toHaveAttribute('aria-selected', 'true')
  await page.getByLabel(/^Full name/).fill(name)
  await page.getByLabel(/^Email address/).fill(email)
  await page.getByLabel(/^Password/).fill(NEW_STUDENT_PASSWORD)
  await page.getByLabel(/^Confirm password/).fill(NEW_STUDENT_PASSWORD)
  await page.getByRole('checkbox', { name: /^I am 18 or older and agree to the Terms of Service/ }).check()
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  return email
}

/** Switches the interface language with the EN / BM / 中文 switch of the header. */
export async function switchLanguage(page: Page, label: 'EN' | 'BM' | '中文'): Promise<void> {
  // The visible label stays the same in every language; the rest of the accessible name is translated.
  await page.getByRole('button', { name: new RegExp(`^${label}, `) }).click()
}

/** Signs in through the API and returns the Authorization header (`data.token` of POST /auth/login) for direct calls. */
export async function apiAuthHeaders(request: APIRequestContext, account: E2eAccount): Promise<Record<string, string>> {
  const response = await request.post(`${API_BASE_URL}/auth/login`, {
    data: { email: account.email, password: account.password },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { data: { token: string } }
  expect(body.data.token).toMatch(/\S/)
  return { Authorization: `Bearer ${body.data.token}` }
}

/** Runs an authenticated API teardown call on a best-effort basis without masking a test's primary failure. */
export async function bestEffortApi(
  request: APIRequestContext,
  account: E2eAccount,
  run: (headers: Record<string, string>) => Promise<APIResponse>,
): Promise<void> {
  try {
    const response = await run(await apiAuthHeaders(request, account))
    if (!response.ok()) {
      console.warn(`bestEffortApi teardown returned non-OK status: ${response.status()}`)
    }
  } catch (error) {
    // Best-effort teardown: log visibly without masking the primary test failure.
    console.warn('bestEffortApi teardown failed:', error)
  }
}
