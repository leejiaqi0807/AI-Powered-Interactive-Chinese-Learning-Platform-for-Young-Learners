import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Page } from '@playwright/test'

import type {
  AdminAiProviders,
  AdminAiResponseReportResponse,
  AiChatTurn,
  AiProviderFeature,
  StudentAiResponseReportResponse,
  XiaomeiMemoryNote,
  XiaomeiReply,
  XiaomeiSummary,
} from '../src/types/ai'
import type { PageResponse } from '../src/types/api'
import type { SupportRequestCreated, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_FRONTEND_URL } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { inbox, localLink, mailbox, nextMail, pauseNextDelivery, startMailbox } from './localMailbox'
import { model, startProvider, stopProvider } from './localProvider'
import { confirmedStudent } from './mailAccounts'
import {
  expect,
  newStudent,
  requireFixture,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
  waitForApi,
} from './support'

// AI + MAIL in a private demo. All application traffic originates in the desktop application.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const admin = E2E_ACCOUNTS.admin
const sections = (page: Page) => page.getByRole('navigation', { name: 'AI sections' })
const tabs = (page: Page) => page.getByRole('navigation', { name: 'AI Helper sections' })
const card = (page: Page, feature: AiProviderFeature) => page.getByTestId('ai-provider-' + feature)

async function openProviders(page: Page) {
  await sidebar(page).getByRole('link', { name: /^AI\b/ }).click()
  await sections(page).getByRole('link', { name: 'Providers' }).click()
  await expect(card(page, 'CHAT_TUTOR')).toBeVisible()
}

async function source(page: Page, feature: AiProviderFeature, choice: 'DEFAULT' | 'OFF' | 'CUSTOM') {
  const panel = card(page, feature)
  const radio = panel.getByTestId('ai-provider-source-' + choice)
  await radio.check()
  const put = waitForApi(page, 'PUT', '/admin/ai/providers/' + feature)
  await saveAndWait(panel.getByTestId('ai-provider-save'))
  expect((await resultOf<AdminAiProviders>(put)).features.find((row) => row.feature === feature)).toMatchObject({
    source: choice,
  })
  await expect(radio).toBeChecked()
}

async function reopen(page: Page) {
  const check = page.getByTestId('ai-check-availability')
  await expect(check).toBeEnabled()
  await check.click()
  await expect(page.getByTestId('ai-blocked')).toHaveCount(0)
}

async function openNotice(page: Page, label: string) {
  await page.getByTestId('topbar-notifications').click()
  const row = page.getByTestId('notification-item').filter({ hasText: label })
  await expect(row).toHaveCount(1)
  await row.getByTestId('notification-open').click()
}

function attempts(owner: number, feature: AiProviderFeature) {
  return fixtureSql(
    'SELECT status FROM ai_usage_logs WHERE user_id=' + owner + " AND feature_key='" + feature + "' ORDER BY id",
  )
    .trim()
    .split(/\r?\n/)
}

