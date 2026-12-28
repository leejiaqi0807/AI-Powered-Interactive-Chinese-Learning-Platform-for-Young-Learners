import type { Page } from '@playwright/test'

import type { LearnPath, LessonPlay, LessonResult } from '../src/types/learn'
import type { LearningPlan } from '../src/types/plan'
import { E2E_ACCOUNTS } from './accounts'
import { buildPlanPreview, changeUnits, expectReadOnlyQuiz, publishedUnits } from './studentSupport'
import { fixtureSql, readFixture, studentId } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { finishCourse } from './courseJourney'
import { expect, postponeSetup, registerStudent, resultOf, signIn, signOut, test } from './support'

const ZHANG_YI = { ...E2E_ACCOUNTS.student, name: 'Zhang Yi', email: 'zhang.yi@fyp.local' }

// The app uses the path itself. The full curriculum check also verifies the server's running lesson count.
type CurriculumPath = LearnPath & { completedLessons: number }

interface Stop {
  id: number
  kind: string
  xp: number
  answers: Record<number, string>
}

async function result<T>(page: Page, path: string): Promise<T> {
  return resultOf(page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/students/learn/' + path))
}

async function play(page: Page, stop: Stop, lesson: LessonPlay, correctCount = lesson.questions.length) {
  const complete = result<LessonResult>(page, 'lessons/' + stop.id + '/complete')
  for (const [position, question] of lesson.questions.entries()) {
    const answer = stop.answers[question.id]
    if (!answer) throw new Error('Missing fixture answer for question ' + question.id)
    if (position >= correctCount) {
      await expect(page.getByTestId('audio-failed')).toHaveCount(0)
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
  // A browser with no Mandarin voice omits unheard listening skips from the denominator.
  // Keep all ten questions scorable for the 6/10 and 7/10 boundary.
  const spoken = await useLocalSpeech(page, 'success')
  const catalog = readFixture<Stop & { unit: number; position: number; status: string }>(`
    SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer),
      'unit',u.id,'position',u.position,'status',u.publish_status))
    FROM learn_units u JOIN learn_lessons l ON l.unit_id=u.id JOIN learn_questions q ON q.lesson_id=l.id
    GROUP BY u.id,l.id ORDER BY u.position,l.position`)
  const original = catalog.filter((stop) => stop.status === 'PUBLISHED')
  const additions = catalog.filter((stop) => stop.status === 'DRAFT')
  const stops = [...original, ...additions]
  expect(original.length).toBeGreaterThan(0)
  expect(additions.length).toBeGreaterThan(0)
  expect(stops).toHaveLength(Number(fixtureSql('SELECT COUNT(*) FROM learn_lessons')))
  const learner = await registerStudent(page, 'Curriculum Learner', 'curriculum')
  const { email } = learner
  if (!/^e2e\.curriculum\.\d+@example\.test$/.test(email)) throw new Error('Unexpected fixture address')
  await postponeSetup(page)
  const saved = () =>
    readFixture<{ xp: number; stops: number; attempts: number; worst: number }>(`
    SELECT HEX(JSON_OBJECT('xp',s.total_points,'stops',COUNT(c.id),'attempts',SUM(c.attempts),'worst',MIN(c.best_accuracy)))
    FROM student_profiles s JOIN users u ON u.id=s.user_id LEFT JOIN learn_lesson_completions c ON c.student_id=s.id
    WHERE u.email='${email}' GROUP BY s.id`)[0]
  await page.goto('/student/learn')
  let total = 0
  let count = 0
  let replays = 0
  let lessons = 0
  const phrases = readFixture<{ unit: number; word: string }>(
    `SELECT HEX(JSON_OBJECT('unit',unit_id,'word',hanzi)) FROM learn_unit_phrases ORDER BY unit_id,position`,
  )
  const seen = new Set<number>()
  let firstCheckpoint = true
  for (const stop of stops) {
    if (stop === additions[0]) {
      await test.step('publish the draft units after the learner has finished the original path', async () => {
        await page.reload()
        await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
        for (const added of additions) await expect(page.getByTestId('level-' + added.id)).toHaveCount(0)
        await signOut(page, learner)
        await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
        for (const position of new Set(additions.map((item) => item.position))) {
          const row = page.getByTestId('unit-row-' + position)
          await expect(row).toContainText('Draft')
          await page.getByTestId('open-unit-' + position).click()
          await page.getByTestId('unit-publish').click()
          await page.getByTestId('confirm-dialog-confirm').click()
          await expect(page.getByTestId('unit-unpublish')).toBeVisible()
          await page.reload()
          await expect(row).toContainText('Published')
        }
        await signOut(page, E2E_ACCOUNTS.admin)
        const updated = result<CurriculumPath>(page, 'path')
        await signIn(page, learner, '/student/learn')
        expect(await updated).toMatchObject({ completedLessons: lessons, nextLesson: { unitId: stop.unit } })
        await expect(page.getByTestId('level-' + stop.id)).toBeVisible()
        expect(saved()).toEqual({ xp: total, stops: count, attempts: count + replays, worst: 100 })
      })
    }
    await test.step(stop.kind + ' ' + stop.id, async () => {
      if (!seen.has(stop.unit)) {
        const list = phrases.filter((row) => row.unit === stop.unit).map((row) => row.word)
        await page.getByTestId('guidebook-' + stop.position).click()
        const guide = page.getByTestId('guidebook')
        await expect(guide.locator('.learn-guide-phrase')).toHaveText(list)
        await expect(guide.locator('.learn-guide-tips li').first()).toBeVisible()
        for (const [i, word] of list.entries()) {
          const prior = spoken.length
          await guide.locator('.learn-listen-play').nth(i).click()
          await expect.poll(() => spoken[prior]).toBe(word)
        }
        await guide.getByRole('button', { name: 'Got it' }).click()
        await expect(guide).toBeHidden()
        seen.add(stop.unit)
        process.stdout.write('GUIDE_AUDIT ' + stop.unit + ' ' + list.length + '\n')
      }
      const checkpoint = stop.kind === 'CHECKPOINT'
      let start
      if (checkpoint) {
        // Exercise both ways of starting a checkpoint.
        start = firstCheckpoint ? page.getByTestId('checkpoint-start') : page.getByTestId('next-goal').getByRole('link')
        firstCheckpoint = false
      } else {
        await page.getByTestId('level-' + stop.id).click()
        start = page.getByTestId('start-' + stop.id)
      }
      await expect(start).toHaveAttribute('href', '/student/learn/lessons/' + stop.id)
      const loading = result<LessonPlay>(page, 'lessons/' + stop.id)
      await start.click()
      let lesson = await loading
      expect(lesson.kind).toBe(stop.kind)
      expect(lesson.questions.map((q) => q.id).sort()).toEqual(Object.keys(stop.answers).map(Number).sort())
      const bookmark = '/student/learn/lessons/' + stop.id
      await expect(page).toHaveURL(bookmark)
      if (checkpoint) {
        expect(lesson.questions).toHaveLength(10)
        expect(lesson.passPercent).toBe(70)
        for (const hits of [0, 6]) {
          await expect(page.getByTestId('hint-show')).toHaveCount(0)
          const failed = await play(page, stop, lesson, hits)
          expect(failed).toMatchObject({
            passed: false,
            accuracy: hits * 10,
            nextLesson: null,
            xp: { xpEarned: 0, bonusXp: 0 },
          })
          expect(saved()).toMatchObject({ xp: total, stops: count, attempts: count + replays })
          const retry = result<LessonPlay>(page, 'lessons/' + stop.id)
          await page.getByRole('button', { name: 'Try again' }).click()
          lesson = await retry
        }
      }
      const accuracy = checkpoint ? 70 : 100
      const passed = await play(page, stop, lesson, checkpoint ? 7 : lesson.questions.length)
      expect(passed).toMatchObject({ passed: true, accuracy, xp: { xpEarned: stop.xp } })
      total += stop.xp + passed.xp.bonusXp
      count++
      if (!checkpoint && stop.kind !== 'BONUS') lessons++
      await expect(page.getByRole('definition')).toContainText(['+' + (stop.xp + passed.xp.bonusXp), accuracy + '%'])
      const refreshed = result<CurriculumPath>(page, 'path')
      await page.getByTestId('lesson-continue').click()
      if (passed.xp.rankUp) await page.getByRole('button', { name: 'Keep going' }).click()
      const path = await refreshed
      expect(path.completedLessons).toBe(lessons)
      const levels = path.levels.flatMap((level) => [level.checkpoint, ...level.units.flatMap((unit) => unit.lessons)])
      expect(levels.find((item) => item?.id === stop.id)?.state).toBe('DONE')
      if (checkpoint) {
        expect(saved()).toEqual({ xp: total, stops: count, attempts: count + replays, worst: 70 })
        // The checkpoint is marked Passed on the map. A saved link must not award its 50 XP again.
        const repeat = result<LessonPlay>(page, 'lessons/' + stop.id)
        await page.goto(bookmark)
        expect(await play(page, stop, await repeat)).toMatchObject({
          passed: true,
          accuracy: 100,
          xp: { xpEarned: 0, bonusXp: 0 },
        })
        replays++
        await page.getByTestId('lesson-continue').click()
        await expect(page).toHaveURL('/student/learn')
        process.stdout.write('CHECKPOINT_AUDIT ' + stop.id + ' 0 60 70 100\n')
      }
      expect(saved()).toEqual({ xp: total, stops: count, attempts: count + replays, worst: 100 })
      if (count === original.length || count === stops.length) expect(path.nextLesson).toBeNull()
      const row = [stop.id, stop.kind, lesson.questions.length, total, lessons]
      process.stdout.write('CURRICULUM_AUDIT ' + row.join(' ') + '\n')
    })
  }
  await page.reload()
  await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
  expect(seen.size).toBe(new Set(stops.map((item) => item.unit)).size)
  const first = stops[0]!
  await page.getByTestId('level-' + first.id).click()
  const replay = result<LessonPlay>(page, 'lessons/' + first.id)
  await page.getByTestId('start-' + first.id).click()
  expect(await play(page, first, await replay)).toMatchObject({
    passed: true,
    accuracy: 100,
    nextLesson: null,
    xp: { xpEarned: 0, bonusXp: 0 },
  })
  expect(saved()).toEqual({ xp: total, stops: count, attempts: count + replays + 1, worst: 100 })
  await page.getByTestId('lesson-continue').click()
  await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
  await page.getByTestId('practise-card').getByRole('link').click()
  await expect(page).toHaveURL('/student/practice/revision')
  await page.goto('/student/home')
  const practice = page.getByTestId('home-next').locator('a[href="/student/practice"]')
  await expect(practice).toBeVisible()
  await practice.click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  await page.goto('/student/progress')
  await expect(page.getByRole('button', { name: /^300 XP .*Earned$/ })).toBeVisible()
  const rank = page.getByRole('region', { name: 'Your rank' })
  await expect(rank).toContainText('Rank ' + (1 + Math.floor(total / 100)))
  await expect(rank).toContainText('Spark Champion')
  await expect(page.getByRole('progressbar', { name: 'Progress to the next rank' })).toHaveAttribute(
    'aria-valuenow',
    String(total % 100),
  )

  // A learner may finish every lesson before building a first plan. No earlier result should be lost or paid twice.
  const finished = saved()
  await page.goto('/student/home')
  await page.getByTestId('home-build').getByRole('link').click()
  const next = await buildPlanPreview(page)
  await expect(page.getByTestId('plan-result-skipped')).toContainText('No lessons currently in this plan')
  await expect(page.locator('.plan-result-week-meta').first()).toHaveText('Review and practise for your goal')
  await next.click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await signOut(page, learner)
  await signIn(page, learner, '/student/progress/plan')
  const complete = page.getByTestId('plan-path-finished')
  await expect(complete).toContainText('You have finished every lesson on your path.')
  await complete.getByRole('link', { name: 'Open Practice' }).click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  await page.goto('/student/learn')
  await expect(page.getByTestId('next-goal')).toContainText('You finished the whole path')
  expect(saved()).toEqual(finished)
})

test('the entire Everyday Conversations class leads from enrolment through all activities and quizzes to completion', async ({
  page,
}) => {
  const { learner, course, firstLesson } = await finishCourse(page, 'Everyday Conversations', 4)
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
  await signIn(page, learner, firstLesson)
  await expectReadOnlyQuiz(page.getByTestId('quiz-start'))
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

test('daily review pays once per lesson, awards the goal bonus and stops after three different lessons', async ({
  page,
}) => {
  await useLocalSpeech(page, 'success')
  // This demo learner has seven lessons from previous days and no points today.
  const learner = ZHANG_YI
  const owner = studentId(learner.email)
  const previous = readFixture<Stop>(`
    SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer)))
    FROM learn_lesson_completions c JOIN learn_lessons l ON l.id=c.lesson_id JOIN learn_questions q ON q.lesson_id=l.id
    WHERE c.student_id=${owner} AND l.lesson_kind='LESSON'
    GROUP BY l.id,c.last_completed_at ORDER BY c.last_completed_at,l.id LIMIT 4`)
  expect(previous).toHaveLength(4)
  const balance = () =>
    readFixture<{ total: number; reviews: number; awarded: number; lessons: number }>(`
    SELECT HEX(JSON_OBJECT('total',s.total_points,'reviews',COUNT(DISTINCT t.source_id),
      'awarded',COALESCE(SUM(t.points_delta),0),
      'lessons',(SELECT COUNT(*) FROM learn_lesson_completions WHERE student_id=s.id)))
    FROM student_profiles s LEFT JOIN points_transactions t ON t.student_id=s.id AND t.source_type LIKE 'LESSON_REVIEW#%'
    WHERE s.id=${owner} GROUP BY s.id`)[0]
  const before = balance()
  expect(before).toEqual({ total: 125, reviews: 0, awarded: 0, lessons: 7 })
  await signIn(page, learner, '/student/learn')
  const card = page.getByTestId('daily-review')
  const note = page.getByTestId('lesson-xp-note')
  await expect(page.getByTestId('daily-goal')).toContainText('0 / 20 XP')
  for (const [round, index] of [0, 0, 1, 2, 3].entries()) {
    const stop = previous[index]!
    const path = 'lessons/' + stop.id
    const loading = result<LessonPlay>(page, path)
    if (round === 1 || round === 4) {
      // Open a paid lesson and an unpaid fourth lesson even though neither is recommended.
      await page.getByTestId('level-' + stop.id).click()
      await page.getByTestId('start-' + stop.id).click()
    } else {
      const link = card.getByRole('link')
      await expect(link).toHaveAttribute('href', '/student/learn/' + path)
      await link.click()
    }
    let lesson = await loading
    if (round === 0) {
      const missed = await play(page, stop, lesson, 0)
      expect(missed).toMatchObject({ dailyReview: { outcome: 'OPEN' }, xp: { xpEarned: 0, bonusXp: 0 } })
      await expect(note).toContainText('can still earn +10 XP today')
      expect(balance()).toEqual(before)
      const again = result<LessonPlay>(page, path)
      await page.getByTestId('lesson-review-again').click()
      lesson = await again
    }
    const completed = await play(page, stop, lesson)
    const reviews = [1, 1, 2, 3, 3][round]!
    const xpEarned = round === 1 || round === 4 ? 0 : 10
    const bonusXp = round === 2 ? 5 : 0
    const todayXp = reviews * 10 + (reviews >= 2 ? 5 : 0)
    expect(completed.xp).toMatchObject({ xpEarned, bonusXp, todayXp, goalReached: reviews >= 2 })
    await expect(page.getByRole('definition')).toContainText(['+' + (xpEarned + bonusXp), '100%'])
    if (round === 1) {
      expect(completed.dailyReview).toBeNull()
      await expect(note).toContainText('You earned this lesson’s XP the first time')
    } else if (round === 4) {
      expect(completed.dailyReview).toMatchObject({ outcome: 'LIMIT_REACHED', dailyLimit: 3 })
      await expect(note).toContainText('You can earn more tomorrow')
    } else {
      expect(completed.dailyReview).toMatchObject({ outcome: 'EARNED', dailyLimit: 3 })
      await expect(note).toHaveText('Perfect daily review · +10 XP')
    }
    await expect(page.getByTestId('lesson-review-again')).toHaveCount(0)
    await page.getByTestId('lesson-continue').click()
    if (completed.xp.rankUp) await page.getByRole('button', { name: 'Keep going' }).click()
    await expect(page.getByTestId('daily-goal')).toContainText(todayXp + ' / 20 XP')
    if (reviews === 3) await expect(card).toHaveCount(0)
    expect(balance()).toEqual({ total: 125 + todayXp, reviews, awarded: reviews * 10, lessons: 7 })
  }
  await signOut(page, learner)
  const path = result<CurriculumPath>(page, 'path')
  await signIn(page, learner, '/student/learn')
  expect((await path).completedLessons).toBe(7)
  await expect(page.getByTestId('daily-goal')).toContainText('35 / 20 XP')
  await expect(card).toHaveCount(0)
  expect(balance()).toEqual({ total: 160, reviews: 3, awarded: 30, lessons: 7 })
})

test('a shortened level tests only live content before Home offers a paid review and then returns to new lessons', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await useLocalSpeech(page, 'success')
  const pathAdmin = '/admin/content/learning-path'
  const prior = publishedUnits()
  const withheld = prior.filter((n) => n > 1)
  expect(withheld.length).toBeGreaterThan(0)
  await signIn(page, E2E_ACCOUNTS.admin, pathAdmin)
  await changeUnits(page, [...withheld].reverse(), false)
  expect(publishedUnits()).toEqual([1])
  await signOut(page, E2E_ACCOUNTS.admin)

  const learner = ZHANG_YI
  const balance = () =>
    fixtureSql(`SELECT s.total_points,COUNT(c.id),SUM(c.attempts) FROM student_profiles s JOIN users u ON u.id=s.user_id
    JOIN learn_lesson_completions c ON c.student_id=s.id WHERE u.email='${learner.email}' GROUP BY s.id`).trim()
  const before = balance().split('\t').map(Number)
  expect(before.slice(0, 2)).toEqual([125, 7])
  const checkpoint =
    readFixture<Stop>(`SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer)))
    FROM learn_lessons l JOIN learn_questions q ON q.lesson_id=l.id JOIN learn_units u ON q.source_unit_id=u.id
    WHERE l.lesson_kind='CHECKPOINT' AND u.position=1 GROUP BY l.id`)[0]!
  expect(Object.keys(checkpoint.answers).length).toBeGreaterThan(0)
  expect(Object.keys(checkpoint.answers).length).toBeLessThan(10)
  await signIn(page, learner, '/student/learn')
  const goal = page.getByTestId('next-goal')
  await expect(goal).toContainText('HSK 1 checkpoint')
  const start = result<LessonPlay>(page, 'lessons/' + checkpoint.id)
  await goal.getByRole('link').click()
  const quiz = await start
  expect(quiz.questions.map((q) => q.id).sort()).toEqual(Object.keys(checkpoint.answers).map(Number).sort())
  expect(await play(page, checkpoint, quiz)).toMatchObject({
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
  const target = await review.getAttribute('href')
  expect(target).toMatch(/^\/student\/learn\/lessons\/\d+$/)
  const id = Number(target!.split('/').at(-1))
  const stop =
    readFixture<Stop>(`SELECT HEX(JSON_OBJECT('id',l.id,'kind',l.lesson_kind,'xp',l.xp_reward,'answers',JSON_OBJECTAGG(q.id,q.answer)))
    FROM learn_lessons l JOIN learn_questions q ON q.lesson_id=l.id JOIN learn_units u ON l.unit_id=u.id
    WHERE l.id=${id} AND u.position=1 GROUP BY l.id`)[0]!
  const load = result<LessonPlay>(page, 'lessons/' + stop.id)
  await review.click()
  expect(await play(page, stop, await load)).toMatchObject({
    dailyReview: { outcome: 'EARNED' },
    xp: { xpEarned: 10, bonusXp: 0 },
  })
  await expect(page.getByTestId('lesson-xp-note')).toHaveText('Perfect daily review · +10 XP')
  await page.getByTestId('lesson-continue').click()
  await expect(goal).toContainText('You finished the whole path')
  expect(balance()).toBe('190\t8\t' + (before[2]! + 2))
  await page.goto('/student/home')
  await expect(review).toBeVisible()
  await expect(review).not.toHaveAttribute('href', target!)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, pathAdmin)
  await changeUnits(page, withheld, true)
  expect(publishedUnits()).toEqual(prior)
  await signOut(page, E2E_ACCOUNTS.admin)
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

test('a first plan during a publication gap leads to the remaining class work', async ({ page, otherDevice }) => {
  test.setTimeout(180_000)
  const staff = otherDevice.page
  const units = publishedUnits()
  const classId = Number(
    fixtureSql("SELECT id FROM course_packages WHERE title='Travel Mandarin' AND content_status='PUBLISHED'"),
  )
  expect(classId).toBeGreaterThan(0)
  expect(units.length).toBeGreaterThan(0)
  const course = '/student/classes/' + classId
  await signIn(staff, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
  const student = await registerStudent(page, 'Travel Student', 'class-only')
  await postponeSetup(page)
  await page.goto(course)
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(page.locator(`a[href="${course}"]`).first()).toBeVisible()

  try {
    await changeUnits(staff, [...units].reverse(), false)
    expect(publishedUnits()).toEqual([])
    await page.goto('/student/home')
    await page.getByTestId('home-build').getByRole('link').click()
    const drafted = resultOf<LearningPlan>(
      page.waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/students/plan',
      ),
    )
    const next = await buildPlanPreview(page)
    expect((await drafted).progress.status).toBe('CLASSES_LEFT')
    await expect(page.locator('.plan-result-week-meta').first()).toHaveText('Only class lessons left')
    await next.click()
    await expect(page.getByTestId('plan-path')).toContainText('Travel Mandarin')
    await next.click()
    await expect(page).toHaveURL('/student/home')
    await signOut(page, student)
    await signIn(page, student, '/student/progress/plan')
    await page.locator(`.plan-road-joined a[href="${course}"]`).click()
    await expect(page).toHaveURL(course)
    await page.getByTestId('continue-class').click()
    await expect(page).toHaveURL(new RegExp(course + '/lessons/\\d+$'))
  } finally {
    await staff.reload()
    const active = publishedUnits()
    await changeUnits(
      staff,
      units.filter((n) => !active.includes(n)),
      true,
    )
  }
  expect(publishedUnits()).toEqual(units)
  await page.goto('/student/learn')
  await expect(page.getByTestId('next-goal')).toBeVisible()
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM learning_plans WHERE student_id=${studentId(student.email)} AND confirmed AND active`,
    ).trim(),
  ).toBe('1')
})
