import type { Page } from '@playwright/test'

import type { LearnPath, LessonPlay, LessonResult, LevelCheckQuestionDetail, LevelCheckStep } from '../src/types/learn'
import type { RetakeResult } from '../src/types/plan'
import { fixtureSql, pointsAndLessons, readFixture, studentId } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { managePath, withoutPlacementQuestions } from './placementBank'
import {
  buildSetupDraft,
  changeUnits,
  chooseAnswer,
  completeAdvancedCheck,
  type CurriculumStop,
  finishLesson,
  playCurriculumStop,
  publishedUnits,
  returnToMap,
  skipUntil,
  ZHANG_YI,
} from './studentSupport'
import {
  CONFLICT,
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
  waitForApi,
} from './support'

const opened = '**/students/learn/lessons/*'
const finished = opened + '/complete?*'

async function learn(page: Page) {
  await sidebar(page)
    .getByRole('link', { name: /^Learn$/ })
    .click()
  await expect(page.getByTestId('next-goal')).toBeVisible()
}

function checkpointRecords(owner: number, id: number) {
  return fixtureSql(`SELECT c.attempts,c.best_accuracy,COUNT(t.id),SUM(t.points_delta)
    FROM learn_lesson_completions c JOIN points_transactions t
      ON t.student_id=c.student_id AND t.source_type='LEARN_LESSON' AND t.source_id=c.lesson_id
    WHERE c.student_id=${owner} AND c.lesson_id=${id} GROUP BY c.id`).trim()
}

// Check the served IDs against their source units, independently of the count shown on the map.
function expectSources(id: number, play: LessonPlay, sources: number[]) {
  const rows = fixtureSql(`SELECT q.id,u.position FROM learn_questions q JOIN learn_units u ON q.source_unit_id=u.id
    WHERE q.lesson_id=${id} ORDER BY q.position`)
    .trim()
    .split(/\r?\n/)
  const byId = new Map(
    rows.map((line) => {
      const [question, unit] = line.split('\t')
      return [Number(question), Number(unit)] as const
    }),
  )
  expect(play.kind).toBe('CHECKPOINT')
  expect(new Set(play.questions.map((q) => q.id)).size).toBe(sources.length)
  expect(play.questions.map((q) => byId.get(q.id))).toEqual(sources)
}

async function pass(page: Page, play: LessonPlay, answers: string[], reward: number) {
  expect(play.questions).toHaveLength(answers.length)
  const saved = page.waitForResponse(finished)
  for (const [index, answer] of answers.entries()) {
    await chooseAnswer(page, play.questions[index]!, answer)
    await page.getByTestId('check').click()
    await expect(page.getByTestId('check-bar')).toContainText('Nice!')
    await page.getByTestId('continue').click()
  }
  const result = await resultOf<LessonResult>(saved)
  expect(result).toMatchObject({ passed: true, accuracy: 100, xp: { xpEarned: reward, bonusXp: 0 } })
  await expect(page.getByTestId('lesson-complete')).toContainText('100%')
  await returnToMap(page, result)
}

