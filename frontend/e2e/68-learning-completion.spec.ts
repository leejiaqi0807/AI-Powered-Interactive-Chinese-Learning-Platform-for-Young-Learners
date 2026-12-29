import type { Page } from '@playwright/test'

import type { AdminAiProviders } from '../src/types/ai'
import type { AdminPracticeSetDetail, PracticeResult, TodaySummary } from '../src/types/learn'
import type { LearningPlan, RetakeResult } from '../src/types/plan'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, pointsAndLessons, studentId } from './localDatabase'
import { planSummary, startProvider, stopProvider } from './localProvider'
import {
  activePlanCount,
  buildOneDayDraft,
  checkOneDayDraft,
  latestPlan,
  pickDate,
  pickLastDeadline,
} from './planDraft'
import { buildSetupDraft, changeUnits, checkMilestone, finishLesson, publishedUnits, skipUntil } from './studentSupport'
import {
  CONNECTION_RESET,
  expect,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

// Only the external model is local. Both workspaces use their own forms and the actual application.
test.beforeAll(startProvider)
test.afterAll(stopProvider)

const settingsPath = '/admin/ai/providers'
const path = '/admin/content/learning-path'
const planPath = '/student/progress/plan'

async function changeSource(admin: Page, source: 'DEFAULT' | 'OFF') {
  const card = admin.getByTestId('ai-provider-LEARNING_PLAN')
  await card.getByTestId('ai-provider-source-' + source).check()
  const pending = admin.waitForResponse(
    (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/ai/providers/LEARNING_PLAN'),
  )
  await saveAndWait(card.getByTestId('ai-provider-save'))
  const providers = await resultOf<AdminAiProviders>(pending)
  expect(providers.features.find((row) => row.feature === 'LEARNING_PLAN')).toMatchObject({ source })
  expect(
    fixtureSql(
      "SELECT COALESCE((SELECT source FROM ai_feature_configs WHERE feature='LEARNING_PLAN'),'DEFAULT')",
    ).trim(),
  ).toBe(source)
}

async function progress(page: Page) {
  const skills = page.waitForResponse('**/students/progress/skills')
  await sidebar(page).getByRole('link', { name: 'Progress' }).click()
  await expect(page.locator('.progress-skills-foot')).toBeVisible()
  await resultOf(skills)
}

async function openPlan(page: Page) {
  await progress(page)
  const saved = page.waitForResponse('**/students/plan')
  await page.getByTestId('plan-card').getByRole('link').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  return resultOf<LearningPlan>(saved)
}

test('a real SparkBot offer on a completed plan survives provider withdrawal, then rebuilds the unchanged goal with the remaining unit', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(220_000)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, settingsPath)
  const defaultSource = admin.getByTestId('ai-provider-LEARNING_PLAN').getByTestId('ai-provider-source-DEFAULT')
  await expect(defaultSource).toBeChecked()
  const prior = publishedUnits()
  expect(prior).toEqual(expect.arrayContaining([11, 12]))
  const offer = page.getByTestId('plan-ask-sparkbot')
  const editor = page.getByTestId('update-goal-drawer')
  const save = page.getByTestId('rebuild')
  const reload = async () => {
    const pending = page.waitForResponse('**/students/plan')
    await page.reload()
    await expect(page.getByTestId('plan-stats')).toBeVisible()
    return resultOf<LearningPlan>(pending)
  }
  const rebuild = async () => {
    const pending = page.waitForResponse('**/students/plan/goal')
    await save.click()
    const saved = await resultOf<LearningPlan>(pending)
    await expect(editor).toBeHidden()
    return saved
  }
  try {
    await changeSource(admin, 'OFF')
    await admin.goto(path)
    await changeUnits(admin, [12], false)
    const student = await registerStudent(page, 'Returning Traveller', 'plan-provider')
    const owner = studentId(student.email)
    const versions = () =>
      fixtureSql(`SELECT ai_assisted+0,active+0,placed_level,plan_reason FROM learning_plans
      WHERE student_id=${owner} AND confirmed ORDER BY version`)
        .trim()
        .split(/\r?\n/)
    const usage = () =>
      Number(
        fixtureSql(`SELECT COUNT(*) FROM ai_usage_logs a JOIN student_profiles s ON s.user_id=a.user_id
      WHERE a.feature_key='LEARNING_PLAN' AND a.status='SUCCESS' AND s.id=${owner}`),
      )
    await (await buildSetupDraft(page, 'TRAVEL', 'INTERMEDIATE')).click()
    await expect(page.getByTestId('home-continue')).toContainText('Start Unit 11')
    const original = await openPlan(page)
    expect(original).toMatchObject({ aiAssisted: false, sparkBotCanHelp: false, pathFinished: false })
    await expect(offer).toHaveCount(0)
    expect(versions()).toEqual(['0\t1\tINTERMEDIATE\tTRAVEL'])

    for (let n = 0; n < 4; n++) {
      await sidebar(page).getByRole('link', { name: 'Home' }).click()
      await page.getByTestId('home-continue').click()
      await finishLesson(page)
    }
    await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    await page.getByTestId('home-next').getByRole('link', { name: 'Open Practice' }).click()
    await expect(page.getByTestId('flashcards-player')).toBeVisible()
    await sidebar(page)
      .getByRole('link', { name: /^Learn$/ })
      .click()
    await page.getByTestId('practise-card').getByRole('link', { name: 'Open Revision' }).click()
    await expect(page.getByTestId('revision-row').first()).toBeVisible()
    await admin.goto(settingsPath)
    await changeSource(admin, 'DEFAULT')
    // Without further work on the path the offer stays hidden even with the provider online.
    expect(await openPlan(page)).toMatchObject({
      id: original.id,
      pathFinished: true,
      sparkBotCanHelp: false,
      progress: { status: 'COMPLETE' },
    })
    await expect(offer).toHaveCount(0)
    await admin.goto(path)
    await changeUnits(admin, [12], true)
    expect(await reload()).toMatchObject({
      id: original.id,
      aiAssisted: false,
      sparkBotCanHelp: true,
      pathFinished: false,
      progress: { status: 'COMPLETE', lessonsAdded: false },
    })
    const start = page.getByTestId('plan-complete').getByRole('button', { name: 'Set a new goal' })
    for (const button of [start, offer]) {
      await button.click()
      await expect(editor).toBeVisible()
      await expect(save).toBeEnabled()
      await page.keyboard.press('Escape')
      await expect(editor).toBeHidden()
    }
    expect(pointsAndLessons(owner)).toBe('50\t4')
    expect(usage()).toBe(0)

    await offer.click()
    await expect(save).toBeEnabled()
    await admin.goto(settingsPath)
    await changeSource(admin, 'OFF')
    const fallback = await rebuild()
    await expect(page.getByTestId('toast')).toContainText('SparkBot didn’t answer this time')
    expect(fallback).toMatchObject({
      aiAssisted: false,
      sparkBotCanHelp: false,
      goal: { reason: 'TRAVEL' },
      level: { placed: 'INTERMEDIATE' },
    })
    expect(fallback.id).not.toBe(original.id)
    await expect(offer).toHaveCount(0)
    expect(pointsAndLessons(owner)).toBe('50\t4')
    expect(usage()).toBe(0)
    await page.getByTestId('update-goal').click()
    await expect(editor).toBeVisible()
    await expect(save).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(editor).toBeHidden()
    await changeSource(admin, 'DEFAULT')
    expect(await reload()).toMatchObject({ id: fallback.id, sparkBotCanHelp: true, aiAssisted: false })
    await offer.click()
    await expect(save).toBeEnabled()
    const assisted = await rebuild()
    expect(assisted.id).not.toBe(fallback.id)
    expect(assisted).toMatchObject({
      aiAssisted: true,
      sparkBotCanHelp: false,
      goal: { reason: 'TRAVEL', summary: planSummary },
      level: { placed: 'INTERMEDIATE' },
    })
    expect(assisted.steps.filter((s) => s.kind === 'LEARN_UNIT').map((s) => s.unitNumber)).toEqual([12])
    await expect(offer).toHaveCount(0)
    await expect(page.getByTestId('plan-ai-note')).toContainText('SparkBot helped build this plan')
    expect(versions()).toEqual([
      '0\t0\tINTERMEDIATE\tTRAVEL',
      '0\t0\tINTERMEDIATE\tTRAVEL',
      '1\t1\tINTERMEDIATE\tTRAVEL',
    ])
    expect(pointsAndLessons(owner)).toBe('50\t4')
    await page.locator('.plan-road-learn a').click()
    await finishLesson(page)
    await signOut(page, student)
    await signIn(page, student)
    expect(await openPlan(page)).toMatchObject({ id: assisted.id, aiAssisted: true, progress: { percent: 25 } })
    expect(pointsAndLessons(owner)).toBe('60\t5')
    expect(usage()).toBe(1)
  } finally {
    if (!publishedUnits().includes(12)) {
      await admin.goto(path)
      await changeUnits(admin, [12], true)
    }
    await admin.goto(settingsPath)
    await expect(admin.getByTestId('ai-provider-LEARNING_PLAN')).toBeVisible()
    if (!(await defaultSource.isChecked())) await changeSource(admin, 'DEFAULT')
    await expect(defaultSource).toBeChecked()
    expect(publishedUnits()).toEqual(prior)
  }
})

