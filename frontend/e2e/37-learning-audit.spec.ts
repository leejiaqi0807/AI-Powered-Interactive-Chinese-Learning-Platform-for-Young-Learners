import type { Page } from '@playwright/test'

import type {
  LessonPlay,
  LessonResult,
  LevelCheckQuestionRow,
  LevelCheckStep,
  PracticeResult,
} from '../src/types/learn'
import type { LearningPlan } from '../src/types/plan'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, pointsAndLessons, studentId } from './localDatabase'
import { managePath, withoutPlacementQuestions } from './placementBank'
import {
  buildSetupDraft,
  changeUnits,
  finishLesson,
  publishedUnits,
  reachLevelPicker,
  answerLesson,
  skipUntil,
} from './studentSupport'
import {
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  requireFixture,
  requiredAttribute,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

async function finishCards(page: Page, learning = 0) {
  const submit = page.waitForResponse('**/students/practice/flashcards/sets/*/complete?*')
  for (let step = 1; step <= 6; step++) {
    await expect(page.getByTestId('practice-counter')).toHaveText(`Card ${step} of 6`)
    await page.getByTestId('flip').click()
    await page.getByTestId(step <= learning ? 'rate-learning' : 'rate-known').click()
  }
  await expect(page.getByTestId('set-done')).toContainText('Set reviewed')
  return resultOf<PracticeResult>(submit)
}

test('a goal written without a separate reason names the plan, survives sign-in and directs reading practice', async ({
  page,
}) => {
  const learner = await registerStudent(page, 'Travel Reader', 'own-goal')
  const owner = studentId(learner.email)
  const next = await buildSetupDraft(page, 'STUDY', 'BEGINNER_2')
  await next.click()
  await page.getByTestId('home-goal-action').click()
  await page.getByTestId('update-goal').click()
  const editor = page.getByTestId('update-goal-drawer')
  await editor.locator('[data-value="OTHER"]').click()
  await editor.getByTestId('focus-choices').locator('[data-value="READING"]').click()
  const rebuild = editor.getByTestId('rebuild')
  await expect(rebuild).toBeDisabled()
  await expect(editor.getByTestId('other-goal-hint')).toBeVisible()
  const title = 'Read the signs at the airport'
  await editor.locator('textarea').fill(title)
  await expect(editor.locator('input[id$="-reason-text"]')).not.toHaveAttribute('required')
  const saved = page.waitForResponse('**/students/plan/goal')
  await rebuild.click()
  const plan = await resultOf<LearningPlan>(saved)
  expect(
    fixtureSql(`SELECT plan_reason,reason_text,goal_text,active+0,confirmed+0 FROM learning_plans
      WHERE student_id=${owner} ORDER BY version`)
      .trim()
      .split(/\r?\n/),
  ).toEqual(['STUDY\tNULL\tNULL\t0\t1', `OTHER\tNULL\t${title}\t1\t1`])
  expect(plan.goal).toMatchObject({ title, reason: 'OTHER', ownWords: title, reasonText: null, focus: ['READING'] })
  await expect(editor).toBeHidden()
  await expect(page.locator('.plan-page')).toContainText(title)
  const reading = page.getByTestId('plan-tasks').locator('a[href*="/practice/flashcards"]')
  await expect(reading).toContainText('Travel Words')
  const target = await requiredAttribute(reading, 'href')
  await sidebar(page).getByRole('link', { name: 'Progress' }).click()
  await expect(page.getByTestId('plan-card')).toContainText(title)
  await signOut(page, learner)
  await signIn(page, learner)
  await expect(page.getByTestId('home-goal')).toContainText(title)
  await page.getByTestId('home-today').locator(`a[href="${target}"]`).click()
  await expect(page.getByTestId('flashcard')).toContainText('机场')
  expect(await finishCards(page)).toMatchObject({ allCorrect: true, xp: { xpEarned: 15, bonusXp: 0 } })
  const nextSet = await requiredAttribute(page.getByTestId('next-set'), 'href')
  expect(nextSet).not.toBe(target)
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByTestId('home-today').locator(`a[href="${nextSet}"]`)).toBeVisible()
  await page.getByTestId('home-goal-action').click()
  await expect(reading).toHaveAttribute('href', nextSet)
  await reading.click()
  await expect(page.getByTestId('flashcard')).toContainText('图书馆')
  expect(await finishCards(page)).toMatchObject({ allCorrect: true, xp: { xpEarned: 10, bonusXp: 5 } })
  await sidebar(page).getByRole('link', { name: 'Progress' }).click()
  await expect(page.getByTestId('streak')).toContainText('1 day')
  expect(
    fixtureSql(`SELECT COUNT(*), SUM(points_delta) FROM points_transactions WHERE student_id=${owner}`).trim(),
  ).toBe('3\t30')
})

