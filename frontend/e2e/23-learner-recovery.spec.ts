import type { Page } from '@playwright/test'

import { useLocalSpeech } from './localSpeech'
import { signInAmira } from './studentSupport'
import { CONNECTION_RESET, expect, test } from './support'

test.use({ actionTimeout: 9000 })

const lesson = '/student/classes/1/lessons/1'
async function abortOnce(page: Page, path: string) {
  await page.route('**/api/v1/students/' + path, (route) => route.abort('connectionreset'), { times: 1 })
}

test('independent hint and XP requests recover on Account and agree with Practice', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await abortOnce(page, 'hint-settings')
  await abortOnce(page, 'daily-goal')
  await signInAmira(page, '/student/account')
  await page.getByTestId('hints-retry').click()
  await expect(page.getByTestId('account-hints').locator('[aria-pressed=true]')).toHaveCount(1)
  await page.getByTestId('account-goal-retry').click()
  const goal = page.locator('[data-testid^="account-goal-"][aria-pressed=true]')
  await expect(goal).toHaveCount(1)
  const saved = (await goal.getAttribute('data-testid'))!.split('-').at(-1)
  await page.goto('/student/practice/revision')
  await expect(page.getByTestId('daily-goal')).toContainText('/ ' + saved + ' XP')
})

test('offline home retains its last goal through a failed refresh and opens its current action', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  await signInAmira(page)
  const action = page.getByTestId('home-goal-action')
  await expect(action).toBeVisible()
  const original = await action.getAttribute('href')
  expect(original).toMatch(/^\/student\//)
  expectedConsoleErrors.push(/net::ERR_INTERNET_DISCONNECTED/, CONNECTION_RESET)
  await context.setOffline(true)
  await page.getByTestId('home-retry').click()
  await expect(page.locator('.data-notice')).toBeVisible()
  await expect(action).toHaveAttribute('href', original!)
  await abortOnce(page, 'home')
  await context.setOffline(false)
  await expect(page.getByTestId('home-offline')).toHaveCount(0)
  await page.locator('.data-notice button').click()
  await expect(page.locator('.data-notice')).toHaveCount(0)
  await action.click()
  await expect(page).toHaveURL(original!)
})

test('calendar month navigation returns to the current month and stops at its upper bound', async ({ page }) => {
  await signInAmira(page, '/student/progress')
  const month = page.locator('.progress-calendar-month')
  const label = month.locator('h3')
  const current = await label.innerText()
  const buttons = month.getByRole('button')
  await expect(buttons.last()).toHaveAttribute('aria-disabled', 'true')
  await buttons.first().click()
  await expect(label).not.toHaveText(current)
  await buttons.last().click()
  await expect(label).toHaveText(current)
  await expect(buttons.last()).toHaveAttribute('aria-disabled', 'true')
})

test('a class lesson retries in place and pronounces both the key phrase and flashcard currently on screen', async ({
  page,
  expectedConsoleErrors,
}) => {
  const speech = await useLocalSpeech(page)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await abortOnce(page, 'classes/lessons/1')
  await signInAmira(page, lesson)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  const row = page.locator('.key-phrase-row').first()
  const text = await row.locator('.key-phrase-chinese').innerText()
  await row.getByRole('button').click()
  await expect.poll(() => speech.at(-1)).toBe(text)
  await page.locator('a[href*="/activities/flashcards/"]').first().click()
  const card = await page.locator('.class-flashcard-word').innerText()
  await page.locator('.class-flashcard-stack .class-player-row button').first().click()
  await expect.poll(() => speech.slice(-2)).toEqual([text, card])
})

test('a lost matching result retries the same operation and permits a fresh board', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await signInAmira(page, lesson)
  await page.locator('a[href*="/activities/matching/"]').first().click()
  const url = '**/api/v1/students/classes/activities/matching/*/check?*'
  let id: string | null = null
  let saved: unknown
  await page.route(
    url,
    async (route) => {
      id = new URL(route.request().url()).searchParams.get('operationId')
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      saved = (await response.json()).data
      await route.abort('connectionreset')
    },
    { times: 1 },
  )
  for (const [question, answer] of [
    ['你叫什么名字？', '我叫 Amira。'],
    ['你是老师吗？', '不是，我是学生。'],
    ['你是学生吗？', '是，我是大学生。'],
    ['谢谢！', '不客气！'],
  ]) {
    await page.locator('.class-matching-chinese').filter({ hasText: question }).click()
    await page.locator('.class-matching-meaning').filter({ hasText: answer }).click()
  }
  const retry = page.getByTestId('matching-check-again')
  await expect(retry).toBeVisible()
  expect(id).toBeTruthy()
  const result = page.waitForResponse(url)
  await retry.click()
  const replay = await result
  expect(new URL(replay.url()).searchParams.get('operationId')).toBe(id)
  expect(replay.ok()).toBe(true)
  expect((await replay.json()).data).toEqual(saved)
  await expect(page.getByTestId('activity-done')).toBeVisible()
  await page.getByRole('button', { name: 'Practise again' }).click()
  await expect(page.locator('.class-matching-chinese')).toHaveCount(4)
  await expect(page.getByTestId('activity-done')).toHaveCount(0)
})

