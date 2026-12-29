import type { Locator, Page } from '@playwright/test'

import type { AdminAiResponseReportResponse, StudentAiResponseReportResponse } from '../src/types/ai'
import type {
  AdminAnalyticsResponse,
  LearnerConversation,
  SupportRequestCreated,
  SupportRequestDetail,
} from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { model, startProvider, stopProvider } from './localProvider'
import { findClass, pairClassItems, traceClassWord } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  downloadCsvRows,
  expect,
  failedWith,
  loseNextReply,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
  waitForApi,
} from './support'

// The application uses its real controllers, permissions, writes and mail-off behaviour.
// Only the external model is local. SQL below observes the outcome of browser actions.
test.beforeAll(startProvider)
test.afterAll(stopProvider)

async function openNotice(page: Page, text: string) {
  await page
    .getByRole('banner')
    .getByRole('link', { name: /^Notifications/ })
    .click()
  const notice = page.getByTestId('notification-item').filter({ hasText: text }).first()
  await notice.getByTestId('notification-open').click()
}

async function submitStoryReport(page: Page, reason: string, description: string) {
  const form = page.locator('.ai-maker-form')
  await form.locator('input').fill('Tea before breakfast')
  const story = waitForApi(page, 'POST', '/ai/story-generator')
  await form.locator('button[type=submit]').click()
  expect(await resultOf(story)).toMatchObject({ status: 'SUCCESS', title: '喝茶' })
  await expect(page.locator('.ai-story-line')).toHaveCount(4)
  await page.locator('button.ai-result-report').click()
  const dialog = page.getByTestId('ai-report-dialog')
  await dialog.getByRole('combobox').selectOption(reason)
  await dialog.getByRole('textbox').fill(description)
  const sent = waitForApi(page, 'POST', '/ai/reports')
  await page.getByTestId('ai-report-send').click()
  const report = await resultOf<StudentAiResponseReportResponse>(sent)
  expect(report).toMatchObject({ reasonCategory: reason, featureKey: 'STORY_GENERATOR', status: 'PENDING_REVIEW' })
  await expect(page.locator('.ai-reported.ai-result-report')).toBeVisible()
  return report.id
}

test('a learner revises the pending story report before a decision, then a second admin session loses the race', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const learner = otherDevice.page
  const account = await registerStudent(learner, 'Morning Reader', 'ops-report')
  await postponeSetup(learner)
  await sidebar(learner).getByRole('link', { name: 'AI Helper' }).click()
  await learner.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
  const first = 'Please check the first line.'
  const correction = 'The second line needs a clearer translation.'
  const id = await submitStoryReport(learner, 'INCORRECT_CONTENT', first)
  const owner = userId(account.email)
  const reportRows = () =>
    fixtureSql(`SELECT reason_category,description,status,reviewer_note FROM ai_response_reports
    WHERE student_user_id=${owner} AND feature_key='STORY_GENERATOR'`).trim()
  const decisions = () =>
    fixtureSql(`SELECT action_type FROM audit_logs WHERE target_type='AI_RESPONSE_REPORT'
    AND target_id=${id} ORDER BY id`)
      .trim()
      .split(/\r?\n/)
  expect(reportRows()).toBe('INCORRECT_CONTENT\t' + first + '\tPENDING_REVIEW\tNULL')
  await signIn(page, E2E_ACCOUNTS.admin)
  await page
    .getByTestId('admin-home-queue-reports')
    .locator('a.admin-home-row')
    .filter({ hasText: account.name })
    .click()
  const detail = page.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(first)
  const stale = 'The first line is a standard morning greeting.'
  await detail.getByRole('textbox').fill(stale)

  // Generating the same example gives the learner a second chance to refine their pending report.
  expect(await submitStoryReport(learner, 'UNCLEAR_EXPLANATION', correction)).toBe(id)
  expect(reportRows()).toBe('UNCLEAR_EXPLANATION\t' + correction + '\tPENDING_REVIEW\tNULL')
  const task = `FROM notifications WHERE target_type='AI_RESPONSE_REPORT' AND target_id=${id}
    AND notification_type='ADMIN_TASK' AND notification_status='UNREAD'`
  expect(
    fixtureSql('SELECT message ' + task)
      .trim()
      .split(/\r?\n/),
  ).toEqual([account.name + ' reported an AI answer (unclear explanation).'])
  const path = '/admin/ai/reports/' + id + '/review'
  expectedConsoleErrors.push(CONFLICT, failedWith(400))
  const outdated = waitForApi(page, 'POST', path)
  await detail.getByRole('button', { name: 'Dismiss', exact: true }).click()
  expect((await outdated).status()).toBe(409)
  await expect(page.getByRole('alert')).toContainText('This AI report changed.')
  await expect(detail).toContainText(correction)
  await expect(detail).not.toContainText(first)
  await expect(detail.getByRole('textbox')).toHaveValue(stale)
  expect(decisions()).toEqual(['AI_RESPONSE_REPORT_CREATE'])
  expect(reportRows()).toBe('UNCLEAR_EXPLANATION\t' + correction + '\tPENDING_REVIEW\tNULL')

  const revised = 'The second sentence uses 喝 for drink.'
  await detail.getByRole('textbox').fill(revised)
  // Another staff session opens the current task through the notification and starts its own decision.
  await signOut(learner, account)
  await signIn(learner, E2E_ACCOUNTS.admin)
  await openNotice(learner, account.name)
  const competing = learner.getByTestId('admin-ai-report-detail')
  await expect(competing).toContainText(correction)
  const unsent = 'Another review of the revised request.'
  await competing.getByRole('textbox').fill(unsent)
  const resolved = waitForApi(page, 'POST', path)
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  expect(await resultOf<AdminAiResponseReportResponse>(resolved)).toMatchObject({
    id,
    reviewerNote: revised,
    status: 'RESOLVED',
  })
  await expect(detail).toContainText(revised)
  await expect(detail.getByRole('textbox')).toHaveCount(0)
  otherDevice.expectedConsoleErrors.push(failedWith(400))
  const closed = waitForApi(learner, 'POST', path)
  await competing.getByRole('button', { name: 'Dismiss', exact: true }).click()
  expect((await closed).status()).toBe(400)
  await expect(competing).toContainText(revised)
  await expect(competing.getByRole('textbox')).toHaveValue(unsent)
  await expect(competing.getByRole('textbox')).toHaveJSProperty('readOnly', true)
  expect(reportRows()).toBe('UNCLEAR_EXPLANATION\t' + correction + '\tRESOLVED\t' + revised)
  expect(decisions()).toEqual(['AI_RESPONSE_REPORT_CREATE', 'AI_RESPONSE_REPORT_RESOLVED'])
  expect(fixtureSql('SELECT COUNT(*) ' + task).trim()).toBe('0')
  expect(
    fixtureSql(`SELECT COUNT(*) FROM notifications WHERE target_type='AI_RESPONSE_REPORT'
    AND target_id=${id} AND user_id=${owner} AND notification_type='AI_REPORT_REVIEW'`).trim(),
  ).toBe('1')

  await sidebar(page).getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.getByTestId('admin-home-queue-reports')).toBeVisible()
  await expect(page.getByTestId('admin-home-queue-reports')).not.toContainText(account.name)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, account)
  await openNotice(page, 'An admin replied to your AI report')
  await expect(page).toHaveURL('/student/ai/ask?report=' + id)
  const reports = page.getByTestId('ai-my-reports')
  await expect(reports).toContainText(revised)
  await reports.getByRole('link', { name: 'All reports' }).click()
  await page.reload()
  await expect(reports.locator('.ai-report-item')).toHaveCount(1)
  await expect(reports).toContainText(revised)
  await expect(reports).not.toContainText(stale)
  await expect(reports).not.toContainText(unsent)
})

