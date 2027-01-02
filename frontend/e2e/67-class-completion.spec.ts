import type { Locator, Page } from '@playwright/test'

import type { ActivityPlay, ClassEnrolment, QuizResult, QuizSession, StudentLesson } from '../src/types/classes'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { CLASSMATES_QUIZ, expectTraceCharacter, traceClassCharacter, MY_CLASS } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  numberIn,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
  toast,
} from './support'

const lesson = 'Meeting Classmates'
const courseLink = (page: Page) => page.getByRole('link', { name: 'Open class: ' + MY_CLASS, exact: true })
const joinButton = (page: Page) => page.getByTestId('join-class')
const leaveButton = (page: Page) => page.getByTestId('leave-class')
const confirm = (page: Page) => page.getByTestId('confirm-dialog-confirm')
const quizButton = (page: Page) => page.getByTestId('quiz-start')
const result = (page: Page) => page.getByTestId('quiz-result')
const choice = (page: Page) => page.getByRole('radio', { name: CLASSMATES_QUIZ[0].correct })
const preview = (page: Page) => page.getByRole('link', { name: 'View class ' + MY_CLASS, exact: true })

async function find(page: Page) {
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await preview(page).click()
  await expect(joinButton(page)).toBeEnabled()
  return numberIn(page.url(), /\/classes\/(\d+)/)
}

async function newLearner(page: Page, name: string) {
  const account = await registerStudent(page, 'Class Reader', name)
  await postponeSetup(page)
  const id = await find(page)
  const student = studentId(account.email)
  const membership = () =>
    fixtureSql(`SELECT id FROM class_enrolments
    WHERE student_id=${student} AND course_package_id=${id}`).trim()
  expect(membership()).toBe('')
  return { account, student, id, membership }
}

async function open(page: Page) {
  await courseLink(page).click()
  await expect(leaveButton(page)).toBeEnabled()
}

async function join(page: Page) {
  const pending = page.waitForResponse(/\/students\/classes\/\d+\/join\?/)
  await joinButton(page).click()
  const response = await pending
  const enrolment = await resultOf<ClassEnrolment>(response)
  expect(new URL(response.url()).searchParams.get('requestId')).toBe(enrolment.requestId)
  await expect(courseLink(page)).toBeVisible()
  return enrolment
}

async function leave(page: Page, version: number) {
  await leaveButton(page).click()
  const leaving = page.waitForResponse(/\/students\/classes\/\d+\/leave\?/)
  await confirm(page).click()
  const response = await leaving
  expect(new URL(response.url()).searchParams.get('expectedEnrolmentId')).toBe(String(version))
  await resultOf<void>(response)
  await expect(page).toHaveURL('/student/classes')
  await expect(page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true })).toBeVisible()
  await expect(courseLink(page)).toHaveCount(0)
}

// Hold one click before it reaches the server. The second user acts on the real current state.
// The browser still sends its original request, and receives the server's own response.
async function later(button: Locator, path: RegExp, meanwhile: () => Promise<void>) {
  const page = button.page()
  const release = Promise.withResolvers<void>()
  await page.route(
    path,
    async (route) => {
      await release.promise
      await route.continue()
    },
    { times: 1 },
  )
  const pending = page.waitForResponse(path)
  try {
    await Promise.all([page.waitForRequest(path), button.click()])
    await expect(button).toBeDisabled()
    await meanwhile()
  } finally {
    release.resolve()
  }
  return pending
}

