import type { Page } from '@playwright/test'

import type { AdminAiProviders, AdminAiResponseReportResponse, StudentAiResponseReportResponse } from '../src/types/ai'
import type { LearnerConversation, SupportRequestCreated, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_PROVIDER_PORT, type E2eAccount } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { inbox, mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import { model, planSummary, startProvider, stopProvider } from './localProvider'
import { confirmedStudent, inviteAdmin } from './mailAccounts'
import { generateStory, resetCopiedProviders } from './providerActions'
import { buildPlanPreview } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  registerStudent,
  requireFixture,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
  waitForApi,
} from './support'

// An isolated demo with local SMTP and model servers. Only the UI changes application state.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const modelName = 'delegated-text'

test.afterEach(async ({ page }, info) => {
  if (info.status !== 'passed') await resetCopiedProviders(page, modelName)
})

test('two different admins confirm identical provider settings and only the actual writer owns the copy', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  const delegate = newStudent('Provider Editor', 'second-provider')
  const peer = otherDevice.page
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  const editor = await inviteAdmin(page, peer, delegate)
  const original = userId(E2E_ACCOUNTS.admin.email)

  const key = 'local-delegate-test-only'
  const source = 'CHAT_TUTOR'
  const recipient = 'STORY_GENERATOR'
  const card = (tab: Page, feature: string) => tab.getByTestId('ai-provider-' + feature)
  const openCopy = async (tab: Page) => {
    await card(tab, source).getByTestId('ai-provider-apply-all').click()
    await expect(tab.getByTestId('confirm-dialog')).toBeVisible()
  }
  async function providers(tab: Page) {
    await sidebar(tab).getByRole('link', { name: /^AI\b/ }).click()
    await tab.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' }).click()
    await expect(card(tab, source)).toBeVisible()
  }
  async function save(tab: Page, feature: string, custom: boolean) {
    const form = card(tab, feature)
    await form.getByTestId('ai-provider-source-' + (custom ? 'CUSTOM' : 'DEFAULT')).check()
    if (custom) {
      await form.getByLabel(/^Provider/).selectOption('deepseek')
      await form.getByLabel(/^API base URL/).fill('http://127.0.0.1:' + E2E_PROVIDER_PORT + '/deepseek')
      await form.getByLabel(/^Model/).fill(modelName)
      await form.getByLabel(/^API key/).fill(key)
    }
    await saveAndWait(form.getByTestId('ai-provider-save'))
    if (custom) await expect(form.getByLabel(/^API key/)).toHaveValue('')
  }
  async function confirm(tab: Page, count: number) {
    const saved = waitForApi(tab, 'POST', '/admin/ai/providers/apply-to-all')
    await tab.getByTestId('confirm-dialog-confirm').click()
    const receipt = await resultOf<AdminAiProviders>(saved)
    expect(receipt.copiedFeatureCount).toBe(count)
    expect(JSON.stringify(receipt)).not.toContain(key)
    await expect(tab.getByTestId('toast')).toContainText(count ? 'Settings copied' : 'Nothing was copied')
    return receipt.features
  }
  const actors = () =>
    fixtureSql(
      "SELECT actor_user_id FROM audit_logs WHERE action_type='ADMIN_AI_PROVIDER_APPLY_ALL' ORDER BY id",
    ).trim()
  const snapshot = () =>
    fixtureSql('SELECT feature,updated_by_user_id,version,updated_at FROM ai_feature_configs ORDER BY feature')
  const before = actors()
  await providers(page)
  await save(page, source, true)
  await providers(peer)
  await openCopy(page)
  await openCopy(peer)
  const written = await confirm(peer, 5)
  const targets = written.filter((item) => item.kind === 'TEXT')
  expect(targets).toHaveLength(6)
  for (const target of targets)
    expect(target).toMatchObject({
      modelName,
      provider: 'deepseek',
      source: 'CUSTOM',
      updatedBy: target.feature === source ? E2E_ACCOUNTS.admin.name : delegate.name,
    })
  const after = snapshot()
  expect(await confirm(page, 0)).toEqual(written)
  expect(snapshot()).toBe(after)
  const copiedBy = [before, String(editor)].filter(Boolean).join('\n')
  expect(actors().replaceAll('\r', '')).toBe(copiedBy.replaceAll('\r', ''))

  // A single-card save by the other administrator can also make a waiting copy redundant.
  await save(page, recipient, false)
  await peer.reload()
  await expect(card(peer, recipient).getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
  await openCopy(peer)
  await save(page, recipient, true)
  const independentlySaved = snapshot()
  const unchanged = await confirm(peer, 0)
  expect(unchanged.find((item) => item.feature === recipient)).toMatchObject({
    updatedBy: E2E_ACCOUNTS.admin.name,
    modelName,
  })
  expect(snapshot()).toBe(independentlySaved)
  expect(actors().replaceAll('\r', '')).toBe(copiedBy.replaceAll('\r', ''))
  expect(fixtureSql("SELECT updated_by_user_id FROM ai_feature_configs WHERE feature='STORY_GENERATOR'").trim()).toBe(
    String(original),
  )

  await signOut(peer, delegate)
  const learner = await confirmedStudent(peer, 'New Story Reader', 'delegated-reader')
  await generateStory(peer, 'Morning tea before class')
  expect(model.requests.at(-1)).toContain(modelName)
  expect(
    fixtureSql(
      `SELECT provider_name,model_name,status FROM ai_usage_logs WHERE user_id=${userId(learner.email)} AND feature_key='STORY_GENERATOR'`,
    ).trim(),
  ).toBe('deepseek\t' + modelName + '\tSUCCESS')
  await page.getByTestId('ai-providers-audit-link').click()
  await page.getByTestId('admin-audit-action').selectOption('ADMIN_AI_PROVIDER_APPLY_ALL')
  const entry = page.getByTestId('admin-audit-row').first()
  await expect(entry).toContainText(delegate.name)
  await entry.click()
  await expect(page.getByTestId('admin-audit-drawer')).toContainText('STORY_GENERATOR')
  await page.keyboard.press('Escape')
  await providers(page)
  for (const target of targets) await save(page, target.feature, false)
  await page.reload()
  for (const target of targets)
    await expect(card(page, target.feature).getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
})

test('deleting a learner during review removes their plan report and requires a new decision on the anonymous story', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(120_000)
  const reader = otherDevice.page
  const learner = await registerStudent(reader, 'Tea Journal', 'erased-reports')
  const owner = userId(learner.email)
  async function report(note: string) {
    const dialog = reader.getByTestId('ai-report-dialog')
    await dialog.getByRole('textbox').fill(note)
    const created = waitForApi(reader, 'POST', '/ai/reports')
    await reader.getByTestId('ai-report-send').click()
    const result = await resultOf<StudentAiResponseReportResponse>(created)
    await expect(dialog).toBeHidden()
    expect(result.status).toBe('PENDING_REVIEW')
    return result.id
  }
  const next = await buildPlanPreview(reader)
  const preview = reader.getByTestId('plan-result')
  await expect(preview).toContainText(planSummary)
  await preview.getByTestId('plan-report').click()
  const planNote = 'Please review my trip plan.'
  const plan = await report(planNote)
  await expect(preview.getByTestId('plan-reported')).toBeVisible()
  await next.click()
  await expect(reader.getByTestId('plan-path')).toBeVisible()
  await next.click()
  await expect(reader).toHaveURL('/student/home')
  await reader.goto(await nextLink(learner.email, 'confirm-email'))
  await expect(reader.getByTestId('confirm-email-done')).toContainText(learner.email)
  await reader.locator('.confirm-email a[href="/student/home"]').click()
  await generateStory(reader, 'Morning tea before class')
  await reader.locator('button.ai-result-report').click()
  const storyNote = 'Please check the morning greeting.'
  const tale = await report(storyNote)
  expect(tale).not.toBe(plan)
  const reports = ' FROM ai_response_reports WHERE student_user_id=' + owner
  const notices = ` FROM notifications WHERE target_type='AI_RESPONSE_REPORT' AND target_id IN (${plan},${tale})`
  expect(fixtureSql('SELECT COUNT(*)' + reports).trim()).toBe('2')
  expect(fixtureSql('SELECT COUNT(DISTINCT target_id)' + notices).trim()).toBe('2')

  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page).getByRole('link', { name: /^AI\b/ }).click()
  const panel = page.getByTestId('admin-ai-report-detail')
  const note = panel.getByRole('textbox')
  const resolve = panel.getByRole('button', { name: 'Resolve', exact: true })
  const row = (id: number) => page.getByTestId('admin-ai-report-' + id)
  await row(tale).click()
  await expect(panel).toContainText(storyNote)
  await expect(panel).toContainText(learner.email)
  const stale = 'This explanation was for the student.'
  await note.fill(stale)
  await row(plan).click()
  await expect(panel).toContainText(planNote)
  await expect(panel).toContainText(planSummary)
  const discarded = 'This was a draft reply on the private plan.'
  await note.fill(discarded)

  await reader
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  await reader.getByTestId('account-delete').click()
  await reader.locator('#account-delete-confirm').fill(learner.email)
  await reader.getByTestId('account-delete-confirm').click()
  await expect(reader.getByText('Your account was deleted.', { exact: true })).toBeVisible()
  const anonymous = fixtureSql(
    'SELECT id,status,description IS NULL,prompt_snapshot IS NULL,item_ref IS NULL' + reports,
  ).trim()
  expect(anonymous).toBe(tale + '\tPENDING_REVIEW\t1\t1\t1')
  expect(fixtureSql('SELECT COUNT(*)' + notices).trim()).toBe('0')

  // A fresh, still-pending detail must remove personal data even when the queue cannot refresh.
  await row(tale).click()
  await expect(panel).toContainText(learner.email)
  await expect(note).toHaveValue(stale)
  expectedConsoleErrors.push(CONNECTION_RESET)
  const storyPath = '**/admin/ai/reports/' + tale
  await resetNextRequest(page, storyPath + '/review')
  await resetNextRequest(page, '**/admin/ai/reports?*')
  const refreshed = page.waitForResponse(storyPath)
  await resolve.click()
  expect(await resultOf<AdminAiResponseReportResponse>(refreshed)).toMatchObject({
    id: tale,
    studentDeleted: true,
    description: null,
    promptSnapshot: null,
    status: 'PENDING_REVIEW',
  })
  await expect(page.getByRole('main')).toContainText('Reports could not be loaded.')
  await expect(page.getByRole('main')).toContainText('We couldn’t confirm your decision.')
  await expect(panel).toContainText('Removed with the account')
  await expect(panel).toContainText('nobody receives this note')
  await expect(row(tale)).toContainText('Deleted account')
  await expect(row(tale)).not.toContainText(learner.name)
  for (const text of [learner.name, learner.email, storyNote]) await expect(panel).not.toContainText(text)
  await expect(note).toHaveValue(stale)
  await row(plan).click()
  await expect(note).toHaveValue(discarded)

  // The plan contained the learner's words. Its pending report must disappear from the editor too.
  expectedConsoleErrors.push(failedWith(404), CONFLICT)
  const decide = (id: number) => waitForApi(page, 'POST', '/admin/ai/reports/' + id + '/review')
  const removed = decide(plan)
  await resolve.click()
  expect((await removed).status()).toBe(404)
  await expect(row(plan)).toHaveCount(0)
  await expect(page.getByRole('main')).not.toContainText(planNote)
  await expect(page.getByRole('main')).not.toContainText(planSummary)
  await expect(page.getByRole('main')).not.toContainText(learner.email)
  await expect(panel).toHaveCount(0)

  // The queue has refreshed while the story draft was hidden. The draft still belongs to the old version.
  await row(tale).click()
  await expect(panel).toContainText('Removed with the account')
  await expect(panel).toContainText('nobody receives this note')
  await expect(panel).toContainText('[removed]')
  await expect(panel).not.toContainText('喝茶')
  await expect(panel).not.toContainText(storyNote)
  await expect(note).toHaveValue(stale)
  const changed = decide(tale)
  await resolve.click()
  expect((await changed).status()).toBe(409)
  await expect(page.getByRole('alert')).toContainText('This AI report changed.')
  await expect(note).toHaveValue(stale)
  expect(fixtureSql('SELECT status,reviewer_note' + reports).trim()).toBe('PENDING_REVIEW\tNULL')
  await note.clear()
  await resolve.click()
  await expect(panel.getByRole('alert')).toContainText('Write a note for the report')
  const decision = 'Reviewed the anonymised report after account deletion.'
  await note.fill(decision)
  const final = decide(tale)
  await resolve.click()
  expect(await resultOf<AdminAiResponseReportResponse>(final)).toMatchObject({
    id: tale,
    studentDeleted: true,
    description: null,
    promptSnapshot: null,
    reviewerNote: decision,
    status: 'RESOLVED',
  })
  await expect(page.getByTestId('toast')).toContainText('Report resolved.')
  await page.reload()
  await expect(panel).toContainText(decision)
  for (const old of [learner.name, learner.email, stale, discarded, storyNote, planNote])
    await expect(page.getByRole('main')).not.toContainText(old)
  expect(fixtureSql('SELECT status,reviewer_note' + reports).trim()).toBe('RESOLVED\t' + decision)
  expect(fixtureSql('SELECT COUNT(*)' + notices).trim()).toBe('0')
  expect(
    fixtureSql(`SELECT target_id,action_type FROM audit_logs WHERE target_type='AI_RESPONSE_REPORT'
    AND target_id IN (${plan},${tale}) AND action_type IN ('AI_RESPONSE_REPORT_RESOLVED','AI_RESPONSE_REPORT_DISMISSED')`).trim(),
  ).toBe(tale + '\tAI_RESPONSE_REPORT_RESOLVED')
})

