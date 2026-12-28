import type { APIRequestContext, Page } from '@playwright/test'

import type { LessonEditor } from '../src/types/adminClasses'
import type {
  AdminAiProviderTestResult,
  AdminAiResponseReportResponse,
  AdminAiUsageLogResponse,
  AiChatTurn,
  AiHelperStatus,
  PracticeCheck,
  PracticeCheckResult,
  StudentAiResponseReportResponse,
  XiaomeiReply,
} from '../src/types/ai'
import type { PageResponse } from '../src/types/api'
import type { AuditEntry } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_PROVIDER_PORT } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { mailbox, nextLink, startMailbox } from './localMailbox'
import { cafeOrders, firstMilestone, model, planSummary, startProvider, stopProvider } from './localProvider'
import { useLocalSpeech } from './localSpeech'
import { buildPlanPreview, checkMilestone, CLASSMATES_QUIZ, skipUntil } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  CONFLICT,
  createDraftLesson,
  expect,
  failedWith,
  loseNextReply,
  postponeSetup,
  registerStudent,
  requireFixture,
  resetNextRequest,
  resultOf,
  saveAndWait,
  switchLanguage,
  signIn,
  signOut,
  test,
  vary,
} from './support'

const question = 'Which greeting is used in the morning?'
const { answer, requests, failedQuestion, slowQuestion, cancelledQuestion } = model

test.beforeAll(startProvider)
test.afterAll(stopProvider)

async function sendReport(page: Page): Promise<number> {
  const sent = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/ai/reports',
  )
  await page.getByTestId('ai-report-send').click()
  const { id } = await resultOf<StudentAiResponseReportResponse>(sent)
  expect(id).toBeGreaterThan(0)
  await expect(page.getByTestId('ai-report-dialog')).toBeHidden()
  return id
}

test('a failed turn stays out of history and a saved answer can be reviewed after clearing the chat', async ({
  page,
  expectedConsoleErrors,
}) => {
  const note = 'Please include the pronunciation for this phrase.'
  const reply = 'The pronunciation is zǎo shang hǎo.'
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/ask')
  const input = page.locator('.ai-ask-bar textarea')
  await page.locator('.ai-topics button').first().click()
  await expect(input).toBeFocused()
  await expect(input).not.toHaveValue('')
  await input.fill(failedQuestion)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/ai/chat/stream')
  await input.press('Enter')
  await expect(page.locator('.ai-ask-composer [role=alert]')).toBeVisible()
  await expect(input).toHaveValue(failedQuestion)
  expect(requests.some((body) => body.includes(failedQuestion))).toBe(false)
  await input.press('Enter')
  await expect(page.locator('.ai-answer.is-problem')).toBeVisible()
  await expect(input).toHaveValue(failedQuestion)
  await input.fill(question)
  // Chromium need not cache SSE bodies for response.text(). Observe a clone, leaving the live stream to the UI.
  const capture = await page.evaluateHandle(() => {
    const original = globalThis.fetch
    const body: { text?: Promise<string> } = {}
    globalThis.fetch = async (...args) => {
      const response = await original.apply(globalThis, args)
      if (new URL(response.url).pathname.endsWith('/ai/chat/stream')) {
        globalThis.fetch = original
        body.text = response.clone().text()
      }
      return response
    }
    return body
  })
  const stream = page.waitForResponse('**/ai/chat/stream')
  await page.locator('.ai-ask-bar [type=submit]').click()
  await expect(page.locator('.ai-thread .ai-answer').last()).toHaveText(answer)
  const replyStream = await stream
  expect(replyStream.headers()['content-type']).toContain('text/event-stream')
  const raw = await capture.evaluate((body) => body.text)
  await capture.dispose()
  const events = (raw ?? '').split(/\r?\n\r?\n/)
  const deltas = events.filter((event) => /^event: ?delta\r?$/m.test(event))
  expect(deltas.length).toBeGreaterThan(0)
  expect(deltas.map((event) => /^data: ?(.*)$/m.exec(event)?.[1]).join('')).toBe(answer)
  expect(events.filter((event) => /^event: ?complete\r?$/m.test(event))).toHaveLength(1)
  expect(requests.some((body) => body.includes(failedQuestion))).toBeTruthy()
  expect(requests.at(-1)).toContain(question)
  expect(requests.at(-1)).not.toContain(failedQuestion)
  await page.reload()
  await page.getByTestId('open-chat-history').click()
  const history = page.getByTestId('chat-history')
  await history.locator('summary').filter({ hasText: question }).click()
  await expect(history).not.toContainText(failedQuestion)
  await expect(history.locator('.ai-answer').filter({ hasText: answer })).toBeVisible()
  await history.locator('details[open] button').click()
  await page.getByTestId('ai-report-dialog').getByRole('textbox').fill(note)
  await page.getByTestId('ai-report-send').click()
  await expect(history.locator('.ai-reported')).toBeVisible()
  await history.getByTestId('clear-chats').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(history).toBeHidden()
  await page.reload()
  await page.getByTestId('open-chat-history').click()
  await expect(history).toContainText('No saved answers yet')
  await page.keyboard.press('Escape')
  await signOut(page, E2E_ACCOUNTS.student)

  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
  const detail = page.getByTestId('admin-ai-report-detail')
  for (const text of [question, answer, note]) await expect(detail).toContainText(text)
  await detail.getByRole('textbox').fill(reply)
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(detail).toContainText(reply)
  await expect(detail.getByRole('textbox')).toHaveCount(0)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'An admin replied to your AI report' })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL(/\/student\/ai\/ask\?report=\d+$/)
  const reports = page.getByTestId('ai-my-reports')
  await expect(reports).toContainText(reply)
  await expect(reports).toContainText(question)
})

test('generated practice and story questions can be answered through the learner interface', async ({ page }) => {
  const spoken = await useLocalSpeech(page)
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/quiz')
  const form = page.locator('.ai-maker-form')
  await form.locator('input').fill('Greetings')
  await form.locator('select').selectOption('1')
  await form.locator('button[type=submit]').click()
  const quiz = page.getByTestId('ai-quiz-result')
  await quiz.getByText('你好', { exact: true }).click()
  await quiz.getByRole('button', { name: 'Check answers' }).click()
  await expect(quiz).toContainText('1 of 1 correct')
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
  await form.locator('input').fill('A morning drink')
  await form.locator('button[type=submit]').click()
  await expect(page.locator('.ai-story-line')).toHaveCount(4)
  await expect(page.locator('.ai-key-word')).toHaveCount(4)
  const show = page.locator('.ai-story-show').getByRole('checkbox', { name: 'Translation' })
  await show.uncheck()
  const lines = page.locator('.ai-story-lines')
  await expect(lines).not.toContainText('I drink tea.')
  await show.check()
  await expect(lines).toContainText('I drink tea.')
  const pinyin = page.locator('.ai-story-show input').first()
  await pinyin.uncheck()
  await expect(lines).not.toContainText('Wǒ hē chá.')
  await pinyin.check()
  await expect(lines).toContainText('Wǒ hē chá.')
  await page.locator('.ai-story-read').click()
  await expect.poll(() => spoken.at(-1)).toBe('早上好！')
  await page.locator('.ai-story-read').click()
  await page.locator('.ai-key-word').nth(1).click()
  await expect.poll(() => spoken.at(-1)).toBe('茶')
  await page.locator('button.ai-result-report').click()
  await page.getByTestId('ai-report-dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('ai-report-dialog')).toBeHidden()
  const questions = page.locator('.ai-story-check')
  const check = questions.getByRole('button', { name: 'Check answers' })
  await questions.getByText('Morning', { exact: true }).click()
  await expect(check).toBeDisabled()
  await questions.getByText('Tea', { exact: true }).click()
  await check.click()
  await expect(questions).toContainText('2 of 2 correct')
})

test('a browser without speech recognition can complete a conversation and start again', async ({
  page,
  expectedConsoleErrors,
}) => {
  const spoken = await useLocalSpeech(page)
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/talk')
  const input = page.locator('.ai-talk-type input')
  const end = page.getByTestId('ai-talk-end')
  const voice = page.locator('.ai-talk-voice button')
  await voice.first().click()
  await expect(voice.first()).toHaveAttribute('aria-pressed', 'false')
  await voice.last().click()
  await expect(voice.last()).toHaveAttribute('aria-pressed', 'true')
  await input.fill('你好')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  await expect(end).toBeDisabled()
  // Leaving now would end the chat without a summary.
  const leave = page.getByTestId('confirm-dialog')
  await page.locator('.sidebar-nav').getByRole('link', { name: 'Home' }).click()
  await expect(leave).toContainText('Leave your chat with Xiaomei?')
  await leave.getByRole('button', { name: 'Keep talking' }).click()
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  const tools = page.locator('.ai-talk-tools')
  await tools.getByRole('button').first().click()
  await expect.poll(() => spoken.at(-1)).toBe('你喝什么？')
  for (const [index, text] of ['Nǐ hē shénme?', 'What do you drink?'].entries()) {
    const toggle = tools.locator('button[aria-expanded]').nth(index)
    if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click()
    await expect(page.locator('.ai-talk-script')).not.toContainText(text)
    await toggle.click()
    await expect(page.locator('.ai-talk-script')).toContainText(text)
  }
  await tools.getByRole('button', { name: /Report/ }).click()
  await page.getByTestId('ai-report-dialog').getByRole('button', { name: 'Cancel' }).click()
  await input.fill('我喝茶')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('好喝吗？')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/ai/conversation/summary*')
  await end.click()
  const summary = page.getByTestId('ai-talk-summary')
  await summary.getByRole('button', { name: 'Try again' }).click()
  await expect(summary).toContainText('You used a complete sentence about tea.')
  await summary.locator('.ai-expression-listen').first().click()
  await expect.poll(() => spoken.at(-1)).toBe('你喝什么？')
  const note = summary.getByTestId('ai-memory-note').filter({ hasText: 'I drink tea.' })
  await note.getByRole('button').click()
  await expect(note).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(note).toHaveCount(1)
  await page.getByTestId('ai-summary-report').click()
  await page.getByTestId('ai-report-dialog').getByRole('button', { name: 'Cancel' }).click()
  await summary.locator('.ai-summary-head button').click()
  await expect(input).toHaveValue('')
  await expect(end).toBeDisabled()
})

test('a handwriting check is stored once and its score survives delete and restore', async ({ page, request }) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const checks = API_BASE_URL + '/ai/practice-checks'
  await page.goto('/help')
  const file = { name: 'sample.png', mimeType: 'image/png', buffer: await page.locator('h1').screenshot() }
  const params = { operationId: crypto.randomUUID() }
  const submit = () =>
    resultOf<PracticeCheckResult>(
      request.post(checks, { headers, params, multipart: { type: 'HANDWRITING', targetText: '好', file } }),
    )
  const check = requireFixture((await submit()).check, 'handwriting result')
  expect(check.score).toBe(88)
  expect((await submit()).check?.id).toBe(check.id)
  const list = async () => (await resultOf<PageResponse<PracticeCheck>>(request.get(checks, { headers }))).items
  const saved = expect.objectContaining({ id: check.id, score: 88 })
  expect(await list()).toContainEqual(saved)
  const url = checks + '/' + check.id
  expect((await request.delete(url, { headers })).status()).toBe(200)
  expect(await list()).not.toContainEqual(saved)
  expect(await resultOf(request.post(url + '/restore', { headers }))).toEqual(saved)
  expect(await list()).toContainEqual(saved)
})

async function quizDraftAdmin(request: APIRequestContext) {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin'
  const get = <T>(path: string) => resultOf<T>(request.get(base + path, { headers }))
  return { get, headers }
}

async function generateDraftWithLostReceipt(page: Page, path: string, expectedConsoleErrors: RegExp[]) {
  await page.getByTestId('quiz-draft-topic').fill('Greetings')
  await page.getByTestId('quiz-draft-count').fill('1')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await loseNextReply(page, '**' + path + '/quizzes/*/questions*')
  await page.getByTestId('quiz-draft-generate').click()
}

