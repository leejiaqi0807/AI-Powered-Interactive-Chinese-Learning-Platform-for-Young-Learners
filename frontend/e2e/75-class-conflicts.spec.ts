import type { Page } from '@playwright/test'

import type { QuizSession } from '../src/types/classes'
import { E2E_ACCOUNTS, type E2eAccount } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { mailbox, startMailbox } from './localMailbox'
import { inviteAdmin } from './mailAccounts'
import { MY_CLASS } from './studentSupport'
import {
  CONFLICT,
  expect,
  newStudent,
  numberIn,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

test.beforeAll(startMailbox)
test.afterAll(() => mailbox.close())

const original = 'Meeting Classmates'

async function openEditor(page: Page, title: string) {
  await sidebar(page).getByRole('link', { name: 'Content' }).click()
  await page.getByTestId('admin-classes-type').selectOption('LESSON')
  await page.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = page.locator('#admin-classes-search')
  await search.fill(title)
  await search.press('Enter')
  const row = page.getByTestId('admin-classes-row').filter({ hasText: title })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(MY_CLASS)
  await row.getByRole('link').click()
  await expect(page.locator('#lesson-title')).toHaveValue(title)
  return numberIn(page.url(), /\/lessons\/(\d+)/)
}

async function save(page: Page, lesson: number, status: 200 | 409) {
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/admin/lessons/' + lesson + '/content'),
  )
  await page.getByTestId('save-draft').click()
  expect((await response).status()).toBe(status)
  if (status === 200) await expect(page.getByTestId('discard-changes')).toBeVisible()
  else await expect(page.getByTestId('review-saved')).toBeVisible()
}

async function confirmPublish(page: Page, lesson: number, status: 200 | 409) {
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/admin/lessons/' + lesson + '/publish'),
  )
  await page.getByTestId('publish-confirm').click()
  expect((await response).status()).toBe(status)
  await expect(page.getByTestId('publish-dialog')).toBeHidden()
  await expect(page.getByTestId('discard-changes')).toBeHidden()
}

async function publish(page: Page, lesson: number) {
  await page.getByTestId('open-publish').click()
  await confirmPublish(page, lesson, 200)
}

const target = (title: string) => title + ' · ' + MY_CLASS

async function readPublication(page: Page, title: string, author: E2eAccount) {
  const label = target(title)
  const row = page.getByTestId('admin-audit-row').filter({ hasText: 'Lesson edited' }).filter({ hasText: label })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(author.email)
  await row.getByRole('button').click()
  const drawer = page.getByTestId('admin-audit-drawer')
  await expect(drawer).toContainText(label)
  await expect(drawer).toContainText(author.email)
  await expect(drawer.locator('.admin-audit-what')).toContainText('Admin published changes to a lesson.')
  const entry = await numberIn(page.url(), /[?&]entry=(\d+)/)
  await drawer.getByRole('button', { name: 'Close' }).click()
  await expect(drawer).toBeHidden()
  return entry
}

