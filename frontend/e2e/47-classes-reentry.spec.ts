import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { CLASSMATES_QUIZ, MY_CLASS } from './studentSupport'
import {
  CONFLICT,
  expect,
  failedWith,
  numberIn,
  postponeSetup,
  registerStudent,
  sidebar,
  signIn,
  test,
} from './support'

async function openLibrary(admin: Page) {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).getByRole('link', { name: 'Content' }).click()
  await expect(admin.getByTestId('admin-classes-new')).toBeVisible()
}

async function join(page: Page, title: string, label: string) {
  const learner = await registerStudent(page, 'Class Reader', label)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await page.getByRole('link', { name: 'View class ' + title, exact: true }).click()
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + title, exact: true }).click()
  return studentId(learner.email)
}

test('a first submission locks the original quiz and moves an unpublished correction into a new lesson', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const admin = otherDevice.page
  const course = 'Travel Mandarin'
  const title = 'At the Hotel'
  const original = 'What does 酒店 mean?'
  const corrected = 'What does 酒店 mean in a travel guide?'
  await openLibrary(admin)
  await admin.getByTestId('admin-classes-type').selectOption('LESSON')
  await admin.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  await search.fill(title)
  await search.press('Enter')
  await admin.getByTestId('admin-classes-row').filter({ hasText: title }).getByRole('link').click()
  await expect(admin.locator('#lesson-title')).toHaveValue(title)
  await admin.getByRole('link', { name: /^Quiz/ }).click()
  const first = admin.getByTestId('quiz-question').first()
  await expect(first).toContainText(original)
  const editor = admin.url()
  const lesson = await numberIn(editor, /\/lessons\/(\d+)\/quiz/)
  const edit = admin.getByRole('button', { name: 'Edit question 1', exact: true })
  const waiting = admin.getByTestId('corrections-waiting')
  const publish = admin.getByTestId('open-publish')
  await edit.click()
  await admin.getByRole('dialog').locator('textarea[id$="-text"]').fill(corrected)
  await admin.getByTestId('question-save').click()
  await expect(first).toContainText(corrected)
  await expect(publish).toBeEnabled()
  await admin.reload()
  await expect(first).toContainText(corrected)

  const student = await join(page, course, 'correction-race')
  await page.getByRole('link', { name: title + ' Not started' }).click()
  await page.getByTestId('quiz-start').click()
  await expect(page.locator('.class-quiz-question h2')).toHaveText(original)
  // A wrong first choice also lets us verify the exact wording in the historical review.
  const answers = [/^room$/, /^room$/, /^我要一个房间。/, /^I'm staying two nights\.$/, /^钥匙在这儿。/]
  for (const [index, answer] of answers.entries()) {
    await expect(page.getByTestId('quiz-position')).toHaveText('Question ' + (index + 1) + ' of 5')
    await page.getByRole('radio', { name: answer }).click()
    await page.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText('4 out of 5 (80%)')
  await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
  await expect(page.locator('.quiz-review-item')).toContainText(original)
  const attempt = await numberIn(page.url(), /\?attempt=(\d+)/)
  const record = () =>
    fixtureSql(`SELECT a.id,q.lesson_id,a.score,a.max_score,COUNT(i.id) FROM quiz_attempts a
      JOIN quizzes q ON q.id=a.quiz_id JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
      WHERE a.student_id=${student} AND a.submitted GROUP BY a.id,q.lesson_id,a.score,a.max_score`).trim()
  const submitted = [attempt, lesson, 8, 10, 5].join('\t')
  expect(record()).toBe(submitted)
  await page.getByTestId('focus-close').click()
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course }).click()
  await expect(page.locator('h1')).toHaveText(course)

  await admin.reload()
  await expect(waiting).toBeVisible()
  await expect(first).toContainText(original)
  await expect(edit).toHaveCount(0)
  await expect(publish).toBeDisabled()
  await admin.getByTestId('copy-lesson').click()
  await expect(admin).toHaveURL((url) => url.pathname.endsWith('/quiz') && url.pathname !== new URL(editor).pathname)
  const copy = await numberIn(admin.url(), /\/lessons\/(\d+)\/quiz/)
  await expect(admin.getByTestId('quiz-question')).toHaveCount(5)
  await expect(first).toContainText(corrected)
  await expect(edit).toBeEnabled()
  const versions = () =>
    fixtureSql(`SELECT l.id,l.content_status,i.question_text FROM lessons l
      JOIN quizzes q ON q.lesson_id=l.id JOIN quiz_questions i ON i.quiz_id=q.id
      WHERE l.id IN (${lesson},${copy}) AND i.sort_order=1
      ORDER BY l.id`)
      .trim()
      .split(/\r?\n/)
  expect(versions()).toEqual([`${lesson}\tPUBLISHED\t${original}`, `${copy}\tDRAFT\t${corrected}`])
  await admin.goBack()
  await expect(admin).toHaveURL(editor)
  await expect(admin.getByTestId('copy-lesson')).toBeVisible()
  await expect(waiting).toHaveCount(0)
  await expect(first).toContainText(original)
  await admin.goForward()
  await expect(first).toContainText(corrected)
  await publish.click()
  await admin.getByTestId('publish-confirm').click()
  await admin.getByTestId('open-class').click()
  await admin.getByTestId('edit-lesson-' + lesson).click()
  await admin.getByTestId('archive-lesson').click()
  await admin.getByTestId('confirm-dialog-confirm').click()
  await expect(admin.getByTestId('restore-lesson')).toBeVisible()
  expect(versions()).toEqual([`${lesson}\tARCHIVED\t${original}`, `${copy}\tPUBLISHED\t${corrected}`])

  await page.reload()
  const oldLesson = page.locator('a.student-class-lesson[href$="/lessons/' + lesson + '"]')
  const replacement = page.locator('a.student-class-lesson[href$="/lessons/' + copy + '"]')
  await expect(oldLesson).toContainText('No longer available · results')
  await expect(replacement).toContainText('Not started')
  await oldLesson.click()
  await expect(page.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
  await expect(page.getByTestId('quiz-start')).toHaveCount(0)
  await page
    .locator('main a[href$="/attempts/' + attempt + '"]')
    .first()
    .click()
  await expect(page.getByRole('definition')).toHaveText('4 out of 5 (80%)')
  await expect(page.locator('.quiz-review-item')).toContainText(original)
  await expect(page.getByRole('button', { name: 'Retake quiz' })).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course }).click()
  await replacement.click()
  await page.getByTestId('quiz-start').click()
  await expect(page.locator('.class-quiz-question h2')).toHaveText(corrected)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('quiz-start')).toHaveText('Start quiz')
  expect(record()).toBe(submitted)
})