test('a later join cannot undo the winning device, and late leave confirmations cannot remove a replacement enrolment', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(120_000)
  expectedConsoleErrors.push(CONFLICT)
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  const { account, id, membership } = await newLearner(page, 'membership-version')
  const peer = otherDevice.page
  await signIn(peer, account)
  expect(await find(peer)).toBe(id)
  const joined = (tab: Page) => toast(tab, MY_CLASS + ' is in My classes.')
  const undo = (tab: Page) => joined(tab).getByRole('button', { name: 'Undo' })
  let original = 0
  const late = await later(joinButton(page), /\/students\/classes\/\d+\/join\?/, async () => {
    const accepted = await join(peer)
    original = accepted.id
    await expect(undo(peer)).toBeVisible()
    await undo(peer).hover()
    expect(membership()).toBe(String(original))
  })
  const duplicate = await resultOf<ClassEnrolment>(late)
  expect(duplicate.id).toBe(original)
  expect(duplicate.requestId).not.toBe(new URL(late.url()).searchParams.get('requestId'))
  await expect(joined(page)).toBeVisible()
  await expect(undo(page)).toHaveCount(0)
  expect(membership()).toBe(String(original))

  // The winning device still offers Undo. Hold its toast while the other device leaves and rejoins.
  await open(page)
  await leave(page, original)
  expect(await find(page)).toBe(id)
  const rejoined = await join(page)
  expect(rejoined.id).not.toBe(original)
  const leaving = /\/students\/classes\/\d+\/leave\?/
  const expired = peer.waitForResponse(leaving)
  await undo(peer).click()
  const refused = await expired
  expect(new URL(refused.url()).searchParams.get('expectedEnrolmentId')).toBe(String(original))
  expect(refused.status()).toBe(409)
  await expect(peer.locator('.data-notice')).toContainText(
    'You joined this class again. Your new membership is unchanged.',
  )
  await expect(courseLink(peer)).toBeVisible()
  expect(membership()).toBe(String(rejoined.id))

  await open(page)
  await open(peer)
  await leaveButton(page).click()
  let replacement = 0
  const stale = await later(confirm(page), leaving, async () => {
    await leave(peer, rejoined.id)
    expect(membership()).toBe('')
    expect(await find(peer)).toBe(id)
    replacement = (await join(peer)).id
    expect(replacement).not.toBe(rejoined.id)
    expect(membership()).toBe(String(replacement))
  })
  expect(new URL(stale.url()).searchParams.get('expectedEnrolmentId')).toBe(String(rejoined.id))
  expect(stale.status()).toBe(409)
  await expect(page.getByTestId('confirm-dialog')).toBeHidden()
  await expect(page.locator('.data-notice')).toContainText(
    'You joined this class again. Your new membership is unchanged.',
  )
  await expect(leaveButton(page)).toBeEnabled()
  expect(membership()).toBe(String(replacement))

  // Both devices now confirm leaving that same replacement. The late click is harmless.
  await open(peer)
  await leaveButton(page).click()
  await expect(page.locator('.data-notice')).toHaveCount(0)
  const again = await later(confirm(page), leaving, async () => {
    await leave(peer, replacement)
    expect(membership()).toBe('')
  })
  expect(new URL(again.url()).searchParams.get('expectedEnrolmentId')).toBe(String(replacement))
  await resultOf<void>(again)
  await expect(page).toHaveURL('/student/classes')
  await expect(toast(page, 'You left ' + MY_CLASS + '.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true })).toBeVisible()
  await expect(courseLink(page)).toHaveCount(0)
  expect(await find(page)).toBe(id)
  expect(membership()).toBe('')
})

const onQuiz = /\/students\/classes\/quizzes\/\d+\/attempts$/
const submit = /\/quiz-attempts\/\d+\/submit$/
const submitButton = (page: Page) => page.getByTestId('quiz-submit')
const retake = (page: Page) => page.getByRole('button', { name: 'Retake quiz' })
const question = (page: Page) => page.getByTestId('quiz-position')
const mark = '4 out of 5 (80%)'

async function firstLesson(page: Page) {
  await open(page)
  await page.getByTestId('continue-class').click()
  await expect(page.locator('h1')).toHaveText(lesson)
  await expect(quizButton(page)).toBeEnabled()
  return page.url()
}

async function start(button: Locator) {
  const page = button.page()
  const opened = page.waitForResponse(onQuiz)
  await button.click()
  const current = await resultOf<QuizSession>(opened)
  expect(current.quiz.lessonTitle).toBe(lesson)
  await expect(question(page)).toHaveText('Question 1 of 5')
  return current
}

async function saveFirst(page: Page) {
  const saved = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
  await choice(page).click()
  expect((await saved).status()).toBe(200)
  await expect(choice(page)).toBeChecked()
  await expect(page.getByTestId('quiz-next')).toBeEnabled()
}

// Save every answer before submitting. A second device can inspect the same five answers.
async function fill(page: Page, alreadySaved = false) {
  for (const [index, item] of CLASSMATES_QUIZ.entries()) {
    await expect(question(page)).toHaveText('Question ' + (index + 1) + ' of 5')
    const answer = page.getByRole('radio', { name: index === 0 ? item.wrong : item.correct })
    if (alreadySaved) await expect(answer).toBeChecked()
    else await answer.click()
    if (index < 4) await page.getByTestId('quiz-next').click()
  }
  await expect(submitButton(page)).toBeEnabled()
}

async function finish(page: Page) {
  const saved = page.waitForResponse(submit)
  await submitButton(page).click()
  const receipt = await resultOf<QuizResult>(saved)
  await expect(result(page)).toContainText(mark)
  await expect(page).toHaveURL((url) => url.searchParams.get('attempt') === String(receipt.attemptId))
  return receipt
}

function records(student: number) {
  return fixtureSql(`SELECT a.id,a.submitted+0,a.score,a.max_score,COUNT(i.id),
    COALESCE(GROUP_CONCAT(i.selected_option_id ORDER BY i.id),'-')
    FROM quiz_attempts a LEFT JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
    WHERE a.student_id=${student} GROUP BY a.id ORDER BY a.id`)
    .trim()
    .split(/\r?\n/)
}

test('two devices submit one saved quiz, a late discard reads the final result and both can discard only the retake', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const { account, student } = await newLearner(page, 'quiz-same-submit')
  await join(page)
  const lessonAddress = await firstLesson(page)
  const { attemptId } = await start(quizButton(page))
  await fill(page)
  const peer = otherDevice.page
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  await signIn(peer, account)
  await sidebar(peer).getByRole('link', { name: 'Classes' }).click()
  await firstLesson(peer)
  const second = await start(quizButton(peer))
  expect(second.attemptId).toBe(attemptId)
  expect(second.answers).toHaveLength(5)
  await fill(peer, true)
  const old = await peer.context().newPage()
  await old.goto(peer.url())
  await expect(old.getByRole('radio', { name: CLASSMATES_QUIZ[0].wrong })).toBeChecked()
  await old.getByTestId('focus-close').click()
  await expect(confirm(old)).toBeEnabled()
  const badges = () =>
    fixtureSql(`SELECT count(*) FROM student_badges sb JOIN badges b ON b.id=sb.badge_id
    WHERE sb.student_id=${student} AND b.name='Quiz Star'`).trim()
  expect(badges()).toBe('0')
  const responses: QuizResult[] = []
  const late = await later(submitButton(page), submit, async () => {
    const first = await finish(peer)
    expect(first.newBadges).toEqual(['QUIZ_STAR'])
    await expect(peer.getByTestId('new-badges')).toContainText('Quiz Star')
    responses.push(first)
  })
  const repeated = await resultOf<QuizResult>(late)
  const initial = responses[0]!
  expect(repeated).toEqual({ ...initial, submittedAt: expect.any(String), newBadges: [] })
  // MySQL stores to microseconds. The first response can carry finer JVM clock precision.
  expect(Math.abs(Date.parse(initial.submittedAt) - Date.parse(repeated.submittedAt))).toBeLessThanOrEqual(1)
  await expect(result(page)).toContainText(mark)
  await expect(page.getByTestId('new-badges')).toHaveCount(0)
  const history = records(student)
  expect(history).toHaveLength(1)
  expect(history[0]?.split('\t').slice(0, 5)).toEqual([String(attemptId), '1', '8', '10', '5'])
  expect(badges()).toBe('1')

  const discard = /\/quiz-attempts\/\d+\?/
  const denied = old.waitForResponse(discard)
  await confirm(old).click()
  expect((await denied).status()).toBe(409)
  await expect(old.getByTestId('confirm-dialog')).toBeHidden()
  await expect(old.locator('.data-notice')).toContainText('This quiz attempt has already been submitted.')
  const current = old.waitForResponse(/\/quiz-attempts\/\d+\/state$/)
  await old.getByTestId('quiz-reload').click()
  expect(await resultOf<QuizResult>(current)).toEqual(repeated)
  await expect(result(old)).toContainText(mark)
  await expect(old).toHaveURL((url) => url.searchParams.get('attempt') === String(attemptId))
  await old.close()
  expect(records(student)).toEqual(history)

  const next = await start(retake(page))
  expect(next.attemptId).not.toBe(attemptId)
  await saveFirst(page)
  expect((await start(retake(peer))).attemptId).toBe(next.attemptId)
  await expect(choice(peer)).toBeChecked()
  expect(records(student)).toHaveLength(2)
  await page.getByTestId('focus-close').click()
  await peer.getByTestId('focus-close').click()
  const harmless = await later(confirm(page), discard, async () => {
    const deleted = peer.waitForResponse(discard)
    await confirm(peer).click()
    await resultOf<void>(deleted)
    await expect(peer).toHaveURL(lessonAddress)
    expect(records(student)).toEqual(history)
  })
  await resultOf<void>(harmless)
  await expect(page).toHaveURL(lessonAddress)
  for (const tab of [page, peer]) {
    await tab.reload()
    await expect(quizButton(tab)).toHaveText('Retake quiz')
    await expect(tab.getByTestId('quiz-history')).toHaveCount(0)
    await tab.getByTestId('quiz-best').click()
    await expect(tab.getByRole('definition')).toHaveText(mark)
    await expect(tab).toHaveURL((url) => url.pathname.endsWith('/attempts/' + attemptId))
  }
  expect(badges()).toBe('1')
  expect(records(student)).toEqual(history)
  expect(fixtureSql(`SELECT COUNT(*) FROM quiz_attempt_answers WHERE quiz_attempt_id=${next.attemptId}`).trim()).toBe(
    '0',
  )
})

