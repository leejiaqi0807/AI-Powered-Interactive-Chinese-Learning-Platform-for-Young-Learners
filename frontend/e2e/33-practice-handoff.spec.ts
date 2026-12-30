import type { Page } from '@playwright/test'

import { fixtureSql, studentId } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  numberIn,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  resetNextRequest,
  sidebar,
  test,
} from './support'

async function reviewCards(page: Page, saveFirst = false) {
  const counter = page.getByTestId('practice-counter')
  await expect(counter).toHaveText(/^Card 1 of \d+$/)
  const count = await numberIn(counter.innerText(), /of (\d+)$/)
  let meaning = ''
  for (let index = 0; index < count; index++) {
    await expect(counter).toHaveText(`Card ${index + 1} of ${count}`)
    await page.getByTestId('flip').click()
    if (saveFirst && index === 0) {
      meaning = await page.locator('.practice-card-meaning').innerText()
      await page.getByTestId('rate-learning').click()
    } else {
      await page.getByTestId('rate-known').click()
    }
  }
  await expect(page.getByTestId('set-done')).toContainText('Set reviewed')
  return meaning
}

test('the next flashcard set skips one finished in another tab, even after retrying a catalogue refresh', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  const learner = await registerStudent(page, 'Card Learner', 'cross-tab-sets')
  const owner = studentId(learner.email)
  await postponeSetup(page)
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  await reviewCards(page)
  const done = page.getByTestId('set-done')
  const next = page.getByTestId('next-set')
  const second = await requiredAttribute(next, 'href')
  const original = await done.innerText()
  const [other] = await Promise.all([context.waitForEvent('page'), next.click({ modifiers: ['ControlOrMeta'] })])
  await expect(other).toHaveURL(second)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/students/practice/flashcards/sets')
  await reviewCards(other)
  const third = await requiredAttribute(other.getByTestId('next-set'), 'href')
  expect(third).not.toBe(second)
  await page.bringToFront()
  const retry = page.locator('.practice-set-list .callout')
  await expect(retry).toContainText('Result saved. The set list couldn’t refresh.')
  expect(await done.innerText()).toBe(original)
  await retry.getByRole('button', { name: 'Try again' }).click()
  await expect(retry).toBeHidden()
  await expect(page.locator(`.practice-set-row[href="${second}"]`)).toContainText('Completed')
  await expect(next).toHaveAttribute('href', third)
  await next.click()
  await expect(page).toHaveURL(third)
  const meaning = await reviewCards(page, true)
  await expect(done).toContainText('1 added to Revision')
  await page.getByRole('link', { name: /^Revision/ }).click()
  await expect(page.getByTestId('revision-row')).toContainText(meaning)
  await page.getByTestId('start-review').click()
  await page.getByRole('button', { name: meaning, exact: true }).click()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  await page.getByTestId('continue').click()
  await expect(page.getByTestId('review-complete').getByRole('definition')).toHaveText(['+10', '1', '0'])
  await page.getByRole('link', { name: 'Continue learning' }).click()
  await expect(page).toHaveURL('/student/learn')
  await expect(page.getByTestId('level-1')).toBeVisible()
  expect(
    fixtureSql(
      `SELECT COUNT(*),COUNT(DISTINCT activity_id) FROM practice_completions
       WHERE student_id=${owner} AND practice_type='FLASHCARDS'`,
    ).trim(),
  ).toBe('3\t3')
  expect(
    fixtureSql(`SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${owner} AND cleared_at IS NULL`).trim(),
  ).toBe('0')
})
