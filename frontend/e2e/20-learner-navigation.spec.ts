import type { AiHelperStatus } from '../src/types/ai'
import { signInAmira } from './studentSupport'
import {
  expect,
  failedWith,
  numberIn,
  registerStudent,
  requiredAttribute,
  requireFixture,
  resultOf,
  test,
  vary,
} from './support'

test('a temporary session rate limit preserves the signed-in learner and the exact protected link', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signInAmira(page)
  expectedConsoleErrors.push(failedWith(429))
  const target = '/student/learn?unit=2'
  await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 429, json: { success: false } }), {
    times: 2,
  })
  await page.goto(target)
  await expect(page.getByRole('heading', { name: 'We couldn’t check your session' })).toBeVisible()
  const retry = page.getByTestId('system-retry')
  await retry.click()
  await expect(page.getByTestId('system-still-down')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(target)
  await retry.click()
  await expect(page).toHaveURL(target)
  await expect(page.getByTestId('next-goal')).toBeVisible()
})

test('a historical wrong answer carries its question into Ask without submitting it', async ({ page }) => {
  await signInAmira(page, '/student/quiz/1/attempts/8')
  await expect(page.getByTestId('quiz-result')).toContainText('60%')
  await expect(page.locator('.quiz-review-item').first()).toBeVisible()
  // The demo runs without an AI provider. Nothing leads to a question box that is closed.
  await expect(page.locator('.quiz-review-ask')).toHaveCount(0)
  await vary<AiHelperStatus>(page, 'ai/status', ({ features }) => ({
    features: { ...features, CHAT_TUTOR: true },
  }))
  // Both screens render before their own availability check finishes.
  const statusUrl = '**/api/v1/ai/status'
  const [reviewStatus] = await Promise.all([page.waitForResponse(statusUrl), page.reload()])
  expect((await resultOf<AiHelperStatus>(reviewStatus)).features.CHAT_TUTOR).toBe(true)
  const ask = page.locator('.quiz-review-ask').first()
  const link = new URL(await requiredAttribute(ask, 'href'), page.url())
  const prompt = requireFixture(link.searchParams.get('q'), 'review question in Ask link')
  expect(prompt).toBeTruthy()
  let sent = false
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/v1/ai/')) sent = true
  })
  const [helperStatus] = await Promise.all([page.waitForResponse(statusUrl), ask.click()])
  expect((await resultOf<AiHelperStatus>(helperStatus)).features.CHAT_TUTOR).toBe(true)
  const input = page.locator('.ai-ask-bar textarea')
  await expect(input).toBeEnabled()
  await expect(input).toHaveValue(prompt)
  expect(sent).toBe(false)
})

test('a learner can skip navigation, cancel deletion, inspect progress and return from empty notifications', async ({
  page,
}) => {
  await page.goto('/')
  const skip = page.locator('a.skip-to-main')
  const main = page.locator('main#main-content')
  await skip.focus()
  await skip.press('Enter')
  await expect(main).toBeFocused()
  await registerStudent(page, 'Navigation Learner', 'navigation')
  await page.goto('/student/account')
  await skip.focus()
  await skip.press('Enter')
  await expect(main).toBeFocused()
  const password = page.locator('#account-password-form')
  await expect(password.locator('input[type=password]')).toHaveCount(3)
  const show = password.getByRole('checkbox', { name: 'Show passwords' })
  await show.check()
  await expect(password.locator('input[type=text]')).toHaveCount(3)
  await show.uncheck()
  await expect(password.locator('input[type=password]')).toHaveCount(3)
  const remove = page.getByTestId('account-delete')
  await remove.click()
  await page.getByTestId('account-delete-dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(remove).toBeFocused()
  await page.getByTestId('sidebar-status').click()
  await expect(page.getByTestId('xp-level')).toBeVisible()
  await page.goto('/student/notifications')
  await page.getByTestId('notifications-start-page').click()
  await expect(page).toHaveURL('/student/home')
  await page.goto('/student/learn')
  const guide = page.getByTestId('guidebook-1')
  await guide.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Got it' }).click()
  await expect(guide).toBeFocused()
})

test('empty Revision leads through all flashcard sets to the next practice type without a loop', async ({ page }) => {
  await registerStudent(page, 'Flashcard Learner', 'flashcard-path')
  await page.goto('/student/practice/revision')
  await page.locator('.practice-stage a[href="/student/practice/flashcards"]').click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  const seen = new Set<string>()
  const stage = page.locator('.practice-stage')
  for (;;) {
    const heading = stage.getByRole('heading', { level: 2 }).first()
    await expect(heading).toContainText('Flashcards')
    const title = await heading.innerText()
    expect(seen.has(title), title).toBe(false)
    seen.add(title)
    const counter = page.getByText(/^Card 1 of \d+$/)
    const count = await numberIn(counter.innerText(), /of (\d+)$/)
    expect(count).toBeGreaterThan(0)
    for (let card = 1; card <= count; card++) {
      await expect(page.getByText('Card ' + card + ' of ' + count, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Show meaning' }).click()
      await page.getByRole('button', { name: 'Got it', exact: true }).click()
    }
    await expect(page.getByTestId('set-done')).toContainText('Set reviewed')
    const nextType = page.getByTestId('next-type')
    const link = page.getByTestId('next-set')
    // The last set looks up the next available activity after the receipt appears.
    await expect(nextType.or(link)).toBeVisible()
    if (await nextType.isVisible()) {
      await nextType.click()
      break
    }
    const next = await requiredAttribute(link, 'href')
    await link.click()
    await expect(page).toHaveURL(next)
    await expect(page.getByTestId('set-done')).toBeHidden()
  }
  expect(seen.size).toBeGreaterThan(1)
  await expect(page).toHaveURL('/student/practice/listening')
  await expect(stage.getByRole('heading').first()).toContainText('Listening')
  await page.goto('/student/practice/revision')
  await expect(page.locator('.practice-stage a[href="/student/practice/flashcards"]')).toBeVisible()
})
