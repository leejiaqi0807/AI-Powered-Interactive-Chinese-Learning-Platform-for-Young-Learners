import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { buildSetupDraft, checkMilestone, skipUntil } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  registerStudent,
  resetNextRequest,
  requiredAttribute,
  signIn,
  signOut,
  test,
} from './support'

function latest(owner: number, fields: string) {
  return fixtureSql(
    `SELECT ${fields} FROM learning_plans WHERE student_id=${owner} ORDER BY version DESC LIMIT 1`,
  ).trim()
}

function active(owner: number) {
  return Number(fixtureSql(`SELECT COUNT(*) FROM learning_plans WHERE student_id=${owner} AND active AND confirmed`))
}

async function pickDate(page: Page, daysFromToday: number) {
  await page.getByTestId('date-field').click()
  const days = page.locator('button[data-day]')
  await expect(page.locator('button[aria-current=date]')).toBeDisabled()
  const first = page.locator('button[data-day]:enabled').nth(daysFromToday - 1)
  await expect(first).toBeVisible()
  const day = await requiredAttribute(first, 'data-day')
  const today = await requiredAttribute(days.and(page.locator('[aria-current=date]')), 'data-day')
  expect(Date.parse(day) - Date.parse(today)).toBe(daysFromToday * 86400 * 1000)
  await first.click()
  await page.getByTestId('calendar-use').click()
  return day
}

