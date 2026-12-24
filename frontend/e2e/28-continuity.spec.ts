import { randomUUID } from 'node:crypto'

import type { APIRequestContext, Page } from '@playwright/test'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  bestEffortApi,
  CONFLICT,
  expect,
  registerStudent,
  resultOf,
  signIn,
  submitSignIn,
  test,
  toast,
} from './support'

// Journeys that cross two features: each step works on its own, and the next one has to know about it.

const CLASS = 'Everyday Conversations'

async function classNamed(request: APIRequestContext, title: string): Promise<number> {
  const { items } = await resultOf(request.get(API_BASE_URL + '/public/classes?page=0&size=20'))
  return items.find((item: { title: string }) => item.title === title).id
}

test('a visitor whose sign-in was paused creates the account and lands in the class they came for', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 429\b/)
  const classId = await classNamed(request, CLASS)
  const email = `e2e.paused.${Date.now()}@example.test`
  await page.goto('/classes/' + classId)
  await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click()
  const paused = page.getByTestId('auth-locked')
  for (let attempt = 0; attempt < 5; attempt++) {
    await submitSignIn(page, { email, password: 'Not-my-password-' + attempt })
    await expect(page.getByTestId('auth-error')).toBeVisible()
    await expect(page.getByLabel(/^Password/)).toHaveValue('')
  }
  await submitSignIn(page, { email, password: 'Not-my-password' })
  await expect(paused).toBeVisible()

  await page.getByRole('tab', { name: 'Create account' }).click()
  await page.getByLabel(/^Full name/).fill('Paused Visitor')
  await page.getByLabel(/^Email address/).fill(email)
  await page.getByLabel(/^Password/).fill(NEW_STUDENT_PASSWORD)
  await page.getByLabel(/^Confirm password/).fill(NEW_STUDENT_PASSWORD)
  await page.getByRole('checkbox', { name: /^I am 18 or older/ }).check()
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page).toHaveURL('/student/classes/' + classId)
  await expect(page.getByRole('button', { name: 'Join class' })).toBeVisible()
})

/** A new learner in the first lesson of a class, with what finishes its steps from elsewhere (another device). */
async function openLesson(page: Page, request: APIRequestContext, name: string, label: string) {
  const email = await registerStudent(page, name, label)
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  const classes = API_BASE_URL + '/students/classes'
  const classId = await classNamed(request, CLASS)
  await resultOf(request.post(`${classes}/${classId}/join`, { headers, params: { requestId: randomUUID() } }))
  const { units } = await resultOf(request.get(`${classes}/${classId}`, { headers }))
  const lesson = await resultOf(request.get(`${classes}/lessons/${units[0].lessons[0].id}`, { headers }))
  const lessonPath = `/student/classes/${classId}/lessons/${units[0].lessons[0].id}`
  const activityId = (type: string) => lesson.activities.find((item: { type: string }) => item.type === type).id
  return {
    lesson,
    lessonPath,
    activityPath: (type: string) => `${lessonPath}/activities/${type.toLowerCase()}/${activityId(type)}`,
    async traceElsewhere() {
      await resultOf(request.post(`${classes}/activities/tracing/${activityId('TRACING')}/complete`, { headers }))
    },
    async matchElsewhere() {
      const matching = `${classes}/activities/matching/${activityId('MATCHING')}`
      const { words } = await resultOf(request.get(matching, { headers }))
      const pairs = []
      for (const { id } of words) {
        const { meaning } = await resultOf(request.post(matching + '/hint', { headers, data: { wordId: id } }))
        pairs.push({ wordId: id, meaning })
      }
      expect((await resultOf(request.post(matching + '/check', { headers, data: { pairs } }))).done).toBe(true)
    },
    async submitQuizElsewhere() {
      const attempt = await resultOf(request.post(`${classes}/quizzes/${lesson.quiz.id}/attempts`, { headers }))
      const saved = `${classes}/quiz-attempts/${attempt.attemptId}`
      let expectedUpdatedAt = attempt.updatedAt
      for (const { id: questionId, options } of attempt.questions) {
        const data = options.length ? { questionId, optionId: options[0].id } : { questionId, answerText: '好' }
        const params = { expectedUpdatedAt }
        expectedUpdatedAt = (await resultOf(request.put(saved + '/answers', { headers, params, data }))).updatedAt
      }
      await resultOf(request.post(saved + '/submit', { headers }))
    },
    async reviewCards() {
      await page.goto(`${lessonPath}/activities/flashcards/${activityId('FLASHCARDS')}`)
      const finish = page.getByTestId('activity-finish')
      while (!(await finish.isVisible())) await page.getByTestId('flashcard-next').click()
      await finish.click()
      await expect(page.getByTestId('activity-done')).toBeVisible()
    },
  }
}