test('an old class page closes Add lesson after another admin session deletes the draft', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const name = 'Short conversation workshop'
  const unit = 'First conversation'
  await openLibrary(page)
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(name)
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(name)
  const course = await numberIn(page.url(), /\/classes\/(\d+)/)
  const dialog = page.getByTestId('unit-dialog')
  const addLesson = page.getByRole('button', { name: 'Add lesson to ' + unit })
  await page.getByTestId('add-first-unit').click()
  await dialog.getByRole('textbox').fill(unit)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await addLesson.click()
  await dialog.getByRole('textbox').fill('Introductions')
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue('Introductions')
  const lesson = await numberIn(page.url(), /\/lessons\/(\d+)/)
  await page.getByRole('link', { name, exact: true }).click()
  await expect(page.getByTestId('class-lesson')).toHaveCount(1)

  const admin = otherDevice.page
  await openLibrary(admin)
  const search = admin.locator('#admin-classes-search')
  await search.fill(name)
  await search.press('Enter')
  await admin.getByRole('link', { name: 'Open ' + name, exact: true }).click()
  await expect(admin.getByTestId('class-lesson')).toContainText('Introductions')
  await admin.getByTestId('delete-class').click()
  await admin.getByTestId('confirm-dialog-confirm').click()
  await expect(admin).toHaveURL(/\/admin\/content(?:\?|$)/)
  const records = () =>
    fixtureSql(`SELECT (SELECT COUNT(*) FROM course_packages WHERE id=${course}),
      (SELECT COUNT(*) FROM learning_modules WHERE course_package_id=${course}),
      (SELECT COUNT(*) FROM lessons WHERE id=${lesson} OR title='Conversation after deletion')`).trim()
  expect(records()).toBe('0\t0\t0')
  await addLesson.click()
  await dialog.getByRole('textbox').fill('Conversation after deletion')
  expectedConsoleErrors.push(failedWith(404))
  const rejected = page.waitForResponse(/\/admin\/units\/\d+\/lessons(?:\?|$)/)
  await dialog.getByTestId('unit-dialog-confirm').click()
  expect((await rejected).status()).toBe(404)
  const missing = page.locator('.state-panel')
  await expect(missing).toContainText('Class was not found.')
  await expect(dialog).toHaveCount(0)
  await expect(addLesson).toHaveCount(0)
  await missing.getByRole('link').click()
  await expect(page).toHaveURL('/admin/content')
  await page.reload()
  await expect(page.getByTestId('admin-classes-new')).toBeVisible()
  expect(records()).toBe('0\t0\t0')
})