test('an admin can test the local provider and review a generated quiz question before keeping it', async ({
  request,
  page,
  expectedConsoleErrors,
}) => {
  const { get, headers } = await quizDraftAdmin(request)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/providers')
  const provider = page.getByTestId('ai-provider-CHAT_TUTOR')
  const probe = page.waitForResponse((r) => r.url().endsWith('/admin/ai/providers/CHAT_TUTOR/test'))
  await provider.getByTestId('ai-provider-test').click()
  expect((await resultOf<AdminAiProviderTestResult>(probe)).ok).toBe(true)
  await expect(provider.getByTestId('ai-provider-test-result')).toBeVisible()
  const reports = await get<PageResponse<AdminAiResponseReportResponse>>('/ai/reports')
  const report = requireFixture(reports.items[0], 'AI report')
  expect((await get<AdminAiResponseReportResponse>('/ai/reports/' + report.id)).id).toBe(report.id)
  const logs = await get<PageResponse<AuditEntry>>('/audit-logs')
  const log = requireFixture(logs.items[0], 'audit entry')
  expect((await get<AuditEntry>('/audit-logs/' + log.id)).id).toBe(log.id)
  const { path, editor } = await createDraftLesson(request, headers, {
    categoryId: 1,
    title: 'Greetings workshop',
    description: 'First conversations',
    unit: 'Greetings',
    lesson: 'Saying hello',
  })
  expect(await get('/ai/quiz-draft/availability')).toMatchObject({ available: true })
  await page.goto(editor + '/quiz')
  await generateDraftWithLostReceipt(page, path, expectedConsoleErrors)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('ai-draft-tag')).toBeVisible()
  const quiz = requireFixture((await get<LessonEditor>(path)).quiz, 'generated quiz')
  expect(quiz.questions).toHaveLength(1)
  expect(quiz.questions[0]).toMatchObject({ aiDraft: true, text: 'Which word means hello?' })
  await expect(page.getByTestId('quiz-question').locator('.tag.is-strong')).toContainText('你好')
  await page.getByTestId('keep-question').click()
  await expect(page.getByTestId('ai-draft-tag')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('quiz-question')).toHaveCount(1)
  expect((await get<LessonEditor>(path)).quiz?.questions[0]?.aiDraft).toBe(false)
})

test('at the text limit a learner can switch to Talk without starting a call or sending a request', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/account')
  // Simulate a configured deployment and an exhausted quota. Do not contact a video service.
  await vary(page, 'public/platform-settings', { liveVideoDeploymentId: 'local-preview' })
  await vary<AiHelperStatus>(page, 'ai/status', ({ dailyLimit }) => ({ usedToday: dailyLimit }))
  const count = requests.length
  await page.goto('/student/ai/ask')
  await page.getByTestId('quota-live-call').click()
  await expect(page).toHaveURL('/student/ai/talk')
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  await expect(page.locator('.ai-talk-live, iframe')).toHaveCount(0)
  expect(requests).toHaveLength(count)
})

test('a learner can stop a pending question, report a later reply once and see a dismissal after a lost receipt', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Report Recovery', 'chat-receipt')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/api/v1/ai/reports?*')
  await page.goto('/student/ai/ask')
  const reports = page.getByTestId('ai-my-reports')
  await reports.getByRole('button', { name: 'Try again' }).click()
  await expect(reports.locator('.state-panel.is-error')).toHaveCount(0)
  const input = page.locator('.ai-ask-bar textarea')
  await page.getByTestId('ai-responsible-link').click()
  const guidance = page.getByTestId('ai-responsible-drawer')
  await expect(guidance.locator('h3').first()).toBeVisible()
  await guidance.locator('.overlay-header button').click()
  await expect(guidance).toBeHidden()
  const cancel = page.getByTestId('ai-ask-stop')
  const pending = Promise.withResolvers<void>()
  const initial = requests.length
  await page.route(
    '**/api/v1/ai/chat/stream*',
    async (route) => {
      await pending.promise
      await route.abort('aborted')
    },
    { times: 1 },
  )
  try {
    await input.fill('Cancelled request')
    await Promise.all([page.waitForRequest('**/api/v1/ai/chat/stream*'), input.press('Enter')])
    await cancel.click()
    await expect(cancel).toBeHidden()
    await expect(input).toBeEnabled()
  } finally {
    pending.resolve()
  }
  expect(requests).toHaveLength(initial)
  await expect(input).toHaveValue('Cancelled request')
  await expect(page.locator('.ai-message')).toHaveCount(0)
  const reset = page.getByRole('button', { name: 'New chat', exact: true })
  const sample = page.locator('.ai-thread-empty button').first()
  const prompt = await sample.innerText()
  await sample.click()
  await expect(page.locator('.ai-thread .ai-answer')).toHaveText(answer)
  const report = page.locator('.ai-message-actions button')
  await report.click()
  const dialog = page.getByTestId('ai-report-dialog')
  await dialog.locator('select').selectOption('UNCLEAR_EXPLANATION')
  const note = 'Please explain this response in shorter sentences.'
  await dialog.getByRole('textbox').fill(note)
  const ids: number[] = []
  await page.route('**/api/v1/ai/reports?*', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch()
    ids.push((await resultOf<StudentAiResponseReportResponse>(response)).id)
    if (ids.length === 1) await route.abort('connectionreset')
    else await route.fulfill({ response })
  })
  const send = page.getByTestId('ai-report-send')
  await send.click()
  await expect(page.getByTestId('ai-report-error')).toBeVisible()
  await expect(dialog.getByRole('textbox')).toHaveValue(note)
  await send.click()
  await expect(page.locator('.ai-thread .ai-reported')).toBeVisible()
  expect(ids).toEqual([expect.any(Number), ids[0]])
  await expect(reports.locator('.ai-report-item')).toHaveCount(1)
  await reset.click()
  await expect(page.locator('.ai-thread-empty')).toBeVisible()
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai?report=' + ids[0])
  const detail = page.getByTestId('admin-ai-report-detail')
  for (const text of [prompt, answer, note]) await expect(detail).toContainText(text)
  const explanation = 'No action required after reviewing the saved question.'
  await detail.getByRole('textbox').fill(explanation)
  await detail.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(detail).toContainText(explanation)
  await expect(detail.getByRole('textbox')).toHaveCount(0)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'An admin replied to your AI report' })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL('/student/ai/ask?report=' + ids[0])
  await expect(reports).toContainText(explanation)
  await page.reload()
  await expect(reports.locator('.ai-report-item')).toHaveCount(1)
  await expect(reports).toContainText(explanation)
})

test('the lesson-linked handwriting score can be reported from history and restored after removal', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/1/lessons/1')
  const phrase = page.locator('.key-phrase-chinese').first()
  const target = await phrase.innerText()
  const photo = { name: 'practice.png', mimeType: 'image/png', buffer: await phrase.screenshot() }
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/ai/practice-checks/lessons')
  await resetNextRequest(page, '**/ai/practice-checks?*')
  await page.goto('/student/ai/voice')
  const form = page.locator('.ai-check-form')
  const checks = page.locator('.ai-checks')
  await checks.getByRole('button', { name: 'Try again' }).click()
  await form.locator('.ai-check-row [role=alert] button').click()
  await form.locator('select').selectOption('1')
  await form.getByRole('button', { name: 'Handwriting' }).click()
  await form.locator('input.cjk-text').fill(target)
  const input = form.locator('input[type=file]')
  await input.setInputFiles(photo)
  await form.locator('.file-field-row > button').click()
  await expect(input).toHaveValue('')
  await expect(form.locator('button[type=submit]')).toBeDisabled()
  await input.setInputFiles(photo)
  await form.locator('button[type=submit]').click()
  const result = page.getByTestId('ai-check-result')
  await expect(result).toContainText('Check the proportions')
  await result.getByRole('button', { name: /Report/ }).click()
  await page.getByTestId('ai-report-dialog').getByRole('button', { name: 'Cancel' }).click()
  await result.getByRole('button', { name: 'Try again' }).click()
  const item = checks.locator('.ai-check-item').filter({ hasText: target })
  await expect(item).toHaveCount(1)
  await item.getByRole('button').click()
  const detail = page.locator('[role=dialog]').filter({ has: page.locator('.ai-check-detail') })
  await expect(detail).toContainText('Meeting Classmates')
  await detail.locator('.overlay-footer button.btn-secondary').click()
  await expect(detail).toHaveCount(0)
  await item.getByRole('button').click()
  // Model an upstream rejection before deletion. The subsequent report, delete and undo all use the real API.
  const deny = Promise.withResolvers<void>()
  expectedConsoleErrors.push(failedWith(422))
  await page.route(
    /\/ai\/practice-checks\/\d+$/,
    async (route) => {
      await deny.promise
      await route.fulfill({ status: 422, json: { message: 'The request was rejected.' } })
    },
    { times: 1 },
  )
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  try {
    await expect(detail.locator('.ai-check-report')).toBeDisabled()
  } finally {
    deny.resolve()
  }
  await expect(detail.locator('.overlay-footer [role=alert]')).toBeVisible()
  await expect(item).toHaveCount(1)
  await detail.locator('.ai-check-report').click()
  const dialog = page.getByTestId('ai-report-dialog')
  await dialog.getByRole('textbox').fill('Can you explain this handwriting score?')
  await page.getByTestId('ai-report-send').click()
  await expect(detail.locator('.ai-reported')).toBeVisible()
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  await expect(item).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(item).toContainText('88')
  await page.reload()
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('88')
})

test('a synthetic voice turn can be cancelled and a failed recognition retried without sending unintended text', async ({
  page,
}) => {
  await useLocalSpeech(page, 'turns')
  const sent: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/ai/conversation')) sent.push(req.postData() ?? '')
  })
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/talk')
  const mic = page.getByTestId('ai-talk-mic')
  await mic.click()
  await page.getByTestId('confirm-dialog-confirm').click()
  const dock = page.locator('.ai-talk-voice-dock')
  await dock.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('ai-talk-listening')).toHaveCount(0)
  await page.getByTestId('ai-talk-type-instead').click()
  await expect(page.locator('.ai-talk-type input')).toBeFocused()
  await page.locator('.ai-talk-hint-action').click()
  await expect(page.locator('.ai-talk-type input')).toBeVisible()
  expect(sent).toHaveLength(0)
  await page.locator('.ai-talk-hint-action').click()
  await dock.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('你好')
  expect(sent[0]).not.toContain('取消')
})

test('discarding the pending quiz batch reconciles a draft question already saved before the receipt was lost', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  const { get, headers } = await quizDraftAdmin(request)
  const { path, editor } = await createDraftLesson(request, headers, {
    categoryId: 1,
    title: 'Recovering a quiz draft',
    description: 'Check the saved quiz questions',
    unit: 'Greeting people',
    lesson: 'Hello at school',
  })
  await signIn(page, E2E_ACCOUNTS.admin, editor + '/quiz')
  await generateDraftWithLostReceipt(page, path, expectedConsoleErrors)
  const discard = page.getByRole('button', { name: 'Discard remaining draft' })
  await expect(discard).toBeVisible()
  const persisted = async () => requireFixture((await get<LessonEditor>(path)).quiz, 'generated quiz').questions
  const actual = await persisted()
  expect(actual).toHaveLength(1)
  const draft = requireFixture(actual[0], 'saved draft question')
  expect(draft.aiDraft).toBe(true)
  await resetNextRequest(page, '**/api/v1/admin' + path)
  await discard.click()
  await expect(page.getByRole('alert')).toContainText('Your draft is still here.')
  await expect(page.getByRole('button', { name: 'Retry saving' })).toBeEnabled()
  await discard.click()
  await expect(discard).toBeHidden()
  await expect(page.getByTestId('quiz-question')).toHaveCount(1)
  await expect(page.getByTestId('quiz-question')).toContainText(draft.text)
  await expect(page.getByTestId('ai-draft-tag')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('quiz-question')).toHaveCount(1)
  expect(await persisted()).toEqual(actual)
})

test('cancelling a report on the AI-assisted plan preserves the learner plan', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/progress/plan')
  const report = page.getByTestId('plan-report')
  await report.click()
  const form = page.getByTestId('ai-report-dialog')
  const reason = form.getByRole('combobox')
  await expect(reason).toHaveValue('DOES_NOT_MATCH_INPUT')
  for (const category of ['INCORRECT_CONTENT', 'UNCLEAR_EXPLANATION', 'INAPPROPRIATE_CONTENT', 'OTHER']) {
    await reason.selectOption(category)
    await expect(reason).toHaveValue(category)
  }
  await form.getByRole('textbox').fill('Keep this plan, no report needed.')
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(form).toBeHidden()
  await page.reload()
  await expect(report).toBeEnabled()
  await expect(page.getByTestId('plan-reported')).toHaveCount(0)
  await report.click()
  await expect(reason).toHaveValue('DOES_NOT_MATCH_INPUT')
  await expect(form.getByRole('textbox')).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()
})