test('activities done in any order lead to the one that was skipped, then to the quiz', async ({ page, request }) => {
  const { lesson, activityPath, matchElsewhere, traceElsewhere, reviewCards } = await openLesson(
    page,
    request,
    'Any Order',
    'any-order',
  )
  // SparkBot can check the lesson's phrases before any of it is done.
  await page.goto('/student/ai/voice')
  await expect(page.getByLabel('Lesson (optional)').getByRole('option', { name: lesson.title })).toHaveCount(1)

  await matchElsewhere()
  await reviewCards()
  const next = page.getByRole('link', { name: 'Next activity' })
  await expect(next).toHaveAttribute('href', activityPath('TRACING'))
  await traceElsewhere()
  await reviewCards()
  await expect(next).toHaveCount(0)
  await page.getByTestId('finish-lesson').click()
  await expect(page.getByTestId('lesson-next')).toHaveText('Continue: Lesson quiz')
})

test('the last step finishes the lesson, also when it is its first activity', async ({ page, request }) => {
  const { lessonPath, matchElsewhere, traceElsewhere, submitQuizElsewhere, reviewCards } = await openLesson(
    page,
    request,
    'Cards Last',
    'cards-last',
  )
  await matchElsewhere()
  await traceElsewhere()
  await submitQuizElsewhere()
  await reviewCards()
  await expect(page.getByRole('link', { name: 'Next activity' })).toHaveCount(0)
  await page.getByTestId('finish-lesson').click()
  await expect(page).toHaveURL(lessonPath)
  await expect(toast(page, 'Lesson completed.')).toBeVisible()
  await expect(page.locator('.class-page-header')).toContainText('Completed · 4 of 4 steps')
})

/** Finishes every lesson of HSK 1 that is on the path, each question skipped. */
async function skipLessonsOfLevelOne(request: APIRequestContext, headers: Record<string, string>): Promise<void> {
  const learn = API_BASE_URL + '/students/learn'
  const path = await resultOf(request.get(learn + '/path', { headers }))
  for (const unit of path.levels[0].units) {
    for (const stop of unit.lessons.filter((item: { kind: string }) => item.kind !== 'BONUS')) {
      const { questions } = await resultOf(request.get(`${learn}/lessons/${stop.id}`, { headers }))
      const answers = questions.map((question: { id: number }) => ({ questionId: question.id, answer: null }))
      await resultOf(request.post(`${learn}/lessons/${stop.id}/complete`, { headers, data: { answers } }))
    }
  }
}

test('taking the last unit of a level off the path keeps the checkpoint before the next level', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin/learning-path'
  const { levels } = await resultOf(request.get(base, { headers: admin }))
  const units = levels.flatMap((level: { units: { id: number; number: number }[] }) => level.units)
  const last = units.find((unit: { number: number }) => unit.number === 4)
  const email = await registerStudent(page, 'Gate Keeper', 'level-gate')
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name: 'Gate Keeper' })

  try {
    await resultOf(request.post(`${base}/units/${last.id}/unpublish`, { headers: admin }))
    await skipLessonsOfLevelOne(request, headers)
    await page.goto('/student/learn')
    const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 1 checkpoint' })
    await expect(checkpoint).toContainText('8 questions')
    await expect(checkpoint.getByTestId('checkpoint-start')).toBeVisible()
    await expect(page.getByTestId('next-goal')).toContainText('HSK 1 checkpoint')

    // The unit comes back while the checkpoint is being taken: it is locked again, and the way on is the path.
    await checkpoint.getByTestId('checkpoint-start').click()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    await resultOf(request.post(`${base}/units/${last.id}/publish`, { headers: admin }))
    expectedConsoleErrors.push(CONFLICT)
    await page.getByTestId('skip').click()
    // A listening question has an alert of its own where the browser has no Mandarin voice.
    await expect(page.getByRole('alert').filter({ hasText: 'This lesson is still locked.' })).toBeVisible()
    await page.getByTestId('lesson-closed-back').click()
    await expect(page).toHaveURL('/student/learn')
    await expect(checkpoint).toContainText('Finish Unit 4 to unlock')

    // And the unit is taken off once more while its first lesson is open.
    await page.getByRole('button', { name: /^Lesson 1, .+, current$/ }).click()
    await page
      .getByRole('dialog')
      .getByRole('link', { name: /^Start/ })
      .click()
    await expect(page).toHaveURL(/\/student\/learn\/lessons\/\d+$/)
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    await resultOf(request.post(`${base}/units/${last.id}/unpublish`, { headers: admin }))
    expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 404\b/)
    await page.getByTestId('skip').click()
    await expect(page.getByRole('alert').filter({ hasText: 'This lesson is not on the learning path.' })).toBeVisible()
    await page.getByTestId('lesson-closed-back').click()
    await expect(page).toHaveURL('/student/learn')
    await expect(checkpoint.getByTestId('checkpoint-start')).toBeVisible()
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) =>
      request.post(`${base}/units/${last.id}/publish`, { headers: auth }),
    )
  }
})

