import type { Page } from '@playwright/test'

import type {
  AdminAiResponseReportResponse,
  AdminAiSettings,
  PracticeCheck,
  PracticeCheckResult,
  StudentAiResponseReportResponse,
  XiaomeiMemoryNote,
  XiaomeiReply,
  XiaomeiSummary,
} from '../src/types/ai'
import type { NotificationPageResponse, PageResponse } from '../src/types/api'
import { E2E_ACCOUNTS, type E2eAccount } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { mailbox, startMailbox } from './localMailbox'
import { model, startProvider, stopProvider } from './localProvider'
import { confirmedStudent } from './mailAccounts'
import { expect, requireFixture, resultOf, sidebar, signIn, signOut, test, waitForApi } from './support'

// A separate AI + MAIL demo. Observe only the application's own browser requests. Every database check is read-only.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const admin = E2E_ACCOUNTS.admin

async function openSection(page: Page, name: 'Talk with Xiaomei' | 'Ask SparkBot' | 'Pronunciation & handwriting') {
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name, exact: true }).click()
}

async function settings(page: Page) {
  await sidebar(page).getByRole('link', { name: /^AI\b/ }).click()
  const current = waitForApi(page, 'GET', '/admin/ai/settings')
  await page
    .getByRole('navigation', { name: 'AI sections' })
    .getByRole('link', { name: 'Settings', exact: true })
    .click()
  const saved = await resultOf<AdminAiSettings>(current)
  await expect(page.getByLabel(/^AI notice text/)).toHaveValue(saved.aiNoticeText)
  await expect(page.getByRole('switch', { name: /Sensitive-word filter/ })).toBeChecked({
    checked: saved.sensitiveWordFilter,
  })
  await expect(page.getByRole('switch', { name: /AI safety check/ })).toBeChecked({ checked: saved.aiSafetyCheck })
  return saved
}

test('a saved AI notice reaches the public guidance and a signed-in learner and survives an administrator sign-in', async ({
  page,
  otherDevice,
}) => {
  const reader = otherDevice.page
  await signIn(page, admin)
  const actor = userId(admin.email)
  const original = await settings(page)
  const notice = 'Confirm new Mandarin words with your teacher before using them in a class presentation.'
  expect(original.aiNoticeText).not.toBe(notice)
  const audit =
    " FROM audit_logs WHERE action_type='ADMIN_PLATFORM_SETTINGS_UPDATED' AND target_type='SYSTEM_SETTING' AND actor_user_id=" +
    actor
  const changes = () => Number(fixtureSql('SELECT COUNT(*)' + audit))
  const start = changes()
  const stored = () =>
    fixtureSql(
      "SELECT setting_value FROM system_settings WHERE setting_key IN ('ai_disclaimer_text','ai_safety_check_enabled','sensitive_word_filter_enabled') ORDER BY setting_key",
    )
      .trim()
      .split(/\r?\n/)
  const expected = (text: string) => [text, String(original.aiSafetyCheck), String(original.sensitiveWordFilter)]
  expect(stored()).toEqual(expected(original.aiNoticeText))
  async function save(text: string, ordinal: number) {
    await page.getByLabel(/^AI notice text/).fill(text)
    const saved = waitForApi(page, 'PUT', '/admin/ai/settings')
    await page.locator('.admin-ai-save').click()
    const receipt = await resultOf<AdminAiSettings>(saved)
    expect(receipt).toMatchObject({
      aiNoticeText: text,
      sensitiveWordFilter: original.sensitiveWordFilter,
      aiSafetyCheck: original.aiSafetyCheck,
      lastChangedBy: admin.name,
    })
    await expect(page.locator('.admin-ai-save')).toBeDisabled()
    await expect(page.locator('.admin-ai-settings-foot .admin-meta')).toContainText(admin.name)
    expect(stored()).toEqual(expected(text))
    expect(changes()).toBe(start + ordinal)
    expect(fixtureSql('SELECT description' + audit + ' ORDER BY id DESC LIMIT 1').trim()).toBe(
      'Admin changed the AI notice.',
    )
    return receipt
  }
  const updated = await save(notice, 1)
  expect(updated.revision).not.toBe(original.revision)
  await signOut(page, admin)
  await reader.goto('/responsible-ai')
  await expect(reader.locator('#responsible-ai-limits .legal-note')).toContainText(notice)
  const learner = await confirmedStudent(reader, 'Notice Student', 'retention-notice')
  await openSection(reader, 'Ask SparkBot')
  await expect(reader.locator('.ai-notice-line')).toContainText(notice)
  const input = reader.locator('.ai-ask-bar textarea')
  await input.fill('What is a morning greeting?')
  await input.press('Enter')
  await expect(reader.locator('.ai-thread .ai-answer')).toHaveText(model.answer)
  await reader.getByTestId('ai-responsible-link').click()
  await expect(reader.getByTestId('ai-responsible-drawer')).toContainText(notice)
  await reader.keyboard.press('Escape')
  await signOut(reader, learner)
  await signIn(page, admin)
  const reopened = await settings(page)
  expect(reopened).toMatchObject({ aiNoticeText: notice, revision: updated.revision, lastChangedBy: admin.name })
  expect(stored()).toEqual(expected(notice))
  await page.locator('a[href*="action=ADMIN_PLATFORM_SETTINGS_UPDATED"]').click()
  await page.getByTestId('admin-audit-row').first().click()
  await expect(page.getByTestId('admin-audit-drawer')).toContainText('changed the AI notice')
  await page.keyboard.press('Escape')
  await page.goBack()
  await expect(page.getByLabel(/^AI notice text/)).toHaveValue(notice)
  const restored = await save(original.aiNoticeText, 2)
  expect(restored.revision).toBe(original.revision)
  await signOut(page, admin)
  await signIn(reader, learner)
  await openSection(reader, 'Ask SparkBot')
  await expect(reader.locator('.ai-notice-line')).toContainText(original.aiNoticeText)
  await expect(reader.locator('.ai-notice-line')).not.toContainText(notice)
  await reader.getByTestId('open-chat-history').click()
  await expect(reader.getByTestId('chat-history')).toContainText('What is a morning greeting?')
  await reader.keyboard.press('Escape')
  await signOut(reader, learner)
  expect(changes()).toBe(start + 2)
})