test('matching the first answer in a stale quiz tab does not permit discarding the second answer', async ({
  page,
  expectedConsoleErrors,
}) => {
  const student = await join(page, MY_CLASS, 'same-choice-tabs')
  await page.getByRole('link', { name: /^Meeting Classmates(?: on campus)? Not started/ }).click()
  const start = page.getByTestId('quiz-start')
  const [other] = await Promise.all([
    page.context().waitForEvent('page'),
    start.click({ modifiers: ['ControlOrMeta'] }),
  ])
  const first = (tab: Page) => tab.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })
  await expect(first(other)).toBeVisible()
  await expect(first(other)).not.toBeChecked()
  await start.click()
  await expect(first(page)).toBeVisible()
  await expect(first(page)).not.toBeChecked()
  const answer = /\/quiz-attempts\/\d+\/answers\?/
  for (const pick of CLASSMATES_QUIZ.slice(0, 2)) {
    const saved = other.waitForResponse(answer)
    await other.getByRole('radio', { name: pick.correct }).click()
    expect((await saved).status()).toBe(200)
    await other.getByTestId('quiz-next').click()
  }
  await expect(other.getByTestId('quiz-position')).toHaveText('Question 3 of 5')
  await other.close()
  const responses = () =>
    fixtureSql(`SELECT a.id,i.question_id,i.selected_option_id FROM quiz_attempts a
      JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
      WHERE a.student_id=${student} AND NOT a.submitted ORDER BY i.question_id`)
      .trim()
      .split(/\r?\n/)
  const saved = responses()
  expect(saved).toHaveLength(2)
  const replay = page.waitForResponse(answer)
  await first(page).click()
  expect((await replay).status()).toBe(200)
  const review = page.getByTestId('quiz-reload')
  await expect(review).toBeVisible()
  await page.getByTestId('focus-close').click()
  expectedConsoleErrors.push(CONFLICT)
  const discard = page.waitForResponse(/\/quiz-attempts\/\d+\?/)
  await page.getByTestId('confirm-dialog-confirm').click()
  expect((await discard).status()).toBe(409)
  await expect(page.getByTestId('confirm-dialog')).toBeHidden()
  expect(responses()).toEqual(saved)
  await review.click()
  await expect(first(page)).toBeChecked()
  await page.getByTestId('quiz-next').click()
  await expect(page.getByRole('radio', { name: CLASSMATES_QUIZ[1].correct })).toBeChecked()
  expect(responses()).toEqual(saved)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(start).toHaveText('Start quiz')
  expect(fixtureSql('SELECT COUNT(*) FROM quiz_attempts WHERE student_id=' + student).trim()).toBe('0')
})