test('a short deadline creates a milestone and a missed goal leads to adjustment, expiry and a single replacement plan', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Deadline Reader', 'deadlines')
  const owner = studentId(learner.email)
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="OTHER"]').click()
  const reason = page.locator('input[id$="-reason-text"]')
  const why = '林'.repeat(120)
  await reason.fill(why + 'a')
  await expect(reason).toHaveValue(why)
  await next.click()
  const goal = page.locator('textarea[id$="-own-words"]')
  const wish = '阅读'.repeat(100)
  await goal.fill(wish + 'a')
  await expect(goal).toHaveValue(wish)
  await next.click()
  const date = await pickDate(page, 1)
  const pace = page.getByTestId('pace-choices')
  await pace.locator('[data-value="UNDER_30_MIN"]').click()
  await next.click()
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  const skills = page.getByTestId('focus-choices')
  const choose = (skill: string) => skills.locator(`[data-value="${skill}"]`)
  for (const skill of ['READING', 'WRITING', 'LISTENING']) await choose(skill).click()
  await expect(page.getByRole('alert').filter({ hasText: 'pick up to 2' })).toBeVisible()
  await expect(choose('LISTENING')).toHaveAttribute('aria-pressed', 'false')
  await choose('WRITING').click()
  await choose('SPEAKING').click()
  await expect(skills.locator('[aria-pressed=true]')).toHaveCount(2)
  await next.click()
  const result = page.getByTestId('plan-result')
  await expect(result).toBeVisible()
  await expect(page.getByTestId('plan-result-milestone')).toContainText('first milestone')
  await expect(result.locator('.plan-result-quote')).toContainText('First milestone by')
  const target = page.getByTestId('daily-goal-30')
  const originalGoal = page.getByTestId('daily-goal-20')
  const goalError = page.locator('.plan-daily-goal .field-error')
  const goalSaved = () => fixtureSql(`SELECT daily_goal_xp FROM student_profiles WHERE id=${owner}`).trim()
  await expect(originalGoal).toHaveAttribute('aria-pressed', 'true')
  let attempts = 0
  await page.route('**/students/daily-goal', (route) => {
    if (route.request().method() === 'PUT' && attempts++ === 0) return route.abort('connectionreset')
    return route.continue()
  })
  expectedConsoleErrors.push(CONNECTION_RESET)
  await target.click()
  await expect(goalError).toBeVisible()
  await expect(originalGoal).toHaveAttribute('aria-pressed', 'true')
  expect(goalSaved()).toBe('20')
  await target.click()
  await expect(target).toHaveAttribute('aria-pressed', 'true')
  await expect(goalError).toHaveCount(0)
  expect(attempts).toBe(2)
  expect(goalSaved()).toBe('30')
  expect(active(owner)).toBe(0)
  expect(
    latest(
      owner,
      'CHAR_LENGTH(reason_text),CHAR_LENGTH(goal_text),deadline,plan_pace,confirmed+0,active+0,milestone_week',
    ),
  ).toBe(`120\t200\t${date}\tUNDER_30_MIN\t0\t0\t1`)
  const savedSkills = latest(owner, 'focus_skills')
  expect(savedSkills).toContain('READING')
  expect(savedSkills).toContain('SPEAKING')
  expect(savedSkills).not.toContain('WRITING')
  await next.click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  const original = Number(latest(owner, 'id'))
  expect(original).toBeGreaterThan(0)
  // This reproduces a browser left open overnight. The server must check the deadline under the lock.
  fixtureSql(
    `UPDATE learning_plans SET starts_on=starts_on-INTERVAL 1 DAY, deadline=starts_on+INTERVAL 1 DAY WHERE id=${original}`,
  )
  expectedConsoleErrors.push(CONFLICT)
  const confirm = page.waitForResponse('**/api/v1/students/plan/confirm?*')
  await next.click()
  expect((await confirm).status()).toBe(409)
  await expect(page.getByTestId('plan-start-error')).toBeVisible()
  expect(active(owner)).toBe(0)
  await page.getByTestId('setup-pick-new-date').click()
  await expect(page.getByTestId('save-rebuild')).toBeDisabled()
  await expect(goal).toHaveValue(wish)
  await pickDate(page, 2)
  await page.getByTestId('save-rebuild').click()
  await expect(result).toBeVisible()
  await expect(target).toHaveAttribute('aria-pressed', 'true')
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await expect(page.getByTestId('home-goal')).toContainText('first milestone')
  const started = Number(latest(owner, 'id'))
  expect(active(owner)).toBe(1)
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  await checkMilestone(page)
  await page.goto('/student/home')
  await expect(page.getByTestId('home-goal')).toContainText('first milestone')
  fixtureSql(`UPDATE learning_plans SET starts_on=starts_on-INTERVAL 1 DAY WHERE id=${started}`)
  await page.reload()
  await expect(page.getByTestId('home-plan-notice')).toContainText('missed your daily goal on 1 day')
  const edit = page.getByTestId('home-goal-action')
  await expect(edit).toHaveText('Adjust plan')
  await edit.click()
  const drawer = page.getByTestId('update-goal-drawer')
  await expect(drawer).toBeVisible()
  await expect(goal).toHaveValue(wish)
  await expect(reason).toHaveValue(why)
  await reason.fill('')
  await goal.fill('')
  await expect(page.getByTestId('other-goal-hint')).toBeVisible()
  await expect(page.getByTestId('rebuild')).toBeDisabled()
  await drawer.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(goal).toHaveValue('')
  await page.goBack()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(drawer).toBeVisible()
  await expect(goal).toHaveValue('')
  await page.keyboard.press('Escape')
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(drawer).toBeHidden()
  expect(latest(owner, 'id,CHAR_LENGTH(goal_text)')).toBe(started + '\t200')
  fixtureSql(
    `UPDATE learning_plans SET starts_on=starts_on-INTERVAL 3 DAY,deadline=deadline-INTERVAL 3 DAY WHERE id=${started}`,
  )
  await page.goto('/student/home')
  await expect(page.getByTestId('home-goal-status')).toHaveText('Plan ended')
  await expect(page.getByTestId('home-plan-notice')).toContainText('goal date has passed')
  await expect(edit).toHaveText('Set a new goal')
  await edit.click()
  await expect(page.getByTestId('deadline-passed')).toBeVisible()
  await expect(page.getByTestId('rebuild')).toBeDisabled()
  await page.getByTestId('date-none').click()
  await pace.locator('[data-value="HOURS_2_PLUS"]').click()
  await goal.fill('Read my favourite stories')
  await page.getByTestId('rebuild').click()
  await expect(drawer).toBeHidden()
  await page.reload()
  await expect(page.getByTestId('plan-stats')).not.toContainText('Plan ended')
  await expect(page.getByTestId('plan-milestone')).toHaveCount(0)
  expect(active(owner)).toBe(1)
  expect(latest(owner, 'active+0,confirmed+0,deadline IS NULL,plan_pace,goal_text')).toBe(
    '1\t1\t1\tHOURS_2_PLUS\tRead my favourite stories',
  )
  expect(
    fixtureSql(`SELECT active+0,confirmed+0,CHAR_LENGTH(goal_text) FROM learning_plans WHERE id=${started}`).trim(),
  ).toBe('0\t1\t200')
  await page.goto('/student/home')
  await expect(page.getByTestId('home-plan-notice')).toHaveCount(0)
  await expect(edit).toHaveText('View my plan')
  await page.getByTestId('home-next').getByRole('link').first().click()
  await expect(page.getByTestId('check')).toBeVisible()
})

