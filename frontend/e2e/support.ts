import { readFile } from 'node:fs/promises'

import {
  test as base,
  expect,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
  type Route,
} from '@playwright/test'

import type { AdminClassPage, LessonEditor } from '../src/types/adminClasses'
import type { ApiResponse, AuthResponse } from '../src/types/api'
import type { AdminLearningPath } from '../src/types/learn'
import { E2E_BACKEND_PORT, E2E_FRONTEND_URL, NEW_STUDENT_PASSWORD, type E2eAccount } from './accounts'
import { fixtureCalls, seedPermissions } from './localDatabase'
import { observeBrowser } from './observe'

export { expect }

/** A save button is disabled both during the request and when there are no changes left to save. */
export async function saveAndWait(button: Locator) {
  await button.click()
  await expect(button).not.toHaveAttribute('aria-busy', 'true')
  await expect(button).toBeDisabled()
}

/** What Chromium logs for a request that the server answered with this error status. */
export function failedWith(status: number): RegExp {
  return new RegExp(`^Failed to load resource: the server responded with a status of ${status}\\b`)
}

export const CONNECTION_RESET = /^Failed to load resource: net::ERR_(CONNECTION_RESET|FAILED)/
export const CONFLICT = failedWith(409)

function watchBrowserErrors(context: BrowserContext, expected: RegExp[]) {
  const failures: string[] = []
  context.on('weberror', (event) => {
    const error = event.error()
    failures.push('pageerror: ' + (error.stack ?? error.message))
  })
  context.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (!expected.some((pattern) => pattern.test(text))) failures.push('console.error: ' + text)
  })
  return () => expect(failures, 'Unexpected browser runtime or console errors').toEqual([])
}

// Each device can allow its own network errors. Only unauthenticated 401 checks are expected suite-wide.
export const test = base.extend<{
  fixtureAudit: void
  expectedConsoleErrors: RegExp[]
  otherDevice: { page: Page; expectedConsoleErrors: RegExp[] }
}>({
  fixtureAudit: [
    async ({ browserName }, use, info) => {
      const before = { ...fixtureCalls }
      await use()
      if (process.env.E2E_AUDIT === '1' && process.env.AUDIT_PATH) {
        const counts = {
          browserName,
          reads: fixtureCalls.reads - before.reads,
          other: fixtureCalls.other - before.other,
        }
        await info.attach('fixture-counts', { body: JSON.stringify(counts), contentType: 'application/json' })
      }
    },
    { auto: true },
  ],
  expectedConsoleErrors: async ({ browserName }, use) => {
    await use(browserName === 'chromium' ? [failedWith(401)] : [])
  },
  context: async ({ context, expectedConsoleErrors }, use, info) => {
    const check = watchBrowserErrors(context, expectedConsoleErrors)
    const finish = await observeBrowser(context, info)
    try {
      await use(context)
    } finally {
      await finish?.()
    }
    check()
  },
  otherDevice: async ({ browser, expectedConsoleErrors }, use, info) => {
    const context = await browser.newContext({ baseURL: E2E_FRONTEND_URL })
    const finish = await observeBrowser(context, info)
    const page = await context.newPage()
    const expected = [...expectedConsoleErrors]
    const check = watchBrowserErrors(page.context(), expected)
    try {
      await use({ page, expectedConsoleErrors: expected })
    } finally {
      await context.close()
      await finish?.()
    }
    check()
  },
})

/** The backend API, for set-up, clean-up and checks that need no page: called directly, not through the Vite proxy. */
export const API_BASE_URL = `http://127.0.0.1:${E2E_BACKEND_PORT}/api/v1`

/** Match a browser request by method and API path, ignoring query parameters such as expectedUpdatedAt. */
export function waitForApi(page: Page, method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', path: string | RegExp) {
  return page.waitForResponse((response) => {
    if (response.request().method() !== method) return false
    const endpoint = new URL(response.url()).pathname
    return typeof path === 'string' ? endpoint === '/api/v1' + path : path.test(endpoint)
  })
}

