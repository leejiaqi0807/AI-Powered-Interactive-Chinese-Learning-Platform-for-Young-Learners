import type { Locator, Page } from '@playwright/test'

import type { QuizResult } from '../src/types/classes'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { drawClassStroke } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  loseNextReply,
  registerStudent,
  requireFixture,
  resetNextRequest,
  signIn,
  signOut,
  test,
} from './support'

const course = 'Mandarin at the weekend market'
const words = [
  ['茶', 'chá', 'tea'],
  ['水', 'shuǐ', 'water'],
  ['米', 'mǐ', 'rice'],
  ['鱼', 'yú', 'fish'],
] as const

async function fillWord(row: Locator, word: (typeof words)[number]) {
  for (const [column, value] of word.entries()) await row.locator('input').nth(column).fill(value)
}

async function interruptWrite(page: Page, endpoint: RegExp, button: Locator, error: Locator) {
  await resetNextRequest(page, (url) => endpoint.test(url.pathname))
  await button.click()
  await expect(error).toBeVisible({ timeout: 30_000 })
}

async function addLesson(page: Page, index: number) {
  const word = requireFixture(words[index], 'lesson word')
  const other = requireFixture(words[(index + 1) % words.length], 'paired word')
  const [hanzi, pinyin, meaning] = word
  const [otherHanzi, otherPinyin, otherMeaning] = other
  const title = 'Buying ' + meaning
  await page
    .getByTestId('class-unit')
    .nth(Math.floor(index / 2))
    .locator('.class-unit-add button')
    .click()
  const dialog = page.getByTestId('unit-dialog')
  await dialog.getByRole('textbox').fill(title)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue(title)
  if (index === 0) {
    const lessonTitle = page.locator('#lesson-title')
    await lessonTitle.fill('   ')
    await lessonTitle.blur()
    await expect(lessonTitle).toHaveAttribute('aria-invalid', 'true')
    await lessonTitle.fill(title)
    await lessonTitle.blur()
    await expect(lessonTitle).toHaveAttribute('aria-invalid', 'false')
  }
  const phrase = page.locator('.lesson-phrases [data-row-item]')
  await page.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button').click()
  await fillWord(phrase.first(), word)
  await page.getByTestId('save-draft').click()
  await expect(page.locator('#lesson-video-file')).toBeEnabled()
  await expect(page.getByTestId('save-draft')).toBeDisabled()
  await page.locator('#lesson-video-file').setInputFiles('e2e/fixtures/Playback.webm')
  await expect(page.locator('.lesson-video-file')).toContainText('Playback')
  await page.getByRole('link', { name: /^Activities/ }).click()
  const drawer = page.getByTestId('activity-drawer')
  for (const [position, activity] of ['Review', 'Trace', 'Match'].entries()) {
    const slot = position + 1
    const add = page.getByTestId('add-activity-' + slot)
    await add.click()
    const rows = drawer.locator('[data-row-item]')
    if (index === 0 && slot === 1) {
      await drawer.getByRole('button', { name: 'Cancel' }).click()
      await expect(drawer).toBeHidden()
      await add.click()
      await drawer.locator('.lesson-rows-head button').click()
      await expect(rows).toHaveCount(2)
      await rows.last().locator('[data-row-remove]').click()
      await expect(rows).toHaveCount(1)
    }
    const activityTitle = activity + ' ' + meaning
    await drawer.getByTestId('activity-title').fill(index === 0 ? 'Draft ' + activityTitle : activityTitle)
    if (index === 1 && slot === 1) {
      await rows.first().locator('[data-row-remove]').click()
      await expect(drawer.getByTestId('no-cards')).toBeVisible()
    } else await fillWord(rows.first(), word)
    if (index === 0 && slot === 1) {
      await interruptWrite(
        page,
        /\/admin\/lessons\/\d+\/activities(?:\?|$)/,
        drawer.getByRole('button', { name: 'Save activity' }),
        drawer.getByRole('alert'),
      )
      await expect(rows.first().locator('input').first()).toHaveValue(hanzi)
    }
    if (activity === 'Match') await fillWord(rows.nth(1), other)
    await drawer.getByRole('button', { name: 'Save activity' }).click()
    await expect(drawer).toBeHidden()
    if (index === 0) {
      const saved = page.getByTestId('activity-slot').nth(position)
      await saved.getByRole('button').click()
      await expect(drawer.getByTestId('activity-title')).toHaveValue('Draft ' + activityTitle)
      await drawer.getByTestId('activity-title').fill(activityTitle)
      await drawer.getByRole('button', { name: 'Save activity' }).click()
      await expect(drawer).toBeHidden()
      await page.reload()
      await expect(saved.locator('.row-list-title')).toHaveText(activityTitle)
    }
  }
  await page.getByRole('link', { name: /^Quiz/ }).click()
  const prompts = [
    [`${hanzi} means ${meaning}.`, true],
    [`${hanzi} is pronounced ${otherPinyin}.`, false],
    [`${otherHanzi} means ${meaning}.`, false],
    [`${pinyin} is the reading of ${hanzi}.`, true],
    [`${otherHanzi} means ${otherMeaning}.`, true],
  ] as const
  const explanation = word.join(' · ') + ' / ' + other.join(' · ')
  const editor = page.getByRole('dialog')
  for (const [i, [prompt, correct]] of prompts.entries()) {
    await page.getByTestId(i === 0 ? 'add-first-question' : 'add-question').click()
    await editor.locator('select').selectOption('TRUE_FALSE')
    await editor.locator('textarea[id$="-text"]').fill(prompt)
    await editor.locator('textarea[id$="-explanation"]').fill(explanation)
    await editor
      .getByRole('radio')
      .nth(correct ? 0 : 1)
      .check()
    if (index === 0 && i === 0) {
      await interruptWrite(
        page,
        /\/quizzes\/\d+\/questions(?:\?|$)/,
        page.getByTestId('question-save'),
        editor.getByRole('alert'),
      )
      await expect(editor.locator('textarea[id$="-text"]')).toHaveValue(prompt)
    }
    await page.getByTestId('question-save').click()
    await expect(page.getByTestId('quiz-question')).toHaveCount(i + 1)
  }
  if (index === 0) {
    const hints = page.getByTestId('quiz-hints')
    const original = await hints.isChecked()
    await hints.click()
    await expect(hints).toBeChecked({ checked: !original })
    await expect(hints).toBeEnabled()
    await page.reload()
    await expect(hints).toBeChecked({ checked: !original })
  }
  await page.getByTestId('open-publish').click()
  if (index === 0) {
    await interruptWrite(
      page,
      /\/admin\/lessons\/\d+\/publish(?:\?|$)/,
      page.getByTestId('publish-confirm'),
      page.getByTestId('publish-dialog').getByRole('alert'),
    )
  }
  await page.getByTestId('publish-confirm').click()
  await page.getByTestId('open-class').click()
  await expect(page.getByTestId('class-lesson')).toHaveCount(index + 1)
}

