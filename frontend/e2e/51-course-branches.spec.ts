import type { Locator, Page } from '@playwright/test'

import type { QuizQuestionType } from '../src/types/api'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { model, startProvider, stopProvider } from './localProvider'
import { recoverAudio } from './localSpeech'
import {
  CLASSMATES_QUIZ,
  finishClassCards,
  matchClassmates,
  MY_CLASS,
  pairClassItems,
  traceClassWord,
} from './studentSupport'
import {
  CONFLICT,
  expect,
  numberIn,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  requireFixture,
  sidebar,
  signIn,
  test,
  toast,
} from './support'

test.beforeAll(startProvider)
test.afterAll(stopProvider)

async function findClasses(page: Page) {
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await expect(page.locator('.class-catalogue-results')).toBeVisible()
}

async function join(page: Page, title: string) {
  await page.getByRole('link', { name: 'View class ' + title, exact: true }).click()
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + title, exact: true }).click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
}

async function leave(page: Page) {
  await page.getByTestId('leave-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/classes')
}

async function openContent(admin: Page) {
  await sidebar(admin).getByRole('link', { name: 'Content' }).click()
  await expect(admin.getByTestId('admin-classes-new')).toBeVisible()
}

async function openRecord(admin: Page, title: string, type: 'LESSON' | 'CLASS' | 'ARCHIVED_CLASS' = 'LESSON') {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await openContent(admin)
  await admin.getByTestId('admin-classes-type').selectOption(type === 'LESSON' ? 'LESSON' : 'CLASS')
  await admin.getByTestId('admin-classes-status').selectOption(type === 'ARCHIVED_CLASS' ? 'ARCHIVED' : 'PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  await search.fill(title)
  await search.press('Enter')
  await admin.getByTestId('admin-classes-row').filter({ hasText: title }).getByRole('link').click()
  if (type !== 'LESSON') await expect(admin.locator('h1')).toHaveText(title)
  else await expect(admin.locator('#lesson-title')).toHaveValue(title)
}

async function archiveLesson(admin: Page) {
  await admin.getByTestId('archive-lesson').click()
  await admin.getByTestId('confirm-dialog-confirm').click()
  await expect(admin.getByTestId('restore-lesson')).toBeVisible()
}

test('a bookmarked quiz leads to Classes during withdrawal and Find classes after leaving, keeping the paused answer', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const learner = await registerStudent(page, 'Bookmark Reader', 'quiz-return')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await findClasses(page)
  await join(page, MY_CLASS)
  const lesson = page.getByRole('link', { name: /^Meeting Classmates / })
  await lesson.click()
  const start = page.getByTestId('quiz-start')
  await start.click()
  const choice = page.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })
  await expect(choice).toBeVisible()
  const bookmark = page.url()
  const saved = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
  await choice.click()
  expect((await saved).status()).toBe(200)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('quiz-pause').click()
  await expect(start).toHaveText('Resume quiz')
  const answers = () =>
    fixtureSql(`SELECT a.id,a.submitted+0,i.id,i.question_id,i.selected_option_id
      FROM quiz_attempts a LEFT JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
      WHERE a.student_id=${student}`).trim()
  const before = answers()
  expect(before).toMatch(/^\d+\t0\t\d+\t\d+\t\d+$/)
  // No location state or parent lesson survives a fresh document navigation.
  async function openBookmark(link: string, landing: string) {
    const refused = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/quizzes\/\d+\/attempts$/.test(new URL(r.url()).pathname),
    )
    await page.goto(bookmark)
    expect((await refused).status()).toBe(409)
    const back = page.locator('main .state-panel').getByRole('link', { name: link, exact: true })
    await expect(back).toBeVisible()
    await expect(page.getByRole('radio')).toHaveCount(0)
    await back.click()
    await expect(page).toHaveURL(landing)
    expect(answers()).toBe(before)
  }

  const admin = otherDevice.page
  await openRecord(admin, 'Meeting Classmates')
  await archiveLesson(admin)
  try {
    await openBookmark('Classes', '/student/classes')
  } finally {
    await admin.getByTestId('restore-lesson').click()
    await expect(admin.getByTestId('archive-lesson')).toBeVisible()
  }
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS }).click()
  await expect(lesson).toBeVisible()
  await leave(page)
  await openBookmark('Find classes', '/student/classes/find')
  await join(page, MY_CLASS)
  await lesson.click()
  await expect(start).toHaveText('Resume quiz')
  await start.click()
  await expect(choice).toBeChecked()
  expect(answers()).toBe(before)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(start).toHaveText('Start quiz')
  expect(answers()).toBe('')
})