test('two administrators resolve conflicting lesson titles before publishing, and each edit keeps its own author', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(180_000)
  const staff = E2E_ACCOUNTS.admin
  const invited = newStudent('Second Class Editor', 'lesson-editor')
  const peer = otherDevice.page
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  await signIn(page, staff, '/admin/users')
  const second = await inviteAdmin(page, peer, invited)
  const first = userId(staff.email)

  await page.reload()
  const lesson = await openEditor(page, original)
  expect(await openEditor(peer, original)).toBe(lesson)
  const titles = () =>
    fixtureSql(`SELECT title FROM lessons WHERE id=${lesson} OR revision_of_lesson_id=${lesson} ORDER BY id`)
      .trim()
      .split(/\r?\n/)
  const boundary = Number(fixtureSql('SELECT COALESCE(MAX(id),0) FROM audit_logs'))
  const history = () =>
    fixtureSql(`SELECT id,actor_user_id,target_label FROM audit_logs
      WHERE target_type='Lesson' AND target_id=${lesson} AND action_type='ADMIN_LESSON_EDIT'
      AND id>${boundary} ORDER BY id`).trim()
  expect(titles()).toEqual([original])

  // The other editor can discard the only draft while its publication dialog is still open.
  const temporary = 'Classmates in a discarded draft'
  await page.locator('#lesson-title').fill(temporary)
  await save(page, lesson, 200)
  await peer.reload()
  await expect(peer.locator('#lesson-title')).toHaveValue(temporary)
  await peer.getByTestId('open-publish').click()
  await expect(peer.getByTestId('publish-dialog')).toContainText(temporary)
  await page.getByTestId('discard-changes').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue(original)
  await confirmPublish(peer, lesson, 409)
  await expect(peer.locator('.data-notice')).toContainText('You see the latest version now.')
  await expect(peer.locator('#lesson-title')).toHaveValue(original)
  await expect(peer.getByTestId('open-publish')).toBeDisabled()
  expect(titles()).toEqual([original])
  expect(history()).toBe('')
  await page.reload()
  await peer.reload()

  const byStaff = 'Classmates at the library'
  const byPeer = 'Introductions in the lecture hall'
  const local = peer.locator('#lesson-title')
  await page.locator('#lesson-title').fill(byStaff)
  await local.fill(byPeer)
  await save(page, lesson, 200)
  await save(peer, lesson, 409)
  await expect(local).toHaveValue(byPeer)
  await expect(peer.getByTestId('retry-save')).toHaveCount(0)
  expect(titles()).toEqual([original, byStaff])
  expect(history()).toBe('')

  // Review must fetch the current published version, even if publication happened after the conflict.
  await publish(page, lesson)
  expect(titles()).toEqual([byStaff])
  const firstRecord = history()
  expect(firstRecord.split('\t').slice(1)).toEqual([String(first), target(byStaff)])
  await expect(local).toHaveValue(byPeer)
  await peer.getByTestId('review-saved').click()
  await expect(local).toHaveValue(byStaff)
  await expect(peer.getByTestId('discard-changes')).toBeHidden()
  await expect(peer.getByTestId('save-draft')).toBeDisabled()

  // A deliberate edit after review belongs to the second account. The earlier entry must keep its old label.
  await local.fill(byPeer)
  await save(peer, lesson, 200)
  expect(titles()).toEqual([byStaff, byPeer])
  expect(history()).toBe(firstRecord)
  await publish(peer, lesson)
  expect(titles()).toEqual([byPeer])
  await page.reload()
  await expect(page.locator('#lesson-title')).toHaveValue(byPeer)
  await peer.reload()
  await expect(local).toHaveValue(byPeer)
  await sidebar(page).getByRole('link', { name: 'Audit log' }).click()
  const previous = await readPublication(page, byStaff, staff)
  const latest = await readPublication(page, byPeer, invited)
  expect(latest).toBeGreaterThan(previous)
  const recorded = [
    [previous, first, target(byStaff)],
    [latest, second, target(byPeer)],
  ]
    .map((row) => row.join('\t'))
    .join('\n')
  expect(history().replaceAll('\r\n', '\n')).toBe(recorded)
  await sidebar(peer).getByRole('link', { name: 'Audit log' }).click()
  expect(await readPublication(peer, byPeer, invited)).toBe(latest)
  expect(await readPublication(peer, byStaff, staff)).toBe(previous)

  await signOut(page, staff)
  await signIn(page, E2E_ACCOUNTS.student)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS, exact: true }).click()
  const published = page.locator('a.student-class-lesson')
  await expect(published.filter({ hasText: byStaff })).toHaveCount(0)
  await published.filter({ hasText: byPeer }).click()
  await expect(page.locator('h1')).toHaveText(byPeer)
  expect(await numberIn(page.url(), /\/lessons\/(\d+)/)).toBe(lesson)
  await page.reload()
  await expect(page.locator('h1')).toHaveText(byPeer)
  expect(history().replaceAll('\r\n', '\n')).toBe(recorded)
})