function usage(owner: number) {
  return fixtureSql(
    'SELECT day_count,(SELECT COUNT(*) FROM ai_usage_logs WHERE user_id=' +
      owner +
      " AND status='SUCCESS') FROM ai_usage_quota_counters WHERE user_id=" +
      owner,
  ).trim()
}

async function finishConversation(page: Page, returning: boolean) {
  const input = page.locator('.ai-talk-type input')
  const typing = page.getByTestId('ai-talk-type-instead')
  await expect(input.or(typing)).toBeVisible()
  if (await typing.isVisible()) await typing.click()
  const memory = 'I drink tea.'
  for (const [question, reply] of [
    ['你好', '你喝什么？'],
    ['我喝茶', '好喝吗？'],
  ] as const) {
    await input.fill(question)
    const next = waitForApi(page, 'POST', '/ai/conversation/reply')
    await input.press('Enter')
    expect((await resultOf<XiaomeiReply>(next)).status).toBe('SUCCESS')
    await expect(page.getByTestId('ai-talk-line')).toHaveText(reply)
    const request = requireFixture(model.requests.at(-1), 'provider conversation')
    expect(request.includes(memory)).toBe(returning)
  }
  const generated = waitForApi(page, 'POST', '/ai/conversation/summary')
  await page.getByTestId('ai-talk-end').click()
  const summary = await resultOf<XiaomeiSummary>(generated)
  expect(summary.status).toBe('SUCCESS')
  expect(summary.memory).toHaveLength(1)
  const note = requireFixture(summary.memory[0], 'conversation memory')
  expect(note).toMatchObject({ text: memory, planReason: null })
  await expect(page.getByTestId('ai-talk-summary').getByTestId('ai-memory-note')).toContainText(memory)
  return note
}