test('a one-day draft can move to the last valid day, keep that deadline through two same-level retakes and move back to a short milestone', async ({
  page,
}) => {
  test.setTimeout(175_000)
  const learner = await registerStudent(page, 'Calendar Reader', 'live-calendar')
  const owner = studentId(learner.email)
  const { next, reason, why, goal, wish, result, date } = await buildOneDayDraft(page)
  await page.getByTestId('daily-goal-30').click()
  await expect(page.getByTestId('daily-goal-30')).toHaveAttribute('aria-pressed', 'true')
  checkOneDayDraft(owner, date)
  const before = Number(latestPlan(owner, 'id'))
  await page.reload()
  await expect(result).toBeVisible()
  const edit = page.getByTestId('setup-secondary')
  await edit.click()
  const dialog = page.getByTestId('edit-goal-dialog')
  await expect(dialog).toBeVisible()
  await expect(goal).toHaveValue(wish)
  await goal.fill('Do not keep this change')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await edit.click()
  await expect(goal).toHaveValue(wish)
  expect(Number(latestPlan(owner, 'id'))).toBe(before)
  await page.getByTestId('date-field').click()
  const earlier = page.getByTestId('calendar-earlier')
  if (await earlier.isEnabled()) await earlier.click()
  const limit = await pickLastDeadline(page)
  const save = page.getByTestId('save-rebuild')
  await save.click()
  await expect(dialog).toBeHidden()
  await expect(result).toBeVisible()
  expect(Number(latestPlan(owner, 'id'))).toBeGreaterThan(before)
  expect(latestPlan(owner, 'deadline')).toBe(limit)
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  expect(latestPlan(owner, 'deadline,active+0,confirmed+0')).toBe(limit + '\t1\t1')
  expect(activePlanCount(owner)).toBe(1)
  const original = latestPlan(owner, 'id,version,deadline')
  const stats = page.getByTestId('plan-stats')
  await expect(stats).toContainText('Self-selected level')
  let checkedAt = ''
  for (let pass = 0; pass < 2; pass++) {
    await page.locator('a[href="/student/progress/plan/level-check"]').click()
    const done = page.getByTestId('level-check-done')
    const apply = page.getByTestId('apply-placement')
    const saved = page.waitForResponse('**/students/plan/level-check')
    await skipUntil(page, apply.or(done))
    if (await apply.isVisible()) await apply.click()
    expect(await resultOf<RetakeResult>(saved)).toMatchObject({ level: 'NEW_TO_MANDARIN', changed: false })
    await expect(done).toContainText('Pre-HSK')
    await page.getByTestId('back-to-plan').click()
    await expect(stats).toContainText('Pre-HSK')
    await expect(stats).not.toContainText('Self-selected level')
    expect(latestPlan(owner, 'id,version,deadline')).toBe(original)
    expect(latestPlan(owner, 'level_checked_at IS NOT NULL,level_check_answered,active+0,confirmed+0')).toBe(
      '1\t3\t1\t1',
    )
    const now = latestPlan(owner, 'level_checked_at')
    expect(now).not.toBe(checkedAt)
    checkedAt = now
    expect(activePlanCount(owner)).toBe(1)
  }
  await signOut(page, learner)
  await signIn(page, learner, planPath)
  await expect(stats).toContainText('Pre-HSK')
  await expect(stats).not.toContainText('Self-selected level')
  expect(latestPlan(owner, 'id,version,deadline')).toBe(original)
  await page.getByTestId('update-goal').click()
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
  await page.keyboard.press('Escape')
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(drawer).toBeHidden()
  expect(latestPlan(owner, 'id,version,deadline')).toBe(original)
  await page.getByTestId('update-goal').click()
  await expect(goal).toHaveValue(wish)
  await page.getByTestId('date-none').click()
  const short = await pickDate(page, 2)
  const submitted = page.waitForResponse('**/students/plan/goal')
  await page.getByTestId('rebuild').click()
  expect(await resultOf<LearningPlan>(submitted)).toMatchObject({
    goal: { deadline: short, ownWords: wish },
    level: { placed: 'NEW_TO_MANDARIN', selfSelected: false },
  })
  await expect(drawer).toBeHidden()
  await checkMilestone(page)
  expect(latestPlan(owner, 'deadline,active+0,confirmed+0,milestone_week')).toBe(short + '\t1\t1\t1')
  expect(activePlanCount(owner)).toBe(1)
  expect(fixtureSql('SELECT COUNT(*) FROM points_transactions WHERE student_id=' + owner).trim()).toBe('0')
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByTestId('home-goal')).toContainText('first milestone')
  await page.getByTestId('home-continue').click()
  await finishLesson(page)
  expect(fixtureSql('SELECT total_points,daily_goal_xp FROM student_profiles WHERE id=' + owner).trim()).toBe('10\t30')
})