test('both sides keep an overtaken Support draft and an explicit reopen resumes the original thread', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const admin = otherDevice.page
  const learner = await registerStudent(page, 'Support Reader', 'ops-thread')
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Support' }).click()
  const subject = 'Getting help with tones'
  const body = page.locator('#ticket-body')
  await page.locator('#ticket-topic').selectOption('LEARNING')
  await page.locator('#ticket-subject').fill(subject)
  await body.fill('How do I type the second tone?')
  const sent = waitForApi(page, 'POST', '/users/me/support')
  await page.getByTestId('ticket-send').click()
  const { number } = await resultOf<SupportRequestCreated>(sent)
  await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
  await signIn(admin, E2E_ACCOUNTS.admin)
  await openNotice(admin, '#' + number)
  const panel = admin.getByTestId('admin-support-detail')
  await expect(panel).toContainText(subject)
  const id = Number(new URL(admin.url()).searchParams.get('request'))
  const owner = userId(learner.email)
  const state = () =>
    fixtureSql(`SELECT request_status,closed_by,
    (SELECT COUNT(*) FROM support_messages WHERE request_id=${id}) FROM support_requests
    WHERE request_number=${number} AND id=${id} AND requester_user_id=${owner}`).trim()
  expect(state()).toBe('OPEN\tNULL\t1')
  const reply = admin.getByTestId('admin-support-reply')
  const send = admin.getByTestId('admin-support-send')
  await reply.fill('Use the tone bar.')
  const path = '/admin/support/' + id
  const answered = waitForApi(admin, 'POST', path + '/replies')
  await send.click()
  expect((await resultOf<SupportRequestDetail>(answered)).request.status).toBe('ANSWERED')
  await expect(panel).toContainText('Delivered in Support')
  await openNotice(page, '#' + number)
  await expect(page.locator('.support-messages')).toContainText('Use the tone bar.')
  const followUp = 'Where is the tone bar?'
  await body.fill(followUp)
  const solved = waitForApi(admin, 'POST', path + '/solve')
  await admin.getByTestId('admin-support-solve').click()
  expect((await resultOf<SupportRequestDetail>(solved)).request.status).toBe('SOLVED')
  const mine = '/users/me/support/' + number
  expectedConsoleErrors.push(CONFLICT)
  const rejected = waitForApi(page, 'POST', mine + '/replies')
  await page.getByTestId('ticket-send').click()
  expect((await rejected).status()).toBe(409)
  await expect(page.locator('#ticket-draft')).toHaveValue(followUp)
  await expect(page.locator('#ticket-draft')).toHaveJSProperty('readOnly', true)
  expect(state()).toBe('SOLVED\tSUPPORT\t2')

  await admin.getByTestId('admin-support-reopen').click()
  await expect(panel).toContainText('Answered')
  await page.locator('.support-heading button').click()
  await expect(body).toHaveValue(followUp)
  await expect(page.locator('#ticket-draft')).toHaveCount(0)
  const resumed = waitForApi(page, 'POST', mine + '/replies')
  await page.getByTestId('ticket-send').click()
  expect((await resultOf<LearnerConversation>(resumed)).request.status).toBe('OPEN')
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  await admin.getByTestId('admin-support-refresh').click()
  await expect(panel).toContainText(followUp)
  const finalAnswer = 'It is above the keyboard.'
  await reply.fill(finalAnswer)
  await page.getByTestId('ticket-close').click()
  const withdrawn = waitForApi(page, 'POST', mine + '/solve')
  await page.getByTestId('confirm-dialog-confirm').click()
  expect((await resultOf<LearnerConversation>(withdrawn)).request.status).toBe('SOLVED')
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  const refused = waitForApi(admin, 'POST', path + '/replies')
  await send.click()
  expect((await refused).status()).toBe(409)
  await expect(admin.locator('#admin-support-draft')).toHaveValue(finalAnswer)
  await expect(admin.locator('#admin-support-draft')).toHaveJSProperty('readOnly', true)
  await expect(panel).toContainText('Marked as solved by the requester')
  expect(state()).toBe('SOLVED\tREQUESTER\t3')
  await page.reload()
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
  await expect(page.locator('.support-messages')).not.toContainText(finalAnswer)
  expect(
    fixtureSql(`SELECT action_type FROM audit_logs WHERE target_type='SupportRequest' AND target_id=${id}
      ORDER BY id`)
      .trim()
      .split(/\r?\n/),
  ).toEqual(['SUPPORT_REPLY_SENT', 'SUPPORT_REQUEST_SOLVED', 'SUPPORT_REQUEST_REOPENED', 'SUPPORT_REQUEST_SOLVED'])
  expect(
    fixtureSql(`SELECT COUNT(*) FROM notifications WHERE target_type='SupportRequest'
    AND target_id=${id} AND notification_status='UNREAD'`).trim(),
  ).toBe('0')
})

