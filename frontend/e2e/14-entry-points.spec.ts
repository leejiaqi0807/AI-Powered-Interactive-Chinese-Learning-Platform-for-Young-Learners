import { E2E_ACCOUNTS } from './accounts'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  newStudent,
  registerStudent,
  resultOf,
  signIn,
  signOut,
  submitSignIn,
  test,
} from './support'

test('joining from the public catalogue preserves the chosen class and the registration form across policy tabs', async ({
  page,
  context,
}) => {
  const learner = newStudent('Catalogue Learner', 'catalogue')
  await page.goto('/classes/1')
  // While the class loads, the page has another heading.
  await expect(page.getByTestId('pub-class-register')).toBeVisible()
  const title = await page.locator('h1').innerText()
  await page.getByTestId('pub-class-register').click()
  await page.getByLabel(/^Full name/).fill(learner.name)
  await page.getByLabel(/^Email address/).fill(learner.email)
  for (const path of ['/terms', '/privacy']) {
    const next = context.waitForEvent('page')
    await page.locator('a[target="_blank"][href="' + path + '"]').click()
    const tab = await next
    await expect(tab).toHaveURL(path)
    await tab.locator('main a[href="/help#contact"]').first().click()
    await expect(tab).toHaveURL('/help#contact')
    await expect(tab.locator('#contact')).toBeInViewport()
    await tab.close()
    await expect(page.getByLabel(/^Full name/)).toHaveValue(learner.name)
    await expect(page.getByLabel(/^Email address/)).toHaveValue(learner.email)
  }
  await page.getByLabel(/^Password/).fill(learner.password)
  await page.getByLabel(/^Confirm password/).fill(learner.password)
  await page.getByTestId('register-consent').check()
  await page.getByTestId('register-submit').click()
  await expect(page).toHaveURL('/student/classes/1')
  await expect(page.locator('h1')).toHaveText(title)
  await expect(page.locator('.student-class-locked').first()).toBeVisible()
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(page.getByTestId('my-class-next')).toContainText('Meeting Classmates')
  await page.locator('.student-classes-actions .btn-primary').click()
  await expect(page).toHaveURL('/student/classes/1/lessons/1')
  await page.goto('/classes/1')
  await page.locator('.pub-class-actions a').click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
  await page.getByTestId('continue-class').click()
  await expect(page).toHaveURL('/student/classes/1/lessons/1')
  await page.getByTestId('lesson-next').click()
  await expect(page).toHaveURL(/\/student\/classes\/1\/lessons\/1\/activities\//)
  await expect(page.getByRole('heading', { level: 1 })).toBeAttached()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByText('Card 2 of 5')).toBeVisible()
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(page.getByText('Card 1 of 5')).toBeVisible()
  await page.getByRole('button', { name: 'Leave the activity' }).click()
  await expect(page.getByTestId('lesson-next')).toBeVisible()
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/classes/1')
  await page.locator('.pub-class-actions a').click()
  await expect(page).toHaveURL('/admin/content/classes/1')
  await expect(page.locator('h1')).toHaveText(title)
})

test('a lost join response from a locked lesson recovers the membership without a second write', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET, CONFLICT)
  await registerStudent(page, 'Direct Lesson Learner', 'locked-lesson')
  const lesson = '/student/classes/1/lessons/1'
  await page.goto(lesson)
  await page.getByTestId('system-class').click()
  await expect(page.getByTestId('join-class')).toBeVisible()
  await page.goto(lesson)
  let joins = 0
  await page.route('**/api/v1/students/classes/1/join*', async (route) => {
    await resultOf(route.fetch())
    joins++
    await route.abort('connectionreset')
  })
  await expect(page.getByTestId('system-join')).toBeVisible()
  await page.route('**/api/v1/students/classes/1', (route) => route.abort('connectionreset'), { times: 1 })
  await page.getByTestId('system-join').click()
  await expect(page.getByTestId('system-join-error')).toBeVisible()
  expect(joins).toBe(1)
  await expect(page.getByTestId('system-join')).toContainText('Try again')
  await page.getByTestId('system-join').click()
  await expect(page).toHaveURL(lesson)
  await expect(page.locator('h1')).toBeVisible()
  await page.reload()
  await expect(page.locator('h1')).toBeVisible()
  await expect(page).toHaveURL(lesson)
  expect(joins).toBe(1)
})

test('the safety links and help search lead to the right support workspace', async ({ page }) => {
  for (const location of ['.btn-link', '[data-testid=safety-help-form]']) {
    await page.goto('/safety')
    await page.locator('main a[href="/help?topic=SAFETY#contact"]' + location).click()
    await expect(page.locator('#help-topic')).toHaveValue('SAFETY')
    await expect(page.locator('#contact')).toBeInViewport()
  }
  const search = page.locator('#help-search')
  await search.fill('zx_nonexistent_help_question')
  await search.press('Enter')
  await expect(page.locator('.help-questions')).toHaveCount(0)
  await page.getByTestId('help-search-results').getByRole('button').click()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await search.fill('AI')
  await page.locator('.help-answer a[href="/responsible-ai"]').first().click()
  await expect(page).toHaveURL('/responsible-ai')
  await page.goto('/help#contact')
  await page.locator('main a[href="/student/support"]').click()
  await expect(page).toHaveURL(/\/auth\?redirect=/)
  await submitSignIn(page, E2E_ACCOUNTS.student)
  await expect(page).toHaveURL('/student/support')
  await page.goto('/help#contact')
  await page.locator('main a[href="/student/support"]').click()
  await expect(page).toHaveURL('/student/support')
})

test('visitors recover from a missing page or invalid link and switch sign-in tabs', async ({ page }) => {
  await page.goto('/missing-page')
  await page.locator('.system-card a[href="/classes"]').click()
  await expect(page).toHaveURL('/classes')
  await page.locator('.public-brand').click()
  await page.locator('.landing-hero .btn-accent').click()
  await expect(page.getByTestId('register-submit')).toBeVisible()
  await page.getByRole('tab', { name: 'Sign in' }).click()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await page.getByRole('tab', { name: 'Create account' }).click()
  await expect(page.getByTestId('register-submit')).toBeVisible()
  await page.goto('/not-found')
  await page.getByTestId('system-home').click()
  await page.locator('.public-sign-in').click()
  await expect(page).toHaveURL('/auth')
  await page.goto('/classes')
  await page.locator('.public-nav-cta').click()
  await expect(page.getByTestId('register-submit')).toBeVisible()
  await page.goto('/reset-password')
  await page.locator('a[href="/forgot-password"]').click()
  await expect(page).toHaveURL('/forgot-password')
  await page.locator('main a[href="/auth"]').first().click()
  await expect(page).toHaveURL('/auth')
  await page.goto('/confirm-email')
  await page.locator('main a[href="/auth"]').first().click()
  await expect(page).toHaveURL('/auth')
})