test('optional card text and the original award survive live HSK changes across every group and a replay after sign-in', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(135_000)
  const learner = otherDevice.page
  const account = await registerStudent(learner, 'Card Reader', 'card-detail')
  await postponeSetup(learner)
  const owner = studentId(account.email)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  await page.getByTestId('new-activity').click()
  const title = 'At the fruit market'
  await page.getByTestId('editor-title').fill(title)
  const cards = [
    ['苹果', '', 'apple', '我有一个苹果。', ''],
    ['梨', 'lí', 'pear', '', 'This pear is sweet.'],
    ['桃子', '', 'peach', '', ''],
  ] as const
  for (const [i, card] of cards.entries()) {
    if (i) await page.getByRole('button', { name: 'Add card' }).click()
    const fields = page.getByTestId('editor-item').nth(i).getByRole('textbox')
    for (const [field, text] of card.entries()) if (text) await fields.nth(field).fill(text)
  }
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/admin/practice-sets/flashcards'),
  )
  await page.getByTestId('editor-save').click()
  const set = await resultOf<AdminPracticeSetDetail>(created)
  expect(set.items[1]).toMatchObject({ example: null, exampleMeaning: cards[1][4] })
  await expect(page.getByTestId('set-editor')).toBeHidden()
  expect(set.hskLevel).toBe(1)
  const stored = () =>
    fixtureSql(`SELECT hanzi,COALESCE(pinyin,'-'),meaning,COALESCE(example,'-'),COALESCE(example_meaning,'-')
     FROM flashcard_items WHERE flashcard_id=${set.id} ORDER BY sort_order`)
      .trim()
      .split(/\r?\n/)
  const original = cards.map((row) => row.map((field) => field || '-').join('\t'))
  expect(stored()).toEqual(original)
  await page.reload()
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await page.getByTestId('library-search').fill(title)
  await expect(row).toContainText('Draft')
  await row.click()
  await page.getByTestId('set-edit').click()
  const level = page.getByTestId('set-editor').locator('select[id$="-level"]')
  await expect(level).toHaveValue('1')
  await expect(level.locator('option')).toHaveCount(6)
  await level.selectOption('6')
  await expect(page.getByRole('textbox', { name: 'What the example means, card 2' })).toHaveValue(cards[1][4])
  await page.getByTestId('editor-title').fill(title + ' today')
  await page.getByTestId('editor-save').click()
  await expect(page.getByTestId('set-details')).toContainText(title + ' today')
  await page.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  const state = () => fixtureSql(`SELECT hsk_level,content_status FROM flashcards WHERE id=${set.id}`).trim()
  expect(state()).toBe('6\tPUBLISHED')
  const award = () =>
    fixtureSql(`SELECT COUNT(*),SUM(points_delta) FROM points_transactions
     WHERE student_id=${owner} AND source_id=${set.id} AND source_type='PRACTICE_FLASHCARDS'`).trim()
  await sidebar(learner)
    .getByRole('link', { name: /^Practice/ })
    .click()
  const list = learner.getByRole('navigation', { name: 'Practice sets' })
  await list.getByRole('searchbox').fill(title)
  const group = list.locator('.practice-set-group')
  await expect(group).toContainText('HSK 6')
  const link = learner.getByTestId('set-' + set.id)
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'true')
  const face = learner.getByTestId('flashcard')
  const bookmark = await requiredAttribute(link, 'href')
  async function study() {
    const pending = learner.waitForResponse('**/students/practice/flashcards/sets/' + set.id + '/complete?*')
    for (const [word, pinyin, meaning, example, translation] of cards) {
      await expect(face).toContainText(word)
      await expect(face.locator('.practice-card-pinyin')).toHaveCount(pinyin ? 1 : 0)
      await learner.getByTestId('flip').click()
      await expect(face.locator('.practice-card-meaning')).toHaveText(meaning)
      const sentence = face.locator('.practice-card-example')
      if (example || translation) await expect(sentence).toHaveText(example || translation)
      else await expect(sentence).toHaveCount(0)
      await learner.getByTestId('rate-known').click()
    }
    await expect(learner.getByTestId('set-done')).toBeVisible()
    const result = await resultOf<PracticeResult>(pending)
    expect(result).toMatchObject({ itemCount: 3, correctCount: 3, allCorrect: true })
    return result.xp.xpEarned
  }
  const xp = await study()
  expect(xp).toBeGreaterThan(0)
  expect(award()).toBe('1\t' + xp)
  for (let hsk = 1; hsk <= 6; hsk++) {
    await row.click()
    await page.getByTestId('set-edit').click()
    await level.selectOption(String(hsk))
    await page.getByTestId('editor-save').click()
    const details = page.getByTestId('set-details')
    await expect(details).toContainText('HSK ' + hsk)
    await learner.reload()
    await expect(link).toContainText('Completed')
    await expect(group.filter({ has: link })).toContainText('HSK ' + hsk)
    expect(state()).toBe(hsk + '\tPUBLISHED')
    expect(award()).toBe('1\t' + xp)
    if (hsk < 6) {
      await page.keyboard.press('Escape')
      await expect(details).toBeHidden()
    }
  }
  await signOut(learner, account)
  await signIn(learner, account, bookmark)
  await expect(link).toContainText('Completed')
  expect(await study()).toBe(0)
  expect(award()).toBe('1\t' + xp)
  expect(stored()).toEqual(original)
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM practice_completions WHERE student_id=${owner} AND practice_type='FLASHCARDS' AND activity_id=${set.id} AND item_count=3 AND correct_count=3`,
    ).trim(),
  ).toBe('2')
  await page.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
  expect(state()).toBe('6\tARCHIVED')
  await learner.reload()
  await expect(learner.getByTestId('unavailable-set')).toBeVisible()
  expect(award()).toBe('1\t' + xp)
})

for (const assessed of [false, true]) {
  test(`a ${assessed ? 'tested Pre-HSK' : 'self-selected HSK 4+'} draft loses all its units before confirmation and resumes at the original level after republication`, async ({
    page,
    otherDevice,
  }) => {
    test.setTimeout(200_000)
    const admin = otherDevice.page
    await signIn(admin, E2E_ACCOUNTS.admin, settingsPath)
    const prior = publishedUnits()
    expect(prior).toEqual(expect.arrayContaining([1, 11, 12]))
    const level = assessed ? 'NEW_TO_MANDARIN' : 'INTERMEDIATE'
    const first = assessed ? 1 : 11
    try {
      await changeSource(admin, 'OFF')
      await admin.goto(path)
      const student = await registerStudent(page, 'Returning Student', assessed ? 'assessed-draft' : 'chosen-draft')
      const owner = studentId(student.email)
      const next = page.getByTestId('setup-primary')
      const result = page.getByTestId('plan-result')
      const known = page.getByTestId('plan-result-known')
      const learn = page.getByTestId('plan-result-learn')
      const state = () =>
        fixtureSql(`SELECT id,confirmed+0,active+0,placed_level,level_check_answered
        FROM learning_plans WHERE student_id=${owner}`).trim()
      await next.click()
      await page.locator('[data-value="EVERYDAY"]').click()
      await next.click()
      // The demo catalogue offers no optional class teaching this particular goal.
      await page.locator('[data-value="TELL_TIME"]').click()
      await next.click()
      await page.getByTestId('date-none').click()
      await next.click()
      await page.locator(assessed ? '[data-value="NOT_SURE"]' : '[data-value="INTERMEDIATE"]').click()
      await next.click()
      if (assessed) {
        const done = page.getByTestId('level-check-done')
        await skipUntil(page, done)
        await expect(done).toContainText('Pre-HSK')
        await next.click()
      }
      const built = page.waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/students/plan'),
      )
      await next.click()
      const draft = await resultOf<LearningPlan>(built)
      await expect(result).toBeVisible()
      expect(draft).toMatchObject({
        aiAssisted: false,
        level: { placed: level, selfSelected: !assessed, knownSkills: [] },
      })
      const units = (plan: LearningPlan) => plan.steps.filter((step) => step.kind === 'LEARN_UNIT')
      expect(units(draft)[0]?.unitNumber).toBe(first)
      await expect(learn).toBeVisible()
      if (assessed) await expect(known).toBeVisible()
      else await expect(page.getByTestId('plan-result-skipped')).toBeVisible()
      const expected = (started: number) => [draft.id, started, started, level, assessed ? 3 : 0].join('\t')
      expect(state()).toBe(expected(0))

      await changeUnits(admin, [...prior].reverse(), false)
      expect(publishedUnits()).toEqual([])
      const reopened = page.waitForResponse('**/students/plan?includeDraft=true')
      await page.reload()
      const waiting = await resultOf<LearningPlan>(reopened)
      expect(waiting).toMatchObject({ id: draft.id, progress: { status: 'NO_LESSONS', percent: 0 } })
      expect(units(waiting).map((s) => s.status)).toEqual(units(draft).map(() => 'UNAVAILABLE'))
      await expect(result).toBeVisible()
      await expect(known).toHaveCount(0)
      if (assessed) {
        // Skills from the test remain, but there is no unit title to recommend.
        await expect(learn).toBeVisible()
        await expect(page.getByTestId('plan-result-skipped')).toHaveCount(0)
      } else {
        await expect(learn).toHaveCount(0)
        await expect(page.getByTestId('plan-result-skipped')).toBeVisible()
      }
      await next.click()
      await expect(page.getByTestId('plan-path')).toBeVisible()
      await expect(page.locator('.plan-road-learn')).toHaveCount(0)
      expect(state()).toBe(expected(0))
      const saving = page.waitForResponse('**/students/plan/confirm?*')
      await page.getByRole('button', { name: 'Start my path' }).click()
      expect(await resultOf<LearningPlan>(saving)).toMatchObject({ id: draft.id, progress: { status: 'NO_LESSONS' } })
      await expect(page.getByTestId('home-next')).toContainText('The path is being prepared')
      expect(state()).toBe(expected(1))
      expect((await openPlan(page)).id).toBe(draft.id)
      await page.getByTestId('no-plan-lessons').getByRole('link').click()
      await expect(page.getByTestId('flashcards-player')).toBeVisible()
      expect(pointsAndLessons(owner)).toBe('0\t0')

      await changeUnits(admin, prior, true)
      await signOut(page, student)
      await signIn(page, student)
      await expect(page.getByTestId('home-continue')).toContainText('Start Unit ' + first)
      const restored = await openPlan(page)
      expect(restored.id).toBe(draft.id)
      expect(units(restored).map((step) => step.unitNumber)).toEqual(units(draft).map((step) => step.unitNumber))
      await expect(page.getByTestId('no-plan-lessons')).toHaveCount(0)
      await page.locator('.plan-road-learn a').click()
      await finishLesson(page)
      expect(pointsAndLessons(owner)).toBe('10\t1')
      expect(state()).toBe(expected(1))
    } finally {
      const current = publishedUnits()
      const missing = prior.filter((n) => !current.includes(n))
      if (missing.length) {
        await admin.goto(path)
        await changeUnits(admin, missing, true)
      }
      await admin.goto(settingsPath)
      await changeSource(admin, 'DEFAULT')
      expect(publishedUnits()).toEqual(prior)
    }
  })
}

test('a failed goal read leaves flashcards usable and switching to typing restores the meter and the first award', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Daily Reader', 'practice-retry')
  const owner = studentId(learner.email)
  await postponeSetup(page)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const title = 'Tea at the station'
  await admin.locator('#library-type').selectOption('TYPING')
  await admin.getByTestId('new-activity').click()
  await admin.getByTestId('editor-type').selectOption('TYPING')
  await admin.getByTestId('editor-title').fill(title)
  const fields = admin.getByTestId('editor-item').first().getByRole('textbox')
  for (const [i, value] of ['茶', 'chá', 'tea', '查 差 察 插 叉 刹 岔 搽 碴'].entries()) await fields.nth(i).fill(value)
  const created = admin.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/admin/practice-sets/typing'),
  )
  await admin.getByTestId('editor-save').click()
  const set = await resultOf<AdminPracticeSetDetail>(created)
  expect(set.xpReward).toBeGreaterThan(0)
  await admin.getByTestId('set-publish').click()
  await expect(admin.locator('tr[data-set-key="TYPING:' + set.id + '"]')).toContainText('Published')

  const goal = Number(fixtureSql('SELECT daily_goal_xp FROM student_profiles WHERE id=' + owner))
  const ledger = () =>
    fixtureSql(`SELECT total_points,
      (SELECT COUNT(*) FROM practice_completions WHERE student_id=${owner} AND activity_id=${set.id}
        AND practice_type='TYPING' AND item_count=1 AND correct_count=1),
      (SELECT COUNT(*) FROM points_transactions WHERE student_id=${owner} AND source_type='PRACTICE_TYPING'
        AND source_id=${set.id} AND points_delta=${set.xpReward})
      FROM student_profiles WHERE id=${owner}`).trim()
  const today = '**/api/v1/students/today'
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, today)
  const interrupted = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/students/today'))
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await interrupted
  const error = page.locator('.practice-goal-line').getByRole('alert')
  const meter = page.getByTestId('daily-goal')
  await expect(error.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(meter).toHaveCount(0)
  await page.getByTestId('flip').click()
  await expect(page.locator('.practice-card-meaning')).toBeVisible()
  await page.getByTestId('flip-back').click()
  await expect(error).toBeVisible()
  const retry = page.waitForResponse(today)
  await page.getByTestId('type-typing').click()
  expect(await resultOf<TodaySummary>(retry)).toMatchObject({ todayXp: 0, dailyGoalXp: goal })
  await expect(error).toHaveCount(0)
  await expect(meter).toContainText('0 / ' + goal + ' XP')
  await page.getByRole('navigation', { name: 'Practice sets' }).getByRole('searchbox').fill(title)
  const link = page.getByTestId('set-' + set.id)
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'true')
  const endpoint = '**/students/practice/typing/sets/' + set.id
  const lookup = page.waitForResponse(endpoint + '/candidates?*')
  await page.getByTestId('typing-input').fill('cha')
  expect((await resultOf<{ words: string[] }>(lookup)).words).toHaveLength(10)
  const choices = page.getByTestId('candidates')
  await expect(choices.locator('.practice-candidate-key')).toHaveCount(9)
  const tenth = page.getByTestId('candidate-9')
  await expect(tenth.locator('.practice-candidate-key')).toHaveCount(0)
  await tenth.click()
  await expect(tenth).toHaveAttribute('aria-pressed', 'true')
  const answer = choices.getByRole('button', { name: '茶', exact: true })
  await answer.click()
  await expect(answer).toHaveAttribute('aria-pressed', 'true')
  expect(ledger()).toBe('0\t0\t0')
  await page.getByTestId('answer-sure').click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  const completed = page.waitForResponse(endpoint + '/complete?*')
  await page.getByTestId('continue').click()
  const result = await resultOf<PracticeResult>(completed)
  expect(result).toMatchObject({ correctCount: 1, allCorrect: true, xp: { xpEarned: set.xpReward, dailyGoalXp: goal } })
  const total = set.xpReward + result.xp.bonusXp
  const score = total + ' / ' + goal + ' XP'
  await expect(page.getByTestId('set-done')).toBeVisible()
  await expect(meter).toContainText(score)
  expect(ledger()).toBe(total + '\t1\t1')
  await page.reload()
  await expect(meter).toContainText(score)
  await expect(link).toContainText('Completed')
  expect(ledger()).toBe(total + '\t1\t1')
})