test('a matching hint reaches the reviewer and learner, then repeated cards skip completed activities and lead to the quiz', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const learner = await registerStudent(page, 'Matching Reader', 'matching-report')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await page.getByTestId('topbar-account').click()
  const mode = page.getByTestId('hint-mode-on-request')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await findClasses(page)
  await join(page, MY_CLASS)
  await page.getByRole('link', { name: 'Meeting Classmates Not started', exact: true }).click()
  await page.locator('a.student-lesson-activity[href*="/matching/"]').click()
  await page.getByTestId('class-hint-show').click()
  const hint = await page.getByTestId('class-hint').locator('.hint-panel-text').textContent()
  const path = new URL(page.url()).pathname
  const report = page.getByTestId('class-hint-report')
  await report.click()
  const dialog = page.getByTestId('hint-report-dialog')
  await dialog.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  const note = 'Please explain how to choose a reply for this classroom greeting.'
  await dialog.getByRole('textbox').fill(note)
  await page.getByTestId('hint-report-send').click()
  await expect(dialog).toBeHidden()
  await expect(report).toBeDisabled()
  const reporter = userId(learner.email)
  const item = () =>
    fixtureSql(`SELECT status,reason_category,ai_response_snapshot,prompt_snapshot,COALESCE(reviewer_note,'')
      FROM ai_response_reports WHERE student_user_id=${reporter} AND feature_key='HINT'`)
      .trim()
      .split('\t')
  expect(item()).toEqual(['PENDING_REVIEW', 'UNCLEAR_EXPLANATION', hint, expect.stringContaining(path)])

  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/notifications')
  await admin
    .getByTestId('notification-item')
    .filter({ hasText: learner.name })
    .filter({ hasText: 'AI report needs review' })
    .getByTestId('notification-open')
    .click()
  const detail = admin.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(note)
  await expect(detail).toContainText(requireFixture(hint, 'matching hint'))
  const reply = 'For a name question, the reply starts with 我叫. Thank you for asking.'
  await detail.getByRole('textbox').fill(reply)
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(detail).toContainText(reply)
  expect(item()).toEqual(['RESOLVED', 'UNCLEAR_EXPLANATION', hint, expect.stringContaining(path), reply])
  const notices = await page.context().newPage()
  await notices.goto('/student/notifications')
  await notices
    .getByTestId('notification-item')
    .filter({ hasText: /admin replied/i })
    .getByTestId('notification-open')
    .click()
  await expect(notices.getByTestId('ai-my-reports')).toContainText(reply)
  await notices.reload()
  await expect(notices.getByTestId('ai-my-reports')).toContainText(reply)
  await notices.close()

  await matchClassmates(page)
  const next = page.getByRole('link', { name: 'Next activity' })
  await expect(next).toHaveAttribute('href', /\/activities\/flashcards\//)
  await next.click()
  await finishClassCards(page)
  await expect(page.getByTestId('activity-done')).toBeVisible()
  await expect(next).toHaveAttribute('href', /\/activities\/tracing\//)
  await next.click()
  await traceClassWord(page, '名字')
  await page.getByTestId('finish-lesson').click()
  await page.locator('a.student-lesson-activity[href*="/flashcards/"]').click()
  await finishClassCards(page)
  await expect(page.getByTestId('activity-done')).toBeVisible()
  await expect(next).toHaveCount(0)
  await page.getByTestId('finish-lesson').click()
  await expect(page.getByTestId('lesson-next')).toHaveText('Continue: Lesson quiz')
  await page.getByTestId('lesson-next').click()
  for (const [index, answer] of CLASSMATES_QUIZ.entries()) {
    await page.getByRole('radio', { name: answer.correct }).click()
    await page.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  await page.getByTestId('quiz-result-next').click()
  await page.reload()
  await expect(page.locator('.class-page-header')).toContainText('Completed · 4 of 4 steps')
  expect(
    fixtureSql(`SELECT COUNT(*),SUM(times_completed) FROM class_activity_completions
    WHERE student_id=${student}`).trim(),
  ).toBe('3\t4')
})

test('a seventh lesson cannot go live by publishing a copy or restoring its original, and a freed slot permits retry', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  const course = 'Chinese Through Film'
  const title = 'Late for Class'
  const learner = await registerStudent(page, 'Film Reader', 'six-lessons')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await findClasses(page)
  await join(page, course)
  const courseId = await numberIn(page.url(), /\/classes\/(\d+)/)
  const published = () =>
    Number(
      fixtureSql(`SELECT COUNT(*) FROM lessons l JOIN learning_modules m ON m.id=l.module_id
      WHERE m.course_package_id=${courseId} AND l.content_status='PUBLISHED'`),
    )
  expect(published()).toBe(6)
  await page.getByRole('link', { name: title + ' Not started' }).click()
  await page.getByTestId('quiz-start').click()
  const answers = [/^late$/, /^to finish class$/, /^对不起/, /^It's OK\.$/, /^下课以后见/]
  for (const [index, answer] of answers.entries()) {
    await page.getByRole('radio', { name: answer }).click()
    await page.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
  const attempt = await numberIn(page.url(), /\?attempt=(\d+)/)
  await page.getByTestId('focus-close').click()
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course }).click()
  await expect(page.getByTestId('leave-class')).toBeVisible()

  const admin = otherDevice.page
  await openRecord(admin, title)
  await admin.getByRole('link', { name: /^Quiz/ }).click()
  await expect(admin.getByTestId('copy-lesson')).toBeVisible()
  const editor = admin.url()
  const original = await numberIn(editor, /\/lessons\/(\d+)\/quiz/)
  await admin.getByTestId('copy-lesson').click()
  await expect(admin).toHaveURL((url) => url.pathname.endsWith('/quiz') && url.pathname !== new URL(editor).pathname)
  const copy = await numberIn(admin.url(), /\/lessons\/(\d+)\/quiz/)
  const statuses = () =>
    fixtureSql(`SELECT content_status FROM lessons WHERE id IN (${original},${copy}) ORDER BY id`).trim().split(/\r?\n/)
  await expect(admin.getByTestId('quiz-question')).toHaveCount(5)
  await expect(admin.getByTestId('lesson-status')).toContainText('already has 6 published lessons')
  await admin.getByTestId('open-publish').click()
  const confirm = admin.getByTestId('publish-confirm')
  const blocked = admin.waitForResponse(/\/admin\/lessons\/\d+\/publish(?:\?|$)/)
  await confirm.click()
  expect((await blocked).status()).toBe(409)
  const limit = 'A published class can have at most 6 published lessons.'
  await expect(admin.getByTestId('publish-dialog').getByRole('alert')).toContainText(limit)
  expect(statuses()).toEqual(['PUBLISHED', 'DRAFT'])
  expect(published()).toBe(6)
  const originalTab = await admin.context().newPage()
  await originalTab.goto(editor)
  await archiveLesson(originalTab)
  expect(published()).toBe(5)
  // The confirmation is still on screen. No edits to the copy have been lost.
  await confirm.click()
  await expect(admin.getByTestId('open-class')).toBeVisible()
  expect(statuses()).toEqual(['ARCHIVED', 'PUBLISHED'])
  expect(published()).toBe(6)
  const reinstating = originalTab.waitForResponse(/\/admin\/lessons\/\d+\/restore(?:\?|$)/)
  await originalTab.getByTestId('restore-lesson').click()
  expect((await reinstating).status()).toBe(409)
  await expect(originalTab.locator('.data-notice')).toContainText(limit)
  await expect(originalTab.getByTestId('retry-save')).toBeEnabled()
  expect(statuses()).toEqual(['ARCHIVED', 'PUBLISHED'])
  expect(published()).toBe(6)
  const oldLesson = page.locator('a.student-class-lesson[href$="/lessons/' + original + '"]')
  const replacement = page.locator('a.student-class-lesson[href$="/lessons/' + copy + '"]')
  await page.reload()
  await expect(oldLesson).toContainText('No longer available · results')
  await expect(replacement).toContainText('Not started')

  await archiveLesson(admin)
  expect(published()).toBe(5)
  await originalTab.getByTestId('retry-save').click()
  await expect(originalTab.getByTestId('archive-lesson')).toBeVisible()
  await expect(originalTab.getByTestId('retry-save')).toHaveCount(0)
  expect(statuses()).toEqual(['PUBLISHED', 'ARCHIVED'])
  expect(published()).toBe(6)
  await page.reload()
  await oldLesson.click()
  await expect(page.getByTestId('quiz-best')).toHaveAttribute('href', new RegExp('/attempts/' + attempt + '$'))
  await page.getByTestId('quiz-best').click()
  await expect(page.getByRole('definition')).toHaveText('5 out of 5 (100%)')
  expect(
    fixtureSql(`SELECT a.id,q.lesson_id,COUNT(i.id) FROM quiz_attempts a JOIN quizzes q ON q.id=a.quiz_id
    JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id WHERE a.student_id=${student} AND a.submitted
    GROUP BY a.id,q.lesson_id`).trim(),
  ).toBe([attempt, original, 5].join('\t'))
})

test('the last live lesson can be joined and completed, a historical mistake opens Ask, and restored lessons reopen the class', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  const admin = otherDevice.page
  const course = 'Serving Customers'
  await openRecord(admin, course, 'CLASS')
  const rows = admin.getByTestId('class-lesson')
  await expect(rows).toHaveCount(4)
  const editors: Page[] = []
  for (const title of ['Giving Prices', 'Simple Questions', 'Thanking Customers']) {
    const opened = admin.context().waitForEvent('page')
    await rows
      .filter({ hasText: title })
      .getByRole('link')
      .click({ modifiers: ['ControlOrMeta'] })
    const tab = await opened
    await expect(tab.locator('#lesson-title')).toHaveValue(title)
    await archiveLesson(tab)
    editors.push(tab)
  }
  try {
    await rows.filter({ hasText: 'Greeting Customers' }).getByRole('link').click()
    await admin.getByTestId('archive-lesson').click()
    const refused = admin.waitForResponse(/\/admin\/lessons\/\d+\/archive(?:\?|$)/)
    await admin.getByTestId('confirm-dialog-confirm').click()
    expect((await refused).status()).toBe(409)
    await expect(admin.getByTestId('confirm-dialog').getByRole('alert')).toContainText(/at least one published lesson/i)
    await admin.getByTestId('confirm-dialog-cancel').click()
    const learner = await registerStudent(page, 'Counter Reader', 'last-lesson')
    const id = userId(learner.email)
    await postponeSetup(page)
    await findClasses(page)
    await expect(page.locator('.class-catalogue-card').filter({ hasText: course })).toContainText('1 lesson')
    await join(page, course)
    await expect(page.locator('a.student-class-lesson')).toHaveCount(1)
    await page.getByTestId('continue-class').click()
    await expect(page.locator('h1')).toHaveText('Greeting Customers')
    await page.getByTestId('lesson-next').click()
    await finishClassCards(page)
    await expect(page.getByTestId('activity-done')).toBeVisible()
    const next = page.getByRole('link', { name: 'Next activity' })
    await next.click()
    await traceClassWord(page, '请坐')
    await expect(next).toHaveAttribute('href', /\/activities\/matching\//)
    await next.click()
    for (const [left, right] of [
      ['欢迎', 'welcome'],
      ['您', 'you (polite)'],
      ['坐', 'to sit'],
      ['客人', 'customer'],
    ] as const)
      await pairClassItems(page, left, right)
    await page.getByTestId('finish-lesson').click()
    await page.getByTestId('lesson-next').click()
    const answers = [/^customer$/, /^you \(polite\)$/, /^欢迎光临/, /^Please sit down\.$/, /^您要什么/]
    for (const [index, answer] of answers.entries()) {
      await page.getByRole('radio', { name: answer }).click()
      await page.getByTestId(index === 4 ? 'quiz-submit' : 'quiz-next').click()
    }
    await expect(page.getByTestId('quiz-result')).toContainText('4 out of 5 (80%)')
    await page.getByTestId('quiz-result-next').click()
    await page.getByTestId('quiz-best').click()
    await expect(page).toHaveURL(/\/quiz\/\d+\/attempts\/\d+$/)
    const history = page.url()
    const ask = page.locator('.quiz-review-ask')
    const prompt = requireFixture(
      new URL(await requiredAttribute(ask, 'href'), history).searchParams.get('q'),
      'Ask prompt',
    )
    for (const text of ['What does 欢迎 mean?', 'customer', 'welcome']) expect(prompt).toContain(text)
    const messages = () =>
      fixtureSql(`SELECT m.sender_role,m.message_text FROM ai_chat_messages m
        JOIN ai_chat_sessions s ON s.id=m.session_id WHERE s.user_id=${id} ORDER BY m.id`)
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
    const before = model.requests.length
    await ask.click()
    const question = page.locator('.ai-ask-bar textarea')
    await expect(question).toBeEnabled()
    await expect(question).toHaveValue(prompt)
    expect(model.requests).toHaveLength(before)
    expect(messages()).toHaveLength(0)
    await question.press('Enter')
    await expect(page.locator('.ai-thread .ai-answer')).toHaveText(model.answer)
    expect(model.requests).toHaveLength(before + 1)
    expect(messages()).toEqual(['USER\t' + prompt, 'ASSISTANT\t' + model.answer])
    await page.goBack()
    await expect(page).toHaveURL(history)
    await expect(page.getByRole('definition')).toHaveText('4 out of 5 (80%)')
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course }).click()
    await expect(page.getByTestId('class-next')).toContainText('You finished every lesson of this class')
    await expect(page.getByTestId('continue-class')).toHaveCount(0)
  } finally {
    for (const tab of editors) {
      await tab.getByTestId('restore-lesson').click()
      await expect(tab.getByTestId('archive-lesson')).toBeVisible()
      await tab.close()
    }
  }
  await page.reload()
  await expect(page.locator('a.student-class-lesson')).toHaveCount(4)
  await expect(page.locator('a.student-class-lesson').filter({ hasText: 'Completed' })).toHaveCount(1)
  await expect(page.getByTestId('continue-class')).toContainText('Giving Prices')
  await page.getByTestId('continue-class').click()
  await expect(page.locator('h1')).toHaveText('Giving Prices')
  await expect(page.getByTestId('quiz-start')).toHaveText('Start quiz')
})