test('an unstarted unit leaves HSK 3 before study and comes back after the six-question checkpoint', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(180_000)
  const learner = await registerStudent(page, 'Arrival Reader', 'arrival-reader')
  const owner = studentId(learner.email)
  const next = page.getByTestId('setup-primary')
  await next.click()
  for (const value of ['EVERYDAY', 'GET_AROUND']) {
    await page.locator(`[data-value="${value}"]`).click()
    await next.click()
  }
  await page.getByTestId('date-none').click()
  await next.click()
  for (const value of ['ELEMENTARY', 'LISTENING']) {
    await page.locator(`[data-value="${value}"]`).click()
    await next.click()
  }
  await expect(page.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await next.click()
  const home = page.getByTestId('home-continue')
  await expect(home).toContainText('Start Unit 9')
  const originalLesson = await requiredAttribute(home, 'href')
  await learn(page)
  const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 3 checkpoint' })
  await expect(checkpoint).toContainText('10 questions')
  const admin = otherDevice.page
  await managePath(admin)
  const prior = publishedUnits()
  expect(prior).toEqual(expect.arrayContaining([9, 10]))
  try {
    await changeUnits(admin, [9], false)
    expect(pointsAndLessons(owner)).toBe('0\t0')
    for (let n = 0; n < 4; n++) {
      await sidebar(page).getByRole('link', { name: 'Home' }).click()
      if (!n) await expect(home).toContainText('Start Unit 10')
      await home.click()
      await finishLesson(page)
    }
    expect(pointsAndLessons(owner)).toBe('50\t4')
    expect(
      fixtureSql(`SELECT DISTINCT u.position FROM learn_lesson_completions c
      JOIN learn_lessons l ON l.id=c.lesson_id JOIN learn_units u ON u.id=l.unit_id
      WHERE c.student_id=${owner}`).trim(),
    ).toBe('10')
    await page.reload()
    await expect(checkpoint).toContainText('6 questions')
    const loading = page.waitForResponse(opened)
    await checkpoint.getByTestId('checkpoint-start').click()
    const play = await resultOf<LessonPlay>(loading)
    await expect(page.getByTestId('question-stage')).toContainText('行李')
    const id = Number(new URL(page.url()).pathname.split('/').at(-1))
    expectSources(id, play, [10, 10, 10, 10, 10, 10])
    await pass(page, play, ['luggage', '请 把 护照 放 在 桌上', '空调', '你 同意 这个 安排 吗', '检查', 'fāngbiàn'], 50)
    await expect(checkpoint).toContainText('Passed')
    expect(pointsAndLessons(owner)).toBe('100\t5')
    expect(checkpointRecords(owner, id)).toBe('1\t100\t1\t50')
    await changeUnits(admin, [9], true)
    const restored = page.waitForResponse('**/students/learn/path')
    await page.reload()
    const path = await resultOf<LearnPath>(restored)
    const units = path.levels.find((level) => level.hskLevel === 3)!.units
    expect(units.map((unit) => [unit.number, unit.completedCount])).toEqual([
      [9, 0],
      [10, 4],
    ])
    expect(path.nextLesson?.unitId).toBe(units[0]!.id)
    expect(path.levels.find((level) => level.hskLevel === 4)?.locked).toBe(true)
    await expect(checkpoint).toContainText('10 questions')
    await expect(checkpoint).toContainText('Passed')
    await signOut(page, learner)
    await signIn(page, learner)
    await expect(home).toHaveAttribute('href', originalLesson)
    await home.click()
    await finishLesson(page)
    expect(pointsAndLessons(owner)).toBe('110\t6')
    expect(checkpointRecords(owner, id)).toBe('1\t100\t1\t50')
  } finally {
    if (!publishedUnits().includes(9)) await changeUnits(admin, [9], true)
  }
  expect(publishedUnits()).toEqual(prior)
})

