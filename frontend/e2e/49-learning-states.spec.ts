import type { Locator, Page } from '@playwright/test'

import type { PageResponse } from '../src/types/api'
import type {
  AdminPracticeSetDetail,
  AdminPracticeSetRow,
  LevelCheckStep,
  PracticeResult,
  SkillProgress,
} from '../src/types/learn'
import type { LearningPlan } from '../src/types/plan'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, pointsAndLessons, studentId } from './localDatabase'
import { placementBank } from './placementBank'
import {
  answerLevelCheck,
  buildSetupDraft,
  changeUnits,
  finishLesson,
  completeAdvancedCheck,
  publishedUnits,
  reachLevelPicker,
  selectPracticeSet,
} from './studentSupport'
import {
  expect,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

const pathTab = 'a[href="/admin/content/learning-path"]'
const libraryTab = 'a[href="/admin/content/practice"]'

async function content(admin: Page, tab: string) {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).locator('a[href="/admin/content"]').click()
  await admin.locator(tab).click()
}

async function progress(page: Page) {
  const skills = page.waitForResponse('**/students/progress/skills')
  await sidebar(page).getByRole('link', { name: 'Progress' }).click()
  await expect(page.locator('.progress-skills-foot')).toBeVisible()
  return resultOf<SkillProgress>(skills)
}

async function openPlan(page: Page) {
  await progress(page)
  const saved = page.waitForResponse('**/students/plan')
  await page.getByTestId('plan-card').getByRole('link').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  return resultOf<LearningPlan>(saved)
}

test('an empty plan opens practice, then a restored unit can be finished before more lessons are published', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(180_000)
  const admin = otherDevice.page
  await content(admin, pathTab)
  const prior = publishedUnits()
  expect(prior).toEqual(expect.arrayContaining([11, 12]))
  try {
    await changeUnits(admin, [12], false)
    const learner = await registerStudent(page, 'Returning Reader', 'plan-gap')
    const id = studentId(learner.email)
    await (await buildSetupDraft(page, 'STUDY', 'INTERMEDIATE')).click()
    await expect(page.getByTestId('home-continue')).toContainText('Start Unit 11')
    const original = await openPlan(page)
    expect(original.steps.filter((step) => step.kind === 'LEARN_UNIT').map((step) => step.unitNumber)).toEqual([11])
    await changeUnits(admin, [11], false)
    await page.reload()
    const empty = page.getByTestId('no-plan-lessons')
    await expect(empty).toBeVisible()
    await empty.getByRole('link').click()
    await expect(page).toHaveURL('/student/practice/flashcards')
    await expect(page.getByTestId('flashcards-player')).toBeVisible()
    expect(pointsAndLessons(id)).toBe('0\t0')
    await changeUnits(admin, [11], true)
    for (let n = 0; n < 4; n++) {
      await sidebar(page).getByRole('link', { name: 'Home' }).click()
      await page.getByTestId('home-continue').click()
      await finishLesson(page)
    }
    expect(pointsAndLessons(id)).toBe('50\t4')
    expect(await openPlan(page)).toMatchObject({
      id: original.id,
      progress: { status: 'COMPLETE', percent: 100 },
      pathFinished: true,
    })
    await expect(page.getByTestId('plan-path-finished')).toBeVisible()

    await changeUnits(admin, [12], true)
    const updated = page.waitForResponse('**/students/plan')
    await page.reload()
    expect(await resultOf<LearningPlan>(updated)).toMatchObject({
      id: original.id,
      progress: { status: 'COMPLETE', percent: 100, lessonsAdded: false },
      pathFinished: false,
    })
    const start = page.getByTestId('plan-complete').getByRole('button', { name: 'Set a new goal' })
    await start.click()
    await expect(page.getByTestId('update-goal-drawer')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('update-goal-drawer')).toBeHidden()
    expect(pointsAndLessons(id)).toBe('50\t4')
    await start.click()
    const words = 'Present a project proposal in Mandarin'
    await page.locator('textarea[id$="-own-words"]').fill(words)
    const saved = page.waitForResponse('**/students/plan/goal')
    await page.getByTestId('rebuild').click()
    const plan = await resultOf<LearningPlan>(saved)
    expect(plan.id).not.toBe(original.id)
    expect(plan.goal.ownWords).toBe(words)
    expect(plan.steps.filter((step) => step.kind === 'LEARN_UNIT').map((step) => step.unitNumber)).toEqual([12])
    await expect(page.getByTestId('plan-complete')).toBeHidden()
    await page.locator('.plan-road-learn a').click()
    await finishLesson(page)
    expect(pointsAndLessons(id)).toBe('60\t5')
    await signOut(page, learner)
    await signIn(page, learner)
    expect(await openPlan(page)).toMatchObject({ id: plan.id, goal: { ownWords: words }, progress: { percent: 25 } })
    expect(
      fixtureSql(`SELECT COUNT(*), SUM(active+0) FROM learning_plans WHERE student_id=${id} AND confirmed`).trim(),
    ).toBe('2\t1')
  } finally {
    const current = publishedUnits()
    const missing = prior.filter((n) => !current.includes(n))
    await changeUnits(admin, missing, true)
  }
  expect(publishedUnits()).toEqual(prior)
})