/** Require a successful real HTTP response before checking the business result. Keep request bodies out of logs. */
async function apiResponse<T>(response: APIResponse | Response): Promise<ApiResponse<T>> {
  const path = new URL(response.url()).pathname
  const json: ApiResponse<T> = await response.json().catch(() => {
    throw new Error(`${path} returned HTTP ${response.status()} without a JSON response`)
  })
  expect(response.status(), `${path} ${json?.message ?? ''}`).toBe(200)
  expect(json?.success, path).toBe(true)
  return json
}

export async function resultOf<T>(pending: APIResponse | Response | Promise<APIResponse | Response>): Promise<T> {
  return (await apiResponse<T>(await pending)).data
}

/**
 * Reset just the next matching connection. Removing the last route on abort can stall Chromium's immediate
 * readback. Keep the handler for the life of this test page and let later requests follow their usual routes.
 */
export function resetNextRequest(
  page: Page,
  pattern: string | RegExp | ((url: URL) => boolean),
  beforeReset?: (route: Route) => void | Promise<void>,
) {
  let intercepted = false
  return page.route(pattern, async (route) => {
    if (intercepted) return route.fallback()
    intercepted = true
    if (beforeReset) await beforeReset(route)
    await route.abort('connectionreset')
  })
}

/** Let the first write commit, then lose only its response. The retry reaches the server normally. */
export function loseNextReply<T>(page: Page, pattern: string | RegExp, saved?: (data: T) => void) {
  return resetNextRequest(page, pattern, async (route) => {
    const data = await resultOf<T>(route.fetch())
    saved?.(data)
  })
}

/**
 * Lose the reply to the next write once the server has committed it, so that the page has to deliver it twice. Returns
 * what both deliveries sent and received. They must be equal: the retry repeats the operation, and the server answers
 * it with the original result instead of counting it again.
 */
export async function deliverTwice<T>(page: Page, pattern: string | RegExp) {
  const deliveries: { query: string; body: unknown; result: T }[] = []
  await page.route(pattern, async (route) => {
    // Writes after the retry are operations of their own.
    if (deliveries.length === 2) return route.continue()
    const request = route.request()
    const response = await route.fetch()
    deliveries.push({
      query: new URL(request.url()).search,
      body: request.postDataJSON(),
      result: await resultOf<T>(response),
    })
    if (deliveries.length === 1) await route.abort('connectionreset')
    else await route.fulfill({ response })
  })
  return deliveries
}

/** Fail where a required demo record is missing, before using its id in another request. */
export function requireFixture<T>(value: T | null | undefined, description: string): T {
  if (value == null) throw new Error(`Missing ${description}`)
  return value
}

/** Set up an empty lesson in its own draft class for an editor test. */
export async function createDraftLesson(
  request: APIRequestContext,
  headers: Record<string, string>,
  course: { title: string; categoryId: number | null; description: string | null; unit: string; lesson: string },
) {
  const base = API_BASE_URL + '/admin'
  const post = <T>(path: string, data: object) => resultOf<T>(request.post(base + path, { headers, data }))
  const { unit, lesson, ...details } = course
  const { id } = await post<AdminClassPage>('/classes', details)
  const { units } = await post<AdminClassPage>(`/classes/${id}/units`, { title: unit })
  const first = requireFixture(units[0], unit)
  const { lessonId } = await post<LessonEditor>(`/units/${first.id}/lessons`, { title: lesson })
  const path = '/lessons/' + lessonId
  return { classId: id, path, editor: `/admin/content/classes/${id}${path}` }
}

/** Resolve the unit by its number on the learning path, independently of the database id. */
export async function adminUnitUrl(request: APIRequestContext, headers: Record<string, string>, number: number) {
  const base = API_BASE_URL + '/admin/learning-path'
  const { levels } = await resultOf<AdminLearningPath>(request.get(base, { headers }))
  const unit = levels.flatMap((level) => level.units).find((item) => item.number === number)
  return `${base}/units/${requireFixture(unit, `learning path unit ${number}`).id}`
}

/**
 * Changes only the stated fields of a real response, for a state that is rare or takes weeks. Such a test shows what the
 * page does with it, not that the server gets there.
 */
