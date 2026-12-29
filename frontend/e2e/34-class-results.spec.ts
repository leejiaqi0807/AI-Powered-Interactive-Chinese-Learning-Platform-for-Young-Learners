import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { CLASSMATES_QUIZ, drawClassStroke, MY_CLASS } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  loseNextReply,
  numberIn,
  postponeSetup,
  registerStudent,
  requireFixture,
  resetNextRequest,
  sidebar,
  signIn,
  test,
  toast,
} from './support'

async function takeQuiz(page: Page, hits: number) {
  for (const [index, answer] of CLASSMATES_QUIZ.entries()) {
    await page.getByRole('radio', { name: index < hits ? answer.correct : answer.wrong }).click()
    await page.getByTestId(index === CLASSMATES_QUIZ.length - 1 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result').locator('h1')).toContainText(`${hits} out of 5 (${hits * 20}%)`)
  await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
  return Number(new URL(page.url()).searchParams.get('attempt'))
}

test('retakes update open results, keep a paged history and restore the same scores only after rejoining', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET, CONFLICT)
  const learner = await registerStudent(page, 'Quiz History', 'quiz-history')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page
    .getByRole('navigation', { name: 'Classes sections' })
    .getByRole('link', { name: /Find classes/ })
    .click()
  const join = async (tab: Page) => {
    await tab.getByRole('link', { name: 'View class ' + MY_CLASS }).click()
    await tab.getByTestId('join-class').click()
    await expect(tab).toHaveURL('/student/classes')
    await tab.locator('.student-classes-actions .btn-primary').click()
    await expect(tab.getByTestId('quiz-start')).toBeVisible()
  }
  await join(page)
  const lesson = page.url()
  await page.getByTestId('quiz-start').click()
  const attempts = [await takeQuiz(page, 3)]
  const first = await context.newPage()
  await first.goto(page.url())
  await expect(first.getByTestId('quiz-result')).toContainText('Your best is 3 out of 5 (60%)')
  const review = await context.newPage()
  await review.goto(lesson)
  await review.getByTestId('quiz-best').click()
  await expect(review.getByRole('term')).toHaveText('Best score')
  const initialReview = review.url()

  for (const correct of [5, 4, 1, 5, 0]) {
    await page.getByRole('button', { name: 'Retake quiz' }).click()
    attempts.push(await takeQuiz(page, correct))
  }
  await expect(first.getByTestId('quiz-result')).toContainText('Your best is 5 out of 5 (100%)')
  await expect(first.getByTestId('quiz-result').locator('h1')).toContainText('3 out of 5 (60%)')
  await expect(review.getByRole('term')).toHaveText('Score')
  await expect(review.getByRole('definition')).toHaveText('3 out of 5 (60%)')
  await page.getByTestId('focus-close').click()
  await expect(page).toHaveURL(lesson)
  await expect(page.getByTestId('quiz-best')).toHaveAttribute('href', new RegExp('/attempts/' + attempts[4] + '$'))
  const toggle = page.getByTestId('quiz-history')
  await expect(toggle).toHaveText('All attempts (6)')
  await toggle.click()
  const rows = page.getByTestId('quiz-history-list').getByRole('link')
  await expect(rows).toHaveCount(5)
  await expect(rows.locator('.row-list-title')).toHaveText([
    'Attempt 6',
    'Attempt 5',
    'Attempt 4',
    'Attempt 3',
    'Attempt 2',
  ])
  const pager = page.getByRole('navigation', { name: 'All attempts (6)' })
  const previous = pager.getByRole('button', { name: 'Previous' })
  const next = pager.getByRole('button', { name: 'Next' })
  await expect(previous).toBeDisabled()
  await resetNextRequest(page, '**/students/classes/quizzes/*/attempts?*')
  await next.click()
  await page.locator('.student-lesson-quiz').getByRole('button', { name: 'Try again' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Attempt 1')
  await expect(rows).toContainText('60%')
  await expect(next).toBeDisabled()
  await previous.click()
  await expect(rows).toHaveCount(5)
  await toggle.click()
  await expect(rows).toHaveCount(0)
  await toggle.click()
  await next.click()
  await expect(rows).toHaveCount(1)
  await rows.click()
  await expect(page).toHaveURL(initialReview)
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: MY_CLASS }).click()
  await page.getByTestId('leave-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/classes')
  for (const tab of [review, first]) {
    await expect(tab.getByRole('main').getByRole('link', { name: 'Find classes' })).toBeVisible()
    await expect(tab.getByTestId('quiz-result')).toHaveCount(0)
    await expect(tab.getByRole('button', { name: 'Retake quiz' })).toHaveCount(0)
  }
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await join(page)
  await expect(review.getByRole('definition')).toHaveText('3 out of 5 (60%)')
  await expect(first.getByTestId('quiz-result')).toContainText('Your best is 5 out of 5 (100%)')
  await page.reload()
  await expect(toggle).toHaveText('All attempts (6)')
  expect(
    fixtureSql(`SELECT id FROM quiz_attempts WHERE student_id=${student} ORDER BY id`).trim().split(/\s+/).map(Number),
  ).toEqual(attempts)
  expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${student}`).trim()).toBe('0')
})

test('a published quiz correction invalidates only its own answer and the learner can finish the same lesson', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Lesson Revision', 'lesson-revision')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  const title = 'Chinese Through Film'
  const lesson = 'Late for Class'
  await page.getByRole('link', { name: 'View class ' + title }).click()
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + title }).click()
  await page.getByRole('link', { name: lesson + ' Not started' }).click()
  await expect(page.getByTestId('quiz-start')).toBeVisible()
  const lessonUrl = page.url()
  await page.getByTestId('quiz-start').click()
  const next = page.getByTestId('quiz-next')
  const first = page.getByRole('radio', { name: 'late', exact: true })
  const second = page.getByRole('radio', { name: 'to finish class', exact: true })
  await first.click()
  await next.click()
  await second.click()
  await next.click()
  const answers = () =>
    fixtureSql(`
    SELECT a.id, COUNT(ans.id), a.submitted+0 FROM quiz_attempts a
    JOIN quiz_attempt_answers ans ON ans.quiz_attempt_id=a.id WHERE a.student_id=${student} GROUP BY a.id`).trim()
  const id = Number(answers().split('\t')[0])
  expect(answers()).toBe(id + '\t2\t0')

  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content')
  await admin.getByTestId('admin-classes-type').selectOption('LESSON')
  await admin.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  await search.fill(lesson)
  await search.press('Enter')
  await admin.getByTestId('admin-classes-row').filter({ hasText: lesson }).getByRole('link').click()
  await admin.getByRole('link', { name: /^Quiz/ }).click()
  await admin.getByRole('button', { name: 'Edit question 2', exact: true }).click()
  const corrected = 'What does 下课 mean in this scene?'
  await admin.getByRole('dialog').locator('textarea[id$="-text"]').fill(corrected)
  await admin.getByTestId('question-save').click()
  await expect(admin.getByTestId('quiz-question').nth(1)).toContainText(corrected)
  expect(answers()).toBe(id + '\t2\t0')
  await admin.getByTestId('open-publish').click()
  await admin.getByTestId('publish-confirm').click()
  await expect(admin.getByTestId('publish-dialog')).toBeHidden()
  await expect(admin.getByTestId('lesson-status')).toContainText('Published')
  expect(answers()).toBe(id + '\t1\t0')

  expectedConsoleErrors.push(CONFLICT)
  await page.getByRole('radio', { name: /^对不起/ }).click()
  await page.getByTestId('quiz-reload').click()
  await expect(page.getByTestId('quiz-position')).toContainText('Question 2 of 5')
  await expect(page.locator('h2')).toHaveText(corrected)
  await expect(next).toBeDisabled()
  await page.getByRole('button', { name: 'Previous' }).click()
  await expect(first).toBeChecked()
  await next.click()
  await second.click()
  await next.click()
  await page.getByRole('radio', { name: /^对不起/ }).click()
  await next.click()
  await page.getByRole('radio', { name: "It's OK.", exact: true }).click()
  await next.click()
  await page.getByRole('radio', { name: /^下课以后见/ }).click()
  await page.getByTestId('quiz-submit').click()
  await expect(page.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
  expect(answers()).toBe(id + '\t5\t1')
  await admin.reload()
  await expect(admin.getByTestId('copy-lesson')).toBeVisible()
  await expect(admin.getByRole('button', { name: 'Edit question 2' })).toHaveCount(0)

  const quiz = await page.context().newPage()
  await quiz.goto(page.url())
  const proceed = quiz.getByTestId('quiz-result-next')
  await expect(proceed).toHaveAttribute('href', /activities\/flashcards/)
  await page.getByTestId('quiz-result-next').click()
  for (let i = 1; i <= 3; i++) {
    await page.getByRole('button', { name: /Show meaning$/ }).click()
    await page.getByTestId(i === 3 ? 'activity-finish' : 'flashcard-next').click()
  }
  await expect(proceed).toHaveAttribute('href', /activities\/tracing/)
  await page.getByRole('link', { name: 'Next activity' }).click()
  for (const character of ['晚', '见']) {
    await expect(page.locator('.class-tracing-glyph')).toHaveText(character)
    await drawClassStroke(page)
    await page.getByTestId('activity-finish').click()
  }
  await expect(proceed).toHaveAttribute('href', /activities\/matching/)
  await page.getByRole('link', { name: 'Next activity' }).click()
  for (const [word, meaning] of [
    ['晚', 'late'],
    ['下课', 'to finish class'],
    ['以后', 'after'],
    ['见', 'to see, to meet'],
  ] as const) {
    await page.locator('.class-matching-chinese').filter({ hasText: word }).click()
    await page.locator('.class-matching-meaning').filter({ hasText: meaning }).click()
  }
  await page.getByTestId('finish-lesson').click()
  await expect(page).toHaveURL(lessonUrl)
  await expect(proceed).toHaveText('Open lesson')
  await expect(quiz.locator('.focus-footer-note')).toHaveText('Lesson completed')
  await proceed.click()
  await expect(quiz).toHaveURL(lessonUrl)
  await quiz.reload()
  await expect(quiz.locator('.class-page-header')).toContainText('Completed · 4 of 4 steps')
  await expect(quiz.locator('.student-lesson-best-figure')).toHaveText('100%')
  expect(fixtureSql(`SELECT completed+0 FROM lesson_progress WHERE student_id=${student}`).trim()).toBe('1')
})

test('moving a live lesson survives a lost reply and discarding its title draft keeps the new unit', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const title = 'Late for Class'
  const draft = 'Arriving late at school'
  const visitor = otherDevice.page
  await visitor.goto('/classes')
  await visitor.getByRole('link', { name: 'Chinese Through Film', exact: true }).click()
  const units = visitor.locator('.pub-class-unit')
  await expect(units.first()).toContainText(title)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/classes/2')
  await page.getByTestId('class-lesson').filter({ hasText: title }).getByRole('link').click()
  const unit = page.locator('#lesson-unit')
  const original = await unit.inputValue()
  const lessonId = await numberIn(page.url(), /\/lessons\/(\d+)/)
  const target = requireFixture((await unit.selectOption({ index: 1 }))[0], 'second unit')
  expect(target).toMatch(/^\d+$/)
  expect(target).not.toBe(original)
  await page.locator('#lesson-title').fill(draft)
  const phrases = page.locator('.lesson-phrases [data-row-item]')
  await phrases.last().locator('[data-row-remove]').click()
  await expect(phrases).toHaveCount(2)
  let lost = false
  await loseNextReply(page, /\/admin\/lessons\/\d+\/content\?/, () => {
    lost = true
  })
  const saved = page.getByTestId('save-draft')
  await saved.click()
  await expect(toast(page, 'Draft saved. The lesson’s unit updated live.')).toBeVisible()
  expect(lost).toBe(true)
  await visitor.reload()
  await expect(units.last()).toContainText(title)
  await expect(units.first()).not.toContainText(title)
  await expect(visitor.locator('main')).not.toContainText(draft)
  const placement = () =>
    fixtureSql(`SELECT l.module_id, l.title FROM lessons l
    WHERE l.id=${lessonId} OR l.revision_of_lesson_id=${lessonId} ORDER BY l.id`)
      .trim()
      .replaceAll('\r', '')
  expect(placement()).toBe(`${target}\t${title}\n${target}\t${draft}`)
  await page.reload()
  await expect(unit).toHaveValue(target)
  await expect(page.locator('#lesson-title')).toHaveValue(draft)
  await page.getByTestId('discard-changes').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue(title)
  await expect(phrases).toHaveCount(3)
  await expect(unit).toHaveValue(target)
  expect(placement()).toBe(`${target}\t${title}`)
  await unit.selectOption(original)
  await saved.click()
  await expect(toast(page, 'Lesson moved to the new unit.')).toBeVisible()
  await visitor.reload()
  await expect(units.first()).toContainText(title)
  await expect(units.last()).not.toContainText(title)
  expect(placement()).toBe(`${original}\t${title}`)
})
