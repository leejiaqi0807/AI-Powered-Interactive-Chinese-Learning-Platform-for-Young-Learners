import { randomUUID } from 'node:crypto'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { AMIRA, signInAmira } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONFLICT,
  expect,
  registerStudent,
  resultOf,
  signIn,
  test,
  toast,
} from './support'

// The controls no other journey operates (see controlAudit.ts), so that every button, link and field is used for real.

test('Account leads to password recovery and to the five information pages', async ({ page }) => {
  await signInAmira(page, '/student/account')
  const forgot = page.getByRole('link', { name: 'Forgot your password?' })
  await forgot.click()
  await expect(page).toHaveURL('/forgot-password')
  await expect(page.locator('#forgot-email')).toHaveValue(AMIRA.email)
  await page.getByRole('link', { name: 'Open Account' }).click()
  await expect(page).toHaveURL('/student/account')
  await expect(page.locator('#account-email')).toHaveJSProperty('readOnly', true)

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

test('what Xiaomei remembers can be read, forgotten and brought back while she cannot reply', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 500\b/)
  await signInAmira(page, '/student/ai/talk')
  const notes = page.getByTestId('ai-talk-memory')
  let failed = false
  await page.route('**/api/v1/ai/conversation/memory', (route) => {
    if (failed) return route.continue()
    failed = true
    return route.fulfill({ status: 500, json: { success: false } })
  })
  await page.getByTestId('ai-talk-notes').click()
  await expect(notes.getByRole('alert')).toContainText('having trouble right now')
  await notes.getByRole('button', { name: 'Try again' }).click()
  await expect(notes).toContainText(/\S.* \(your plan\)/)
  const remembered = await notes.innerText()
  await notes.getByRole('button', { name: /^Forget/ }).click()
  await expect(notes).toContainText('Nothing for now.')
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(notes).toHaveText(remembered, { useInnerText: true })
  await page.getByTestId('ai-talk-notes').click()
  await expect(notes).toBeHidden()
})

test('a finished path leads to Practice, and a quiz of a class that was left leads to Find classes', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  await signInAmira(page)
  await page.route('**/api/v1/students/plan', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    json.data.pathFinished = true
    json.data.progress.lessonsAdded = false
    await route.fulfill({ response, json })
  })
  await page.goto('/student/progress/plan')
  await page.getByTestId('plan-path-finished').getByRole('link', { name: 'Open Practice' }).click()
  await expect(page).toHaveURL(/\/student\/practice\//)
  await page.context().clearCookies()

  const name = 'Left Class'
  const email = await registerStudent(page, name, 'left-class')
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const classes = API_BASE_URL + '/students/classes'
  const { items } = await resultOf(request.get(API_BASE_URL + '/public/classes?page=0&size=20'))
  const classId = items.find((item: { title: string }) => item.title === 'Everyday Conversations').id
  await resultOf(request.post(`${classes}/${classId}/join`, { headers, params: { requestId: randomUUID() } }))
  const { units } = await resultOf(request.get(`${classes}/${classId}`, { headers }))
  const { quiz } = await resultOf(request.get(`${classes}/lessons/${units[0].lessons[0].id}`, { headers }))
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
    const { number } = await resultOf(
      request.post(mine, {
        headers: learner,
        multipart: { topic: 'LEARNING', subject, message: 'How do I type tones?', operationId: randomUUID() },
      }),
    )
    const found = await resultOf(request.get(`${queue}?status=OPEN&q=${number}`, { headers: admin }))
    return { number, id: found.requests.items[0].id }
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
  const kept = page.locator('#ticket-draft')
  await expect(kept).toHaveValue('Where is the tone bar?')
  await expect(kept).toHaveJSProperty('readOnly', true)

  const second = await open('Closed by the learner')
  await page.context().clearCookies()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support?request=' + second.id)
  await page.getByTestId('admin-support-reply').fill('It is above the keyboard.')
  const { messages, request: ticket } = await resultOf(request.get(`${mine}/${second.number}`, { headers: learner }))
  await resultOf(
    request.post(`${mine}/${second.number}/solve`, {
      headers: learner,
      params: {
        operationId: randomUUID(),
        lastMessageId: messages.at(-1).id,
        expectedUpdatedAt: ticket.updatedAt,
      },
    }),
  )
  await page.getByTestId('admin-support-send').click()
  await expect(page.locator('#admin-support-draft')).toHaveValue('It is above the keyboard.')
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
  const { id } = await resultOf(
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
  await expect(detail.locator('textarea')).toHaveValue('Corrected: chá has the second tone.')
  await expect(detail.locator('textarea')).toHaveJSProperty('readOnly', true)
})
