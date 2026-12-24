import type { Locator, Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { useLocalSpeech } from './localSpeech'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONFLICT,
  CONNECTION_RESET,
  expect,
  expectFocusMode,
  expectLeaveStep,
  registerStudent,
  sidebar,
  test,
} from './support'

// New learners sign up through the Create account form (a new e-mail on every run) and land in the first-run setup.
// The AI provider is off, so a plan is built from the learner's own answers.

/** The e-mail banner of a new account on Home. */
async function expectConfirmEmailBanner(page: Page, email: string): Promise<void> {
  const banner = page.getByTestId('home-email')
  await expect(banner).toContainText(`Email confirmation is currently unavailable for ${email}. You can keep learning.`)
  await expect(banner.getByRole('button', { name: 'Send the link again' })).toHaveCount(0)
}

/** Asserts the setup progress bar is visible with the expected percentage (the level check carries it on from 80%). */
async function expectSetupProgress(page: Page, percent: number | RegExp): Promise<void> {
  const bar = page.getByRole('progressbar', { name: 'Setup progress' })
  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('aria-valuenow', typeof percent === 'number' ? String(percent) : percent)
}

/** The footer's Continue of the setup's steps. */
function continueButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Continue', exact: true })
}

/** Steps 1 and 2: the main reason and what she wants to be able to do. */
async function answerWhyAndGoal(page: Page, reason: RegExp, goals: readonly string[]): Promise<void> {
  const next = continueButton(page)
  await expect(page.getByRole('heading', { name: 'Why are you learning Mandarin?', level: 2 })).toBeVisible()
  await expectSetupProgress(page, 20)
  await expect(next).toBeDisabled()
  const picked = page.getByRole('group', { name: 'Main reason' }).getByRole('button', { name: reason })
  await picked.click()
  await expect(picked).toHaveAttribute('aria-pressed', 'true')
  await next.click()

  await expect(page.getByRole('heading', { name: 'What do you want to be able to do?', level: 2 })).toBeVisible()
  await expectSetupProgress(page, 40)
  const wants = page.getByRole('group', { name: 'What you want to do' })
  for (const goal of goals) {
    const choice = wants.getByRole('button', { name: goal, exact: true })
    await choice.click()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
  }
  await next.click()
}

/** Starts the path from the plan's road map: "Start my path" makes the plan she built hers (POST /students/plan/confirm). */
async function startMyPath(page: Page): Promise<void> {
  const confirmed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/v1/students/plan/confirm' && response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Start my path' }).click()
  expect((await confirmed).status()).toBe(200)
  await expect(page).toHaveURL(/\/student\/home$/)
  await expect(sidebar(page)).toBeVisible()
}

async function reachLevelPicker(page: Page, reason: 'TRAVEL' | 'STUDY' = 'TRAVEL'): Promise<Locator> {
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator(`[data-value="${reason}"]`).click()
  await next.click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await expect(page.getByTestId('self-level-choices')).toBeVisible()
  return next
}

async function buildSetupDraft(tab: Page, reason: 'TRAVEL' | 'STUDY'): Promise<void> {
  const next = await reachLevelPicker(tab, reason)
  await tab.locator('[data-value="NEW"]').click()
  await next.click()
  await next.click()
  await expect(tab.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await expect(tab.getByTestId('plan-path')).toBeVisible()
}

test('replacing a setup draft in another tab preserves the new draft until its owner confirms it', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  await registerStudent(page, 'Plan Revision Learner', 'plan-revision')
  await expect(page).toHaveURL(/\/student\/setup$/)

  const welcome = await context.newPage()
  await welcome.goto('/student/setup')
  await expect(welcome.getByTestId('setup-secondary')).toBeVisible()

  const replacement = await context.newPage()
  await replacement.goto('/student/setup')
  await expect(replacement.getByTestId('setup-secondary')).toBeVisible()

  await buildSetupDraft(page, 'TRAVEL')
  // Setup opened after that offers the draft that is waiting instead of asking everything again.
  const resumed = await context.newPage()
  await resumed.goto('/student/setup')
  await expect(resumed.getByTestId('plan-result')).toBeVisible()
  await resumed.close()
  await buildSetupDraft(replacement, 'STUDY')

  await page.getByTestId('setup-primary').click()
  await expect(page.getByTestId('plan-start-error')).toContainText('Your learning plan changed')
  await expect(page.getByTestId('setup-build-again')).toHaveCount(0)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByRole('alert')).toContainText('Your learning plan changed')
  await welcome.getByTestId('setup-secondary').click()
  await welcome.getByTestId('confirm-dialog-confirm').click()
  await expect(welcome).toHaveURL(/\/student\/home$/)
  await startMyPath(replacement)
})