async function content(admin: Page, type: 'CLASS' | 'LESSON') {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).getByRole('link', { name: 'Content' }).click()
  await admin.getByTestId('admin-classes-type').selectOption(type)
  await admin.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  const title = type === 'CLASS' ? MY_CLASS : lesson
  await search.fill(title)
  await search.press('Enter')
  const row = admin.getByTestId('admin-classes-row')
  await expect(row).toHaveCount(1)
  await expect(row.locator('td').first()).toHaveText(title)
  await row.getByRole('link').click()
  if (type === 'CLASS') await expect(admin.locator('h1')).toHaveText(title)
  else await expect(admin.locator('#lesson-title')).toHaveValue(title)
}

async function recorded(page: Page) {
  const learner = await newLearner(page, 'history-owner')
  const enrolled = await join(page)
  const address = await firstLesson(page)
  const { quiz } = await start(quizButton(page))
  await fill(page)
  const score = await finish(page)
  expect(score.percent).toBe(80)
  await page.getByTestId('focus-close').click()
  await expect(page).toHaveURL(address)
  const best = page.getByTestId('quiz-best')
  await expect(best).toHaveAttribute('href', new RegExp('/attempts/' + score.attemptId + '$'))
  return { ...learner, enrolled, address, quiz, score }
}

test('archiving the whole class blocks an in-flight leave and an open retake but keeps access to the earlier score', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(120_000)
  expectedConsoleErrors.push(CONFLICT)
  const { student, id, membership, enrolled, address, quiz, score } = await recorded(page)
  const { attemptId } = await start(quizButton(page))
  await saveFirst(page)
  const prior = records(student)
  expect(prior).toHaveLength(2)
  expect(prior[1]?.split('\t').slice(0, 5)).toEqual([String(attemptId), '0', 'NULL', 'NULL', '1'])
  const oldClass = await page.context().newPage()
  await oldClass.goto(address)
  await oldClass.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: MY_CLASS }).click()
  await leaveButton(oldClass).click()
  const admin = otherDevice.page
  await content(admin, 'CLASS')
  const status = () => fixtureSql(`SELECT content_status FROM course_packages WHERE id=${id}`).trim()
  const archive = admin.getByTestId('archive-class')
  const restore = admin.getByTestId('restore-class')
  await archive.click()
  try {
    const blocked = await later(confirm(oldClass), /\/students\/classes\/\d+\/leave\?/, async () => {
      await confirm(admin).click()
      await expect(restore).toBeVisible()
      expect(status()).toBe('ARCHIVED')
    })
    expect(blocked.status()).toBe(409)
    expect(new URL(blocked.url()).searchParams.get('expectedEnrolmentId')).toBe(String(enrolled.id))
    await expect(oldClass.getByTestId('confirm-dialog')).toBeHidden()
    await expect(oldClass.getByTestId('class-archived')).toBeVisible()
    await expect(leaveButton(oldClass)).toHaveCount(0)
    await expect(oldClass.getByTestId('continue-class')).toHaveCount(0)
    expect(membership()).toBe(String(enrolled.id))

    const rejected = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
    await page.getByRole('radio', { name: CLASSMATES_QUIZ[0].wrong }).click()
    expect((await rejected).status()).toBe(409)
    const panel = page.locator('.state-panel')
    await expect(panel).toContainText('This class is archived.')
    await expect(panel.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await expect(page.getByRole('radio')).toHaveCount(0)
    const read = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith('/students/classes/lessons/' + quiz.lessonId),
    )
    await panel.getByRole('link', { name: 'Open lesson', exact: true }).click()
    const frozen = await resultOf<StudentLesson>(read)
    expect(frozen).toMatchObject({
      archived: true,
      available: true,
      video: { streamPath: null, externalUrl: null },
      quiz: { attemptCount: 1, bestAttemptId: score.attemptId, inProgress: false },
    })
    await expect(page).toHaveURL(address)
    await expect(quizButton(page)).toBeDisabled()
    await expect(page.locator('a.student-lesson-activity')).toHaveCount(0)
    await expect(page.locator('.student-lesson-activity')).toHaveCount(3)
    await expect(page.locator('.lesson-video a, .lesson-video button')).toHaveCount(0)
    await page.getByTestId('quiz-best').click()
    await expect(page.getByRole('definition')).toHaveText(mark)
    await page.reload()
    await expect(page.locator('.quiz-review-item')).toHaveCount(1)
    expect(records(student)).toEqual(prior)
  } finally {
    if (await restore.isVisible()) {
      await restore.click()
      await expect(archive).toBeVisible()
    }
    await oldClass.close()
  }
  expect(status()).toBe('PUBLISHED')
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: lesson, exact: true }).click()
  await expect(quizButton(page)).toHaveText('Resume quiz')
  const resumed = await start(quizButton(page))
  expect(resumed.attemptId).toBe(attemptId)
  await expect(choice(page)).toBeChecked()
  expect(records(student)).toEqual(prior)
  await page.getByTestId('focus-close').click()
  await confirm(page).click()
  await expect(quizButton(page)).toHaveText('Retake quiz')
  expect(membership()).toBe(String(enrolled.id))
  expect(records(student)).toEqual(prior.slice(0, 1))
})