test('completed AI self-practice reaches Analytics, filtered usage CSV and the audit log', async ({
  page,
  otherDevice,
}) => {
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  const snapshot = () => resultOf<AdminAnalyticsResponse>(admin.waitForResponse('**/api/v1/admin/analytics?days=7'))
  const initial = snapshot()
  await sidebar(admin).getByRole('link', { name: 'Analytics' }).click()
  const before = await initial
  async function checkTotals(registered: number, active: number, successful: number) {
    const request = snapshot()
    await admin.reload()
    const current = await request
    expect(current).toMatchObject({
      newRegistrations: before.newRegistrations + registered,
      learning: {
        ...before.learning,
        activeStudents: before.learning.activeStudents + active,
        totalStudents: before.learning.totalStudents + registered,
      },
      aiRequestsByStatus: {
        ...before.aiRequestsByStatus,
        FAILED: before.aiRequestsByStatus.FAILED + 1,
        SUCCESS: before.aiRequestsByStatus.SUCCESS + successful,
      },
      numbers: { aiRequests: before.numbers.aiRequests + 1 + successful },
    })
    await expect(
      admin.getByText(current.learning.activeStudents + ' of ' + current.learning.totalStudents, { exact: true }),
    ).toBeVisible()
    return current
  }
  async function openHelper(name: string, address: string) {
    const student = await registerStudent(page, name, address)
    await postponeSetup(page)
    await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
    return student
  }
  const quizStudent = await openHelper('Quiz Reader', 'ops-quiz')
  const tabs = page.getByRole('navigation', { name: 'AI Helper sections' })
  await tabs.getByRole('link', { name: 'Quick quiz' }).click()
  const form = page.locator('.ai-maker-form')
  const button = form.locator('button[type=submit]')
  const topic = form.locator('input')
  await topic.fill('Review tea short')
  const incomplete = waitForApi(page, 'POST', '/ai/quiz-generator')
  await button.click()
  expect(await resultOf(incomplete)).toMatchObject({ status: 'FAILED', questions: [] })
  const quiz = page.getByTestId('ai-quiz-result')
  await expect(quiz).toHaveCount(0)
  await checkTotals(1, 0, 0)
  await topic.fill('Review tea')
  await form.locator('select').selectOption('1')
  await button.click()
  await quiz.getByText('茶', { exact: true }).click()
  await quiz.getByRole('button', { name: 'Check answers' }).click()
  await expect(quiz).toContainText('1 of 1 correct')
  await checkTotals(1, 1, 1)
  async function finishStory() {
    await tabs.getByRole('link', { name: 'Story' }).click()
    await topic.fill('Morning before breakfast')
    await button.click()
    const questions = page.locator('.ai-story-check')
    await questions.getByText('Morning', { exact: true }).click()
    await questions.getByText('Tea', { exact: true }).click()
    await questions.getByRole('button', { name: 'Check answers' }).click()
    await expect(questions).toContainText('2 of 2 correct')
  }
  await finishStory()
  await checkTotals(1, 1, 2)
  await signOut(page, quizStudent)
  const storyStudent = await openHelper('Story Reader', 'ops-story')
  await finishStory()
  const after = await checkTotals(2, 2, 3)
  const metadata = fixtureSql(`SELECT feature_key,status,input_summary,output_summary FROM ai_usage_logs
    WHERE user_id IN (${userId(quizStudent.email)},${userId(storyStudent.email)}) ORDER BY id`)
    .trim()
    .split(/\r?\n/)
  expect(metadata).toHaveLength(4)
  for (const row of metadata)
    expect(row).toMatch(/^(QUIZ|STORY)_GENERATOR\t(FAILED|SUCCESS)\tcontent_length=\d+\t(NULL|content_length=\d+)$/)
  const analytics = await downloadCsvRows(admin)
  expect(analytics).toContain('Active learners,' + after.learning.activeStudents)
  expect(analytics).toContain('AI requests,' + after.numbers.aiRequests)
  expect(analytics).toContain('Successful,' + after.aiRequestsByStatus.SUCCESS)
  expect(analytics).toContain('Failed,' + after.aiRequestsByStatus.FAILED)
  await admin.getByRole('link', { name: 'Open AI usage' }).click()
  await admin.locator('select[id$="-feature"]').selectOption('QUIZ_GENERATOR')
  await admin.locator('select[id$="-result"]').selectOption('SUCCESS')
  await admin.locator('select[id$="-role"]').selectOption('STUDENT')
  await expect(admin).toHaveURL(/[?&]role=STUDENT/)
  await expect(admin.locator('.admin-ai-log tbody tr').first()).toContainText(quizStudent.name)
  const count = Number(
    fixtureSql(`SELECT COUNT(*) FROM ai_usage_logs
    WHERE user_role='STUDENT' AND feature_key='QUIZ_GENERATOR' AND status='SUCCESS'`),
  )
  const [header, ...usage] = await downloadCsvRows(admin)
  expect(header).toBe('Time,User,Role,Feature,Result,Detail')
  expect(usage).toHaveLength(count)
  expect(usage[0]).toContain(',' + quizStudent.name + ',STUDENT,QUIZ_GENERATOR,SUCCESS,')
  for (const row of usage) expect(row).toContain(',STUDENT,QUIZ_GENERATOR,SUCCESS,')
  expect(usage.join(' ')).not.toMatch(/Review tea|Morning before breakfast|Story Reader/)
  const exports = () => Number(fixtureSql("SELECT COUNT(*) FROM audit_logs WHERE action_type='AUDIT_LOG_EXPORTED'"))
  const prior = exports()
  await sidebar(admin).getByRole('link', { name: 'Audit log' }).click()
  await admin.getByTestId('admin-audit-action').selectOption('AI_USAGE_LOG_EXPORTED')
  await expect(admin).toHaveURL(/[?&]action=AI_USAGE_LOG_EXPORTED/)
  await admin.getByTestId('admin-audit-row').first().locator('td').first().click()
  await expect(admin.getByTestId('admin-audit-drawer').locator('.admin-audit-what')).toContainText(
    'Admin exported ' + count + ' AI usage log rows as CSV.',
  )
  await admin.keyboard.press('Escape')
  const [, ...entries] = await downloadCsvRows(admin)
  expect(entries.length).toBeGreaterThan(0)
  for (const entry of entries) expect(entry).toContain(',AI_USAGE_LOG_EXPORTED,AI,')
  expect(exports()).toBe(prior + 1)
})