for (const action of ['confirm', 'skip'] as const) {
  test(`a lost ${action} response still opens Home after setup is saved`, async ({ page, expectedConsoleErrors }) => {
    expectedConsoleErrors.push(CONNECTION_RESET)
    await registerStudent(page, 'Setup Recovery Learner', `setup-recovery-${action}`)
    await buildSetupDraft(page, 'TRAVEL')
    let submissions = 0
    await page.route(`**/api/v1/students/plan/${action}?*`, async (route) => {
      const saved = await route.fetch()
      expect(saved.status()).toBe(200)
      submissions++
      await route.abort('connectionreset')
    })
    if (action === 'confirm') {
      await page.getByRole('button', { name: 'Start my path' }).click()
    } else {
      await page.getByTestId('focus-close').click()
      await page.getByRole('button', { name: 'Discard draft', exact: true }).click()
    }
    await expect(page).toHaveURL(/\/student\/home$/)
    await expect(sidebar(page)).toBeVisible()
    expect(submissions).toBe(1)
  })
}

test('a new learner signs up, builds her plan towards a goal date and starts her path', async ({ page }) => {
  const email = await registerStudent(page, 'Nadia Rahman', 'setup')

  await expect(page).toHaveURL(/\/student\/setup$/)
  await expectFocusMode(page)
  await expect(page.getByRole('heading', { name: 'Let’s build your Mandarin plan', level: 2 })).toBeVisible()
  await page.getByRole('button', { name: 'Let’s start' }).click()
  const next = continueButton(page)

  await answerWhyAndGoal(page, /^Travel/, ['Order food', 'Ask for directions'])

  // 3 When, and how much time: a day picked on the calendar, and the time she can give each day.
  await expect(page.getByRole('heading', { name: 'When, and how much time?', level: 2 })).toBeVisible()
  await expectSetupProgress(page, 60)
  const time = page.getByRole('group', { name: 'Time I can give each day' })
  // The sourced bands (Shen & Wu 2026), 1–2 hours until she picks another.
  await expect(time.getByRole('button')).toHaveText(['Under 30 min', '30–60 min', '1–2 hours', '2+ hours'])
  await expect(time.getByRole('button', { name: '1–2 hours' })).toHaveAttribute('aria-pressed', 'true')
  // A date, or No date, comes first.
  await expect(next).toBeDisabled()
  const targetDate = page.getByRole('group', { name: 'Target date' })
  await targetDate.getByRole('button', { name: 'Pick a day on the calendar' }).click()

  const calendar = page.getByRole('dialog', { name: 'Pick your target date' })
  const useDate = calendar.getByRole('button', { name: 'Use this date' })
  await expect(useDate).toBeDisabled()
  // Three months from this one; the 15th of the last of them is about two months away.
  const months = calendar.getByRole('region')
  await expect(months).toHaveCount(3)
  const day = months.last().getByRole('button', { name: /^\w+ 15 \w+ \d{4}$/ })
  await day.click()
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  await expect(calendar).toContainText(/ 15 \w{3,4} \d{4}\s*· \d+ days from today/)
  await useDate.click()
  await expect(calendar).toBeHidden()

  // The field shows the day ("Fri 15 Jan 2027 · 59 days to go"); a line says what the daily time adds up to.
  const field = targetDate.getByRole('button', { name: / · \d+ days to go$/ })
  const match = / *(.+) · (\d+) days to go *$/.exec(await field.innerText())
  if (!match?.[1] || !match[2]) throw new Error('Expected a goal date and a number of days remaining.')
  const [, goalDate, days] = match
  expect(goalDate).toMatch(/^\w{3} 15 \w{3,4} \d{4}$/)
  await time.getByRole('button', { name: '30–60 min' }).click()
  await expect(time.getByRole('button', { name: '30–60 min' })).toHaveAttribute('aria-pressed', 'true')
  await expect(time.getByRole('button', { name: '1–2 hours' })).toHaveAttribute('aria-pressed', 'false')
  const studyDays = Number(days)
  await expect(
    page.getByText(`30–60 min a day adds up to ${studyDays / 2}–${studyDays} hours of Chinese.`),
  ).toBeVisible()
  await next.click()

  // 4 Her Mandarin, then the level check: she does not know the answers yet.
  await expect(page.getByRole('heading', { name: 'How much Mandarin do you know?', level: 2 })).toBeVisible()
  await expectSetupProgress(page, 80)
  const level = page.getByRole('group', { name: 'How much Mandarin do you know?' }).getByRole('button', {
    name: /^Not sure/,
  })
  await level.click()
  await expect(level).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(/Up to 8 short questions across HSK/)).toBeVisible()
  await page.getByRole('button', { name: 'Start the level check' }).click()
  await expect(page.getByText(/^Question 1 of \d+ · /)).toBeVisible()
  // The bar goes on from the 80% of the steps before instead of starting again.
  await expectSetupProgress(page, /^(8[1-9]|9\d)$/)
  const dontKnow = page.getByRole('button', { name: 'I don’t know yet' })
  const placed = page.getByRole('heading', { name: 'Your starting level: Pre-HSK (New)', level: 2 })
  for (let asked = 0; ; asked += 1) {
    await expect(dontKnow.or(placed)).toBeVisible()
    if (await placed.isVisible()) break
    expect(asked, 'the level check stops after at most 8 questions').toBeLessThan(8)
    await dontKnow.click()
    // "I don't know yet" is fine: the right answer is shown, with no mark against her.
    await expect(page.getByRole('status').filter({ hasText: 'No problem!' })).toBeVisible()
    await next.click()
  }
  await expectSetupProgress(page, 100)
  await next.click()

  // 5 Focus
  await expect(page.getByRole('heading', { name: 'What do you want to get better at?', level: 2 })).toBeVisible()
  await page
    .getByRole('group', { name: 'What do you want to get better at?' })
    .getByRole('button', { name: /^Speaking/ })
    .click()
  await page.getByRole('button', { name: 'Build my plan' }).click()

  // The plan, built from her answers, for her to confirm: what it means is shown at once, nothing to unfold.
  await expect(page.getByRole('heading', { name: 'Your plan is ready!', level: 2 })).toBeVisible()
  const placement = page.getByRole('region', { name: 'Your Mandarin level' })
  await expect(placement).toContainText('Pre-HSK (New)')
  await expect(placement.getByRole('heading', { level: 4 })).toHaveText([
    'You’ll start with',
    'For your trip, you’ll learn to',
  ])
  await expect(placement.getByRole('button')).toHaveCount(0)
  const goal = page.getByRole('region', { name: 'Your goal' })
  await expect(goal).toContainText('Travel')
  await expect(goal).toContainText(`by ${goalDate}`)
  await expect(goal.locator('.plan-result-picks').getByRole('listitem')).toHaveText([
    'Order food',
    'Ask for directions',
  ])
  await expect(goal).toContainText('30–60 min a day')
  await page.getByRole('button', { name: 'Yes, show my path' }).click()

  await expect(page.getByRole('heading', { name: 'Your path · Travel', level: 2 })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'built from your answers' })).toHaveText(
    'Your plan was built from your answers using the course rules.',
  )
  const steps = page.getByRole('list', { name: 'The steps of your plan' })
  await expect(steps).toContainText('Learn · Unit 1 · Pinyin and tones · 拼音')
  await expect(steps).toContainText('matches your goal: Order food.')
  await expect(steps).toContainText('matches your goal: Ask for directions.')
  await expect(steps).toContainText('Your goal · Travel')
  await startMyPath(page)

  // Home on her first day, with the plan.
  await expect(page.getByRole('heading', { name: 'Welcome to MandarinSpark, Nadia', level: 1 })).toBeAttached()
  const homeGoal = page.getByRole('region', { name: 'Your goal' })
  await expect(homeGoal).toContainText(`Travel · by ${goalDate.replace(/ \d{4}$/, '')}`)
  await expect(homeGoal.getByText(/^Week \d+ of \d+ · /)).toHaveText(/^Week 1 of \d+ · just started$/)
  await expect(homeGoal.getByRole('link', { name: 'View my plan' })).toBeVisible()
  const unit1 = page.getByRole('region', { name: 'Pinyin and tones · 拼音' })
  await expect(unit1).toContainText('First in your plan · Learn · Unit 1')
  await expect(unit1.getByRole('link', { name: 'Start Unit 1' })).toBeVisible()
  // A new learner's daily goal is 20 XP.
  const today = page.getByRole('region', { name: 'Daily goal' })
  await expect(today).toContainText('0 / 20 XP')
  await expect(today.getByRole('link', { name: 'Start talking' })).toHaveCount(0)
  await expect(today.getByRole('link').first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Build your learning plan' })).toHaveCount(0)
  await expectConfirmEmailBanner(page, email)
})