export async function vary<T extends object>(
  page: Page,
  path: string | RegExp,
  values: Partial<T> | ((data: T) => Partial<T>),
  options?: { times: number },
): Promise<void> {
  const pattern = typeof path === 'string' ? '**/api/v1/' + path : path
  await page.route(
    pattern,
    async (route) => {
      const response = await route.fetch()
      const result = await apiResponse<T>(response)
      expect(result.data).toBeTruthy()
      const changed = typeof values === 'function' ? values(result.data) : values
      await route.fulfill({ response, json: { ...result, data: { ...result.data, ...changed } } })
    },
    options,
  )
}

export async function requiredAttribute(locator: Locator, name: string): Promise<string> {
  const value = await locator.getAttribute(name)
  if (!value) throw new Error(`Expected a non-empty ${name} on ${locator}`)
  return value
}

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

/** The details of a learner who has no account yet. The address is new on every run. */
export function newStudent(name: string, label: string): E2eAccount {
  return { name, email: `e2e.${label}.${Date.now()}@example.test`, password: NEW_STUDENT_PASSWORD }
}

/** Fills in and submits the create-account form of the page that is open (/auth, possibly with a redirect). */
export async function submitRegistration(page: Page, account: E2eAccount): Promise<void> {
  await page.getByLabel(/^Display name/).fill(account.name)
  await page.getByLabel(/^Email address/).fill(account.email)
  await page.getByLabel(/^Password/).fill(account.password)
  await page.getByLabel(/^Confirm password/).fill(account.password)
  await page.getByRole('checkbox', { name: /^I am 18 or older and agree to the Terms of Service/ }).check()
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
}

/** Registers a new learner through the form and waits for the plan setup, where every new account starts. */
export async function registerStudent(page: Page, name: string, label: string): Promise<E2eAccount> {
  const learner = newStudent(name, label)
  await page.goto('/auth?tab=register')
  await expect(page.getByRole('tab', { name: 'Create account' })).toHaveAttribute('aria-selected', 'true')
  await submitRegistration(page, learner)
  await expect(page).toHaveURL('/student/setup')
  seedPermissions(learner.email)
  return learner
}

export async function postponeSetup(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
}

/** Switches the interface language with the EN / BM / 中文 switch of the header. */
export async function switchLanguage(page: Page, label: 'EN' | 'BM' | '中文'): Promise<void> {
  // The visible label stays the same in every language; the rest of the accessible name is translated.
  await page.getByRole('button', { name: new RegExp(`^${label}, `) }).click()
}

/** Switches the language of a signed-in page and waits until the account has kept the choice. */
export async function saveLanguage(page: Page, label: 'EN' | 'BM' | '中文', language: string): Promise<void> {
  const saved = page.waitForResponse('**/api/v1/users/me/profile')
  await switchLanguage(page, label)
  expect(await resultOf(saved)).toMatchObject({ preferredLanguage: language })
  await expect(page.locator('html')).toHaveAttribute('lang', language)
}

/** Signs in through the API and returns the Authorization header (`data.token` of POST /auth/login) for direct calls. */
export async function apiAuthHeaders(request: APIRequestContext, account: E2eAccount): Promise<Record<string, string>> {
  const { token } = await resultOf<AuthResponse>(
    request.post(`${API_BASE_URL}/auth/login`, { data: { email: account.email, password: account.password } }),
  )
  expect(token).toMatch(/\S/)
  return { Authorization: `Bearer ${token}` }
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
    console.warn('bestEffortApi teardown failed:', error)
  }
}

export async function playbackVideo() {
  return { name: 'Playback.webm', mimeType: 'video/webm', buffer: await readFile('e2e/fixtures/Playback.webm') }
}

export async function downloadCsvRows(page: Page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const file = await pending
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  const contents = await readFile(await file.path(), 'utf8')
  expect(contents.startsWith('\uFEFF')).toBe(true)
  return contents.slice(1).trim().split('\r\n')
}

/** Even a valid native submission must not pick a decision or start an export. */
export async function expectNativeSubmitBlocked(form: Locator): Promise<void> {
  const blocked = await form.evaluate((element) => {
    let submitted: { defaultPrevented: boolean } | undefined
    element.addEventListener(
      'submit',
      (event: { defaultPrevented: boolean }) => {
        submitted = event
      },
      { once: true },
    )
    element.requestSubmit()
    return submitted?.defaultPrevented
  })
  expect(blocked).toBe(true)
}