test('Undo restores the same Xiaomei memory for the next signed-in conversation without creating or charging another note', async ({
  page,
}) => {
  const account = await confirmedStudent(page, 'Memory Student', 'retention-notes')
  const owner = userId(account.email)
  await openSection(page, 'Talk with Xiaomei')
  const note = await finishConversation(page, false)
  const state = () =>
    fixtureSql(
      'SELECT id,note_text,forgotten_at IS NOT NULL FROM xiaomei_memory_notes WHERE student_user_id=' +
        owner +
        ' ORDER BY id',
    ).trim()
  const original = note.id + '\t' + note.text + '\t0'
  expect(state()).toBe(original)
  expect(usage(owner)).toBe('3\t3')
  const current = page.getByTestId('ai-talk-summary').getByTestId('ai-memory-note')
  const path = '/ai/conversation/memory/' + note.id
  const hidden = waitForApi(page, 'DELETE', path)
  await current.getByRole('button').click()
  expect(await resultOf<XiaomeiMemoryNote[]>(hidden)).toEqual([])
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.hover()
  await expect(current).toHaveCount(0)
  expect(state()).toBe(note.id + '\t' + note.text + '\t1')
  const restored = waitForApi(page, 'POST', path + '/restore')
  await undo.click()
  expect(await resultOf<XiaomeiMemoryNote[]>(restored)).toEqual([note])
  await expect(current).toHaveCount(1)
  await expect(current).toContainText('I drink tea.')
  expect(state()).toBe(original)
  expect(usage(owner)).toBe('3\t3')
  await page.locator('.ai-summary-head button').click()
  await signOut(page, account)
  await signIn(page, account)
  await openSection(page, 'Talk with Xiaomei')
  const notes = page.getByTestId('ai-talk-notes')
  const read = waitForApi(page, 'GET', '/ai/conversation/memory')
  await notes.click()
  expect(await resultOf<XiaomeiMemoryNote[]>(read)).toEqual([note])
  await expect(page.getByTestId('ai-talk-memory').getByTestId('ai-memory-note')).toContainText('I drink tea.')
  await notes.click()
  expect(usage(owner)).toBe('3\t3')
  expect(await finishConversation(page, true)).toEqual(note)
  expect(state()).toBe(original)
  expect(usage(owner)).toBe('6\t6')
  await page.locator('.ai-summary-head button').click()
  await signOut(page, account)
})

async function handwriting(page: Page, target: string) {
  const form = page.locator('.ai-check-form')
  await form.getByRole('button', { name: 'Handwriting' }).click()
  const phrase = form.locator('input.cjk-text')
  await phrase.fill(target)
  await form
    .locator('input[type=file]')
    .setInputFiles({ name: 'practice.png', mimeType: 'image/png', buffer: await phrase.screenshot() })
  const assessment = waitForApi(page, 'POST', '/ai/practice-checks')
  await form.locator('button[type=submit]').click()
  const result = await resultOf<PracticeCheckResult>(assessment)
  expect(result.status).toBe('SUCCESS')
  const check = requireFixture(result.check, 'score for ' + target)
  expect(check).toMatchObject({
    type: 'HANDWRITING',
    score: 88,
    targetText: target,
    lessonTitle: null,
    reported: false,
  })
  const details = page.getByTestId('ai-check-result')
  await expect(details).toContainText(check.headline)
  await details.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.ai-check-item').filter({ hasText: target })).toHaveCount(1)
  return check
}

