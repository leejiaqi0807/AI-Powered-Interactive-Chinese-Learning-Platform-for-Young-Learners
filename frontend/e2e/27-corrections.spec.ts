import type { APIRequestContext, Page } from '@playwright/test'

import type { MyClasses } from '../src/types/classes'
import type { LearnPath, LessonPlay, LevelCheckLevel } from '../src/types/learn'
import type { PlanGoal } from '../src/types/plan'
import { E2E_ACCOUNTS } from './accounts'
import { skipLessonQuestions } from './studentSupport'
import {
  API_BASE_URL,
  adminUnitUrl,
  apiAuthHeaders,
  bestEffortApi,
  expect,
  numberIn,
  registerStudent,
  requireFixture,
  resultOf,
  signIn,
  signOut,
  test,
} from './support'

/** Registers a learner and takes them through the setup to Home with an everyday plan at their own level. */
async function startPlan(
  page: Page,
  name: string,
  label: string,
  { goal, level }: { goal: PlanGoal; level: LevelCheckLevel },
) {
  const learner = await registerStudent(page, name, label)
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="EVERYDAY"]').click()
  await next.click()
  await page.locator(`[data-value="${goal}"]`).click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await page.locator(`[data-value="${level}"]`).click()
  await next.click()
  await page.locator('[data-value="LISTENING"]').click()
  await next.click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await next.click()
  await expect(page).toHaveURL('/student/home')
  return learner
}

/** Finishes a unit's lessons with every question skipped: a lesson is done whatever its score. */
async function finishUnit(request: APIRequestContext, headers: Record<string, string>, unitNumber: number) {
  const { levels } = await resultOf<LearnPath>(request.get(API_BASE_URL + '/students/learn/path', { headers }))
  const unit = levels.flatMap((level) => level.units).find((item) => item.number === unitNumber)
  if (!unit) throw new Error(`Missing learning path unit ${unitNumber}`)
  for (const stop of unit.lessons) {
    await skipLessonQuestions(request, headers, stop.id)
  }
}

