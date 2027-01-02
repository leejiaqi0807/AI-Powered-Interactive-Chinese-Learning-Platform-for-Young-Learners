import type { LessonResult, RevisionResult } from '../src/types/learn'
import type { LearningPlan } from '../src/types/plan'
import { fixtureSql, studentId } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { answerLesson, buildPlanPreview } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  deliverTwice,
  expect,
  postponeSetup,
  registerStudent,
  resultOf,
  sidebar,
  test,
} from './support'

for (const action of ['cancel', 'rebuild'] as const) {
  test(`an edited setup goal meets a replacement draft and keeps its level, reason, time and focus on ${action}`, async ({
    page,
    context,
    expectedConsoleErrors,
  }) => {
    const learner = await registerStudent(page, 'Plan Reader', 'setup-edit-' + action)
    const owner = studentId(learner.email)
    const rows = () =>
      fixtureSql(
        `SELECT plan_reason,plan_pace,focus_skills,placed_level,goal_text,active+0,confirmed+0
         FROM learning_plans WHERE student_id=${owner}`,
      ).trim()
    const other = await context.newPage()
    await other.goto('/student/setup')
    const build = other.getByTestId('setup-primary')
    await expect(build).toBeVisible()
    const next = await buildPlanPreview(page)
    await page.getByTestId('setup-secondary').click()
    const editor = page.getByTestId('edit-goal-dialog')
    const words = 'Read a campus map'
    await editor.locator('textarea').fill(words)

    // The second tab builds a different path. The first tab only edits goals and the date.
    await build.click()
    await other.locator('[data-value="STUDY"]').click()
    await build.click()
    await build.click()
    await other.getByTestId('date-none').click()
    await other.locator('[data-value="MINUTES_30_TO_60"]').click()
    await build.click()
    await other.locator('[data-value="BEGINNER_2"]').click()
    await build.click()
    await other.locator('[data-value="READING"]').click()
    await build.click()
    await expect(other.getByTestId('plan-result')).toContainText('30–60 min a day')
    const saved = 'STUDY\tMINUTES_30_TO_60\tREADING\tBEGINNER_2\t'
    expect(rows()).toBe(saved + 'NULL\t0\t0')
    await page.bringToFront()
    expectedConsoleErrors.push(CONFLICT)
    const save = page.getByTestId('save-rebuild')
    await save.click()
    await expect(page.getByRole('alert')).toContainText('Your learning plan changed')
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(editor.getByTestId('setup-goal-conflict')).toContainText('Study or exchange')
    await expect(editor.locator('textarea')).toHaveValue(words)
    expect(rows()).toBe(saved + 'NULL\t0\t0')

    if (action === 'cancel') {
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
    } else {
      const response = page.waitForResponse('**/students/plan/goal')
      await save.click()
      const rebuilt = await resultOf<LearningPlan>(response)
      expect(rebuilt.goal).toMatchObject({ reason: 'STUDY', ownWords: words, focus: ['READING'] })
      expect(rebuilt.pace.key).toBe('MINUTES_30_TO_60')
    }
    await expect(editor).toBeHidden()
    await page.reload()
    const result = page.getByTestId('plan-result')
    await expect(result).toContainText('Study or exchange')
    await expect(result).toContainText('30–60 min a day')
    await expect(result.locator('.plan-result-level')).toContainText('HSK 2')
    if (action === 'rebuild') await expect(result).toContainText(words)
    else await expect(result).not.toContainText(words)
    await next.click()
    await next.click()
    await expect(page).toHaveURL('/student/home')
    await expect(page.getByTestId('home-next')).toContainText('Time and completed actions')
    await page.getByTestId('home-goal-action').click()
    await expect(page.getByTestId('plan-stats')).toContainText('HSK 2')
    expect(rows()).toBe(saved + (action === 'cancel' ? 'NULL' : words) + '\t1\t1')
  })
}