// Use the demo catalogue (8 live, 1 archived) and four distinct desktop authoring journeys.
// No prebuilt course, quiz, membership or score is inserted into the application.
type Word = readonly [chinese: string, pinyin: string, meaning: string]
type Course = { title: string; units: [string, string]; words: [Word, Word, Word, Word] }
type Question = readonly [type: QuizQuestionType, text: string, answer: string, distractor?: string]

const landscapes: Course = {
  title: 'Landscapes in Chinese',
  units: ['Land and sky', 'Forest'],
  words: [
    ['山', 'shān', 'mountain'],
    ['河', 'hé', 'river'],
    ['云', 'yún', 'cloud'],
    ['树', 'shù', 'tree'],
  ],
}
const directions: Course = {
  title: 'Reading a compass',
  units: ['East and west', 'North and south'],
  words: [
    ['东', 'dōng', 'east'],
    ['西', 'xī', 'west'],
    ['北', 'běi', 'north'],
    ['南', 'nán', 'south'],
  ],
}
const colours: Course = {
  title: 'Colours in Mandarin',
  units: ['Bright colours', 'Light and dark'],
  words: [
    ['红', 'hóng', 'red'],
    ['蓝', 'lán', 'blue'],
    ['白', 'bái', 'white'],
    ['黑', 'hēi', 'black'],
  ],
}
const menu: Course = {
  title: 'Reading the lunch menu',
  units: ['Drinks', 'Food'],
  words: [
    ['茶', 'chá', 'tea'],
    ['水', 'shuǐ', 'water'],
    ['米', 'mǐ', 'rice'],
    ['鱼', 'yú', 'fish'],
  ],
}
const picture = 'https://example.test/tea.png'
const recording = 'https://example.test/water.mp3'
const feedback = '茶 is tea. Listen for the third tone of 水.'
const listening = 'Which drink do you hear?'

