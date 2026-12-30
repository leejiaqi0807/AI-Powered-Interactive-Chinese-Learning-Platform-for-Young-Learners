import type { Page } from '@playwright/test'

import type { StudentAiResponseReportResponse } from '../src/types/ai'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, pointsAndLessons, studentId, userId } from './localDatabase'
import { mailbox, startMailbox } from './localMailbox'
import { startProvider, stopProvider } from './localProvider'
import { confirmedStudent, inviteAdmin } from './mailAccounts'
import { generateStory } from './providerActions'
import {
  changeUnits,
  CLASSMATES_QUIZ,
  finishClassCards,
  finishLesson,
  matchClassmates,
  MY_CLASS,
  publishedUnits,
  traceClassWord,
} from './studentSupport'
import { CONFLICT, expect, failedWith, newStudent, resultOf, sidebar, signIn, signOut, test, toast } from './support'

test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

test('a newly invited reviewer and the original admin make conflicting decisions on a verified learner’s report', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const peer = otherDevice.page
  const delegate = newStudent('Second Reviewer', 'second-reviewer')
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  const reviewer = await inviteAdmin(page, peer, delegate)
  const original = userId(E2E_ACCOUNTS.admin.email)

  await signOut(page, E2E_ACCOUNTS.admin)
  const learner = await confirmedStudent(page, 'Evening Reader', 'verified-review')
  const owner = userId(learner.email)
  await generateStory(page, 'Evening tea')
  await page.locator('button.ai-result-report').click()
  const dialog = page.getByTestId('ai-report-dialog')
  await dialog.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  const note = 'Please clarify the word for drink.'
  await dialog.getByRole('textbox').fill(note)
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/ai/reports',
  )
  await page.getByTestId('ai-report-send').click()
  const { id } = await resultOf<StudentAiResponseReportResponse>(created)
  const tasks = () =>
    fixtureSql(`SELECT user_id FROM notifications WHERE notification_type='ADMIN_TASK'
    AND (notification_status='UNREAD' OR read_undoable) AND target_type='AI_RESPONSE_REPORT' AND target_id=${id} AND user_id IN (${original},${reviewer}) ORDER BY user_id`).trim()
  expect(tasks().split(/\s+/).map(Number)).toEqual([original, reviewer])
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin)
  const detail = (tab: Page) => tab.getByTestId('admin-ai-report-detail')
  for (const tab of [page, peer]) {
    await tab.getByTestId('topbar-notifications').click()
    await tab
      .getByTestId('notification-item')
      .filter({ hasText: learner.name })
      .getByTestId('notification-open')
      .click()
    await expect(detail(tab)).toContainText(note)
  }
  const stale = 'I was about to dismiss this.'
  const final = '喝 means drink here.'
  await detail(page).getByRole('textbox').fill(stale)
  await detail(peer).getByRole('textbox').fill(final)
  const review = '**/api/v1/admin/ai/reports/' + id + '/review'
  const accepted = peer.waitForResponse(review)
  await detail(peer).getByRole('button', { name: 'Resolve', exact: true }).click()
  expect((await accepted).status()).toBe(200)
  await expect(detail(peer)).toContainText(final)
  expectedConsoleErrors.push(failedWith(400))
  const refusal = page.waitForResponse(review)
  await detail(page).getByRole('button', { name: 'Dismiss', exact: true }).click()
  expect((await refusal).status()).toBe(400)
  await expect(detail(page)).toContainText(final)
  await expect(detail(page).getByRole('textbox')).toHaveValue(stale)
  await expect(detail(page).getByRole('textbox')).toHaveJSProperty('readOnly', true)
  expect(
    fixtureSql(
      `SELECT student_user_id,reviewer_user_id,status,reviewer_note FROM ai_response_reports WHERE id=${id}`,
    ).trim(),
  ).toBe([owner, reviewer, 'RESOLVED', final].join('\t'))
  expect(
    fixtureSql(`SELECT actor_user_id FROM audit_logs WHERE action_type='AI_RESPONSE_REPORT_RESOLVED'
    AND target_type='AI_RESPONSE_REPORT' AND target_id=${id}`).trim(),
  ).toBe(String(reviewer))
  expect(tasks()).toBe('')
  await signOut(peer, delegate)
  await signIn(peer, learner)
  await peer.getByTestId('topbar-notifications').click()
  const notices = peer.getByTestId('notification-item').filter({ hasText: 'An admin replied to your AI report' })
  await expect(notices).toHaveCount(1)
  await notices.getByTestId('notification-open').click()
  await expect(peer).toHaveURL('/student/ai/ask?report=' + id)
  await peer.reload()
  await expect(peer.getByTestId('ai-my-reports')).toContainText(final)
  await expect(peer.getByTestId('ai-my-reports')).not.toContainText(stale)
})

