import { randomUUID } from 'node:crypto'
import type { Locator } from '@playwright/test'

import type { StudentAiResponseReportResponse } from '../src/types/ai'
import type { QuizResult, StudentClass } from '../src/types/classes'
import type { LessonResult } from '../src/types/learn'
import type { LearnerConversation, SupportQueueResponse, SupportRequestCreated } from '../src/types/ops'
import type { HomeView, LearningPlan } from '../src/types/plan'
import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { AMIRA, classNamed, joinFirstLesson, signInAmira, submitClassQuiz } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONFLICT,
  CONNECTION_RESET,
  expect,
  expectNativeSubmitBlocked,
  registerStudent,
  requireFixture,
  resultOf,
  signIn,
  test,
  toast,
  vary,
} from './support'

// Desktop interactions that span multiple pages or depend on a second user's update.
async function expectCopyableDraft(field: Locator, text: string): Promise<void> {
  await expect(field).toHaveValue(text)
  await expect(field).toHaveJSProperty('readOnly', true)
  await field.click()
  await field.press('ControlOrMeta+a')
  await expect(field).toHaveJSProperty('selectionStart', 0)
  await expect(field).toHaveJSProperty('selectionEnd', text.length)
  await field.press('Backspace')
  await expect(field).toHaveValue(text)
}

test('Account leads to password recovery and to the five information pages', async ({ page }) => {
  await signInAmira(page, '/student/account')
  const forgot = page.getByRole('link', { name: 'Forgot your password?' })
  await forgot.click()
  await expect(page).toHaveURL('/forgot-password')
  await expect(page.locator('#forgot-email')).toHaveValue(AMIRA.email)
  await page.getByRole('link', { name: 'Open Account' }).click()
  await expect(page).toHaveURL('/student/account')
  const email = page.locator('#account-email')
  await expect(email).toHaveJSProperty('readOnly', true)
  await page.locator('#account-name').press('Tab')
  await expect(email).toBeFocused()
  await expect(email).not.toHaveCSS('box-shadow', 'none')
  await email.click()
  await email.press('Backspace')
  await expect(email).toHaveValue(AMIRA.email)

  for (const [name, path] of [
    ['Help', '/help'],
    ['Safety', '/safety'],
    ['Privacy', '/privacy'],
    ['Terms', '/terms'],
    ['Responsible AI', '/responsible-ai'],
  ] as const) {
    await page.locator('.account-links').getByRole('link', { name }).click()
    await expect(page).toHaveURL(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.goBack()
  }
})

test('an administrator moves a lesson earlier and back, and gives a quiz question its hint', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/classes/1')
  const unit = page.getByTestId('class-unit').first()
  const titles = () => unit.getByTestId('class-lesson').locator('.row-list-title').allInnerTexts()
  const earlier = unit.locator('[data-testid^="move-earlier-"]')
  await expect(earlier.first()).toBeVisible()
  const before = await titles()
  await earlier.first().click()
  await expect.poll(titles).toEqual([before[1], before[0], ...before.slice(2)])
  await page.reload()
  await expect.poll(titles).toEqual([before[1], before[0], ...before.slice(2)])
  await earlier.first().click()
  await expect.poll(titles).toEqual(before)

  await page.goto('/admin/content?q=At+the+Airport')
  await page
    .getByRole('link', { name: /At the Airport/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/lessons\/\d+/)
  await page.goto(new URL(page.url()).pathname.replace(/\/$/, '') + '/quiz')
  const edit = page.getByTestId('quiz-question').first().getByRole('button', { name: /^Edit/ })
  await edit.click()
  const hint = page.getByRole('dialog').getByLabel('Hint (optional)')
  await hint.fill('It is what you show at the border.')
  await page.getByTestId('question-save').click()
  await expect(toast(page, 'Question saved.')).toBeVisible()
  await page.reload()
  await edit.click()
  await expect(hint).toHaveValue('It is what you show at the border.')
  await page.keyboard.press('Escape')
  await page.getByTestId('discard-changes').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('discard-changes')).toBeHidden()
})

