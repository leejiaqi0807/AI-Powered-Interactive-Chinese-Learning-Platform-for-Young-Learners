import type { RewardSummaryResponse } from '../src/types/api'
import { fixtureSql, studentId } from './localDatabase'
import { buildSetupDraft, selectPracticeSet } from './studentSupport'
import { expect, failedWith, registerStudent, resultOf, saveAndWait, sidebar, submitSignIn, test } from './support'

// One account, two devices. The sign-in pause is per address and IP. It must not end an existing
// session, stop learning or change the time at which the student's daily counters turn over.
test('an open Home crosses midnight, Revision continues the streak and the other device signs in when its pause ends', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(1_100_000)
  const learner = await registerStudent(page, 'Midnight Learner', 'midnight')
  await (await buildSetupDraft(page)).click()
  const peer = otherDevice.page
  await peer.goto('/auth')
  for (let n = 0; n < 5; n++) {
    const refusal = peer.waitForResponse('**/api/v1/auth/login')
    await submitSignIn(peer, { email: learner.email, password: 'Incorrect-fixture-value' })
    expect((await refusal).status()).toBe(401)
    await expect(peer.getByTestId('auth-error')).toBeVisible()
  }
  otherDevice.expectedConsoleErrors.push(failedWith(429))
  const start = Date.now()
  const pause = peer.waitForResponse('**/api/v1/auth/login')
  await submitSignIn(peer, learner)
  const refusal = await pause
  expect(refusal.status()).toBe(429)
  const seconds = Number(refusal.headers()['retry-after'])
  expect(seconds).toBeGreaterThan(840)
  const login = peer.getByTestId('login-submit')
  await expect(peer.getByTestId('auth-locked')).toContainText('15 minutes')
  await expect(login).toBeDisabled()

  const practice = sidebar(page).getByRole('link', { name: /^Practice/ })
  await practice.click()
  await selectPracticeSet(page, 'Travel Words')
  for (const word of ['机场', '飞机', '酒店', '护照', '地铁', '出租车']) {
    await expect(page.getByTestId('flashcard')).toContainText(word)
    await page.getByTestId('flip').click()
    await page.getByTestId(word === '机场' ? 'rate-learning' : 'rate-known').click()
  }
  await expect(page.getByTestId('set-done')).toBeVisible()
  const id = studentId(learner.email)
  const state = () =>
    fixtureSql(`SELECT p.total_points,d.current_streak,d.best_streak,d.last_learning_date
    FROM student_profiles p JOIN daily_streaks d ON d.student_id=p.id WHERE p.id=${id}`).trim()
  // A 15 XP set alone does not meet the default 20 XP goal. Lowering it earns today's bonus once.
  expect(state()).toBe('')
  expect(fixtureSql('SELECT total_points,daily_goal_xp FROM student_profiles WHERE id=' + id).trim()).toBe('15\t20')
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  await page.getByTestId('account-goal-10').click()
  await saveAndWait(page.getByTestId('account-save'))
  expect(state()).toMatch(/^20\t1\t1\t\d{4}-\d{2}-\d{2}$/)
  const tonight = state()
  const tomorrow = new Date(Date.parse(tonight.split('\t').at(-1)!) + 86_400_000).toISOString().slice(0, 10)
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  const daily = page.getByRole('region', { name: 'Daily goal' })
  await expect(daily).toContainText(/20\s*\/\s*10 XP/)
  const rollover = await page.waitForResponse(
    async (response) => {
      if (!response.url().endsWith('/students/rewards')) return false
      return (await resultOf<RewardSummaryResponse>(response)).platformDay === tomorrow
    },
    { timeout: 300_000 },
  )
  expect((await resultOf<RewardSummaryResponse>(rollover)).totalPoints).toBe(20)
  await expect(daily.getByText(/^0\s*\/\s*10 XP$/)).toBeVisible()
  expect(state()).toBe(tonight)
  await expect(login).toBeDisabled()

  await practice.click()
  await page
    .getByRole('navigation', { name: 'Practice activities' })
    .getByRole('link', { name: /^Revision/ })
    .click()
  await expect(page.getByTestId('revision-row')).toHaveCount(1)
  await page.getByTestId('start-review').click()
  const task = page.getByRole('region', { name: 'Select the correct meaning' })
  await expect(task).toContainText('机场')
  await task.getByRole('button', { name: 'airport', exact: true }).click()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  await page.getByTestId('continue').click()
  await expect(page.getByTestId('review-complete')).toContainText('15 / 10 XP today')
  await page.getByTestId('review-done').click()
  expect(state()).toBe('35\t2\t2\t' + tomorrow)
  await expect(login).toBeEnabled({ timeout: seconds * 1000 + 15_000 })
  expect(Date.now() - start).toBeGreaterThanOrEqual(seconds * 1000 - 1000)
  await expect(peer.getByTestId('auth-locked')).toHaveCount(0)
  const fresh = peer.waitForResponse('**/api/v1/students/rewards')
  await submitSignIn(peer, learner)
  await expect(peer).toHaveURL('/student/home')
  expect(await resultOf<RewardSummaryResponse>(await fresh)).toMatchObject({
    totalPoints: 35,
    currentStreak: 2,
    bestStreak: 2,
    platformDay: tomorrow,
  })
  await expect(peer.getByRole('region', { name: 'Daily goal' })).toContainText(/15\s*\/\s*10 XP/)
  expect(state()).toBe('35\t2\t2\t' + tomorrow)
})