test('an expanded HSK 1 checkpoint can be restarted, failed, passed and replayed without another reward', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(420_000)
  const learner = await registerStudent(page, 'Gate Reader', 'gate-retry')
  const owner = studentId(learner.email)
  await postponeSetup(page)
  await learn(page)
  const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 1 checkpoint' })
  const start = checkpoint.getByTestId('checkpoint-start')
  // Complete all four units first. Restoring the last unit must add questions without locking this learner out.
  for (let n = 0; n < 25; n++) {
    await page
      .locator('.learn-level')
      .filter({ has: page.locator('.learn-level-halo') })
      .getByRole('button')
      .click()
    await page
      .getByRole('dialog')
      .getByRole('link', { name: /^Start/ })
      .click()
    await finishLesson(page)
  }
  await expect(start).toBeVisible()
  await expect(checkpoint).toContainText('10 questions')
  const bookmark = await requiredAttribute(start, 'href')
  const id = Number(bookmark.split('/').at(-1))
  expect(pointsAndLessons(owner)).toBe('275\t25')
  const admin = otherDevice.page
  await managePath(admin)
  const prior = publishedUnits()
  expect(prior).toContain(4)
  const short = [1, 1, 2, 2, 3, 3, 2, 3]
  const full = [1, 1, 2, 2, 3, 3, 4, 4, 2, 3]
  const answers = ['qī', 'hǎo', 'ten', '我们 学生', 'water', '我 喝 水', 'good', '我 很 忙', '你好', 'ne']
  async function skipAll(count: number) {
    for (let n = 0; n < count; n++) {
      await page.getByTestId('skip').click()
      await page.getByTestId('continue').click()
    }
  }
  try {
    await changeUnits(admin, [4], false)
    await page.reload()
    await expect(checkpoint).toContainText('8 questions')
    await expect(start).toHaveAttribute('href', bookmark)
    const loading = page.waitForResponse(opened)
    await start.click()
    expectSources(id, await resultOf<LessonPlay>(loading), short)
    await expect(page.getByTestId('skip')).toBeVisible()
    await changeUnits(admin, [4], true)
    expectedConsoleErrors.push(failedWith(400))
    const rejected = page.waitForResponse(finished)
    await skipAll(8)
    expect((await rejected).status()).toBe(400)
    await expect(page.getByRole('alert')).toContainText('This checkpoint has new questions since you opened it.')
    expect(pointsAndLessons(owner)).toBe('275\t25')
    const restart = page.waitForResponse(opened)
    await page.getByTestId('lesson-restart').click()
    expectSources(id, await resultOf<LessonPlay>(restart), full)
    await expect(page.getByTestId('lesson-restart')).toBeHidden()
    const failed = page.waitForResponse(finished)
    await skipAll(10)
    expect(await resultOf<LessonResult>(failed)).toMatchObject({ passed: false, xp: { xpEarned: 0, bonusXp: 0 } })
    await expect(page.getByText('Not passed yet')).toBeVisible()
    expect(pointsAndLessons(owner)).toBe('275\t25')
    const retry = page.waitForResponse(opened)
    await page.getByRole('button', { name: 'Try again' }).click()
    const fresh = await resultOf<LessonPlay>(retry)
    expectSources(id, fresh, full)
    await pass(page, fresh, answers, 50)
    await expect(checkpoint).toContainText('Passed')
    expect(pointsAndLessons(owner)).toBe('325\t26')
    expect(checkpointRecords(owner, id)).toBe('1\t100\t1\t50')
    await signOut(page, learner)
    await signIn(page, learner)
    const onward = await requiredAttribute(page.getByTestId('home-continue'), 'href')
    expect(onward).not.toBe(bookmark)
    const replay = page.waitForResponse(opened)
    await page.goto(bookmark)
    const again = await resultOf<LessonPlay>(replay)
    expectSources(id, again, full)
    await pass(page, again, answers, 0)
    await expect(checkpoint).toContainText('Passed')
    expect(checkpointRecords(owner, id)).toBe('2\t100\t1\t50')
    expect(pointsAndLessons(owner)).toBe('325\t26')
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    await expect(page.getByTestId('home-continue')).toHaveAttribute('href', onward)
    await page.getByTestId('home-continue').click()
    await finishLesson(page)
    expect(pointsAndLessons(owner)).toBe('335\t27')
  } finally {
    if (!publishedUnits().includes(4)) await changeUnits(admin, [4], true)
  }
  expect(publishedUnits()).toEqual(prior)
})