test('Xiaomei’s notes stay in sync across tabs through Forget and Undo while replies are off', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 500\b/)
  await signInAmira(page, '/student/ai/talk')
  const notes = page.getByTestId('ai-talk-memory')
  await page.route(
    '**/api/v1/ai/conversation/memory',
    (route) => route.fulfill({ status: 500, json: { success: false } }),
    { times: 1 },
  )
  await page.getByTestId('ai-talk-notes').click()
  await expect(notes.getByRole('alert')).toContainText('having trouble right now')
  await notes.getByRole('button', { name: 'Try again' }).click()
  await expect(notes).toContainText(/\S.* \(your plan\)/)
  const remembered = await notes.innerText()
  const other = await page.context().newPage()
  await other.goto(page.url())
  await other.getByTestId('ai-talk-notes').click()
  const otherNotes = other.getByTestId('ai-talk-memory')
  await expect(otherNotes).toHaveText(remembered, { useInnerText: true })

  await notes.getByRole('button', { name: /^Forget/ }).click()
  await expect(notes).toContainText('Nothing for now.')
  await expect(otherNotes).toContainText('Nothing for now.')
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(notes).toHaveText(remembered, { useInnerText: true })
  await expect(otherNotes).toHaveText(remembered, { useInnerText: true })
  await page.getByTestId('ai-talk-notes').click()
  await expect(notes).toBeHidden()
})

test('a finished path leads to Practice, and a quiz of a class that was left leads to Find classes', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  await signInAmira(page)
  await vary<LearningPlan>(page, 'students/plan', ({ progress }) => ({
    pathFinished: true,
    progress: { ...progress, lessonsAdded: false },
  }))
  await page.goto('/student/progress/plan')
  await page.getByTestId('plan-path-finished').getByRole('link', { name: 'Open Practice' }).click()
  await expect(page).toHaveURL(/\/student\/practice\//)
  await page.context().clearCookies()

  const name = 'Left Class'
  const email = await registerStudent(page, name, 'left-class')
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const classes = API_BASE_URL + '/students/classes'
  const classId = await classNamed(request, 'Everyday Conversations')
  const { quiz } = await joinFirstLesson(request, headers, classId)
  await resultOf(request.post(`${classes}/${classId}/leave`, { headers }))
  expectedConsoleErrors.push(CONFLICT)
  await page.goto('/student/quiz/' + quiz.id)
  await page.locator('main').getByRole('link', { name: 'Find classes' }).click()
  await expect(page).toHaveURL('/student/classes/find')
})

test('a reply overtaken by the other side is kept to copy, for the learner and for support', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const name = 'Overtaken Reply'
  const email = await registerStudent(page, name, 'overtaken')
  await expect(page).toHaveURL('/student/setup')
  const learner = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const mine = API_BASE_URL + '/users/me/support'
  const queue = API_BASE_URL + '/admin/support'
  const open = async (subject: string) => {
    const { number } = await resultOf<SupportRequestCreated>(
      request.post(mine, {
        headers: learner,
        multipart: { topic: 'LEARNING', subject, message: 'How do I type tones?', operationId: randomUUID() },
      }),
    )
    const found = await resultOf<SupportQueueResponse>(
      request.get(`${queue}?status=OPEN&q=${number}`, { headers: admin }),
    )
    return requireFixture(
      found.requests.items.find((item) => item.number === number),
      `support request ${number}`,
    )
  }

  const first = await open('Closed by support')
  await resultOf(request.post(`${queue}/${first.id}/replies`, { headers: admin, data: { body: 'Use the tone bar.' } }))
  await page.goto('/student/support')
  await page.getByTestId('support-help').click()
  await expect(page).toHaveURL('/help')
  await page.goto('/student/support?request=' + first.number)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await page.locator('#ticket-body').fill('Where is the tone bar?')
  await resultOf(request.post(`${queue}/${first.id}/solve`, { headers: admin }))
  await page.getByTestId('ticket-send').click()
  await expectCopyableDraft(page.locator('#ticket-draft'), 'Where is the tone bar?')

  const second = await open('Closed by the learner')
  await page.context().clearCookies()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support?request=' + second.id)
  await page.getByTestId('admin-support-reply').fill('It is above the keyboard.')
  const { messages, request: ticket } = await resultOf<LearnerConversation>(
    request.get(`${mine}/${second.number}`, { headers: learner }),
  )
  await resultOf(
    request.post(`${mine}/${second.number}/solve`, {
      headers: learner,
      params: {
        operationId: randomUUID(),
        lastMessageId: requireFixture(messages.at(-1), 'last message').id,
        expectedUpdatedAt: ticket.updatedAt,
      },
    }),
  )
  await page.getByTestId('admin-support-send').click()
  await expectCopyableDraft(page.locator('#admin-support-draft'), 'It is above the keyboard.')
})