test('reading earlier turns pauses following and Latest message returns to the end before clearing history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  // Four consecutive replies need an independent quota, even when all provider cases run within a minute.
  await registerStudent(page, 'Thread Reader', 'thread-reader')
  await page.goto('/student/ai/ask')
  const thread = page.locator('.ai-thread')
  const input = page.locator('.ai-ask-bar textarea')
  for (let i = 1; i <= 4; i++) {
    await input.fill(question + ' Please include Mandarin example ' + i + ' with 早上好 and the matching pinyin.')
    await input.press('Enter')
    await expect(thread.locator('.ai-answer').filter({ hasText: answer })).toHaveCount(i)
  }
  await expect.poll(() => thread.evaluate((el) => el.scrollTop)).toBeGreaterThan(4)
  await thread.press('Control+Home')
  const latest = page.getByRole('button', { name: 'Latest message' })
  await latest.click()
  await expect(latest).toBeHidden()
  await expect
    .poll(() => thread.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(4)
  await page.getByTestId('open-chat-history').click()
  await page.getByTestId('clear-chats').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('chat-history')).toBeHidden()
  await page.reload()
  await page.getByTestId('open-chat-history').click()
  await expect(page.getByTestId('chat-history')).toContainText('No saved answers yet')
})

test('an answer stopped after it reached the model is not saved, and the next question is answered', async ({
  page,
  request,
}) => {
  const learner = await registerStudent(page, 'Stopped Question', 'chat-stop')
  await page.goto('/student/ai/ask')
  const input = page.locator('.ai-ask-bar textarea')
  const sent = requests.length
  try {
    await input.fill(cancelledQuestion)
    await input.press('Enter')
    await expect.poll(() => requests.length).toBe(sent + 1)
    expect(requests.at(-1)).toContain(cancelledQuestion)
    await page.getByTestId('ai-ask-stop').click()
    await expect(input).toHaveValue(cancelledQuestion)
    await expect(page.locator('.ai-message')).toHaveCount(0)

    // The browser can show the composer again before the server detects the closed stream.
    const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
    const log = API_BASE_URL + '/admin/ai/usage-logs?featureType=CHAT_TUTOR&status=FAILED'
    await expect
      .poll(async () => (await resultOf<PageResponse<AdminAiUsageLogResponse>>(request.get(log, { headers }))).items)
      .toContainEqual(
        expect.objectContaining({ userName: learner.name, errorSummary: 'Stopped before the answer arrived.' }),
      )
  } finally {
    model.lateAnswer.resolve()
  }

  await input.fill(question)
  await input.press('Enter')
  await expect(page.locator('.ai-thread .ai-answer')).toHaveText(answer)
  expect(requests).toHaveLength(sent + 2)
  const headers = await apiAuthHeaders(request, learner)
  const { items } = await resultOf<PageResponse<AiChatTurn>>(
    request.get(`${API_BASE_URL}/ai/chat/history`, { headers }),
  )
  expect(items.map((item) => item.question)).toEqual([question])
})

test('a report pushed off the first page still opens from its link and the decision reaches the right learner', async ({
  page,
}) => {
  test.setTimeout(150_000)
  // Keep the first report pending while other learners fill the ten places on the first page.
  const students = []
  const ids: number[] = []
  const input = page.locator('.ai-ask-bar textarea')
  for (const [index, count] of [4, 4, 3].entries()) {
    const learner = await registerStudent(page, 'Report Learner ' + (index + 1), 'report-pages-' + index)
    students.push(learner)
    await page.goto('/student/ai/ask')
    for (let turn = 1; turn <= count; turn++) {
      const sequence = ids.length + 1
      await input.fill(question + ' Please give example ' + sequence + '.')
      await input.press('Enter')
      await expect(page.locator('.ai-thread .ai-answer').filter({ hasText: answer })).toHaveCount(turn)
      await page.locator('.ai-message-actions button').click()
      await page
        .getByTestId('ai-report-dialog')
        .getByRole('textbox')
        .fill('Please review example ' + sequence + '.')
      ids.push(await sendReport(page))
      await expect(page.locator('.ai-thread .ai-reported')).toHaveCount(turn)
    }
    await signOut(page, learner)
  }
  expect(new Set(ids).size).toBe(11)
  const id = requireFixture(ids[0], 'first submitted report')
  const owner = requireFixture(students[0], 'first reporter')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
  const first = page.getByTestId('admin-ai-report-' + id)
  const pager = page.getByRole('navigation', { name: 'Reports' })
  const detail = page.getByTestId('admin-ai-report-detail')
  await pager.getByRole('button', { name: 'Next' }).click()
  await first.click()
  await expect(detail).toContainText('Please review example 1.')
  await expect(page).toHaveURL((url) => url.searchParams.get('report') === String(id))
  const link = new URL(page.url())
  link.searchParams.delete('page')
  expect(link.searchParams.get('report')).toBe(String(id))
  await pager.getByRole('button', { name: 'Previous' }).click()
  await expect(first).toHaveCount(0)
  await expect(detail).toContainText('Please review example 11.')
  await expect(page).toHaveURL((url) => url.searchParams.get('report') === String(ids.at(-1)))
  // Open the saved link from another document. A late response from pagination belongs to the old queue.
  await page.goto('/admin/dashboard')
  await expect(page.getByTestId('admin-home-queue-support')).toBeVisible()
  const loaded = page.waitForResponse((r) => r.url().endsWith('/admin/ai/reports/' + id))
  await page.goto(link.href)
  expect((await resultOf<AdminAiResponseReportResponse>(loaded)).id).toBe(id)
  await expect(first).toHaveCount(0)
  await expect(detail).toContainText(owner.email)
  await expect(detail).toContainText('Please review example 1.')
  const response = 'The first example was reviewed by support.'
  await detail.getByRole('textbox').fill(response)
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(detail).toContainText(response)
  await page.reload()
  await expect(detail).toContainText(response)
  await expect(detail.getByRole('textbox')).toHaveCount(0)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, owner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'An admin replied to your AI report' })
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL('/student/ai/ask?report=' + id)
  await expect(page.getByTestId('ai-my-reports')).toContainText(response)
})

/** Replace only the video embed with a local one that reports `events` when a call starts. */
async function stubLiveCalls(page: Page, events: string[]): Promise<void> {
  await page.addInitScript((list) => Object.assign(globalThis, { liveCallEvents: list }), events)
  await page.route(/\/assets\/dist-[\w-]+\.js$/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: "customElements.define('tavus-embed',class extends HTMLElement {connectedCallback(){queueMicrotask(()=>this.dispatchEvent(new Event('tavus:ready')))} async startConversation(){for(const name of window.liveCallEvents)this.dispatchEvent(new Event('tavus:'+name))} endConversation(){} })",
    }),
  )
}

test('a live call that is refused, or has no microphone, says so and opens typing, and one ended at the other end is announced', async ({
  page,
}) => {
  // What the real embed reports when Tavus answers a start with 402, 423, 429 or 503.
  await vary(page, 'public/platform-settings', { liveVideoDeploymentId: 'local-preview' })
  await stubLiveCalls(page, ['conversation-ended'])
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/talk')
  const reply = page.getByRole('textbox', { name: 'Your reply in Chinese' })
  const callAgain = page.getByRole('button', { name: 'Try the microphone again' })
  const alert = page.locator('.ai-talk').getByRole('alert')
  await page.getByTestId('ai-talk-mic').click()
  await expect(alert).toHaveText('Couldn’t connect to Xiaomei’s live call.')
  await expect(page.locator('tavus-embed')).toHaveCount(0)
  await expect(reply).toBeFocused()

  // With the microphone blocked for the site the embed reports nothing at all.
  await page.context().grantPermissions([], { origin: new URL(page.url()).origin })
  await page.evaluate(() => Object.assign(globalThis, { liveCallEvents: [] }))
  await callAgain.click()
  await expect(alert).toContainText('Microphone blocked or not found.')
  await expect(reply).toBeFocused()

  await page.evaluate(() => Object.assign(globalThis, { liveCallEvents: ['conversation-started'] }))
  await callAgain.click()
  await expect(page.locator('.ai-talk-live-controls [role=status]')).toHaveText('Live with Xiaomei')
  await expect(alert).toHaveCount(0)
  await page.locator('tavus-embed').evaluate((embed) => embed.dispatchEvent(new Event('tavus:conversation-ended')))
  await expect(page.getByTestId('toast')).toContainText('The live call has ended. Your conversation is kept.')
  await expect(page.locator('tavus-embed')).toHaveCount(0)
})

