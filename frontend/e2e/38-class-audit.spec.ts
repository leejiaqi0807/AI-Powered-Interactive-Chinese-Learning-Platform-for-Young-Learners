import type { Locator, Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import {
  CLASSMATES_QUIZ,
  findClass,
  finishClassCards,
  matchClassmates,
  MY_CLASS,
  traceClassWord,
} from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  loseNextReply,
  postponeSetup,
  registerStudent,
  sidebar,
  signIn,
  test,
  toast,
} from './support'

async function enterLesson(page: Page, label: string) {
  const learner = await registerStudent(page, 'Campus Learner', label)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await (await findClass(page, MY_CLASS)).click()
  const student = studentId(learner.email)
  const joined = page.waitForResponse(/\/students\/classes\/\d+\/join\?/)
  await page.getByTestId('join-class').click()
  expect((await joined).status()).toBe(200)
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS }).click()
  await page.getByRole('link', { name: /^Meeting Classmates(?: on campus)? Not started/ }).click()
  await expect(page.getByTestId('quiz-start')).toBeVisible()
  const lesson = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(lesson).toBeGreaterThan(0)
  return { learner, student, lesson }
}

/** Open the same link a desktop user can open in a second tab. */
async function inTab(link: Locator) {
  const opened = link.page().context().waitForEvent('page')
  await link.click({ modifiers: ['ControlOrMeta'] })
  return opened
}

function attempts(student: number) {
  return fixtureSql(`
    SELECT a.id,a.submitted+0,COUNT(i.id)
    FROM quiz_attempts a LEFT JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
    WHERE a.student_id=${student} GROUP BY a.id ORDER BY a.id`).trim()
}

async function choose(page: Page, choice: RegExp) {
  const option = page.getByRole('radio', { name: choice })
  const saved = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
  await option.click()
  expect((await saved).status()).toBe(200)
  await expect(option).toBeChecked()
}

test('clearing one saved choice detects another tab’s edit, retries a lost reply, then resumes and discards only that attempt', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT, CONNECTION_RESET)
  const { student } = await enterLesson(page, 'clear-choice')
  const start = page.getByTestId('quiz-start')
  const second = await inTab(start)
  await choose(second, CLASSMATES_QUIZ[0].correct)
  const attempt = Number(attempts(student).split('\t')[0])
  expect(attempts(student)).toBe(`${attempt}\t0\t1`)
  await start.click()
  const first = page.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })
  await expect(first).toBeChecked()
  await second.getByTestId('quiz-next').click()
  await choose(second, CLASSMATES_QUIZ[1].correct)
  await second.close()
  const clear = page.getByRole('button', { name: 'Clear answer', exact: true })
  await expect(clear).toBeEnabled()
  const endpoint = /\/quiz-attempts\/\d+\/answers\/\d+\?/
  const refused = page.waitForResponse(endpoint)
  await clear.click()
  expect((await refused).status()).toBe(409)
  await expect(page.getByTestId('quiz-reload')).toBeVisible()
  expect(attempts(student)).toBe(`${attempt}\t0\t2`)
  await page.getByTestId('quiz-reload').click()
  await expect(first).toBeChecked()
  await loseNextReply(page, endpoint)
  await clear.click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(attempts(student)).toBe(`${attempt}\t0\t1`)
  const confirmed = page.waitForResponse(endpoint)
  await clear.click()
  expect((await confirmed).status()).toBe(200)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(first).not.toBeChecked()
  await expect(page.getByTestId('quiz-next')).toBeDisabled()
  await page.getByTestId('focus-close').click()
  await page.getByTestId('quiz-pause').click()
  await expect(start).toHaveText('Resume quiz')
  await page.reload()
  await start.click()
  await expect(first).not.toBeChecked()
  await choose(page, CLASSMATES_QUIZ[0].wrong)
  await page.getByTestId('quiz-next').click()
  const studentAnswer = page.getByRole('radio', { name: CLASSMATES_QUIZ[1].correct })
  await expect(studentAnswer).toBeChecked()
  expect(attempts(student)).toBe(`${attempt}\t0\t2`)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(start).toHaveText('Start quiz')
  expect(attempts(student)).toBe('')
  expect(fixtureSql(`SELECT COUNT(*) FROM quiz_attempt_answers WHERE quiz_attempt_id=${attempt}`).trim()).toBe('0')
})