const tea = ['茶', 'chá', 'tea'] as const
const water = ['水', 'shuǐ', 'water'] as const
const order = ['Tea and water', 'Drinks at home', 'At the café', 'At the market']
const answers = ['茶', '水', '菜', '茶', '水']

async function addLessonContent(page: Page, index: number, title: string) {
  const unit = page.getByTestId('class-unit').nth(Math.floor(index / 2))
  await unit.locator('.class-unit-add button').click()
  const dialog = page.getByTestId('unit-dialog')
  await dialog.getByRole('textbox').fill(title)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue(title)
  const id = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(id).toBeGreaterThan(0)
  async function word(row: Locator, fields: readonly string[]) {
    for (const [column, value] of fields.entries()) await row.locator('input').nth(column).fill(value)
  }
  await page.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button').click()
  await word(page.locator('.lesson-phrases [data-row-item]').first(), tea)
  await page.getByTestId('save-draft').click()
  await expect(page.locator('#lesson-video-file')).toBeEnabled()
  await expect(page.getByTestId('save-draft')).toBeDisabled()
  await page.locator('#lesson-video-file').setInputFiles('e2e/fixtures/Playback.webm')
  await expect(page.locator('.lesson-video-file')).toContainText('Playback')
  await page.getByRole('link', { name: /^Activities/ }).click()
  const drawer = page.getByTestId('activity-drawer')
  for (const [position, label] of ['Remember tea', 'Trace tea', 'Match the drinks'].entries()) {
    await page.getByTestId('add-activity-' + (position + 1)).click()
    await drawer.getByTestId('activity-title').fill(label)
    const rows = drawer.locator('[data-row-item]')
    await word(rows.first(), tea)
    if (position === 2) await word(rows.nth(1), water)
    await drawer.getByRole('button', { name: 'Save activity' }).click()
    await expect(drawer).toBeHidden()
  }
  return id
}

