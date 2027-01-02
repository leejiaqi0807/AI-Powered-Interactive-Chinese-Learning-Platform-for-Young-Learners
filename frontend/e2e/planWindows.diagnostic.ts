/**
 * SIMULATED elapsed time, on the disposable stack prepared by fixtures/plan-windows-copy.js only.
 * Browser input is the only source of business writes. Neither the browser nor the database clock moves.
 */
import { existsSync, writeFileSync } from 'node:fs'

import type { Page } from '@playwright/test'

import type { LevelCheckStep } from '../src/types/learn'
import type { LearningPlan, RetakeResult } from '../src/types/plan'
import { E2E_DATABASE, fixtureSql, studentId } from './localDatabase'
import { buildSetupDraft, completeAdvancedCheck, reachLevelPicker, answerLesson, skipUntil } from './studentSupport'
import {
  CONFLICT,
  expect,
  failedWith,
  registerStudent,
  requiredAttribute,
  resultOf,
  signIn,
  signOut,
  test,
} from './support'

if (
  process.env.E2E_LONG_WINDOWS !== '1' ||
  !existsSync('../.disposable') ||
  existsSync('../.git') ||
  process.env.DB_HOST !== '127.0.0.1' ||
  E2E_DATABASE !== 'ai_chinese_learning_e2e'
) {
  throw new Error('Plan windows require a disposable demo copy and loopback database.')
}

function shift(value: '0' | 'assessment:1441' | 'draft:1500') {
  writeFileSync('../backend/target-e2e/time-shift.txt', value)
}

test.beforeEach(() => shift('0'))
test.afterEach(() => shift('0'))

function response(page: Page, path: string, method = 'POST') {
  return page.waitForResponse(
    (r) => r.request().method() === method && new URL(r.url()).pathname === '/api/v1/students/' + path,
  )
}

function plans(owner: number) {
  return fixtureSql(
    'SELECT id,active+0,confirmed+0,placed_level,level_check_answered,deadline,goal_text,level_checked_at,version,known_skills,new_skills FROM learning_plans WHERE student_id=' +
      owner +
      ' ORDER BY id',
  ).trim()
}

function account(owner: number) {
  return fixtureSql('SELECT plan_setup_state,total_points FROM student_profiles WHERE id=' + owner).trim()
}

const marked = () => Number(fixtureSql('SELECT SUM(answered_count) FROM level_check_questions'))

async function tryOldResult(page: Page, owner: number, retake: boolean) {
  const before = plans(owner)
  const count = marked()
  shift('assessment:1441')
  const pending = response(page, retake ? 'plan/level-check' : 'plan')
  await page.getByTestId(retake ? 'apply-placement' : 'setup-primary').click()
  const refusal = await pending
  expect(refusal.status()).toBe(400)
  expect(await refusal.json()).toMatchObject({ success: false, message: 'Start the level check again.' })
  const submitted = refusal.request().postDataJSON()
  if (retake) expect(submitted.basePlanId).toBe(Number(before.split('\t')[0]))
  else expect(submitted.levelCheck.answers).toHaveLength(8)

  const restart = page.getByTestId(retake ? 'retake-restart' : 'setup-restart-check')
  await expect(restart).toBeVisible()
  expect(plans(owner)).toBe(before)
  expect(account(owner)).toBe(retake ? 'COMPLETED\t0' : 'NOT_STARTED\t0')
  expect(marked()).toBe(count)
  // Remain 24 h 1 min ahead for the entire fresh run and its submission.
  const fresh = response(page, 'level-check/next')
  await restart.click()
  const request = (await fresh).request().postDataJSON()
  expect(request.answers).toEqual([])
  if (retake) expect(request.startLevel).toBe('BEGINNER_1')
  const first = await resultOf<LevelCheckStep>(fresh)
  expect(first).toMatchObject({ done: false, answeredCount: 0, result: null })
  expect(first.next).not.toBeNull()
  await expect(page.getByTestId('skip')).toBeEnabled()
  expect(marked()).toBe(count)
}

async function startFromPreview(page: Page, owner: number, id: number) {
  await expect(page.getByTestId('plan-result')).toBeVisible()
  const next = page.getByTestId('setup-primary')
  await next.click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  const saved = response(page, 'plan/confirm')
  await next.click()
  expect((await resultOf<LearningPlan>(saved)).id).toBe(id)
  await expect(page).toHaveURL('/student/home')
  expect(plans(owner).split('\t').slice(0, 3)).toEqual([String(id), '1', '1'])
  expect(account(owner)).toBe('COMPLETED\t0')
}