test('a sure but wrong answer opens Revision from Progress and its history survives correction', async ({ page }) => {
  const learner = await registerStudent(page, 'Number Reader', 'progress-correction')
  const id = studentId(learner.email)
  await postponeSetup(page)
  expect(await progress(page)).toMatchObject({ weakest: null, nextPractice: null })
  const foot = page.locator('.progress-skills-foot')
  await foot.getByRole('link', { name: 'Open learning path' }).click()
  await expect(page.getByTestId('next-goal')).toBeVisible()
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await page.getByTestId('type-listening').click()
  await selectPracticeSet(page, 'Numbers You Hear')
  const choose = (word: string) => page.getByRole('button', { name: new RegExp('^' + word + '( |$)') }).click()
  for (const [i, word] of ['三', '八', '二十', '五十', '九十九'].entries()) {
    await choose(word)
    await page.getByTestId('answer-sure').click()
    await expect(page.getByTestId('check-bar')).toContainText(i === 2 ? '十二' : 'Correct!')
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('set-done')).toContainText('4 of 5 right')
  const state = () =>
    fixtureSql(`SELECT total_points, (SELECT COUNT(*) FROM practice_answers WHERE student_id=${id}),
      (SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${id} AND cleared_at IS NULL)
      FROM student_profiles WHERE id=${id}`).trim()
  expect(state()).toBe('0\t5\t1')
  await progress(page)
  const answers = page.getByTestId('answers-this-week')
  await expect(answers).toContainText('Sure but wrong 1')
  await expect(answers).toContainText('Sure and right 4')
  await answers.getByRole('link').click()
  await expect(page).toHaveURL('/student/practice/revision')
  const row = page.getByTestId('revision-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('十二')
  await row.getByTestId('review-one').click()
  await choose('十二')
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  await page.getByTestId('continue').click()
  await expect(page.getByTestId('review-complete')).toContainText('10 / 20 XP today')
  await page.getByTestId('review-done').click()
  await expect(row).toHaveCount(0)
  await signOut(page, learner)
  await signIn(page, learner)
  await progress(page)
  await expect(answers).toContainText('Sure but wrong 1')
  await answers.getByRole('link').click()
  await expect(page.locator('.practice-stage a[href="/student/practice/flashcards"]')).toBeVisible()
  expect(state()).toBe('10\t5\t0')
})

test('completed skills open practice until a newly published skill without a practice set leads to Learn', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(240_000)
  const learner = await registerStudent(page, 'Skill Reader', 'skills-reopened')
  const id = studentId(learner.email)
  await postponeSetup(page)
  const admin = otherDevice.page
  await content(admin, pathTab)
  const original = publishedUnits()
  const withdrawn: string[] = []
  const library = admin.getByTestId('library-row')
  const filter = admin.locator('#library-status')
  const list = '**/admin/practice-sets?*'
  async function switchStatus(row: Locator, publish: boolean) {
    const key = await requiredAttribute(row, 'data-set-key')
    await row.click()
    const loaded = admin.waitForResponse(list)
    await admin.getByTestId(publish ? 'set-publish' : 'set-unpublish').click()
    await resultOf(loaded)
    await expect(admin.getByTestId('set-details')).toBeHidden()
    await expect(admin.locator(`tr[data-set-key="${key}"]`)).toHaveCount(0)
    return key
  }
  try {
    // Keep only the first flashcard set available. Other, empty skill groups must not prevent completion.
    await changeUnits(admin, [...original].reverse(), false)
    await admin.locator(libraryTab).click()
    await expect(library.first()).toBeVisible()
    const filtered = admin.waitForResponse(list)
    await filter.selectOption('PUBLISHED')
    const published = await resultOf<PageResponse<AdminPracticeSetRow>>(filtered)
    const another = admin.locator('tr[data-set-key]:not([data-set-key="FLASHCARDS:1"])').first()
    for (let i = 1; i < published.totalItems; i++) {
      await expect(another).toContainText('Published')
      withdrawn.push(await switchStatus(another, false))
    }
    await expect(library).toHaveCount(1)
    await expect(library).toHaveAttribute('data-set-key', 'FLASHCARDS:1')
    expect(await progress(page)).toMatchObject({ weakest: null, nextPractice: 'FLASHCARDS' })
    const foot = page.locator('.progress-skills-foot')
    await foot.getByRole('link').click()
    await expect(page).toHaveURL('/student/practice/flashcards')
    await expect(page.getByTestId('set-1')).toHaveAttribute('aria-current', 'true')
    for (let i = 0; i < 6; i++) {
      await page.getByTestId('flip').click()
      await page.getByTestId('rate-known').click()
    }
    await expect(page.getByTestId('set-done')).toContainText('+10 XP')
    const done = await progress(page)
    expect(done).toMatchObject({ weakest: 'VOCABULARY', nextPractice: null })
    expect(done.skills.filter((item) => item.total)).toEqual([
      { skill: 'VOCABULARY', percent: 100, total: 1, weeklyChange: 100 },
    ])
    await expect(foot).toContainText('You’ve completed all available skill activities.')
    await foot.getByRole('link').click()
    await expect(page).toHaveURL('/student/practice/flashcards')
    await expect(page.getByTestId('set-1')).toContainText('Completed')

    await admin.locator(pathTab).click()
    await changeUnits(admin, [11], true)
    const partial = await progress(page)
    expect(partial).toMatchObject({ weakest: 'LISTENING', nextPractice: null })
    // Each of the three lessons exercises all four skills. The completed flashcard set still counts.
    expect(partial.skills.map((row) => [row.total, row.percent])).toEqual([
      [4, 25],
      [3, 0],
      [3, 0],
      [3, 0],
    ])
    await expect(foot).toContainText('Lowest completion rate: Listening.')
    await foot.getByRole('link', { name: 'Open learning path' }).click()
    await expect(page).toHaveURL('/student/learn')
    await expect(page.getByText('You are here · Unit 11', { exact: true })).toBeVisible()
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    await page.getByTestId('home-continue').click()
    await finishLesson(page)
    const after = await progress(page)
    expect(after.skills.map((row) => [row.total, row.percent, row.weeklyChange])).toEqual([
      [4, 50, 50],
      [3, 33, 33],
      [3, 33, 33],
      [3, 33, 33],
    ])
    expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${id}`).trim()).toBe('25')
  } finally {
    await admin.goto('/admin/content/practice')
    await expect(library.first()).toBeVisible()
    const drafts = admin.waitForResponse(list)
    await filter.selectOption('DRAFT')
    await resultOf(drafts)
    for (const key of withdrawn.reverse()) {
      await expect(library.first()).toHaveAttribute('data-set-key', key)
      await switchStatus(library.first(), true)
    }
    await admin.locator(pathTab).click()
    const current = publishedUnits()
    const missing = original.filter((n) => !current.includes(n))
    await changeUnits(admin, missing, true)
  }
  expect(publishedUnits()).toEqual(original)
  await page.reload()
  await expect(page.getByText('You’ve completed all available skill activities.')).toHaveCount(0)
  await expect(page.locator('.progress-skills-foot')).toContainText('Lowest completion rate')
  expect(fixtureSql(`SELECT COUNT(*) FROM practice_completions WHERE student_id=${id}`).trim()).toBe('1')
})

test('two published skills block setup both before and during placement until an admin restores the bank', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(390_000)
  const learner = await registerStudent(page, 'Placement Reader', 'partial-bank')
  const owner = studentId(learner.email)
  const next = await reachLevelPicker(page, 'STUDY')
  await page.locator('[data-value="NOT_SURE"]').click()
  const admin = otherDevice.page
  await content(admin, pathTab)
  const rows = admin.getByTestId('question-row')
  const { published, filter, withdraw, restore } = placementBank(admin)
  const before = published()
  const count = () => Number(fixtureSql('SELECT SUM(answered_count) FROM level_check_questions'))
  const answers = count()
  const plans = () => Number(fixtureSql('SELECT COUNT(*) FROM learning_plans WHERE student_id=' + owner))
  const step = '**/students/level-check/next'
  const unavailable = page.getByText(/enough questions to estimate your level/)

  await expect(rows.first()).toBeVisible()
  const first = await filter('PUBLISHED')
  const keep = ['VOCABULARY', 'CHARACTERS', 'PINYIN'].map((skill) => {
    const found = first.items.find((item) => item.skill === skill)
    if (!found) throw new Error('Missing starting question for ' + skill)
    return String(found.id)
  })
  const third = keep[2]!
  const others = admin.locator('tr[data-question-id]' + keep.map((id) => `:not([data-question-id="${id}"])`).join(''))
  try {
    for (let n = first.totalItems; n > 3; n--) {
      const key = await requiredAttribute(others.first(), 'data-question-id')
      expect(await withdraw(key)).toBe(n - 1)
    }
    expect(await withdraw(third)).toBe(2)
    const empty = page.waitForResponse(step)
    await next.click()
    expect(await resultOf<LevelCheckStep>(empty)).toMatchObject({
      done: true,
      maxQuestions: 2,
      answeredCount: 0,
      result: null,
    })
    await expect(unavailable).toBeVisible()
    expect(plans()).toBe(0)
    expect(count()).toBe(answers)
    await restore(third)
    expect((await filter('PUBLISHED')).totalItems).toBe(3)
    const ready = page.waitForResponse(step)
    await next.click()
    expect(await resultOf<LevelCheckStep>(ready)).toMatchObject({
      maxQuestions: 3,
      next: { id: Number(keep[0]), skill: 'VOCABULARY' },
    })
    expect(await withdraw(third)).toBe(2)
    const interrupted = page.waitForResponse(step)
    await answerLevelCheck(page, 'Hello')
    expect(await resultOf<LevelCheckStep>(interrupted)).toMatchObject({
      done: true,
      maxQuestions: 2,
      answeredCount: 1,
      result: null,
    })
    await expect(unavailable).toBeVisible()
    expect(plans()).toBe(0)
    expect(count()).toBe(answers + 1)
  } finally {
    await restore()
  }
  expect(published()).toBe(before)
  await next.click()
  await completeAdvancedCheck(page, 'level-check-done')
  await next.click()
  await next.click()
  await expect(page.locator('.plan-result-level')).toContainText('HSK 4+')
  await next.click()
  await next.click()
  await expect(page.getByTestId('home-continue')).toContainText('Start Unit 11')
  expect(plans()).toBe(1)
  expect(count()).toBe(answers + 9)
  expect(
    fixtureSql(`SELECT level_check_answered, placed_level FROM learning_plans
      WHERE student_id=${owner} AND active AND confirmed`).trim(),
  ).toBe('8\tINTERMEDIATE')
  await page.reload()
  await page.getByTestId('home-continue').click()
  await finishLesson(page)
  expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${owner}`).trim()).toBe('10')
})