test('a shortened level tests only live content before Home offers a paid review and then returns to new lessons', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(180_000)
  await useLocalSpeech(page, 'success')
  const learner = ZHANG_YI
  const owner = studentId(learner.email)
  const admin = otherDevice.page
  await managePath(admin)
  const prior = publishedUnits()
  const withheld = prior.filter((n) => n > 1)
  expect(withheld.length).toBeGreaterThan(0)
  const balance = () =>
    fixtureSql(`SELECT s.total_points,COUNT(c.id),SUM(c.attempts) FROM student_profiles s
    JOIN learn_lesson_completions c ON c.student_id=s.id WHERE s.id=${owner} GROUP BY s.id`).trim()
  const before = balance().split('\t').map(Number)
  expect(before.slice(0, 2)).toEqual([125, 7])
  try {
    await changeUnits(admin, [...withheld].reverse(), false)
    expect(publishedUnits()).toEqual([1])
    const checkpoint =
      readFixture<CurriculumStop>(`SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer)))
    FROM learn_lessons l JOIN learn_questions q ON q.lesson_id=l.id JOIN learn_units u ON q.source_unit_id=u.id
    WHERE l.lesson_kind='CHECKPOINT' AND u.position=1 GROUP BY l.id`)[0]!
    expect(Object.keys(checkpoint.answers).length).toBeGreaterThan(0)
    expect(Object.keys(checkpoint.answers).length).toBeLessThan(10)
    await signIn(page, learner, '/student/learn')
    const goal = page.getByTestId('next-goal')
    await expect(goal).toContainText('HSK 1 checkpoint')
    const start = waitForApi(page, 'GET', '/students/learn/lessons/' + checkpoint.id)
    await goal.getByRole('link').click()
    const quiz = await resultOf<LessonPlay>(start)
    expect(quiz.questions.map((q) => q.id).sort()).toEqual(Object.keys(checkpoint.answers).map(Number).sort())
    expect(await playCurriculumStop(page, checkpoint, quiz)).toMatchObject({
      passed: true,
      accuracy: 100,
      xp: { xpEarned: 50, bonusXp: 5 },
    })
    await page.getByTestId('lesson-continue').click()
    await expect(goal).toContainText('You finished the whole path')
    expect(balance()).toBe('180\t8\t' + (before[2]! + 1))
    await page.goto('/student/home')
    const review = page.getByTestId('home-next').getByTestId('daily-review').getByRole('link')
    await expect(review).toBeVisible()
    const target = await requiredAttribute(review, 'href')
    expect(target).toMatch(/^\/student\/learn\/lessons\/\d+$/)
    const id = Number(target.split('/').at(-1))
    const stop =
      readFixture<CurriculumStop>(`SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer)))
    FROM learn_lessons l JOIN learn_questions q ON q.lesson_id=l.id JOIN learn_units u ON l.unit_id=u.id
    WHERE l.id=${id} AND u.position=1 GROUP BY l.id`)[0]!
    const load = waitForApi(page, 'GET', '/students/learn/lessons/' + stop.id)
    await review.click()
    expect(await playCurriculumStop(page, stop, await resultOf<LessonPlay>(load))).toMatchObject({
      dailyReview: { outcome: 'EARNED' },
      xp: { xpEarned: 10, bonusXp: 0 },
    })
    await expect(page.getByTestId('lesson-xp-note')).toHaveText('Perfect daily review · +10 XP')
    await page.getByTestId('lesson-continue').click()
    await expect(goal).toContainText('You finished the whole path')
    expect(balance()).toBe('190\t8\t' + (before[2]! + 2))
    await page.goto('/student/home')
    await expect(review).toBeVisible()
    await expect(review).not.toHaveAttribute('href', target)
    await signOut(page, learner)
  } finally {
    await admin.reload()
    const current = publishedUnits()
    await changeUnits(
      admin,
      prior.filter((unit) => !current.includes(unit)),
      true,
    )
  }
  expect(publishedUnits()).toEqual(prior)
  await signIn(page, learner, '/student/home')
  const resume = page.getByTestId('home-continue')
  await expect(resume).toBeVisible()
  const first = fixtureSql(
    'SELECT l.id FROM learn_lessons l JOIN learn_units u ON l.unit_id=u.id WHERE u.position=2 ORDER BY l.position LIMIT 1',
  ).trim()
  await expect(resume).toHaveAttribute('href', '/student/learn/lessons/' + first)
  await resume.click()
  await expect(page.getByTestId('skip')).toBeVisible()
  expect(balance()).toBe('190\t8\t' + (before[2]! + 2))
})