async function reviewDraft(page: Page, index: number, lesson: number, title: string) {
  const tags = page.getByTestId('ai-draft-tag')
  const generate = page.getByTestId('quiz-draft-generate')
  const topic = page.getByTestId('quiz-draft-topic')
  const count = page.getByTestId('quiz-draft-count')
  const publish = page.getByTestId('open-publish')
  const pending = () =>
    fixtureSql(
      'SELECT COUNT(*),SUM(qq.ai_draft) FROM quiz_questions qq JOIN quizzes q ON q.id=qq.quiz_id WHERE q.lesson_id=' +
        lesson,
    ).trim()
  if (index === 2) await resetNextRequest(page, '**/admin/ai/quiz-draft/availability')
  await page.getByRole('link', { name: /^Quiz/ }).click()
  if (index === 2) {
    await expect(generate).toBeDisabled()
    await page.getByRole('button', { name: 'Try again' }).click()
    await topic.fill('  ')
    await topic.blur()
    await expect(generate).toBeDisabled()
  }
  await topic.fill('Review tea for ' + title)
  await expect(count).toHaveValue('5')
  if (index === 2) {
    await resetNextRequest(page, '**/admin/ai/quiz-draft')
    await generate.click()
    await expect(page.locator('.field-error[role=alert]')).toBeVisible()
    await expect(topic).toHaveValue('Review tea for ' + title)
    expect(pending()).toBe('0\tNULL')
  }
  // Only drop receipts from the real UI writes. One editor retries, another discards unsaved items.
  if (index < 2) await loseNextReply(page, '**/admin/lessons/' + lesson + '/quizzes/*/questions*')
  const created = waitForApi(page, 'POST', '/admin/ai/quiz-draft')
  await generate.click()
  expect(await resultOf(created)).toMatchObject({ status: 'SUCCESS', title: 'Practice at the café' })
  if (index < 2) {
    const discard = page.getByRole('button', { name: 'Discard remaining draft' })
    await expect(discard).toBeVisible()
    expect(pending()).toBe('1\t1')
    if (!index) {
      await page.getByRole('button', { name: 'Try again' }).click()
    } else {
      await resetNextRequest(page, '**/admin/lessons/' + lesson)
      await discard.click()
      await expect(page.getByRole('alert')).toContainText('Your draft is still here.')
      await discard.click()
      await expect(discard).toBeHidden()
      await expect(tags).toHaveCount(1)
      await page.getByRole('button', { name: 'Delete question 1' }).click()
      await expect(tags).toHaveCount(0)
      await count.fill('5')
      await generate.click()
    }
  }
  await expect(tags).toHaveCount(5)
  await expect(generate).toBeDisabled()
  await expect(publish).toBeDisabled()
  await expect(page.getByTestId('publish-hint')).toContainText('AI drafts')
  expect(pending()).toBe('5\t5')
  const rows = page.getByTestId('quiz-question')
  for (const [i, correct] of answers.entries()) {
    await expect(rows.nth(i).locator('.tag.is-strong')).toContainText(correct)
    if (!i) {
      await rows.nth(i).getByRole('button', { name: 'Edit question 1' }).click()
      await page
        .getByRole('dialog')
        .locator('textarea[id$="-text"]')
        .fill(title + ' — Which word means tea?')
      await page.getByTestId('question-save').click()
      await expect(rows.nth(i)).toContainText(title)
    } else await rows.nth(i).getByTestId('keep-question').click()
    await expect(tags).toHaveCount(4 - i)
    if (i < 4) await expect(publish).toBeDisabled()
  }
  expect(pending()).toBe('5\t0')
  await page.reload()
  await expect(rows).toHaveCount(5)
  await expect(rows.first()).toContainText(title)
  await expect(tags).toHaveCount(0)
  await publish.click()
  await page.getByTestId('publish-confirm').click()
  await page.getByTestId('open-class').click()
  await expect(page.getByTestId('class-lesson')).toHaveCount(index + 1)
}

test('the admin builds a class, reviews generated quizzes and publishes, then a learner completes it', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(300000)
  expectedConsoleErrors.push(CONNECTION_RESET)
  const course = 'Chinese drinks workshop'
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page).getByRole('link', { name: 'Content' }).click()
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(course)
  await form.locator('textarea').fill('Recognise everyday words for drinks at home and outside.')
  await form.locator('select[id$="-theme"]').selectOption({ index: 1 })
  await form.locator('select[id$="-best-after"]').selectOption({ index: 1 })
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(course)
  const id = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(id).toBeGreaterThan(0)
  for (const [index, title] of ['At home', 'Going out'].entries()) {
    await page.getByTestId(index ? 'add-unit' : 'add-first-unit').click()
    const dialog = page.getByTestId('unit-dialog')
    await dialog.getByRole('textbox').fill(title)
    await dialog.getByTestId('unit-dialog-confirm').click()
    await expect(page.getByTestId('class-unit')).toHaveCount(index + 1)
  }
  const publish = page.getByTestId('publish-class')
  for (const [index, title] of order.entries()) {
    await expect(publish).toBeDisabled()
    const lesson = await addLessonContent(page, index, title)
    await reviewDraft(page, index, lesson, title)
  }
  const learner = otherDevice.page
  const account = await registerStudent(learner, 'Workshop Learner', 'ops-workshop')
  await postponeSetup(learner)
  await sidebar(learner).getByRole('link', { name: 'Classes' }).click()
  await learner.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await expect(await findClass(learner, course)).toHaveCount(0)
  await publish.click()
  await page.getByTestId('publish-class-confirm').click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  const status = () => fixtureSql('SELECT content_status FROM course_packages WHERE id=' + id).trim()
  try {
    expect(status()).toBe('PUBLISHED')
    await learner.reload()
    await (await findClass(learner, course)).click()
    await learner.getByTestId('join-class').click()
    await learner.getByRole('link', { name: 'Open class: ' + course }).click()
    await learner.getByRole('link', { name: 'Tea and water Not started' }).click()
    for (const [index, title] of order.entries()) {
      if (index) await learner.getByTestId('continue-class').click()
      await expect(learner.locator('h1')).toHaveText(title)
      await learner.getByTestId('video-play').click()
      await expect.poll(() => learner.locator('.lesson-video video').evaluate((el) => el.ended)).toBe(true)
      await learner.getByTestId('video-close').click()
      await learner.getByTestId('lesson-next').click()
      await learner.getByRole('button', { name: /Show meaning$/ }).click()
      await expect(learner.locator('.class-flashcard-meaning')).toHaveText('tea')
      await learner.getByTestId('activity-finish').click()
      await learner.locator('a[href*="/activities/tracing/"]').click()
      await traceClassWord(learner, tea[0])
      await learner.locator('a[href*="/activities/matching/"]').click()
      for (const [left, , right] of [tea, water]) await pairClassItems(learner, left, right)
      await learner.getByTestId('finish-lesson').click()
      await learner.getByTestId('lesson-next').click()
      await expect(learner.getByRole('main')).toContainText(title + ' — Which word means tea?')
      for (const [i, correct] of answers.entries()) {
        await learner.getByRole('radio', { name: new RegExp(correct) }).click()
        await learner.getByTestId(i < 4 ? 'quiz-next' : 'quiz-submit').click()
      }
      await expect(learner.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
      await learner.getByTestId('quiz-result-next').click()
      await expect(learner.locator('.student-lesson-best-figure')).toHaveText('100%')
      await learner.getByTestId('lesson-next').click()
      await expect(learner.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(index + 1)
    }
    await learner.reload()
    await expect(learner.getByTestId('class-next')).toContainText('You finished every lesson of this class')
    const student = studentId(account.email)
    expect(
      fixtureSql(
        'SELECT COUNT(*),SUM(score=max_score) FROM quiz_attempts WHERE submitted AND student_id=' + student,
      ).trim(),
    ).toBe('4\t4')
    expect(fixtureSql('SELECT COUNT(*) FROM lesson_progress WHERE completed AND student_id=' + student).trim()).toBe(
      '4',
    )
    await page.reload()
    await expect(page.getByRole('main')).toContainText('1 learner joined')
  } finally {
    await page.getByTestId('archive-class').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('restore-class')).toBeVisible()
    expect(status()).toBe('ARCHIVED')
  }
})