test('a published thirty-pair board keeps misses visible and rewards the first perfect replay', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(210_000)
  await page.setViewportSize({ width: 1024, height: 720 })
  const learner = await registerStudent(page, 'Pair Reader', 'thirty-pairs')
  await postponeSetup(page)
  const owner = studentId(learner.email)
  const admin = otherDevice.page
  await content(admin, libraryTab)
  const title = 'Numbers from one to thirty'
  await admin.getByTestId('new-activity').click()
  await admin.getByTestId('editor-type').selectOption('MATCHING')
  await admin.getByTestId('editor-title').fill(title)
  const add = admin.getByRole('button', { name: 'Add pair' })
  const pairs = admin.getByTestId('editor-item')
  const ones = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']
  const tones = ['', 'yī', 'èr', 'sān', 'sì', 'wǔ', 'liù', 'qī', 'bā', 'jiǔ']
  const items = Array.from({ length: 30 }, (_, i) => {
    const n = i + 1
    const tens = Math.floor(n / 10)
    const word = (tens ? (tens > 1 ? ones[tens] : '') + '十' : '') + ones[n % 10]
    const pinyin = [tens > 1 ? tones[tens] : '', tens ? 'shí' : '', tones[n % 10]].filter(Boolean).join(' ')
    return [word, pinyin, 'Number ' + n] as const
  })
  for (const [index, pair] of items.entries()) {
    if (index) await add.click()
    const text = pairs.nth(index).getByRole('textbox')
    for (const [i, value] of pair.entries()) await text.nth(i).fill(value)
  }
  await expect(pairs).toHaveCount(30)
  await expect(add).toBeDisabled()
  const creating = admin.waitForResponse('**/admin/practice-sets/matching*')
  await admin.getByTestId('editor-save').click()
  const set = await resultOf<AdminPracticeSetDetail>(creating)
  expect(set.items).toHaveLength(30)
  expect(set.status).toBe('DRAFT')
  const row = admin.locator(`tr[data-set-key="MATCHING:${set.id}"]`)
  await expect(row).toContainText('Draft')
  await row.click()
  await expect(admin.getByTestId('set-details')).toContainText(title)
  await admin.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await page.getByTestId('type-matching').click()
  await selectPracticeSet(page, title)
  const counter = page.getByTestId('practice-counter')
  const bar = page.getByTestId('check-bar')
  const word = (hanzi: string) =>
    page
      .getByRole('list', { name: 'Words' })
      .getByRole('button')
      .filter({ has: page.locator('.practice-match-hanzi').filter({ hasText: new RegExp('^' + hanzi + '$') }) })
  const pending = () =>
    fixtureSql(`SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${owner} AND cleared_at IS NULL`).trim()
  await expect(counter).toContainText('0 of 30 paired')
  await word('二十七').click()
  for (const [i, meaning] of ['Number 28', 'Number 29', 'Number 30'].entries()) {
    const tile = page.getByTestId('meaning-' + meaning)
    await tile.click()
    if (i === 2) await expect(bar).toContainText('Answer shown · 二十七 — Number 27')
    else await expect(counter).toContainText(i === 0 ? '2 tries left' : '1 try left')
    await expect(bar).toBeInViewport({ ratio: 1 })
    await expect(counter).toBeInViewport({ ratio: 1 })
    await expect(tile).toBeInViewport({ ratio: 1 })
    expect(pending()).toBe('1')
  }
  await expect(word('二十七')).toBeDisabled()
  async function finish(perfect: boolean) {
    for (const [hanzi, , meaning] of items) {
      if (!perfect && hanzi === '二十七') continue
      await word(hanzi).click()
      await page.getByTestId('meaning-' + meaning).click()
      await expect(word(hanzi)).toBeDisabled()
    }
    await expect(counter).toHaveText('30 of 30 paired')
    const saved = page.waitForResponse(`**/practice/matching/sets/${set.id}/complete?*`)
    await page.getByTestId('continue').click()
    expect(await resultOf<PracticeResult>(saved)).toMatchObject({
      correctCount: perfect ? 30 : 29,
      itemCount: 30,
      allCorrect: perfect,
      xp: { xpEarned: perfect ? set.xpReward : 0 },
    })
    await expect(page.getByTestId('set-done')).toBeVisible()
  }
  await finish(false)
  await expect(page.getByTestId('set-done')).toContainText('29 of 30 correct on the first try')
  await page
    .getByRole('navigation', { name: 'Practice activities' })
    .getByRole('link', { name: /^Revision/ })
    .click()
  const mistake = page.getByTestId('revision-row')
  await expect(mistake).toHaveCount(1)
  await expect(mistake).toContainText('Number 27')
  await mistake.getByTestId('review-one').click()
  await page.getByRole('button', { name: 'Number 27', exact: true }).click()
  await page.getByTestId('check').click()
  await expect(bar).toContainText('Correct!')
  await page.getByTestId('continue').click()
  await expect(page.getByTestId('review-complete')).toContainText('10 / 20 XP today')
  await page.getByTestId('review-done').click()
  expect(pending()).toBe('0')
  await page.getByTestId('type-matching').click()
  await selectPracticeSet(page, title)
  await finish(true)
  await page.reload()
  await expect(page.getByTestId('set-' + set.id)).toContainText('Completed')
  expect(
    fixtureSql(`SELECT COUNT(*),MIN(correct_count),MAX(correct_count) FROM practice_completions
      WHERE student_id=${owner} AND activity_id=${set.id} AND practice_type='MATCHING'`).trim(),
  ).toBe('2\t29\t30')
  expect(
    fixtureSql(`SELECT COUNT(*),SUM(points_delta) FROM points_transactions
      WHERE student_id=${owner} AND source_id=${set.id} AND reason LIKE 'Numbers from one to thirty%'`).trim(),
  ).toBe('1\t' + set.xpReward)
  await row.click()
  await expect(admin.getByTestId('set-details')).toContainText('1 learner')
  await admin.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
})