test('a learner who picks No date gets a plan that follows her daily time', async ({ page }) => {
  await registerStudent(page, 'Siti Aminah', 'nodate')

  await expect(page).toHaveURL(/\/student\/setup$/)
  await page.getByRole('button', { name: 'Let’s start' }).click()
  const next = continueButton(page)
  await answerWhyAndGoal(page, /^Work and career/, ['Greet customers'])

  // No date instead of a day on the calendar; the line under the time says what that means.
  await expect(page.getByRole('heading', { name: 'When, and how much time?', level: 2 })).toBeVisible()
  await expect(next).toBeDisabled()
  const targetDate = page.getByRole('group', { name: 'Target date' })
  await targetDate.getByRole('button', { name: 'No date' }).click()
  await expect(targetDate.getByRole('button', { name: 'No date' })).toHaveAttribute('aria-pressed', 'true')
  await expect(targetDate.getByRole('button', { name: 'Pick a day on the calendar' })).toBeVisible()
  await expect(page.getByText('No date: your plan follows your pace. You can add a date any time.')).toBeVisible()
  await page
    .getByRole('group', { name: 'Time I can give each day' })
    .getByRole('button', { name: 'Under 30 min' })
    .click()
  await next.click()

  // Brand new: she skips the level check and starts from the first lesson.
  await expect(page.getByRole('heading', { name: 'How much Mandarin do you know?', level: 2 })).toBeVisible()
  await page.getByRole('button', { name: /^Pre-HSK New/ }).click()
  await next.click()
  await expect(page.getByRole('heading', { name: 'What do you want to get better at?', level: 2 })).toBeVisible()
  // No focus is a balanced plan.
  await page.getByRole('button', { name: 'Build my plan' }).click()

  await expect(page.getByRole('heading', { name: 'Your plan is ready!', level: 2 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your Mandarin level' })).toContainText('Pre-HSK (New)')
  const goal = page.getByRole('region', { name: 'Your goal' })
  await expect(goal).toContainText('Work and career')
  await expect(goal).toContainText('No date · at your own pace')
  await expect(goal).toContainText('Under 30 min a day')
  await page.getByRole('button', { name: 'Yes, show my path' }).click()

  await expect(page.getByRole('heading', { name: 'Your path · Work and career', level: 2 })).toBeVisible()
  await expect(page.getByRole('list', { name: 'The steps of your plan' })).toContainText(/No date · target: /)
  await startMyPath(page)

  await expect(page.getByRole('heading', { name: 'Welcome to MandarinSpark, Siti', level: 1 })).toBeAttached()
  const homeGoal = page.getByRole('region', { name: 'Your goal' })
  await expect(homeGoal).toContainText('Work and career · no date')
  // Without a date, the plan's weeks come from her daily time.
  await expect(homeGoal.getByText(/^Week \d+ of \d+ · /)).toHaveText(/^Week 1 of \d+ · just started$/)
})

test('an admin editing the current question lets the learner restart without scoring an unseen prompt', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  await registerStudent(page, 'Amina Lee', 'question-change')
  const next = await reachLevelPicker(page)
  await page.locator('[data-value="NOT_SURE"]').click()
  const issued = page.waitForResponse((response) => response.url().endsWith('/students/level-check/next'))
  await next.click()
  const id = (await (await issued).json()).data.next.id
  await expect(page.getByTestId('skip')).toBeVisible()
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const url = `${API_BASE_URL}/admin/learning-path/level-check-questions/${id}`
  type LevelCheckQuestionDetail = { prompt: string; revision: string; answeredCount: number } & Record<string, unknown>
  const readQuestion = async (): Promise<LevelCheckQuestionDetail> => {
    const response = await request.get(url, { headers })
    expect(response.ok()).toBe(true)
    return (await response.json()).data
  }
  const original = await readQuestion()
  const changePrompt = async (prompt: string, revision: string) => {
    const { hanzi, pinyin, audioText, skill, difficulty, level, status, options } = original
    const changed = await request.put(url, {
      headers,
      params: { expectedRevision: revision },
      data: { prompt, hanzi, pinyin, audioText, skill, difficulty, level, status, options },
    })
    expect(changed.ok()).toBe(true)
    return (await changed.json()).data as LevelCheckQuestionDetail
  }
  const revised = await changePrompt(original.prompt + ' (revised)', original.revision)
  try {
    expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
    const rejected = page.waitForResponse((response) => response.url().endsWith('/students/level-check/next'))
    await page.getByTestId('skip').click()
    expect((await rejected).status()).toBe(400)
    const restart = page.getByRole('button', { name: 'Start level check again' })
    await expect(restart).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('The question changed or your check expired.')
    await expect(page.getByTestId('continue')).toHaveCount(0)
    expect((await readQuestion()).answeredCount).toBe(original.answeredCount)
    await restart.click()
    await expect(page.getByRole('heading', { name: revised.prompt, exact: true })).toBeVisible()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    expect((await readQuestion()).answeredCount).toBe(original.answeredCount + 1)
    await page.getByTestId('change-level').click()
    await page.locator('[data-value="ELEMENTARY"]').click()
    await next.click()
    await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
    await next.click()
    await expect(page.locator('.plan-result-level')).toContainText('HSK 3')
    await expect(page.getByTestId('plan-result-skipped')).toBeVisible()
  } finally {
    await changePrompt(original.prompt, revised.revision)
  }
})

test('returning from a completed check to choose HSK 2 drops the answers and keeps the new start after reload', async ({
  page,
}) => {
  // A skipped listening question counts as an answer only if this browser could have played it.
  await useLocalSpeech(page)
  await registerStudent(page, 'Amina Lee', 'change-placement')
  const next = await reachLevelPicker(page)
  const back = page.getByTestId('setup-secondary')
  await page.locator('[data-value="NOT_SURE"]').click()
  await next.click()
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('level-check-done')).toContainText('Pre-HSK')
  await next.click()
  await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
  await back.click()
  await back.click()
  await expect(page.locator('[data-value="NOT_SURE"]')).toHaveAttribute('aria-pressed', 'true')
  await back.click()
  await expect(page.getByTestId('date-none')).toBeVisible()
  await next.click()
  await page.locator('[data-value="BEGINNER_2"]').click()
  await next.click()
  await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
  await expect(page.getByTestId('focus-suggested')).toHaveCount(0)
  const submitted = page.waitForRequest(
    (request) => new URL(request.url()).pathname === '/api/v1/students/plan' && request.method() === 'POST',
  )
  await next.click()
  expect((await submitted).postDataJSON().levelCheck).toEqual({ selfLevel: 'THE_BASICS', skipped: true, answers: [] })
  await expect(page.locator('.plan-result-level')).toContainText('HSK 2')
  await expect(page.getByTestId('plan-result-skipped')).toBeVisible()
  await next.click()
  await startMyPath(page)
  await page.reload()
  await expect(page.getByTestId('home-next')).toContainText('Time and completed actions')
  await page.goto('/student/progress/plan')
  await expect(page.getByTestId('plan-stats')).toContainText('Self-selected level')
  await expect(page.locator('.plan-stat-value').first()).toContainText('HSK 2')
})

test('a learner who is unsure can reach the advanced band and open the recommended lesson from Home', async ({
  page,
}) => {
  await registerStudent(page, 'Amina Lee', 'assessed-high')
  const next = await reachLevelPicker(page)
  await page.locator('[data-value="NOT_SURE"]').click()
  await next.click()

  await completeAdvancedCheck(page)
  await expect(page.getByTestId('level-check-done')).toContainText('HSK 4+')
  await next.click()
  await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
  await next.click()
  await expect(page.locator('.plan-result-level')).toContainText('HSK 4+')
  await expect(page.getByTestId('plan-result-known')).toBeVisible()
  await next.click()
  await startMyPath(page)
  const lesson = 'Confirming deadlines · 之前'
  await page.goto('/student/home')
  const home = page.getByTestId('home-next')
  await expect(home).toContainText('Planning a team project')
  await home.getByRole('link', { name: 'Start Unit 11' }).click()
  await expect(page.getByRole('heading', { name: lesson, level: 1 })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Answers' })).toBeVisible()
})

for (const [choice, label] of [
  ['BEGINNER_1', 'HSK 1'],
  ['BEGINNER_2', 'HSK 2'],
  ['ELEMENTARY', 'HSK 3'],
  ['INTERMEDIATE', 'HSK 4+'],
] as const) {
  test(`choosing ${label} goes directly to focus and saves that level without a check`, async ({ page }) => {
    const checks: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/students/level-check/next')) checks.push(request.url())
    })
    await registerStudent(page, 'Amina Lee', `level-${choice.toLowerCase().replace('_', '-')}`)
    const next = await reachLevelPicker(page)
    await expect(next).toBeDisabled()
    await page.locator(`[data-value="${choice}"]`).click()
    await expect(next).toHaveText('Continue')
    await next.click()
    await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
    await next.click()
    await expect(page.locator('.plan-result-level')).toContainText(label)
    await expect(page.getByTestId('plan-result-skipped')).not.toContainText('first lesson')
    await next.click()
    await startMyPath(page)
    await page.goto('/student/learn')
    const first = {
      BEGINNER_1: 'Pinyin and tones',
      BEGINNER_2: 'Time and completed actions',
      ELEMENTARY: 'Getting around town',
      INTERMEDIATE: 'Planning a team project',
    }[choice]
    await expect(page.locator('.learn-path-header')).toContainText(first)
    await expect(page.getByTestId('optional-review')).toHaveCount(
      { BEGINNER_1: 0, BEGINNER_2: 1, ELEMENTARY: 2, INTERMEDIATE: 3 }[choice],
    )
    await page.reload()
    await expect(page.locator('.learn-path-header')).toContainText(first)
    await page.goto('/student/progress/plan')
    await expect(page.locator('.plan-stat-value').first()).toContainText(label)
    await expect(page.getByTestId('plan-stats')).toContainText('Self-selected level')
    expect(checks).toHaveLength(0)

    if (choice === 'ELEMENTARY' || choice === 'INTERMEDIATE') {
      await page.getByRole('link', { name: 'Take level check' }).click()
      const skipCheck = page.getByRole('button', { name: 'Skip level check', exact: true })
      await expect(skipCheck).toHaveText('Skip level check')
      if (choice === 'ELEMENTARY') {
        await skipCheck.click()
        const dialog = await expectLeaveStep(page, 'Leave the level check?', 'Leave')
        await dialog.getByRole('button', { name: 'Leave', exact: true }).click()
        await expect(page.getByTestId('plan-stats')).toContainText('Self-selected level')
        await expect(page.locator('.plan-stat-value').first()).toContainText(label)
        await page.getByRole('link', { name: 'Take level check' }).click()
      }
      const review = page.getByTestId('placement-result')
      const unknown = page.getByTestId('skip')
      for (let asked = 0; ; asked++) {
        await expect(unknown.or(review)).toBeVisible()
        if (await review.isVisible()) break
        expect(asked).toBeLessThan(8)
        await unknown.click()
        await page.getByTestId('continue').click()
      }
      await expect(review).toContainText('Pre-HSK')
      if (choice === 'ELEMENTARY') {
        await page.getByTestId('keep-level').click()
        await expect(page.getByTestId('plan-stats')).toContainText(label)
        await page.goto('/student/learn')
        await expect(page.locator('.learn-path-header')).toContainText(first)
      } else {
        const learn = await page.context().newPage()
        await learn.goto('/student/learn')
        await expect(learn.locator('.learn-path-header')).toContainText(first)
        await page.getByTestId('apply-placement').click()
        await page.getByTestId('back-to-plan').click()
        await expect(page.getByTestId('plan-stats')).toContainText('Pre-HSK')
        await expect(page.getByTestId('plan-stats')).not.toContainText('Self-selected level')
        await expect(learn.locator('.learn-path-header')).toContainText('Pinyin and tones')
        await expect(learn.getByTestId('optional-review')).toHaveCount(0)
      }
    }
  })
}