test('a checkpoint that gains questions while it is taken starts again with all of them', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin/learning-path'
  const { levels } = await resultOf(request.get(base, { headers: admin }))
  const units = levels.flatMap((level: { units: { id: number; number: number }[] }) => level.units)
  const last = units.find((unit: { number: number }) => unit.number === 4)
  const name = 'New Questions'
  const email = await registerStudent(page, name, 'new-questions')
  await expect(page).toHaveURL('/student/setup')
  const headers = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name })
  await skipLessonsOfLevelOne(request, headers)

  try {
    await resultOf(request.post(`${base}/units/${last.id}/unpublish`, { headers: admin }))
    await page.goto('/student/learn')
    await page.getByTestId('checkpoint-start').first().click()
    await expect(page.getByTestId('skip')).toBeVisible()
    await resultOf(request.post(`${base}/units/${last.id}/publish`, { headers: admin }))
    expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
    for (let question = 0; question < 8; question++) {
      await page.getByTestId('skip').click()
      await page.getByTestId('continue').click()
    }
    await expect(page.getByRole('alert')).toContainText('This checkpoint has new questions since you opened it.')
    await page.getByTestId('lesson-restart').click()
    await expect(page.getByTestId('lesson-restart')).toBeHidden()
    for (let question = 0; question < 10; question++) {
      await page.getByTestId('skip').click()
      await page.getByTestId('continue').click()
    }
    await expect(page.getByText('Not passed yet')).toBeVisible()
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) =>
      request.post(`${base}/units/${last.id}/publish`, { headers: auth }),
    )
  }
})

test('support reads a follow-up in the conversation it has open', async ({ page, request }) => {
  const email = await registerStudent(page, 'Follow Up', 'follow-up')
  await expect(page).toHaveURL('/student/setup')
  const learner = await apiAuthHeaders(request, { email, password: NEW_STUDENT_PASSWORD, name: 'Follow Up' })
  const mine = API_BASE_URL + '/users/me/support'
  const { number } = await resultOf(
    request.post(mine, {
      headers: learner,
      multipart: {
        topic: 'LEARNING',
        subject: 'Tone marks',
        message: 'How do I type them?',
        operationId: randomUUID(),
      },
    }),
  )
  await page.context().clearCookies()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support?q=' + number)
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText('Tone marks')
  await detail.getByTestId('admin-support-reply').fill('Pick them above the keyboard.')
  await detail.getByTestId('admin-support-send').click()
  await expect(detail).toContainText('Delivered in Support')

  const thread = await resultOf(request.get(`${mine}/${number}`, { headers: learner }))
  await resultOf(
    request.post(`${mine}/${number}/replies`, {
      headers: learner,
      params: { operationId: randomUUID(), lastMessageId: thread.messages.at(-1).id },
      multipart: { body: 'There is no keyboard on my screen.' },
    }),
  )
  await page.getByTestId('admin-support-refresh').click()
  await page.getByTestId('admin-support-item').filter({ hasText: 'Tone marks' }).click()
  await expect(detail).toContainText('There is no keyboard on my screen.')
})