test('a day-old draft cannot start and repeating a placement at the same level records the check without another plan', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Aged Draft', 'aged-draft')
  const owner = studentId(learner.email)
  const next = await buildSetupDraft(page)
  const oldId = Number(latest(owner, 'id'))
  expect(oldId).toBeGreaterThan(0)
  fixtureSql(`UPDATE learning_plans SET created_at=NOW()-INTERVAL 25 HOUR WHERE id=${oldId}`)
  expectedConsoleErrors.push(CONFLICT)
  const rejected = page.waitForResponse('**/api/v1/students/plan/confirm?*')
  await next.click()
  expect((await rejected).status()).toBe(409)
  await expect(page.getByTestId('plan-start-error')).toBeVisible()
  expect(active(owner)).toBe(0)
  await page.getByTestId('setup-build-again').click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  const current = Number(latest(owner, 'id'))
  expect(current).toBeGreaterThan(oldId)
  expect(active(owner)).toBe(0)
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  const plan = page.getByTestId('plan-stats')
  await expect(plan).toContainText('Pre-HSK')
  const version = latest(owner, 'id,version')
  const result = page.getByTestId('level-check-done')
  const apply = page.getByTestId('apply-placement')
  for (let attempt = 1; attempt <= 2; attempt++) {
    await page.locator('a[href="/student/progress/plan/level-check"]').click()
    await skipUntil(page, apply.or(result))
    if (await apply.isVisible()) await apply.click()
    await expect(result).toContainText('Pre-HSK')
    await page.getByTestId('back-to-plan').click()
    await expect(plan).toContainText('Pre-HSK')
    expect(active(owner)).toBe(1)
    expect(latest(owner, 'id,version')).toBe(version)
    expect(latest(owner, 'level_checked_at IS NOT NULL,level_check_answered,active+0,confirmed+0')).toBe('1\t3\t1\t1')
    expect(Number(fixtureSql(`SELECT COUNT(*) FROM points_transactions WHERE student_id=${owner}`))).toBe(0)
  }
  await signOut(page, learner)
  await signIn(page, learner, '/student/progress/plan')
  await expect(plan).toContainText('Pre-HSK')
  await expect(plan).not.toContainText('Self-selected level')
  expect(latest(owner, 'id,version')).toBe(version)
})