test('a withdrawn lesson bookmark keeps only the member’s own history and is private again after leaving', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(120_000)
  expectedConsoleErrors.push(failedWith(404))
  const { student, account, membership, enrolled, address, quiz, score } = await recorded(page)
  const prior = records(student)
  const best = page.getByTestId('quiz-best')
  await best.click()
  await expect(page.getByRole('definition')).toHaveText(mark)
  const savedScore = page.url()
  const lessonPath = '/students/classes/lessons/' + quiz.lessonId
  const scorePath = '/students/classes/quiz-attempts/' + score.attemptId
  const panel = page.locator('main .state-panel')
  const openClass = panel.getByRole('link', { name: 'Open class', exact: true })
  const hidden = 'This lesson is no longer available'
  const item = page.locator('.student-class-lesson').filter({ hasText: lesson })
  const admin = otherDevice.page
  await content(admin, 'LESSON')
  const archive = admin.getByTestId('archive-lesson')
  const restore = admin.getByTestId('restore-lesson')
  const status = () => fixtureSql(`SELECT content_status FROM lessons WHERE id=${quiz.lessonId}`).trim()

  async function denied(url: string, path: string) {
    const refused = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(path))
    await page.goto(url)
    expect((await refused).status()).toBe(404)
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await expect(page.getByTestId('system-join')).toHaveCount(0)
    await expect(result(page)).toHaveCount(0)
    await expect(page.locator('.quiz-review-item')).toHaveCount(0)
    await expect(best).toHaveCount(0)
  }
  async function withdrawn() {
    const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(lessonPath))
    await page.goto(address)
    const found = await resultOf<StudentLesson>(read)
    expect(found).toMatchObject({ available: false, archived: false, video: null, activities: [], keyPhrases: [] })
    await expect(panel.getByRole('heading', { name: hidden })).toBeVisible()
    await expect(quizButton(page)).toHaveCount(0)
    await expect(page.locator('.student-lesson-content')).toHaveCount(0)
    return found.quiz
  }

  await archive.click()
  await confirm(admin).click()
  await expect(restore).toBeVisible()
  try {
    expect(status()).toBe('ARCHIVED')
    expect(await withdrawn()).toMatchObject({ bestAttemptId: score.attemptId, attemptCount: 1, bestPercent: 80 })
    await expect(best).toBeVisible()
    await openClass.click()
    await expect(item).toContainText('No longer available · results')
    await leave(page, enrolled.id)
    expect(membership()).toBe('')
    await denied(address, lessonPath)
    await denied(savedScore, scorePath)
    expect(records(student)).toEqual(prior)

    await panel.getByRole('link', { name: 'Classes', exact: true }).click()
    await expect(page).toHaveURL('/student/classes')
    await find(page)
    await expect(page.locator('.student-class-locked').filter({ hasText: lesson })).toHaveCount(0)
    const replacement = await join(page)
    expect(replacement.id).not.toBe(enrolled.id)
    await open(page)
    await item.click()
    await expect(panel).toContainText(hidden)
    await best.click()
    await expect(page).toHaveURL(savedScore)
    await expect(page.getByRole('definition')).toHaveText(mark)
    expect(membership()).toBe(String(replacement.id))
    await signOut(page, account)

    // On this same desktop the second member has no personal row for the hidden lesson.
    const fresh = await newLearner(page, 'history-peer')
    await join(page)
    await open(page)
    await expect(page.locator('a.student-class-lesson')).toHaveCount(4)
    await expect(item).toHaveCount(0)
    expect(await withdrawn()).toBeNull()
    await expect(best).toHaveCount(0)
    await openClass.click()
    await expect(leaveButton(page)).toBeEnabled()
    await expect(item).toHaveCount(0)
    await denied(savedScore, scorePath)
    await restore.click()
    await expect(archive).toBeVisible()
    expect(status()).toBe('PUBLISHED')
    await page.goto(address)
    await expect(quizButton(page)).toHaveText('Start quiz')
    await expect(best).toHaveCount(0)
    await denied(savedScore, scorePath)
    expect(fixtureSql(`SELECT COUNT(*) FROM quiz_attempts WHERE student_id=${fresh.student}`).trim()).toBe('0')
    await signOut(page, fresh.account)
    await signIn(page, account, new URL(savedScore).pathname)
    await expect(page.getByRole('definition')).toHaveText(mark)
    await expect(page.locator('.quiz-review-item')).toHaveCount(1)
    expect(records(student)).toEqual(prior)
  } finally {
    if (await restore.isVisible()) {
      await restore.click()
      await expect(archive).toBeVisible()
    }
  }
})