function lessonWords(course: Course, index: number): [Word, Word] {
  return [
    requireFixture(course.words[index], 'lesson word'),
    requireFixture(course.words[(index + 1) % course.words.length], 'paired word'),
  ]
}

function questions(course: Course, index: number): readonly Question[] {
  const [[word, pinyin, meaning], [other, otherPinyin, otherMeaning]] = lessonWords(course, index)
  if (course === menu && index === 0)
    return [
      ['MULTIPLE_CHOICE', 'Select tea.', '茶', '水'],
      ['TRUE_FALSE', '茶 means tea.', 'True'],
      ['FILL_BLANK', 'Complete the phrase for drinking tea. 喝__', '茶'],
      ['MATCH_WORD_MEANING', 'Find the meaning of 茶.', 'tea', 'rice'],
      ['MATCH_WORD_IMAGE', 'Which drink is shown?', '茶', '水'],
    ]
  if (course === menu && index === 1)
    return [
      ['LISTEN_CHOOSE', listening, '水', '茶'],
      ['REARRANGE_SENTENCE', 'Reorder 我 水 喝.', '我喝水'],
      ['CHOOSE_PINYIN', 'How is 水 pronounced?', 'shuǐ', 'shuí'],
      ['CHOOSE_TONE', 'Which tone is shuǐ?', 'third', 'first'],
      ['CHARACTER_MEANING', 'Translate 水.', 'water', 'tea'],
    ]
  return [
    ['TRUE_FALSE', `${word} means ${meaning}.`, 'True'],
    ['TRUE_FALSE', `${word} is pronounced ${otherPinyin}.`, 'False'],
    ['TRUE_FALSE', `${other} means ${meaning}.`, 'False'],
    ['TRUE_FALSE', `${pinyin} is the reading of ${word}.`, 'True'],
    ['TRUE_FALSE', `${other} means ${otherMeaning}.`, 'True'],
  ]
}

