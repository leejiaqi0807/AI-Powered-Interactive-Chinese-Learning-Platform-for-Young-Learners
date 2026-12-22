import { execFileSync } from 'node:child_process'

import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { expect, registerStudent, signIn, signOut, test } from './support'

interface LessonPlay {
  kind: string
  questions: { id: number; answerKind: 'CHOICE' | 'BUILD'; options: { text: string }[] }[]
}

interface LessonResult {
  xp: { bonusXp: number; rankUp: unknown }
}

type Entry = { id: number; state: string }
interface LearnPath {
  completedLessons: number
  nextLesson: { id: number } | null
  levels: { checkpoint: Entry | null; units: { lessons: Entry[] }[] }[]
}

// Read the instructor key only from the disposable demo fixture. All writes are performed by the browser.
function readFixture<T>(select: string): T[] {
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env
  if (!['localhost', '127.0.0.1'].includes(DB_HOST ?? 'localhost') || !DB_USERNAME || !DB_PASSWORD) {
    throw new Error('The curriculum check needs local disposable database credentials')
  }
  const rows = execFileSync(
    'mysql',
    [
      '--no-defaults',
      '--host=127.0.0.1',
      '--port=' + (DB_PORT ?? '3307'),
      '--user=' + DB_USERNAME,
      '--default-character-set=utf8mb4',
      '--batch',
      '--skip-column-names',
      'ai_chinese_learning_e2e',
    ],
    { input: select, env: { ...process.env, MYSQL_PWD: DB_PASSWORD }, encoding: 'utf8' },
  )
  return rows
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(Buffer.from(line, 'hex').toString('utf8')))
}

interface Stop {
  id: number
  kind: string
  xp: number
  answers: Record<number, string>
}

async function result<T>(page: Page, path: string): Promise<T> {
  const response = await page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/students/learn/' + path)
  expect(response.status(), path).toBe(200)
  return (await response.json()).data
}

async function play(page: Page, stop: Stop, lesson: LessonPlay, skip: boolean) {
  const complete = result<LessonResult>(page, 'lessons/' + stop.id + '/complete')
  for (const question of lesson.questions) {
    const answer = stop.answers[question.id]
    if (!answer) throw new Error('Missing fixture answer for question ' + question.id)
    if (skip) {
      await page.getByTestId('skip').click()
    } else {
      if (question.answerKind === 'CHOICE') {
        const index = question.options.findIndex((option) => option.text === answer)
        expect(index).toBeGreaterThanOrEqual(0)
        await page.getByTestId('option-' + index).click()
      } else {
        const bank = page.getByRole('group', { name: 'Word tiles' })
        const tiles = answer.split(' ')
        for (const tile of tiles) {
          await bank.getByRole('button', { name: tile, exact: true, disabled: false }).first().click()
        }
        await expect(page.getByTestId('build-answer').getByRole('button')).toHaveText(tiles)
      }
      await page.getByTestId('check').click()
      await expect(page.getByRole('status').filter({ hasText: 'Nice!' })).toBeVisible()
    }
    await page.getByTestId('continue').click()
  }
  if (stop.kind !== 'CHECKPOINT') await page.getByTestId('say-done').click()
  return complete
}