test('a learner can finish in reverse order and complete the first activity last after a discarded attempt', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await confirmedStudent(page, 'Evening Reader', 'cards-last')
  const owner = studentId(learner.email)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await page.getByRole('link', { name: 'View class ' + MY_CLASS }).click()
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + MY_CLASS }).click()
  await page.getByRole('link', { name: /^Meeting Classmates Not started/ }).click()
  const start = page.getByTestId('quiz-start')
  const [other] = await Promise.all([
    page.context().waitForEvent('page'),
    start.click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect(other.getByRole('radio').first()).toBeVisible()
  await start.click()
  await expect(page.getByRole('radio').first()).toBeVisible()
  await other.getByTestId('focus-close').click()
  await other.getByTestId('confirm-dialog-confirm').click()
  await expect(other.getByTestId('quiz-start')).toBeVisible()
  await other.close()
  expect(fixtureSql('SELECT COUNT(*) FROM quiz_attempts WHERE student_id=' + owner).trim()).toBe('0')
  expectedConsoleErrors.push(failedWith(404))
  await page.getByRole('radio').first().click()
  await expect(page.getByTestId('quiz-discarded')).toContainText('Your answers in this attempt were not saved.')
  await page.getByTestId('quiz-discarded').getByRole('link').click()
  await start.click()
  for (const [i, answer] of CLASSMATES_QUIZ.entries()) {
    await page.getByRole('radio', { name: answer.correct }).click()
    await page.getByTestId(i === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  await expect(page.getByTestId('quiz-result-next')).toHaveAttribute('href', /\/activities\/flashcards\//)
  await page.getByTestId('focus-close').click()
  const header = page.locator('.class-page-header')
  await expect(header).toContainText('1 of 4 steps')
  await page.locator('a.student-lesson-activity[href*="/matching/"]').click()
  await matchClassmates(page)
  await expect(page.getByTestId('activity-done')).toBeVisible()
  await page.getByTestId('focus-close').click()
  await expect(header).toContainText('2 of 4 steps')
  await page.locator('a.student-lesson-activity[href*="/tracing/"]').click()
  await traceClassWord(page, '名字')
  await expect(page.getByTestId('activity-done')).toBeVisible()
  await page.getByTestId('focus-close').click()
  await expect(header).toContainText('3 of 4 steps')
  await page.getByTestId('lesson-next').click()
  await expect(page.locator('.class-flashcard')).toBeVisible()
  await finishClassCards(page, { showMeanings: false })
  await page.getByTestId('finish-lesson').click()
  await expect(toast(page, 'Lesson completed.')).toBeVisible()
  await expect(header).toContainText('Completed · 4 of 4 steps')
  await page.reload()
  await expect(header).toContainText('Completed · 4 of 4 steps')
  expect(
    fixtureSql(`SELECT completed+0,(SELECT COUNT(*) FROM class_activity_completions WHERE student_id=${owner}),
   (SELECT COUNT(*) FROM quiz_attempts WHERE student_id=${owner} AND submitted)
   FROM lesson_progress WHERE student_id=${owner}`).trim(),
  ).toBe('1\t3\t1')
})

test('restoring a missing unit first locks the gate, then expands the test when all of its lessons are complete', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(240_000)
  const learner = await confirmedStudent(page, 'Evening Reader', 'expand-checkpoint')
  const owner = studentId(learner.email)
  const before = publishedUnits()
  expect(before).toContain(4)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).locator('a[href="/admin/content"]').click()
  await admin.locator('a[href="/admin/content/learning-path"]').click()
  await changeUnits(admin, [4], false)
  const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 1 checkpoint' })
  const start = checkpoint.getByTestId('checkpoint-start')
  async function openCurrentLesson() {
    await page
      .locator('.learn-level')
      .filter({ has: page.locator('.learn-level-halo') })
      .getByRole('button')
      .click()
    await page
      .getByRole('dialog')
      .getByRole('link', { name: /^Start/ })
      .click()
  }
  async function lessonsUntilGate() {
    const goal = page.getByTestId('next-goal')
    await expect(goal).toBeVisible()
    for (let n = 0; !(await start.isVisible()); n++) {
      expect(n).toBeLessThan(20)
      await openCurrentLesson()
      await finishLesson(page)
    }
  }
  try {
    await sidebar(page)
      .getByRole('link', { name: /^Learn$/ })
      .click()
    await lessonsUntilGate()
    await expect(checkpoint).toContainText('8 questions')
    await start.click()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    const first = pointsAndLessons(owner)
    await changeUnits(admin, [4], true)
    expectedConsoleErrors.push(CONFLICT, failedWith(404), failedWith(400))
    await page.getByTestId('skip').click()
    await expect(page.getByRole('alert').filter({ hasText: 'This lesson is still locked.' })).toBeVisible()
    await page.getByTestId('lesson-closed-back').click()
    await expect(checkpoint).toContainText('Finish Unit 4 to unlock')
    expect(pointsAndLessons(owner)).toBe(first)

    await openCurrentLesson()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    await changeUnits(admin, [4], false)
    await page.getByTestId('skip').click()
    await expect(page.getByRole('alert').filter({ hasText: 'This lesson is not on the learning path.' })).toBeVisible()
    await page.getByTestId('lesson-closed-back').click()
    await expect(start).toBeVisible()
    expect(pointsAndLessons(owner)).toBe(first)
    await changeUnits(admin, [4], true)
    await page.reload()
    await expect(checkpoint).toContainText('Finish Unit 4 to unlock')
    await lessonsUntilGate()
    const second = pointsAndLessons(owner)
    expect(second).not.toBe(first)
    await changeUnits(admin, [4], false)
    await page.reload()
    await expect(checkpoint).toContainText('8 questions')
    await start.click()
    await expect(page.getByTestId('skip')).toBeVisible()
    await changeUnits(admin, [4], true)
    for (let i = 0; i < 8; i++) {
      await page.getByTestId('skip').click()
      await page.getByTestId('continue').click()
    }
    await expect(page.getByRole('alert')).toContainText('This checkpoint has new questions since you opened it.')
    expect(pointsAndLessons(owner)).toBe(second)
    await page.getByTestId('lesson-restart').click()
    for (let i = 0; i < 10; i++) {
      await page.getByTestId('skip').click()
      await page.getByTestId('continue').click()
    }
    await expect(page.getByText('Not passed yet')).toBeVisible()
    expect(pointsAndLessons(owner)).toBe(second)
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    await page.getByTestId('focus-close').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(start).toBeVisible()
    await signOut(page, learner)
    await signIn(page, learner)
    await sidebar(page)
      .getByRole('link', { name: /^Learn$/ })
      .click()
    await expect(checkpoint).toContainText('10 questions')
    await expect(start).toBeVisible()
    expect(pointsAndLessons(owner)).toBe(second)
  } finally {
    if (!publishedUnits().includes(4)) await changeUnits(admin, [4], true)
  }
  expect(publishedUnits()).toEqual(before)
})