test('leaving a class closes all its active work without losing confirmed answers on rejoining', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const { student } = await enterLesson(page, 'leave-across-tabs')
  const quiz = await inTab(page.getByTestId('quiz-start'))
  await choose(quiz, CLASSMATES_QUIZ[0].correct)
  const saved = attempts(student)
  const cards = await inTab(page.locator('a.student-lesson-activity[href*="/flashcards/"]'))
  await cards.getByRole('button', { name: /Show meaning$/ }).click()
  await expect(cards.locator('.class-flashcard-meaning')).toBeVisible()
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: MY_CLASS }).click()
  await page.getByTestId('leave-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/classes')
  const membership = () => fixtureSql(`SELECT COUNT(*) FROM class_enrolments WHERE student_id=${student}`).trim()
  expect(membership()).toBe('0')
  await expect(quiz.getByRole('radio')).toHaveCount(0)
  await expect(cards.locator('.class-flashcard')).toHaveCount(0)
  await expect(quiz.getByRole('main').getByRole('link', { name: 'Find classes' })).toBeVisible()
  await expect(cards.getByTestId('system-join')).toBeVisible()
  expect(attempts(student)).toBe(saved)
  await cards.getByTestId('system-join').click()
  await expect(cards.locator('.class-flashcard-word')).toBeVisible()
  expect(membership()).toBe('1')
  await quiz.reload()
  await expect(quiz.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })).toBeChecked()
  expect(attempts(student)).toBe(saved)
  await quiz.getByTestId('focus-close').click()
  await quiz.getByTestId('confirm-dialog-confirm').click()
  await expect(quiz.getByTestId('quiz-start')).toHaveText('Start quiz')
  expect(attempts(student)).toBe('')
})

