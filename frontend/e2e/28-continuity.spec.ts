import { randomUUID } from 'node:crypto'

import type { APIRequestContext, Locator, Page } from '@playwright/test'

import type { ActivityOutcome, ActivityPlay, ClassActivityType, MatchHint } from '../src/types/classes'
import type { LearnPath } from '../src/types/learn'
import type { LearnerConversation, SupportRequestCreated } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import {
  classNamed,
  finishClassCards,
  joinFirstLesson,
  completeLessonQuestions,
  submitClassQuiz,
} from './studentSupport'
import {
  API_BASE_URL,
  adminUnitUrl,
  apiAuthHeaders,
  bestEffortApi,
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  postponeSetup,
  registerStudent,
  requireFixture,
  resultOf,
  signIn,
  submitRegistration,
  submitSignIn,
  test,
  toast,
} from './support'

// Journeys that cross two features: each step works on its own, and the next one has to know about it.

const CLASS = 'Everyday Conversations'

test('a visitor whose sign-in was paused creates the account and lands in the class they came for', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(failedWith(429))
  const classId = await classNamed(request, CLASS)
  const visitor = newStudent('Paused Visitor', 'paused')
  await page.goto('/classes/' + classId)
  await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click()
  const paused = page.getByTestId('auth-locked')
  for (let attempt = 0; attempt < 5; attempt++) {
    await submitSignIn(page, { ...visitor, password: 'Not-my-password-' + attempt })
    await expect(page.getByTestId('auth-error')).toBeVisible()
    await expect(page.getByLabel(/^Password/)).toHaveValue('')
  }
  await submitSignIn(page, { ...visitor, password: 'Not-my-password' })
  await expect(paused).toBeVisible()

  await page.getByRole('tab', { name: 'Create account' }).click()
  await submitRegistration(page, visitor)
  await expect(page).toHaveURL('/student/classes/' + classId)
  await expect(page.getByRole('button', { name: 'Join class' })).toBeVisible()
})