test('a note for an AI report another admin decided meanwhile is kept to copy', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
  const name = 'Report Race'
  const email = await registerStudent(page, name, 'report-race')
  await expect(page).toHaveURL('/student/setup')
  const learner = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const { id } = await resultOf<StudentAiResponseReportResponse>(
    request.post(API_BASE_URL + '/ai/reports', {
      headers: learner,
      params: { operationId: randomUUID() },
      data: {
        featureKey: 'STORY_GENERATOR',
        reasonCategory: 'INCORRECT_CONTENT',
        description: 'The pinyin of the second line is wrong.',
        aiResponseSnapshot: '他喝茶。 tā hē chā.',
      },
    }),
  )
  await page.context().clearCookies()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai?report=' + id)
  const detail = page.getByTestId('admin-ai-report-detail')
  await detail.locator('textarea').fill('Corrected: chá has the second tone.')
  await resultOf(
    request.post(`${API_BASE_URL}/admin/ai/reports/${id}/review`, {
      headers: admin,
      data: { status: 'RESOLVED', reviewerNote: 'Thank you, 茶 is chá.' },
    }),
  )
  await detail.getByRole('button', { name: 'Resolve' }).click()
  await expect(detail).toContainText('Thank you, 茶 is chá.')
  await expectCopyableDraft(detail.locator('textarea'), 'Corrected: chá has the second tone.')
})

test('a finished plan, path or class and SparkBot’s offer lead on', async ({ page }) => {
  await signInAmira(page)
  await vary<LearningPlan>(page, 'students/plan', ({ progress }) => ({
    pathFinished: false,
    aiAssisted: false,
    sparkBotCanHelp: true,
    progress: { ...progress, status: 'COMPLETE', lessonsAdded: false },
  }))
  await page.goto('/student/progress/plan')
  const drawer = page.getByRole('dialog')
  for (const control of [
    page.getByTestId('plan-complete').getByRole('button', { name: 'Set a new goal' }),
    page.getByTestId('plan-ask-sparkbot'),
  ]) {
    await control.click()
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  }

  await vary<HomeView>(page, 'students/home', ({ today }) => ({ next: null, today: { ...today, dailyReview: null } }))
  await page.goto('/student/home')
  await page.getByTestId('home-next').getByRole('link', { name: 'Open Practice' }).click()
  await expect(page).toHaveURL(/\/student\/practice\//)
  await page.goto('/student/learn')
  await page.getByTestId('practise-card').getByRole('link', { name: 'Open Revision' }).click()
  await expect(page).toHaveURL('/student/practice/revision')

  await vary<StudentClass>(page, 'students/classes/1', { nextStep: null })
  await page.goto('/student/classes/1')
  await page.getByTestId('class-next').getByRole('link', { name: 'Find classes' }).click()
  await expect(page).toHaveURL('/student/classes/find')
})

test('a review that can still pay today offers another try at once', async ({ page }) => {
  await registerStudent(page, 'Second Try', 'second-try')
  await expect(page).toHaveURL('/student/setup')
  await vary<LessonResult>(page, 'students/learn/lessons/1/complete*', {
    dailyReview: { outcome: 'OPEN', xp: 10, dailyLimit: 3 },
  })
  await page.goto('/student/learn/lessons/1')
  const again = page.getByTestId('lesson-review-again')
  const said = page.getByTestId('say-done')
  const next = page.getByTestId('continue')
  while (!(await again.isVisible())) {
    await page.getByTestId('skip').or(said).click()
    await next.or(again).waitFor()
    if (await next.isVisible()) await next.click()
    await page.getByTestId('skip').or(said).or(again).waitFor()
  }
  await again.click()
  await expect(page.getByTestId('skip')).toBeVisible()
})

test('a wrong answer’s recording plays in the results, and a quiz of an archived lesson leads to the classes', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET, CONFLICT)
  const name = 'Quiz Results'
  const email = await registerStudent(page, name, 'quiz-results')
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const { quiz } = await joinFirstLesson(request, headers, 1)
  const attemptId = await submitClassQuiz(request, headers, quiz.id)
  // The first options are not all wrong, and only wrong answers are gone through.
  await vary<QuizResult>(page, 'students/classes/quiz-attempts/' + attemptId, ({ questions: reviewed }) => ({
    questions: reviewed.map((question) => ({ ...question, correct: false })),
  }))

  // The recording is on another site: here it only has to be asked for, and its loss has to be told.
  await page.route(/translate_tts/, (route) => route.abort('failed'))
  await page.goto(`/student/quiz/${quiz.id}/attempts/${attemptId}`)
  await page.getByRole('button', { name: 'Play audio' }).click()
  await expect(page.locator('.quiz-review-item').getByRole('alert')).toBeVisible()

  await page.route(`**/students/classes/quizzes/${quiz.id}/attempts`, (route) =>
    route.fulfill({
      status: 409,
      json: { success: false, message: 'This lesson is no longer available. Your progress is kept.' },
    }),
  )
  await page.goto('/student/quiz/' + quiz.id)
  await page.locator('.state-panel').getByRole('link', { name: 'Classes' }).click()
  await expect(page).toHaveURL('/student/classes')
})