test('an open set keeps its place while another tab finishes tracing, then leads to matching and closes the lesson', async ({
  page,
}) => {
  const { student, lesson } = await enterLesson(page, 'next-activity')
  const cards = await inTab(page.getByTestId('lesson-next'))
  await cards.getByTestId('flashcard-next').click()
  await cards.getByRole('button', { name: /Show meaning$/ }).click()
  await page.locator('a.student-lesson-activity[href*="/tracing/"]').click()
  await traceClassWord(page, '名字')
  await expect(page.getByTestId('activity-done')).toBeVisible()
  await expect(cards.locator('.class-flashcard-meaning')).toContainText('My name is Amira.')
  await cards.getByRole('button', { name: 'Previous' }).click()
  await finishClassCards(cards)
  await expect(cards.getByTestId('activity-done')).toBeVisible()
  const next = cards.getByRole('link', { name: 'Next activity' })
  await expect(next).toHaveAttribute('href', /\/activities\/matching\//)
  await next.click()
  await matchClassmates(cards)
  await cards.getByTestId('finish-lesson').click()
  await expect(cards.locator('.class-page-header')).toContainText('3 of 4 steps')
  await cards.getByTestId('lesson-next').click()
  for (const [index, answer] of CLASSMATES_QUIZ.entries()) {
    await choose(cards, answer.correct)
    await cards.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(cards.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  await cards.getByTestId('quiz-result-next').click()
  await expect(cards.locator('.class-page-header')).toContainText('Completed · 4 of 4 steps')
  await cards.reload()
  await expect(cards.locator('.class-page-header')).toContainText('Completed · 4 of 4 steps')
  expect(
    fixtureSql(`SELECT COUNT(*),SUM(times_completed) FROM class_activity_completions
    WHERE student_id=${student} AND lesson_id=${lesson}`).trim(),
  ).toBe('3\t3')
  expect(
    fixtureSql(`SELECT completed+0 FROM lesson_progress WHERE student_id=${student} AND lesson_id=${lesson}`).trim(),
  ).toBe('1')
})

test('two editors merge unrelated changes, protect conflicting titles and leave a deleted draft safely', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT, failedWith(404))
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  const className = 'Shared workshop'
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(className)
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(className)
  const id = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(id).toBeGreaterThan(0)
  const dialog = page.getByTestId('unit-dialog')
  await page.getByTestId('add-first-unit').click()
  await dialog.getByRole('textbox').fill('Workshop unit')
  await dialog.getByTestId('unit-dialog-confirm').click()
  await page.getByRole('button', { name: 'Add lesson to Workshop unit' }).click()
  await dialog.getByRole('textbox').fill('Discussing plans')
  await dialog.getByTestId('unit-dialog-confirm').click()
  const title = page.locator('#lesson-title')
  await expect(title).toHaveValue('Discussing plans')
  const path = new URL(page.url()).pathname
  const lesson = Number(path.split('/').at(-1))
  expect(lesson).toBeGreaterThan(0)
  const overview = await inTab(page.getByRole('link', { name: className, exact: true }))
  await expect(overview.getByTestId('class-lesson')).toHaveCount(1)
  await title.fill('Discussing weekend plans')
  const peer = await inTab(page.getByRole('link', { name: /^Quiz/ }))
  await peer.getByTestId('quiz-hints').check()
  await expect(toast(peer, 'Hint setting saved.')).toBeVisible()
  await page.getByTestId('save-draft').click()
  await expect(toast(page, 'Draft saved.')).toBeVisible()
  const content = () =>
    fixtureSql(
      `SELECT l.title,q.hints_allowed+0 FROM lessons l JOIN quizzes q ON q.lesson_id=l.id WHERE l.id=${lesson}`,
    ).trim()
  expect(content()).toBe('Discussing weekend plans\t1')
  await peer
    .locator('main a[href="' + path + '"]')
    .last()
    .click()
  await expect(peer).toHaveURL(path)
  await peer.reload()
  const peerTitle = peer.locator('#lesson-title')
  await expect(peerTitle).toHaveValue('Discussing weekend plans')
  await peerTitle.fill('Plans for Sunday')
  await title.fill('Plans for Saturday')
  await page.getByTestId('save-draft').click()
  await expect(page.locator('h1')).toHaveText('Plans for Saturday')
  await peer.getByTestId('save-draft').click()
  await expect(peer.getByTestId('review-saved')).toBeVisible()
  await expect(peerTitle).toHaveValue('Plans for Sunday')
  expect(content()).toBe('Plans for Saturday\t1')
  await peer.getByTestId('review-saved').click()
  await expect(peerTitle).toHaveValue('Plans for Saturday')
  await peerTitle.fill('Local changes to copy')
  await overview.reload()
  await expect(overview.getByTestId('class-lesson')).toContainText('Plans for Saturday')
  await overview.getByTestId('delete-class').click()
  await overview.getByTestId('confirm-dialog-confirm').click()
  await expect(overview).toHaveURL(/\/admin\/content(?:\?|$)/)
  const deleted = peer.waitForResponse(
    (response) => response.url().includes('/admin/lessons/') && response.status() === 404,
  )
  await peer.getByTestId('save-draft').click()
  await deleted
  await expect(peerTitle).toHaveValue('Local changes to copy')
  await expect(peer.getByTestId('retry-save')).toHaveCount(0)
  await expect(peer.getByTestId('save-draft')).toBeDisabled()
  const classes = peer.locator('.data-notice').getByRole('link', { name: 'Classes' })
  await classes.click()
  await peer.getByTestId('confirm-dialog-cancel').click()
  await expect(peerTitle).toHaveValue('Local changes to copy')
  await classes.click()
  await peer.getByTestId('confirm-dialog-confirm').click()
  await expect(peer).toHaveURL('/admin/content')
  await peer.reload()
  await expect(peer.getByTestId('admin-classes-row').filter({ hasText: className })).toHaveCount(0)
  expect(
    fixtureSql(`SELECT (SELECT COUNT(*) FROM course_packages WHERE id=${id}),
    (SELECT COUNT(*) FROM learning_modules WHERE course_package_id=${id}),
    (SELECT COUNT(*) FROM lessons WHERE id=${lesson}),
    (SELECT COUNT(*) FROM quizzes WHERE lesson_id=${lesson})`).trim(),
  ).toBe('0\t0\t0\t0')
})

test('an administrator withdraws and restores a live lesson while a learner has an open quiz and cards', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const { student, lesson } = await enterLesson(page, 'archived-in-progress')
  const cards = await inTab(page.locator('a.student-lesson-activity[href*="/flashcards/"]'))
  await expect(cards.locator('.class-flashcard-word')).toBeVisible()
  await page.getByTestId('quiz-start').click()
  await choose(page, CLASSMATES_QUIZ[0].correct)
  const original = attempts(student)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content')
  await admin.getByTestId('admin-classes-type').selectOption('LESSON')
  await admin.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  await search.fill('Meeting Classmates')
  await search.press('Enter')
  await admin.getByTestId('admin-classes-row').filter({ hasText: 'Meeting Classmates' }).getByRole('link').click()
  await expect(admin.locator('#lesson-title')).toHaveValue(/^Meeting Classmates/)
  const status = () => fixtureSql(`SELECT content_status FROM lessons WHERE id=${lesson}`).trim()
  await admin.getByTestId('archive-lesson').click()
  await admin.getByTestId('confirm-dialog-confirm').click()
  await expect(admin.getByTestId('restore-lesson')).toBeVisible()
  try {
    expect(status()).toBe('ARCHIVED')
    const refused = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
    await page.getByRole('radio', { name: CLASSMATES_QUIZ[0].wrong }).click()
    expect((await refused).status()).toBe(409)
    await finishClassCards(cards)
    for (const tab of [page, cards]) {
      await expect(tab.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
      await expect(tab.getByRole('button', { name: 'Try again' })).toHaveCount(0)
      await tab.getByRole('main').getByRole('link', { name: 'Open class', exact: true }).click()
      await expect(tab.locator('h1')).toHaveText(MY_CLASS)
    }
    expect(attempts(student)).toBe(original)
    expect(fixtureSql(`SELECT COUNT(*) FROM class_activity_completions WHERE student_id=${student}`).trim()).toBe('0')
  } finally {
    await admin.getByTestId('restore-lesson').click()
    await expect(admin.getByTestId('archive-lesson')).toBeVisible()
  }
  expect(status()).toBe('PUBLISHED')
  await page.reload()
  await page.getByRole('link', { name: /^Meeting Classmates/ }).click()
  await expect(page.getByTestId('quiz-start')).toHaveText('Resume quiz')
  await page.getByTestId('quiz-start').click()
  await expect(page.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })).toBeChecked()
  expect(attempts(student)).toBe(original)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('quiz-start')).toHaveText('Start quiz')
  expect(attempts(student)).toBe('')
})