test('a wrong answer in a taken quiz is corrected in a copy that takes the place of the lesson', async ({
  page,
  request,
}) => {
  const learner = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const { classes } = await resultOf<MyClasses>(request.get(API_BASE_URL + '/students/classes', { headers: learner }))
  const course = requireFixture(
    classes.find((item) => !item.archived && item.lessons.some((lesson) => lesson.hasResults)),
    'active class with a submitted quiz',
  )
  const taken = requireFixture(
    course.lessons.find((lesson) => lesson.hasResults),
    'lesson with a submitted quiz',
  )
  const original = `/admin/content/classes/${course.summary.id}/lessons/${taken.id}`

  await signIn(page, E2E_ACCOUNTS.admin, original + '/quiz')
  await expect(page.locator('main')).toContainText('To correct one, copy the lesson')
  await expect(page.getByTestId('add-question')).toBeHidden()
  await page.getByTestId('copy-lesson').click()
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/quiz') && !url.pathname.startsWith(original + '/'))
  const copy = await numberIn(new URL(page.url()).pathname, /lessons\/(\d+)\/quiz$/)
  await expect(page.getByRole('status').filter({ hasText: 'Copied as a draft.' })).toBeVisible()
  await expect(page.getByTestId('quiz-question')).toHaveCount(5)

  await page.getByRole('button', { name: 'Edit question 1', exact: true }).click()
  const editor = page.getByRole('dialog')
  await editor
    .getByLabel(/^Question/)
    .first()
    .fill('The corrected question')
  await page.getByTestId('question-save').click()
  await expect(page.getByTestId('quiz-question').first()).toContainText('The corrected question')
  await page.getByTestId('open-publish').click()
  await page.getByTestId('publish-confirm').click()
  await expect(page.getByTestId('lesson-status')).toContainText('Published')

  // The copy stands right after the lesson it corrects, which can then be withdrawn.
  await page.getByTestId('open-class').click()
  const rows = page.getByTestId('class-lesson')
  await expect(rows.filter({ hasText: taken.title })).toHaveCount(2)
  await page.goto(original)
  await page.getByTestId('archive-lesson').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-lesson')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)

  await signIn(page, E2E_ACCOUNTS.student, `/student/classes/${course.summary.id}`)
  const lessons = page.locator('.student-class-lesson').filter({ hasText: taken.title })
  await expect(lessons).toHaveCount(2)
  await expect(lessons.first()).toContainText('No longer available · results')
  await expect(lessons.last()).toContainText('Not started')
  await lessons.first().click()
  await expect(page).toHaveURL(`/student/classes/${course.summary.id}/lessons/${taken.id}`)
  await expect(page.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
  await expect(page.getByTestId('quiz-start')).toHaveCount(0)
  await expect(page.locator('main a[href*="/activities/"]')).toHaveCount(0)
  await page.locator('main a[href*="/attempts/"]').first().click()
  await expect(page.getByTestId('quiz-result')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retake quiz' })).toHaveCount(0)
  await page.getByRole('link', { name: taken.title, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
  await page.locator('main a[href="/student/classes/' + course.summary.id + '"]').click()
  await expect(page).toHaveURL(`/student/classes/${course.summary.id}`)
  await lessons.last().click()
  await expect(page).toHaveURL(`/student/classes/${course.summary.id}/lessons/${copy}`)
})

test('a plan says when lessons were published on its way and counts them once it is rebuilt', async ({
  page,
  request,
}) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const addedUnit = await adminUnitUrl(request, admin, 7)
  await startPlan(page, 'Growing Path', 'added-lessons', { goal: 'TELL_TIME', level: 'BEGINNER_2' })

  try {
    await resultOf(request.post(`${addedUnit}/publish`, { headers: admin }))
    await page.goto('/student/progress/plan')
    const path = page.getByTestId('plan-path')
    await expect(path).not.toContainText('Unit 7')
    const notice = page.getByTestId('plan-lessons-added')
    await expect(notice).toContainText('New lessons were added on your way.')
    await notice.getByRole('button').click()
    await page.getByTestId('rebuild').click()
    await expect(notice).toBeHidden()
    await expect(path).toContainText('Unit 7')
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (headers) => request.post(`${addedUnit}/unpublish`, { headers }))
  }
})

test('a checkpoint asks nothing about a unit that left the path', async ({ page, request }) => {
  const admin = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const withdrawnUnit = await adminUnitUrl(request, admin, 9)
  const learner = await startPlan(page, 'Level Three', 'checkpoint-unit', {
    goal: 'GET_AROUND',
    level: 'ELEMENTARY',
  })
  const headers = await apiAuthHeaders(request, learner)
  await page.goto('/student/learn')
  const checkpoint = page.getByTestId('checkpoint').filter({ hasText: 'HSK 3 checkpoint' })
  await expect(checkpoint).toContainText('10 questions')

  try {
    await resultOf(request.post(`${withdrawnUnit}/unpublish`, { headers: admin }))
    await finishUnit(request, headers, 10)
    await page.reload()
    await expect(checkpoint).toContainText('6 questions')
    const loading = page.waitForResponse((response) => /\/learn\/lessons\/\d+$/.test(response.url()))
    await checkpoint.getByRole('link').click()
    expect((await resultOf<LessonPlay>(loading)).questions).toHaveLength(6)
    await expect(page.getByTestId('check')).toBeVisible()
  } finally {
    await bestEffortApi(request, E2E_ACCOUNTS.admin, (auth) =>
      request.post(`${withdrawnUnit}/publish`, { headers: auth }),
    )
  }
})

test('a learner with every lesson done is offered practice and classes, not a new goal', async ({ page, request }) => {
  const learner = await startPlan(page, 'Path Finisher', 'path-finished', {
    goal: 'SHORT_CHATS',
    level: 'INTERMEDIATE',
  })
  await page.goto('/student/progress/plan')
  await expect(page.getByTestId('update-goal')).toBeVisible()
  const headers = await apiAuthHeaders(request, learner)
  await finishUnit(request, headers, 11)
  await finishUnit(request, headers, 12)

  await page.goto('/student/progress/plan?edit=goal')
  const notice = page.getByTestId('plan-path-finished')
  await expect(notice).toContainText('You have finished every lesson on your path.')
  await expect(page.getByTestId('update-goal')).toBeHidden()
  await expect(page.getByTestId('update-goal-drawer')).toBeHidden()
  await notice.getByRole('link', { name: 'Open Practice' }).click()
  await expect(page).toHaveURL(/\/student\/practice\//)
  await page.goBack()
  await notice.getByRole('link', { name: 'Find classes' }).click()
  await expect(page).toHaveURL('/student/classes/find')
})