test('a chosen screenshot can be taken back, and a new confirmation link is asked for where the old one failed', async ({
  page,
  expectedConsoleErrors,
}) => {
  await registerStudent(page, 'Changed Mind', 'changed-mind')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/support')
  await page.getByTestId('new-ticket').click()
  const file = page.locator('input[type="file"]')
  await file.setInputFiles({ name: 'page.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await expect(page.getByText('page.png')).toBeVisible()
  await page.getByTestId('ticket-file-remove').click()
  await expect(page.getByText('page.png')).toBeHidden()

  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
  await page.goto('/confirm-email?kind=signup&token=not-a-link')
  await page.getByTestId('confirm-email-send').click()
  await expect(page.getByTestId('confirm-email-sent')).toContainText('Email confirmation is currently unavailable')
  await expect(page.getByTestId('confirm-email-send')).toBeHidden()
})

test('an account page without its settings can be read again or left, and recovery leads to support', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signInAmira(page)
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of (400|500)\b/)
  const settings = '**/api/v1/users/me/account'
  await page.route(settings, (route) => route.fulfill({ status: 500, json: { success: false } }))
  await page.goto('/student/account')
  await page.locator('.state-panel').getByRole('button', { name: 'Try again' }).click()
  await page.getByTestId('account-sign-out').click()
  await expect(page).toHaveURL('/')

  await page.goto('/reset-password?token=not-a-link')
  await page.getByTestId('link-contact').getByRole('link').click()
  await expect(page).toHaveURL('/help#contact')

  // Mail is off here, so the page is told that it works and that the request was taken.
  await vary(page, 'public/platform-settings', { emailDeliveryAvailable: true })
  await page.route('**/api/v1/auth/forgot-password*', (route) =>
    route.fulfill({ json: { success: true, message: 'Sent.', data: null } }),
  )
  await page.goto('/forgot-password')
  await page.locator('#forgot-email').fill(AMIRA.email)
  await page.getByTestId('forgot-submit').click()
  await page.getByTestId('forgot-contact').getByRole('link').click()
  await expect(page).toHaveURL('/help#contact')
})

test('level check questions are found by their Chinese and by their status', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
  const rows = page.getByTestId('question-row')
  const search = page.getByTestId('question-search')
  await search.fill('谢谢')
  await search.press('Enter')
  await expectNativeSubmitBlocked(page.getByRole('search').filter({ has: search }))
  await expect(search).toHaveValue('谢谢')
  await expect(rows.first()).toContainText('谢谢')
  await expect(rows.filter({ hasNotText: '谢谢' })).toHaveCount(0)
  await page.getByTestId('question-status').selectOption({ label: 'Draft' })
  await page.getByTestId('questions-clear').click()
  await expect(search).toHaveValue('')
  await expect(rows.first()).toBeVisible()
})
