import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { signInAmira } from './studentSupport'
import { CONNECTION_RESET, expect, signIn, test } from './support'

test.use({ actionTimeout: 8500 })

// Vary only the stated fields of a real response. These are browser-state tests,
// not evidence that MySQL contained an empty catalogue or a completed skills history.
async function vary(page: Page, path: string, values: Record<string, unknown>) {
  await page.route('**/api/v1/' + path, async (route) => {
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    const result = await response.json()
    expect(result.data).toBeTruthy()
    await route.fulfill({ response, json: { ...result, data: { ...result.data, ...values } } })
  })
}
const empty = { items: [], page: 0, totalItems: 0, totalPages: 0 }

test('an empty class catalogue distinguishes failed membership from having joined all classes', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signInAmira(page)
  const path = '/student/classes/find'
  const mine = '/student/classes'
  const membership = '**/api/v1/students/classes/catalogue/membership'
  expectedConsoleErrors.push(CONNECTION_RESET)
  await vary(page, 'students/classes/catalogue?*', empty)
  await page.route(membership, (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto(path)
  const panel = page.locator('.state-panel')
  await panel.getByRole('button', { name: 'Try again' }).click()
  await expect(panel.getByRole('button')).toHaveCount(0)
  await panel.locator('a[href="/student/classes"]').click()
  await expect(page).toHaveURL(mine)
  await page.route(membership, (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto(path)
  await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible()
  await panel.locator('a[href="/student/classes"]').click()
  await expect(page).toHaveURL(mine)
})

test('unavailable class content returns to its class and a disabled AI tool checks current availability', async ({
  page,
}) => {
  await signInAmira(page)
  await vary(page, 'students/classes/lessons/1', { available: false, archived: true })
  await page.goto('/student/classes/1/lessons/1')
  await page.locator('.state-panel a[href="/student/classes/1"]').click()
  await expect(page).toHaveURL('/student/classes/1')
  await page.goto('/student/ai/ask')
  await expect(page.getByTestId('ai-check-availability')).toBeEnabled()
  const status = page.waitForResponse((r) => r.url().endsWith('/api/v1/ai/status'))
  await page.getByTestId('ai-check-availability').click()
  expect((await status).ok()).toBe(true)
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  await page.goto('/admin/dashboard')
  await page.getByTestId('system-switch-account').click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await page.goto('/student/home')
  await expect(page).toHaveURL(/\/auth\?redirect=/)
})

test('a plan with no lessons and Progress with incorrect answers lead to usable practice and revision', async ({
  page,
}) => {
  await signInAmira(page)
  await page.route('**/api/v1/students/plan', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    json.data.progress.status = 'NO_LESSONS'
    await route.fulfill({ response, json })
  })
  await page.goto('/student/progress/plan')
  await page.getByTestId('no-plan-lessons').getByRole('link').click()
  await expect(page).toHaveURL(/\/student\/practice\//)
  await vary(page, 'students/progress/answers', { sureButWrong: 1 })
  await page.goto('/student/progress')
  await page.getByTestId('answers-this-week').getByRole('link').click()
  await expect(page).toHaveURL('/student/practice/revision')
})

test('progress routes a full skills record to practice and offers the map when no practice is suggested', async ({
  page,
}) => {
  await signInAmira(page)
  const url = '**/api/v1/students/progress/skills'
  for (const complete of [true, false]) {
    await page.route(
      url,
      async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        for (const row of json.data.skills) {
          row.total = 1
          row.percent = complete ? 100 : 0
        }
        json.data.weakest = json.data.skills[0].skill
        json.data.nextPractice = null
        await route.fulfill({ response, json })
      },
      { times: 1 },
    )
    await page.goto('/student/progress')
    await page.locator('.progress-skills-foot a').click()
    await expect(page).toHaveURL(complete ? /\/student\/practice\// : /\/student\/learn$/)
  }
})

test('empty content lists allow authoring and cancellation and a restored class row leads to its own details', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  const row = page.getByTestId('admin-classes-row').first()
  const link = await row.getByRole('link').getAttribute('href')
  await row.locator('td').first().click()
  await expect(page).toHaveURL(link!)
  for (const [target, api] of [
    ['classes', 'classes'],
    ['learning-path', 'learning-path/level-check-questions'],
    ['practice', 'practice-sets'],
  ]) {
    const address = target === 'classes' ? '/admin/content' : '/admin/content/' + target
    await vary(page, 'admin/' + api + '?*', empty)
    await page.goto(address)
    const add = page.locator('.state-panel button.btn-primary')
    await add.click()
    const overlay = page.getByRole('dialog')
    await expect(overlay).toBeVisible()
    if (target === 'practice') {
      await page.getByTestId('editor-type').selectOption('TRACING')
      await overlay.locator('input[id$="-chars"]').fill('中文')
      const strokes = page.getByTestId('editor-character-strokes')
      await expect(strokes).toHaveCount(2)
      await strokes.first().fill('4')
      await strokes.last().fill('4')
      await expect(strokes.first()).toHaveValue('4')
    }
    await overlay.locator('.overlay-footer').getByRole('button', { name: 'Cancel' }).click()
    if (target === 'practice') await page.getByTestId('confirm-dialog-confirm').click()
    await expect(overlay).toBeHidden()
    await expect(add).toBeEnabled()
  }
})

test('a skipped revision opens a complete review, which can be repeated without clearing the skipped items', async ({
  page,
}) => {
  await signInAmira(page, '/student/practice/revision')
  await page.getByTestId('review-one').first().click()
  const done = page.getByTestId('review-complete')
  const more = page.getByTestId('review-more')
  const skip = page.getByRole('button', { name: 'Skip', exact: true })
  const next = page.getByRole('button', { name: /^(Continue|Finish the review)$/ })
  async function skipOne() {
    await skip.click()
    await next.click()
    await expect(skip.or(done)).toBeVisible()
  }
  await skipOne()
  await expect(done).toBeVisible()
  await more.click()
  await expect(page).toHaveURL(/\/practice\/review$/)
  await expect(skip).toBeVisible()
  for (let i = 0; i < 30 && !(await done.isVisible()); i++) await skipOne()
  await expect(done).toBeVisible()
  await expect(done.getByRole('definition').nth(1)).toHaveText('0')
  await more.click()
  await expect(skip).toBeEnabled()
  await expect(done).toHaveCount(0)
})