async function writeQuestion(admin: Page, position: number, question: Question) {
  const [type, text, answer, distractor] = question
  await admin.getByTestId(position === 0 ? 'add-first-question' : 'add-question').click()
  const editor = admin.getByRole('dialog')
  const save = editor.getByTestId('question-save')
  await editor.locator('select').selectOption(type)
  await editor.locator('textarea[id$="-text"]').fill(text)
  if (type === 'FILL_BLANK' || type === 'REARRANGE_SENTENCE') {
    await editor.locator('input[id$="-answer"]').fill(answer)
  } else if (type === 'TRUE_FALSE') {
    await editor
      .getByRole('radio')
      .nth(answer === 'True' ? 0 : 1)
      .check()
  } else {
    const options = editor.getByTestId('answer-row')
    const first = options.first().locator('textarea')
    const second = options.nth(1).locator('textarea')
    if (type === 'MULTIPLE_CHOICE') {
      const add = editor.getByRole('button', { name: 'Add answer' })
      await add.click()
      await add.press('Enter')
      await expect(options).toHaveCount(6)
      await expect(options.last().locator('textarea')).toBeFocused()
      await options.last().getByRole('button').click()
      await options.last().getByRole('button').click()
      await expect(options).toHaveCount(4)
      await first.fill(answer)
      await second.fill(answer)
      await expect(save).toBeDisabled()
      await expect(editor.getByRole('alert')).toBeVisible()
    }
    await first.fill(requireFixture(distractor, 'incorrect option'))
    await second.fill(answer)
    await options.nth(1).getByRole('radio').check()
    if (type === 'MATCH_WORD_IMAGE' || type === 'LISTEN_CHOOSE') {
      const media = editor.locator('input[type=url]')
      await expect(save).toBeDisabled()
      await media.fill('missing address')
      await expect(media).toHaveAttribute('aria-invalid', 'true')
      await expect(save).toBeDisabled()
      await media.fill(type === 'MATCH_WORD_IMAGE' ? picture : recording)
      await expect(editor.getByRole('alert')).toHaveCount(0)
      if (type === 'LISTEN_CHOOSE') {
        await options.first().getByRole('textbox').last().fill(feedback)
        await editor.locator('textarea[id$="-explanation"]').fill('水 means water.')
      }
    }
  }
  await save.click()
  await expect(admin.getByTestId('quiz-question')).toHaveCount(position + 1)
  await expect(admin.getByTestId('quiz-question').last()).toContainText(text)
}

async function fillWord(row: Locator, word: Word) {
  for (const [column, value] of word.entries()) await row.locator('input').nth(column).fill(value)
}