test('an administrator reopens a real stale question, merges both edits and discards a new question', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  await managePath(page)
  const unit = page.getByTestId('open-unit-1')
  await unit.click()
  await page.getByTestId('unit-detail').locator('.overlay-footer').getByRole('button', { name: 'Close' }).click()
  await expect(unit).toBeFocused()
  const first = page.getByTestId('question-row').first()
  const id = await requiredAttribute(first, 'data-question-id')
  expect(id).toMatch(/^\d+$/)
  const row = (tab: Page) => tab.locator(`tr[data-question-id="${id}"]`)
  const prompt = (tab: Page) => tab.getByTestId('question-prompt')
  const answer = (tab: Page) => tab.getByTestId('answer-0')
  const drawer = (tab: Page) => tab.getByTestId('question-drawer')
  const save = (tab: Page) => tab.getByTestId('question-save')
  const url = '**/level-check-questions/' + id
  const stored = () =>
    fixtureSql(`SELECT q.prompt,o.option_text FROM level_check_questions q
    JOIN level_check_options o ON q.id=o.question_id WHERE q.id=${id} ORDER BY o.position LIMIT 1`).trim()
  async function open(tab: Page) {
    const detail = tab.waitForResponse(url)
    await row(tab).getByRole('button', { name: /^Open/ }).click()
    await expect(prompt(tab)).toBeVisible()
    return resultOf<LevelCheckQuestionDetail>(detail)
  }
  async function submit(tab: Page) {
    const pending = tab.waitForResponse(url + '?*')
    await save(tab).click()
    const detail = await resultOf<LevelCheckQuestionDetail>(pending)
    await expect(drawer(tab)).toBeHidden()
    return detail
  }
  const other = await context.newPage()
  await other.goto(page.url())
  const original = await open(page)
  expect((await open(other)).revision).toBe(original.revision)
  const initialAnswer = original.options[0]!.text
  const revised = initialAnswer + ' (revised)'
  const local = original.prompt + ' (local draft)'
  const merged = original.prompt + ' (clarified)'
  try {
    await prompt(other).fill(local)
    await answer(page).fill(revised)
    const updated = await submit(page)
    expect(updated.revision).not.toBe(original.revision)
    expect(updated.options[0]?.text).toBe(revised)
    expectedConsoleErrors.push(CONFLICT)
    const blocked = other.waitForResponse(url + '?*')
    await save(other).click()
    expect((await blocked).status()).toBe(409)
    await expect(drawer(other).getByRole('alert')).toContainText(
      'This question changed. Reopen it before saving your edits.',
    )
    await expect(save(other)).toBeDisabled()
    await expect(prompt(other)).toHaveValue(local)
    await expect(answer(other)).toHaveValue(initialAnswer)
    expect(stored()).toBe([original.prompt, revised].join('\t'))
    const refreshed = other.waitForResponse(url)
    await drawer(other)
      .getByRole('button', { name: /reopen question/ })
      .click()
    expect((await resultOf<LevelCheckQuestionDetail>(refreshed)).revision).toBe(updated.revision)
    await expect(prompt(other)).toHaveValue(original.prompt)
    await expect(answer(other)).toHaveValue(revised)
    await expect(drawer(other).getByRole('alert')).toBeHidden()
    await prompt(other).fill(merged)
    const saved = await submit(other)
    expect(saved.revision).not.toBe(updated.revision)
    expect(saved.options).toEqual(updated.options)
    expect(stored()).toBe([merged, revised].join('\t'))
    await page.reload()
    await expect(row(page)).toContainText(merged)
    expect((await open(page)).revision).toBe(saved.revision)
    await expect(answer(page)).toHaveValue(revised)
    await expect(prompt(page)).toHaveValue(merged)
    const cancel = drawer(page).locator('.overlay-footer').getByRole('button', { name: 'Cancel' })
    await cancel.click()
    await expect(drawer(page)).toBeHidden()
    const count = () => fixtureSql('SELECT COUNT(*) FROM level_check_questions').trim()
    const prior = count()
    await page.getByTestId('new-question').first().click()
    await prompt(page).fill('Temporary question to discard')
    const options = drawer(page).getByRole('radio')
    const size = await options.count()
    await drawer(page).getByRole('button', { name: 'Add answer' }).click()
    await expect(options).toHaveCount(size + 1)
    await options.last().check()
    await expect(options.last()).toBeChecked()
    await drawer(page).locator('[data-row-remove]').last().click()
    await expect(options).toHaveCount(size)
    await cancel.click()
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(prompt(page)).toHaveValue('Temporary question to discard')
    await cancel.click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(drawer(page)).toBeHidden()
    expect(count()).toBe(prior)
    expect(stored()).toBe([merged, revised].join('\t'))
  } finally {
    await other.close()
    await page.reload()
    const current = await open(page)
    if (current.options[0]?.text === revised && [merged, original.prompt].includes(current.prompt)) {
      await prompt(page).fill(original.prompt)
      await answer(page).fill(initialAnswer)
      await submit(page)
    }
  }
  expect(stored()).toBe([original.prompt, initialAnswer].join('\t'))
})