test('an unheard skip leaves no mistake and the lesson opens Revision through a lost review receipt and a later rank change', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const spoken = await useLocalSpeech(page, 'fail-first')
  const { email } = await registerStudent(page, 'Revision Learner', 'lesson-revision')
  const id = studentId(email)
  const xp = () => Number(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${id}`))
  const waiting = () =>
    Number(fixtureSql(`SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${id} AND cleared_at IS NULL`))
  await postponeSetup(page)
  const start = page.getByTestId('home-next').getByRole('link').first()
  await start.click()
  await expect(page).toHaveURL('/student/learn/lessons/1')

  // The first pinyin answer is wrong. Only the second, unheard question is exempt from scoring.
  const choose = (text: string) => page.getByRole('button', { name: text, exact: true }).click()
  const check = page.getByTestId('check')
  const next = page.getByTestId('continue')
  await choose('mǎ')
  await check.click()
  await expect(page.getByTestId('check-bar')).toContainText('Not quite.')
  expect(waiting()).toBe(1)
  await next.click()
  await page.locator('.learn-listen-play').click()
  await expect(page.getByTestId('audio-retry')).toBeVisible()
  await page.getByTestId('skip').click()
  await expect(page.getByTestId('answer-note')).toContainText('isn’t counted')
  await page.getByTestId('audio-retry').click()
  await expect(page.getByTestId('audio-failed')).toBeHidden()
  expect(spoken).toHaveLength(2)
  expect(spoken[1]).toBe(spoken[0])
  await expect(page.getByTestId('answer-note')).toContainText('isn’t counted')
  await next.click()
  for (const sound of ['mǎ', 'ma', 'mā', 'mǎ']) {
    await choose(sound)
    await check.click()
    await expect(page.getByTestId('check-bar')).toContainText('Nice!')
    await next.click()
  }
  const say = page.getByTestId('say-done')
  await expect(page.getByTestId('say-step')).toBeVisible()
  await say.click()
  await expect(page.getByTestId('lesson-complete').getByRole('definition')).toHaveText(['+10', '80%'])
  await expect(page.getByTestId('new-badges')).toContainText('New badge: First Steps')
  expect(waiting()).toBe(1)
  const open = page.getByTestId('lesson-revision')
  await open.click()
  await expect(page).toHaveURL('/student/practice/revision?fromStudy=1')
  const row = page.getByTestId('revision-row')
  await expect(row).toContainText('You answered mǎ · correct: mā')
  await row.getByTestId('review-one').click()
  await choose('mà')
  await check.click()
  await expect(page.getByTestId('answer-note')).toContainText('It stays on your Revision list.')
  await next.click()
  const done = page.getByTestId('review-complete')
  await expect(done.getByRole('definition')).toHaveText(['+0', '0', '1'])
  expect(waiting()).toBe(1)
  await page.getByTestId('review-more').click()
  await expect(page.getByTestId('question-stage')).toContainText('mà')
  await choose('mā')
  await check.click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  expectedConsoleErrors.push(CONNECTION_RESET)
  const replies = await deliverTwice<RevisionResult>(page, '**/mistakes/review/complete?operationId=*')
  await next.click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(xp()).toBe(25)
  expect(waiting()).toBe(0)
  await next.click()
  await expect(done.getByRole('definition')).toHaveText(['+15', '1', '0'])
  expect(replies).toHaveLength(2)
  expect(replies[1]).toEqual(replies[0])
  expect(xp()).toBe(25)
  await expect(page.locator('a[href="/student/learn/lessons/1"]')).toBeVisible()
  await page.getByTestId('review-done').click()
  await expect(page).toHaveURL('/student/practice/revision?fromStudy=1')
  await page.reload()
  await expect(page.locator('.practice-stage a[href="/student/practice/flashcards"]')).toBeVisible()

  // The same link must keep its destination behind a rank dialog. Earn the rank by completing real lessons.
  let total = 25
  let lessons = 1
  while (total < 100) {
    expect(lessons).toBeLessThan(11)
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    await start.click()
    await answerLesson(page, true)
    const saved = page.waitForResponse('**/students/learn/lessons/*/complete?*')
    await say.click()
    const { xp: award } = await resultOf<LessonResult>(saved)
    total += award.xpEarned
    lessons++
    expect(xp()).toBe(total)
    if (total < 100) {
      await page.getByTestId('lesson-continue').click()
      await expect(page).toHaveURL('/student/learn')
    }
  }
  const origin = new URL(page.url()).pathname.split('/').pop()
  await open.focus()
  await open.press('Enter')
  await expect(page.getByTestId('rank-up')).toContainText('Rank 2')
  await page.getByTestId('rank-up-keep-going').click()
  await expect(page).toHaveURL('/student/practice/revision?fromStudy=' + origin)
  await expect(page.getByTestId('filter-learn')).toHaveText('Learn · ' + waiting())
  await sidebar(page).getByRole('link', { name: 'Progress' }).click()
  await expect(page.getByRole('region', { name: 'Your rank' })).toContainText('Rank 2')
  await expect(page.getByRole('button', { name: /^First Steps .*Earned$/ })).toBeVisible()
  expect(Number(fixtureSql(`SELECT COUNT(*) FROM learn_lesson_completions WHERE student_id=${id}`))).toBe(lessons)
})
