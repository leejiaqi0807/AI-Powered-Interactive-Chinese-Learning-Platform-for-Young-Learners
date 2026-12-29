import type { Page } from '@playwright/test'

import type { LevelCheckQuestionRow, LevelCheckStep } from '../src/types/learn'
import type { LearningPlan } from '../src/types/plan'
import { fixtureSql, pointsAndLessons, studentId } from './localDatabase'
import { managePath } from './placementBank'
import { changeUnits, finishLesson, publishedUnits, reachLevelPicker } from './studentSupport'
import {
  expect,
  failedWith,
  registerStudent,
  requireFixture,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

async function startPlan(page: Page, level: 'BEGINNER_2' | 'INTERMEDIATE') {
  const learner = await registerStudent(page, 'Path Reader', 'plan-return')
  const next = page.getByTestId('setup-primary')
  const goal = level === 'BEGINNER_2' ? 'TELL_TIME' : 'SHORT_CHATS'
  await next.click()
  await page.locator('[data-value="EVERYDAY"]').click()
  await next.click()
  await page.locator(`[data-value="${goal}"]`).click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await page.locator(`[data-value="${level}"]`).click()
  await next.click()
  await page.locator('[data-value="LISTENING"]').click()
  await next.click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('update-goal')).toBeVisible()
  return learner
}

