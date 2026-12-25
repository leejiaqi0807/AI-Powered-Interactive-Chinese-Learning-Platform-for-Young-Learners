import { once } from 'node:events'
import { createServer } from 'node:http'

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
} from '../src/types/ai'
import type { PageResponse } from '../src/types/api'
import type { AuditEntry } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_PROVIDER_PORT, NEW_STUDENT_PASSWORD } from './accounts'
import { useLocalSpeech } from './localSpeech'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  createDraftLesson,
  expect,
  loseNextReply,
  registerStudent,
  requireFixture,
  resultOf,
  signIn,
  signOut,
  test,
  vary,
} from './support'

// Only the model is simulated. The provider client, SSE, storage, reports and notifications use the real stack.
const failed = 'Please explain the first tone.'
const question = 'Which greeting is used in the morning?'
const answer = '早上好 means good morning.'
const requests: string[] = []
const abandoned = 'Is this answer still wanted?'
const lateAnswer = Promise.withResolvers<void>()
const provider = createServer((req, res) => {
  let body = ''
  req.setEncoding('utf8')
  req.on('data', (chunk: string) => (body += chunk))
  req.on('end', async () => {
    if (req.url !== '/v1/responses' || req.method !== 'POST') {
      res.writeHead(404).end()
      return
    }
    requests.push(body)
    if (body.includes(failed)) {
      res.writeHead(503).end()
      return
    }
    // The cancellation test releases this answer after the server records that the learner left.
    if (body.includes(abandoned)) {
      await lateAnswer.promise
      if (res.destroyed) return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    let text = answer
    if (body.includes('literal reference text'))
      text = JSON.stringify({
        status: 'READABLE',
        score: 88,
        headline: 'Check the proportions',
        feedback: 'The left side is wide.',
        tip: 'Leave space for 子.',
      })
    if (body.includes('Generate a short beginner Mandarin quiz'))
      text = JSON.stringify({
        title: 'Greetings',
        questions: [
          {
            questionText: 'Which word means hello?',
            questionType: 'MULTIPLE_CHOICE',
            options: ['你好', '谢谢', '明天'],
            correctAnswer: '你好',
          },
        ],
      })
    if (body.includes('Write a short beginner Mandarin story'))
      text = JSON.stringify({
        title: '喝茶',
        titleTranslation: 'Drinking tea',
        lines: [
          { chinese: '早上好！', pinyin: 'Zǎoshang hǎo!', translation: 'Good morning!' },
          { chinese: '我喝茶。', pinyin: 'Wǒ hē chá.', translation: 'I drink tea.' },
          { chinese: '你喝水。', pinyin: 'Nǐ hē shuǐ.', translation: 'You drink water.' },
          { chinese: '再见！', pinyin: 'Zàijiàn!', translation: 'Goodbye!' },
        ],
        vocabularyList: [
          ['喝', 'hē', 'drink', 'minum'],
          ['茶', 'chá', 'tea', 'teh'],
          ['水', 'shuǐ', 'water', 'air'],
          ['我', 'wǒ', 'I', 'saya'],
        ].map(([chineseWord, pinyin, englishMeaning, bahasaMelayuMeaning]) => ({
          chineseWord,
          pinyin,
          englishMeaning,
          bahasaMelayuMeaning,
        })),
        comprehensionQuestions: [
          { question: 'When is it?', options: ['Morning', 'Noon', 'Evening'], answer: 'Morning' },
          { question: 'What do I drink?', options: ['Coffee', 'Tea', 'Milk'], answer: 'Tea' },
        ],
      })
    if (body.includes('Reply as Xiaomei.'))
      text = JSON.stringify({
        reply: body.includes('我喝茶')
          ? { chinese: '好喝吗？', pinyin: 'Hǎo hē ma?', translation: 'Is it good?' }
          : { chinese: '你喝什么？', pinyin: 'Nǐ hē shénme?', translation: 'What do you drink?' },
      })
    if (body.includes('The learner has ended the conversation.'))
      text = JSON.stringify({
        goodbye: { chinese: '再见！', pinyin: 'Zàijiàn!', translation: 'Goodbye!' },
        feedback: 'You used a complete sentence about tea.',
        newExpressions: [{ chinese: '你喝什么？', pinyin: 'Nǐ hē shénme?', translation: 'What do you drink?' }],
        wordsUsed: [{ chinese: '茶', pinyin: 'chá', translation: 'Tea' }],
        remember: ['I drink tea.'],
      })
    res.end(completed(text))
  })
})

function completed(text: string): string {
  return JSON.stringify({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    usage: { total_tokens: 25 },
  })
}

test.beforeAll(async () => {
  provider.listen(E2E_PROVIDER_PORT, '127.0.0.1')
  await once(provider, 'listening')
})
test.afterAll(() => {
  provider.close()
  provider.closeAllConnections()
})

test('a failed turn stays out of history and a saved answer can be reviewed after clearing the chat', async ({
  page,
}) => {
  const note = 'Please include the pronunciation for this phrase.'
  const reply = 'The pronunciation is zǎo shang hǎo.'
  await signIn(page, E2E_ACCOUNTS.student, '/student/ai/ask')
  const input = page.locator('.ai-ask-bar textarea')
  await page.locator('.ai-topics button').first().click()
  await expect(input).toBeFocused()
  await expect(input).not.toHaveValue('')
  await input.fill(failed)
  await input.press('Enter')
  await expect(page.locator('.ai-answer.is-problem')).toBeVisible()
  await expect(input).toHaveValue(failed)
  await input.fill(question)
  await page.locator('.ai-ask-bar [type=submit]').click()
  await expect(page.locator('.ai-thread .ai-answer').last()).toHaveText(answer)
  expect(requests.some((body) => body.includes(failed))).toBeTruthy()
  expect(requests.at(-1)).toContain(question)
  expect(requests.at(-1)).not.toContain(failed)
  await page.reload()
  await page.getByTestId('open-chat-history').click()
  const history = page.getByTestId('chat-history')
  await history.locator('summary').filter({ hasText: question }).click()
  await expect(history).not.toContainText(failed)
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
  await page.route('**/ai/conversation/summary*', (route) => route.abort('connectionreset'), { times: 1 })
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
  test.setTimeout(45000)
  page.setDefaultTimeout(10000)
  const name = 'Report Recovery'
  const email = await registerStudent(page, name, 'chat-receipt')
  await expect(page).toHaveURL('/student/setup')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/ai/reports?*', (route) => route.abort('connectionreset'), { times: 1 })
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
  await signOut(page, { name, email, password: NEW_STUDENT_PASSWORD })
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai?report=' + ids[0])
  const detail = page.getByTestId('admin-ai-report-detail')
  for (const text of [prompt, answer, note]) await expect(detail).toContainText(text)
  const explanation = 'No action required after reviewing the saved question.'
  await detail.getByRole('textbox').fill(explanation)
  await detail.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(detail).toContainText(explanation)
  await expect(detail.getByRole('textbox')).toHaveCount(0)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, { name, email, password: NEW_STUDENT_PASSWORD }, '/student/notifications')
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
  test.setTimeout(55000)
  page.setDefaultTimeout(10000)
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/1/lessons/1')
  const phrase = page.locator('.key-phrase-chinese').first()
  const target = await phrase.innerText()
  const photo = { name: 'practice.png', mimeType: 'image/png', buffer: await phrase.screenshot() }
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/ai/practice-checks/lessons', (route) => route.abort('connectionreset'), { times: 1 })
  await page.route('**/ai/practice-checks?*', (route) => route.abort('connectionreset'), { times: 1 })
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
  page.setDefaultTimeout(9500)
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
  page.setDefaultTimeout(9000)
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
  await page.route('**/api/v1/admin' + path, (route) => route.abort('connectionreset'), { times: 1 })
  await discard.click()
  await expect(page.getByRole('alert')).toContainText('Your draft is still here.')
  await expect(page.getByRole('button', { name: 'Retry saving' })).toBeEnabled()
  await discard.click()
  await expect(discard).toBeHidden()
  await expect(page.getByTestId('quiz-question')).toHaveCount(1, { timeout: 3500 })
  await expect(page.getByTestId('quiz-question')).toContainText(draft.text)
  await expect(page.getByTestId('ai-draft-tag')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('quiz-question')).toHaveCount(1)
  expect(await persisted()).toEqual(actual)
})