test('a submitted quiz opens a retake, keeps an answer across Previous and leaves the best score intact on discard', async ({
  page,
}) => {
  await signInAmira(page, lesson)
  const quiz = page.getByRole('region', { name: 'Lesson quiz' })
  const best = (await quiz.innerText()).match(/\d+%/)![0]
  await quiz.getByRole('link', { name: 'Retake quiz' }).click()
  const right = [/^我叫 Amira。/, /^Student$/, /^Nice to meet you\.$/, /^Name$/, /^你是学生吗？/]
  for (const [i, answer] of right.entries()) {
    await page.getByRole('radio').filter({ hasNotText: answer }).first().click()
    if (i < right.length - 1) await page.getByTestId('quiz-next').click()
  }
  await page.getByTestId('quiz-submit').click()
  await page.getByRole('button', { name: 'Retake quiz' }).click()
  await page.getByRole('radio').first().click()
  await page.getByTestId('quiz-next').click()
  await expect(page.getByTestId('quiz-position')).toHaveText('Question 2 of 5')
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(page.getByRole('radio').first()).toBeChecked()
  await page.getByRole('button', { name: 'Leave the quiz' }).click()
  await page.getByRole('button', { name: 'Discard attempt', exact: true }).click()
  await expect(page).toHaveURL(lesson)
  await page.reload()
  await expect(quiz).toContainText(best)
  await expect(quiz.getByRole('link', { name: 'Retake quiz' })).toBeVisible()
})

test('the Learn review entry retries the selected lesson without losing its place', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signInAmira(page, '/student/learn')
  const review = page.getByTestId('daily-review').getByRole('link')
  const destination = await review.getAttribute('href')
  expect(destination).toMatch(/\/learn\/lessons\/\d+$/)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await abortOnce(page, 'learn/lessons/*')
  await review.click()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page).toHaveURL(destination!)
  await expect(page.getByTestId('question-stage')).toBeVisible()
})

test('empty practice search clears without losing the selected flashcard, spoken word or rating', async ({ page }) => {
  const speech = await useLocalSpeech(page)
  await signInAmira(page, '/student/practice/flashcards')
  const sets = page.getByRole('navigation', { name: 'Practice sets' })
  await sets.getByRole('searchbox').fill('Travel Words')
  await sets.getByRole('link', { name: /^Travel Words/ }).click()
  const card = page.getByTestId('flashcard')
  await expect(card).toContainText('机场')
  const path = page.url()
  const search = sets.getByRole('searchbox')
  await search.fill('no such flashcard set')
  await page.getByTestId('sets-no-match').getByRole('button').click()
  await expect(search).toHaveValue('')
  await expect(page).toHaveURL(path)
  await card.locator('.learn-listen-play').click()
  await expect.poll(() => speech.at(-1)).toBe('机场')
  await card.locator('.practice-card-face').click()
  await expect(card).toContainText('airport')
  await page.getByTestId('flip-back').click()
  await expect(card).toContainText('机场')
  await expect(page.getByTestId('flip')).toBeVisible()
})

test('listening retries the same word when the first play fails and permits slower playback', async ({ page }) => {
  const speech = await useLocalSpeech(page, 'fail-first')
  await signInAmira(page, '/student/practice/listening')
  const sets = page.getByRole('navigation', { name: 'Practice sets' })
  await sets.getByRole('link', { name: /^Numbers You Hear/ }).click()
  await page.locator('.learn-listen-play').click()
  await page.getByTestId('audio-retry').click()
  await page.locator('.learn-listen-slow').click()
  await expect.poll(() => speech).toEqual(['三', '三', '三'])
  await expect(page.getByTestId('audio-failed')).toHaveCount(0)
  await page.getByRole('button', { name: /^三( |$)/ }).click()
  await expect(page.getByTestId('answer-sure')).toBeEnabled()
})

test('typing recovers a failed candidate request, clears the selected word and checks an explicit skip', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  await signInAmira(page, '/student/practice/typing')
  await page
    .getByRole('navigation', { name: 'Practice sets' })
    .getByRole('link', { name: /^Greetings/ })
    .click()
  const input = page.getByTestId('typing-input')
  await abortOnce(page, 'practice/typing/sets/*/candidates*')
  await input.fill('xiexie')
  await page.locator('.practice-typing').getByRole('button', { name: 'Try again' }).click()
  await expect(input).toHaveValue('xiexie')
  await page.getByTestId('candidates').getByRole('button', { name: '谢谢', exact: true }).click()
  await page.getByTestId('reset').click()
  await expect(input).toHaveValue('')
  await expect(page.getByTestId('reset')).toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('skip').click()
  await expect(page.getByTestId('check-bar')).toContainText('谢谢')
  await page.getByTestId('continue').click()
  await expect(page.getByTestId('practice-counter')).toContainText('2')
})
