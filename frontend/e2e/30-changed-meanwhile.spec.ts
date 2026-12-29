import { randomUUID } from 'node:crypto'

import type { AdminContentRow, LessonEditor } from '../src/types/adminClasses'
import type { PageResponse } from '../src/types/api'
import type { StudentLesson } from '../src/types/classes'
import { E2E_ACCOUNTS } from './accounts'
import { submitClassQuiz } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  bestEffortApi,
  CONFLICT,
  CONNECTION_RESET,
  createDraftLesson,
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  requireFixture,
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
  const { classId, editor } = await createDraftLesson(request, headers, {
    title: 'Two tabs',
    description: null,
    categoryId: null,
    unit: 'Shared unit',
    lesson: 'Shared lesson',
  })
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
  await expect(peer.locator('.data-notice')).toContainText('Review the saved version.')
  await expect(peer.getByTestId('retry-save')).toHaveCount(0)
  await expect(peer.locator('#lesson-title')).toHaveValue('Typed in the second tab')
  await peer.getByTestId('review-saved').click()
  await expect(peer.locator('#lesson-title')).toHaveValue('Saved first')
  await expect(peer.locator('.data-notice')).toHaveCount(0)
  await page.reload()
  await expect(title).toHaveValue('Saved first')
  await peer.close({ runBeforeUnload: false })
  await bestEffortApi(request, E2E_ACCOUNTS.admin, (admin) =>
    request.delete(`${API_BASE_URL}/admin/classes/${classId}`, { headers: admin }),
  )
})

test('a class that another admin deleted says so on the next action and leads back to Classes', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(failedWith(404))
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const { classId } = await createDraftLesson(request, headers, {
    title: 'Deleted meanwhile',
    description: null,
    categoryId: null,
    unit: 'Only unit',
    lesson: 'Only lesson',
  })
  await signIn(page, E2E_ACCOUNTS.admin, `/admin/content/classes/${classId}`)
  await expect(page.getByTestId('class-lesson')).toHaveCount(1)
  await resultOf(request.delete(`${API_BASE_URL}/admin/classes/${classId}`, { headers }))
  await page.getByRole('button', { name: 'Add lesson to Only unit' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('One more')
  await page.getByTestId('unit-dialog-confirm').click()
  await expect(page.locator('.state-panel')).toContainText('Class was not found.')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('.state-panel').getByRole('link').click()
  await expect(page).toHaveURL('/admin/content')
})

test('a question corrected before anyone took the quiz goes into the copy once a learner was faster', async ({
  page,
  request,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const editorOf = (id: number) =>
    resultOf<LessonEditor>(request.get(`${API_BASE_URL}/admin/lessons/${id}`, { headers: admin }))
  const { items } = await resultOf<PageResponse<AdminContentRow>>(
    request.get(API_BASE_URL + '/admin/classes', {
      headers: admin,
      params: { type: 'LESSON', status: 'PUBLISHED', size: 50 },
    }),
  )
  let untaken: LessonEditor | undefined
  for (const { id } of items) {
    const lesson = await editorOf(id)
    if (lesson.classStatus === 'PUBLISHED' && lesson.quiz && !lesson.quiz.questionsLocked) {
      untaken = lesson
      break
    }
  }
  const { lessonId, classId } = requireFixture(untaken, 'published lesson with an untaken quiz')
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
  const learner = await registerStudent(page, 'First Taker', 'first-taker')
  const headers = await apiAuthHeaders(request, learner)
  const classes = API_BASE_URL + '/students/classes'
  await resultOf(request.post(`${classes}/${classId}/join`, { headers, params: { requestId: randomUUID() } }))
  const { quiz } = await resultOf<StudentLesson>(request.get(`${classes}/lessons/${lessonId}`, { headers }))
  await submitClassQuiz(request, headers, requireFixture(quiz, 'published quiz').id)
  await postponeSetup(page)
  await signOut(page, learner)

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
  await registerStudent(page, 'Double Click', 'double-click')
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
  const bundle = '**/assets/StudentHomePage-*.js'
  // Keep the download offline through any automatic module retries.
  await page.route(bundle, (route) => route.abort('connectionreset'))
  let writes = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/students/plan/skip')) writes++
  })
  await page.getByTestId('setup-secondary').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  const home = page.getByTestId('setup-primary')
  await expect(home).toHaveText('Home')
  await expect(page.getByRole('alert')).toBeVisible()
  await page.unroute(bundle)
  await home.click()
  await expect(page).toHaveURL('/student/home')
  await expect(page.getByTestId('home-next')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('home-next')).toBeVisible()
  expect(writes).toBe(1)
})