test('optional class choice survives an interrupted save, plan rebuild and a new session through joining the chosen class', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const learner = await registerStudent(page, 'Class Picker', 'class-choice')
  const owner = studentId(learner.email)
  const next = await buildSetupDraft(page)
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  const update = page.getByTestId('update-goal')
  const drawer = page.getByTestId('update-goal-drawer')
  const rebuild = page.getByTestId('rebuild')
  await update.click()
  for (const item of ['WORK', 'TALK_ABOUT_WORK', 'JUST_FOR_ME', 'ENJOY_MEDIA', 'TRAVEL']) {
    await drawer.locator(`[data-value="${item}"]`).click()
  }
  await rebuild.click()
  await expect(drawer).toBeHidden()
  const options = page.locator('button[data-testid^=pick-class-]')
  await expect(options).toHaveCount(2)
  const label = await requiredAttribute(options.last(), 'data-testid')
  const pickedId = Number(label.split('-').pop())
  const pick = page.getByTestId(label)
  expect(pickedId).toBeGreaterThan(0)
  const endpoint = '**/api/v1/students/plan/class-pick?*'
  expectedConsoleErrors.push(CONNECTION_RESET)
  // Keep the intercept in place for all three outcomes. Removing it while Chromium starts
  // the immediate GET can drop that request along with the injected connection loss.
  let attempt = 0
  let loseReadback = false
  await page.route(endpoint, async (route) => {
    attempt++
    if (attempt > 3) return route.continue()
    if (attempt > 1) {
      const saved = await route.fetch()
      expect(saved.status()).toBe(200)
    }
    loseReadback = attempt === 3
    await route.abort('connectionreset')
  })
  await page.route(/\/students\/plan(?:\?.*)?$/, (route) => {
    if (!loseReadback || route.request().method() !== 'GET') return route.continue()
    loseReadback = false
    return route.abort('connectionreset')
  })
  await pick.click()
  await expect(page.getByTestId('pick-error')).toBeVisible()
  await expect(pick).toHaveAttribute('aria-pressed', 'false')
  expect(latest(owner, 'picked_class_id IS NULL')).toBe('1')
  // The retry reaches the server, but the response is lost. The page must read back the confirmed choice.
  const refetch = page.waitForResponse(
    (res) => new URL(res.url()).pathname.endsWith('/students/plan') && res.request().method() === 'GET',
  )
  await pick.click()
  expect((await refetch).ok()).toBe(true)
  await expect(page.getByTestId('pick-error')).toHaveCount(0)
  await expect(pick).toHaveAttribute('aria-pressed', 'true')
  expect(Number(latest(owner, 'picked_class_id'))).toBe(pickedId)

  // Neither the response nor the automatic readback reaches this browser. A full reload must reveal the saved choice.
  const other = options.first()
  const otherId = Number((await requiredAttribute(other, 'data-testid')).split('-').pop())
  expect(otherId).not.toBe(pickedId)
  await other.click()
  await expect(page.getByTestId('pick-error')).toContainText('The last confirmed choice is shown')
  await expect(pick).toHaveAttribute('aria-pressed', 'true')
  expect(Number(latest(owner, 'picked_class_id'))).toBe(otherId)
  await page.reload()
  await expect(other).toHaveAttribute('aria-pressed', 'true')
  await expect(pick).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('pick-error')).toHaveCount(0)
  const selectAgain = page.waitForResponse(endpoint)
  await pick.click()
  expect((await selectAgain).ok()).toBe(true)
  await expect(pick).toHaveAttribute('aria-pressed', 'true')
  expect(Number(latest(owner, 'picked_class_id'))).toBe(pickedId)
  const before = Number(latest(owner, 'id'))
  await update.click()
  const pace = drawer.locator('[data-value="MINUTES_30_TO_60"]')
  await pace.click()
  await resetNextRequest(page, '**/students/plan/goal*')
  await rebuild.click()
  await expect(page.getByTestId('rebuild-error')).toBeFocused()
  await expect(pace).toHaveAttribute('aria-pressed', 'true')
  expect(Number(latest(owner, 'id'))).toBe(before)
  expect(active(owner)).toBe(1)
  await rebuild.click()
  await expect(drawer).toBeHidden()
  await expect(pick).toHaveAttribute('aria-pressed', 'true')
  expect(Number(latest(owner, 'id'))).toBeGreaterThan(before)
  expect(latest(owner, 'picked_class_id,plan_pace')).toBe(pickedId + '\tMINUTES_30_TO_60')
  expect(active(owner)).toBe(1)
  const route = '/student/classes/' + pickedId
  const admin = '/admin/content/classes/' + pickedId
  const planPath = '/student/progress/plan'
  const choice = latest(owner, 'id,version,picked_class_id')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  await page.getByTestId('archive-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-class')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/home')
  await expect(page.getByTestId('home-next')).toBeVisible()
  await expect(page.locator(`main a[href="${route}"]`)).toHaveCount(0)
  await page.getByTestId('home-goal-action').click()
  await expect(page).toHaveURL(planPath)
  await expect(page.locator(`.plan-road-branch a[href="/student/classes/${otherId}"]`)).toBeVisible()
  await expect(page.locator(`main a[href="${route}"]`)).toHaveCount(0)
  await expect(options).toHaveCount(0)
  expect(latest(owner, 'id,version,picked_class_id')).toBe(choice)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  await page.getByTestId('restore-class').click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/home')
  await page.locator(`main a[href="${route}"]`).click()
  await expect(page).toHaveURL(route)
  await page.getByTestId('join-class').click()
  await expect(page.getByTestId('join-class')).toHaveCount(0)
  await page.goto('/student/progress/plan')
  await expect(page.locator(`.plan-road-joined a[href="${route}"]`)).toBeVisible()
  await expect(options).toHaveCount(0)
  await page.locator(`.plan-road-joined a[href="${route}"]`).click()
  await expect(page).toHaveURL(route)
  await expect(page.getByRole('button', { name: 'Leave class' })).toBeVisible()
  const current = latest(owner, 'id,version')
  const joined = page.locator('.plan-road-joined')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  const bookmark = await requiredAttribute(page.locator('a[data-testid^=edit-lesson-]').first(), 'href')
  await page.getByTestId('archive-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-class')).toBeVisible()
  await expect(page.locator('a[data-testid^=edit-lesson-]')).toHaveCount(0)
  await page.goto(bookmark)
  await expect(page.getByTestId('read-only-reason')).toBeVisible()
  await expect(page.locator('#lesson-title')).toBeDisabled()
  await expect(page.getByTestId('archive-lesson')).toHaveCount(0)
  await page.locator('main a[href$="/activities"]').click()
  await expect(page.getByTestId('activity-slot')).toHaveCount(3)
  await expect(page.getByTestId('activity-slot').getByRole('button')).toHaveCount(0)
  await page.locator('main a[href$="/quiz"]').click()
  await expect(page.getByTestId('quiz-question').first()).toBeVisible()
  await expect(page.getByTestId('copy-lesson')).toHaveCount(0)
  await expect(page.getByTestId('save-draft')).toHaveCount(0)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, planPath)
  await expect(joined).toContainText('Archived')
  await joined.getByRole('link').click()
  await expect(page).toHaveURL(route)
  await expect(page.getByTestId('class-archived')).toBeVisible()
  await expect(page.getByTestId('leave-class')).toHaveCount(0)
  expect(latest(owner, 'id,version')).toBe(current)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  await page.getByTestId('restore-class').click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await page.goto(bookmark)
  await expect(page.locator('#lesson-title')).toBeEnabled()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, planPath)
  await expect(joined.locator('.plan-road-meta')).toBeVisible()
  await expect(joined).not.toContainText('Archived')
  await joined.getByRole('link').click()
  await expect(page).toHaveURL(route)
  await expect(page.getByTestId('leave-class')).toBeVisible()
  expect(latest(owner, 'id,version')).toBe(current)
})