test('a local video embed can hang up and restore keyboard focus without contacting the video provider', async ({
  page,
}) => {
  // Activate the local deployment through the admin UI so the server records the learner's first line.
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/providers')
  const video = page.getByTestId('ai-provider-LIVE_VIDEO')
  await video.getByTestId('ai-provider-source-CUSTOM').check()
  const deployment = video.getByLabel(/^Tavus deployment ID/)
  const id = 'demo-call-' + Date.now()
  await deployment.fill(id)
  await video.getByTestId('ai-provider-save').click()
  await expect(video.getByTestId('ai-provider-source-CUSTOM')).toBeEnabled()
  await page.reload()
  await expect(deployment).toHaveValue(id)
  await signOut(page, E2E_ACCOUNTS.admin)
  const calls = () =>
    Number(
      fixtureSql(`SELECT COUNT(*) FROM ai_usage_logs
    WHERE provider_name='tavus' AND status='SUCCESS' AND feature_key='XIAOMEI_CONVERSATION'`),
    )
  const before = calls()
  await stubLiveCalls(page, ['conversation-started'])
  const remote: string[] = []
  await page.route('https://**/*', (route) => {
    remote.push(new URL(route.request().url()).hostname)
    return route.fulfill({ status: 204 })
  })
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/talk')
  const mic = page.getByTestId('ai-talk-mic')
  await mic.click()
  const hangup = page.getByRole('button', { name: 'Hang up' })
  await expect(hangup).toBeFocused()
  await expect(page.locator('tavus-embed')).toHaveAttribute('deployment-id', id)
  await expect(page.locator('.ai-talk-live-controls [role=status]')).toHaveText('Live with Xiaomei')
  // The first thing the learner says is what counts as this week's talk; a second line sends nothing more.
  expect(calls()).toBe(before)
  const recorded: number[] = []
  page.on('response', (response) => {
    if (response.url().includes('/ai/conversation/live-call')) recorded.push(response.status())
  })
  for (const speech of ['我想喝茶。', '谢谢！']) {
    await page.locator('tavus-embed').evaluate((embed, said) => {
      const detail = { event_type: 'conversation.utterance', properties: { role: 'user', speech: said } }
      embed.dispatchEvent(new CustomEvent('tavus:protocol-message', { detail }))
    }, speech)
    await expect(page.getByText(speech)).toBeVisible()
  }
  await expect.poll(() => recorded).toEqual([200])
  await hangup.click()
  await expect(page.locator('.ai-talk-live,tavus-embed,iframe')).toHaveCount(0)
  expect(remote.filter((host) => host.includes('tavus'))).toEqual([])
  await expect(mic).toBeFocused()
  expect(calls()).toBe(before + 1)
  await page.getByTestId('topbar-account').click()
  await page.getByRole('button', { name: 'Keep talking' }).click()
  await expect(mic).toBeVisible()
  await page.getByTestId('topbar-account').click()
  await page.getByRole('button', { name: 'Leave chat' }).click()
  await expect(page).toHaveURL('/student/account')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/')
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/usage')
  await page.locator('select[id$="-feature"]').selectOption('XIAOMEI_CONVERSATION')
  await expect(page.locator('.admin-ai-log tbody tr').first()).toContainText(E2E_ACCOUNTS.student.name)
  await page.goto('/admin/ai/providers')
  await video.getByTestId('ai-provider-source-DEFAULT').check()
  await video.getByTestId('ai-provider-save').click()
  await expect(video.getByTestId('ai-provider-source-DEFAULT')).toBeEnabled()
  await page.reload()
  await expect(video.getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
})

if (process.env.E2E_LOCAL_AI === '1' && process.env.E2E_LOCAL_MAIL === '1') {
  test('one verified learner moves from a class mistake to an AI review and closes the same account', async ({
    page,
  }) => {
    await startMailbox()
    try {
      const learner = await registerStudent(page, 'Mei Testing', 'class-review')
      const link = await nextLink(learner.email, 'confirm-email')
      await postponeSetup(page)
      await page.goto(link)
      await expect(page.getByTestId('confirm-email-done')).toContainText(learner.email)
      await page.locator('.confirm-email a[href="/student/home"]').click()
      await expect(page).toHaveURL('/student/home')
      await page.goto('/student/classes/find')
      await page.getByRole('link', { name: 'View class Mandarin for Campus Life' }).click()
      await page.getByTestId('join-class').click()
      await expect(page).toHaveURL('/student/classes')
      await page.getByRole('link', { name: 'Open class: Mandarin for Campus Life' }).click()
      await page.getByRole('link', { name: 'Meeting Classmates Not started', exact: true }).click()
      await page.getByTestId('quiz-start').click()
      // Miss only the first question. The original answer and the later correction must both remain accessible.
      async function answerQuiz(first: 'correct' | 'wrong', score: number) {
        for (const [index, answer] of CLASSMATES_QUIZ.entries()) {
          await expect(page.getByTestId('quiz-position')).toHaveText('Question ' + (index + 1) + ' of 5')
          await page.getByRole('radio', { name: index === 0 ? answer[first] : answer.correct }).click()
          if (index < CLASSMATES_QUIZ.length - 1) await page.getByTestId('quiz-next').click()
        }
        await page.getByTestId('quiz-submit').click()
        await expect(page.getByTestId('quiz-result')).toContainText(score + '%')
        await expect(page).toHaveURL(/\/quiz\/\d+\?attempt=\d+$/)
      }
      await answerQuiz('wrong', 80)
      const original = page.url()
      const ask = page.locator('.quiz-review-ask')
      const href = requireFixture(await ask.getAttribute('href'), 'review destination')
      const prompt = requireFixture(new URL(href, original).searchParams.get('q'), 'question for chat')
      const before = requests.length
      await ask.click()
      const input = page.locator('.ai-ask-bar textarea')
      await expect(input).toHaveValue(prompt)
      expect(requests).toHaveLength(before)
      await input.press('Enter')
      await expect(page.locator('.ai-thread .ai-answer')).toHaveText(answer)
      expect(requests).toHaveLength(before + 1)
      await page.locator('.ai-message-actions button').click()
      const note = 'This greeting does not explain how to introduce myself.'
      await page.getByTestId('ai-report-dialog').getByRole('textbox').fill(note)
      const id = await sendReport(page)
      await expect(page.locator('.ai-thread .ai-reported')).toBeVisible()
      await signOut(page, learner)

      await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
      await page.getByTestId('admin-ai-report-' + id).click()
      await expect(page).toHaveURL((url) => url.searchParams.get('report') === String(id))
      await page.reload()
      const detail = page.getByTestId('admin-ai-report-detail')
      for (const text of [note, prompt, answer]) await expect(detail).toContainText(text)
      const explanation = 'Use 我叫 followed by your name.'
      await detail.getByRole('textbox').fill(learner.name + ', ' + explanation)
      await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
      await expect(detail).toContainText(explanation)
      await signOut(page, E2E_ACCOUNTS.admin)
      await signIn(page, learner, '/student/notifications')
      await page
        .getByTestId('notification-item')
        .filter({ hasText: 'An admin replied to your AI report' })
        .getByTestId('notification-open')
        .click()
      await expect(page).toHaveURL('/student/ai/ask?report=' + id)
      await expect(page.getByTestId('ai-my-reports')).toContainText(explanation)
      await page.goto(original)
      await expect(page.getByTestId('quiz-result')).toContainText('80%')
      await page.getByRole('button', { name: 'Retake quiz' }).click()
      await answerQuiz('correct', 100)
      expect(page.url()).not.toEqual(original)
      await page.reload()
      await expect(page.getByTestId('quiz-result')).toContainText('100%')
      await page.goto(original)
      await expect(page.getByTestId('quiz-result')).toContainText('80%')
      await expect(page.locator('.quiz-review-item')).toHaveCount(1)
      expect(
        fixtureSql(`SELECT t.score,t.max_score FROM quiz_attempts t
          JOIN student_profiles p ON p.id=t.student_id
          JOIN ai_response_reports r ON r.student_user_id=p.user_id
          WHERE r.id=${id} AND t.submitted ORDER BY t.id`)
          .trim()
          .split(/\r?\n/),
      ).toEqual(['8\t10', '10\t10'])
      await page.goto('/student/account')
      await page.getByTestId('account-delete').click()
      await page.locator('#account-delete-confirm').fill(learner.email)
      await page.getByTestId('account-delete-confirm').click()
      await expect(page.getByText('Your account was deleted.', { exact: true })).toBeVisible()

      // A resolved moderation record retains the decision, but the inputs and identity are removed.
      expect(
        fixtureSql(`SELECT u.deleted_at IS NOT NULL,r.status,r.description IS NULL,r.prompt_snapshot IS NULL,
        r.item_ref IS NULL,(SELECT COUNT(*) FROM ai_chat_sessions s WHERE s.user_id=u.id),
        (SELECT COUNT(*) FROM notifications n WHERE n.user_id=u.id)
        FROM ai_response_reports r JOIN users u ON u.id=r.student_user_id WHERE r.id=${id}`).trim(),
      ).toBe('1\tRESOLVED\t1\t1\t1\t0\t0')
      await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai?report=' + id)
      await expect(detail).toContainText(explanation)
      for (const text of [learner.email, learner.name, note, prompt]) await expect(detail).not.toContainText(text)
    } finally {
      mailbox.close()
    }
  })
}

test('an AI-assisted draft keeps a single report, recovers the class choice and brings the decision back to the learner', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const before = requests.length
  const learner = await registerStudent(page, 'Trip Planner', 'trip-plan')
  const owner = userId(learner.email)
  const next = await buildPlanPreview(page)
  const preview = page.getByTestId('plan-result')
  await expect(preview.locator('.plan-result-quote')).toContainText(planSummary)
  const calls = requests.slice(before).filter((s) => s.includes('Help plan the Mandarin learning path'))
  expect(calls).toHaveLength(1)
  const prompt = requireFixture(calls[0], 'plan request')
  expect(prompt).toContain('Self-selected level:')
  expect(prompt).toContain('Main reason: travel')
  expect(prompt).toMatch(/- U\d+: Unit/)
  expect(prompt).not.toContain(learner.email)
  expect(prompt).not.toContain(learner.name)
  const plan = Number(
    fixtureSql(`SELECT l.id FROM learning_plans l JOIN student_profiles p ON p.id=l.student_id
    WHERE p.user_id=${owner} AND l.ai_assisted AND NOT l.confirmed AND l.goal_summary='${planSummary}'`),
  )
  expect(plan).toBeGreaterThan(0)
  await preview.getByTestId('plan-report').click()
  await expect(page.getByTestId('ai-report-dialog').getByRole('combobox')).toHaveValue('DOES_NOT_MATCH_INPUT')
  const note = page.getByTestId('ai-report-dialog').getByRole('textbox')
  const text = 'The plan needs more speaking practice. '.padEnd(1000, '试')
  await note.fill(text + '!')
  await expect(note).toHaveValue(text)
  const id = await sendReport(page)
  const badge = page.getByTestId('plan-reported')
  await expect(badge).toBeVisible()
  await next.click()
  await expect(page.getByTestId('path-ai').getByTestId('plan-reported')).toBeVisible()
  const pick = page.locator('[data-testid^="pick-class-"][aria-pressed="false"]').first()
  await expect(pick).toBeVisible()
  const chosen = Number((await pick.getAttribute('data-testid'))?.split('-').at(-1))
  expect(prompt).toContain('- C' + chosen + ':')
  const same = page.getByTestId('pick-class-' + chosen)
  const state = () =>
    fixtureSql(`SELECT confirmed+0,IFNULL(picked_class_id,0) FROM learning_plans WHERE id=${plan}`).trim()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/students\/plan\/class-pick(?:\?|$)/)
  await same.click()
  await expect(page.getByTestId('pick-error')).toBeVisible({ timeout: 30_000 })
  expect(state()).toBe('0\t0')
  await expect(same).toHaveAttribute('aria-pressed', 'false')
  await same.click()
  await expect.poll(state).toBe('0\t' + chosen)
  await next.click()
  await expect(page).toHaveURL('/student/home')
  expect(state()).toBe('1\t' + chosen)
  await page.getByTestId('home-goal-action').click()
  await expect(badge).toBeVisible()
  await page.reload()
  await expect(badge).toBeVisible()
  await expect(page.getByTestId('plan-report')).toHaveCount(0)
  expect(
    fixtureSql(`SELECT COUNT(*),MAX(CHAR_LENGTH(description)),MAX(LOCATE('${planSummary}',ai_response_snapshot)>0)
    FROM ai_response_reports WHERE feature_key='LEARNING_PLAN' AND student_user_id=${owner} AND reason_category='DOES_NOT_MATCH_INPUT'`).trim(),
  ).toBe('1\t1000\t1')
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai?report=' + id)
  const panel = page.getByTestId('admin-ai-report-detail')
  await expect(panel).toContainText(learner.email)
  await expect(panel).toContainText('The plan needs more speaking practice.')
  await expect(panel).toContainText(planSummary)
  const response = 'Add a speaking activity to your travel plan.'
  await panel.getByRole('textbox').fill(response)
  await panel.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(panel).toContainText(response)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'An admin replied to your AI report' })
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ai-my-reports')).toContainText(response)
  await page.goto('/student/progress/plan')
  await expect(badge).toBeVisible()
  expect(state()).toBe('1\t' + chosen)
})

const scenarios = ['MEET_XIAOMEI', 'CAFE', 'ASK_THE_WAY', 'WEEKEND_PLANS', 'PASAR_MALAM', 'CAMPUS_TOUR']

test('all six Xiaomei scenarios carry corrections into summaries and keep only five safe notes per learner', async ({
  page,
}) => {
  test.setTimeout(160_000)
  await useLocalSpeech(page, 'success')
  for (const offset of [0, 3]) {
    const student = await registerStudent(page, 'Talk Learner', 'talk-situations-' + offset)
    const uid = userId(student.email)
    await page.goto('/student/ai/talk')
    const options = page.locator('.ai-talk-scenarios button')
    const input = page.locator('.ai-talk-type input')
    const end = page.getByTestId('ai-talk-end')
    const summary = page.getByTestId('ai-talk-summary')
    await expect(options).toHaveCount(scenarios.length)
    await expect(page.getByTestId('ai-talk-notes')).toBeVisible()
    for (let i = offset; i < offset + 3; i++) {
      const drink = requireFixture(cafeOrders[i], 'drink')
      const key = requireFixture(scenarios[i], 'role play')
      await options.nth(i).click()
      await expect(options.nth(i)).toHaveAttribute('aria-pressed', 'true')
      const draft = '给我' + drink
      await input.fill(draft)
      await options.nth((i + 1) % 6).click()
      await page.getByTestId('confirm-dialog-cancel').click()
      await expect(input).toHaveValue(draft)
      await expect(options.nth(i)).toHaveAttribute('aria-pressed', 'true')
      const send = async () => {
        const turn = page.waitForResponse('**/api/v1/ai/conversation/reply')
        await input.press('Enter')
        const reply = await turn
        expect(reply.status()).toBe(200)
        expect(reply.request().postDataJSON()).toMatchObject({ scenario: key })
        const call = requireFixture(requests.at(-1), 'sent message')
        expect(call).not.toContain(student.email)
        if (offset === 3) expect(call).not.toContain('I enjoy 红茶')
      }
      await send()
      const tip = page.getByTestId('ai-talk-tip')
      await expect(tip).toContainText('请给我一杯' + drink + '。')
      await expect(tip).toContainText('Use 请 to make a polite request.')
      await expect(end).toBeDisabled()
      const next = '谢谢'.padEnd(200, '啊')
      await input.fill(next + '好')
      await expect(input).toHaveValue(next)
      await send()
      await expect(end).toBeEnabled()
      await expect(page.locator('.ai-transcript-tip').first()).toContainText(drink)
      await end.click()
      await expect(summary.locator('.ai-natural.is-better').first()).toContainText('请给我一杯' + drink + '。')
      await expect(summary.locator('.ai-natural-reason').first()).toContainText('Use 请')
      const notes = summary.getByTestId('ai-memory-note')
      await expect(notes).toHaveCount(Math.min(5, 2 * (i - offset + 1)))
      await expect(summary.getByTestId('ai-summary-memory')).toContainText('I enjoy ' + drink)
      const memory = fixtureSql(
        `SELECT note_text FROM xiaomei_memory_notes WHERE student_user_id=${uid} AND forgotten_at IS NULL ORDER BY id`,
      )
        .trim()
        .split('\n')
      expect(memory).toHaveLength(Math.min(5, 2 * (i - offset + 1)))
      expect(memory.every((note) => cafeOrders.slice(offset, i + 1).some((value) => note.includes(value)))).toBe(true)
      await summary.locator('.ai-summary-head button').click()
      await expect(input).toHaveValue('')
    }
    await input.fill('新的问题')
    await options.nth(offset).click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(input).toHaveValue('')
    await expect(options.nth(offset)).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await page.getByTestId('ai-talk-notes').click()
    await expect(page.getByTestId('ai-talk-memory').getByTestId('ai-memory-note')).toHaveCount(5)
    await expect(page.locator('.ai-talk-history')).not.toContainText('请给我一杯')
    expect(
      fixtureSql(`SELECT COUNT(*),COUNT(CASE WHEN status='SUCCESS' THEN 1 END),
      SUM(COALESCE(input_summary,'') LIKE '%给我%' OR COALESCE(output_summary,'') LIKE '%给我%')
      FROM ai_usage_logs WHERE user_id=${uid} AND feature_key='XIAOMEI_CONVERSATION'`).trim(),
    ).toBe('9\t9\t0')
    await signOut(page, student)
  }
})