test('switching off an open handwriting check, retaking an unreadable photo and receiving a score have distinct outcomes', async ({
  page,
  otherDevice,
}) => {
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  const analytics = () => resultOf<AdminAnalyticsResponse>(admin.waitForResponse('**/api/v1/admin/analytics?days=7'))
  const initial = analytics()
  await sidebar(admin).getByRole('link', { name: 'Analytics' }).click()
  const before = await initial
  await sidebar(admin).getByRole('link', { name: /^AI\b/ }).click()
  const sections = admin.getByRole('navigation', { name: 'AI sections' })
  await sections.getByRole('link', { name: 'Providers' }).click()
  const card = admin.getByTestId('ai-provider-HANDWRITING_CHECK')
  const source = (choice: string) => card.getByTestId('ai-provider-source-' + choice)
  async function switchTo(choice: 'OFF' | 'DEFAULT') {
    await source(choice).check()
    await saveAndWait(card.getByTestId('ai-provider-save'))
    await admin.reload()
    await expect(source(choice)).toBeChecked()
  }
  await expect(source('DEFAULT')).toBeChecked()
  const account = await registerStudent(page, 'Character Reader', 'ops-photo')
  const uid = userId(account.email)
  const quota = () => Number(fixtureSql('SELECT day_count FROM ai_usage_quota_counters WHERE user_id=' + uid))
  const attempts = () =>
    fixtureSql(
      "SELECT status FROM ai_usage_logs WHERE feature_key='PRACTICE_CHECK' AND user_id=" + uid + ' ORDER BY id',
    )
      .trim()
      .split(/\r?\n/)
  const saved = () => fixtureSql('SELECT score FROM ai_practice_checks WHERE student_user_id=' + uid).trim()
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await page
    .getByRole('navigation', { name: 'AI Helper sections' })
    .getByRole('link', { name: 'Pronunciation & handwriting' })
    .click()
  const form = page.locator('.ai-check-form')
  await form.getByRole('button', { name: 'Handwriting' }).click()
  const text = form.locator('input.cjk-text')
  const file = form.locator('input[type=file]')
  const submit = form.locator('button[type=submit]')
  async function attach(target: string) {
    await text.fill(target)
    await file.setInputFiles({ name: 'character.png', mimeType: 'image/png', buffer: await text.screenshot() })
    await expect(submit).toBeEnabled()
  }
  await attach('重拍')
  const calls = model.requests.length
  const check = page.getByTestId('ai-check-availability')
  await switchTo('OFF')
  try {
    const unavailable = waitForApi(page, 'POST', '/ai/practice-checks')
    await submit.click()
    expect(await resultOf(unavailable)).toMatchObject({ status: 'UNAVAILABLE', check: null })
    await expect(page.getByTestId('ai-blocked')).toContainText('Pronunciation and handwriting checks are unavailable')
    await check.click()
    await expect(page.getByTestId('ai-still-unavailable')).toBeVisible()
    await expect(submit).toBeDisabled()
    expect(quota()).toBe(0)
    expect(model.requests).toHaveLength(calls)
    expect(attempts()).toEqual(['UNAVAILABLE'])
  } finally {
    await switchTo('DEFAULT')
  }
  await check.click()
  await expect(page.getByTestId('ai-blocked')).toHaveCount(0)
  await expect(text).toHaveValue('重拍')
  await expect(form.locator('.ai-photo-preview')).toBeVisible()
  const retake = waitForApi(page, 'POST', '/ai/practice-checks')
  await submit.click()
  expect(await resultOf(retake)).toMatchObject({ status: 'FAILED', check: null })
  await expect(form.getByRole('alert')).toContainText('Retake the photo')
  expect(quota()).toBe(1)
  expect(model.requests).toHaveLength(calls + 1)
  expect(saved()).toBe('')
  expect(attempts()).toEqual(['UNAVAILABLE', 'FAILED'])
  await sections.getByRole('link', { name: 'Usage' }).click()
  const rows = admin.locator('.admin-ai-log tbody tr').filter({ hasText: account.name })
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Failed')
  await rows.first().getByRole('button', { name: 'View error details' }).click()
  await expect(admin.locator('.admin-ai-log-detail')).toContainText('Retake the photo')
  const afterFailure = analytics()
  await sidebar(admin).getByRole('link', { name: 'Analytics' }).click()
  const failed = await afterFailure
  expect(failed.learning.activeStudents).toBe(before.learning.activeStudents)
  expect(failed.aiRequestsByStatus).toEqual({
    UNAVAILABLE: before.aiRequestsByStatus.UNAVAILABLE + 1,
    FAILED: before.aiRequestsByStatus.FAILED + 1,
    SUCCESS: before.aiRequestsByStatus.SUCCESS,
  })
  await attach('好')
  const checked = waitForApi(page, 'POST', '/ai/practice-checks')
  await submit.click()
  expect(await resultOf(checked)).toMatchObject({ status: 'SUCCESS', check: { score: 88 } })
  await expect(page.getByTestId('ai-check-result')).toContainText('88')
  await page.reload()
  await expect(page.locator('.ai-check-item')).toHaveCount(1)
  expect(saved()).toBe('88')
  expect(quota()).toBe(2)
  expect(model.requests).toHaveLength(calls + 2)
  expect(attempts()).toEqual(['UNAVAILABLE', 'FAILED', 'SUCCESS'])
  const afterSuccess = analytics()
  await admin.reload()
  const latest = await afterSuccess
  expect(latest.learning.activeStudents).toBe(before.learning.activeStudents + 1)
  expect(latest.aiRequestsByStatus.SUCCESS).toBe(before.aiRequestsByStatus.SUCCESS + 1)
})