test('Undo restores the original handwriting result and its feedback alongside a later check after signing in again', async ({
  page,
}) => {
  const student = await confirmedStudent(page, 'Writing Student', 'retention-checks')
  const owner = userId(student.email)
  await openSection(page, 'Pronunciation & handwriting')
  const list = page.locator('.ai-check-item')
  await expect(page.locator('.ai-checks')).toContainText('No checks yet')
  const first = await handwriting(page, '好')
  const path = '/ai/practice-checks/' + first.id
  const stored = () =>
    fixtureSql(
      'SELECT id,check_type,target_text,score,deleted_at IS NOT NULL FROM ai_practice_checks WHERE student_user_id=' +
        owner +
        ' ORDER BY id',
    )
      .trim()
      .split(/\r?\n/)
  const record = (check: PracticeCheck, deleted = 0) =>
    [check.id, check.type, check.targetText, check.score, deleted].join('\t')
  expect(stored()).toEqual([record(first)])
  expect(usage(owner)).toBe('1\t1')
  const detail = page.locator('[role=dialog]').filter({ has: page.locator('.ai-check-detail') })
  async function openOriginal() {
    await list.filter({ hasText: first.targetText }).getByRole('button').click()
    for (const text of [
      '88',
      first.targetText,
      first.headline,
      requireFixture(first.feedback, 'feedback'),
      ...first.tips,
    ]) {
      await expect(detail).toContainText(text)
    }
  }
  await openOriginal()
  const removed = waitForApi(page, 'DELETE', path)
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  await resultOf(removed)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.hover()
  await expect(list).toHaveCount(0)
  expect(stored()).toEqual([record(first, 1)])
  const restored = waitForApi(page, 'POST', path + '/restore')
  await undo.click()
  expect(await resultOf<PracticeCheck>(restored)).toMatchObject({
    id: first.id,
    type: first.type,
    targetText: first.targetText,
    score: first.score,
    headline: first.headline,
    feedback: first.feedback,
    tips: first.tips,
    reported: false,
  })
  await expect(list).toHaveCount(1)
  expect(stored()).toEqual([record(first)])
  expect(usage(owner)).toBe('1\t1')
  await signOut(page, student)
  await signIn(page, student)
  const history = waitForApi(page, 'GET', '/ai/practice-checks')
  await openSection(page, 'Pronunciation & handwriting')
  expect((await resultOf<PageResponse<PracticeCheck>>(history)).items.map((item) => item.id)).toEqual([first.id])
  await openOriginal()
  await detail.locator('.overlay-footer .btn-secondary').click()
  await expect(detail).toBeHidden()
  const second = await handwriting(page, '字')
  expect(second.id).not.toBe(first.id)
  await page.reload()
  await expect(list).toHaveCount(2)
  await expect(list.first()).toContainText(second.targetText)
  await openOriginal()
  expect(stored()).toEqual([record(first), record(second)])
  expect(usage(owner)).toBe('2\t2')
  await detail.locator('.overlay-footer .btn-secondary').click()
  await signOut(page, student)
})

type Case = {
  id: number
  student: E2eAccount
  owner: number
  description: string
  answer: string
}

async function sendReport(page: Page, student: E2eAccount, owner: number, sequence: number) {
  const description = 'Please explain how to pronounce example ' + sequence + '.'
  const answer = 'For example ' + sequence + ', say zao shang hao before noon.'
  const input = page.locator('.ai-ask-bar textarea')
  await input.fill('Which greeting is used in the morning? Please give example ' + sequence + '.')
  await input.press('Enter')
  const action = page.locator('.ai-message-actions button')
  await expect(action).toHaveCount(1)
  await expect(page.locator('.ai-thread .ai-answer').last()).toHaveText(model.answer)
  await action.click()
  const form = page.getByTestId('ai-report-dialog')
  await form.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await form.getByRole('textbox').fill(description)
  const saved = waitForApi(page, 'POST', '/ai/reports')
  await page.getByTestId('ai-report-send').click()
  const report = await resultOf<StudentAiResponseReportResponse>(saved)
  expect(report).toMatchObject({
    featureKey: 'CHAT_TUTOR',
    status: 'PENDING_REVIEW',
    reasonCategory: 'UNCLEAR_EXPLANATION',
  })
  await expect(form).toBeHidden()
  return { id: report.id, student, owner, description, answer }
}

function reportState(id: number) {
  return fixtureSql(
    'SELECT student_user_id,description,status,reviewer_user_id,reviewer_note FROM ai_response_reports WHERE id=' + id,
  ).trim()
}

function decision(item: Case, actor: number) {
  return [item.owner, item.description, 'RESOLVED', actor, item.answer].join('\t')
}

async function resolve(page: Page, item: Case, actor: number) {
  const detail = page.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(item.student.email)
  await expect(detail).toContainText(item.description)
  await expect(detail).toContainText(model.answer)
  await detail.getByRole('textbox').fill(item.answer)
  const reviewed = waitForApi(page, 'POST', '/admin/ai/reports/' + item.id + '/review')
  const queue = waitForApi(page, 'GET', '/admin/ai/reports')
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  expect(await resultOf<AdminAiResponseReportResponse>(reviewed)).toMatchObject({
    id: item.id,
    studentEmail: item.student.email,
    reviewerNote: item.answer,
    status: 'RESOLVED',
  })
  await resultOf(queue)
  await expect(detail).toContainText(item.answer)
  expect(reportState(item.id)).toBe(decision(item, actor))
}