/** A new learner in the first lesson of a class, with what finishes its steps from elsewhere (another device). */
async function openLesson(page: Page, request: APIRequestContext, name: string, label: string) {
  const headers = await apiAuthHeaders(request, await registerStudent(page, name, label))
  const classes = API_BASE_URL + '/students/classes'
  const classId = await classNamed(request, CLASS)
  const { lesson, lessonId, quiz } = await joinFirstLesson(request, headers, classId)
  const classPath = `/student/classes/${classId}`
  const lessonPath = `${classPath}/lessons/${lessonId}`
  const activityId = (type: ClassActivityType) =>
    requireFixture(
      lesson.activities.find((item) => item.type === type),
      `${type} activity`,
    ).id
  return {
    lesson,
    lessonId,
    quiz,
    classPath,
    lessonPath,
    activityPath: (type: ClassActivityType) => `${lessonPath}/activities/${type.toLowerCase()}/${activityId(type)}`,
    async traceElsewhere() {
      const tracing = `${classes}/activities/tracing/${activityId('TRACING')}`
      const { revision } = await resultOf<ActivityPlay>(request.get(tracing, { headers }))
      await resultOf(request.post(tracing + '/complete', { headers, params: { expectedRevision: revision } }))
    },
    async matchElsewhere() {
      const matching = `${classes}/activities/matching/${activityId('MATCHING')}`
      const { words, revision } = await resultOf<ActivityPlay>(request.get(matching, { headers }))
      const pairs = []
      for (const { id } of words) {
        const { meaning } = await resultOf<MatchHint>(
          request.post(matching + '/hint', { headers, params: { expectedRevision: revision }, data: { wordId: id } }),
        )
        pairs.push({ wordId: id, meaning })
      }
      const result = await resultOf<ActivityOutcome>(
        request.post(matching + '/check', { headers, params: { expectedRevision: revision }, data: { pairs } }),
      )
      expect(result.done).toBe(true)
    },
    submitQuizElsewhere: () => submitClassQuiz(request, headers, quiz.id, 'perfect'),
    async reviewCards() {
      await page.goto(`${lessonPath}/activities/flashcards/${activityId('FLASHCARDS')}`)
      await finishClassCards(page, { showMeanings: false })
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

/** Finishes every lesson of HSK 1 that is on the path, with correct answers. */
async function finishLessonsOfLevelOne(request: APIRequestContext, headers: Record<string, string>): Promise<void> {
  const path = await resultOf<LearnPath>(request.get(API_BASE_URL + '/students/learn/path', { headers }))
  const level = requireFixture(
    path.levels.find((item) => item.hskLevel === 1),
    'HSK 1',
  )
  for (const unit of level.units) {
    for (const stop of unit.lessons.filter((item) => item.kind !== 'BONUS')) {
      await completeLessonQuestions(request, headers, stop.id)
    }
  }
}

test('taking the last unit of a level off the path keeps the checkpoint before the next level', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const lastUnit = await adminUnitUrl(request, admin, 4)
  const headers = await apiAuthHeaders(request, await registerStudent(page, 'Gate Keeper', 'level-gate'))

  try {
    await resultOf(request.post(`${lastUnit}/unpublish`, { headers: admin }))
    await finishLessonsOfLevelOne(request, headers)
    await page.goto('/student/learn')
    const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 1 checkpoint' })
    await expect(checkpoint).toContainText('8 questions')
    await expect(checkpoint.getByTestId('checkpoint-start')).toBeVisible()
    await expect(page.getByTestId('next-goal')).toContainText('HSK 1 checkpoint')

    // The unit comes back while the checkpoint is being taken: it is locked again, and the way on is the path.
    await checkpoint.getByTestId('checkpoint-start').click()
    await page.getByTestId('skip').click()
    await page.getByTestId('continue').click()
    await resultOf(request.post(`${lastUnit}/publish`, { headers: admin }))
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
    // Leave a second run with unsaved progress so a refused hint must also release the leave guard.
    const hints = await page.context().newPage()
    await hints.goto('/student/account')
    const mode = hints.getByTestId('hint-mode-on-request')
    await mode.click()
    await expect(mode).toHaveAttribute('aria-pressed', 'true')
    await hints.goto(page.url())
    await hints.getByTestId('skip').click()
    await hints.getByTestId('continue').click()
    const ask = hints.getByTestId('hint-show')
    await expect(ask).toBeEnabled()
    await resultOf(request.post(`${lastUnit}/unpublish`, { headers: admin }))
    expectedConsoleErrors.push(failedWith(404))
    const refused = hints.waitForResponse('**/students/learn/lessons/*/hint')
    await ask.click()
    expect((await refused).status()).toBe(404)
    await expect(hints.getByRole('alert').filter({ hasText: 'This lesson is not on the learning path.' })).toBeVisible()
    for (const control of ['hint-show', 'skip', 'check']) await expect(hints.getByTestId(control)).toHaveCount(0)
    await hints.getByTestId('lesson-closed-back').click()
    await expect(hints).toHaveURL('/student/learn')
    await expect(hints.getByTestId('confirm-dialog')).toHaveCount(0)
    await hints.close()
    await page.getByTestId('skip').click()
    await expect(page.getByRole('alert').filter({ hasText: 'This lesson is not on the learning path.' })).toBeVisible()
    await page.getByTestId('lesson-closed-back').click()
    await expect(page).toHaveURL('/student/learn')
    await expect(checkpoint.getByTestId('checkpoint-start')).toBeVisible()
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) => request.post(`${lastUnit}/publish`, { headers: auth }))
  }
})