test('a full catalogue remains usable without membership counts, and the empty one offers both back and retry', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  expectedConsoleErrors.push(CONNECTION_RESET)
  const admin = otherDevice.page
  await content(admin, 'CLASS')
  const id = await numberIn(admin.url(), /\/classes\/(\d+)/)
  await admin.getByRole('link', { name: 'Details', exact: true }).click()
  const text = admin.locator('main textarea').first()
  const original = await text.inputValue()
  const long = 'W'.repeat(120)
  const save = async (value: string) => {
    await text.fill(value)
    await saveAndWait(admin.getByTestId('save-details'))
    expect(fixtureSql(`SELECT description FROM course_packages WHERE id=${id}`).trim()).toBe(value)
  }
  const membership = '**/api/v1/students/classes/catalogue/membership'
  const cards = page.locator('.class-catalogue-card-link')
  const tabs = page.getByRole('navigation', { name: 'Classes sections' })
  const view = tabs.getByRole('link', { name: /^Find classes/ })
  const mine = tabs.getByRole('link', { name: /^My classes/ })
  const account = await registerStudent(page, 'Catalogue Reader', 'join-every-class')
  const student = studentId(account.email)
  const ids = () =>
    fixtureSql(`SELECT course_package_id FROM class_enrolments
    WHERE student_id=${student} ORDER BY course_package_id`)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(Number)
  const available = fixtureSql("SELECT id FROM course_packages WHERE content_status='PUBLISHED' ORDER BY id")
    .trim()
    .split(/\s+/)
    .map(Number)
  expect(available).toHaveLength(8)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await expect(page.locator('.student-classes-empty')).toBeVisible()
  await save(long)
  try {
    await resetNextRequest(page, membership)
    await view.click()
    await expect(cards).toHaveCount(available.length)
    await expect(mine).toHaveAccessibleName('My classes')
    const error = page.locator('.data-notice')
    await expect(error.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(
      page
        .locator('.class-catalogue-card')
        .filter({ has: preview(page) })
        .getByTestId('class-card-description'),
    ).toHaveText(long)
    await preview(page).click()
    await expect(page.locator('.student-class-join-about')).toHaveText(long)
    expect(await page.locator('html').evaluate((root) => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1)
    await join(page)
    expect(ids()).toEqual([id])
  } finally {
    await save(original)
  }

  for (let count = 1; count < available.length; count++) {
    if (count === 1) await resetNextRequest(page, membership)
    await view.click()
    await expect(cards).toHaveCount(available.length - count)
    if (count === 1) {
      await page.locator('.data-notice').getByRole('button', { name: 'Try again' }).click()
      await expect(page.locator('.data-notice')).toHaveCount(0)
    }
    await expect(mine).toHaveAccessibleName('My classes ' + count)
    const name = await cards.first().innerText()
    await cards.first().click()
    await expect(page.locator('h1')).toHaveText(name)
    await join(page)
    await expect(page.locator('.student-classes-card')).toHaveCount(count + 1)
    await expect(page.getByRole('link', { name: 'Open class: ' + name, exact: true })).toBeVisible()
  }
  expect(ids()).toEqual(available)
  const panel = page.locator('.student-classes-empty .state-panel')
  const back = panel.getByRole('link', { name: 'My classes', exact: true })
  const retry = panel.getByRole('button', { name: 'Try again' })
  for (const action of ['back', 'retry']) {
    await resetNextRequest(page, membership)
    await view.click()
    await expect(retry).toBeVisible()
    await expect(panel).not.toContainText('You have joined every class')
    await expect(panel).not.toContainText('No classes yet')
    if (action === 'retry') {
      await retry.click()
      await expect(retry).toHaveCount(0)
      await expect(panel).toContainText('You have joined every class')
    }
    await back.click()
    await expect(page.locator('.student-classes-card')).toHaveCount(available.length)
  }
  await page.reload()
  await expect(page.locator('.student-classes-card')).toHaveCount(available.length)
  await view.click()
  await expect(panel).toContainText('You have joined every class')
  expect(ids()).toEqual(available)
})

test('a published tracing correction rejects an old finish, and a second tab resets its strokes when the revised work is saved', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  expectedConsoleErrors.push(CONFLICT)
  const { student } = await newLearner(page, 'tracing-version')
  await join(page)
  const lessonUrl = await firstLesson(page)
  const lessonId = await numberIn(lessonUrl, /\/lessons\/(\d+)/)
  const tracing = page.locator('a.student-lesson-activity[href*="/tracing/"]')
  const reads = /\/students\/classes\/activities\/tracing\/\d+$/
  const complete = /\/students\/classes\/activities\/tracing\/\d+\/complete\?/
  const initial = page.waitForResponse(reads)
  await tracing.click()
  const before = await resultOf<ActivityPlay>(initial)
  expect(before.lessonId).toBe(lessonId)
  expect(before.characters.map((item) => item.character)).toEqual(['名', '字'])
  const other = await page.context().newPage()
  const alsoOpened = other.waitForResponse(reads)
  await other.goto(page.url())
  expect((await resultOf<ActivityPlay>(alsoOpened)).revision).toBe(before.revision)
  const glyph = (tab: Page) => tab.locator('.class-tracing-glyph, svg.stroke-model')
  const caption = (tab: Page) => tab.locator('.class-tracing-meaning')
  const next = (tab: Page) => tab.getByTestId('activity-finish')
  const progress = (tab: Page) => tab.getByTestId('tracing-progress')
  const saved = () =>
    fixtureSql(`SELECT activity_id,times_completed FROM class_activity_completions
      WHERE student_id=${student} AND lesson_id=${lessonId} AND activity_type='TRACING'`).trim()
  for (const tab of [page, other]) {
    await expectTraceCharacter(tab, '名')
    await traceClassCharacter(tab)
    await next(tab).click()
    await expectTraceCharacter(tab, '字')
    await traceClassCharacter(tab)
  }
  expect(saved()).toBe('')

  const admin = otherDevice.page
  await content(admin, 'LESSON')
  expect(await numberIn(admin.url(), /\/lessons\/(\d+)/)).toBe(lessonId)
  await admin.getByRole('link', { name: /^Activities/ }).click()
  await admin.getByTestId('activity-slot').nth(1).getByRole('button').click()
  const drawer = admin.getByTestId('activity-drawer')
  await drawer.getByTestId('activity-title').fill('Trace 学 and 生')
  const fields = drawer.locator('[data-row-item] input')
  await expect(fields).toHaveCount(6)
  for (const [i, value] of ['学', 'xué', '', '生', 'shēng', 'student'].entries()) await fields.nth(i).fill(value)
  await drawer.getByRole('button', { name: 'Save activity' }).click()
  await expect(drawer).toBeHidden()
  await expect(admin.getByTestId('activity-slot').nth(1)).toContainText('Trace 学 and 生')
  await admin.getByTestId('open-publish').click()

  // The click carries the old revision. Only let it reach the server once publication has succeeded.
  const stale = await later(next(page), complete, async () => {
    const published = admin.waitForResponse(/\/admin\/lessons\/\d+\/publish\?/)
    await admin.getByTestId('publish-confirm').click()
    expect((await published).status()).toBe(200)
    await expect(admin.getByTestId('publish-dialog')).toBeHidden()
  })
  expect(new URL(stale.url()).searchParams.get('expectedRevision')).toBe(before.revision)
  expect(stale.status()).toBe(409)
  const panel = page.locator('.state-panel')
  await expect(panel).toContainText('This activity changed. Reload it to start again.')
  await expect(page.getByTestId('activity-done')).toHaveCount(0)
  await expect(glyph(page)).toHaveCount(0)
  expect(saved()).toBe('')

  const reread = page.waitForResponse(reads)
  await panel.getByRole('button', { name: 'Try again' }).click()
  const current = await resultOf<ActivityPlay>(reread)
  expect(current.id).toBe(before.id)
  expect(current.revision).not.toBe(before.revision)
  expect(current.characters).toEqual([
    { character: '学', pinyin: 'xué', meaning: null },
    { character: '生', pinyin: 'shēng', meaning: 'student' },
  ])
  const fresh = async (tab: Page) => {
    await expectTraceCharacter(tab, '学')
    await expect(caption(tab)).toHaveText('xué')
    await expect(progress(tab)).toHaveText('Character 1 of 2 · No strokes yet')
    await expect(next(tab)).toHaveAttribute('aria-disabled', 'true')
    await expect(tab.locator('.class-tracing-done')).toHaveCount(0)
    await expect(tab.getByTestId('activity-done')).toHaveCount(0)
  }
  await fresh(page)
  await expect(page.locator('svg.stroke-model path:not(.stroke-current)')).toHaveCount(8)
  await traceClassCharacter(page)
  await next(page).click()
  await expectTraceCharacter(page, '生')
  await expect(caption(page)).toHaveText('shēng · student')
  await traceClassCharacter(page)
  expect(saved()).toBe('')

  // Nothing has yet signalled a study update to the second learner tab. Its unfinished old drawing is still there.
  await expectTraceCharacter(other, '字')
  await expect(progress(other)).toHaveText('Character 2 of 2 · 1 stroke')
  const refreshed = other.waitForResponse(reads)
  const finished = page.waitForResponse(complete)
  await next(page).click()
  const receipt = await finished
  expect(new URL(receipt.url()).searchParams.get('expectedRevision')).toBe(current.revision)
  expect(await resultOf(receipt)).toMatchObject({ done: true, lessonCompletedNow: false })
  expect((await resultOf<ActivityPlay>(refreshed)).revision).toBe(current.revision)
  await expect(toast(other, 'This activity changed. Start again with the updated material.')).toBeVisible()
  await fresh(other)
  await expect(page.getByTestId('activity-done')).toBeVisible()
  expect(saved()).toBe(before.id + '\t1')
  await other.getByTestId('focus-close').click()
  await expect(other).toHaveURL(lessonUrl)
  await other.reload()
  await expect(other.locator('.class-page-header')).toContainText('1 of 4 steps')
  await expect(other.locator('a.student-lesson-activity[href*="/tracing/"]')).toContainText('Trace 学 and 生')
  expect(saved()).toBe(before.id + '\t1')
  await other.close()
})
