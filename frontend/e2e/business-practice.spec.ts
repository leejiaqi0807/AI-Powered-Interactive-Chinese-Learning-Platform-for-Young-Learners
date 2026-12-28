import type { Page } from '@playwright/test'

import type { AdminPracticeSetDetail, LessonResult, PracticeResult } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { buildPlanPreview, skipUntil } from './studentSupport'
import {
  CONNECTION_RESET,
  expect,
  postponeSetup,
  registerStudent,
  requireFixture,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

async function learnerAtHome(page: Page, label: string) {
  const user = await registerStudent(page, 'Practice ' + label, label)
  await postponeSetup(page)
  const id = studentId(user.email)
  return { user, id }
}

async function drawHorizontal(page: Page, second: boolean, height: number) {
  const pad = page.locator('canvas.tracing-pad-canvas')
  await pad.scrollIntoViewIfNeeded()
  const box = requireFixture(await pad.boundingBox(), 'tracing pad')
  const start = box.x + box.width * (second ? 0.59 : 0.09)
  const y = box.y + box.height * height
  await page.mouse.move(start, y)
  await page.mouse.down()
  await page.mouse.move(start + 0.3 * box.width, y, { steps: 8 })
  await page.mouse.up()
}

test('an authored two-character tracing set validates every stroke, recovers a failed finish and shows one learner after replay', async ({
  page,
  expectedConsoleErrors,
}) => {
  const title = 'Numbers by hand ' + Date.now()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  await page.locator('#library-type').selectOption('TRACING')
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-type').selectOption('TRACING')
  const form = page.getByTestId('set-editor')
  const save = page.getByTestId('editor-save')
  const name = page.getByTestId('editor-title')
  await name.fill('  ')
  await save.click()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await name.fill(title)
  const chars = form.locator('input[id$="-chars"]')
  const count = form.locator('input[id$="-strokes"]')
  const strokes = page.getByTestId('editor-character-strokes')
  await save.click()
  await expect(chars).toHaveAttribute('aria-invalid', 'true')
  await chars.fill('一'.repeat(11))
  await expect(save).toBeDisabled()
  await chars.fill('一二')
  await expect(strokes).toHaveCount(2)
  await count.fill('1')
  await count.press('Tab')
  await expect(count).toHaveAttribute('aria-invalid', 'true')
  await count.fill('3')
  await strokes.first().fill('1')
  await strokes.last().fill('1')
  await strokes.last().press('Tab')
  await expect(strokes.first()).toHaveAttribute('aria-invalid', 'true')
  await expect(save).toBeDisabled()
  await strokes.last().fill('2')
  await form.locator('input[id$="-tpinyin"]').fill('yī èr')
  await form.locator('input[id$="-tmeaning"]').fill('one, two')
  await form.locator('select[id$="-level"]').selectOption('2')
  await page.getByTestId('editor-faint').selectOption({ index: 1 })
  await page.getByTestId('editor-faint').selectOption({ index: 0 })
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/admin/practice-sets/tracing'),
  )
  await save.click()
  const set = await resultOf<AdminPracticeSetDetail>(created)
  expect(set).toMatchObject({
    title,
    status: 'DRAFT',
    xpReward: 15,
    hskLevel: 2,
    strokeCount: 3,
    characterStrokes: [1, 2],
  })
  const details = page.getByTestId('set-details')
  await expect(details).toContainText(title)
  await page.getByTestId('set-publish').click()
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await expect(row).toContainText('Published')
  await signOut(page, E2E_ACCOUNTS.admin)
  const { user, id } = await learnerAtHome(page, 'strokes')
  await page.goto('/student/practice/tracing')
  const group = page.locator('.practice-set-group').filter({ hasText: title }).getByRole('button')
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('set-' + set.id).click()
  await expect(page.locator('.practice-stage h2').first()).toContainText(title)
  const done = page.getByTestId('tracing-done')
  const endpoint = '**/api/v1/students/practice/tracing/sets/' + set.id + '/complete?*'
  for (const first of [true, false]) {
    await expect(done).toBeDisabled()
    await drawHorizontal(page, false, 0.5)
    await expect(page.getByTestId('stroke-count')).toContainText('Character 2 of 2')
    await drawHorizontal(page, true, 0.3)
    await expect(done).toBeDisabled()
    await drawHorizontal(page, true, 0.7)
    if (first) {
      expectedConsoleErrors.push(CONNECTION_RESET)
      await resetNextRequest(page, endpoint)
      await done.click()
      await expect(page.locator('.practice-trace').locator('..').getByRole('alert')).toBeVisible()
      await expect(done).toBeEnabled()
      expect(Number(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${id}`))).toBe(0)
    }
    const response = page.waitForResponse(endpoint)
    await done.click()
    expect(await resultOf<PracticeResult>(response)).toMatchObject({
      type: 'TRACING',
      xp: { xpEarned: first ? 15 : 0, bonusXp: 0 },
    })
    await expect(page.getByTestId('set-done')).toContainText(first ? '+15 XP' : 'You earned this set’s XP before.')
    await page.reload()
    await expect(page.getByTestId('set-' + set.id)).toContainText('Completed')
  }
  expect(
    fixtureSql(
      `SELECT COUNT(*), SUM(points_delta) FROM points_transactions WHERE student_id=${id} AND source_type='PRACTICE_TRACING' AND source_id=${set.id}`,
    ).trim(),
  ).toBe('1\t15')
  await signOut(page, user)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  await page.getByTestId('library-search').fill(title)
  await row.getByRole('button').click()
  await expect(details).toContainText('1 learner')
  await page.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
  await row.getByTestId('library-restore').click()
  await expect(row).toContainText('Draft')
  await row.getByRole('button').click()
  await page.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
})

/** Move only this test learner's earned history back, leaving the browser to earn the next day's points. */
function advanceGoalDay(id: number, days: 1 | 2) {
  fixtureSql(`START TRANSACTION;
    UPDATE points_transactions SET source_id=source_id-${days}
      WHERE student_id=${id} AND source_type='DAILY_GOAL' ORDER BY source_id;
    UPDATE points_transactions SET created_at=created_at-INTERVAL ${days} DAY,updated_at=updated_at-INTERVAL ${days} DAY WHERE student_id=${id};
    UPDATE daily_streaks SET last_learning_date=last_learning_date-INTERVAL ${days} DAY WHERE student_id=${id};
    UPDATE student_badges SET awarded_at=awarded_at-INTERVAL ${days} DAY WHERE student_id=${id};
    UPDATE learning_mistakes SET last_wrong_at=last_wrong_at-INTERVAL ${days} DAY WHERE student_id=${id};
    UPDATE learn_lesson_completions SET first_completed_at=first_completed_at-INTERVAL ${days} DAY,
      last_completed_at=last_completed_at-INTERVAL ${days} DAY WHERE student_id=${id};
    COMMIT;`)
}

async function saveGoal(page: Page, value: number) {
  await page.getByTestId('account-goal-' + value).click()
  await saveAndWait(page.getByTestId('account-save'))
  await page.reload()
  await expect(page.getByTestId('account-goal-' + value)).toHaveAttribute('aria-pressed', 'true')
}

test('ten days of earned goals survive changing targets, and a missed day resets the streak but keeps its record', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const { user, id } = await learnerAtHome(page, 'goal-history')
  const streak = () => fixtureSql(`SELECT current_streak,best_streak FROM daily_streaks WHERE student_id=${id}`).trim()
  const rewards = () =>
    fixtureSql(
      `SELECT COUNT(*),SUM(points_delta) FROM points_transactions WHERE student_id=${id} AND source_type='DAILY_GOAL'`,
    ).trim()
  const badgeKeys = () =>
    fixtureSql(
      `SELECT b.name FROM student_badges a JOIN badges b ON b.id=a.badge_id WHERE a.student_id=${id} ORDER BY b.id`,
    )
      .trim()
      .split(/\r?\n/)
  let total = 0
  for (let day = 1; day <= 11; day++) {
    await test.step('Learning day ' + day, async () => {
      if (day > 1) advanceGoalDay(id, day === 11 ? 2 : 1)
      if (day === 11) {
        await page.goto('/student/progress')
        await expect(page.getByRole('region', { name: '0 day streak' })).toContainText('Best: 10 days')
      }
      await page.goto('/student/home')
      await page.getByTestId('home-next').getByRole('link').first().click()
      await expect(page).toHaveURL(/\/student\/learn\/lessons\/\d+$/)
      const stop = Number(page.url().split('/').pop())
      const earned = Number(
        fixtureSql(`SELECT xp_reward FROM learn_lessons WHERE id=${stop} AND lesson_kind IN ('LESSON','REVIEW')`),
      )
      expect(earned).toBeGreaterThanOrEqual(10)
      const complete = page.waitForResponse('**/api/v1/students/learn/lessons/' + stop + '/complete*')
      await skipUntil(page, page.getByTestId('say-done'))
      await page.getByTestId('say-done').click()
      const saved = await resultOf<LessonResult>(complete)
      expect(saved).toMatchObject({ passed: true, accuracy: 0, xp: { xpEarned: earned, bonusXp: day === 1 ? 0 : 5 } })
      await expect(page.getByRole('definition')).toContainText(['+' + (earned + saved.xp.bonusXp), '0%'])
      await page.getByTestId('lesson-continue').click()
      if (saved.xp.rankUp) await page.getByRole('button', { name: 'Keep going' }).click()
      await expect(page).toHaveURL('/student/learn')
      if (day === 1) {
        await page.goto('/student/account')
        await expect(page.getByTestId('account-goal-20')).toHaveAttribute('aria-pressed', 'true')
        for (const value of [10, 30, 20, 10]) {
          await saveGoal(page, value)
          expect(streak()).toBe('1\t1')
          expect(rewards()).toBe('1\t5')
          expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${id}`).trim()).toBe('15')
        }
      }
      total += earned + 5
      expect(rewards()).toBe(day + '\t' + day * 5)
      expect(streak()).toBe(day === 11 ? '1\t10' : day + '\t' + day)
      expect(Number(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${id}`))).toBe(total)
      const badges = badgeKeys()
      expect(badges.includes('Streak Explorer')).toBe(day >= 3)
      expect(badges.includes('10-day Streak')).toBe(day >= 10)
      expect(badges.includes('First Steps')).toBe(true)
      expect(badges.includes('XP Starter')).toBe(total >= 50)
      expect(badges.includes('Lesson Finisher')).toBe(day >= 5)
      expect(badges.includes('Unit Champion')).toBe(day >= 7)
      expect(new Set(badges).size).toBe(badges.length)
      if (day === 10) {
        await page.goto('/student/progress')
        await expect(page.getByRole('region', { name: '10 day streak' })).toContainText('Best: 10 days')
        await expect(page.getByRole('button', { name: /^10-day Streak .*Earned$/ })).toBeVisible()
      }
    })
  }
  await page.goto('/student/notifications')
  const rank = page.getByTestId('notification-item').filter({ hasText: /Rank 2/ })
  await expect(rank).toHaveCount(1)
  await rank.getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/progress')
  await expect(page.getByRole('region', { name: 'Your rank' })).toContainText('Explorer')
  await expect(page.getByRole('progressbar', { name: 'Progress to the next rank' })).toHaveAttribute(
    'aria-valuenow',
    String(total % 100),
  )
  await signOut(page, user)
  await signIn(page, user, '/student/progress')
  await expect(page.getByRole('region', { name: '1 day streak' })).toContainText('Best: 10 days')
  await expect(page.getByRole('button', { name: /^10-day Streak .*Earned$/ })).toBeVisible()
})

const numberWords = ['三', '八', '十二', '五十', '九十九']

function chooseWord(page: Page, word: string) {
  return page.getByRole('button', { name: new RegExp('^' + word + '( |$)') }).click()
}
async function openNumbers(page: Page) {
  const group = page.locator('.practice-set-group').filter({ hasText: 'Numbers You Hear' }).getByRole('button')
  if ((await group.getAttribute('aria-expanded')) === 'false') await group.click()
  await page
    .getByRole('navigation', { name: 'Practice sets' })
    .getByRole('link', { name: /^Numbers You Hear/ })
    .click()
  await expect(page.getByTestId('set-2')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('button', { name: /^三( |$)/ })).toBeVisible()
}

test('when audio cannot play, a skip has no answer record, while wrong ratings drive progress and revision order', async ({
  page,
  expectedConsoleErrors,
}) => {
  const speech = await useLocalSpeech(page, 'fail-first')
  const { id } = await learnerAtHome(page, 'listens')
  await page.goto('/student/practice/listening')
  await openNumbers(page)
  await page.locator('.learn-listen-play').click()
  await expect(page.getByTestId('audio-retry')).toBeVisible()
  expect(speech).toEqual(['三'])
  await page.getByTestId('skip').click()
  await expect(page.getByTestId('check-bar')).toContainText('三')
  function totals() {
    return fixtureSql(
      `SELECT (SELECT COUNT(*) FROM practice_answers WHERE student_id=${id}), (SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${id} AND cleared_at IS NULL)`,
    ).trim()
  }
  expect(totals()).toBe('0\t0')
  await page.getByTestId('continue').click()
  for (const [index, word] of ['六', '二十', '五十', '九十九'].entries()) {
    await chooseWord(page, word)
    const rate = page.getByTestId(index === 0 ? 'answer-guess' : 'answer-sure')
    if (index === 0) {
      expectedConsoleErrors.push(CONNECTION_RESET)
      await resetNextRequest(page, /\/sets\/\d+\/check(?:\?|$)/)
      await rate.click()
      await expect(page.getByTestId('listening-player').getByRole('alert')).toBeVisible()
      expect(totals()).toBe('0\t0')
    }
    await rate.click()
    await expect(page.getByTestId('check-bar')).toContainText(['八', '十二', 'Correct!', 'Correct!'][index]!)
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('practice-counter')).toHaveText('4 of 5 answered')
  await expect(page.getByTestId('set-done')).toContainText('2 of 5 right')
  await expect(page.getByTestId('daily-goal')).toContainText('0 / 20 XP')
  expect(totals()).toBe('4\t2')
  await page.goto('/student/progress')
  for (const tag of ['Sure and right 2', 'Guessed wrong 1', 'Sure but wrong 1']) {
    await expect(page.getByText(tag, { exact: true })).toBeVisible()
  }
  await page.goto('/student/practice/revision')
  const rows = page.getByTestId('revision-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('十二')
  await expect(rows.nth(1)).toContainText('八')
  await page.getByTestId('start-review').click()
  for (const word of ['十二', '八']) {
    await chooseWord(page, word)
    await page.getByTestId('check').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('review-complete')).toContainText('10 / 20 XP today')
  await page.getByTestId('review-done').click()
  await expect(page).toHaveURL(/\/practice\/revision/)
  await expect(rows).toHaveCount(0)
  expect(totals()).toBe('4\t0')
  await page.getByTestId('type-listening').click()
  await openNumbers(page)
  const numbers = page.url()
  for (const word of numberWords) {
    await chooseWord(page, word)
    await page.getByTestId('answer-sure').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('set-done')).toContainText('5 of 5 correct')
  await expect(page.getByTestId('daily-goal')).toContainText('30 / 20 XP')
  expect(totals()).toBe('9\t0')
  const next = page.getByTestId('next-set')
  const target = requireFixture(await next.getAttribute('href'), 'next set')
  await next.click()
  await expect(page).toHaveURL(target)
  await expect(page.getByTestId('listening-player')).toBeVisible()
  expect(page.url()).not.toBe(numbers)
})

async function waitForOffer(page: Page, seconds: number) {
  const start = Date.now()
  const show = page.getByTestId('hint-show')
  await expect(show).toBeHidden()
  await expect(show).toBeVisible({ timeout: (seconds + 8) * 1000 })
  expect(Date.now() - start).toBeGreaterThan((seconds - 1) * 1000)
  return show
}

function hintCount(id: number) {
  return Number(fixtureSql(`SELECT COUNT(DISTINCT item_ref) FROM served_hints WHERE student_id=${id}`))
}
test('an automatic hint recovers a failed load, changes confidence, and its report returns from the administrator', async ({
  page,
  expectedConsoleErrors,
}) => {
  const { id, user } = await learnerAtHome(page, 'autohint')
  await page.goto('/student/practice/listening')
  await openNumbers(page)
  await expect(page.getByTestId('listening-player')).toBeVisible()
  const show = await waitForOffer(page, 15)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/sets\/\d+\/hint(?:\?|$)/)
  await show.click()
  await expect(page.getByTestId('hint-failed')).toBeVisible()
  expect(hintCount(id)).toBe(0)
  await show.click()
  await expect(page.getByTestId('hint-card')).toBeVisible()
  await expect(page.getByTestId('hint-failed')).toBeHidden()
  expect(hintCount(id)).toBe(1)
  await page.getByTestId('hint-report').click()
  const report = page.getByTestId('hint-report-dialog')
  const note = 'Explain the sound of three using tones.'
  const reply = 'Thanks for flagging this. Listen for a level first tone.'
  await report.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await report.getByRole('textbox').fill(note)
  await page.getByTestId('hint-report-send').click()
  await expect(page.getByTestId('hint-report')).toBeDisabled()
  const owner = `student_user_id=(SELECT user_id FROM student_profiles WHERE id=${id}) AND feature_key='HINT'`
  expect(
    Number(
      fixtureSql(
        `SELECT COUNT(*) FROM ai_response_reports WHERE ${owner} AND reason_category='UNCLEAR_EXPLANATION' AND description='${note}' AND LENGTH(item_ref)>0 AND LENGTH(ai_response_snapshot)>0 AND LENGTH(prompt_snapshot)>0`,
      ),
    ),
  ).toBe(1)
  for (const [index, word] of [...numberWords, '三'].entries()) {
    if (index === numberWords.length) await expect(page.getByTestId('once-more')).toBeVisible()
    await chooseWord(page, word)
    if (index === 0) await expect(page.getByTestId('answer-sure')).toBeDisabled()
    await page.getByTestId(index === 0 ? 'answer-guess' : 'answer-sure').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct')
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('set-done')).toContainText('5 of 5 correct')
  expect(
    Number(
      fixtureSql(
        `SELECT COUNT(*) FROM practice_answers WHERE student_id=${id} AND hint_used AND confidence='GUESS' AND correct`,
      ),
    ),
  ).toBe(1)
  await page.goto('/student/progress')
  await expect(page.getByText('1 used', { exact: true })).toBeVisible()
  await expect(page.getByText(/Most in Listening/i)).toBeVisible()
  await page.getByRole('link', { name: 'Hint settings' }).click()
  const off = page.getByTestId('hint-mode-off')
  await expect(page.getByTestId('hint-mode-automatic')).toHaveAttribute('aria-pressed', 'true')
  await resetNextRequest(page, '**/students/hint-settings')
  await off.click()
  await expect(page.getByTestId('account-hints').getByRole('alert')).toBeVisible()
  await expect(page.getByTestId('hint-mode-automatic')).toHaveAttribute('aria-pressed', 'true')
  await off.click()
  await expect(off).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(off).toHaveAttribute('aria-pressed', 'true')
  await signOut(page, user)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
  const detail = page.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(note)
  await detail.getByRole('textbox').fill(reply)
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(detail).toContainText(reply)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, user, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: /admin replied/i })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ai-my-reports')).toContainText(reply)
  await page.clock.install()
  await page.goto('/student/practice/listening')
  await openNumbers(page)
  await expect(page.getByTestId('listening-player')).toBeVisible()
  await expect(show).toHaveCount(0)
  await page.clock.fastForward(60_000)
  await expect(show).toHaveCount(0)
  expect(hintCount(id)).toBe(1)
})

for (const [level, choice, delay, limit] of [
  [2, 'BEGINNER_2', 30, 3],
  [3, 'ELEMENTARY', 45, 1],
  [4, 'INTERMEDIATE', 45, 1],
] as const) {
  test(`HSK ${level} placement follows the active plan hint tier and the set budget stops at ${limit}`, async ({
    page,
  }) => {
    test.setTimeout(125_000)
    const user = await registerStudent(page, 'Listening learner', 'hinttier' + level)
    const id = studentId(user.email)
    const next = await buildPlanPreview(page, 'TRAVEL', choice)
    await expect(page.locator('.plan-result-level')).toContainText('HSK ' + level)
    await next.click()
    await page.getByRole('button', { name: 'Start my path' }).click()
    await expect(page.getByTestId('home-next')).toBeVisible()
    await page.goto('/student/account')
    await expect(page.getByTestId('hint-rule')).toContainText(delay + ' seconds')
    if (level !== 4) {
      // HSK 4 and HSK 3 use the same delay.
      await page.goto('/student/practice/listening')
      await openNumbers(page)
      await expect(page.getByTestId('listening-player')).toBeVisible()
      await waitForOffer(page, delay)
      expect(hintCount(id)).toBe(0)
      await page.goto('/student/account')
    }
    const onRequest = page.getByTestId('hint-mode-on-request')
    await onRequest.click()
    await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
    await page.goto('/student/practice/listening')
    await openNumbers(page)
    for (const [index, word] of [...numberWords, ...numberWords.slice(0, limit)].entries()) {
      const hinted = index < limit
      const show = page.getByTestId('hint-show')
      await expect(page.getByRole('button', { name: new RegExp('^' + word + '( |$)') })).toBeVisible()
      if (hinted) {
        await show.click()
        await expect(page.getByTestId('hint-card')).toBeVisible()
        await expect(show).toHaveCount(0)
      } else if (index < numberWords.length) {
        await expect(show).toHaveCount(0)
      } else {
        await expect(page.getByTestId('once-more')).toBeVisible()
      }
      await chooseWord(page, word)
      if (hinted) await expect(page.getByTestId('answer-sure')).toBeDisabled()
      await page.getByTestId(hinted ? 'answer-guess' : 'answer-sure').click()
      await expect(page.getByTestId('check-bar')).toContainText('Correct')
      await page.getByTestId('continue').click()
    }
    await expect(page.getByTestId('set-done')).toContainText('5 of 5 correct')
    expect(hintCount(id)).toBe(limit)
    await page.goto('/student/progress')
    await expect(page.getByText(limit + ' used', { exact: true })).toBeVisible()
    await expect(page.getByText(/Most in Listening/i)).toBeVisible()
  })
}

test('a signed-in learner gets new hint rules on the next account visit and the next set', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  const { id } = await learnerAtHome(page, 'revised-rule')
  const account = page.getByTestId('topbar-account')
  const rule = page.getByTestId('hint-rule')
  await account.click()
  await expect(rule).toContainText('15 seconds')
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByTestId('home-next')).toBeVisible()

  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/ai/settings')
  const fields = admin.getByTestId('hint-rule-HSK1').getByRole('combobox')
  const delay = fields.first()
  const limit = fields.last()
  const initial = [await delay.inputValue(), await limit.inputValue()] as const
  async function setRule(seconds: string, count: string) {
    await delay.selectOption(seconds)
    await limit.selectOption(count)
    await saveAndWait(admin.getByTestId('save-hint-rules'))
    await admin.reload()
    await expect(delay).toHaveValue(seconds)
    await expect(limit).toHaveValue(count)
  }
  try {
    // Check every suggested delay and budget. No reload, storage event or fresh sign-in on the learner's device.
    for (const [offset, seconds] of [20, 30, 45, 60, 90, 120, 15, 30, 20].entries()) {
      const count = offset + 2
      await setRule(String(seconds), String(count))
      await account.click()
      await expect(rule).toContainText(seconds + ' seconds')
      await expect(rule).toContainText('Up to ' + count + ' hints per set.')
      if (count !== 10) {
        await sidebar(page).getByRole('link', { name: 'Home' }).click()
        await expect(page.getByTestId('home-next')).toBeVisible()
      }
    }
    await setRule('10', '1')
    await sidebar(page)
      .getByRole('link', { name: /^Practice/ })
      .click()
    await page.getByRole('navigation', { name: 'Practice activities' }).getByRole('link', { name: 'Listening' }).click()
    await openNumbers(page)
    const show = await waitForOffer(page, 10)
    await show.click()
    await expect(page.getByTestId('hint-card')).toBeVisible()
    for (const [i, word] of [...numberWords, '三'].entries()) {
      if (i === numberWords.length) await expect(page.getByTestId('once-more')).toBeVisible()
      await chooseWord(page, word)
      if (!i) await expect(page.getByTestId('answer-sure')).toBeDisabled()
      await page.getByTestId(i ? 'answer-sure' : 'answer-guess').click()
      await expect(page.getByTestId('check-bar')).toContainText('Correct')
      await page.getByTestId('continue').click()
    }
    await expect(page.getByTestId('set-done')).toContainText('5 of 5 correct')
    expect(hintCount(id)).toBe(1)
    await account.click()
    await expect(rule).toContainText('10 seconds')
    await expect(rule).toContainText('Up to 1 hint per set.')
  } finally {
    await setRule(...initial)
  }
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  await account.click()
  await expect(rule).toContainText('15 seconds')
  await expect(rule).not.toContainText('per set')
})