test('a learner whose open checkpoint loses a topic can restart it, pass and continue after republication', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(180_000)
  const learner = await registerStudent(page, 'Checkpoint Reader', 'shortened-checkpoint')
  const owner = studentId(learner.email)
  const next = await buildSetupDraft(page, 'TRAVEL', 'ELEMENTARY')
  await next.click()
  const start = page.getByTestId('home-next').getByRole('link').first()
  const say = page.getByTestId('say-done')
  for (let lesson = 0; lesson < 8; lesson++) {
    if (lesson) await sidebar(page).getByRole('link', { name: 'Home' }).click()
    await start.click()
    await finishLesson(page)
  }
  expect(pointsAndLessons(owner)).toBe('95\t8')
  const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 3 checkpoint' })
  await expect(checkpoint).toContainText('10 questions')
  await checkpoint.getByTestId('checkpoint-start').click()
  await expect(page.getByTestId('question-stage')).toContainText('路口')
  const admin = otherDevice.page
  await managePath(admin)
  const original = publishedUnits()
  expect(original).toContain(9)
  try {
    await changeUnits(admin, [9], false)
    expect(publishedUnits()).not.toContain(9)
    expectedConsoleErrors.push(failedWith(404))
    const refusal = page.waitForResponse('**/students/learn/lessons/*/check?*')
    await page.getByRole('button', { name: 'intersection', exact: true }).click()
    await page.getByTestId('check').click()
    expect((await refusal).status()).toBe(404)
    expect(pointsAndLessons(owner)).toBe('95\t8')
    const restart = page.getByTestId('lesson-restart')
    await expect(restart).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('This question was removed from the checkpoint')
    await expect(page.getByTestId('check-bar')).toBeHidden()
    const fresh = page.waitForResponse('**/students/learn/lessons/*')
    await restart.click()
    expect((await resultOf<LessonPlay>(fresh)).questions).toHaveLength(6)
    await expect(page.getByTestId('question-stage')).toContainText('行李')
    const saved = page.waitForResponse('**/students/learn/lessons/*/complete?*')
    for (const answer of ['luggage', '请 把 护照 放 在 桌上', '空调', '你 同意 这个 安排 吗', '检查', 'fāngbiàn']) {
      if (answer.includes(' ')) {
        const bank = page.getByRole('group', { name: 'Word tiles' })
        for (const word of answer.split(' ')) await bank.getByRole('button', { name: word, exact: true }).click()
      } else {
        await page.locator('.learn-option').filter({ hasText: answer }).click()
      }
      await page.getByTestId('check').click()
      await expect(page.getByTestId('check-bar')).toContainText('Nice!')
      await page.getByTestId('continue').click()
    }
    expect(await resultOf<LessonResult>(saved)).toMatchObject({ passed: true, accuracy: 100, xp: { xpEarned: 50 } })
    await expect(page.getByTestId('lesson-complete').getByRole('definition')).toHaveText(['+50', '100%'])
    await page.getByTestId('lesson-continue').click()
    await page.getByTestId('rank-up-keep-going').click()
    await expect(checkpoint).toContainText('Passed')
    expect(pointsAndLessons(owner)).toBe('145\t9')
  } finally {
    if (!publishedUnits().includes(9)) await changeUnits(admin, [9], true)
  }
  expect(publishedUnits()).toEqual(original)
  await page.reload()
  await expect(checkpoint).toContainText('10 questions')
  await expect(checkpoint).toContainText('Passed')
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByTestId('home-next')).toContainText('Confirming deadlines')
  await start.click()
  await answerLesson(page)
  await say.click()
  await expect(page.getByTestId('lesson-complete')).toContainText('+10')
  expect(pointsAndLessons(owner)).toBe('155\t10')
})