test('earlier Xiaomei replies remain reportable in the conversation and its summary, with the right context', async ({
  page,
  otherDevice,
}) => {
  const account = await registerStudent(page, 'Conversation Reader', 'ops-transcript')
  const uid = userId(account.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  const flags = page.getByTestId('ai-transcript-report')
  const field = page.locator('.ai-talk-type input')
  const typeInstead = page.getByTestId('ai-talk-type-instead')
  await expect(field.or(typeInstead)).toBeVisible()
  if (await typeInstead.isVisible()) await typeInstead.click()
  await expect(flags).toHaveCount(0)
  const first = '你喝什么？'
  const second = '好喝吗？'
  for (const [input, answer] of [
    ['你好', first],
    ['我喝茶', second],
  ] as const) {
    await field.fill(input)
    await field.press('Enter')
    await expect(page.getByTestId('ai-talk-line')).toHaveText(answer)
  }
  const transcript = page.locator('.ai-transcript')
  await expect(transcript.locator('li')).toHaveCount(5)
  await expect(flags).toHaveCount(1)
  const dialog = page.getByTestId('ai-report-dialog')
  await flags.click()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  const sql = `FROM ai_response_reports WHERE feature_key='XIAOMEI_CONVERSATION' AND student_user_id=${uid}`
  expect(fixtureSql('SELECT COUNT(*) ' + sql).trim()).toBe('0')
  async function submit(question: string, description: string) {
    const row = transcript.locator('li').filter({ hasText: question })
    await row.getByTestId('ai-transcript-report').click()
    await dialog.getByRole('textbox').fill(description)
    const sent = waitForApi(page, 'POST', '/ai/reports')
    await page.getByTestId('ai-report-send').click()
    const report = await resultOf<StudentAiResponseReportResponse>(sent)
    expect(report.featureKey).toBe('XIAOMEI_CONVERSATION')
    expect(report.aiResponseSnapshot).toContain(question)
    await expect(row.locator('.ai-reported')).toBeVisible()
    return report
  }
  const a = await submit(first, 'Is that the usual greeting?')
  expect(a.promptSnapshot).toMatch(/You: 你好$/)
  expect(a.promptSnapshot).not.toContain('我喝茶')
  expect(a.aiResponseSnapshot).not.toContain(second)
  await expect(page.locator('.ai-talk-tools .ai-reported')).toHaveCount(0)
  await page.getByTestId('ai-talk-end').click()
  await expect(page.getByTestId('ai-summary-report')).toBeVisible()
  await expect(flags).toHaveCount(1)
  await expect(transcript.locator('.ai-reported')).toHaveCount(1)
  const b = await submit(second, 'Please explain the pronunciation.')
  expect(b.promptSnapshot).toContain('小美: ' + first)
  expect(b.promptSnapshot).toMatch(/You: 我喝茶$/)
  expect(b.id).not.toBe(a.id)
  await expect(transcript.locator('.ai-reported')).toHaveCount(2)
  await expect(page.getByTestId('ai-summary-report')).toBeVisible()
  expect(fixtureSql('SELECT COUNT(*) ' + sql + " AND status='PENDING_REVIEW'").trim()).toBe('2')
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).getByRole('link', { name: /^AI\b/ }).click()
  const panel = admin.getByTestId('admin-ai-report-detail')
  const decisions = [
    [a, first, 'Ask about drinks after a greeting.'],
    [b, second, 'The final particle is neutral.'],
  ] as const
  for (const [report, line, reply] of decisions) {
    await admin.getByTestId('admin-ai-report-' + report.id).click()
    await expect(panel).toContainText(account.email)
    await expect(panel).toContainText(line)
    await panel.getByRole('textbox').fill(reply)
    const reviewed = waitForApi(admin, 'POST', '/admin/ai/reports/' + report.id + '/review')
    await panel.getByRole('button', { name: 'Resolve', exact: true }).click()
    expect(await resultOf(reviewed)).toMatchObject({ id: report.id, status: 'RESOLVED' })
  }
  expect(fixtureSql('SELECT COUNT(*) ' + sql + " AND status='RESOLVED'").trim()).toBe('2')
  await page.reload()
  await expect(transcript.locator('li')).toHaveCount(1)
  await openNotice(page, 'An admin replied to your AI report')
  await expect(page.getByTestId('ai-my-reports')).toContainText(decisions[1][2])
  await page.getByRole('link', { name: 'All reports' }).click()
  for (const [, , reply] of decisions) await expect(page.getByTestId('ai-my-reports')).toContainText(reply)
})