const retakeUrl = '**/students/plan/level-check'
const stepUrl = '**/students/level-check/next'
const openCheck = (page: Page) => page.locator('a[href="/student/progress/plan/level-check"]').click()

function activePlan(owner: number) {
  return fixtureSql(`SELECT id,version,placed_level,level_check_answered,path_start_level,
    level_checked_at,known_skills,new_skills,goal_text FROM learning_plans
    WHERE student_id=${owner} AND active AND confirmed`).trim()
}

async function planInTwoTabs(page: Page, label: string) {
  const learner = await registerStudent(page, 'Retake Reader', label)
  const owner = studentId(learner.email)
  await (await buildSetupDraft(page, 'TRAVEL', 'BEGINNER_1')).click()
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toContainText('HSK 1')
  const original = activePlan(owner)
  const basePlanId = Number(original.split('\t')[0])
  const peer = await page.context().newPage()
  await peer.goto(page.url())
  await expect(peer.getByTestId('plan-stats')).toContainText('HSK 1')
  await openCheck(page)
  const result = page.getByTestId('placement-result')
  await skipUntil(page, result)
  await expect(result).toContainText('Pre-HSK')
  expect(activePlan(owner)).toBe(original)
  return { learner, owner, basePlanId, peer }
}

async function rejectOlderResult(page: Page, basePlanId: number, status: 400 | 409) {
  await page.bringToFront()
  const blocked = page.waitForResponse(retakeUrl)
  await page.getByTestId('apply-placement').click()
  const response = await blocked
  expect(response.request().postDataJSON().basePlanId).toBe(basePlanId)
  expect(response.status()).toBe(status)
  await expect(page.getByTestId('retake-restart')).toBeVisible()
  await expect(page.getByTestId('level-check-done')).toBeHidden()
}

test('a replacement goal rejects an older retake and a fresh higher result keeps the new goal', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(120_000)
  const { learner, owner, basePlanId, peer } = await planInTwoTabs(page, 'retake-goal')
  const goal = 'Ask for train times in Guangzhou'
  await peer.getByTestId('update-goal').click()
  await peer.getByTestId('update-goal-drawer').locator('[data-value="OTHER"]').click()
  await peer.locator('textarea[id$="-own-words"]').fill(goal)
  await peer.getByTestId('rebuild').click()
  await expect(peer.getByTestId('update-goal-drawer')).toBeHidden()
  const replacement = activePlan(owner)
  const currentId = Number(replacement.split('\t')[0])
  expect(currentId).not.toBe(basePlanId)
  expect(replacement).toContain(goal)
  expectedConsoleErrors.push(CONFLICT)
  await rejectOlderResult(page, basePlanId, 409)
  expect(activePlan(owner)).toBe(replacement)
  const fresh = page.waitForResponse(stepUrl)
  await page.getByTestId('retake-restart').click()
  expect((await fresh).request().postDataJSON()).toMatchObject({ startLevel: 'BEGINNER_1', answers: [] })
  await completeAdvancedCheck(page, 'placement-result')
  const saved = page.waitForResponse(retakeUrl)
  await page.getByTestId('apply-placement').click()
  expect((await saved).request().postDataJSON().basePlanId).toBe(currentId)
  expect(await resultOf<RetakeResult>(saved)).toMatchObject({ level: 'INTERMEDIATE', changed: true })
  await expect(page.getByTestId('level-check-done')).toContainText('HSK 4+')
  await page.getByTestId('retake-new-goal').click()
  const drawer = page.getByTestId('update-goal-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('textarea[id$="-own-words"]')).toHaveValue(goal)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await page.reload()
  await expect(page.getByTestId('plan-stats')).toContainText('HSK 4+')
  await expect(page.locator('.plan-page')).toContainText(goal)
  await peer.close()
  const applied = activePlan(owner)
  expect(applied.split('\t').slice(2, 5)).toEqual(['INTERMEDIATE', '8', '4'])
  expect(applied).toContain(goal)
  expect(
    fixtureSql(`SELECT COUNT(*), SUM(active+0) FROM learning_plans WHERE student_id=${owner} AND confirmed`).trim(),
  ).toBe('3\t1')
  await signOut(page, learner)
  await signIn(page, learner)
  await expect(page.getByTestId('home-continue')).toContainText('Start Unit 11')
  await page.getByTestId('home-continue').click()
  await finishLesson(page)
  expect(pointsAndLessons(owner)).toBe('10\t1')
  expect(activePlan(owner)).toBe(applied)
})