test('a withdrawn receipt follows new progress in another tab through the next set and a shared revision', async ({
  page,
  context,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Card Reader', 'withdraw-next')
  const owner = studentId(learner.email)
  await postponeSetup(page)
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await expect(page.getByTestId('flashcard')).toContainText('图书馆')
  expect(await finishCards(page)).toMatchObject({ xp: { xpEarned: 10 } })
  const next = page.getByTestId('next-set')
  await expect(next).toContainText('Food and Drink')
  const [other] = await Promise.all([context.waitForEvent('page'), next.click({ modifiers: ['ControlOrMeta'] })])
  await expect(other.getByTestId('flashcard')).toContainText('米饭')
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).locator('a[href="/admin/content"]').click()
  await admin.locator('a[href="/admin/content/practice"]').click()
  await admin.getByTestId('library-search').fill('Campus Words')
  const row = admin.getByTestId('library-row').filter({ hasText: 'Campus Words' })
  await expect(row).toContainText('Published')
  await row.click()
  await admin.getByTestId('set-unpublish').click()
  await expect(row).toContainText('Draft')
  try {
    const second = await finishCards(other)
    expect(second.nextSet?.title).toBe('Numbers and Prices')
    await page.bringToFront()
    const done = page.getByTestId('set-done')
    await expect(done).toContainText('This practice set is unavailable')
    await expect(done).toContainText('+10 XP')
    await expect(page.getByTestId('practise-again')).toHaveCount(0)
    await expect(next).toContainText('Numbers and Prices')
    await next.click()
    await expect(page.getByTestId('flashcard')).toContainText('一')
    expect(await finishCards(page, 2)).toMatchObject({ correctCount: 4, xp: { xpEarned: 10 } })
    await expect(done).toContainText('2 added to Revision')
  } finally {
    await row.click()
    await admin.getByTestId('set-publish').click()
    await expect(row).toContainText('Published')
  }
  const outstanding = () =>
    fixtureSql(`SELECT COUNT(*), SUM(cleared_at IS NULL)
    FROM learning_mistakes WHERE student_id=${owner}`).trim()
  expect(outstanding()).toBe('2\t2')
  for (const tab of [page, other]) {
    await tab.getByRole('link', { name: /^Revision/ }).click()
    await expect(tab.getByTestId('revision-row')).toHaveCount(2)
  }
  await page.getByTestId('start-review').click()
  const stage = page.getByTestId('question-stage')
  await expect(stage).toContainText(/[一二]/)
  const first = (await stage.innerText()).includes('一') ? 'one' : 'two'
  const last = first === 'one' ? 'two' : 'one'
  async function answer(tab: Page, meaning: string) {
    await tab.getByRole('button', { name: meaning, exact: true }).click()
    await tab.getByTestId('check').click()
    await expect(tab.getByTestId('check-bar')).toContainText('Correct!')
    await tab.getByTestId('continue').click()
  }
  await answer(page, first)
  await expect(page.getByText('Revision · 2 of 2')).toBeVisible()
  await other.getByTestId('revision-row').filter({ hasText: last }).getByTestId('review-one').click()
  await answer(other, last)
  await expect(other.getByTestId('review-complete').getByRole('definition')).toHaveText(['+10', '1', '1'])
  await other.getByTestId('review-done').click()
  await expect(other.getByTestId('revision-row')).toHaveCount(1)
  expect(outstanding()).toBe('2\t1')
  expectedConsoleErrors.push(failedWith(404))
  const stale = page.waitForResponse('**/students/mistakes/review/check')
  await page.getByTestId('skip').click()
  expect((await stale).status()).toBe(404)
  await page.getByTestId('review-omit').click()
  await expect(page.getByTestId('review-complete').getByRole('definition')).toHaveText(['+0', '1', '0'])
  await expect(other.getByTestId('revision-row')).toHaveCount(0)
  await page.getByRole('link', { name: 'Continue learning' }).click()
  await expect(page.getByTestId('level-1')).toBeVisible()
  expect(outstanding()).toBe('2\t0')
  expect(
    fixtureSql(`SELECT COUNT(DISTINCT activity_id),MAX(s.total_points) FROM student_profiles s
    JOIN practice_completions c ON s.id=c.student_id WHERE s.id=${owner}`).trim(),
  ).toBe('3\t45')
})

