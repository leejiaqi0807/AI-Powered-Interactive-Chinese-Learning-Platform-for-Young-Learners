import { E2E_ACCOUNTS } from './accounts'
import { CONNECTION_RESET, expect, signIn, signOut, test } from './support'

test('class and unit edits, lesson revisions, withdrawal and restoration preserve historical results', async ({
  page,
  expectedConsoleErrors,
}) => {
  page.setDefaultTimeout(12000)
  const admin = '/admin/content/classes/1'
  const lesson = admin + '/lessons/1'
  const learner = '/student/classes/1'
  const newTitle = 'Campus Mandarin for beginners'
  const published = 'Meeting Classmates'
  const revision = published + ' on campus'
  await signIn(page, E2E_ACCOUNTS.admin, admin + '/details')
  const title = page.getByTestId('class-title')
  const original = await title.inputValue()
  await title.fill(newTitle)
  await page.getByTestId('save-details').click()
  await expect(page.locator('h1')).toHaveText(newTitle)
  await page.goto(admin)
  const unit = page.getByTestId('class-unit').first()
  await unit.getByRole('button', { name: 'Rename First Conversations', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('First conversations on campus')
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(unit).toContainText('First conversations on campus')
  await page.goto(lesson)
  const name = page.locator('#lesson-title')
  const save = page.getByTestId('save-draft')
  const discard = page.getByTestId('discard-changes')
  const unitChoice = page.locator('#lesson-unit')
  const currentUnit = await unitChoice.inputValue()
  await unitChoice.selectOption({ index: 1 })
  await expect(unitChoice).not.toHaveValue(currentUnit)
  await unitChoice.selectOption(currentUnit)
  await name.fill('Temporary revision')
  expectedConsoleErrors.push(CONNECTION_RESET)
  // The page reads the lesson again as soon as the save is lost. Playwright can drop that request while it takes a
  // one-time route away, so this route stays and lets later saves through.
  let lost = false
  await page.route('**/api/v1/admin/lessons/1/content*', (route) => {
    if (lost) return route.continue()
    lost = true
    return route.abort('connectionreset')
  })
  await save.click()
  await expect(name).toHaveValue('Temporary revision')
  await page.getByTestId('retry-save').click()
  await discard.click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(name).toHaveValue(published)
  await name.fill(revision)
  await save.click()
  await expect(discard).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student, learner)
  await expect(page.locator('h1')).toHaveText(newTitle)
  await expect(page.getByRole('main')).toContainText('First conversations on campus')
  await expect(page.getByRole('main')).not.toContainText(revision)
  await expect(page.getByRole('main')).toContainText(published)
  const attempt = '/student/quiz/1/attempts/8'
  await page.goto(attempt)
  const result = page.getByTestId('quiz-result')
  await expect(result).toContainText('60%')
  const originalScore = await result.textContent()
  await signOut(page, E2E_ACCOUNTS.student)

  await signIn(page, E2E_ACCOUNTS.admin, lesson)
  await expect(name).toHaveValue(revision)
  await page.getByTestId('open-publish').click()
  await page.getByTestId('publish-confirm').click()
  await expect(page.getByTestId('publish-dialog')).toBeHidden()
  await expect(discard).toBeHidden()
  await page.getByTestId('archive-lesson').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-lesson')).toBeVisible()
  await page.getByTestId('read-only-reason').locator('..').locator('..').getByRole('link').click()
  await expect(page).toHaveURL(admin)
  await page.goto(lesson)
  await page.getByTestId('restore-lesson').click()
  await expect(page.getByTestId('archive-lesson')).toBeVisible()
  await page.goto(admin)
  await page.getByTestId('archive-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-class')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student, learner)
  await expect(page.getByRole('main')).toContainText(/archived/i)
  await page.goto(attempt)
  await expect(result).toBeVisible()
  expect(await result.textContent()).toBe(originalScore)
  await signOut(page, E2E_ACCOUNTS.student)

  await signIn(page, E2E_ACCOUNTS.admin, admin + '/details')
  await page.getByTestId('restore-class').click()
  await expect(title).toBeEnabled()
  await title.fill(original)
  await page.getByTestId('save-details').click()
  await expect(page.locator('h1')).toHaveText(original)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student, learner + '/lessons/1')
  await expect(page.locator('h1')).toHaveText(revision)
  await expect(page.locator('.student-lesson-best-figure')).toHaveText(/\d+%/)
})
