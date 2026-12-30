import type { Page } from '@playwright/test'

import type { AdminClassPage } from '../src/types/adminClasses'
import type { QuizSession, SavedAnswerReceipt } from '../src/types/classes'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { mailbox, startMailbox } from './localMailbox'
import { confirmedStudent } from './mailAccounts'
import { CLASSMATES_QUIZ, MY_CLASS } from './studentSupport'
import { expect, numberIn, requireFixture, resultOf, sidebar, signIn, signOut, test, waitForApi } from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

async function findCampus(page: Page) {
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await page.getByRole('link', { name: 'View class ' + MY_CLASS, exact: true }).click()
  await expect(page.getByTestId('join-class')).toBeEnabled()
}

async function openCampus(page: Page) {
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS, exact: true }).click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
}

test('a published unit rename reaches the public preview and enrolled roster without replacing its lessons', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).getByRole('link', { name: 'Content' }).click()
  await admin.getByTestId('admin-classes-type').selectOption('CLASS')
  await admin.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  await search.fill(MY_CLASS)
  await search.press('Enter')
  await admin.getByRole('link', { name: 'Open ' + MY_CLASS, exact: true }).click()
  await expect(admin.locator('h1')).toHaveText(MY_CLASS)
  const id = await numberIn(admin.url(), /\/classes\/(\d+)/)
  const adminId = userId(E2E_ACCOUNTS.admin.email)
  const firstTitle = 'First Conversations'
  const changedTitle = 'Introducing yourself on campus'
  const secondTitle = 'Campus Life'
  const units = admin.getByTestId('class-unit')
  await expect(units.locator('h3')).toHaveText([firstTitle, secondTitle])
  const first = units.first()
  const unitId = Number(
    fixtureSql(`SELECT id FROM learning_modules WHERE course_package_id=${id} ORDER BY sort_order,id LIMIT 1`),
  )
  expect(unitId).toBeGreaterThan(0)
  const stored = () =>
    fixtureSql(`SELECT id,title FROM learning_modules WHERE course_package_id=${id} ORDER BY sort_order,id`)
      .trim()
      .split(/\r?\n/)
  const original = stored()
  expect(original).toHaveLength(2)
  expect(original[0]).toBe(unitId + '\t' + firstTitle)
  const lessonOrder = () =>
    fixtureSql(`SELECT l.id,l.module_id,l.unit_position,l.title,l.content_status FROM lessons l
    JOIN learning_modules u ON u.id=l.module_id WHERE u.course_package_id=${id}
    ORDER BY u.sort_order,l.unit_position,l.id`)
      .trim()
      .split(/\r?\n/)
  const lessons = lessonOrder()
  expect(lessons).toHaveLength(5)
  const audits = () =>
    fixtureSql(`SELECT id,description FROM audit_logs WHERE target_id=${id} AND target_type='CoursePackage'
    AND actor_user_id=${adminId} AND action_type='ADMIN_CLASS_UNIT_RENAME' ORDER BY id`)
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
  const previousLogs = audits()
  async function rename(from: string, to: string) {
    await first.getByRole('button', { name: 'Rename ' + from, exact: true }).click()
    const dialog = admin.getByTestId('unit-dialog')
    await expect(dialog.getByRole('textbox')).toHaveValue(from)
    await dialog.getByRole('textbox').fill(to)
    const updated = waitForApi(admin, 'PUT', '/admin/units/' + unitId)
    await dialog.getByTestId('unit-dialog-confirm').click()
    const response = await updated
    expect(response.request().postDataJSON()).toMatchObject({ title: to })
    const saved = await resultOf<AdminClassPage>(response)
    expect(saved.id).toBe(id)
    expect(saved.status).toBe('PUBLISHED')
    expect(saved.units[0]).toMatchObject({ id: unitId, title: to })
    await expect(dialog).toBeHidden()
    await expect(units.locator('h3')).toHaveText([to, secondTitle])
    await admin.reload()
    await expect(units.locator('h3')).toHaveText([to, secondTitle])
    expect(stored()).toEqual([unitId + '\t' + to, original[1]])
    expect(lessonOrder()).toEqual(lessons)
    const history = audits()
    expect(history).toHaveLength(previousLogs.length + (to === firstTitle ? 2 : 1))
    expect(history.at(-1)).toContain('"' + from + '"')
    expect(history.at(-1)).toContain('"' + to + '"')
  }

  await page.goto('/')
  await page.getByRole('main').getByRole('link', { name: 'Explore classes' }).click()
  await page.getByRole('link', { name: MY_CLASS, exact: true }).click()
  const preview = page.locator('.pub-class-unit h3')
  const names = page.locator('.pub-class-lesson .row-list-title')
  const headings = (name: string) => ['Unit 1: ' + name, 'Unit 2: ' + secondTitle]
  await expect(preview).toHaveText(headings(firstTitle))
  await expect(names).toHaveCount(5)
  const schedule = await names.allTextContents()
  const joined = page.locator('.student-class-unit h2')
  try {
    await rename(firstTitle, changedTitle)
    await page.reload()
    await expect(preview).toHaveText(headings(changedTitle))
    await expect(names).toHaveText(schedule)
    const learner = await confirmedStudent(page, 'Campus Reader', 'unit-retained')
    await findCampus(page)
    await expect(joined).toHaveText(headings(changedTitle))
    await expect(page.locator('.student-class-locked .row-list-title')).toHaveText(schedule)
    await page.getByTestId('join-class').click()
    await openCampus(page)
    await expect(joined).toHaveText(headings(changedTitle))
    await expect(page.locator('a.student-class-lesson .row-list-title')).toHaveText(schedule)
    expect(
      fixtureSql(`SELECT course_package_id FROM class_enrolments WHERE student_id=${studentId(learner.email)}`).trim(),
    ).toBe(String(id))
  } finally {
    if ((await first.locator('h3').innerText()) === changedTitle) await rename(changedTitle, firstTitle)
  }
  expect(stored()).toEqual(original)
  await page.reload()
  await expect(joined).toHaveText(headings(firstTitle))
  await expect(page.locator('a.student-class-lesson .row-list-title')).toHaveText(schedule)
  await page.getByTestId('continue-class').click()
  await expect(page.locator('h1')).toHaveText('Meeting Classmates')
})