async function finishFirstLesson(page: Page, owner: number, unit: number) {
  const open = page.getByTestId('home-continue')
  await expect(open).toHaveText('Start Unit ' + unit)
  await open.click()
  const say = page.getByTestId('say-done')
  await answerLesson(page)
  await say.click()
  await page.getByTestId('lesson-continue').click()
  await expect(page.getByTestId('next-goal')).toBeVisible()
  expect(account(owner)).toBe('COMPLETED\t10')
  expect(fixtureSql('SELECT COUNT(*) FROM learn_lesson_completions WHERE student_id=' + owner).trim()).toBe('1')
}

test('SIMULATED +24h01 after a complete check: setup refuses the old score, reissues questions and starts from the fresh result', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const learner = await registerStudent(page, 'Setup Reader', 'window-setup')
  const owner = studentId(learner.email)
  const next = await reachLevelPicker(page)
  await page.locator('[data-value="NOT_SURE"]').click()
  await next.click()
  await completeAdvancedCheck(page, 'level-check-done')
  await next.click()
  await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
  expect(plans(owner)).toBe('')
  expectedConsoleErrors.push(failedWith(400))
  await tryOldResult(page, owner, false)

  await skipUntil(page, page.getByTestId('level-check-done'))
  await expect(page.getByTestId('level-check-done')).toContainText('Pre-HSK')
  await next.click()
  const built = response(page, 'plan')
  await next.click()
  const draft = await resultOf<LearningPlan>(built)
  expect(draft).toMatchObject({ level: { placed: 'NEW_TO_MANDARIN', selfSelected: false }, goal: { reason: 'TRAVEL' } })
  await expect(page.locator('.plan-result-level')).toContainText('Pre-HSK')
  expect(plans(owner).split('\t').slice(0, 4)).toEqual([String(draft.id), '0', '0', 'NEW_TO_MANDARIN'])
  expect(Number(plans(owner).split('\t')[4])).toBeGreaterThanOrEqual(3)
  shift('0')
  await startFromPreview(page, owner, draft.id)
  await page.reload()
  await finishFirstLesson(page, owner, 1)
})

test('SIMULATED +24h01 on retake: keep the active plan until a new assessment is saved and followed from Home', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const learner = await registerStudent(page, 'Retake Reader', 'window-retake')
  const owner = studentId(learner.email)
  await (await buildSetupDraft(page, 'TRAVEL', 'BEGINNER_1')).click()
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toContainText('HSK 1')
  const original = plans(owner)
  await page.locator('a[href="/student/progress/plan/level-check"]').click()
  const result = page.getByTestId('placement-result')
  await skipUntil(page, result)
  await expect(result).toContainText('Pre-HSK')
  expect(plans(owner)).toBe(original)
  expectedConsoleErrors.push(failedWith(400))
  await tryOldResult(page, owner, true)

  await completeAdvancedCheck(page, 'placement-result')
  expect(plans(owner)).toBe(original)
  const saved = response(page, 'plan/level-check')
  await page.getByTestId('apply-placement').click()
  expect(await resultOf<RetakeResult>(saved)).toMatchObject({ level: 'INTERMEDIATE', changed: true })
  await expect(page.getByTestId('level-check-done')).toContainText('HSK 4+')
  shift('0')
  await page.getByTestId('back-to-plan').click()
  await expect(page.getByTestId('plan-stats')).toContainText('HSK 4+')
  const rows = plans(owner)
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
  expect(rows).toHaveLength(2)
  expect(rows[0]?.slice(0, 4)).toEqual([original.split('\t')[0], '0', '1', 'BEGINNER_1'])
  expect(rows[1]?.slice(1, 5)).toEqual(['1', '1', 'INTERMEDIATE', '8'])
  expect(account(owner)).toBe('COMPLETED\t0')
  await signOut(page, learner)
  await signIn(page, learner)
  await finishFirstLesson(page, owner, 11)
})