async function openOldest(page: Page, item: Case) {
  await page.getByTestId('topbar-notifications').click()
  const task = page.getByTestId('notification-item').filter({ hasText: item.student.name }).last()
  await expect(task).toContainText('AI report needs review')
  const loaded = waitForApi(page, 'GET', '/admin/ai/reports/' + item.id)
  await task.getByTestId('notification-open').click()
  const report = await resultOf<AdminAiResponseReportResponse>(loaded)
  expect(report).toMatchObject({ id: item.id, studentEmail: item.student.email, description: item.description })
  await expect(page).toHaveURL((url) => url.searchParams.get('report') === String(item.id))
  await expect(page.locator('.admin-select-list button')).toHaveCount(10)
  await expect(page.getByTestId('admin-ai-report-' + item.id)).toHaveCount(0)
  await expect(page.getByTestId('admin-ai-report-detail')).toContainText(item.description)
  return report
}

async function readDecisions(page: Page, student: E2eAccount, mine: Case[]) {
  const owner = requireFixture(mine[0], 'own report').owner
  const ids = mine.map((item) => item.id).sort((a, b) => a - b)
  const inbox = page.getByTestId('notification-item').filter({ hasText: 'An admin replied to your AI report' })
  const state = () =>
    fixtureSql(
      "SELECT target_id,notification_status,read_at IS NOT NULL FROM notifications WHERE notification_type='AI_REPORT_REVIEW' AND target_type='AI_RESPONSE_REPORT' AND user_id=" +
        owner +
        ' ORDER BY target_id',
    )
      .trim()
      .split(/\r?\n/)
  const unread = ids.map((id) => id + '\tUNREAD\t0')
  const read = ids.map((id) => id + '\tREAD\t1')
  await signIn(page, student)
  const arrival = waitForApi(page, 'GET', '/notifications')
  await page.getByTestId('topbar-notifications').click()
  const before = await resultOf<NotificationPageResponse>(arrival)
  const waiting = before.items.filter((item) => item.status === 'UNREAD')
  expect(waiting).toHaveLength(mine.length)
  await expect(inbox).toHaveCount(mine.length)
  expect(state()).toEqual(unread)
  const patch = waitForApi(page, 'PATCH', '/notifications/read-all')
  await page.getByTestId('notifications-mark-all').click()
  const marked = await resultOf<number[]>(patch)
  expect(marked.sort((a, b) => a - b)).toEqual(waiting.map((item) => item.id).sort((a, b) => a - b))
  await expect(page.getByTestId('notifications-filter-unread')).toHaveText('Unread · 0')
  await expect(inbox.getByTestId('notification-mark-read')).toHaveCount(0)
  expect(state()).toEqual(read)
  await signOut(page, student)
  await signIn(page, student)
  await page.getByTestId('topbar-notifications').click()
  await expect(page.getByTestId('notifications-filter-unread')).toHaveText('Unread · 0')
  await page.getByTestId('notifications-filter-read').click()
  await expect(inbox).toHaveCount(mine.length)
  await expect(page.getByTestId('notifications-mark-all')).toHaveCount(0)
  expect(state()).toEqual(read)
  // The first learner's oldest notice opens the report that was already outside the administrator's first page.
  await inbox.last().getByTestId('notification-open').click()
  await expect(page).toHaveURL((url) => url.pathname === '/student/ai/ask' && url.searchParams.has('report'))
  const linked = Number(new URL(page.url()).searchParams.get('report'))
  const expected = requireFixture(
    mine.find((item) => item.id === linked),
    'decision for this learner',
  )
  const reports = page.getByTestId('ai-my-reports')
  await expect(reports.locator('.ai-report-item')).toHaveCount(1)
  await expect(reports).toContainText(expected.answer)
  await reports.getByRole('link', { name: 'All reports' }).click()
  await expect(reports.locator('.ai-report-item')).toHaveCount(mine.length)
  for (const item of mine) await expect(reports).toContainText(item.answer)
  expect(state()).toEqual(read)
  await signOut(page, student)
  return linked
}