test('a new learner plays every published stop and retries each failed checkpoint through the map', async ({
  page,
}) => {
  test.setTimeout(900_000)
  const stops = readFixture<Stop>(`
    SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer)))
    FROM learn_units u JOIN learn_lessons l ON l.unit_id=u.id JOIN learn_questions q ON q.lesson_id=l.id
    WHERE u.publish_status='PUBLISHED' GROUP BY u.id,l.id ORDER BY u.position,l.position`)
  expect(stops.length).toBeGreaterThan(0)
  const email = await registerStudent(page, 'Curriculum Learner', 'curriculum')
  if (!/^e2e\.curriculum\.\d+@example\.test$/.test(email)) throw new Error('Unexpected fixture address')
  await expect(page).toHaveURL('/student/setup')
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  const saved = () =>
    readFixture<{ xp: number; stops: number; attempts: number; worst: number }>(`
    SELECT HEX(JSON_OBJECT('xp',s.total_points,'stops',COUNT(c.id),'attempts',SUM(c.attempts),'worst',MIN(c.best_accuracy)))
    FROM student_profiles s JOIN users u ON u.id=s.user_id LEFT JOIN learn_lesson_completions c ON c.student_id=s.id
    WHERE u.email='${email}' GROUP BY s.id`)[0]
  await page.goto('/student/learn')
  let total = 0
  let count = 0
  let lessons = 0
  let checkpoints = 0
  for (const stop of stops) {
    await test.step(stop.kind + ' ' + stop.id, async () => {
      const checkpoint = stop.kind === 'CHECKPOINT'
      const start = checkpoint
        ? checkpoints++
          ? page.getByTestId('next-goal').getByRole('link')
          : page.getByTestId('checkpoint-start')
        : page.getByTestId('start-' + stop.id)
      if (!checkpoint) await page.getByTestId('level-' + stop.id).click()
      await expect(start).toHaveAttribute('href', '/student/learn/lessons/' + stop.id)
      const loading = result<LessonPlay>(page, 'lessons/' + stop.id)
      await start.click()
      const lesson = await loading
      expect(lesson.kind).toBe(stop.kind)
      expect(lesson.questions.map((q) => q.id).sort()).toEqual(Object.keys(stop.answers).map(Number).sort())
      if (checkpoint) {
        const failed = await play(page, stop, lesson, true)
        expect(failed).toMatchObject({ passed: false, accuracy: 0, nextLesson: null, xp: { xpEarned: 0, bonusXp: 0 } })
        expect(saved()).toMatchObject({ xp: total, stops: count })
        await page.getByRole('button', { name: 'Try again' }).click()
      }
      const passed = await play(page, stop, lesson, false)
      expect(passed).toMatchObject({ passed: true, accuracy: 100, xp: { xpEarned: stop.xp } })
      total += stop.xp + passed.xp.bonusXp
      count++
      if (!checkpoint && stop.kind !== 'BONUS') lessons++
      await expect(page.getByRole('definition')).toContainText(['+' + (stop.xp + passed.xp.bonusXp), '100%'])
      const refreshed = result<LearnPath>(page, 'path')
      await page.getByTestId('lesson-continue').click()
      if (passed.xp.rankUp) await page.getByRole('button', { name: 'Keep going' }).click()
      const path = await refreshed
      expect(path.completedLessons).toBe(lessons)
      const levels = path.levels.flatMap((level) => [level.checkpoint, ...level.units.flatMap((unit) => unit.lessons)])
      expect(levels.find((item) => item?.id === stop.id)?.state).toBe('DONE')
      expect(saved()).toEqual({ xp: total, stops: count, attempts: count, worst: 100 })
      if (count === stops.length) expect(path.nextLesson).toBeNull()
      const row = [stop.id, stop.kind, lesson.questions.length, total, lessons]
      process.stdout.write('CURRICULUM_AUDIT ' + row.join(' ') + '\n')
    })
  }
  await page.reload()
  await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
  const first = stops[0]!
  await page.getByTestId('level-' + first.id).click()
  const replay = result<LessonPlay>(page, 'lessons/' + first.id)
  await page.getByTestId('start-' + first.id).click()
  expect(await play(page, first, await replay, false)).toMatchObject({
    passed: true,
    accuracy: 100,
    nextLesson: null,
    xp: { xpEarned: 0, bonusXp: 0 },
  })
  expect(saved()).toEqual({ xp: total, stops: count, attempts: count + 1, worst: 100 })
  await page.getByTestId('lesson-continue').click()
  await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
  await page.getByTestId('practise-card').getByRole('link').click()
  await expect(page).toHaveURL('/student/practice/revision')
  await page.goto('/student/home')
  const practice = page.getByTestId('home-next').locator('a[href="/student/practice"]')
  await expect(practice).toBeVisible()
  await practice.click()
  await expect(page).toHaveURL('/student/practice/flashcards')
})