test('going Back in the middle of the plan setup asks before the answers are lost', async ({ page }) => {
  await registerStudent(page, 'Back Button', 'back-button')
  await expect(page).toHaveURL('/student/setup')
  const dialog = page.getByTestId('confirm-dialog')
  await page.getByTestId('setup-secondary').click()
  await dialog.getByRole('button', { name: 'Set up later' }).click()
  await expect(page).toHaveURL('/student/home')
  await page.locator('main a[href="/student/setup"]').first().click()

  const next = page.getByTestId('setup-primary')
  await next.click()
  const travel = page.getByTestId('reason-choices').locator('[data-value="TRAVEL"]')
  await travel.click()
  await page.goBack()
  await expect(dialog).toContainText('Your answers so far aren’t saved.')
  await expect(page).toHaveURL('/student/setup')
  await dialog.getByRole('button', { name: 'Keep going' }).click()
  await expect(travel).toHaveAttribute('aria-pressed', 'true')
  await next.click()
  await expect(page.getByTestId('goal-choices')).toBeVisible()

  await page.goBack()
  await dialog.getByRole('button', { name: 'Set up later' }).click()
  await expect(page).toHaveURL('/student/home')
})

test('a quiz attempt discarded in another tab leads back to the lesson instead of refusing every answer', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 404\b/)
  const { lesson, lessonPath } = await openLesson(page, request, 'Two Quiz Tabs', 'two-quiz-tabs')
  await page.goto('/student/quiz/' + lesson.quiz.id)
  await expect(page.getByTestId('quiz-position')).toContainText('1')
  const other = await page.context().newPage()
  await other.goto('/student/quiz/' + lesson.quiz.id)
  await other.getByTestId('focus-close').click()
  await other.getByTestId('confirm-dialog-confirm').click()
  await expect(other).toHaveURL(lessonPath)
  await other.close()

  await page.getByRole('radio').first().click()
  await expect(page.getByTestId('quiz-discarded')).toContainText('Your answers in this attempt were not saved.')
  await page.getByTestId('quiz-discarded').getByRole('link').click()
  await expect(page).toHaveURL(lessonPath)
})

test('a visitor returns to the class they were reading after an outage, and keeps a filled-in sign-in form', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 503\b/)
  const classPath = '/classes/' + (await classNamed(request, CLASS))
  await page.goto('/classes')
  await expect(page.locator(`a[href="${classPath}"]`).first()).toBeVisible()
  const unavailable = '**/api/v1/**'
  await page.route(unavailable, (route) => route.fulfill({ status: 503, json: { success: false } }))
  await page.locator(`a[href="${classPath}"]`).first().click()
  await expect(page.getByRole('heading', { name: 'Can’t reach MandarinSpark' })).toBeVisible()
  await page.unroute(unavailable)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page).toHaveURL(classPath)
  await expect(page.getByRole('heading', { name: CLASS, level: 1 })).toBeVisible()

  await page.goto('/auth?redirect=/student/classes')
  await page.getByLabel(/^Email/).fill(E2E_ACCOUNTS.student.email)
  await page.route(unavailable, (route) => route.fulfill({ status: 503, json: { success: false } }))
  await page.getByLabel(/^Password/).fill(E2E_ACCOUNTS.student.password)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('auth-error')).toBeVisible()
  await page.unroute(unavailable)
  await expect(page.getByLabel(/^Email/)).toHaveValue(E2E_ACCOUNTS.student.email)
  await page.getByTestId('login-submit').click()
  await expect(page).toHaveURL('/student/classes')
})

test('a rule-built plan is named after the learner’s own reason and lists only what it teaches', async ({ page }) => {
  await registerStudent(page, 'Own Reason', 'own-reason')
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.getByTestId('reason-choices').locator('[data-value="OTHER"]').click()
  await page.getByLabel(/^In your own words/).fill('My partner’s family speaks Mandarin')
  await next.click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await page.getByTestId('self-level-choices').locator('[data-value="INTERMEDIATE"]').click()
  await next.click()
  await next.click()
  const result = page.getByTestId('plan-result')
  await expect(result).toContainText('My partner’s family speaks Mandarin')
  await expect(page.getByTestId('plan-result-learn')).toContainText('What you’ll study')
  await expect(page.getByTestId('plan-result-learn')).toContainText('Planning a team project')
})