test('cancelling a report on the AI-assisted plan preserves the learner plan', async ({ page }) => {
  page.setDefaultTimeout(9500)
  await signIn(page, E2E_ACCOUNTS.student, '/student/progress/plan')
  const report = page.getByTestId('plan-report')
  await report.click()
  const form = page.getByTestId('ai-report-dialog')
  await form.getByRole('textbox').fill('Keep this plan, no report needed.')
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(form).toBeHidden()
  await page.reload()
  await expect(report).toBeEnabled()
  await expect(page.getByTestId('plan-reported')).toHaveCount(0)
})

test('reading earlier turns pauses following and Latest message returns to the end before clearing history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  // Four consecutive replies need an independent quota, even when all provider cases run within a minute.
  await registerStudent(page, 'Thread Reader', 'thread-reader')
  await expect(page).toHaveURL('/student/setup')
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
  const name = 'Stopped Question'
  const email = await registerStudent(page, name, 'chat-stop')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/ai/ask')
  const input = page.locator('.ai-ask-bar textarea')
  const sent = requests.length
  try {
    await input.fill(abandoned)
    await input.press('Enter')
    await expect.poll(() => requests.length).toBe(sent + 1)
    expect(requests.at(-1)).toContain(abandoned)
    await page.getByTestId('ai-ask-stop').click()
    await expect(input).toHaveValue(abandoned)
    await expect(page.locator('.ai-message')).toHaveCount(0)

    // The browser can show the composer again before the server detects the closed stream.
    const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
    const log = API_BASE_URL + '/admin/ai/usage-logs?featureType=CHAT_TUTOR&status=FAILED'
    await expect
      .poll(async () => (await resultOf<PageResponse<AdminAiUsageLogResponse>>(request.get(log, { headers }))).items)
      .toContainEqual(expect.objectContaining({ userName: name, errorSummary: 'Stopped before the answer arrived.' }))
  } finally {
    lateAnswer.resolve()
  }

  await input.fill(question)
  await input.press('Enter')
  await expect(page.locator('.ai-thread .ai-answer')).toHaveText(answer)
  expect(requests).toHaveLength(sent + 2)
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const { items } = await resultOf<PageResponse<AiChatTurn>>(
    request.get(`${API_BASE_URL}/ai/chat/history`, { headers }),
  )
  expect(items.map((item) => item.question)).toEqual([question])
})

/** Offers live calls and replaces the video embed with a local one that reports `events` when a call starts. */
async function stubLiveCalls(page: Page, events: string[]): Promise<void> {
  await vary(page, 'public/platform-settings', { liveVideoDeploymentId: 'local-preview' })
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
  // Exercise the real call controls with an inert local implementation of the embed lifecycle.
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
  await expect(page.locator('tavus-embed')).toHaveAttribute('deployment-id', 'local-preview')
  await expect(page.locator('.ai-talk-live-controls [role=status]')).toHaveText('Live with Xiaomei')
  // The first thing the learner says is what counts as this week's talk; a second line sends nothing more.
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
})