test('the entire Everyday Conversations class leads from enrolment through all activities and quizzes to completion', async ({
  page,
}) => {
  const matching = readFixture<{ lesson: number; word: string; answer: string }>(`
    SELECT HEX(JSON_OBJECT('lesson',g.lesson_id,'word',i.left_text,'answer',i.right_text))
    FROM matching_games g JOIN matching_game_items i ON i.matching_game_id=g.id
    JOIN lessons l ON l.id=g.lesson_id JOIN learning_modules m ON m.id=l.module_id
    WHERE m.course_package_id=3 AND g.content_status='PUBLISHED' AND l.content_status='PUBLISHED'`)
  const answers = readFixture<{ lesson: number; option: number }>(`
    SELECT HEX(JSON_OBJECT('lesson',q.lesson_id,'option',o.id))
    FROM quizzes q JOIN quiz_questions a ON a.quiz_id=q.id JOIN quiz_options o ON o.question_id=a.id
    JOIN lessons l ON l.id=q.lesson_id JOIN learning_modules m ON m.id=l.module_id
    WHERE m.course_package_id=3 AND l.content_status='PUBLISHED' AND o.correct_option ORDER BY q.id,a.sort_order`)
  const course = '/student/classes/3'
  const name = 'Course Learner'
  const email = await registerStudent(page, name, 'course')
  const learner = { name, email, password: NEW_STUDENT_PASSWORD }
  await expect(page).toHaveURL('/student/setup')
  await page.goto(course)
  await expect(page.locator('h1')).toHaveText('Everyday Conversations')
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  await page
    .locator('a[href="' + course + '"]')
    .first()
    .click()
  const completed = new Set<number>()
  for (let number = 1; number <= 4; number++) {
    await page.getByTestId('continue-class').click()
    await expect(page).toHaveURL(/\/student\/classes\/3\/lessons\/\d+$/)
    const lesson = Number(new URL(page.url()).pathname.split('/').at(-1))
    expect(completed.has(lesson)).toBe(false)
    await page.getByTestId('lesson-next').click()
    await expect(page).toHaveURL(/\/activities\/flashcards\//)
    const count = Number(
      (await page.locator('.class-flashcard-stack .class-player-count').innerText()).split(' ').at(-1),
    )
    expect(count).toBeGreaterThan(0)
    for (let card = 1; card <= count; card++) {
      await page.getByRole('button', { name: /Show meaning$/ }).click()
      await page.getByTestId(card === count ? 'activity-finish' : 'flashcard-next').click()
    }
    await expect(page.getByTestId('activity-done')).toBeVisible()
    await page.locator('a[href*="/activities/tracing/"]').click()
    const pad = page.locator('canvas.tracing-pad-canvas')
    for (let c = 0; c < 2; c++) {
      const finish = page.getByTestId('activity-finish')
      await expect(finish).toHaveAttribute('aria-disabled', 'true')
      await pad.scrollIntoViewIfNeeded()
      const box = await pad.boundingBox()
      if (!box) throw new Error('Missing tracing pad')
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.4, { steps: 8 })
      await page.mouse.up()
      await expect(page.getByTestId('tracing-progress')).toContainText('1 stroke')
      await finish.click()
    }
    await expect(page.getByTestId('activity-done')).toBeVisible()
    await page.locator('a[href*="/activities/matching/"]').click()
    const pairs = matching.filter((row) => row.lesson === lesson)
    expect(pairs).toHaveLength(4)
    for (const pair of pairs) {
      await page.locator('.class-matching-chinese').filter({ hasText: pair.word }).click()
      await page.locator('.class-matching-meaning').filter({ hasText: pair.answer }).click()
    }
    await page.getByTestId('finish-lesson').click()
    await page.getByTestId('lesson-next').click()
    const questions = answers.filter((row) => row.lesson === lesson)
    expect(questions).toHaveLength(5)
    for (const [pos, q] of questions.entries()) {
      await page.getByTestId('quiz-option-' + q.option).click()
      await page.getByTestId(pos === 4 ? 'quiz-submit' : 'quiz-next').click()
    }
    await expect(page.getByTestId('quiz-result')).toContainText('100%')
    await page.getByTestId('quiz-result-next').click()
    await expect(page.getByTestId('lesson-next')).toHaveAttribute('href', course)
    await page.getByTestId('lesson-next').click()
    await expect(page.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(number)
    completed.add(lesson)
    process.stdout.write(
      'COURSE_AUDIT ' + [lesson, count, 2, pairs.length, questions.length, completed.size].join(' ') + '\n',
    )
  }
  await page.reload()
  await expect(page.getByTestId('continue-class')).toHaveCount(0)
  await expect(page.getByTestId('class-next')).toContainText('You finished every lesson of this class')
  await expect(page.getByRole('main')).toContainText('4 of 4 lessons done')
  await page.getByTestId('leave-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/classes')
  await page.goto(course)
  await page.getByTestId('join-class').click()
  await expect(page.locator('.student-classes-card').getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  await signOut(page, learner)
  const admin = '/admin/content/classes/3'
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  await page.getByTestId('archive-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-class')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  const firstLesson = course + '/lessons/' + [...completed][0]
  await signIn(page, learner, firstLesson)
  await expect(page.getByTestId('quiz-start')).toBeDisabled()
  await expect(page.locator('.student-lesson-best-figure')).toHaveText('100%')
  await expect(page.locator('a.student-lesson-activity')).toHaveCount(0)
  await expect(page.getByTestId('video-play')).toHaveCount(0)
  await page.getByTestId('lesson-next').click()
  await expect(page.getByTestId('class-archived')).toBeVisible()
  await expect(page.getByTestId('leave-class')).toHaveCount(0)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  await page.getByTestId('restore-class').click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, firstLesson)
  await expect(page.locator('a.student-lesson-activity')).toHaveCount(3)
  await expect(page.getByTestId('quiz-start')).toHaveAttribute('href', /quiz/)
  await expect(page.locator('.student-lesson-best-figure')).toHaveText('100%')
})