test('a checkpoint that gains questions while it is taken starts again with all of them', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const lastUnit = await adminUnitUrl(request, admin, 4)
  const headers = await apiAuthHeaders(request, await registerStudent(page, 'New Questions', 'new-questions'))
  await finishLessonsOfLevelOne(request, headers)

  let needsPublish = true
  try {
    await resultOf(request.post(`${lastUnit}/unpublish`, { headers: admin }))
    await page.goto('/student/learn')
    await page.getByTestId('checkpoint-start').first().click()
    await expect(page.getByTestId('skip')).toBeVisible()
    await resultOf(request.post(`${lastUnit}/publish`, { headers: admin }))
    needsPublish = false
    expectedConsoleErrors.push(failedWith(400))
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
    if (needsPublish) {
      await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) => request.post(`${lastUnit}/publish`, { headers: auth }))
    }
  }
})

test('support reads a follow-up in the conversation it has open', async ({ page, request }) => {
  const learner = await apiAuthHeaders(request, await registerStudent(page, 'Follow Up', 'follow-up'))
  const mine = API_BASE_URL + '/users/me/support'
  const { number } = await resultOf<SupportRequestCreated>(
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

  const thread = await resultOf<LearnerConversation>(request.get(`${mine}/${number}`, { headers: learner }))
  await resultOf(
    request.post(`${mine}/${number}/replies`, {
      headers: learner,
      params: { operationId: randomUUID(), lastMessageId: requireFixture(thread.messages.at(-1), 'support reply').id },
      multipart: { body: 'There is no keyboard on my screen.' },
    }),
  )
  await page.getByTestId('admin-support-refresh').click()
  await page.getByTestId('admin-support-item').filter({ hasText: 'Tone marks' }).click()
  await expect(detail).toContainText('There is no keyboard on my screen.')
})

test('going Back in the middle of the plan setup asks before the answers are lost', async ({ page }) => {
  await registerStudent(page, 'Back Button', 'back-button')
  await postponeSetup(page)
  await page.locator('main a[href="/student/setup"]').first().click()

  const next = page.getByTestId('setup-primary')
  await next.click()
  const travel = page.getByTestId('reason-choices').locator('[data-value="TRAVEL"]')
  await travel.click()
  await page.goBack()
  const dialog = page.getByTestId('confirm-dialog')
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
  expectedConsoleErrors.push(failedWith(404))
  const { quiz, lessonPath } = await openLesson(page, request, 'Two Quiz Tabs', 'two-quiz-tabs')
  await page.goto('/student/quiz/' + quiz.id)
  await expect(page.getByTestId('quiz-position')).toContainText('1')
  const other = await page.context().newPage()
  await other.goto('/student/quiz/' + quiz.id)
  await expect(other.getByTestId('quiz-position')).toContainText('Question 1 of')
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
  expectedConsoleErrors.push(failedWith(503))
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

for (const [action, endpoint] of [
  ['sign-out', 'auth/logout'],
  ['password change', 'users/me/password'],
  ['account deletion', 'users/me/delete'],
] as const) {
  test(`a slow ${action} in one tab does not end the sign-in that follows it in another`, async ({ page }) => {
    // A second tab that was left on the sign-in form. With an address typed in, it does not go on with the first sign-in.
    const other = await page.context().newPage()
    await other.goto('/auth')
    await other.getByLabel(/^Email address/).fill(E2E_ACCOUNTS.admin.email)

    let submit: Locator
    if (action === 'sign-out') {
      await signIn(page, E2E_ACCOUNTS.student, '/student/account')
      submit = page.getByRole('button', { name: 'Sign out' })
    } else {
      const learner = await registerStudent(page, 'Cookie rotation', 'rotation')
      await page.goto('/student/account')
      if (action === 'password change') {
        await page.locator('#account-currentPassword').fill(learner.password)
        await page.locator('#account-newPassword').fill('New-Password-2026!')
        await page.locator('#account-confirmPassword').fill('New-Password-2026!')
        submit = page.getByTestId('account-change-password')
      } else {
        await page.getByTestId('account-delete').click()
        await page.locator('#account-delete-confirm').fill(learner.email)
        submit = page.getByTestId('account-delete-confirm')
      }
    }

    // Hold the response that sets or clears the shared cookie until the second tab is trying to sign in.
    const release = Promise.withResolvers<void>()
    const write = '**/api/v1/' + endpoint
    const order: string[] = []
    other.on('request', (request) => {
      if (request.url().endsWith('/auth/login')) order.push('login')
    })
    await page.route(write, async (route) => {
      const response = await route.fetch()
      await release.promise
      order.push(action)
      await route.fulfill({ response })
    })
    const answered = page.waitForResponse(write)
    try {
      await Promise.all([page.waitForRequest(write), submit.click()])
      await submitSignIn(other, E2E_ACCOUNTS.admin)
      await expect(other.getByTestId('login-submit')).toHaveAttribute('aria-busy', 'true')
    } finally {
      release.resolve()
    }
    expect((await answered).status()).toBe(200)
    await expect(other).toHaveURL('/admin/dashboard')
    await expect(page).not.toHaveURL((url) => url.pathname.startsWith('/student'))

    expect(order).toEqual([action, 'login'])
    await other.reload()
    await expect(other).toHaveURL('/admin/dashboard')
    await expect(other.getByRole('banner').getByRole('link', { name: 'Account: Platform Administrator' })).toBeVisible()
  })
}

test('a page opened before signing up shows the new account without a reload', async ({ page }) => {
  const other = await page.context().newPage()
  await other.goto('/classes')
  const header = other.getByRole('banner')
  await expect(header.getByRole('link', { name: 'Create account' })).toBeVisible()
  await page.bringToFront()
  await registerStudent(page, 'Two Tabs', 'two-tabs')

  await other.bringToFront()
  await header.getByRole('link', { name: 'Open my home' }).click()
  await expect(other).toHaveURL('/student/setup')
})

test('a screenshot over the limit is named as such, also when the page could not read the limit', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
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

test('a lesson withdrawn while its quiz and an activity are open leads out of both, and its quiz stays closed', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const { quiz, lessonId, classPath, activityPath } = await openLesson(page, request, 'Withdrawn Lesson', 'withdrawn')
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const editor = `${API_BASE_URL}/admin/lessons/${lessonId}`
  await page.goto('/student/quiz/' + quiz.id)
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

    await finishClassCards(activity, { showMeanings: false })
    await expect(activity.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
    await expect(activity.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await activity.locator('main').getByRole('link', { name: 'Open class', exact: true }).click()
    await expect(activity).toHaveURL(classPath)

    // Opened by its own address, the quiz cannot say which class it was in.
    await page.goto('/student/quiz/' + quiz.id)
    await page.locator('.state-panel').getByRole('link', { name: 'Classes', exact: true }).click()
    await expect(page).toHaveURL('/student/classes')
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) => request.post(editor + '/restore', { headers: auth }))
  }
})

test('matching a choice in a stale tab cannot discard an unseen second answer', async ({
  page,
  request,
  expectedConsoleErrors,
}) => {
  const { quiz } = await openLesson(page, request, 'Same Choice', 'same-choice')
  const url = '/student/quiz/' + quiz.id
  await page.goto(url)
  const choice = page.getByRole('radio').first()
  await expect(choice).toBeVisible()
  const other = await page.context().newPage()
  await other.goto(url)
  for (const number of [1, 2]) {
    await expect(other.getByTestId('quiz-position')).toContainText(`Question ${number} of`)
    await other.getByRole('radio').first().click()
    await other.getByTestId('quiz-next').click()
  }
  await other.close()

  await choice.click()
  const reload = page.getByTestId('quiz-reload')
  await expect(reload).toBeVisible()
  expectedConsoleErrors.push(CONFLICT)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('confirm-dialog')).toBeHidden()
  await reload.click()
  await expect(choice).toBeChecked()
  await page.getByTestId('quiz-next').click()
  await expect(page.getByTestId('quiz-position')).toContainText('Question 2 of')
  await expect(choice).toBeChecked()
})