test('a slow sign-out in one tab does not end the sign-in that follows it in another', async ({ page }) => {
  // A second tab that was left on the sign-in form. With an address typed in, it does not go on with the first sign-in.
  const other = await page.context().newPage()
  await other.goto('/auth')
  await other.getByLabel(/^Email address/).fill(E2E_ACCOUNTS.admin.email)
  await signIn(page, E2E_ACCOUNTS.student, '/student/account')

  // The server ends the session at once. Only its answer, which clears the cookie the tabs share, is late.
  await page.route('**/api/v1/auth/logout', async (route) => {
    const response = await route.fetch()
    await new Promise((resolve) => {
      setTimeout(resolve, 3000)
    })
    await route.fulfill({ response })
  })
  const answered = page.waitForResponse('**/api/v1/auth/logout')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await submitSignIn(other, E2E_ACCOUNTS.admin)
  await answered
  await expect(other).toHaveURL('/admin/dashboard')
  await expect(page).not.toHaveURL((url) => url.pathname.startsWith('/student'))

  await other.reload()
  await expect(other).toHaveURL('/admin/dashboard')
  await expect(other.getByRole('banner').getByRole('link', { name: 'Account: Platform Administrator' })).toBeVisible()
})

test('a page opened before signing up shows the new account without a reload', async ({ page }) => {
  const other = await page.context().newPage()
  await other.goto('/classes')
  const header = other.getByRole('banner')
  await expect(header.getByRole('link', { name: 'Create account' })).toBeVisible()
  await page.bringToFront()
  await registerStudent(page, 'Two Tabs', 'two-tabs')
  await expect(page).toHaveURL('/student/setup')

  await other.bringToFront()
  await header.getByRole('link', { name: 'Open my home' }).click()
  await expect(other).toHaveURL('/student/setup')
})

test('a screenshot over the limit is named as such, also when the page could not read the limit', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: net::ERR_FAILED/)
  await signIn(page, E2E_ACCOUNTS.student)
  let reads = 0
  await page.route('**/api/v1/public/platform-settings', (route) => (++reads > 2 ? route.continue() : route.abort()))
  await page.goto('/student/support')
  await page
    .getByRole('button', { name: 'New request' })
    .or(page.getByRole('link', { name: 'New request' }))
    .click()
  await page.getByLabel(/^Subject/).fill('My screen')
  await page.getByLabel(/^Message/).fill('It looks like this.')
  await page.locator('#ticket-file').setInputFiles({
    name: 'screen.png',
    mimeType: 'image/png',
    buffer: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(8 * 1024 * 1024)]),
  })
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.locator('#ticket-file-error')).toContainText('This file is 8 MB, so it was not attached.')
  await expect(page.getByLabel(/^Message/)).toHaveValue('It looks like this.')
})

test('a lesson withdrawn while its quiz and an activity are open leads out of both', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const { lesson, lessonPath, activityPath } = await openLesson(page, request, 'Withdrawn Lesson', 'withdrawn')
  const classPath = lessonPath.slice(0, lessonPath.indexOf('/lessons/'))
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const editor = `${API_BASE_URL}/admin/lessons/${lessonPath.split('/').at(-1)}`
  await page.goto('/student/quiz/' + lesson.quiz.id)
  await expect(page.getByRole('radio').first()).toBeVisible()
  const activity = await page.context().newPage()
  await activity.goto(activityPath('FLASHCARDS'))
  await expect(activity.getByTestId('flashcard-next')).toBeVisible()

  try {
    await resultOf(request.post(editor + '/archive', { headers: admin }))
    await page.getByRole('radio').first().click()
    await expect(page.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
    await page.locator('main').getByRole('link', { name: 'Open class', exact: true }).click()
    await expect(page).toHaveURL(classPath)

    const finish = activity.getByTestId('activity-finish')
    while (!(await finish.isVisible())) await activity.getByTestId('flashcard-next').click()
    await finish.click()
    await expect(activity.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
    await expect(activity.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await activity.locator('main').getByRole('link', { name: 'Open class', exact: true }).click()
    await expect(activity).toHaveURL(classPath)
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) => request.post(editor + '/restore', { headers: auth }))
  }
})
