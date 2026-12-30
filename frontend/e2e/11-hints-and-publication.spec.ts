import type { XiaomeiMemoryNote, XiaomeiSummary } from '../src/types/ai'
import type { ActivityPlay } from '../src/types/classes'
import type { HintStep } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  expect,
  postponeSetup,
  registerStudent,
  requireFixture,
  resultOf,
  signIn,
  test,
  vary,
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
  const account = await page.context().newPage()
  await account.goto('/student/account')
  const quizHint = page.getByTestId('class-hint')
  await account.getByTestId('hint-mode-off').click()
  await expect(quizHint).toBeHidden()
  await account.getByTestId('hint-mode-on-request').click()
  await expect(quizHint).toBeVisible()
  await account.close()
  await page.getByRole('button', { name: 'Leave the quiz' }).click()
  await page.getByRole('button', { name: 'Discard attempt', exact: true }).click()
  await expect(page).toHaveURL(/\/classes\/1\/lessons\/1$/)
})

test('a delayed hint counts once but cannot clear a listening choice while hints are off', async ({ page }) => {
  // A new learner's listening hint includes an answer to rule out.
  await registerStudent(page, 'Listening Learner', 'hint-switch')
  await postponeSetup(page)
  await page.goto('/student/account')
  const onRequest = page.getByTestId('hint-mode-on-request')
  await onRequest.click()
  await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
  const player = await page.context().newPage()
  await player.goto('/student/practice/listening?set=1')
  const release = Promise.withResolvers<void>()
  const hints: HintStep[] = []
  await player.route(/\/students\/practice\/listening\/sets\/1\/hint(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    hints.push(await resultOf<HintStep>(response))
    await release.promise
    await route.fulfill({ response })
  })

  const ask = player.getByTestId('hint-show')
  const guess = player.getByTestId('answer-guess')
  const sure = player.getByTestId('answer-sure')
  const choice = player.getByTestId(/^option-/).filter({ hasText: '一个包子' })
  try {
    await choice.click()
    await expect(sure).toBeEnabled()
    await ask.click()
    await expect.poll(() => hints[0]?.ruledOut).toContain('一个包子')
    await expect(guess).toBeDisabled()
    await page.getByTestId('hint-mode-off').click()
    await expect(ask).toHaveCount(0)
  } finally {
    release.resolve()
  }
  const card = player.getByTestId('hint-card')
  await expect(guess).toBeEnabled()
  await expect(sure).toBeDisabled()
  await expect(player.locator('.practice-confidence-label')).toHaveText('Hint used · counts as a guess')
  await expect(card).toHaveCount(0)
  await expect(choice).toBeEnabled()
  await expect(choice).toHaveAttribute('aria-pressed', 'true')

  await onRequest.click()
  await expect(card).toBeVisible()
  await expect(choice).toBeDisabled()
  await expect(choice).toHaveAttribute('aria-pressed', 'false')
  await expect(guess).toBeDisabled()
  await expect(sure).toBeDisabled()
  expect(hints).toHaveLength(1)
})

test('matching keeps the selection and forgets old hints when the lesson hint policy changes', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/account')
  const automatic = page.getByTestId('hint-mode-automatic')
  await automatic.click()
  await expect(automatic).toHaveAttribute('aria-pressed', 'true')
  const board = await page.context().newPage()
  const activity = 'students/classes/activities/matching/6'
  let hintsAllowed = false
  await vary<ActivityPlay>(board, activity, () => ({ hintsAllowed }))
  await board.goto('/student/classes/1/lessons/1/activities/matching/6')
  const word = board.locator('[data-testid^="match-word-"]').first()
  const ask = board.getByTestId('class-hint-show')
  const hint = board.getByTestId('class-hint')
  await word.click()
  await expect(word).toHaveAttribute('aria-pressed', 'true')
  await expect(ask).toBeHidden()

  // Saving a study preference triggers a real cross-tab refresh without leaving the board.
  async function refreshPolicy(allowed: boolean, mode: 'on-request' | 'automatic' | 'off') {
    hintsAllowed = allowed
    const reload = board.waitForResponse('**/' + activity)
    await page.getByTestId('hint-mode-' + mode).click()
    expect((await resultOf<ActivityPlay>(reload)).hintsAllowed).toBe(allowed)
  }
  await refreshPolicy(true, 'on-request')
  await ask.click()
  await expect(hint).toBeVisible()
  // A learner preference hides the accepted hint. A lesson policy change invalidates it.
  await refreshPolicy(true, 'off')
  await expect(hint).toBeHidden()
  await refreshPolicy(true, 'on-request')
  await expect(hint).toBeVisible()
  await refreshPolicy(false, 'automatic')
  await expect(hint).toBeHidden()
  await refreshPolicy(true, 'on-request')
  await expect(ask).toBeVisible()
  await expect(hint).toBeHidden()
  await expect(word).toHaveAttribute('aria-pressed', 'true')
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