async function submitQuiz(page: Page, lessonIndex: number, expectedConsoleErrors: RegExp[]) {
  const submit = page.getByTestId('quiz-submit')
  if (lessonIndex > 1) return submit.click()

  const endpoint = /\/quiz-attempts\/\d+\/submit(?:\?|$)/
  const waitForResult = () =>
    page.waitForResponse(
      (r) => r.request().method() === 'GET' && /\/quiz-attempts\/\d+$/.test(new URL(r.url()).pathname),
      { timeout: 45_000 },
    )

  if (lessonIndex === 0) {
    // The POST never reaches the server. Check the failed lookup and the retained answer before retrying.
    expectedConsoleErrors.push(CONFLICT)
    const [result] = await Promise.all([
      waitForResult(),
      interruptWrite(page, endpoint, submit, page.getByTestId('quiz-submit-error')),
    ])
    expect(result.status()).toBe(409)
    const attempt = Number(new URL(result.url()).pathname.split('/').at(-1))
    expect(fixtureSql('SELECT submitted+0 FROM quiz_attempts WHERE id=' + attempt).trim()).toBe('0')
    await expect(page.getByRole('radio', { name: 'True', exact: true })).toBeChecked()
    expectedConsoleErrors.splice(expectedConsoleErrors.indexOf(CONFLICT), 1)
    return submit.click()
  }

  // Only the reply is lost. The app should recover the result of the same attempt without resubmitting.
  let savedAttempt: number | undefined
  await loseNextReply<QuizResult>(page, endpoint, ({ attemptId }) => {
    savedAttempt = attemptId
  })
  const [result] = await Promise.all([waitForResult(), submit.click()])
  expect(result.status()).toBe(200)
  expect(Number(new URL(result.url()).pathname.split('/').at(-1))).toBe(savedAttempt)
}