test('failed automatic redirects reopen setup and the activated plan in fresh documents with the same account', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Returning Reader', 'setup-route')
  const owner = studentId(learner.email)
  expectedConsoleErrors.push(CONNECTION_RESET)
  async function interrupt(source: string, bundle: string, destination: string) {
    const download = '**/assets/' + bundle + '-*.js'
    await page.route(download, (route) => route.abort('connectionreset'))
    await page.goto(source)
    const retry = page.getByRole('button', { name: 'Try again', exact: true })
    await expect(retry).toBeVisible()
    await expect(page).toHaveURL(source)
    await page.unroute(download)
    await retry.click()
    await expect(page).toHaveURL(destination)
    await expect(retry).toBeHidden()
  }
  await interrupt('/student/home', 'StudentSetupPage', '/student/setup')
  expect(active(owner)).toBe(0)
  const next = await buildSetupDraft(page)
  await next.click()
  await expect(page).toHaveURL('/student/home')
  const id = latest(owner, 'id')
  expect(active(owner)).toBe(1)
  await interrupt('/student/setup', 'StudentPlanPage', '/student/progress/plan')
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  expect(latest(owner, 'id')).toBe(id)
  expect(active(owner)).toBe(1)
})

test('reopening an expired draft and choosing the last permitted day respects the 730 day limit through activation', async ({
  page,
}) => {
  const learner = await registerStudent(page, 'Calendar Reader', 'calendar-end')
  const owner = studentId(learner.email)
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="TRAVEL"]').click()
  await next.click()
  await next.click()
  const tomorrow = await pickDate(page, 1)
  await next.click()
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  await next.click()
  const result = page.getByTestId('plan-result')
  await expect(result).toBeVisible()
  const before = Number(latest(owner, 'id'))
  expect(latest(owner, 'deadline')).toBe(tomorrow)
  // Reopen a saved draft on its due day without changing the host clock.
  fixtureSql(
    `UPDATE learning_plans SET starts_on=starts_on-INTERVAL 1 DAY,deadline=deadline-INTERVAL 1 DAY WHERE id=${before}`,
  )
  await page.reload()
  await expect(result).toBeVisible()
  await page.getByTestId('setup-secondary').click()
  const dialog = page.getByTestId('edit-goal-dialog')
  const notice = dialog.locator('.callout[role="status"]')
  await expect(notice).toContainText('Your goal date is today.')
  const save = page.getByTestId('save-rebuild')
  await expect(save).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(latest(owner, 'id')).toBe(String(before))
  await page.getByTestId('setup-secondary').click()
  await page.getByTestId('date-field').click()
  await expect(page.getByTestId('calendar-earlier')).toBeDisabled()
  const today = await requiredAttribute(page.locator('button[aria-current=date]'), 'data-day')
  const limit = new Date(Date.parse(today) + 730 * 86400000).toISOString().slice(0, 10)
  const later = page.getByTestId('calendar-later')
  let moves = 0
  while (await later.isEnabled()) {
    await later.click()
    expect(++moves).toBeLessThanOrEqual(24)
  }
  await expect(later).toBeDisabled()
  await expect(page.locator('button[data-day]:focus')).toHaveCount(1)
  const end = page.locator('button[data-day]:enabled').last()
  await expect(end).toHaveAttribute('data-day', limit)
  await end.focus()
  for (const key of ['ArrowRight', 'ArrowDown', 'PageDown']) {
    await page.keyboard.press(key)
    await expect(end).toBeFocused()
  }
  await page.keyboard.press('Enter')
  await page.getByTestId('calendar-use').click()
  await expect(notice).toHaveCount(0)
  await save.click()
  await expect(dialog).toBeHidden()
  await expect(result).toBeVisible()
  expect(Number(latest(owner, 'id'))).toBeGreaterThan(before)
  expect(latest(owner, 'deadline')).toBe(limit)
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.goto('/student/progress/plan')
  await expect(page.getByTestId('plan-path')).toBeVisible()
  expect(latest(owner, 'deadline,active+0,confirmed+0')).toBe(limit + '\t1\t1')
  expect(active(owner)).toBe(1)
})