test('an off-page report survives a second moderator sign-in and each learner keeps exactly their own read decisions', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(300_000)
  const moderator = otherDevice.page
  const actor = userId(admin.email)
  const learners: E2eAccount[] = []
  const cases: Case[] = []
  await test.step('Submit eleven real answers for review so the first one leaves the ten-row queue page', async () => {
    for (const [index, count] of [4, 4, 3].entries()) {
      const student = await confirmedStudent(page, 'Review Student ' + (index + 1), 'retention-report-' + index)
      learners.push(student)
      const owner = userId(student.email)
      await openSection(page, 'Ask SparkBot')
      for (let n = 1; n <= count; n++) {
        const item = await sendReport(page, student, owner, cases.length + 1)
        cases.push(item)
        await expect(page.locator('.ai-thread .ai-reported')).toHaveCount(n)
        expect(reportState(item.id)).toBe([owner, item.description, 'PENDING_REVIEW', 'NULL', 'NULL'].join('\t'))
      }
      await signOut(page, student)
    }
    expect(new Set(cases.map((item) => item.id)).size).toBe(11)
  })
  const first = requireFixture(cases[0], 'earliest report')
  const ids = '(' + cases.map((item) => item.id).join(',') + ')'
  const scope = " WHERE target_type='AI_RESPONSE_REPORT' AND target_id IN " + ids
  const activeTasks = () =>
    Number(
      fixtureSql(
        'SELECT COUNT(*) FROM notifications' +
          scope +
          " AND notification_type='ADMIN_TASK' AND (notification_status='UNREAD' OR read_undoable) AND user_id=" +
          actor,
      ),
    )
  const audit = () =>
    Number(
      fixtureSql(
        'SELECT COUNT(*) FROM audit_logs' +
          scope +
          " AND action_type='AI_RESPONSE_REPORT_RESOLVED' AND actor_user_id=" +
          actor,
      ),
    )
  expect(activeTasks()).toBe(11)
  expect(audit()).toBe(0)

  await test.step('Use the original task link for the first decision and read it again after signing out and back in', async () => {
    await signIn(moderator, admin)
    const pending = await openOldest(moderator, first)
    expect(pending).toMatchObject({ status: 'PENDING_REVIEW', reviewerNote: null, reviewerName: null })
    expect(reportState(first.id)).toBe([first.owner, first.description, 'PENDING_REVIEW', 'NULL', 'NULL'].join('\t'))
    await resolve(moderator, first, actor)
    expect(activeTasks()).toBe(10)
    expect(audit()).toBe(1)
    await signOut(moderator, admin)
    await signIn(moderator, admin)
    const closed = await openOldest(moderator, first)
    expect(closed).toMatchObject({ status: 'RESOLVED', reviewerNote: first.answer, reviewerName: admin.name })
    const detail = moderator.getByTestId('admin-ai-report-detail')
    await expect(detail).toContainText(first.answer)
    await expect(detail.getByRole('textbox')).toHaveCount(0)
    expect(reportState(first.id)).toBe(decision(first, actor))
    expect(audit()).toBe(1)
  })

  await test.step('Resolve each remaining task from the queue and retire only the completed tasks', async () => {
    for (const item of cases.slice(1).reverse()) {
      await moderator.getByTestId('admin-ai-report-' + item.id).click()
      await resolve(moderator, item, actor)
    }
    expect(audit()).toBe(11)
    expect(activeTasks()).toBe(0)
    expect(
      fixtureSql(
        'SELECT COUNT(*),COUNT(DISTINCT target_id) FROM notifications' +
          scope +
          " AND notification_type='AI_REPORT_REVIEW' AND notification_status='UNREAD'",
      ).trim(),
    ).toBe('11\t11')
    await signOut(moderator, admin)
  })

  await test.step('Read all on each student account and sign in again to open the same saved decisions', async () => {
    for (const student of learners) {
      const own = cases.filter((item) => item.student.email === student.email)
      const linked = await readDecisions(page, student, own)
      if (student.email === first.student.email) expect(linked).toBe(first.id)
    }
    expect(
      fixtureSql(
        'SELECT COUNT(*) FROM notifications' +
          scope +
          " AND notification_type='AI_REPORT_REVIEW' AND notification_status='READ' AND read_at IS NOT NULL",
      ).trim(),
    ).toBe('11')
    expect(activeTasks()).toBe(0)
    expect(audit()).toBe(11)
  })
})