async function tryOldDraft(page: Page, owner: number, reason: 'age' | 'date') {
  const before = plans(owner)
  const [id, active, confirmed] = before.split('\t')
  expect(Number(id)).toBeGreaterThan(0)
  expect([active, confirmed]).toEqual(['0', '0'])
  shift('draft:1500')
  const pending = response(page, 'plan/confirm')
  await page.getByTestId('setup-primary').click()
  const refusal = await pending
  expect(refusal.status()).toBe(409)
  expect(new URL(refusal.url()).searchParams.get('basePlanId')).toBe(id)
  expect(await refusal.json()).toMatchObject({
    success: false,
    message:
      reason === 'date'
        ? "This plan's goal date has passed. Build it again."
        : 'This plan was built more than a day ago. Build it again.',
  })
  const alert = page.getByTestId('plan-start-error')
  await expect(alert).toBeVisible()
  await expect(alert.getByTestId(reason === 'date' ? 'setup-pick-new-date' : 'setup-build-again')).toBeVisible()
  await expect(alert.getByTestId(reason === 'date' ? 'setup-build-again' : 'setup-pick-new-date')).toHaveCount(0)
  expect(plans(owner)).toBe(before)
  expect(account(owner)).toBe('NOT_STARTED\t0')
  // The original draft remains untouched. Only the refused confirmation observed the later instant.
  shift('0')
  return Number(id)
}

async function replaceAndStart(page: Page, owner: number, oldId: number, action: 'setup-build-again' | 'save-rebuild') {
  const replacement = response(page, 'plan/goal', 'PUT')
  await page.getByTestId(action).click()
  const draft = await resultOf<LearningPlan>(replacement)
  expect(draft.id).toBeGreaterThan(oldId)
  const remaining = plans(owner).split(/\r?\n/)
  expect(remaining).toHaveLength(1)
  expect(remaining[0]?.split('\t').slice(0, 3)).toEqual([String(draft.id), '0', '0'])
  await startFromPreview(page, owner, draft.id)
  return draft
}

test('SIMULATED +25h on an undated draft: build again with the same placement and start only the replacement', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Draft Reader', 'window-draft')
  const owner = studentId(learner.email)
  await buildSetupDraft(page, 'STUDY', 'ELEMENTARY')
  expectedConsoleErrors.push(CONFLICT)
  const id = await tryOldDraft(page, owner, 'age')
  const draft = await replaceAndStart(page, owner, id, 'setup-build-again')
  expect(draft).toMatchObject({
    goal: { reason: 'STUDY', deadline: null },
    level: { placed: 'ELEMENTARY', selfSelected: true },
  })
  await page.reload()
  await expect(page.getByTestId('home-continue')).toHaveText('Start Unit 9')
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toContainText('HSK 3')
})

test('SIMULATED +25h with tomorrow as the target: the date takes priority and the learner can correct the goal before starting', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Goal Reader', 'window-goal')
  const owner = studentId(learner.email)
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="TRAVEL"]').click()
  await next.click()
  const goal = page.locator('textarea[id$="-own-words"]')
  const wish = 'Read a train timetable'
  await goal.fill(wish)
  await next.click()
  await page.getByTestId('date-field').click()
  const tomorrow = page.locator('button[data-day]:enabled').first()
  const day = await requiredAttribute(tomorrow, 'data-day')
  const today = await requiredAttribute(page.locator('button[data-day][aria-current=date]'), 'data-day')
  expect(Date.parse(day) - Date.parse(today)).toBe(86_400_000)
  await tomorrow.click()
  await page.getByTestId('calendar-use').click()
  await next.click()
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  await next.click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  expect(plans(owner).split('\t').slice(5, 7)).toEqual([day, wish])
  expectedConsoleErrors.push(CONFLICT)
  const id = await tryOldDraft(page, owner, 'date')
  await page.getByTestId('setup-pick-new-date').click()
  await expect(goal).toHaveValue(wish)
  await expect(page.getByTestId('save-rebuild')).toBeDisabled()
  await page.getByTestId('date-none').click()
  const updated = 'Read a train timetable and buy a ticket'
  await goal.fill(updated)
  const draft = await replaceAndStart(page, owner, id, 'save-rebuild')
  expect(draft.goal).toMatchObject({ reason: 'TRAVEL', deadline: null, ownWords: updated })
  expect(plans(owner).split('\t').slice(5, 7)).toEqual(['NULL', updated])
  await page.getByTestId('home-goal-action').click()
  await page.getByTestId('update-goal').click()
  await expect(goal).toHaveValue(updated)
})