test('a new class stays private until publication, then its first learner finishes all four lessons', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  test.setTimeout(270000)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(course)
  await form.locator('textarea').fill('Order food and drinks at a weekend market.')
  await form.locator('select[id$="-theme"]').selectOption({ index: 1 })
  await form.locator('select[id$="-best-after"]').selectOption({ index: 1 })
  await interruptWrite(page, /\/admin\/classes$/, form.getByTestId('new-class-create'), form.getByRole('alert'))
  await expect(form.getByTestId('class-title')).toHaveValue(course)
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(course)
  const id = new URL(page.url()).pathname.split('/').at(-1)
  if (!id || !/^\d+$/.test(id)) throw new Error('Invalid local class fixture')
  const publish = page.getByTestId('publish-class')
  for (const [index, title] of ['Drinks', 'Food'].entries()) {
    await page.getByTestId(index ? 'add-unit' : 'add-first-unit').click()
    const dialog = page.getByTestId('unit-dialog')
    if (index === 0) {
      await dialog.getByRole('textbox').fill('   ')
      await dialog.getByRole('textbox').blur()
      await expect(dialog.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
    }
    await dialog.getByRole('textbox').fill(title)
    if (index === 0) {
      await interruptWrite(
        page,
        /\/admin\/classes\/\d+\/units(?:\?|$)/,
        dialog.getByTestId('unit-dialog-confirm'),
        dialog.getByRole('alert'),
      )
      await expect(dialog.getByRole('textbox')).toHaveValue(title)
    }
    await dialog.getByTestId('unit-dialog-confirm').click()
    await expect(page.getByTestId('class-unit')).toHaveCount(index + 1)
  }
  await expect(page.getByTestId('units-full')).toBeVisible()
  await expect(page.getByTestId('add-unit')).toBeDisabled()
  for (const i of words.keys()) {
    await expect(publish).toBeDisabled()
    await addLesson(page, i)
  }
  await publish.click()
  await page.getByTestId('publish-class-dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(publish).toBeEnabled()
  const catalogue = await context.newPage()
  await catalogue.goto('/classes')
  await expect(catalogue.getByText('Everyday Conversations', { exact: true }).first()).toBeVisible()
  await expect(catalogue.getByText(course, { exact: true })).toHaveCount(0)
  await page.goto('/admin/content/classes/' + id + '/details')
  const updated = 'A Saturday market in the city'
  await page.locator('textarea').fill(updated)
  await publish.click()
  const confirm = page.getByTestId('publish-class-confirm')
  await interruptWrite(
    page,
    /\/admin\/classes\/\d+\/publish(?:\?|$)/,
    confirm,
    page.getByTestId('publish-class-dialog').getByRole('alert'),
  )
  expect(fixtureSql(`SELECT content_status,description FROM course_packages WHERE id=${id}`).trim()).toBe(
    'DRAFT\t' + updated,
  )
  await catalogue.reload()
  await expect(catalogue.getByText('Everyday Conversations', { exact: true }).first()).toBeVisible()
  await expect(catalogue.getByText(course, { exact: true })).toHaveCount(0)
  await confirm.click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await catalogue.reload()
  await expect(catalogue.getByText(course, { exact: true }).first()).toBeVisible()
  await catalogue.close()
  await signOut(page, E2E_ACCOUNTS.admin)
  const learner = await registerStudent(page, 'Market Learner', 'market')
  await page.goto('/student/classes/find')
  const card = page.locator('.class-catalogue-card').filter({ hasText: course })
  await expect(card).toContainText('4 lessons')
  await expect(card).toContainText(updated)
  await card.getByRole('link').click()
  await expect(page).toHaveURL('/student/classes/' + id)
  await page.getByTestId('join-class').click()
  await expect(page.getByTestId('my-class-next')).toContainText('Buying tea')
  await page.locator('.student-classes-actions .btn-primary').click()
  await expect(page.locator('h1')).toHaveText('Buying tea')
  await expect(page.locator('a.student-lesson-activity')).toHaveCount(3)
  await expect(page.getByTestId('quiz-start')).toBeEnabled()
  if (!/^e2e\.market\.\d+@example\.test$/.test(learner.email)) throw new Error('Invalid local class fixture')
  for (const [index, word] of words.entries()) {
    const [hanzi, , meaning] = word
    const other = requireFixture(words[(index + 1) % words.length], 'paired word')
    if (index) await page.getByTestId('continue-class').click()
    await expect(page.locator('h1')).toHaveText('Buying ' + meaning)
    await page.getByTestId('video-play').click()
    await expect.poll(() => page.locator('.lesson-video video').evaluate((el) => el.ended)).toBe(true)
    await page.getByTestId('video-close').click()
    await page.getByTestId('lesson-next').click()
    await expect(page.locator('h1')).toHaveText('Review ' + meaning)
    await expect(page.locator('.class-flashcard-word')).toHaveText(hanzi)
    await page.getByRole('button', { name: /Show meaning$/ }).click()
    await expect(page.locator('.class-flashcard-meaning')).toHaveText(meaning)
    await page.getByTestId('activity-finish').click()
    await page.locator('a[href*="/activities/tracing/"]').click()
    await expect(page.locator('h1')).toHaveText('Trace ' + meaning)
    await expect(page.locator('.class-tracing-glyph')).toHaveText(hanzi)
    await drawClassStroke(page)
    await page.getByTestId('activity-finish').click()
    await page.locator('a[href*="/activities/matching/"]').click()
    await expect(page.locator('h1')).toHaveText('Match ' + meaning)
    for (const [left, , right] of [word, other]) {
      await page.locator('.class-matching-chinese').filter({ hasText: left }).click()
      await page.locator('.class-matching-meaning').filter({ hasText: right }).click()
    }
    await page.getByTestId('finish-lesson').click()
    await page.getByTestId('lesson-next').click()
    const answers = [true, false, false, true, true]
    for (const [question, correct] of answers.entries()) {
      await page.getByRole('radio', { name: correct ? 'True' : 'False', exact: true }).click()
      if (question < answers.length - 1) await page.getByTestId('quiz-next').click()
    }
    await submitQuiz(page, index, expectedConsoleErrors)
    await expect(page.getByTestId('quiz-result')).toContainText('100%', { timeout: 35_000 })
    await page.getByTestId('quiz-result-next').click()
    await expect(page.locator('.student-lesson-best-figure')).toHaveText('100%')
    await page.getByTestId('lesson-next').click()
    await expect(page.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(index + 1)
    const count = fixtureSql(`SELECT COUNT(*) FROM lesson_progress lp
      JOIN student_profiles p ON lp.student_id=p.id JOIN users u ON p.user_id=u.id
      JOIN lessons l ON lp.lesson_id=l.id JOIN learning_modules m ON l.module_id=m.id
      WHERE u.email='${learner.email}' AND m.course_package_id=${id} AND lp.completed`)
    expect(Number(count)).toBe(index + 1)
    const attempts = fixtureSql(
      `SELECT COUNT(*) FROM quiz_attempts a JOIN student_profiles s ON a.student_id=s.id JOIN users u ON s.user_id=u.id WHERE u.email='${learner.email}' AND a.submitted`,
    )
    expect(Number(attempts)).toBe(index + 1)
  }
  await page.reload()
  await expect(page.getByTestId('class-next')).toContainText('You finished every lesson of this class')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/classes/' + id)
  await expect(page.getByRole('main')).toContainText('1 learner joined')
})

test('a requester can follow up in the same thread after support reopens and answers a closed ticket', async ({
  page,
}) => {
  const subject = 'Question about market vocabulary'
  const learner = await registerStudent(page, 'Reopened Request', 'market-help')
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Which lesson covers drinks?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  const ticket = new URL(page.url()).searchParams.get('request')
  expect(ticket).toMatch(/^\d+$/)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
  await signOut(page, learner)
  // Learner links use the public number. Open the matching staff record through the queue.
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  await page.getByTestId('admin-support-tab-solved').click()
  await page
    .getByTestId('admin-support-item')
    .filter({ hasText: '#' + ticket })
    .click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(subject)
  await detail.getByTestId('admin-support-reopen').click()
  await detail.getByTestId('admin-support-reply').fill('The first lesson explains how to buy tea.')
  await detail.getByTestId('admin-support-send').click()
  await expect(detail).toContainText('Delivered in Support')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: '#' + ticket })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  expect(new URL(page.url()).searchParams.get('request')).toBe(ticket)
  await page.locator('#ticket-body').fill('Does it also cover water?')
  await page.getByTestId('ticket-send').click()
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: '#' + ticket })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(detail).toContainText('Does it also cover water?')
  await detail.getByTestId('admin-support-solve').click()
  await expect(detail.getByTestId('admin-support-reopen')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/support?request=' + ticket)
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  await expect(page.getByTestId('ticket-send')).toBeHidden()
})