async function publishLesson(admin: Page, course: Course, index: number) {
  const [word, other] = lessonWords(course, index)
  const title = 'Reading ' + word[2]
  // In the first class deliberately leave unit two empty until all four lessons are published.
  const unit = course === landscapes ? 0 : Math.floor(index / 2)
  await admin.getByTestId('class-unit').nth(unit).locator('.class-unit-add button').click()
  const dialog = admin.getByTestId('unit-dialog')
  await dialog.getByRole('textbox').fill(title)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(admin.locator('#lesson-title')).toHaveValue(title)
  await admin.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button').click()
  await fillWord(admin.locator('.lesson-phrases [data-row-item]'), word)
  await admin.getByTestId('save-draft').click()
  await expect(admin.locator('#lesson-video-file')).toBeEnabled()
  await expect(admin.getByTestId('save-draft')).toBeDisabled()
  await admin.locator('#lesson-video-file').setInputFiles('e2e/fixtures/Playback.webm')
  await expect(admin.locator('.lesson-video-file')).toContainText('Playback')
  await admin.getByRole('link', { name: /^Activities/ }).click()
  const drawer = admin.getByTestId('activity-drawer')
  for (const [position, activity] of ['Review', 'Write', 'Match'].entries()) {
    await admin.getByTestId('add-activity-' + (position + 1)).click()
    await drawer.getByTestId('activity-title').fill(activity + ' ' + word[2])
    const rows = drawer.locator('[data-row-item]')
    if (position === 0) {
      await rows.first().locator('[data-row-remove]').click()
      await expect(drawer.getByTestId('no-cards')).toBeVisible()
    } else {
      await fillWord(rows.first(), word)
      if (position === 2) await fillWord(rows.last(), other)
    }
    await drawer.getByRole('button', { name: 'Save activity' }).click()
    await expect(drawer).toBeHidden()
  }
  await admin.getByRole('link', { name: /^Quiz/ }).click()
  const publish = admin.getByTestId('open-publish')
  for (const [position, question] of questions(course, index).entries()) {
    await expect(publish).toBeDisabled()
    await writeQuestion(admin, position, question)
  }
  await expect(admin.getByTestId('add-question')).toBeDisabled()
  if (course === menu && index < 2) {
    const rows = admin.getByTestId('quiz-question')
    const titles = rows.locator('.row-list-title')
    const original = await titles.allTextContents()
    await admin.getByRole('button', { name: 'Delete question 3', exact: true }).click()
    await expect(rows).toHaveCount(4)
    await expect(publish).toBeDisabled()
    await admin.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(titles).toHaveText(original)
    await admin.reload()
    await expect(titles).toHaveText(original)
    await rows.first().locator('[data-question-edit]').click()
    const editor = admin.getByRole('dialog')
    await expect(editor.getByTestId('answer-row').nth(1).getByRole('radio')).toBeChecked()
    if (index === 1) {
      await expect(editor.getByTestId('answer-row').first().getByRole('textbox').last()).toHaveValue(feedback)
      await expect(editor.locator('input[type=url]')).toHaveValue(recording)
    }
    const explanation = index === 0 ? '茶 means tea.' : '水 means water. Its pinyin is shuǐ.'
    await editor.locator('textarea[id$="-explanation"]').fill(explanation)
    await editor.getByTestId('question-save').click()
    await expect(rows.first()).toContainText(explanation)
  }
  await publish.click()
  await admin.getByTestId('publish-confirm').click()
  await admin.getByTestId('open-class').click()
  await expect(admin.getByTestId('class-lesson')).toHaveCount(index + 1)
}

async function publishCourse(admin: Page, course: Course) {
  await openContent(admin)
  await admin.getByTestId('admin-classes-new').click()
  const form = admin.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(course.title)
  await form.locator('textarea').fill('Learn four characters for ' + course.title.toLowerCase() + '.')
  await form.locator('select[id$="-theme"]').selectOption({ index: 1 })
  await form.getByTestId('new-class-create').click()
  await expect(admin.locator('h1')).toHaveText(course.title)
  const id = await numberIn(admin.url(), /\/classes\/(\d+)/)
  const units = admin.getByTestId('class-unit')
  for (const [index, unit] of course.units.entries()) {
    await admin.getByTestId(index === 0 ? 'add-first-unit' : 'add-unit').click()
    const dialog = admin.getByTestId('unit-dialog')
    await dialog.getByRole('textbox').fill(unit)
    await dialog.getByTestId('unit-dialog-confirm').click()
    await expect(units).toHaveCount(index + 1)
  }
  const publish = admin.getByTestId('publish-class')
  for (const index of course.words.keys()) {
    await expect(publish).toBeDisabled()
    await test.step(course.title + ' lesson ' + (index + 1), () => publishLesson(admin, course, index))
  }
  const distribution = () =>
    fixtureSql(`SELECT COUNT(l.id) FROM learning_modules m LEFT JOIN lessons l ON l.module_id=m.id
      AND l.content_status='PUBLISHED' WHERE m.course_package_id=${id} GROUP BY m.id,m.sort_order ORDER BY m.sort_order`)
      .trim()
      .split(/\r?\n/)
      .map(Number)
  if (course === landscapes) {
    await expect(publish).toBeDisabled()
    await expect(admin.getByTestId('class-notice')).toContainText('at least one in each unit')
    expect(distribution()).toEqual([4, 0])
    await units.first().getByTestId('class-lesson').last().getByRole('link').click()
    await admin.locator('#lesson-unit').selectOption({ index: 1 })
    await admin.getByTestId('save-draft').click()
    await expect(toast(admin, 'Lesson moved to the new unit.')).toBeVisible()
    await admin.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course.title }).click()
    await expect(units.last().getByTestId('class-lesson')).toHaveCount(1)
    expect(distribution()).toEqual([3, 1])
  } else expect(distribution()).toEqual([2, 2])
  await publish.click()
  await admin.getByTestId('publish-class-confirm').click()
  await expect(admin.getByTestId('archive-class')).toBeVisible()
  expect(
    fixtureSql(`SELECT COUNT(DISTINCT q.id),COUNT(i.id),COUNT(DISTINCT i.question_type)
    FROM learning_modules m JOIN lessons l ON l.module_id=m.id JOIN quizzes q ON q.lesson_id=l.id
    JOIN quiz_questions i ON i.quiz_id=q.id WHERE m.course_package_id=${id}
    AND l.content_status='PUBLISHED' AND q.content_status='PUBLISHED'`).trim(),
  ).toBe([4, 20, course === menu ? 10 : 1].join('\t'))
  return id
}