test('retaking after leaving on another device closes the stale score until the same learner rejoins', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const { learner, student } = await enterLesson(page, 'leave-before-retake')
  await page.getByTestId('quiz-start').click()
  for (const [index, answer] of CLASSMATES_QUIZ.entries()) {
    await choose(page, index === 0 ? answer.wrong : answer.correct)
    await page.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  const result = page.getByTestId('quiz-result')
  await expect(result).toContainText('4 out of 5 (80%)')
  const retake = page.getByRole('button', { name: 'Retake quiz' })
  await expect(retake).toBeEnabled()
  await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
  const attempt = Number(new URL(page.url()).searchParams.get('attempt'))
  expect(attempts(student)).toBe(`${attempt}\t1\t5`)
  const second = otherDevice.page
  await signIn(second, learner, '/student/classes')
  await second.getByRole('link', { name: 'Open class: ' + MY_CLASS }).click()
  await second.getByTestId('leave-class').click()
  await second.getByTestId('confirm-dialog-confirm').click()
  await expect(second).toHaveURL('/student/classes')
  const refused = page.waitForResponse(/\/students\/classes\/quizzes\/\d+\/attempts$/)
  await retake.click()
  expect((await refused).status()).toBe(409)
  await expect(result).toHaveCount(0)
  await expect(retake).toHaveCount(0)
  expect(attempts(student)).toBe(`${attempt}\t1\t5`)
  await page.getByRole('main').getByRole('link', { name: 'Find classes' }).click()
  await (await findClass(page, MY_CLASS)).click()
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS }).click()
  await page.getByRole('link', { name: /^Meeting Classmates/ }).click()
  await page.getByTestId('quiz-best').click()
  await expect(page).toHaveURL(new RegExp('/attempts/' + attempt + '$'))
  await expect(page.getByRole('definition')).toHaveText('4 out of 5 (80%)')
  expect(attempts(student)).toBe(`${attempt}\t1\t5`)
})

const vocabulary = [
  ['早', 'zǎo', 'early'],
  ['午', 'wǔ', 'noon'],
  ['晚', 'wǎn', 'late'],
  ['夜', 'yè', 'night'],
  ['天', 'tiān', 'day'],
] as const

async function fillTerm(row: Locator, term: (typeof vocabulary)[number]) {
  for (const [column, value] of term.entries()) await row.locator('input').nth(column).fill(value)
}

