import { randomUUID } from 'node:crypto'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  bestEffortApi,
  CONFLICT,
  CONNECTION_RESET,
  expect,
  registerStudent,
  resultOf,
  signIn,
  signOut,
  test,
  toast,
} from './support'

test('a lesson draft is saved over changes made elsewhere in the lesson, but never over another draft', async ({
  page,
  context,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const create = (path: string, data: object) =>
    resultOf(request.post(API_BASE_URL + '/admin' + path, { headers, data }))
  const course = await create('/classes', { title: 'Two tabs', description: null, categoryId: null })
  const { units } = await create(`/classes/${course.id}/units`, { title: 'Shared unit' })
  const { lessonId } = await create(`/units/${units[0].id}/lessons`, { title: 'Shared lesson' })
  const editor = `/admin/content/classes/${course.id}/lessons/${lessonId}`
  const title = page.locator('#lesson-title')

  await signIn(page, E2E_ACCOUNTS.admin, editor)
  await title.fill('Typed in the first tab')
  const peer = await context.newPage()
  await peer.goto(editor + '/quiz')
  await peer.getByTestId('quiz-hints').check()
  await expect(toast(peer, 'Hint setting saved.')).toBeVisible()
  await page.getByTestId('save-draft').click()
  await expect(toast(page, 'Draft saved.')).toBeVisible()
  await expect(page.locator('h1')).toHaveText('Typed in the first tab')
  await expect(page.locator('.data-notice')).toHaveCount(0)

  // Both tabs have written the title now: the second one keeps its text and says so.
  await peer.goto(editor)
  await peer.locator('#lesson-title').fill('Typed in the second tab')
  await title.fill('Saved first')
  await page.getByTestId('save-draft').click()
  await expect(page.locator('h1')).toHaveText('Saved first')
  await peer.getByTestId('save-draft').click()
  await expect(peer.locator('.data-notice')).toContainText('Copy your edits before reloading the page.')
  await expect(peer.getByTestId('retry-save')).toHaveCount(0)
  await expect(peer.locator('#lesson-title')).toHaveValue('Typed in the second tab')
  await page.reload()
  await expect(title).toHaveValue('Saved first')
  await peer.close({ runBeforeUnload: false })
  await bestEffortApi(request, E2E_ACCOUNTS.admin, (admin) =>
    request.delete(`${API_BASE_URL}/admin/classes/${course.id}`, { headers: admin }),
  )
})

test('a question corrected before anyone took the quiz goes into the copy once a learner was faster', async ({
  page,
  request,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const editorOf = (id: number) => resultOf(request.get(`${API_BASE_URL}/admin/lessons/${id}`, { headers: admin }))
  const { items } = await resultOf(
    request.get(API_BASE_URL + '/admin/classes', {
      headers: admin,
      params: { type: 'LESSON', status: 'PUBLISHED', size: 50 },
    }),
  )
  let untaken: { lessonId: number; classId: number; title: string } | undefined
  for (const { id } of items) {
    const lesson = await editorOf(id)
    if (lesson.classStatus === 'PUBLISHED' && lesson.quiz && !lesson.quiz.questionsLocked) {
      untaken = lesson
      break
    }
  }
  const { lessonId, classId } = untaken!
  const editor = `/admin/content/classes/${classId}/lessons/${lessonId}`
  const corrected = 'The question as it should have been'
  const first = page.getByTestId('quiz-question').first()

  await signIn(page, E2E_ACCOUNTS.admin, editor + '/quiz')
  await page.getByRole('button', { name: 'Edit question 1', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByLabel(/^Question/)
    .first()
    .fill(corrected)
  await page.getByTestId('question-save').click()
  await expect(first).toContainText(corrected)
  await signOut(page, E2E_ACCOUNTS.admin)

  // A learner takes the published quiz before the correction is published.
  const name = 'First Taker'
  const email = await registerStudent(page, name, 'first-taker')
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const classes = API_BASE_URL + '/students/classes'
  await resultOf(request.post(`${classes}/${classId}/join`, { headers, params: { requestId: randomUUID() } }))
  const { quiz } = await resultOf(request.get(`${classes}/lessons/${lessonId}`, { headers }))
  const attempt = await resultOf(request.post(`${classes}/quizzes/${quiz.id}/attempts`, { headers }))
  const saved = `${classes}/quiz-attempts/${attempt.attemptId}`
  let expectedUpdatedAt = attempt.updatedAt
  for (const { id: questionId, options } of attempt.questions) {
    const data = options.length ? { questionId, optionId: options[0].id } : { questionId, answerText: '好' }
    const params = { expectedUpdatedAt }
    expectedUpdatedAt = (await resultOf(request.put(saved + '/answers', { headers, params, data }))).updatedAt
  }
  await resultOf(request.post(saved + '/submit', { headers }))
  await page.getByTestId('setup-secondary').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/home')
  await signOut(page, { name, email, password: NEW_STUDENT_PASSWORD })

  // The published question stays, and the page says where the correction is.
  await signIn(page, E2E_ACCOUNTS.admin, editor + '/quiz')
  await expect(first).not.toContainText(corrected)
  await expect(page.getByTestId('corrections-waiting')).toBeVisible()
  await expect(page.getByTestId('publish-hint')).toContainText('The Quiz tab says how to use your question changes.')
  await page.getByTestId('copy-lesson').click()
  await expect(page).not.toHaveURL(new RegExp(editor + '/'))
  await expect(first).toContainText(corrected)
  await expect(page.getByTestId('quiz-question')).toHaveCount(5)
  await page.goto(editor + '/quiz')
  await expect(page.getByTestId('copy-lesson')).toBeVisible()
  await expect(page.getByTestId('corrections-waiting')).toHaveCount(0)
})

test('a double click presses once, whatever the first click has opened', async ({ page }) => {
  const name = 'Double Click'
  await registerStudent(page, name, 'double-click')
  await expect(page).toHaveURL('/student/setup')
  // The next step's button takes the place of this one.
  await page.getByTestId('setup-primary').dblclick()
  await expect(page.locator('[data-value="EVERYDAY"]')).toBeVisible()
  await page.locator('[data-value="EVERYDAY"]').click()
  await page.getByTestId('setup-primary').dblclick()
  await expect(page.locator('[data-value="TELL_TIME"]')).toBeVisible()

  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/home')
  await page.goto('/student/account')
  // A dialog opens over its button: the second click falls on the scrim beside it.
  await page.getByTestId('account-delete').dblclick()
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toBeVisible()
})

test('an Enter key held down leaves the result of an answer on the page', async ({ page }) => {
  await registerStudent(page, 'Long Press', 'long-press')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/learn/lessons/1')
  await page.getByRole('button', { name: 'mà', exact: true }).click()
  // The first press checks the answer. The key then repeats on Continue, which has the focus by now.
  await page.keyboard.down('Enter')
  await expect(page.getByTestId('continue')).toBeFocused()
  for (let repeats = 0; repeats < 5; repeats++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await expect(page.getByText('妈 is read mā')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Click what you hear' })).toBeVisible()
})

test('a page that could not be loaded once opens when its button is pressed again', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await registerStudent(page, 'Second Try', 'second-try')
  await expect(page).toHaveURL('/student/setup')
  await page.route(/\/assets\/StudentHomePage-[^/]+\.js$/, (route) => route.abort('connectionreset'), { times: 1 })
  await page.getByTestId('setup-secondary').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  const home = page.getByTestId('setup-primary')
  await expect(home).toHaveText('Home')
  await expect(page.getByRole('alert')).toBeVisible()
  await home.click()
  await expect(page).toHaveURL('/student/home')
  await expect(page.getByTestId('home-next')).toBeVisible()
})