interface InboxCase {
  account: E2eAccount
  number: number
  subject: string
  question: string
  answer: string
}

test('three learners fill two real support pages and receive and close only their own numbered replies', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(300_000)
  const admin = otherDevice.page
  const tag = 'Travel diary ' + Date.now()
  const cases: InboxCase[] = []
  const accounts: E2eAccount[] = []
  const pager = (tab: Page) => tab.locator('nav .pagination-pages button').last()
  const numberPattern = (n: number) => new RegExp('#' + n + '(?![0-9])')
  const notice = (tab: Page, n: number) => tab.getByTestId('notification-item').filter({ hasText: numberPattern(n) })
  const requests = '/users/me/support'
  const ticket = page.getByTestId('ticket-title')
  const submit = page.getByTestId('ticket-send')
  const body = page.locator('#ticket-body')
  const subjectField = page.locator('#ticket-subject')
  await test.step('Create the whole queue through the form and keep the eleventh draft after the per-account limit', async () => {
    for (const [index, count] of [10, 10, 1].entries()) {
      const account = await confirmedStudent(page, 'Travel Reader ' + (index + 1), 'travel-reader-' + index)
      accounts.push(account)
      await sidebar(page).getByRole('link', { name: 'Support' }).click()
      for (let i = 0; i < count; i++) {
        if (i) await page.getByTestId('new-ticket').click()
        const day = String(cases.length + 1).padStart(2, '0')
        const subject = tag + ' entry ' + day
        const question = 'Which tone should I use for the tea example on day ' + day + '?'
        await page.locator('#ticket-topic').selectOption('LEARNING')
        await subjectField.fill(subject)
        await body.fill(question)
        const sent = waitForApi(page, 'POST', requests)
        await submit.click()
        const { number, email } = await resultOf<SupportRequestCreated>(sent)
        expect(email).toBe(account.email)
        await expect(ticket).toContainText('#' + number)
        await expect(ticket).toContainText(subject)
        cases.push({ account, number, subject, question, answer: 'Use the second tone for tea in entry ' + day + '.' })
      }
      if (!index) {
        await page.getByTestId('new-ticket').click()
        const unsent = 'How can I review all ten words?'
        await subjectField.fill(tag + ' extra')
        await body.fill(unsent)
        expectedConsoleErrors.push(failedWith(429))
        const refusal = waitForApi(page, 'POST', requests)
        await submit.click()
        const response = await refusal
        expect(response.status()).toBe(429)
        expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0)
        await expect(page.locator('.support-panel .field-error[role=alert]')).toBeVisible()
        await expect(body).toHaveValue(unsent)
        await expect(subjectField).toHaveValue(tag + ' extra')
        await body.clear()
        await subjectField.clear()
      }
      await signOut(page, account)
    }
  })
  const first = requireFixture(cases[0], 'oldest ticket')
  const last = requireFixture(cases.at(-1), 'newest ticket')
  expect(new Set(cases.map((item) => item.number)).size).toBe(21)
  const owners = accounts.map((a) => userId(a.email)).join(',')
  const authored = ' FROM support_requests WHERE requester_user_id IN (' + owners + ')'
  expect(fixtureSql("SELECT COUNT(*),SUM(request_status='OPEN')" + authored).trim()).toBe('21\t21')

  await signIn(admin, E2E_ACCOUNTS.admin)
  const rows = admin.getByTestId('admin-support-item')
  const search = admin.getByTestId('admin-support-search')
  const detail = admin.getByTestId('admin-support-detail')
  async function filter() {
    await search.fill(tag)
    await search.press('Enter')
  }
  async function answer(item: InboxCase) {
    await expect(detail).toContainText(item.account.email)
    await expect(detail).toContainText(item.question)
    await detail.getByTestId('admin-support-reply').fill(item.answer)
    const submittedReply = waitForApi(admin, 'POST', /\/admin\/support\/\d+\/replies$/)
    await detail.getByTestId('admin-support-send').click()
    const saved = await resultOf<SupportRequestDetail>(submittedReply)
    expect(saved.request).toMatchObject({ number: item.number, status: 'ANSWERED', requesterEmail: item.account.email })
    expect(saved.messages).toHaveLength(2)
    expect(saved.messages[1]).toMatchObject({ body: item.answer, deliveryStatus: 'ACCEPTED' })
    await expect(detail).toContainText(item.answer)
    expect(await nextMail(item.account.email)).toContain(item.answer)
  }
  await test.step('Next while marking an unread task keeps the request moving onto page one in view', async () => {
    await admin.getByTestId('topbar-notifications').click()
    const notifications = admin.getByTestId('notification-item')
    await expect(notifications).toHaveCount(20)
    const loaded = admin.waitForResponse(/\/api\/v1\/notifications\?.*status=UNREAD/)
    await admin.getByTestId('notifications-filter-unread').click()
    await resultOf(loaded)
    const newestFirst = cases.toReversed().map(({ number }) => numberPattern(number))
    await expect(notifications).toHaveText(newestFirst.slice(0, 20))
    const release = Promise.withResolvers<void>()
    await admin.route(
      '**/notifications/*/read',
      async (route) => {
        const response = await route.fetch()
        await release.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    const newest = notice(admin, last.number)
    try {
      await newest.getByTestId('notification-mark-read').click()
      await expect(newest).toHaveAttribute('aria-busy', 'true')
      await pager(admin).click()
      await expect(admin).toHaveURL('/admin/notifications?status=UNREAD')
    } finally {
      release.resolve()
    }
    await expect(notifications).toHaveText(newestFirst.slice(1))
    await expect(admin.getByTestId('notification-mark-read')).toHaveCount(20)
    await expect(admin).toHaveURL('/admin/notifications?status=UNREAD')
  })
  await test.step('Follow the oldest request from page two of the inbox before any task is withdrawn', async () => {
    await admin.getByTestId('notifications-filter-all').click()
    await expect(notice(admin, last.number)).toBeVisible()
    await expect(notice(admin, first.number)).toHaveCount(0)
    await pager(admin).click()
    await notice(admin, first.number).getByTestId('notification-open').click()
    await expect(detail).toContainText(first.account.email)
    await expect(detail).toContainText(first.question)
  })
  await test.step('Open the newest case on the second queue page, check its user and return to reply', async () => {
    await filter()
    await expect(rows).toHaveCount(20)
    await expect(rows.first()).toContainText(first.subject)
    await expect(rows.filter({ hasText: last.subject })).toHaveCount(0)
    await pager(admin).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(last.subject)
    await rows.click()
    await expect(detail).toContainText(last.question)
    await admin.reload()
    await expect(search).toHaveValue(tag)
    await expect(rows).toHaveCount(1)
    await detail.getByRole('link', { name: 'View user: ' + last.account.name }).click()
    await expect(admin.getByTestId('admin-users-detail')).toContainText(last.account.email)
    await admin.goBack()
    await expect(rows).toHaveCount(1)
    await answer(last)
  })
  await test.step('The last open page disappears and the remaining replies go to each owner in queue order', async () => {
    for (const [index, item] of cases.slice(0, -1).entries()) {
      await expect(rows).toHaveCount(20 - index)
      await expect(rows.first()).toContainText(item.subject)
      await rows.first().click()
      await answer(item)
    }
    await expect(rows).toHaveCount(0)
    expect(fixtureSql('SELECT COUNT(*)' + authored + " AND request_status='ANSWERED'").trim()).toBe('21')
  })

  await test.step('Each learner opens every reply and closes it, then revisits the saved result', async () => {
    for (const account of accounts) {
      const mine = cases.filter((item) => item.account === account)
      await signIn(page, account)
      await page.getByTestId('topbar-notifications').click()
      await expect(page.getByTestId('notification-item').filter({ hasText: 'Support replied' })).toHaveCount(
        mine.length,
      )
      for (const [index, item] of mine.entries()) {
        if (index) await page.getByTestId('topbar-notifications').click()
        await notice(page, item.number).getByTestId('notification-open').click()
        await expect(ticket).toContainText(item.subject)
        const messages = page.locator('.support-messages li')
        await expect(messages).toHaveCount(2)
        await expect(messages.first()).toContainText(item.question)
        await expect(messages.last()).toContainText(item.answer)
        await page.getByTestId('ticket-close').click()
        const closed = waitForApi(page, 'POST', requests + '/' + item.number + '/solve')
        await page.getByTestId('confirm-dialog-confirm').click()
        expect((await resultOf<LearnerConversation>(closed)).request).toMatchObject({
          number: item.number,
          status: 'SOLVED',
        })
        await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
      }
      await page.reload()
      await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
      if (mine.length > 8) {
        await pager(page).click()
        await expect(page.locator('.support-tickets a')).toHaveCount(2)
        const earliest = requireFixture(mine[0], 'oldest learner ticket')
        await page.locator('.support-tickets a').filter({ hasText: earliest.subject }).click()
        await expect(ticket).toContainText(earliest.subject)
        await expect(page.locator('.support-messages')).toContainText(earliest.answer)
        await expect(page.getByTestId('ticket-close')).toHaveCount(0)
      }
      await signOut(page, account)
    }
  })
  expect(inbox.filter((mail) => accounts.some((account) => account.email === mail.to))).toHaveLength(0)
  expect(
    fixtureSql('SELECT COUNT(*)' + authored + " AND request_status='SOLVED' AND closed_by='REQUESTER'").trim(),
  ).toBe('21')
  const ids = ' IN (SELECT id' + authored + ')'
  expect(fixtureSql('SELECT COUNT(*) FROM support_messages WHERE request_id' + ids).trim()).toBe('42')
  expect(
    fixtureSql(
      "SELECT COUNT(*) FROM notifications WHERE target_type='SupportRequest' AND notification_status='UNREAD' AND target_id" +
        ids,
    ).trim(),
  ).toBe('0')
  expect(
    fixtureSql(
      "SELECT SUM(action_type='SUPPORT_REPLY_SENT'),SUM(action_type='SUPPORT_REQUEST_SOLVED') FROM audit_logs WHERE target_type='SupportRequest' AND target_id" +
        ids,
    ).trim(),
  ).toBe('21\t21')
  await admin.reload()
  await expect(search).toHaveValue(tag)
  await admin.getByTestId('admin-support-tab-solved').click()
  await expect(rows).toHaveCount(20)
  await pager(admin).click()
  await expect(rows).toHaveCount(1)
  await rows.click()
  await expect(detail).toContainText('Marked as solved by the requester')
})