test('a live call without usable text offers Support and never submits a guessed transcript', async ({
  page,
  otherDevice,
}) => {
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).getByRole('link', { name: /^AI\b/ }).click()
  await admin.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' }).click()
  const video = admin.getByTestId('ai-provider-LIVE_VIDEO')
  const useDefault = video.getByTestId('ai-provider-source-DEFAULT')
  await expect(useDefault).toBeChecked()
  // Substitute only the remote SDK. Neither an interim preview nor an unknown speaker is a reliable reply.
  await page.route(/\/assets\/dist-[\w-]+\.js$/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `customElements.define('tavus-embed', class extends HTMLElement {
      connectedCallback() { queueMicrotask(() => this.dispatchEvent(new Event('tavus:ready'))) }
      async startConversation() {
        this.dispatchEvent(new Event('tavus:conversation-started'))
        for (const properties of [{role:'replica', speech:'draft only', final:false},{role:'unknown', speech:'unidentified'}]) {
          this.dispatchEvent(new CustomEvent('tavus:protocol-message', { detail: {event_type:'conversation.utterance',properties} }))
        }
      }
      endConversation() {}
    })`,
    }),
  )
  await page.route('https://**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'fonts.googleapis.com' || hostname === 'fonts.gstatic.com') return route.continue()
    return route.abort()
  })
  const learner = await registerStudent(page, 'Call Reader', 'ops-call')
  const uid = userId(learner.email)
  await postponeSetup(page)
  await video.getByTestId('ai-provider-source-CUSTOM').check()
  await video.getByLabel(/^Tavus deployment ID/).fill('ops-local-test')
  await saveAndWait(video.getByTestId('ai-provider-save'))
  try {
    await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
    await page.getByRole('button', { name: 'Start a live call with Xiaomei' }).click()
    await expect(page.locator('.ai-talk-live-controls')).toContainText('Live with Xiaomei')
    await page.getByRole('button', { name: 'Hang up' }).click()
    await expect(page.locator('.ai-transcript li')).toHaveCount(1)
    await expect(page.getByTestId('ai-transcript-report')).toHaveCount(0)
  } finally {
    await useDefault.check()
    await saveAndWait(video.getByTestId('ai-provider-save'))
    await admin.reload()
    await expect(useDefault).toBeChecked()
  }
  const opened = page.context().waitForEvent('page')
  await page.getByRole('link', { name: /missing live reply/ }).click()
  const support = await opened
  await expect(support).toHaveURL('/student/support')
  await support.locator('#ticket-topic').selectOption('AI_HELPER')
  await support.locator('#ticket-subject').fill('Live call reply missing')
  await support.locator('#ticket-body').fill('My call had no transcript to report.')
  const sent = waitForApi(support, 'POST', '/users/me/support')
  await support.getByTestId('ticket-send').click()
  const { number } = await resultOf<SupportRequestCreated>(sent)
  await openNotice(admin, '#' + number)
  const panel = admin.getByTestId('admin-support-detail')
  await expect(panel).toContainText('My call had no transcript to report.')
  await expect(panel).not.toContainText('unidentified')
  await expect(panel).not.toContainText('draft only')
  await admin.getByTestId('admin-support-reply').fill('Thank you. We can review the live call settings.')
  await admin.getByTestId('admin-support-send').click()
  await expect(panel).toContainText('Delivered in Support')
  await support.reload()
  await expect(support.locator('.support-messages')).toContainText('review the live call settings')
  await support.getByTestId('ticket-close').click()
  const closed = waitForApi(support, 'POST', '/users/me/support/' + number + '/solve')
  await support.getByTestId('confirm-dialog-confirm').click()
  expect((await resultOf<LearnerConversation>(closed)).request.status).toBe('SOLVED')
  expect(fixtureSql('SELECT COUNT(*) FROM ai_response_reports WHERE student_user_id=' + uid).trim()).toBe('0')
  expect(
    fixtureSql(
      `SELECT request_status FROM support_requests WHERE requester_user_id=${uid} AND request_number=${number}`,
    ).trim(),
  ).toBe('SOLVED')
  await support.close()
  await expect(page.locator('.ai-transcript li')).toHaveCount(1)
})