test('silent recognition leaves the chat unsent in microphone mode and after switching to typing', async ({ page }) => {
  await useLocalSpeech(page, 'silent')
  const student = await registerStudent(page, 'Silent Turn', 'silent-turn')
  await page.goto('/student/ai/talk')
  const sent: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/ai/conversation/')) sent.push(req.url())
  })
  await page.getByTestId('ai-talk-mic').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
  expect(sent).toHaveLength(0)
  await page.evaluate(() => (globalThis as unknown as { finishSilentTurn: () => void }).finishSilentTurn())
  await expect(page.getByTestId('ai-talk-status')).toContainText('We didn’t catch that.')
  await page.getByTestId('ai-talk-type-instead').click()
  const input = page.locator('.ai-talk-type input')
  await input.fill('我要喝茶')
  await page.locator('.ai-talk-hint-action').click()
  await expect(page.getByTestId('ai-talk-not-heard')).toBeVisible()
  await expect(input).toHaveValue('我要喝茶')
  expect(sent).toHaveLength(0)
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  await expect(page.getByTestId('ai-talk-not-heard')).toHaveCount(0)
  expect(sent).toHaveLength(1)
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM ai_usage_logs l JOIN users u ON u.id=l.user_id WHERE u.email='${student.email}' AND feature_key='XIAOMEI_CONVERSATION'`,
    ).trim(),
  ).toBe('1')
})

test('quiz and story validation, scoring and both shared request limits work through the learner screens', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const user = await registerStudent(page, 'Tea Learner', 'tea-quiz')
  const uid = userId(user.email)
  const savedQuota = () =>
    fixtureSql(`SELECT minute_count,day_count FROM ai_usage_quota_counters WHERE user_id=${uid}`).trim()
  await page.goto('/student/ai/quiz')
  const form = page.locator('.ai-maker-form')
  const topic = form.locator('input')
  const count = form.locator('select')
  const make = form.locator('button[type=submit]')
  const quiz = page.getByTestId('ai-quiz-result')
  const send = async (mode: 'story' | 'quiz', subject: string) => {
    await topic.fill(subject)
    const sent = page.waitForResponse('**/api/v1/ai/' + mode + '-generator')
    await make.click()
    return sent
  }
  await expect(count).toHaveValue('3')
  await expect(make).toBeDisabled()
  for (const invalid of ['Review tea duplicate', 'Review tea short']) {
    const generation = await resultOf<{ status: string; questions: unknown[] }>(send('quiz', invalid))
    expect(generation.status).toBe('FAILED')
    expect(generation.questions).toEqual([])
    await expect(page.locator('main .callout[role=alert]').first()).toBeVisible()
    await expect(quiz).toHaveCount(0)
    await expect(topic).toHaveValue(invalid)
  }
  const long = 'Review tea'.padEnd(200, '茶')
  for (const size of [1, 2, 3, 4, 5]) {
    await count.selectOption(String(size))
    const result = await resultOf<{ status: string; questions: unknown[] }>(send('quiz', long + '!'))
    expect(result.status).toBe('SUCCESS')
    expect(result.questions).toHaveLength(size)
    await expect(topic).toHaveValue(long)
    const rows = quiz.locator('li.ai-question')
    await expect(rows).toHaveCount(size)
    const mark = quiz.getByRole('button', { name: 'Check answers' })
    await expect(mark).toBeDisabled()
    for (let i = 0; i < size; i++) {
      const choices = rows.nth(i).locator('label')
      await expect(choices).toHaveCount(3)
      const answer = i === size - 1 ? (i + 1) % 3 : i % 3
      await choices.nth(answer).click()
    }
    await mark.click()
    await expect(quiz).toContainText(size - 1 + ' of ' + size + ' correct')
    await expect(quiz.locator('.ai-option.is-incorrect')).toHaveCount(1)
    await expect(quiz.locator('.ai-question-note')).toHaveCount(size)
    await expect(mark).toBeDisabled()
  }
  expect(savedQuota()).toBe('7\t7')
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
  const lines = page.locator('.ai-story-line')
  const tooShort = await resultOf<{ status: string }>(send('story', 'Three lines about tea'))
  expect(tooShort.status).toBe('FAILED')
  await expect(lines).toHaveCount(0)
  for (const size of [4, 6]) {
    const story = await resultOf<{ status: string }>(send('story', size === 6 ? 'Six lines about tea' : 'A tea party'))
    expect(story.status).toBe('SUCCESS')
    await expect(lines).toHaveCount(size)
    const questions = page.locator('.ai-story-check')
    await questions.getByText('Noon', { exact: true }).click()
    await questions.getByText('Coffee', { exact: true }).click()
    await questions.getByRole('button', { name: 'Check answers' }).click()
    await expect(questions).toContainText('0 of 2 correct')
    await expect(questions.locator('.ai-option.is-incorrect')).toHaveCount(2)
  }
  expect(savedQuota()).toBe('10\t10')
  const delivered = requests.length
  expectedConsoleErrors.push(failedWith(429))
  const rejected = await send('story', 'Over the shared minute limit')
  expect(rejected.status()).toBe(429)
  await expect(page.locator('main .callout[role=alert]').first()).toContainText(
    'You are doing that too often. Please wait a moment and try again.',
  )
  expect(requests).toHaveLength(delivered)
  expect(savedQuota()).toBe('10\t10')
  // Advance this learner's history to the last call of the day. The quota checks stay in the application.
  fixtureSql(
    `UPDATE ai_usage_quota_counters SET minute_started_at=NOW()-INTERVAL 2 MINUTE,day_count=99 WHERE user_id=${uid}`,
  )
  await page.reload()
  await expect(lines).toHaveCount(0)
  expect((await send('story', 'The last drink')).status()).toBe(200)
  await expect(lines).toHaveCount(4)
  expect(savedQuota()).toBe('1\t100')
  await page.goto('/student/ai/quiz')
  await expect(quiz).toHaveCount(0)
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  await expect(make).toBeDisabled()
  await page.goto('/student/ai/ask')
  await expect(page.getByTestId('ai-blocked')).toBeVisible()
  expect(requests).toHaveLength(delivered + 1)
  fixtureSql(
    `UPDATE ai_usage_quota_counters SET minute_started_at=NOW()-INTERVAL 1 DAY,usage_day=usage_day-INTERVAL 1 DAY WHERE user_id=${uid}`,
  )
  await page.goto('/student/ai/quiz')
  expect((await send('quiz', 'Review tea once more')).status()).toBe(200)
  await expect(quiz.locator('li.ai-question')).toHaveCount(3)
  expect(savedQuota()).toBe('1\t1')
})

test('an actual provider timeout and a second tab adding a new answer cannot erase unreviewed history', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  test.setTimeout(155_000)
  const student = await registerStudent(page, 'Chat Review', 'chat-reviews')
  const uid = userId(student.email)
  const saved = () =>
    Number(
      fixtureSql(
        `SELECT COUNT(*) FROM ai_chat_messages m JOIN ai_chat_sessions s ON s.id=m.session_id WHERE s.user_id=${uid}`,
      ),
    )
  await page.goto('/student/ai/ask')
  const entry = (current: Page) => current.locator('.ai-ask-bar textarea')
  const input = entry(page)
  await input.fill(slowQuestion)
  const started = Date.now()
  await input.press('Enter')
  const problem = page.locator('.ai-answer.is-problem')
  await expect(problem).toBeVisible({ timeout: 55_000 })
  expect(Date.now() - started).toBeGreaterThanOrEqual(29_000)
  await expect(problem).not.toContainText(/java|exception|http:|127\.0\.0\.1/i)
  await expect(input).toHaveValue(slowQuestion)
  expect(saved()).toBe(0)
  expect(
    fixtureSql(
      `SELECT status FROM ai_usage_logs WHERE user_id=${uid} AND feature_key='CHAT_TUTOR' ORDER BY id DESC LIMIT 1`,
    ).trim(),
  ).toBe('FAILED')

  const answers = (current: Page) => current.locator('.ai-thread .ai-answer').filter({ hasText: answer })
  for (let number = 1; number <= 6; number++) {
    const full =
      number === 1
        ? 'How do I say hello? Email: private@example.test '.padEnd(2000, '你')
        : 'Show greeting number ' + number
    await input.fill(full + (number === 1 ? '!' : ''))
    await expect(input).toHaveValue(full)
    await input.press('Enter')
    await expect(answers(page)).toHaveCount(number)
  }
  expect(saved()).toBe(12)
  expect(requests.at(-1)).not.toContain('private@example.test')
  expect(
    fixtureSql(`SELECT COUNT(*) FROM ai_chat_messages m JOIN ai_chat_sessions s ON s.id=m.session_id WHERE s.user_id=${uid}
    AND (m.message_text LIKE '%private@example.test%' OR m.message_text LIKE '%before explaining%')`).trim(),
  ).toBe('0')
  expectedConsoleErrors.push(CONNECTION_RESET, CONFLICT)
  const history = page.getByTestId('chat-history')
  const turns = history.locator('details')
  await resetNextRequest(page, '**/ai/chat/history?*')
  await page.getByTestId('open-chat-history').click()
  await history.getByRole('button', { name: 'Try again' }).click({ timeout: 30_000 })
  await expect(turns).toHaveCount(5)
  await history.getByRole('button', { name: 'Next' }).click()
  await expect(turns).toHaveCount(1)
  await expect(turns).toContainText('How do I say hello?')
  await expect(turns).not.toContainText('private@example.test')
  await expect(page.getByTestId('clear-chats')).toHaveCount(0)
  await history.getByRole('button', { name: 'Previous' }).click()
  await page.getByTestId('clear-chats').click()
  const other = await context.newPage()
  await other.goto('/student/ai/ask')
  await entry(other).fill('Keep the newest greeting.')
  await entry(other).press('Enter')
  await expect(answers(other)).toHaveCount(1)
  const rejected = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname.endsWith('/ai/chat/history'),
  )
  await page.getByTestId('confirm-dialog-confirm').click()
  expect((await rejected).status()).toBe(409)
  await expect(history.getByRole('alert')).toBeVisible()
  await expect(turns.first()).toContainText('Keep the newest greeting.')
  expect(saved()).toBe(14)
  await page.getByTestId('clear-chats').click()
  await page.getByTestId('confirm-dialog-cancel').click()
  expect(saved()).toBe(14)
  await page.getByTestId('clear-chats').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(history).toBeHidden()
  expect(saved()).toBe(0)
  await other.reload()
  await other.getByTestId('open-chat-history').click()
  await expect(other.getByTestId('chat-history')).toContainText('No saved answers yet')
  await other.close()
})

test('a withdrawn lesson drops its link before handwriting assessment and a lost score response is recovered exactly once', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(155_000)
  const admin = otherDevice.page
  const user = await registerStudent(page, 'Photo Check', 'photo-check')
  const uid = userId(user.email)
  const saved = () => Number(fixtureSql(`SELECT COUNT(*) FROM ai_practice_checks WHERE student_user_id=${uid}`))
  await page.goto('/student/classes/1')
  await page.getByTestId('join-class').click()
  await expect(page.getByTestId('my-class-next')).toContainText('Meeting Classmates')
  await page.locator('.student-classes-actions a.btn-primary').click()
  await expect(page).toHaveURL('/student/classes/1/lessons/1')
  const phrase = page.locator('.key-phrase-chinese').first()
  const png = { name: 'text.png', mimeType: 'image/png', buffer: await phrase.screenshot() }
  const jpeg = { name: 'text.jpg', mimeType: 'image/jpeg', buffer: await phrase.screenshot({ type: 'jpeg' }) }
  await page.goto('/student/ai/voice')
  const form = page.locator('.ai-check-form')
  const field = form.locator('input.cjk-text')
  const file = form.locator('input[type=file]')
  const selected = form.locator('select')
  const button = form.locator('button[type=submit]')
  await selected.selectOption('1')
  await form.getByRole('button', { name: 'Handwriting' }).click()
  await field.fill('重拍')
  await file.setInputFiles(png)
  await expect(form.locator('.ai-photo-preview')).toBeVisible()
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/classes/1/lessons/1')
  await admin.getByTestId('archive-lesson').click()
  await admin.getByTestId('confirm-dialog-confirm').click()
  await expect(admin.getByTestId('restore-lesson')).toBeVisible()
  const posted = () =>
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/ai/practice-checks'),
    )
  const before = requests.length
  expectedConsoleErrors.push(failedWith(404), CONNECTION_RESET)
  const stale = posted()
  await button.click()
  expect((await stale).status()).toBe(404)
  await expect(page.getByTestId('ai-lesson-dropped')).toBeVisible()
  await expect(selected).not.toHaveValue('1')
  await expect(field).toHaveValue('重拍')
  await expect(form.locator('.ai-photo-preview')).toBeVisible()
  expect(saved()).toBe(0)
  expect(requests).toHaveLength(before)
  const retake = posted()
  await button.click()
  const rejected = await resultOf<PracticeCheckResult>(retake)
  expect(rejected.status).toBe('FAILED')
  expect(rejected.check).toBeNull()
  await expect(form.getByRole('alert')).toContainText(/retake the photo/i)
  expect(saved()).toBe(0)
  await admin.getByTestId('restore-lesson').click()
  await expect(admin.getByTestId('archive-lesson')).toBeVisible()
  await page.reload()
  await selected.selectOption('1')
  await form.getByRole('button', { name: 'Handwriting' }).click()
  const characters = '好'.repeat(100)
  await field.fill(characters + '新')
  await expect(field).toHaveValue(characters)
  await file.setInputFiles(jpeg)
  const modelCalls = requests.length
  const path = /\/ai\/practice-checks(?:\?|$)/
  let prior: number | undefined
  await loseNextReply<PracticeCheckResult>(page, path, (reply) => {
    prior = reply.check?.id
  })
  await button.click()
  await expect(form.getByRole('alert')).toBeVisible({ timeout: 35_000 })
  expect(saved()).toBe(1)
  expect(prior).toBeGreaterThan(0)
  await expect(field).toHaveValue(characters)
  const retry = posted()
  await button.click()
  const delivered = await resultOf<PracticeCheckResult>(retry)
  expect(delivered.check).toMatchObject({ id: prior, lessonTitle: 'Meeting Classmates', score: 88 })
  await expect(page.getByTestId('ai-check-result')).toContainText('88')
  expect(requests).toHaveLength(modelCalls + 1)
  expect(saved()).toBe(1)
  await page.reload()
  await expect(page.locator('.ai-check-item')).toHaveCount(1)
  expect(
    fixtureSql(`SELECT CHAR_LENGTH(target_text),lesson_id,score FROM ai_practice_checks WHERE id=${prior}`).trim(),
  ).toBe('100\t1\t88')
})

test('reporting a Xiaomei reply and summary tracks both decisions even after forgetting the memory', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(130_000)
  await useLocalSpeech(page, 'success')
  const student = await registerStudent(page, 'Summary Learner', 'summary-report')
  const owner = userId(student.email)
  await page.goto('/student/ai/talk')
  const submit = async (reason: string, description: string) => {
    const form = page.getByTestId('ai-report-dialog')
    await form.locator('select').selectOption(reason)
    await form.getByRole('textbox').fill(description)
    return sendReport(page)
  }
  const input = page.locator('.ai-talk-type input')
  await input.fill('你好')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  await page
    .locator('.ai-talk-tools')
    .getByRole('button', { name: /Report/ })
    .click()
  const first = await submit('UNCLEAR_EXPLANATION', 'Is that question a greeting?')
  await expect(page.locator('.ai-talk-tools .ai-reported')).toBeVisible()
  await input.fill('我喝茶')
  await input.press('Enter')
  await page.getByTestId('ai-talk-end').click()
  const summary = page.getByTestId('ai-talk-summary')
  await summary.getByTestId('ai-summary-report').click()
  const second = await submit('OTHER', 'Which words should I practise?')
  await expect(summary.locator('.ai-reported').first()).toBeVisible()
  const note = summary.getByTestId('ai-memory-note').filter({ hasText: 'I drink tea.' })
  const saved = () =>
    Number(
      fixtureSql(`SELECT COUNT(*) FROM xiaomei_memory_notes WHERE student_user_id=${owner} AND forgotten_at IS NULL`),
    )
  await expect(note).toHaveCount(1)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/ai\/conversation\/memory\/\d+$/)
  await note.getByRole('button').click()
  await expect(page.getByText(/whether Xiaomei forgot this/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible()
  expect(saved()).toBe(1)
  // The pending note is hidden immediately. Confirm the retry committed before checking the database or expiring Undo.
  const forgotten = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && /\/ai\/conversation\/memory\/\d+$/.test(r.url()),
  )
  await note.getByRole('button').click()
  expect(await resultOf<unknown[]>(forgotten)).toEqual([])
  await expect(page.getByText('Xiaomei will forget this.')).toBeVisible()
  await expect(note).toHaveCount(0)
  expect(saved()).toBe(0)
  // Simulate an Undo which reaches the server after the retention window has elapsed.
  fixtureSql(`UPDATE xiaomei_memory_notes SET forgotten_at=NOW()-INTERVAL 11 MINUTE
    WHERE student_user_id=${owner} AND forgotten_at IS NOT NULL AND plan_reason IS NULL`)
  expectedConsoleErrors.push(failedWith(404))
  const gone = page.waitForResponse(/\/conversation\/memory\/\d+\/restore/)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await gone).status()).toBe(404)
  await expect(summary.getByRole('alert')).toContainText('Xiaomei no longer remembers this.')
  await expect(note).toHaveCount(0)
  expect(fixtureSql(`SELECT COUNT(*) FROM xiaomei_memory_notes WHERE student_user_id=${owner}`).trim()).toBe('0')
  await page.reload()
  await page.getByTestId('ai-talk-notes').click()
  await expect(page.getByTestId('ai-talk-memory')).not.toContainText('I drink tea.')
  await signOut(page, student)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
  const panel = page.getByTestId('admin-ai-report-detail')
  for (const [id, decision, original, reply] of [
    [first, 'Dismiss', 'Is that question a greeting?', 'This is a question about your drink.'],
    [second, 'Resolve', 'Which words should I practise?', 'Practise 饮料 and 茶.'],
  ] as const) {
    await page.getByTestId('admin-ai-report-' + id).click()
    await expect(panel).toContainText(student.email)
    await expect(panel).toContainText(original)
    await panel.getByRole('textbox').fill(reply)
    await panel.getByRole('button', { name: decision, exact: true }).click()
    await expect
      .poll(() =>
        fixtureSql(`SELECT status FROM ai_response_reports WHERE id=${id} AND student_user_id=${owner}`).trim(),
      )
      .toBe(decision === 'Resolve' ? 'RESOLVED' : 'DISMISSED')
  }
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, student, '/student/notifications')
  const updates = page.getByTestId('notification-item').filter({ hasText: 'An admin replied to your AI report' })
  await expect(updates).toHaveCount(2)
  for (const [i, id, note] of [
    [0, second, 'Practise 饮料 and 茶.'],
    [1, first, 'This is a question about your drink.'],
  ] as const) {
    await updates.nth(i).getByTestId('notification-open').click()
    await expect(page).toHaveURL((url) => url.searchParams.get('report') === String(id))
    await expect(page.getByTestId('ai-my-reports')).toContainText(note)
    await page.goto('/student/notifications')
  }
  expect(saved()).toBe(0)
})

test('notice, hint and provider failures preserve edits and a failed quiz draft can be generated and confirmed once', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  test.setTimeout(145_000)
  const { get, headers } = await quizDraftAdmin(request)
  const disconnect = async (path: string) => {
    expectedConsoleErrors.push(CONNECTION_RESET)
    await resetNextRequest(page, (url) => url.pathname.endsWith('/admin/ai/' + path))
  }
  const { path, editor } = await createDraftLesson(request, headers, {
    categoryId: 1,
    title: 'Quiz retry workshop',
    description: 'Retry a first conversation',
    unit: 'Greetings',
    lesson: 'A greeting for a friend',
  })
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/providers')
  const chat = page.getByTestId('ai-provider-CHAT_TUTOR')
  const saveProvider = chat.getByTestId('ai-provider-save')
  const off = chat.getByTestId('ai-provider-source-OFF')
  const defaultSource = chat.getByTestId('ai-provider-source-DEFAULT')
  await expect(defaultSource).toBeVisible()
  await expect(defaultSource).toBeChecked()
  const image = page.getByTestId('ai-provider-HANDWRITING_CHECK')
  await image.getByTestId('ai-provider-source-CUSTOM').check()
  const providers = image.getByLabel(/^Provider/)
  expect(
    await providers.locator('option').evaluateAll((items) =>
      items
        .map((item) => item.getAttribute('value'))
        .filter(Boolean)
        .sort(),
    ),
  ).toEqual(['anthropic', 'openai'])
  await providers.selectOption('anthropic')
  const effort = image.locator('select[id$="-effort"]')
  await effort.selectOption('medium')
  await expect(effort).toHaveValue('medium')
  await image.getByTestId('ai-provider-source-DEFAULT').check()
  await expect(image.getByTestId('ai-provider-save')).toBeDisabled()
  const probe = chat.getByTestId('ai-provider-test')
  try {
    model.failProbe = true
    const failedResponse = page.waitForResponse((r) => r.url().endsWith('/admin/ai/providers/CHAT_TUTOR/test'))
    await probe.click()
    expect((await resultOf<AdminAiProviderTestResult>(failedResponse)).ok).toBe(false)
    const detail = chat.getByTestId('ai-provider-test-detail')
    await expect(detail).toBeVisible()
    await expect(detail).not.toContainText(/127\.0\.0\.1|stacktrace|java\./i)
  } finally {
    model.failProbe = false
  }
  const passedResponse = page.waitForResponse((r) => r.url().endsWith('/admin/ai/providers/CHAT_TUTOR/test'))
  await probe.click()
  expect((await resultOf<AdminAiProviderTestResult>(passedResponse)).ok).toBe(true)
  await expect(chat.getByTestId('ai-provider-test-detail')).toHaveCount(0)
  await off.check()
  await disconnect('providers/CHAT_TUTOR')
  await saveProvider.click()
  await expect(chat.getByTestId('ai-provider-error')).toBeVisible()
  await expect(off).toBeChecked()
  await saveAndWait(saveProvider)
  await page.reload()
  await expect(off).toBeChecked()
  await defaultSource.check()
  await saveAndWait(saveProvider)
  await page.reload()
  await expect(defaultSource).toBeChecked()
  await page.goto('/admin/ai/settings')
  const notice = page.getByLabel(/^AI notice text/)
  const previous = await notice.inputValue()
  const text = 'Practise new words with your teacher before using them in real life.'
  await notice.fill('    ')
  await notice.blur()
  await expect(notice).toHaveAttribute('aria-invalid', 'true')
  await notice.fill(text)
  await page.locator('.admin-ai-save').click()
  await expect(page.locator('.admin-ai-save')).toHaveAttribute('aria-busy', 'false')
  const limit = page.locator('tr[data-testid^=hint-rule-] select').nth(1)
  const oldLimit = await limit.inputValue()
  const newLimit = oldLimit === '3' ? '4' : '3'
  await limit.selectOption(newLimit)
  const saveHints = page.getByTestId('save-hint-rules')
  await disconnect('hints')
  await saveHints.click()
  await expect(page.locator('.field-error[role=alert]')).toBeVisible()
  await expect(limit).toHaveValue(newLimit)
  await saveAndWait(saveHints)
  await page.reload()
  await expect(notice).toHaveValue(text)
  await expect(limit).toHaveValue(newLimit)
  await disconnect('quiz-draft/availability')
  await page.goto(editor + '/quiz')
  const generate = page.getByTestId('quiz-draft-generate')
  const form = page.locator('section').filter({ has: generate }).last()
  await expect(generate).toBeDisabled()
  await form.getByRole('button', { name: 'Try again' }).click()
  const topic = page.getByTestId('quiz-draft-topic')
  await topic.fill('  ')
  await topic.blur()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(generate).toBeDisabled()
  await topic.fill('Greetings')
  await page.getByTestId('quiz-draft-count').fill('1')
  await disconnect('quiz-draft')
  await generate.click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(topic).toHaveValue('Greetings')
  expect((await get<LessonEditor>(path)).quiz?.questions ?? []).toHaveLength(0)
  await generate.click()
  await expect(page.getByTestId('ai-draft-tag')).toBeVisible()
  await page.getByTestId('keep-question').click()
  await expect(page.getByTestId('ai-draft-tag')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('quiz-question')).toHaveCount(1)
  expect((await get<LessonEditor>(path)).quiz?.questions[0]).toMatchObject({
    aiDraft: false,
    text: 'Which word means hello?',
  })
  await signOut(page, E2E_ACCOUNTS.admin)
  const student = await registerStudent(page, 'Notice Reader', 'notice-reader')
  await page.goto('/student/ai/ask')
  await expect(page.getByText(text, { exact: true })).toBeVisible()
  await signOut(page, student)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/settings')
  await notice.fill(previous)
  await page.locator('.admin-ai-save').click()
  await expect(page.locator('.admin-ai-save')).toHaveAttribute('aria-busy', 'false')
  await limit.selectOption(oldLimit)
  await saveAndWait(saveHints)
  await page.reload()
  await expect(notice).toHaveValue(previous)
  await expect(limit).toHaveValue(oldLimit)
})

test('personal data is removed from requests, follow-up context and persisted learner chat without changing ordinary numbers', async ({
  page,
}) => {
  const reader = await registerStudent(page, 'Review Reader', 'review-reader')
  const owner = userId(reader.email)
  const start = requests.length
  const raw = 'How do I say 25 apples in Mandarin? Write to lin@学校.中国。Call 012-345 6789. IC 990101-14-5678.'
  const safe = 'How do I say 25 apples in Mandarin? Write to [EMAIL]。Call [PHONE]. IC [ID_NUMBER].'
  await page.goto('/student/ai/ask')
  const input = page.locator('.ai-ask-bar textarea')
  const responses = page.locator('.ai-thread .ai-answer')
  await input.fill(raw)
  await input.press('Enter')
  await expect(responses).toHaveText(answer)
  await input.fill('Can I also say 36 apples?')
  await input.press('Enter')
  await expect(responses).toHaveCount(2)
  await expect(responses.last()).toHaveText(answer)
  const forwards = requests.slice(start)
  expect(forwards).toHaveLength(2)
  for (const body of forwards) {
    for (const value of [reader.name, reader.email, 'lin@', '012-345', '990101-14-5678'])
      expect(body).not.toContain(value)
    for (const value of ['25 apples', '[PHONE]', '[EMAIL]', '[ID_NUMBER]']) expect(body).toContain(value)
  }
  const messages = fixtureSql(
    `SELECT m.message_text FROM ai_chat_messages m JOIN ai_chat_sessions s ON m.session_id=s.id WHERE s.user_id=${owner} ORDER BY m.id`,
  )
  expect(messages).toContain(safe)
  expect(messages).not.toContain('lin@')
  await signOut(page, reader)
  await signIn(page, reader, '/student/ai/ask')
  await page.getByTestId('open-chat-history').click()
  const panel = page.getByTestId('chat-history')
  await expect(panel.locator('summary')).toHaveCount(2)
  await expect(panel).toContainText(safe)
  await expect(panel).toContainText('36 apples')
  await expect(panel).not.toContainText('990101-14-5678')
})

test('a provider milestone on an ambitious goal survives activation without a calendar deadline or bonus XP', async ({
  page,
}) => {
  const student = await registerStudent(page, 'Conversation Starter', 'milestone-ai')
  const owner = studentId(student.email)
  const initial = fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${owner}`)
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="TRAVEL"]').click()
  await next.click()
  await page.locator('textarea[id$="-own-words"]').fill('Master Mandarin in a week so that I can travel independently.')
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  await next.click()
  await expect(page.getByTestId('plan-result-milestone')).toBeVisible()
  await expect(page.getByTestId('plan-result').locator('.plan-result-quote')).toContainText(firstMilestone)
  const saved = () =>
    fixtureSql(
      `SELECT ai_assisted+0, deadline IS NULL, total_weeks>=content_weeks, milestone_week=content_weeks, milestone_text,active+0,confirmed+0 FROM learning_plans WHERE student_id=${owner}`,
    ).trim()
  expect(saved()).toBe('1\t1\t1\t1\t' + firstMilestone + '\t0\t0')
  await next.click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  await page.getByTestId('home-goal-action').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  const panel = await checkMilestone(page)
  await expect(panel).toContainText(firstMilestone)
  for (const [language, title] of [
    ['BM', 'Unit yang perlu'],
    ['中文', '要完成的单元'],
    ['EN', 'Units to finish by'],
  ] as const) {
    await switchLanguage(page, language)
    await expect(panel.getByRole('heading')).toContainText(title)
    await expect(panel).toContainText(firstMilestone)
    await expect
      .poll(() => page.locator('html').evaluate((root) => root.scrollWidth - root.clientWidth))
      .toBeLessThanOrEqual(1)
  }
  expect(saved()).toBe('1\t1\t1\t1\t' + firstMilestone + '\t1\t1')
  expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${owner}`)).toBe(initial)
})

test('quiz, story and immediate score reports keep their own snapshots and return three distinct decisions to the learner', async ({
  page,
}) => {
  test.setTimeout(140_000)
  const student = await registerStudent(page, 'Learning Reviewer', 'result-report')
  const owner = userId(student.email)
  const reports: { id: number; detail: string; answer: string }[] = []
  async function report(feature: string, detail: string, answer: string, excerpt: string) {
    const dialog = page.getByTestId('ai-report-dialog')
    const category = feature === 'PRACTICE_CHECK' ? 'SCORE_SEEMS_WRONG' : 'UNCLEAR_EXPLANATION'
    await expect(dialog.locator('option[value="' + category + '"]')).toHaveCount(1)
    await dialog.locator('select').selectOption(category)
    await dialog.getByRole('textbox').fill(detail)
    const id = await sendReport(page)
    const stored = fixtureSql(
      `SELECT feature_key,status,LOCATE('${excerpt}',ai_response_snapshot)>0 FROM ai_response_reports WHERE id=${id} AND student_user_id=${owner}`,
    ).trim()
    expect(stored).toBe(feature + '\tPENDING_REVIEW\t1')
    reports.push({ id, detail, answer })
  }
  await page.goto('/student/ai/quiz')
  const form = page.locator('.ai-maker-form')
  await form.locator('input').fill('Greetings')
  await form.locator('select').selectOption('1')
  await form.locator('button[type=submit]').click()
  const quiz = page.getByTestId('ai-quiz-result')
  await quiz.locator('button.ai-result-report').click()
  await report(
    'QUIZ_GENERATOR',
    'How should I answer this greeting?',
    'Use 你好 to greet someone.',
    'Which word means hello?',
  )
  await expect(quiz.locator('.ai-reported')).toBeVisible()
  await expect(quiz.locator('button.ai-result-report')).toHaveCount(0)
  await quiz.getByText('你好', { exact: true }).click()
  await quiz.getByRole('button', { name: 'Check answers' }).click()
  await expect(quiz).toContainText('1 of 1 correct')
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
  await form.locator('input').fill('A morning drink')
  await form.locator('button[type=submit]').click()
  await expect(page.locator('.ai-story-line')).toHaveCount(4)
  const photo = await page.locator('.ai-story-line').first().screenshot()
  await page.locator('button.ai-result-report').click()
  await report('STORY_GENERATOR', 'Which character is tea?', 'In this story 茶 means tea.', 'I drink tea.')
  await expect(page.locator('.ai-reported.ai-result-report')).toBeVisible()
  await expect(page.locator('button.ai-result-report')).toHaveCount(0)
  await page.goto('/student/ai/voice')
  const score = page.locator('.ai-check-form')
  await score.getByRole('button', { name: 'Handwriting' }).click()
  await score.locator('input.cjk-text').fill('早上好')
  await score.locator('input[type=file]').setInputFiles({ name: 'lesson.png', mimeType: 'image/png', buffer: photo })
  await score.locator('button[type=submit]').click()
  const result = page.getByTestId('ai-check-result')
  await expect(result).toContainText('Check the proportions')
  await result.getByRole('button', { name: /Report/ }).click()
  await report(
    'PRACTICE_CHECK',
    'Does stroke spacing affect this score?',
    'Yes, leave some space.',
    'Check the proportions',
  )
  await expect(result.locator('.ai-reported')).toBeVisible()
  await expect(result.getByRole('button', { name: /Report/ })).toHaveCount(0)
  await result.getByRole('button', { name: 'Try again' }).click()
  await page.locator('.ai-check-item').getByRole('button').click()
  await expect(page.locator('.ai-check-detail').locator('..').locator('.ai-reported')).toBeVisible()
  await page.keyboard.press('Escape')
  await signOut(page, student)

  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
  const panel = page.getByTestId('admin-ai-report-detail')
  for (const { id, detail, answer } of reports) {
    await page.getByTestId('admin-ai-report-' + id).click()
    await expect(panel).toContainText(detail)
    await expect(panel).toContainText(student.email)
    await panel.getByRole('textbox').fill(answer)
    await panel.getByRole('button', { name: 'Resolve', exact: true }).click()
    await expect
      .poll(() => fixtureSql(`SELECT status,reviewer_note FROM ai_response_reports WHERE id=${id}`).trim())
      .toBe('RESOLVED\t' + answer)
  }
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, student, '/student/notifications')
  const notifications = page.getByTestId('notification-item').filter({ hasText: 'An admin replied to your AI report' })
  await expect(notifications).toHaveCount(3)
  for (const [i, { id, answer }] of reports.reverse().entries()) {
    await notifications.nth(i).getByTestId('notification-open').click()
    await expect(page).toHaveURL('/student/ai/ask?report=' + id)
    await expect(page.getByTestId('ai-my-reports')).toContainText(answer)
    await page.goto('/student/notifications')
  }
  expect(
    fixtureSql(
      `SELECT COUNT(*),COUNT(DISTINCT feature_key) FROM ai_response_reports WHERE student_user_id=${owner}`,
    ).trim(),
  ).toBe('3\t3')
  expect(fixtureSql(`SELECT total_points FROM student_profiles WHERE user_id=${owner}`).trim()).toBe('0')
})

test('a desktop without recording, synthesis or recognition can finish a lesson and a text conversation with its own summary', async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const key of [
      'speechSynthesis',
      'SpeechSynthesisUtterance',
      'MediaRecorder',
      'SpeechRecognition',
      'webkitSpeechRecognition',
    ]) {
      Object.defineProperty(globalThis, key, { value: undefined, configurable: true })
    }
  })
  const student = await registerStudent(page, 'Text Learner', 'text-only')
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await page.getByTestId('home-continue').click()
  const finish = page.getByTestId('say-done')
  await skipUntil(page, finish)
  await expect(page.getByTestId('say-record')).toHaveCount(0)
  await expect(page.locator('.learn-say-note')).toContainText('This browser can’t record.')
  await finish.click()
  await expect(page.getByRole('definition')).toContainText(['+10', '0%'])
  await page.getByTestId('lesson-continue').click()
  await expect(page.getByTestId('daily-goal')).toContainText('10 / 20 XP')
  await page.goto('/student/ai/talk')
  await expect(page.getByTestId('ai-talk-mic')).toHaveCount(0)
  const input = page.locator('.ai-talk-type input')
  await input.fill('你好')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  const options = page.locator('.ai-talk-tools button[aria-expanded]')
  await expect(options).toHaveCount(2)
  for (const button of await options.all()) {
    if ((await button.getAttribute('aria-expanded')) === 'true') await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
  }
  await expect(page.locator('.ai-talk-script')).not.toContainText('What do you drink?')
  await expect(page.locator('.ai-talk-script')).not.toContainText('Nǐ hē shénme?')
  await input.fill('我喝茶')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('好喝吗？')
  await page.getByTestId('ai-talk-end').click()
  const summary = page.getByTestId('ai-talk-summary')
  await expect(summary).toContainText('You used a complete sentence about tea.')
  await expect(summary.locator('.ai-expressions')).toContainText('你喝什么？')
  await expect(summary.locator('.ai-expression-listen')).toHaveCount(0)
  expect(
    fixtureSql(
      `SELECT s.total_points,COUNT(c.id) FROM users u JOIN student_profiles s ON s.user_id=u.id JOIN learn_lesson_completions c ON c.student_id=s.id WHERE u.email='${student.email}' GROUP BY s.id`,
    ).trim(),
  ).toBe('10\t1')
})

test('a correction without a tip remains in the summary and a Chinese story uses one title', async ({ page }) => {
  await registerStudent(page, 'Story Learner', 'story-title')
  await page.goto('/student/ai/talk')
  const input = page.locator('.ai-talk-type input')
  const keyboard = page.getByTestId('ai-talk-type-instead')
  await expect(input.or(keyboard).first()).toBeVisible()
  if (await keyboard.isVisible()) await keyboard.click()
  await input.fill('给水我')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('你喝什么？')
  await expect(page.getByTestId('ai-talk-tip').locator('strong')).toHaveText('请给我一杯水。')
  await expect(page.getByTestId('ai-talk-tip')).not.toContainText('Use 请')
  await input.fill('我喝茶')
  await input.press('Enter')
  await expect(page.getByTestId('ai-talk-line')).toHaveText('好喝吗？')
  await page.getByTestId('ai-talk-end').click()
  const summary = page.getByTestId('ai-talk-summary')
  await expect(summary.locator('.ai-natural.is-better').first()).toContainText('请给我一杯水。')
  await expect(summary.locator('.ai-natural-reason')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
  await switchLanguage(page, '中文')
  const form = page.locator('.ai-maker-form')
  await form.locator('input').fill('喝茶时间')
  await form.locator('button[type=submit]').click()
  await expect(page.locator('.ai-story-title')).toHaveText('喝茶')
  await expect(page.locator('.ai-story-title-gloss')).toHaveCount(0)
  await expect(page.locator('.ai-story-line')).toHaveCount(4)
  const check = page.locator('.ai-story-check')
  await check.getByText('Morning', { exact: true }).click()
  await check.getByText('Tea', { exact: true }).click()
  await check.getByRole('button', { name: '检查答案' }).click()
  await expect(check).toContainText('答对 2 / 2')
})

test('each custom text provider reaches its local protocol, stores usage and returns to the default', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  const learner = otherDevice.page
  const student = await registerStudent(learner, 'Protocol Learner', 'provider-types')
  await postponeSetup(learner)
  const uid = userId(student.email)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/providers')
  const chat = page.getByTestId('ai-provider-CHAT_TUTOR')
  const original = chat.getByTestId('ai-provider-source-DEFAULT')
  const custom = chat.getByTestId('ai-provider-source-CUSTOM')
  const provider = chat.getByLabel(/^Provider/)
  const base = chat.getByLabel(/^API base URL/)
  const modelName = chat.getByLabel(/^Model/)
  const key = chat.getByLabel(/^API key/)
  const effort = chat.locator('select[id$="-effort"]')
  const save = chat.getByTestId('ai-provider-save')
  await expect(original).toBeChecked()
  let turns = 0
  async function ask(route: string, name: string, tokens: number) {
    await learner.goto('/student/ai/ask')
    const message = 'How should I greet a friend in the morning on day ' + ++turns + '?'
    const field = learner.locator('.ai-ask-bar textarea')
    await field.fill(message)
    await field.press('Enter')
    await expect(learner.locator('.ai-thread .ai-answer').last()).toHaveText(answer)
    expect(requests.at(-1)).toContain(message)
    expect(requests.at(-1)).toContain(name)
    const record = () =>
      fixtureSql(
        "SELECT provider_name,model_name,token_count,status FROM ai_usage_logs WHERE feature_key='CHAT_TUTOR' AND user_id=" +
          uid +
          ' ORDER BY id DESC LIMIT 1',
      ).trim()
    await expect.poll(record).toBe([route, name, tokens, 'SUCCESS'].join('\t'))
    await learner.reload()
    await learner.getByTestId('open-chat-history').click()
    const history = learner.getByTestId('chat-history')
    const saved = history.locator('details').filter({ hasText: message })
    await saved.locator('summary').click()
    await expect(saved.locator('.ai-answer')).toHaveText(answer)
    await learner.keyboard.press('Escape')
  }
  try {
    await custom.check()
    for (const route of ['anthropic', 'openai-compatible', 'deepseek', 'openai']) {
      await provider.selectOption(route)
      const url = 'http://127.0.0.1:' + E2E_PROVIDER_PORT + '/' + route
      const name = 'local-' + route
      await base.fill(url)
      await modelName.fill(name)
      await key.fill('local-protocol-test-only')
      if (route === 'anthropic') {
        for (const level of ['low', 'medium', 'high', 'xhigh', 'max', '', 'high']) {
          await effort.selectOption(level)
          await saveAndWait(save)
          await page.reload()
          await expect(effort).toHaveValue(level)
          await expect(key).toHaveValue('')
        }
      } else {
        await expect(effort).toHaveCount(0)
        await saveAndWait(save)
        await page.reload()
      }
      await expect(custom).toBeChecked()
      await expect(provider).toHaveValue(route)
      await expect(base).toHaveValue(url)
      await expect(modelName).toHaveValue(name)
      await expect(key).toHaveValue('')
      await expect(chat.getByTestId('ai-provider-key-hint')).toContainText('…only')
      const probe = page.waitForResponse('**/admin/ai/providers/CHAT_TUTOR/test')
      await chat.getByTestId('ai-provider-test').click()
      expect((await resultOf<AdminAiProviderTestResult>(probe)).ok).toBe(true)
      await expect(chat.getByTestId('ai-provider-test-detail')).toHaveCount(0)
      await ask(route, name, route === 'anthropic' ? 28 : route === 'openai' ? 25 : 24)
      const sent = JSON.parse(requireFixture(requests.at(-1), 'local model request')) as {
        output_config?: { effort: string }
      }
      if (route === 'anthropic') expect(sent.output_config?.effort).toBe('high')
      else expect(sent.output_config).toBeUndefined()
    }
  } finally {
    await page.reload()
    await original.check()
    if (await save.isEnabled()) await saveAndWait(save)
    await page.reload()
    await expect(original).toBeChecked()
  }
  await ask('openai', 'local-test-model', 25)
  expect(
    Number(fixtureSql("SELECT COUNT(*) FROM ai_usage_logs WHERE feature_key='CHAT_TUTOR' AND user_id=" + uid)),
  ).toBe(turns)
})

test('missing pinyin or translation retains the unsent line and never completes the conversation early', async ({
  page,
}) => {
  await useLocalSpeech(page, 'success')
  const learner = await registerStudent(page, 'Conversation Recovery', 'retry-talk')
  await postponeSetup(page)
  const uid = userId(learner.email)
  await page.goto('/student/ai/talk')
  const field = page.locator('.ai-talk-type input')
  const current = page.getByTestId('ai-talk-line')
  const end = page.getByTestId('ai-talk-end')
  const problem = page.locator('.ai-talk').getByRole('alert')
  const history = () =>
    fixtureSql(
      "SELECT status FROM ai_usage_logs WHERE feature_key='XIAOMEI_CONVERSATION' AND user_id=" + uid + ' ORDER BY id',
    )
      .trim()
      .split(/\s+/)
  const opening = await current.innerText()
  await field.fill('你好')
  try {
    for (const missing of ['pinyin', 'translation'] as const) {
      model.omitReplyField = missing
      const reply = page.waitForResponse('**/ai/conversation/reply')
      await field.press('Enter')
      const result = await resultOf<XiaomeiReply>(reply)
      expect(result.status).toBe('FAILED')
      expect(result.reply).toBeNull()
      await expect(problem).toContainText(/incomplete/i)
      await expect(field).toHaveValue('你好')
      await expect(current).toHaveText(opening)
      await expect(end).toBeDisabled()
      await expect(page.getByTestId('ai-talk-summary')).toHaveCount(0)
    }
  } finally {
    model.omitReplyField = null
  }
  expect(history()).toEqual(['FAILED', 'FAILED'])
  await field.press('Enter')
  await expect(current).toHaveText('你喝什么？')
  await expect(problem).toHaveCount(0)
  await expect(end).toBeDisabled()
  await field.fill('我喝茶')
  await field.press('Enter')
  await expect(current).toHaveText('好喝吗？')
  await end.click()
  const summary = page.getByTestId('ai-talk-summary')
  await expect(summary).toContainText('You used a complete sentence about tea.')
  await expect.poll(history).toEqual(['FAILED', 'FAILED', 'SUCCESS', 'SUCCESS', 'SUCCESS'])
  await summary.locator('.ai-summary-head button').click()
  await expect(field).toHaveValue('')
  await expect(end).toBeDisabled()
})

test('the last daily reply keeps the transcript through an offline notes read and a next-day summary', async ({
  page,
  expectedConsoleErrors,
}) => {
  await useLocalSpeech(page, 'success')
  const learner = await registerStudent(page, 'Daily Conversation', 'talk-limit')
  const uid = userId(learner.email)
  await postponeSetup(page)
  await page.goto('/student/ai/talk')
  const input = page.locator('.ai-talk-type input')
  const line = page.getByTestId('ai-talk-line')
  const blocked = page.getByTestId('ai-blocked')
  const quota = () => Number(fixtureSql('SELECT day_count FROM ai_usage_quota_counters WHERE user_id=' + uid))
  await input.fill('你好')
  await input.press('Enter')
  await expect(line).toHaveText('你喝什么？')
  expect(quota()).toBe(1)
  fixtureSql('UPDATE ai_usage_quota_counters SET day_count=99 WHERE user_id=' + uid)
  await input.fill('我喝茶')
  await input.press('Enter')
  await expect(line).toHaveText('好喝吗？')
  await expect(blocked).toBeVisible()
  expect(quota()).toBe(100)
  const count = requests.length
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/ai/conversation/memory')
  await page.getByTestId('ai-talk-end').click()
  const summary = page.getByTestId('ai-talk-summary')
  const retry = summary.getByRole('button', { name: 'Try again' })
  await expect(summary).toContainText('Summaries aren’t available right now.')
  await expect(summary.locator('.ai-transcript')).toContainText('我喝茶')
  const error = summary.locator('.field-error')
  await expect(error).toBeVisible()
  const notes = page.waitForResponse('**/ai/conversation/memory')
  await retry.click()
  expect((await notes).status()).toBe(200)
  await expect(error).toHaveCount(0)
  await expect(summary.getByTestId('ai-summary-memory')).toBeVisible()
  await page.getByTestId('ai-check-availability').click()
  await expect(page.getByTestId('ai-still-unavailable')).toBeVisible()
  expect(requests).toHaveLength(count)
  expect(quota()).toBe(100)
  fixtureSql(
    'UPDATE ai_usage_quota_counters SET minute_started_at=NOW()-INTERVAL 1 DAY,usage_day=usage_day-INTERVAL 1 DAY WHERE user_id=' +
      uid,
  )
  await page.getByTestId('ai-check-availability').click()
  await expect(blocked).toBeHidden()
  await retry.click()
  await expect(summary).toContainText('You used a complete sentence about tea.')
  await expect(summary.getByTestId('ai-memory-note')).toContainText('I drink tea.')
  await expect(summary.locator('.ai-transcript')).toContainText('好喝吗？')
  expect(quota()).toBe(1)
  expect(requests).toHaveLength(count + 1)
  await summary.locator('.ai-summary-head button').click()
  await expect(input).toHaveValue('')
  await expect(page.getByTestId('ai-talk-end')).toBeDisabled()
})