async function lastCatalogueEntry(page: Page, list: string) {
  const cards = page.locator('.class-catalogue-card-link')
  const pager = page.locator('main .pagination-pages button')
  await expect(cards).toHaveCount(12)
  const first = await cards.allTextContents()
  expect(first).toContain(menu.title)
  await expect(pager.first()).toBeDisabled()
  await pager.last().click()
  await expect(page).toHaveURL(list + '?page=2')
  await expect(cards).toHaveCount(1)
  const title = await cards.innerText()
  expect(new Set([...first, title]).size).toBe(13)
  await expect(pager.last()).toBeDisabled()
  await page.reload()
  await expect(cards).toHaveText([title])
  await pager.first().click()
  await expect(cards).toHaveText(first)
  await pager.last().click()
  await expect(cards).toHaveText([title])
  await cards.click()
  await expect(page.locator('h1')).toHaveText(title)
  await page.goBack()
  await expect(page).toHaveURL(list + '?page=2')
  await expect(cards).toHaveText([title])
  await page.goto(list + '?page=9999')
  await expect(page).toHaveURL(list + '?page=2')
  await expect(cards).toHaveText([title])
  return title
}

async function takeMenuQuiz(page: Page, index: number, missAudio: boolean) {
  for (const [position, [type, prompt, answer, wrong]] of questions(menu, index).entries()) {
    await expect(page.getByTestId('quiz-position')).toHaveText('Question ' + (position + 1) + ' of 5')
    await expect(page.locator('.class-quiz-question h2')).toHaveText(prompt)
    if (type === 'MATCH_WORD_IMAGE') {
      const image = page.locator('img.class-quiz-image')
      await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(96)
    }
    if (type === 'REARRANGE_SENTENCE' || type === 'FILL_BLANK') {
      const input = page.locator('input[id^=answer-]')
      const next = page.getByTestId('quiz-next')
      const saved = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
      await input.fill('草稿')
      expect((await saved).status()).toBe(200)
      await expect(next).toBeEnabled()
      const cleared = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\/\d+\?/)
      await input.clear()
      expect((await cleared).status()).toBe(200)
      await expect(next).toBeDisabled()
      await page.reload()
      for (const [, , previous] of questions(menu, index).slice(0, position)) {
        const selected = missAudio ? '茶' : previous
        await expect(page.getByRole('radio', { name: selected, exact: true })).toBeChecked()
        await next.click()
      }
      await expect(input).toHaveValue('')
      await expect(next).toBeDisabled()
      await input.fill(answer)
    } else {
      const choice = missAudio && type === 'LISTEN_CHOOSE' ? requireFixture(wrong, 'wrong drink') : answer
      await page.getByRole('radio', { name: choice, exact: true }).click()
    }
    if (position < 4) await page.getByTestId('quiz-next').click()
  }
  const submitted = page.waitForResponse(/\/quiz-attempts\/\d+\/submit(?:\?|$)/)
  await page.getByTestId('quiz-submit').click()
  expect((await submitted).status()).toBe(200)
  await expect(page.getByTestId('quiz-result')).toContainText(missAudio ? '4 out of 5 (80%)' : '5 out of 5 (100%)')
  await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
  return numberIn(page.url(), /\?attempt=(\d+)/)
}