test('two tabs keep different goal edits until the learner explicitly replaces the other goal', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Plan Editor', 'goal-conflict')
  const owner = studentId(learner.email)
  const next = await buildSetupDraft(page)
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  await page.getByTestId('update-goal').click()
  const words = 'Visit family in Chengdu'
  const otherWords = 'Buy a train ticket to Shanghai'
  const goal = 'textarea[id$="-own-words"]'
  await page.locator(goal).fill(words)

  const other = await page.context().newPage()
  await other.goto('/student/progress/plan')
  await other.getByTestId('update-goal').click()
  await other.locator(goal).fill(otherWords)
  await other.getByTestId('rebuild').click()
  await expect(other.getByTestId('update-goal-drawer')).toBeHidden()
  expect(latest(owner, 'goal_text')).toBe(otherWords)

  await page.bringToFront()
  expectedConsoleErrors.push(CONFLICT)
  const rebuild = page.getByTestId('rebuild')
  await rebuild.click()
  const notice = page.getByTestId('rebuild-error')
  await expect(notice).toContainText('Your edits are still here')
  await expect(notice).toBeFocused()
  await expect(page.locator(goal)).toHaveValue(words)
  expect(latest(owner, 'goal_text')).toBe(otherWords)
  await rebuild.click()
  await expect(page.getByTestId('update-goal-drawer')).toBeHidden()
  expect(latest(owner, 'goal_text')).toBe(words)
  expect(active(owner)).toBe(1)
})