test('a new learner can still leave setup when the choices fail to load', async ({ page, expectedConsoleErrors }) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/students/plan/options', (route) => route.abort('connectionreset'))
  await registerStudent(page, 'Nina Tan', 'later-offline')
  await expect(page.getByRole('heading', { name: 'Your plan could not load' })).toBeVisible()
  await page.getByRole('button', { name: 'Skip plan setup' }).click()
  const dialog = await expectLeaveStep(page, 'Set up your plan later?', 'Set up later')
  await dialog.getByRole('button', { name: 'Set up later' }).click()
  await expect(page.getByTestId('home-build')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('home-next')).toContainText('Start here · Learn · Unit 1')
})

test('skipping midway leaves the standard path available and a later plan keeps completed lessons', async ({
  page,
}) => {
  await registerStudent(page, 'Eva Tan', 'defer-midway')
  const next = await reachLevelPicker(page)
  await page.locator('[data-value="NOT_SURE"]').click()
  await next.click()
  const skipSetup = page.getByRole('button', { name: 'Skip plan setup', exact: true })
  await expect(skipSetup).toHaveText('Skip plan setup')
  await page.getByTestId('skip').click()
  await page.getByTestId('continue').click()
  const question = page.getByText(/^Question 2 of /)
  await expect(question).toBeVisible()
  await skipSetup.click()
  let dialog = await expectLeaveStep(page, 'Set up your plan later?', 'Set up later')
  await dialog.getByRole('button', { name: 'Keep going' }).click()
  await expect(question).toBeVisible()
  await skipSetup.click()
  dialog = await expectLeaveStep(page, 'Set up your plan later?', 'Set up later')
  await dialog.getByRole('button', { name: 'Set up later' }).click()

  const home = page.getByTestId('home-next')
  await expect(home).toContainText('Start here · Learn · Unit 1')
  await home.getByRole('link', { name: 'Start Unit 1' }).click()
  await expect(page.getByRole('heading', { name: 'The four tones · 声调', level: 1 })).toBeAttached()
  const say = page.getByTestId('say-done')
  const skipQuestion = page.getByTestId('skip')
  for (let count = 0; ; count++) {
    await expect(skipQuestion.or(say)).toBeVisible()
    if (await say.isVisible()) break
    expect(count).toBeLessThan(10)
    await skipQuestion.click()
    await page.getByTestId('continue').click()
  }
  await say.click()
  await expect(page.getByTestId('lesson-continue')).toBeVisible()
  await page.locator('a[href="/student/practice/revision"]').click()
  await expect(page).toHaveURL('/student/practice/revision')
  await expect(page.getByTestId('revision-row').first()).toBeVisible()
  await page.goto('/student/home')
  const second = 'Simple finals · a o e i u ü'
  await expect(home).toContainText(second)
  await page.getByRole('link', { name: 'Build my plan' }).click()
  await reachLevelPicker(page)
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  await next.click()
  await expect(page.getByTestId('plan-result-skipped')).toContainText(second)
  await next.click()
  await startMyPath(page)
  await expect(home).toContainText(second)
  await page.goto('/student/learn')
  await expect(page.getByRole('button', { name: 'Lesson 1, The four tones · 声调, done' })).toBeVisible()
  await expect(page.getByRole('button', { name: `Lesson 2, ${second}, current` })).toBeVisible()
})