test('publishing a unit after plan activation changes the path only on rebuild and only once', async ({
  page,
  otherDevice,
}) => {
  const learner = await startPlan(page, 'BEGINNER_2')
  const owner = studentId(learner.email)
  const plans = () =>
    fixtureSql(`SELECT p.id, p.active+0, p.confirmed+0,
      (SELECT COUNT(*) FROM learning_plan_steps t JOIN learn_units u ON t.ref_id=u.id
        WHERE t.plan_id=p.id AND t.step_kind='LEARN_UNIT' AND u.position=7)
      FROM learning_plans p WHERE p.student_id=${owner} ORDER BY p.version`)
      .trim()
      .split(/\r?\n/)
  const before = plans()
  expect(before).toHaveLength(1)
  const initial = Number(before[0]!.split('\t')[0])
  expect(before).toEqual([`${initial}\t1\t1\t0`])
  const notice = page.getByTestId('plan-lessons-added')
  const path = page.getByTestId('plan-path')
  await expect(path).toBeVisible()
  await expect(path).not.toContainText('Unit 7')
  await expect(notice).toBeHidden()
  const admin = otherDevice.page
  await managePath(admin)
  const original = publishedUnits()
  expect(original).not.toContain(7)
  try {
    await changeUnits(admin, [7], true)
    expect(publishedUnits()).toContain(7)
    await page.reload()
    await expect(notice).toContainText('New lessons were added on your way.')
    await expect(path).not.toContainText('Unit 7')
    expect(plans()).toEqual(before)
    await notice.getByRole('button').click()
    const saved = page.waitForResponse('**/students/plan/goal')
    await page.getByTestId('rebuild').click()
    const plan = await resultOf<LearningPlan>(saved)
    expect(plan.id).not.toBe(initial)
    expect(plan.progress.lessonsAdded).toBe(false)
    expect(plan.steps.filter((step) => step.kind === 'LEARN_UNIT' && step.unitNumber === 7)).toHaveLength(1)
    await expect(notice).toBeHidden()
    await expect(path).toContainText('Unit 7')
    const rebuilt = [`${initial}\t0\t1\t0`, `${plan.id}\t1\t1\t1`]
    expect(plans()).toEqual(rebuilt)
    await signOut(page, learner)
    await signIn(page, learner, '/student/progress/plan')
    await expect(path).toContainText('Unit 7')
    await expect(notice).toBeHidden()
    await page.locator('.plan-road-learn a').click()
    await finishLesson(page)
    expect(plans()).toEqual(rebuilt)
    expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${owner}`).trim()).toBe('10')
  } finally {
    if (publishedUnits().includes(7)) await changeUnits(admin, [7], false)
  }
  expect(publishedUnits()).toEqual(original)
})

test('a saved goal editor link after the final lesson offers practice and classes without a new plan', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const learner = await startPlan(page, 'INTERMEDIATE')
  const owner = studentId(learner.email)
  const plan = () => fixtureSql(`SELECT id, active+0, confirmed+0 FROM learning_plans WHERE student_id=${owner}`).trim()
  const initial = plan()
  expect(initial).toMatch(/^\d+\t1\t1$/)
  const lessons = fixtureSql(`SELECT l.id FROM learn_lessons l JOIN learn_units u ON l.unit_id=u.id
    WHERE u.position IN (11,12) AND l.lesson_kind IN ('LESSON','REVIEW') ORDER BY u.position,l.position`)
    .trim()
    .split(/\s+/)
  expect(lessons).toHaveLength(8)
  for (const id of lessons) {
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    const start = page.getByTestId('home-continue')
    await expect(start).toHaveAttribute('href', '/student/learn/lessons/' + id)
    await start.click()
    await finishLesson(page)
  }
  await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
  expect(pointsAndLessons(owner)).toBe('95\t8')

  // Reopen the old update URL directly, as a learner returning from a bookmark would.
  await page.goto('/student/progress/plan?edit=goal')
  const finished = page.getByTestId('plan-path-finished')
  await expect(finished).toContainText('You have finished every lesson on your path.')
  await expect(page.getByTestId('plan-stats')).toContainText('100%')
  await expect(page.getByTestId('update-goal')).toBeHidden()
  await expect(page.getByTestId('update-goal-drawer')).toBeHidden()
  await finished.getByRole('link', { name: 'Open Practice' }).click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  await expect(page.getByTestId('flashcards-player')).toBeVisible()
  await page.goBack()
  await finished.getByRole('link', { name: 'Find classes' }).click()
  await expect(page).toHaveURL('/student/classes/find')
  await expect(page.getByRole('link', { name: /^View class / }).first()).toBeVisible()
  await signOut(page, learner)
  await signIn(page, learner, '/student/progress/plan')
  await expect(finished).toBeVisible()
  await expect(page.getByTestId('update-goal')).toBeHidden()
  expect(plan()).toBe(initial)
  expect(pointsAndLessons(owner)).toBe('95\t8')
})

test('restarting after a question edit then choosing HSK 3 drops the revised answer from the plan', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Level Reader', 'restart-self-selected')
  const owner = studentId(learner.email)
  const next = await reachLevelPicker(page)
  await page.locator('[data-value="NOT_SURE"]').click()
  const step = '**/students/level-check/next'
  const issued = page.waitForResponse(step)
  await next.click()
  const { id, prompt } = requireFixture((await resultOf<LevelCheckStep>(issued)).next, 'first question')
  await expect(page.getByRole('heading', { name: prompt, exact: true })).toBeVisible()
  const answered = () => Number(fixtureSql(`SELECT answered_count FROM level_check_questions WHERE id=${id}`))
  const before = answered()
  const admin = otherDevice.page
  await managePath(admin)
  async function edit(previous: string, updated: string) {
    const search = admin.getByTestId('question-search')
    await search.fill(previous)
    await search.press('Enter')
    const row = admin.locator(`tr[data-question-id="${id}"]`)
    await expect(row).toContainText(previous)
    await row.getByRole('button', { name: /^Open/ }).click()
    const field = admin.getByTestId('question-prompt')
    await expect(field).toHaveValue(previous)
    await field.fill(updated)
    const saved = admin.waitForResponse(`**/level-check-questions/${id}?*`)
    await admin.getByTestId('question-save').click()
    expect(await resultOf<LevelCheckQuestionRow>(saved)).toMatchObject({ id, prompt: updated, status: 'PUBLISHED' })
    await expect(admin.getByTestId('question-drawer')).toBeHidden()
  }
  const revised = prompt + ' (revised)'
  await edit(prompt, revised)
  try {
    expectedConsoleErrors.push(failedWith(400))
    const rejected = page.waitForResponse(step)
    await page.getByTestId('skip').click()
    expect((await rejected).status()).toBe(400)
    await expect(page.getByRole('alert')).toContainText('The question changed or your check expired.')
    await expect(page.getByTestId('continue')).toHaveCount(0)
    expect(answered()).toBe(before)
    await page.getByRole('button', { name: 'Start level check again' }).click()
    await expect(page.getByRole('heading', { name: revised, exact: true })).toBeVisible()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    expect(answered()).toBe(before + 1)
    await page.getByTestId('change-level').click()
    await page.locator('[data-value="ELEMENTARY"]').click()
    await next.click()
    await expect(page.getByRole('heading', { name: 'What do you want to get better at?' })).toBeVisible()
    const submitted = page.waitForRequest(
      (request) => new URL(request.url()).pathname === '/api/v1/students/plan' && request.method() === 'POST',
    )
    await next.click()
    expect((await submitted).postDataJSON().levelCheck).toEqual({ selfLevel: 'ELEMENTARY', skipped: true, answers: [] })
    await expect(page.locator('.plan-result-level')).toContainText('HSK 3')
    await expect(page.getByTestId('plan-result-skipped')).toBeVisible()
    await next.click()
    await next.click()
    await expect(page).toHaveURL('/student/home')
    await page.reload()
    await expect(page.getByTestId('home-continue')).toContainText('Start Unit 9')
    expect(
      fixtureSql(`SELECT placed_level, level_check_answered, level_checked_at IS NULL FROM learning_plans
        WHERE student_id=${owner} AND active AND confirmed`).trim(),
    ).toBe('ELEMENTARY\t0\t1')
    await page.getByTestId('home-continue').click()
    await finishLesson(page)
    expect(answered()).toBe(before + 1)
    expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${owner}`).trim()).toBe('10')
  } finally {
    await edit(revised, prompt)
  }
})