async function begin(page: Page, resume: boolean) {
  const start = page.getByTestId('quiz-start')
  await expect(start).toHaveText(resume ? 'Resume quiz' : 'Start quiz')
  const opened = waitForApi(page, 'POST', /\/students\/classes\/quizzes\/\d+\/attempts$/)
  await start.click()
  const session = await resultOf<QuizSession>(opened)
  expect(session.quiz.lessonTitle).toBe('Meeting Classmates')
  await expect(page.getByTestId('quiz-position')).toHaveText('Question 1 of 5')
  return session
}

test('requested quiz hints are read-only while the answer survives pause, sign-out and submission', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const learner = await confirmedStudent(page, 'Campus Reader', 'hint-retained')
  const student = studentId(learner.email)
  await page.getByTestId('topbar-account').click()
  const onRequest = page.getByTestId('hint-mode-on-request')
  await onRequest.click()
  await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
  expect(fixtureSql(`SELECT hint_mode FROM student_profiles WHERE id=${student}`).trim()).toBe('ON_REQUEST')

  await findCampus(page)
  await page.getByTestId('join-class').click()
  await openCampus(page)
  await page.getByTestId('continue-class').click()
  await expect(page.locator('h1')).toHaveText('Meeting Classmates')
  const lesson = await numberIn(page.url(), /\/lessons\/(\d+)/)
  const session = await begin(page, false)
  expect(session.answers).toHaveLength(0)
  expect(session.quiz.lessonId).toBe(lesson)
  const attempt = session.attemptId
  const path = '/students/classes/quiz-attempts/' + attempt
  const stored = () =>
    fixtureSql(`SELECT a.id,a.submitted+0,a.score,a.max_score,a.updated_at,
    COALESCE((SELECT GROUP_CONCAT(CONCAT(i.question_id,'=',i.selected_option_id) ORDER BY i.id)
      FROM quiz_attempt_answers i WHERE i.quiz_attempt_id=a.id),'-')
    FROM quiz_attempts a WHERE a.student_id=${student} ORDER BY a.id`)
      .trim()
      .split('\t')
  const empty = stored()
  expect(empty).toEqual([String(attempt), '0', 'NULL', 'NULL', expect.any(String), '-'])

  // The hint is authored content. Its POST returns the saved wording, and must not
  // select an answer, score a question or advance the attempt's version.
  const show = page.getByTestId('class-hint-show')
  const panel = page.getByTestId('class-hint')
  const next = page.getByTestId('quiz-next')
  async function ask(index: number, expected: string) {
    const question = requireFixture(session.questions[index], 'question with a hint')
    expect(question.hasHint).toBe(true)
    const message = fixtureSql(`SELECT HEX(q.hint) FROM quiz_questions q JOIN quizzes z ON z.id=q.quiz_id
      JOIN quiz_attempts a ON a.quiz_id=z.id WHERE a.id=${attempt} AND a.student_id=${student}
      AND z.lesson_id=${lesson} AND z.hints_allowed AND q.id=${question.id} AND q.sort_order=${index + 1}`).trim()
    expect(Buffer.from(message, 'hex').toString('utf8')).toBe(expected)
    await expect(next).toBeDisabled()
    await expect(panel).toHaveCount(0)
    const before = stored()
    const pending = waitForApi(page, 'POST', path + '/hint')
    await show.click()
    const response = await pending
    expect(response.request().postDataJSON()).toEqual({ questionId: question.id })
    expect(await resultOf<{ hint: string }>(response)).toEqual({ hint: expected })
    await expect(panel.locator('.hint-panel-text')).toHaveText(expected)
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0)
    await expect(next).toBeDisabled()
    expect(stored()).toEqual(before)
  }

  await ask(0, '叫 means “to be called”. Say 我叫 + your name.')
  const answer = page.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })
  const saved = waitForApi(page, 'PUT', path + '/answers')
  await answer.click()
  const receipt = await resultOf<SavedAnswerReceipt>(saved)
  expect(receipt.questionId).toBe(session.questions[0]?.id)
  expect(receipt.optionId).toBeGreaterThan(0)
  await expect(answer).toBeChecked()
  await expect(next).toBeEnabled()
  const first = stored()
  expect(first).toEqual([
    String(attempt),
    '0',
    'NULL',
    'NULL',
    expect.any(String),
    receipt.questionId + '=' + receipt.optionId,
  ])
  expect(first[4]).not.toBe(empty[4])
  await page.getByTestId('focus-close').click()
  await page.getByTestId('quiz-pause').click()
  await expect(page.getByTestId('quiz-start')).toHaveText('Resume quiz')
  await signOut(page, learner)
  expect(stored()).toEqual(first)

  await signIn(page, learner)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await openCampus(page)
  await page.getByTestId('continue-class').click()
  const reopened = await begin(page, true)
  expect(reopened.attemptId).toBe(attempt)
  expect(reopened.updatedAt).toBe(receipt.updatedAt)
  expect(reopened.answers).toHaveLength(1)
  expect(reopened.answers[0]).toMatchObject({ questionId: receipt.questionId, optionId: receipt.optionId })
  await expect(answer).toBeChecked()
  await expect(show).toHaveCount(0)
  await expect(panel).toHaveCount(0)
  expect(stored()).toEqual(first)
  await next.click()
  await expect(page.getByTestId('quiz-position')).toHaveText('Question 2 of 5')
  await ask(1, '老师 is a teacher. Who learns from a teacher?')
  expect(stored()).toEqual(first)

  for (const [index, item] of CLASSMATES_QUIZ.entries()) {
    if (index === 0) continue
    await expect(page.getByTestId('quiz-position')).toHaveText('Question ' + (index + 1) + ' of 5')
    if (index === 2) {
      expect(session.questions[index]?.hasHint).toBe(false)
      await expect(show).toHaveCount(0)
      await expect(panel).toHaveCount(0)
    }
    await page.getByRole('radio', { name: item.correct }).click()
    await page.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  const final = stored()
  expect(final.slice(0, 4)).toEqual([String(attempt), '1', '10', '10'])
  expect(final[5]?.split(',')).toHaveLength(5)
  expect(final[5]?.split(',')[0]).toBe(first[5])
  await page.getByTestId('focus-close').click()
  await page.getByTestId('quiz-best').click()
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/attempts/' + attempt))
  await page.reload()
  await expect(page.getByRole('definition')).toHaveText('5 out of 5 (100%)')
  expect(stored()).toEqual(final)
})