async function addChoice(admin: Page, number: number) {
  const [hanzi, , meaning] = vocabulary[number]!
  await admin.getByTestId(number === 0 ? 'add-first-question' : 'add-question').click()
  const drawer = admin.getByRole('dialog')
  await drawer.locator('select').selectOption('MULTIPLE_CHOICE')
  await drawer.locator('textarea[id$="-text"]').fill('Which character means ' + meaning + '?')
  const options = drawer.getByTestId('answer-row')
  await options.nth(0).locator('textarea').fill(hanzi)
  await options.nth(1).locator('textarea').fill('月')
  await options.nth(0).getByRole('radio').check()
  await admin.getByTestId('question-save').click()
  await expect(admin.getByTestId('quiz-question')).toHaveCount(number + 1)
}

async function authorLesson(admin: Page, index: number) {
  const term = vocabulary[index]!
  const next = vocabulary[index + 1]!
  const name = 'Reading ' + term[0]
  await admin
    .getByTestId('class-unit')
    .nth(Math.floor(index / 2))
    .locator('.class-unit-add button')
    .click()
  const dialog = admin.getByTestId('unit-dialog')
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(admin.locator('#lesson-title')).toHaveValue(name)
  await admin.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button').click()
  await fillTerm(admin.locator('.lesson-phrases [data-row-item]'), term)
  await admin.getByTestId('save-draft').click()
  await expect(admin.locator('#lesson-video-file')).toBeEnabled()
  await expect(admin.getByTestId('save-draft')).toBeDisabled()
  await admin.locator('#lesson-video-file').setInputFiles('e2e/fixtures/Playback.webm')
  await expect(admin.locator('.lesson-video-file')).toContainText('Playback')
  await admin.getByRole('link', { name: /^Activities/ }).click()
  const drawer = admin.getByTestId('activity-drawer')
  const save = drawer.getByRole('button', { name: 'Save activity' })
  for (const [position, title] of ['Recall', 'Write', 'Pair'].entries()) {
    await admin.getByTestId('add-activity-' + (position + 1)).click()
    await drawer.getByTestId('activity-title').fill(title + ' ' + term[0])
    const rows = drawer.locator('[data-row-item]')
    if (position === 0) {
      await rows.first().locator('[data-row-remove]').click()
      await expect(drawer.getByTestId('no-cards')).toBeVisible()
    } else {
      await fillTerm(rows.first(), term)
      if (position === 2) await fillTerm(rows.last(), next)
    }
    await save.click()
    await expect(drawer).toBeHidden()
    if (!index && !position) {
      const slot = admin.getByTestId('activity-slot').first()
      await slot.getByRole('button').click()
      await expect(drawer.getByTestId('no-cards')).toBeVisible()
      await drawer.getByTestId('activity-title').fill('Remember 早')
      await save.click()
      await expect(slot).toContainText('Remember 早')
    }
  }
  await admin.getByRole('link', { name: /^Quiz/ }).click()
  const publish = admin.getByTestId('open-publish')
  const hints = admin.getByTestId('quiz-hints')
  if (!index) {
    await hints.check()
    await expect(hints).toBeEnabled()
    await hints.uncheck()
    await expect(hints).toBeEnabled()
    await hints.check()
    await expect(hints).toBeEnabled()
    await admin.reload()
    await expect(hints).toBeChecked()
    await expect(publish).toBeDisabled()
  }
  for (const number of vocabulary.keys()) {
    await expect(publish).toBeDisabled()
    await addChoice(admin, number)
    if (!index && !number) {
      await admin.getByRole('button', { name: 'Edit question 1', exact: true }).click()
      const explanation = admin.getByRole('dialog').locator('textarea[id$="-explanation"]')
      await explanation.fill('The beginning of the day.')
      await admin.getByTestId('question-save').click()
      await expect(explanation).toBeHidden()
      await admin.getByRole('button', { name: 'Edit question 1', exact: true }).click()
      await expect(explanation).toHaveValue('The beginning of the day.')
      await admin.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
      await admin.getByRole('button', { name: 'Delete question 1', exact: true }).click()
      await expect(admin.getByTestId('quiz-question')).toHaveCount(0)
      await addChoice(admin, 0)
    }
  }
  await expect(admin.getByTestId('add-question')).toBeDisabled()
  await publish.click()
  await admin.getByTestId('publish-confirm').click()
  await admin.getByTestId('open-class').click()
  await expect(admin.getByTestId('class-lesson')).toHaveCount(index + 1)
}