test('a new learner can set the plan up later and gets Home without a plan', async ({ page }) => {
  const email = await registerStudent(page, 'Farid Ismail', 'later')

  await expect(page).toHaveURL(/\/student\/setup$/)
  await page.getByRole('button', { name: 'Set up later' }).click()
  let dialog = await expectLeaveStep(page, 'Set up your plan later?', 'Set up later')
  await expect(dialog).toContainText('You can build it any time from Home.')
  await dialog.getByRole('button', { name: 'Keep going' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Let’s build your Mandarin plan', level: 2 })).toBeVisible()

  await page.getByRole('button', { name: 'Set up later' }).click()
  dialog = await expectLeaveStep(page, 'Set up your plan later?', 'Set up later')
  await dialog.getByRole('button', { name: 'Set up later' }).click()

  await expect(page).toHaveURL(/\/student\/home$/)
  await expect(page.getByRole('heading', { name: 'Welcome to MandarinSpark, Farid', level: 1 })).toBeAttached()
  await expect(
    page.getByRole('region', { name: 'Build your learning plan' }).getByRole('link', { name: 'Build my plan' }),
  ).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your goal' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Pinyin and tones · 拼音' })).toContainText(
    'Start here · Learn · Unit 1',
  )
  const firstWeek = page.getByRole('region', { name: 'Your first week' })
  await expect(firstWeek.getByRole('group', { name: 'Daily goal' }).getByRole('button')).toHaveText([
    '10 XP',
    '20 XP',
    '30 XP',
  ])
  await expect(firstWeek.getByRole('button', { name: '20 XP' })).toHaveAttribute('aria-pressed', 'true')
  await expectConfirmEmailBanner(page, email)

  // Home no longer sends her to the setup.
  await page.reload()
  await expect(page).toHaveURL(/\/student\/home$/)
  await expect(page.getByRole('region', { name: 'Build your learning plan' })).toBeVisible()
})