test('a bookmarked quiz never opened before leaving leads to Find, and creates its first attempt only after rejoining', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(120_000)
  expectedConsoleErrors.push(CONFLICT)
  const course = 'Everyday Conversations'
  const title = 'Meeting New People'
  const learner = await registerStudent(page, 'First Visit', 'new-quiz-bookmark')
  const owner = studentId(learner.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  const preview = page.getByRole('link', { name: 'View class ' + course, exact: true })
  const open = page.getByRole('link', { name: 'Open class: ' + course, exact: true })
  const start = page.getByTestId('quiz-start')
  const attempts = () =>
    fixtureSql(`SELECT a.id,a.quiz_id,a.submitted+0,COUNT(i.id)
      FROM quiz_attempts a LEFT JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
      WHERE a.student_id=${owner} GROUP BY a.id`).trim()
  const memberships = () =>
    fixtureSql(`SELECT id,course_package_id FROM class_enrolments WHERE student_id=${owner}`).trim()
  async function join() {
    await preview.click()
    await page.getByTestId('join-class').click()
    await open.click()
    const id = await numberIn(page.url(), /\/classes\/(\d+)/)
    await page.getByTestId('continue-class').click()
    await expect(page.locator('h1')).toHaveText(title)
    await expect(start).toHaveText('Start quiz')
    return id
  }
  const courseId = await join()
  const lessonId = await numberIn(page.url(), /\/lessons\/(\d+)/)
  const originalMembership = memberships()
  expect(originalMembership).toMatch(new RegExp('^\\d+\\t' + courseId + '$'))
  const bookmark = await requiredAttribute(start, 'href')
  const quizId = await numberIn(bookmark, /\/student\/quiz\/(\d+)/)
  expect(attempts()).toBe('')
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course }).click()
  await page.getByTestId('leave-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(open).toHaveCount(0)
  expect(memberships()).toBe('')
  expect(attempts()).toBe('')

  const entering = () =>
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/quizzes/' + quizId + '/attempts'),
    )
  const rejected = entering()
  await page.goto(bookmark)
  expect((await rejected).status()).toBe(409)
  const find = page.locator('main .state-panel').getByRole('link', { name: 'Find classes', exact: true })
  await expect(find).toBeVisible()
  await expect(page.getByTestId('quiz-position')).toHaveCount(0)
  await expect(page.getByTestId('quiz-result')).toHaveCount(0)
  await expect(page.getByRole('radio')).toHaveCount(0)
  expect(memberships()).toBe('')
  expect(attempts()).toBe('')
  await find.click()
  await expect(page).toHaveURL('/student/classes/find')
  expect(await join()).toBe(courseId)
  const replacement = memberships()
  expect(replacement).not.toBe(originalMembership)
  expect(replacement).toMatch(new RegExp('^\\d+\\t' + courseId + '$'))
  await expect(start).toHaveAttribute('href', bookmark)
  expect(attempts()).toBe('')

  const opened = entering()
  await page.goto(bookmark)
  const session = await resultOf<QuizSession>(opened)
  expect(session.quiz).toMatchObject({
    id: quizId,
    classId: courseId,
    classTitle: course,
    lessonId,
    lessonTitle: title,
  })
  expect(session.answers).toEqual([])
  await expect(page.getByTestId('quiz-position')).toHaveText('Question 1 of 5')
  await expect(page.getByTestId('quiz-next')).toBeDisabled()
  expect(attempts()).toBe([session.attemptId, quizId, 0, 0].join('\t'))
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(start).toHaveText('Start quiz')
  await page.reload()
  await expect(start).toHaveAttribute('href', bookmark)
  await expect(start).toHaveText('Start quiz')
  expect(attempts()).toBe('')
  expect(memberships()).toBe(replacement)
})