test('a changed starting level rejects another tab’s retake even on the same plan and restarts against an empty bank', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(450_000)
  const { learner, owner, basePlanId, peer } = await planInTwoTabs(page, 'retake-origin')
  await openCheck(peer)
  await completeAdvancedCheck(peer, 'placement-result')
  const prior = publishedUnits()
  expect(prior).toEqual(expect.arrayContaining([11, 12]))
  const admin = otherDevice.page
  await managePath(admin)
  let saves = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/plan/level-check')) saves++
  })
  try {
    // There is nothing to rebuild at HSK 4+. The page keeps its plan ID but the next check must start higher.
    await changeUnits(admin, [12, 11], false)
    const updated = peer.waitForResponse(retakeUrl)
    await peer.getByTestId('apply-placement').click()
    expect(await resultOf<RetakeResult>(updated)).toMatchObject({ level: 'INTERMEDIATE', changed: false })
    await expect(peer.getByTestId('level-check-done')).toContainText('HSK 4+')
    await peer.getByTestId('back-to-plan').click()
    await expect(peer.getByTestId('plan-stats')).toContainText('HSK 4+')
    const retained = activePlan(owner)
    const columns = retained.split('\t')
    expect(Number(columns[0])).toBe(basePlanId)
    expect(columns.slice(2, 5)).toEqual(['INTERMEDIATE', '8', '1'])
    await peer.close()
    expectedConsoleErrors.push(failedWith(400))
    await rejectOlderResult(page, basePlanId, 400)
    expect(activePlan(owner)).toBe(retained)
    await withoutPlacementQuestions(admin, async () => {
      const restart = page.waitForResponse(stepUrl)
      await page.getByTestId('retake-restart').click()
      expect((await restart).request().postDataJSON()).toMatchObject({ startLevel: 'INTERMEDIATE', answers: [] })
      expect(await resultOf<LevelCheckStep>(restart)).toMatchObject({
        done: true,
        answeredCount: 0,
        maxQuestions: 0,
        result: null,
        next: null,
      })
      await page.getByTestId('check-unavailable').getByRole('link').click()
      await expect(page).toHaveURL('/student/progress/plan')
      await page.reload()
      await expect(page.getByTestId('plan-stats')).toContainText('HSK 4+')
      expect(saves).toBe(1)
      expect(activePlan(owner)).toBe(retained)
      expect(pointsAndLessons(owner)).toBe('0\t0')
    })
  } finally {
    const current = publishedUnits()
    await changeUnits(
      admin,
      prior.filter((unit) => !current.includes(unit)),
      true,
    )
  }
  expect(publishedUnits()).toEqual(prior)
  await openCheck(page)
  await skipUntil(page, page.getByTestId('placement-result'))
  await expect(page.getByTestId('placement-result')).toContainText('Pre-HSK')
  const saved = page.waitForResponse(retakeUrl)
  await page.getByTestId('apply-placement').click()
  expect(await resultOf<RetakeResult>(saved)).toMatchObject({ level: 'NEW_TO_MANDARIN', changed: true })
  await page.getByTestId('back-to-plan').click()
  await expect(page.getByTestId('plan-stats')).toContainText('Pre-HSK')
  expect(saves).toBe(2)
  expect(Number(activePlan(owner).split('\t')[0])).not.toBe(basePlanId)
  expect(
    fixtureSql(`SELECT COUNT(*), SUM(active+0) FROM learning_plans WHERE student_id=${owner} AND confirmed`).trim(),
  ).toBe('2\t1')
  await signOut(page, learner)
  await signIn(page, learner)
  await expect(page.getByTestId('home-continue')).toContainText('Start Unit 1')
  await page.getByTestId('home-continue').click()
  await finishLesson(page)
  expect(pointsAndLessons(owner)).toBe('10\t1')
})
