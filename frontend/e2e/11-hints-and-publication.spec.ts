import type { XiaomeiMemoryNote, XiaomeiSummary } from '../src/types/ai'
import { E2E_ACCOUNTS } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  expect,
  requireFixture,
  resultOf,
  signIn,
  test,
} from './support'

test('on-request hints reach lesson, practice, revision, class matching and quiz players', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/account')
  const mode = page.getByTestId('hint-mode-on-request')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  async function requestHint(path: string, inClass = false) {
    await page.goto('/student/' + path)
    const ask = page.getByTestId(inClass ? 'class-hint-show' : 'hint-show')
    await expect(ask, path).toBeVisible()
    await ask.click()
    await expect(page.getByTestId(inClass ? 'class-hint' : 'hint-card'), path).toBeVisible()
  }
  await requestHint('classes/1/lessons/1/activities/matching/6', true)
  await page.getByTestId('class-hint-report').click()
  const report = page.getByTestId('hint-report-dialog')
  await expect(report).toBeVisible()
  await report.getByRole('button', { name: 'Cancel' }).click()
  await expect(report).toBeHidden()
  await expect(page.getByTestId('class-hint-report')).toBeEnabled()
  await requestHint('practice/review')
  await requestHint('practice/typing')
  await requestHint('learn/lessons/1')
  await page.getByTestId('hint-report').click()
  await page.getByTestId('hint-report-send').click()
  await expect(report).toBeHidden()
  await expect(page.getByTestId('hint-report')).toBeDisabled()
  await requestHint('quiz/1', true)
  await page.getByRole('button', { name: 'Leave the quiz' }).click()
  await page.getByRole('button', { name: 'Discard attempt', exact: true }).click()
  await expect(page).toHaveURL(/\/classes\/1\/lessons\/1$/)
})

test('a discarded quiz links to its lesson when the lesson page could not be downloaded', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/quiz/1')
  await expect(page.getByTestId('quiz-position')).toBeVisible()
  // The delete succeeds but the lesson cannot be downloaded. Some browsers fetch a failed module a second time.
  expectedConsoleErrors.push(CONNECTION_RESET)
  const lessonDownload = '**/assets/StudentClassLessonPage-*.js'
  await page.route(lessonDownload, (route) => route.abort('connectionreset'))
  const deletes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'DELETE' && r.url().includes('/quiz-attempts/')) deletes.push(r.url())
  })
  await page.getByRole('button', { name: 'Leave the quiz' }).click()
  await page.getByRole('button', { name: 'Discard attempt', exact: true }).click()
  const link = page.getByTestId('quiz-discarded').getByRole('link')
  await expect(link).toHaveAttribute('href', '/student/classes/1/lessons/1')
  await page.unroute(lessonDownload)
  await link.click()
  await expect(page).toHaveURL(/\/classes\/1\/lessons\/1$/)
  await expect(page.getByRole('region', { name: 'Lesson quiz' })).toBeVisible()
  expect(deletes).toHaveLength(1)
})

test('a placement question can be drafted, published and undone, and a withdrawn unit can be republished', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
  await page.getByTestId('new-question').first().click()
  const prompt = 'Which word means water?'
  await page.getByTestId('question-prompt').fill(prompt)
  for (const [index, text] of ['水', '花', '日'].entries()) await page.getByTestId('answer-' + index).fill(text)
  await page.getByRole('dialog').getByRole('radio').first().check()
  await page.getByTestId('question-save').click()
  const saved = page.getByTestId('open-saved-question')
  await saved.click()
  await expect(page.getByTestId('question-prompt')).toHaveValue(prompt)
  await expect(page.getByTestId('question-drawer').locator('select[id$="-status"]')).toHaveValue('DRAFT')
  await page.keyboard.press('Escape')
  await page
    .getByRole('navigation', { name: 'Level check question pages' })
    .getByRole('button', { name: 'Next' })
    .click()
  const row = page.getByTestId('question-row').filter({ hasText: prompt })
  await expect(row).toContainText('Draft')
  await expect(saved).toHaveCount(0)
  await row.getByTestId('publish-question').click()
  await expect(row).toContainText('Published')
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(row).toContainText('Draft')
  await page.getByTestId('open-unit-1').click()
  await page.getByTestId('unit-unpublish').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await page.getByTestId('unit-publish').click()
  await expect(page.getByTestId('confirm-dialog')).toContainText('their later lessons stay locked')
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('unit-unpublish')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('unit-row-1')).toContainText('Published')
})

test('an unavailable conversation still lets a learner forget and restore a plan memory', async ({ request }) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const base = API_BASE_URL + '/ai/conversation'
  const response = await request.post(base + '/summary', {
    headers,
    data: {
      scenario: 'MEET_XIAOMEI',
      languagePreference: 'en',
      turns: [
        { speaker: 'XIAOMEI', text: '今天过得怎么样？' },
        { speaker: 'STUDENT', text: '我很好。' },
      ],
    },
  })
  const data = await resultOf<XiaomeiSummary>(response)
  expect(data.status).toBe('UNAVAILABLE')
  const note = requireFixture(data.memory?.[0], 'plan memory')
  expect(note.id).toBeGreaterThan(0)
  const memory = base + '/memory'
  await resultOf(request.delete(`${memory}/${note.id}`, { headers }))
  const current = () => resultOf<XiaomeiMemoryNote[]>(request.get(memory, { headers }))
  expect(await current()).not.toContainEqual(note)
  await resultOf(request.post(`${memory}/${note.id}/restore`, { headers }))
  expect(await current()).toContainEqual(note)
})