async function completeAdvancedCheck(page: Page) {
  // A complete run with the same answers that a learner can select in the published question bank.
  for (const answer of [
    'How much is it?',
    '你叫什么名字？',
    '买',
    '350',
    'rènzhēn',
    '懂',
    'Continue despite a limited budget.',
    'Fix a fence after losing a sheep to prevent more losses.',
  ]) {
    await page.getByRole('list', { name: 'Answers' }).getByRole('button', { name: answer, exact: true }).click()
    await page.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(page.getByTestId('check-bar')).toContainText('Nice!')
    await page.getByTestId('continue').click()
  }
}

test('a rejected placement can restart from plan creation and a higher reassessment opens a new goal', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
  // A skipped listening question counts as an answer only if this browser could have played it.
  await useLocalSpeech(page)
  await registerStudent(page, 'Recheck Learner', 'recheck-learner')
  const next = await reachLevelPicker(page)
  await page.locator('[data-value="NOT_SURE"]').click()
  await next.click()
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('level-check-done')).toContainText('Pre-HSK')
  await next.click()
  await page.route(
    '**/api/v1/students/plan',
    (route) =>
      route.fulfill({
        status: 400,
        json: { success: false, message: 'Finish the level check first.', fieldErrors: {} },
      }),
    { times: 1 },
  )
  await next.click()
  await page.getByTestId('setup-restart-check').click()
  await expect(page.getByTestId('skip')).toBeEnabled()
  await page.getByTestId('change-level').click()
  await page.locator('[data-value="BEGINNER_1"]').click()
  await next.click()
  await next.click()
  await expect(page.locator('.plan-result-level')).toContainText('HSK 1')
  await next.click()
  await startMyPath(page)
  await page.goto('/student/progress/plan/level-check')
  await completeAdvancedCheck(page)
  await page.getByTestId('apply-placement').click()
  await expect(page.getByTestId('level-check-done')).toContainText('HSK 4+')
  await page.getByTestId('retake-new-goal').click()
  const drawer = page.getByTestId('update-goal-drawer')
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await page.reload()
  await expect(page.locator('.plan-stat-value').first()).toContainText('HSK 4+')
})
