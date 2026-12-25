import { signInAmira } from './studentSupport'
import { CONNECTION_RESET, expect, registerStudent, requiredAttribute, test } from './support'

const plan = '/student/progress/plan'

test('learners without a plan can reach setup from progress, plan and placement, and browse empty classes', async ({
  page,
  expectedConsoleErrors,
}) => {
  await registerStudent(page, 'Plan Starter', 'empty-plan')
  await expect(page).toHaveURL('/student/setup')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/students/plan/overview', (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto('/student/progress')
  const card = page.getByTestId('plan-card')
  await card.getByRole('button', { name: 'Try again' }).click()
  await card.getByRole('link', { name: 'Build my plan' }).click()
  await expect(page).toHaveURL('/student/setup')
  for (const path of [plan, plan + '/level-check']) {
    await page.goto(path)
    await page.getByRole('link', { name: 'Build my plan' }).click()
    await expect(page).toHaveURL('/student/setup')
    await expect(page.getByRole('button', { name: 'Let’s start' })).toBeVisible()
  }
  await page.goto('/student/classes')
  await page.locator('.student-classes-empty a').click()
  await expect(page).toHaveURL('/student/classes/find')
  await page
    .getByRole('link', { name: /^View class / })
    .first()
    .click()
  await expect(page.getByTestId('join-class')).toBeVisible()
})

test('progress opens badge rules, hint preferences and the lesson on the active plan', async ({ page }) => {
  await signInAmira(page, plan)
  // A learner can change the plan before this visit. Compare both live views, including the deadline and week.
  const description = await page.locator('.plan-page .page-title-copy p').innerText()
  expect(description).toMatch(/.+ · by .+ · week \d+ of \d+/)
  await page.locator('.plan-page a[href="/student/progress"]').click()
  const card = page.getByTestId('plan-card')
  await expect(card.getByTestId('plan-card-when')).toBeVisible()
  const goal = await card.locator('.plan-strip-title').innerText()
  const schedule = await card.getByTestId('plan-card-when').innerText()
  expect(goal + ' · ' + schedule).toBe(description)
  const first = page.getByRole('button', { name: /^First Steps .*Earned$/ })
  await first.click()
  const detail = page.getByTestId('badge-detail')
  await detail.locator('button.btn-secondary').click()
  await expect(first).toBeFocused()
  await page.getByTestId('skills').getByRole('link', { name: 'Hint settings' }).click()
  await expect(page.getByTestId('hint-rule')).toBeVisible()
  await page.goto(plan)
  const current = page.locator('.plan-road-learn a')
  const target = await requiredAttribute(current, 'href')
  expect(target).toMatch(/^\/student\/learn\/lessons\/\d+$/)
  await current.click()
  await expect(page).toHaveURL(target)
  await expect(page.getByTestId('question-stage')).toBeVisible()
  await page.goto(plan)
  const weekly = page.getByTestId('plan-tasks').getByRole('link').first()
  const destination = await requiredAttribute(weekly, 'href')
  await weekly.click()
  await expect(page).toHaveURL(destination)
})

test('joined and optional classes in the same plan open the correct membership view', async ({ page }) => {
  await signInAmira(page, plan)
  for (const [section, action] of [
    ['joined', 'leave-class'],
    ['branch', 'join-class'],
  ] as const) {
    const link = page.locator('.plan-road-' + section + ' a').first()
    const title = await requiredAttribute(link, 'aria-describedby')
    const description = await page.locator(`[id="${title}"]`).innerText()
    const label = description.slice(description.lastIndexOf('·') + 1).trim()
    expect(label).toBeTruthy()
    await link.click()
    await expect(page.getByTestId(action)).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toContainText(label)
    await page.goBack()
    await expect(page.getByTestId('plan-stats')).toBeVisible()
  }
})