test('a stopped conversation stays private and a saved answer remains reviewable while Ask is off', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  const staff = otherDevice.page
  const account = await confirmedStudent(page, 'History Reader', 'service-history')
  const owner = userId(account.email)
  const saved = () =>
    fixtureSql(
      'SELECT m.message_text FROM ai_chat_messages m JOIN ai_chat_sessions s ON m.session_id=s.id WHERE s.user_id=' +
        owner +
        ' ORDER BY m.id',
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
  await signIn(staff, admin)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await tabs(page).getByRole('link', { name: 'Ask SparkBot' }).click()
  const input = page.locator('.ai-ask-bar textarea')
  const sent = model.requests.length
  await test.step('Stop after the provider receives the question, then inspect the actual failure in Usage', async () => {
    try {
      await input.fill(model.cancelledQuestion)
      await input.press('Enter')
      await expect.poll(() => model.requests.length).toBe(sent + 1)
      expect(model.requests.at(-1)).toContain(model.cancelledQuestion)
      await page.getByTestId('ai-ask-stop').click()
      await expect(input).toHaveValue(model.cancelledQuestion)
      await expect(page.locator('.ai-message')).toHaveCount(0)
      await expect.poll(() => attempts(owner, 'CHAT_TUTOR')).toEqual(['FAILED'])
    } finally {
      model.lateAnswer.resolve()
    }
    expect(saved()).toEqual([])
    await sidebar(staff).getByRole('link', { name: /^AI\b/ }).click()
    await sections(staff).getByRole('link', { name: 'Usage' }).click()
    await staff.locator('select[id$="-feature"]').selectOption('CHAT_TUTOR')
    await staff.locator('select[id$="-result"]').selectOption('FAILED')
    const failed = staff.locator('.admin-ai-log tbody tr').filter({ hasText: account.name })
    await expect(failed).toHaveCount(1)
    await failed.getByRole('button').click()
    await expect(staff.locator('.admin-ai-log-detail')).toContainText('Stopped before the answer arrived.')
    await expect(staff.locator('.admin-ai-log')).not.toContainText(model.cancelledQuestion)
  })
  const question = 'How do I greet someone before school?'
  await input.fill(question)
  await input.press('Enter')
  await expect(page.locator('.ai-thread .ai-answer')).toHaveText(model.answer)
  await expect.poll(saved).toEqual([question, model.answer])
  const later = 'Can I use it at noon?'
  await input.fill(later)
  await sections(staff).getByRole('link', { name: 'Providers' }).click()
  await source(staff, 'CHAT_TUTOR', 'OFF')
  const stream = waitForApi(page, 'POST', '/ai/chat/stream')
  await input.press('Enter')
  const unavailable = await stream
  expect(unavailable.status()).toBe(200)
  expect(unavailable.headers()['content-type']).toContain('text/event-stream')
  await expect(page.getByTestId('ai-blocked')).toContainText('Ask SparkBot is unavailable')
  await expect(page.locator('.ai-answer.is-problem')).toBeVisible()
  expect(saved()).toEqual([question, model.answer])
  expect(attempts(owner, 'CHAT_TUTOR')).toEqual(['FAILED', 'SUCCESS', 'UNAVAILABLE'])
  await signOut(page, account)
  await signIn(page, account)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await tabs(page).getByRole('link', { name: 'Ask SparkBot' }).click()
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  const open = page.getByTestId('open-chat-history')
  const drawer = page.getByTestId('chat-history')
  const history = waitForApi(page, 'GET', '/ai/chat/history')
  await open.click()
  const past = await resultOf<PageResponse<AiChatTurn>>(history)
  expect(past.items).toHaveLength(1)
  const turn = requireFixture(past.items[0], 'saved question')
  expect(turn).toMatchObject({ question, answer: model.answer, reported: false })
  await drawer.locator('summary').filter({ hasText: question }).click()
  const answer = drawer.locator('details[open] .ai-answer')
  await expect(answer).toHaveText(model.answer)
  const dialog = page.getByTestId('ai-report-dialog')
  await drawer.locator('details[open] button').click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await drawer.getByTestId('clear-chats').click()
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(answer).toHaveText(model.answer)
  expect(saved()).toEqual([question, model.answer])
  const note = 'Please clarify when this greeting applies.'
  await drawer.locator('details[open] button').click()
  await dialog.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await dialog.getByRole('textbox').fill(note)
  const made = waitForApi(page, 'POST', '/ai/reports')
  await page.getByTestId('ai-report-send').click()
  const report = await resultOf<StudentAiResponseReportResponse>(made)
  expect(report).toMatchObject({ status: 'PENDING_REVIEW', promptSnapshot: question, aiResponseSnapshot: model.answer })
  await expect(drawer.locator('.ai-reported')).toBeVisible()
  await drawer.getByTestId('clear-chats').click()
  const cleared = waitForApi(page, 'DELETE', '/ai/chat/history')
  await page.getByTestId('confirm-dialog-confirm').click()
  await resultOf(cleared)
  await expect(drawer).toBeHidden()
  expect(saved()).toEqual([])
  await open.click()
  await expect(drawer).toContainText('No saved answers yet')
  await page.keyboard.press('Escape')
  expect(
    fixtureSql('SELECT student_user_id,item_ref,status FROM ai_response_reports WHERE id=' + report.id).trim(),
  ).toBe([owner, turn.chatMessageId, 'PENDING_REVIEW'].join('\t'))
  await openNotice(staff, account.name)
  const detail = staff.getByTestId('admin-ai-report-detail')
  for (const value of [note, question, model.answer]) await expect(detail).toContainText(value)
  const explanation = 'Use this greeting in the morning, before noon.'
  await detail.getByRole('textbox').fill(explanation)
  const reviewed = waitForApi(staff, 'POST', '/admin/ai/reports/' + report.id + '/review')
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  expect(await resultOf<AdminAiResponseReportResponse>(reviewed)).toMatchObject({
    status: 'RESOLVED',
    reviewerNote: explanation,
  })
  await openNotice(page, 'An admin replied to your AI report')
  await expect(page.getByTestId('ai-my-reports')).toContainText(explanation)
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  expect(model.requests).toHaveLength(sent + 2)
  await sections(staff).getByRole('link', { name: 'Providers' }).click()
  await source(staff, 'CHAT_TUTOR', 'DEFAULT')
  await reopen(page)
  await input.fill(later)
  await input.press('Enter')
  await expect(page.locator('.ai-thread .ai-answer').last()).toHaveText(model.answer)
  await expect.poll(saved).toEqual([later, model.answer])
  expect(attempts(owner, 'CHAT_TUTOR')).toEqual(['FAILED', 'SUCCESS', 'UNAVAILABLE', 'SUCCESS'])
  expect(model.requests).toHaveLength(sent + 3)
  expect(model.requests.at(-1)).not.toContain(question)
  await signOut(page, account)
  await signOut(staff, admin)
})