async function reviewRecording(page: Page, attempt: number) {
  const review = page.locator('.quiz-review-item')
  await expect(review).toContainText(listening)
  await expect(review.getByTestId('quiz-review-feedback')).toHaveText(feedback)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('quiz-best').click()
  await expect(page).toHaveURL(new RegExp('/attempts/' + attempt + '$'))
  await expect(page.getByRole('definition')).toHaveText('4 out of 5 (80%)')
  await expect(review.locator('.quiz-review-line strong')).toHaveText(['茶', '水'])
  await expect(review.getByTestId('quiz-review-feedback')).toHaveText(feedback)
  await expect(review.locator('.quiz-review-line.is-muted')).toHaveText('水 means water. Its pinyin is shuǐ.')
  const play = review.getByRole('button', { name: 'Play audio' })
  await play.click()
  await expect(review.getByRole('alert')).toBeVisible()
  const ended = await recoverAudio(page, recording)
  await play.click()
  await expect.poll(ended).toBe(true)
  await expect(review.getByRole('alert')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Reading water' }).click()
  await expect(page.getByTestId('quiz-start')).toHaveText('Retake quiz')
  await page.getByTestId('quiz-start').click()
}

async function studyMenuLesson(page: Page, index: number) {
  const [word, other] = lessonWords(menu, index)
  await page.getByTestId('continue-class').click()
  await expect(page.locator('h1')).toHaveText('Reading ' + word[2])
  const watched = page.waitForResponse(/\/lessons\/\d+\/video\/watched\?/)
  await page.getByTestId('video-play').click()
  await expect.poll(() => page.locator('.lesson-video video').evaluate((video) => video.ended)).toBe(true)
  expect((await watched).status()).toBe(200)
  await page.getByTestId('video-close').click()
  await page.getByTestId('lesson-next').click()
  await expect(page.locator('.class-flashcard-word')).toHaveText(word[0])
  await page.getByRole('button', { name: /Show meaning$/ }).click()
  await expect(page.locator('.class-flashcard-meaning')).toHaveText(word[2])
  await page.getByTestId('activity-finish').click()
  await page.locator('a[href*="/activities/tracing/"]').click()
  await traceClassWord(page, word[0])
  await page.locator('a[href*="/activities/matching/"]').click()
  for (const [left, , right] of [word, other]) await pairClassItems(page, left, right)
  await page.getByTestId('finish-lesson').click()
  await page.getByTestId('lesson-next').click()
  const first = await takeMenuQuiz(page, index, index === 1)
  if (index === 1) {
    await reviewRecording(page, first)
    expect(await takeMenuQuiz(page, index, false)).not.toBe(first)
  }
  await page.getByTestId('quiz-result-next').click()
  await expect(page.locator('.student-lesson-best-figure')).toHaveText('100%')
  if (index === 1) {
    await page.getByTestId('quiz-history').click()
    const history = page.getByTestId('quiz-history-list').getByRole('link')
    await expect(history).toHaveCount(2)
    await expect(history.last()).toContainText('80%')
    await expect(history.last()).toHaveAttribute('href', new RegExp('/attempts/' + first + '$'))
  }
  await page.getByTestId('lesson-next').click()
  await expect(page.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(index + 1)
}

test('thirteen published classes span two pages until enrolment, and all ten authored question types lead to a completed class', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(720_000)
  const admin = otherDevice.page
  const live = () => Number(fixtureSql("SELECT COUNT(*) FROM course_packages WHERE content_status='PUBLISHED'"))
  expect(live()).toBe(8)
  await openRecord(admin, 'Mandarin Foundations', 'ARCHIVED_CLASS')
  await admin.getByTestId('restore-class').click()
  await expect(admin.getByTestId('archive-class')).toBeVisible()
  expect(live()).toBe(9)
  for (const [index, course] of [landscapes, directions, colours].entries()) {
    await publishCourse(admin, course)
    expect(live()).toBe(10 + index)
  }
  await page.goto('/')
  await page.getByRole('main').getByRole('link', { name: 'Explore classes' }).click()
  const cards = page.locator('.class-catalogue-card-link')
  await expect(cards).toHaveCount(12)
  await expect(page.locator('main .pagination-pages')).toHaveCount(0)
  const id = await publishCourse(admin, menu)
  expect(live()).toBe(13)
  await page.reload()
  const last = await lastCatalogueEntry(page, '/classes')
  const learner = await registerStudent(page, 'Menu Reader', 'menu-reader')
  const student = studentId(learner.email)
  await postponeSetup(page)
  await findClasses(page)
  const list = '/student/classes/find'
  expect(await lastCatalogueEntry(page, list)).toBe(last)
  const membership = () =>
    fixtureSql(`SELECT course_package_id FROM class_enrolments WHERE student_id=${student}`).trim()
  await join(page, last)
  const chosen = await numberIn(page.url(), /\/classes\/(\d+)/)
  expect(chosen).not.toBe(id)
  await page.reload()
  await expect(page.getByTestId('leave-class')).toBeVisible()
  expect(membership()).toBe(String(chosen))
  await leave(page)
  expect(membership()).toBe('')
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await join(page, menu.title)
  expect(membership()).toBe(String(id))

  // Only the external picture and recording are local fixtures. The application supplies
  // the saved question text, URLs, options, feedback, scores and the uploaded WebM.
  await page.route(picture, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><text x="10" y="65" font-size="54">茶</text></svg>',
    }),
  )
  await page.route(recording, (route) => route.fulfill({ status: 200, contentType: 'audio/mpeg', body: '' }))
  for (const index of menu.words.keys()) {
    await test.step('Learn ' + lessonWords(menu, index)[0][2], () => studyMenuLesson(page, index))
  }
  await page.reload()
  const next = page.getByTestId('class-next')
  await expect(next).toContainText('You finished every lesson of this class')
  await expect(page.getByTestId('continue-class')).toHaveCount(0)
  expect(
    fixtureSql(`SELECT total_points,
    (SELECT COUNT(*) FROM class_activity_completions WHERE student_id=s.id),
    (SELECT COUNT(*) FROM lesson_progress WHERE student_id=s.id AND completed),
    (SELECT COUNT(*) FROM video_progress WHERE student_id=s.id AND completed),
    (SELECT COUNT(*) FROM quiz_attempts WHERE student_id=s.id AND submitted),
    (SELECT COUNT(*) FROM quiz_attempts WHERE student_id=s.id AND submitted AND score=max_score),
    (SELECT COUNT(*) FROM quiz_attempt_answers i JOIN quiz_attempts a ON a.id=i.quiz_attempt_id WHERE a.student_id=s.id)
    FROM student_profiles s WHERE id=${student}`).trim(),
  ).toBe([0, 12, 4, 4, 5, 4, 25].join('\t'))
  await next.getByRole('link', { name: 'Find classes', exact: true }).click()
  await expect(page).toHaveURL(list)
  const otherTitles = async () => {
    await expect(cards).toHaveCount(12)
    await expect(cards.filter({ hasText: menu.title })).toHaveCount(0)
    await expect(page.locator('main .pagination-pages')).toHaveCount(0)
    expect(await cards.allTextContents()).toContain(last)
  }
  await otherTitles()
  await page.goto(list + '?page=2')
  await expect(page).toHaveURL(list)
  await otherTitles()
  expect(membership()).toBe(String(id))
  await admin.reload()
  await expect(admin.getByRole('main')).toContainText('1 learner joined')
})