test('from a private two-unit draft to a published course, a first member can clear, resume and discard a new choice quiz', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(270_000)
  expectedConsoleErrors.push(CONFLICT, CONNECTION_RESET)
  const admin = otherDevice.page
  const title = 'Time of day in Mandarin'
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content')
  await admin.getByTestId('admin-classes-new').click()
  const form = admin.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(title)
  await form.locator('textarea').fill('Describe a day on campus.')
  await form.locator('select[id$="-theme"]').selectOption({ index: 1 })
  await form.getByTestId('new-class-create').click()
  await expect(admin.locator('h1')).toHaveText(title)
  const course = Number(new URL(admin.url()).pathname.split('/').at(-1))
  expect(course).toBeGreaterThan(0)
  const classStatus = () => fixtureSql(`SELECT content_status FROM course_packages WHERE id=${course}`).trim()
  const lessons = () =>
    fixtureSql(`
    SELECT COUNT(DISTINCT m.id),COUNT(DISTINCT l.id),COUNT(DISTINCT q.id),COUNT(i.id)
    FROM learning_modules m JOIN lessons l ON m.id=l.module_id JOIN quizzes q ON l.id=q.lesson_id
    JOIN quiz_questions i ON q.id=i.quiz_id WHERE m.course_package_id=${course}
    AND l.content_status='PUBLISHED' AND q.content_status='PUBLISHED'`).trim()
  const publish = admin.getByTestId('publish-class')
  const learner = await registerStudent(page, 'Campus Reader', 'first-reader')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  for (const [index, unit] of ['Morning', 'Evening'].entries()) {
    await admin.getByTestId(index ? 'add-unit' : 'add-first-unit').click()
    const dialog = admin.getByTestId('unit-dialog')
    await dialog.getByRole('textbox').fill(unit)
    await dialog.getByTestId('unit-dialog-confirm').click()
    await expect(admin.getByTestId('class-unit')).toHaveCount(index + 1)
    for (const n of [0, 1]) {
      await expect(publish).toBeDisabled()
      await authorLesson(admin, index * 2 + n)
    }
    if (index === 0) await expect(publish).toBeDisabled()
    expect(lessons()).toBe(index === 0 ? '1\t2\t2\t10' : '2\t4\t4\t20')
    expect(classStatus()).toBe('DRAFT')
    await page.reload()
    await expect(await findClass(page, title)).toHaveCount(0)
  }
  await publish.click()
  await admin.getByTestId('publish-class-confirm').click()
  await expect(admin.getByTestId('archive-class')).toBeVisible()
  expect(classStatus()).toBe('PUBLISHED')
  await page.reload()
  await (await findClass(page, title)).click()
  await expect(page.getByTestId('class-preview-facts')).toContainText('join to open the lessons')
  await expect(page.locator('.student-class-locked')).toHaveCount(4)
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + title }).click()
  await expect(page.getByRole('main')).toContainText('Reading 夜')
  await page.getByRole('link', { name: 'Reading 早 Not started' }).click()
  await expect(page.getByTestId('video-play')).toBeVisible()
  const lesson = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(lesson).toBeGreaterThan(0)
  const videoProgress = () =>
    fixtureSql(`SELECT f.file_name,p.completed+0 FROM video_progress p
    JOIN recorded_lesson_videos v ON v.id=p.recorded_video_id JOIN uploaded_files f ON f.id=v.uploaded_file_id
    WHERE v.lesson_id=${lesson} AND p.student_id=${student}`).trim()
  expect(videoProgress()).toBe('')
  await loseNextReply(page, '**/students/classes/lessons/*/video/watched*')
  const stream = page.waitForResponse(/\/video\/\d+\/stream$/)
  const refreshed = page.waitForResponse((r) => r.url().endsWith('/students/classes/lessons/' + lesson))
  await page.getByTestId('video-play').click()
  expect((await stream).headers()['content-type']).toContain('video/webm')
  expect((await refreshed).status()).toBe(200)
  await page.getByTestId('video-close').click()
  await expect(page.locator('.lesson-video')).toContainText('Watched')
  await page.reload()
  await expect(page.locator('.lesson-video')).toContainText('Watched')
  expect(videoProgress()).toBe('Playback.webm\t1')
  const cards = await inTab(page.getByTestId('lesson-next'))
  await expect(cards.locator('h1')).toHaveText('Remember 早')
  await expect(cards.locator('.class-flashcard-word')).toHaveText('早')
  await finishClassCards(cards)
  await expect(cards.getByTestId('activity-done')).toBeVisible()
  await cards.close()
  const start = page.getByTestId('quiz-start')
  const first = await inTab(start)
  await choose(first, /^早$/)
  const attempt = Number(attempts(student).split('\t')[0])
  expect(attempts(student)).toBe(`${attempt}\t0\t1`)
  await start.click()
  await choose(page, /^月$/)
  const clear = first.getByTestId('quiz-clear')
  const refused = first.waitForResponse(/\/quiz-attempts\/\d+\/answers\/\d+\?/)
  await clear.click()
  expect((await refused).status()).toBe(409)
  await first.getByTestId('quiz-reload').click()
  await expect(first.getByRole('radio', { name: '月' })).toBeChecked()
  await clear.click()
  await expect(clear).toBeDisabled()
  await first.getByTestId('focus-close').click()
  await first.getByTestId('quiz-pause').click()
  await expect(first.getByTestId('quiz-start')).toHaveText('Resume quiz')
  expect(attempts(student)).toBe(`${attempt}\t0\t0`)
  await first.reload()
  await first.getByTestId('quiz-start').click()
  await expect(first.getByRole('radio', { name: '早' })).not.toBeChecked()
  await expect(first.getByRole('radio', { name: '月' })).not.toBeChecked()
  await first.getByTestId('focus-close').click()
  await first.getByTestId('confirm-dialog-confirm').click()
  await expect(first.getByTestId('quiz-start')).toHaveText('Start quiz')
  expect(attempts(student)).toBe('')
  await first.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: title }).click()
  await expect(first.locator('h1')).toHaveText(title)
  await first.reload()
  await expect(first.locator('h1')).toHaveText(title)
  await expect(first.getByRole('main')).toContainText('Reading 夜')
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM class_enrolments WHERE student_id=${student} AND course_package_id=${course}`,
    ).trim(),
  ).toBe('1')
})

test('leaving while a saved quiz loads preserves it until a deliberate discard in the other tab', async ({
  page,
  expectedConsoleErrors,
}) => {
  const { student } = await enterLesson(page, 'pending-resume')
  const start = page.getByTestId('quiz-start')
  const editor = await inTab(start)
  await choose(editor, CLASSMATES_QUIZ[0].correct)
  const saved = attempts(student)
  expect(saved).toMatch(/^\d+\t0\t1$/)
  const waiting = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const endpoint = /\/students\/classes\/quizzes\/\d+\/attempts(?:\?|$)/
  const deletes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'DELETE') deletes.push(new URL(r.url()).pathname)
  })
  await page.route(
    endpoint,
    async (route) => {
      waiting.resolve()
      await resume.promise
      await route.continue()
    },
    { times: 1 },
  )
  const loaded = page.waitForResponse(endpoint)
  try {
    await start.click()
    await waiting.promise
    await expect(page.getByTestId('quiz-position')).toHaveCount(0)
    await page.getByTestId('focus-close').click()
    await expect(page).toHaveURL('/student/classes')
    await expect(page.getByTestId('confirm-dialog')).toBeHidden()
  } finally {
    resume.resolve()
  }
  expect((await loaded).status()).toBe(200)
  expect(deletes).toEqual([])
  expect(attempts(student)).toBe(saved)
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS }).click()
  await page
    .getByRole('link', { name: /^Meeting Classmates(?: on campus)? / })
    .first()
    .click()
  await expect(start).toHaveText('Resume quiz')
  await start.click()
  await expect(page.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })).toBeChecked()
  await editor.getByTestId('focus-close').click()
  await editor.getByTestId('confirm-dialog-confirm').click()
  await expect(editor.getByTestId('quiz-start')).toHaveText('Start quiz')
  expect(attempts(student)).toBe('')
  expectedConsoleErrors.push(failedWith(404))
  const refused = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
  await page.getByRole('radio', { name: CLASSMATES_QUIZ[0].wrong }).click()
  expect((await refused).status()).toBe(404)
  await page.getByTestId('quiz-discarded').getByRole('link').click()
  await expect(start).toHaveText('Start quiz')
  expect(attempts(student)).toBe('')
})