test('a visitor reply that loses its SMTP connection can be checked, reused and delivered once from another session', async ({
  page,
  otherDevice,
}) => {
  const staff = otherDevice.page
  const email = newStudent('Book Reader', 'waiting-visitor').email
  const question = 'Where can I read the class list before signing up?'
  const answer = 'Open Find classes to see the available classes.'
  await page.goto('/help#contact')
  await page.locator('#help-email').fill(email)
  await page.locator('#help-topic').selectOption('CLASSES')
  await page.locator('#help-message').fill(question)
  const posted = waitForApi(page, 'POST', '/public/support')
  await page.getByTestId('help-send').click()
  const request = await resultOf<SupportRequestCreated>(posted)
  expect(request.email).toBe(email)
  const number = request.number
  await expect(page.getByTestId('help-sent')).toContainText('#' + number)
  // Separate signed-in browser sessions let the observer explicitly refresh its stale ticket.
  for (const session of [staff, page]) {
    await signIn(session, admin)
    await openNotice(session, '#' + number)
    await expect(session.getByTestId('admin-support-detail')).toContainText(question)
  }
  const id = Number(new URL(staff.url()).searchParams.get('request'))
  expect(id).toBeGreaterThan(0)
  expect(new URL(page.url()).searchParams.get('request')).toBe(String(id))
  const path = '/admin/support/' + id
  const status = () =>
    fixtureSql(
      'SELECT request_status,closed_by,closes_at IS NOT NULL,(SELECT GROUP_CONCAT(delivery_status ORDER BY id) FROM support_messages WHERE request_id=r.id),(SELECT COUNT(*) FROM support_messages WHERE request_id=r.id) FROM support_requests r WHERE id=' +
        id,
    ).trim()
  const actions = () =>
    fixtureSql(
      "SELECT action_type FROM audit_logs WHERE target_type='SupportRequest' AND target_id=" + id + ' ORDER BY id',
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
  expect(status()).toBe('OPEN\tNULL\t0\tNULL\t1')
  const detail = page.getByTestId('admin-support-detail')
  const refresh = detail.getByRole('button', { name: 'Refresh delivery status' })
  const input = detail.getByTestId('admin-support-reply')
  const copy = detail.getByRole('button', { name: 'Use this reply again' })
  await staff.getByTestId('admin-support-reply').fill(answer)
  const connection = pauseNextDelivery()
  const attempted = waitForApi(staff, 'POST', path + '/replies')
  await staff.getByTestId('admin-support-send').click()
  const socket = await connection
  try {
    await page.getByTestId('admin-support-refresh').click()
    await expect(detail).toContainText('Waiting for email confirmation.')
    await expect(refresh).toBeEnabled()
    expect(status()).toBe('OPEN\tNULL\t0\tPENDING\t2')
    expect(actions()).toEqual([])
  } finally {
    // The SMTP listener closes the connection before receiving any message data.
    socket.destroy()
  }
  const failed = await resultOf<SupportRequestDetail>(attempted)
  expect(failed.messages.at(-1)).toMatchObject({ body: answer, deliveryStatus: 'UNCONFIRMED' })
  expect(failed.readsInbox).toBe(false)
  await expect(staff.getByTestId('admin-support-detail')).toContainText('Email delivery could not be confirmed.')
  const updated = waitForApi(page, 'GET', path)
  await refresh.click()
  const read = await resultOf<SupportRequestDetail>(updated)
  expect(read.messages).toHaveLength(2)
  expect(read.messages.at(-1)).toMatchObject({ deliveryStatus: 'UNCONFIRMED', body: answer })
  await expect(refresh).toHaveCount(0)
  await expect(detail.getByRole('button', { name: 'Publish in Support' })).toHaveCount(0)
  await copy.click()
  await expect(input).toHaveValue(answer)
  await expect(input).toBeFocused()
  expect(status()).toBe('OPEN\tNULL\t0\tUNCONFIRMED\t2')
  expect(inbox.filter((m) => m.to === email)).toHaveLength(0)
  expect(actions()).toEqual([])
  const sent = waitForApi(page, 'POST', path + '/replies')
  await page.getByTestId('admin-support-send').click()
  const receipt = await resultOf<SupportRequestDetail>(sent)
  expect(receipt.messages).toHaveLength(3)
  expect(receipt.messages.at(-1)).toMatchObject({ body: answer, deliveryStatus: 'ACCEPTED' })
  await expect(detail).toContainText('Email accepted by the mail server.')
  const body = await nextMail(email)
  expect(body).toContain(answer)
  expect(body).toContain('For more help with request #' + number)
  expect(status()).toBe('ANSWERED\tNULL\t1\tUNCONFIRMED,ACCEPTED\t3')
  expect(actions()).toEqual(['SUPPORT_REPLY_SENT'])
  await staff.getByTestId('admin-support-refresh').click()
  await expect(staff.getByTestId('admin-support-detail')).toContainText('Email accepted by the mail server.')
  const closing = waitForApi(staff, 'POST', path + '/solve')
  await staff.getByTestId('admin-support-solve').click()
  expect((await resultOf<SupportRequestDetail>(closing)).request).toMatchObject({
    id,
    status: 'SOLVED',
    closedBy: 'SUPPORT',
  })
  await page.reload()
  await expect(detail).toContainText('Marked as solved by support')
  await expect(copy).toHaveCount(0)
  await signOut(page, admin)
  await signOut(staff, admin)
  const link = localLink(body, 'help')
  expect(link).toBe(E2E_FRONTEND_URL + '/help?request=' + number + '#contact')
  await page.goto(link)
  await expect(page.locator('#help-message')).toHaveValue('About request #' + number + ': ')
  expect(status()).toBe('SOLVED\tSUPPORT\t0\tUNCONFIRMED,ACCEPTED\t3')
  expect(actions()).toEqual(['SUPPORT_REPLY_SENT', 'SUPPORT_REQUEST_SOLVED'])
  expect(inbox.filter((m) => m.to === email)).toHaveLength(0)
})

test('a quiz distinguishes Chinese punctuation and both generators recover from an administrator pause', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const staff = otherDevice.page
  const account = await confirmedStudent(page, 'Question Reader', 'service-punctuation')
  const owner = userId(account.email)
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + account.name, exact: true })
    .click()
  const onRequest = page.getByTestId('hint-mode-on-request')
  await onRequest.click()
  await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
  await signIn(staff, admin)
  await openProviders(staff)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await tabs(page).getByRole('link', { name: 'Quick quiz' }).click()
  const form = page.locator('.ai-maker-form')
  const topic = form.locator('input')
  const make = form.locator('button[type=submit]')
  const quiz = page.getByTestId('ai-quiz-result')
  const callCount = model.requests.length
  await topic.fill('Punctuation')
  await form.locator('select').selectOption('1')
  await source(staff, 'QUIZ_GENERATOR', 'OFF')
  const refused = waitForApi(page, 'POST', '/ai/quiz-generator')
  await make.click()
  expect(await resultOf(refused)).toMatchObject({ status: 'UNAVAILABLE', questions: [] })
  await expect(page.getByTestId('ai-blocked')).toContainText('Quick quiz is unavailable')
  await expect(topic).toHaveValue('Punctuation')
  await expect(make).toBeDisabled()
  await expect(quiz).toHaveCount(0)
  expect(model.requests).toHaveLength(callCount)
  expect(attempts(owner, 'QUIZ_GENERATOR')).toEqual(['UNAVAILABLE'])

  // Serve a model completion at the same protocol boundary as the configured third-party provider.
  // The application still builds the prompt, accepts or rejects the choices and stores its usage.
  const item = {
    questionText: 'Which sentence is a question?',
    questionType: 'MULTIPLE_CHOICE',
    options: ['真的。', '真的？', '谢谢。'],
    correctAnswer: '真的？',
    explanation: 'A question ends with a question mark.',
  }
  const prompts: string[] = []
  const quizProvider = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/language/chat/completions') {
      res.writeHead(404).end()
      return
    }
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (body += chunk))
    req.on('end', () => {
      prompts.push(body)
      const content = JSON.stringify({ title: 'Punctuation', questions: [item] })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
          usage: { total_tokens: 28 },
        }),
      )
    })
  })
  quizProvider.listen(0, '127.0.0.1')
  await once(quizProvider, 'listening')
  try {
    const address = quizProvider.address()
    if (!address || typeof address === 'string') throw new Error('Expected a local quiz service')
    const panel = card(staff, 'QUIZ_GENERATOR')
    await panel.getByTestId('ai-provider-source-CUSTOM').check()
    await panel.getByLabel(/^Provider/).selectOption('openai-compatible')
    await panel.getByLabel(/^API base URL/).fill('http://127.0.0.1:' + address.port + '/language')
    await panel.getByLabel(/^Model/).fill('local-punctuation')
    await panel.getByLabel(/^API key/).fill('quiz-test-only')
    await source(staff, 'QUIZ_GENERATOR', 'CUSTOM')
    await reopen(page)
    await expect(topic).toHaveValue('Punctuation')
    const quizRequest = waitForApi(page, 'POST', '/ai/quiz-generator')
    await make.click()
    expect(await resultOf(quizRequest)).toMatchObject({ status: 'SUCCESS', questions: [item] })
    expect(prompts).toHaveLength(1)
    for (const text of ['local-punctuation', 'Topic: Punctuation', 'Number of questions: 1', 'SELF_PRACTICE'])
      expect(prompts[0]).toContain(text)
    await quiz.getByTestId('ai-quiz-hint-show').click()
    await expect(quiz.getByRole('radio', { name: /真的。/u })).toBeDisabled()
    await expect(quiz.getByRole('radio', { name: /真的？/u })).toBeEnabled()
    await expect(quiz.getByRole('radio', { name: '谢谢。' })).toBeEnabled()
    await quiz.getByText('真的？', { exact: true }).click()
    await quiz.getByRole('button', { name: 'Check answers' }).click()
    await expect(quiz).toContainText('1 of 1 correct. Nice work!')
    await expect(quiz).toContainText(item.explanation)
    expect(attempts(owner, 'QUIZ_GENERATOR')).toEqual(['UNAVAILABLE', 'SUCCESS'])
    expect(
      fixtureSql(
        "SELECT provider_name,model_name,token_count FROM ai_usage_logs WHERE status='SUCCESS' AND feature_key='QUIZ_GENERATOR' AND user_id=" +
          owner,
      ).trim(),
    ).toBe('openai-compatible\tlocal-punctuation\t28')
    await source(staff, 'QUIZ_GENERATOR', 'DEFAULT')
  } finally {
    quizProvider.close()
    quizProvider.closeAllConnections()
  }
  await tabs(page).getByRole('link', { name: 'Story' }).click()
  await topic.fill('Morning tea')
  await source(staff, 'STORY_GENERATOR', 'OFF')
  const storyRefused = waitForApi(page, 'POST', '/ai/story-generator')
  await make.click()
  expect(await resultOf(storyRefused)).toMatchObject({ status: 'UNAVAILABLE', lines: [], comprehensionQuestions: [] })
  await expect(page.getByTestId('ai-blocked')).toContainText('Story is unavailable')
  await expect(topic).toHaveValue('Morning tea')
  await expect(make).toBeDisabled()
  expect(model.requests).toHaveLength(callCount)
  await source(staff, 'STORY_GENERATOR', 'DEFAULT')
  await reopen(page)
  const story = waitForApi(page, 'POST', '/ai/story-generator')
  await make.click()
  expect(await resultOf(story)).toMatchObject({ status: 'SUCCESS', title: '喝茶' })
  const questions = page.locator('.ai-story-check')
  await questions.getByText('Morning', { exact: true }).click()
  await questions.getByText('Tea', { exact: true }).click()
  await questions.getByRole('button', { name: 'Check answers' }).click()
  await expect(questions).toContainText('2 of 2 correct')
  expect(attempts(owner, 'STORY_GENERATOR')).toEqual(['UNAVAILABLE', 'SUCCESS'])
  expect(fixtureSql('SELECT day_count FROM ai_usage_quota_counters WHERE user_id=' + owner).trim()).toBe('2')
  await tabs(page).getByRole('link', { name: 'Quick quiz' }).click()
  await expect(quiz).toContainText('1 of 1 correct')
  await signOut(page, account)
  await signOut(staff, admin)
})