test('an empty question bank returns the learner to the same active plan without submitting a retake', async ({
  page,
}) => {
  const learner = await registerStudent(page, 'Returning Learner', 'empty-bank')
  const owner = studentId(learner.email)
  const confirm = await buildSetupDraft(page)
  await confirm.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  const snapshot = () =>
    latest(owner, 'id,version,placed_level,level_checked_at,level_check_answered,known_skills,new_skills')
  const before = snapshot()
  expect(active(owner)).toBe(1)
  const published = fixtureSql("SELECT id FROM level_check_questions WHERE publish_status='PUBLISHED' ORDER BY id")
    .trim()
    .split(/\s+/)
  expect(published.every((id) => /^\d+$/.test(id))).toBe(true)
  const selection = ' WHERE id IN (' + published.join(',') + ')'
  let saves = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/plan/level-check')) saves++
  })
  fixtureSql("UPDATE level_check_questions SET publish_status='DRAFT'" + selection)
  try {
    const first = page.waitForResponse('**/students/level-check/next')
    await page.locator('a[href="/student/progress/plan/level-check"]').click()
    expect(await (await first).json()).toMatchObject({ success: true, data: { done: true, answeredCount: 0 } })
    await page.getByTestId('check-unavailable').getByRole('link').click()
    await expect(page).toHaveURL('/student/progress/plan')
    await page.reload()
    await expect(page.getByTestId('plan-stats')).toBeVisible()
    expect(saves).toBe(0)
    expect(active(owner)).toBe(1)
    expect(snapshot()).toBe(before)
  } finally {
    fixtureSql("UPDATE level_check_questions SET publish_status='PUBLISHED'" + selection)
  }
  await page.locator('a[href="/student/progress/plan/level-check"]').click()
  await expect(page.getByTestId('skip')).toBeVisible()
  expect(snapshot()).toBe(before)
  const apply = page.getByTestId('apply-placement')
  const done = page.getByTestId('level-check-done')
  await skipUntil(page, apply.or(done))
  if (await apply.isVisible()) await apply.click()
  await expect(done).toBeVisible()
  expect(saves).toBe(1)
  expect(Number(latest(owner, 'level_check_answered'))).toBeGreaterThan(0)
  expect(active(owner)).toBe(1)
})