test('a live question edit invalidates only the pending check and the new placement reaches a real lesson', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Level Reader', 'edit-during-placement')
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
  const search = admin.getByTestId('question-search')
  const row = admin.locator(`tr[data-question-id="${id}"]`)
  const revised = prompt + ' (updated)'
  async function edit(previous: string, updated: string) {
    await search.fill(previous)
    await search.press('Enter')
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
  await edit(prompt, revised)
  try {
    expectedConsoleErrors.push(failedWith(400))
    const rejected = page.waitForResponse(step)
    await page.getByTestId('skip').click()
    expect((await rejected).status()).toBe(400)
    await expect(page.getByRole('alert')).toContainText('The question changed or your check expired.')
    await expect(page.getByTestId('continue')).toHaveCount(0)
    expect(answered()).toBe(before)
    expect(fixtureSql(`SELECT COUNT(*) FROM learning_plans WHERE student_id=${owner}`).trim()).toBe('0')
    await page.getByRole('button', { name: 'Start level check again' }).click()
    await expect(page.getByRole('heading', { name: revised, exact: true })).toBeVisible()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    expect(answered()).toBe(before + 1)
  } finally {
    await edit(revised, prompt)
  }
  // Restoring a graded prompt must not discard the answer already given to the updated question.
  await skipUntil(page, page.getByTestId('level-check-done'))
  await expect(page.getByTestId('level-check-done')).toContainText('Pre-HSK')
  await next.click()
  await next.click()
  await expect(page.locator('.plan-result-level')).toContainText('Pre-HSK')
  await next.click()
  await page.getByRole('button', { name: 'Start my path' }).click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  expect(
    fixtureSql(`SELECT placed_level,level_check_answered,total_points FROM learning_plans p
    JOIN student_profiles s ON p.student_id=s.id WHERE s.id=${owner} AND p.active AND p.confirmed`).trim(),
  ).toBe('NEW_TO_MANDARIN\t3\t0')
  await page.reload()
  await page.getByTestId('home-next').getByRole('link').first().click()
  const say = page.getByTestId('say-done')
  await answerLesson(page)
  await say.click()
  await expect(page.getByTestId('lesson-complete')).toContainText('+10')
  expect(fixtureSql(`SELECT COUNT(*) FROM learn_lesson_completions WHERE student_id=${owner}`).trim()).toBe('1')
})

test('withdrawing the placement bank leaves the plan intact until the learner retakes the restored check', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(360_000)
  const learner = await registerStudent(page, 'Returning Reader', 'restore-bank')
  const owner = studentId(learner.email)
  const confirm = await buildSetupDraft(page)
  await confirm.click()
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  const plan = () =>
    fixtureSql(`SELECT id,version,placed_level,level_checked_at,level_check_answered
    FROM learning_plans WHERE student_id=${owner} AND active AND confirmed`).trim()
  const before = plan()
  const admin = otherDevice.page
  await managePath(admin)
  const retake = page.locator('a[href="/student/progress/plan/level-check"]')
  let saves = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/plan/level-check')) saves++
  })
  await withoutPlacementQuestions(admin, async () => {
    await expect(admin.getByTestId('questions-clear')).toBeVisible()
    const unavailable = page.waitForResponse('**/students/level-check/next')
    await retake.click()
    expect(await resultOf<LevelCheckStep>(unavailable)).toMatchObject({ done: true, answeredCount: 0 })
    await page.getByTestId('check-unavailable').getByRole('link').click()
    await expect(page.getByTestId('plan-stats')).toBeVisible()
    await page.reload()
    await expect(retake).toBeVisible()
    expect(plan()).toBe(before)
    expect(saves).toBe(0)
  })
  await retake.click()
  await expect(page.getByTestId('skip')).toBeVisible()
  await skipUntil(page, page.getByTestId('level-check-done'))
  await page.getByTestId('back-to-plan').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  expect(saves).toBe(1)
  expect(plan()).not.toBe(before)
  expect(plan()).toMatch(/\t3$/)
  await signOut(page, learner)
  await signIn(page, learner)
  await expect(page.getByTestId('home-next')).toBeVisible()
  expect(fixtureSql(`SELECT COUNT(*) FROM points_transactions WHERE student_id=${owner}`).trim()).toBe('0')
})