test('Xiaomei keeps an unsent reply and the same plan memory through two separate service pauses', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const staff = otherDevice.page
  const learner = E2E_ACCOUNTS.student
  const owner = userId(learner.email)
  const feature = 'XIAOMEI_CONVERSATION'
  const calls = model.requests.length
  const initial = Number(fixtureSql('SELECT COALESCE(MAX(id),0) FROM ai_usage_logs'))
  const attemptsSince = () =>
    fixtureSql(
      'SELECT status FROM ai_usage_logs WHERE user_id=' +
        owner +
        " AND feature_key='XIAOMEI_CONVERSATION' AND id>" +
        initial +
        ' ORDER BY id',
    )
      .trim()
      .split(/\r?\n/)
  await signIn(staff, admin)
  await openProviders(staff)
  await signIn(page, learner)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  const input = page.locator('.ai-talk-type input')
  const typing = page.getByTestId('ai-talk-type-instead')
  await expect(input.or(typing)).toBeVisible()
  if (await typing.isVisible()) await typing.click()
  await input.fill('你好')
  await source(staff, feature, 'OFF')
  const denied = waitForApi(page, 'POST', '/ai/conversation/reply')
  await input.press('Enter')
  expect(await resultOf<XiaomeiReply>(denied)).toMatchObject({ status: 'UNAVAILABLE', reply: null })
  await expect(page.getByTestId('ai-blocked')).toContainText('Talk with Xiaomei is unavailable')
  await expect(input).toHaveValue('你好')
  await expect(input).toBeDisabled()
  expect(model.requests).toHaveLength(calls)
  expect(attemptsSince()).toEqual(['UNAVAILABLE'])
  await source(staff, feature, 'DEFAULT')
  await reopen(page)
  await expect(input).toHaveValue('你好')
  for (const reply of ['你喝什么？', '好喝吗？']) {
    if (reply === '好喝吗？') await input.fill('我喝茶')
    const used = waitForApi(page, 'GET', '/ai/status')
    await input.press('Enter')
    await expect(page.getByTestId('ai-talk-line')).toHaveText(reply)
    await resultOf(used)
  }
  const end = page.getByTestId('ai-talk-end')
  await expect(end).toBeEnabled()
  await source(staff, feature, 'OFF')
  const paused = waitForApi(page, 'POST', '/ai/conversation/summary')
  await end.click()
  const fallback = await resultOf<XiaomeiSummary>(paused)
  expect(fallback.status).toBe('UNAVAILABLE')
  const note = requireFixture(
    fallback.memory.find((n) => n.planReason),
    'active plan note',
  )
  const summary = page.getByTestId('ai-talk-summary')
  const plan = summary.getByTestId('ai-memory-note').filter({ hasText: '(your plan)' })
  await expect(summary.getByRole('alert')).toBeVisible()
  await expect(summary.locator('.ai-transcript')).toContainText('我喝茶')
  await expect(summary.getByTestId('ai-summary-report')).toHaveCount(0)
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  const path = '/ai/conversation/memory/' + note.id
  const state = () =>
    fixtureSql(
      'SELECT forgotten_at IS NOT NULL, note_text IS NULL, plan_reason FROM xiaomei_memory_notes WHERE student_user_id=' +
        owner +
        ' AND id=' +
        note.id,
    ).trim()
  const stored = ['0', note.text === null ? '1' : '0', note.planReason].join('\t')
  expect(state()).toBe(stored)
  const forgotten = waitForApi(page, 'DELETE', path)
  await plan.getByRole('button').click()
  expect(await resultOf<XiaomeiMemoryNote[]>(forgotten)).not.toContainEqual(note)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.hover()
  await expect(plan).toHaveCount(0)
  expect(state()).toBe(['1', '1', note.planReason].join('\t'))
  const restored = waitForApi(page, 'POST', path + '/restore')
  await undo.click()
  expect(await resultOf<XiaomeiMemoryNote[]>(restored)).toContainEqual(note)
  await expect(plan).toBeVisible()
  expect(state()).toBe(stored)
  expect(model.requests).toHaveLength(calls + 2)
  expect(attemptsSince()).toEqual(['UNAVAILABLE', 'SUCCESS', 'SUCCESS', 'UNAVAILABLE'])
  await source(staff, feature, 'DEFAULT')
  await reopen(page)
  const completed = waitForApi(page, 'POST', '/ai/conversation/summary')
  await summary.getByRole('button', { name: 'Try again' }).click()
  const result = await resultOf<XiaomeiSummary>(completed)
  expect(result.status).toBe('SUCCESS')
  expect(result.memory).toContainEqual(note)
  await expect(summary).toContainText('You used a complete sentence about tea.')
  await expect(summary.locator('.ai-transcript')).toContainText('好喝吗？')
  await expect(plan).toBeVisible()
  await expect(summary.getByTestId('ai-memory-note').filter({ hasText: 'I drink tea.' })).toBeVisible()
  expect(model.requests).toHaveLength(calls + 3)
  expect(attemptsSince()).toEqual(['UNAVAILABLE', 'SUCCESS', 'SUCCESS', 'UNAVAILABLE', 'SUCCESS'])
  await summary.locator('.ai-summary-head button').click()
  await signOut(page, learner)
  await signIn(page, learner)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  const retained = waitForApi(page, 'GET', '/ai/conversation/memory')
  await page.getByTestId('ai-talk-notes').click()
  expect(await resultOf<XiaomeiMemoryNote[]>(retained)).toEqual(result.memory)
  await expect(page.getByTestId('ai-talk-memory')).toContainText('I drink tea.')
  expect(state()).toBe(stored)
  await signOut(page, learner)
  await signOut(staff, admin)
})
