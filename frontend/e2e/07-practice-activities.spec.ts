import type { Page } from '@playwright/test'

import type { RewardSummaryResponse } from '../src/types/api'
import type { TodaySummary } from '../src/types/learn'
import { signInAmira } from './studentSupport'
import { CONNECTION_RESET, expect, expectLeaveStep, requireFixture, test, vary } from './support'

async function openSet(page: Page, slug: string, title: string) {
  await signInAmira(page, '/student/practice/' + slug)
  const sets = page.getByRole('navigation', { name: 'Practice sets' })
  await sets.getByRole('searchbox').fill(title)
  await sets.getByRole('link', { name: new RegExp('^' + title + ' ') }).click()
  await expect(page).toHaveURL(new RegExp('/student/practice/' + slug + '\\?set=\\d+$'))
  await expect(page.locator('.practice-stage h2').first()).toContainText(title)
}

test('a platform day rollover updates the XP meter without restarting an unfinished typing exercise', async ({
  page,
}) => {
  await page.clock.install()
  let tomorrow = false
  await vary<RewardSummaryResponse>(page, 'students/rewards', () => ({
    platformDay: tomorrow ? '2027-01-01' : '2026-12-31',
    nextDayInMillis: tomorrow ? 86_400_000 : 60_000,
  }))
  await vary<TodaySummary>(page, 'students/today', () => ({
    todayXp: tomorrow ? 0 : 15,
    dailyGoalXp: 20,
    goalReached: false,
  }))
  await openSet(page, 'typing', 'Greetings')
  const input = page.getByTestId('typing-input')
  const meter = page.getByTestId('daily-goal')
  await expect(meter).toContainText('15 / 20 XP')
  await input.fill('ni')
  tomorrow = true
  await page.clock.fastForward(61000)
  await expect(meter).toContainText('0 / 20 XP')
  await expect(input).toHaveValue('ni')
  await expect(input).toBeFocused()
})

async function cancelSwitch(page: Page) {
  await page.getByTestId('type-flashcards').click()
  const dialog = await expectLeaveStep(page, 'Leave this set?', 'Leave')
  await dialog.getByTestId('confirm-dialog-cancel').click()
  await expect(dialog).toBeHidden()
}

async function checkCorrect(page: Page, guess = false) {
  await page.getByTestId(guess ? 'answer-guess' : 'answer-sure').click()
  await expect(page.getByTestId('check-bar')).toContainText(guess ? 'Correct, counted as a guess.' : 'Correct!')
  await page.getByTestId('continue').click()
}

test('Listening repeats a correct guess once and counts the original five questions', async ({ page }) => {
  await openSet(page, 'listening', 'Numbers You Hear')
  for (const [index, word] of ['三', '八', '十二', '五十', '九十九', '三'].entries()) {
    if (index === 5) await expect(page.getByTestId('once-more')).toBeVisible()
    const option = page.getByRole('button', { name: new RegExp('^' + word + '( |$)') })
    await option.click()
    if (index === 0) {
      await cancelSwitch(page)
      await expect(option).toHaveAttribute('aria-pressed', 'true')
    }
    await checkCorrect(page, index === 0)
  }
  await expect(page.getByTestId('set-done')).toContainText('5 of 5 correct')
})

test('Typing keeps unfinished pinyin through navigation cancellation and accepts complete candidates', async ({
  page,
}) => {
  await openSet(page, 'typing', 'Greetings')
  const input = page.getByTestId('typing-input')
  for (const [pinyin, word] of [
    ['xiexie', '谢谢'],
    ['nihao', '你好'],
    ['zaijian', '再见'],
    ['duibuqi', '对不起'],
    ['laoshi', '老师'],
    ['tongxue', '同学'],
  ] as const) {
    await input.fill(pinyin)
    if (word === '谢谢') {
      await cancelSwitch(page)
      await expect(input).toHaveValue(pinyin)
    }
    const option = page.getByTestId('candidates').getByRole('button', { name: word, exact: true })
    if (word === '你好') {
      const key = await option.locator('.practice-candidate-key').innerText()
      await input.press(key)
      await expect(option).toHaveAttribute('aria-pressed', 'true')
      await expect(input).toHaveValue(pinyin)
    } else await option.click()
    await checkCorrect(page)
  }
  await expect(page.getByTestId('set-done')).toContainText('6 of 6 words correct')
})

test('Drag and drop supports dragging, removing and replacing tiles before grading', async ({ page }) => {
  await openSet(page, 'drag-drop', 'Places on Campus')
  const answer = page.getByTestId('build-answer')
  for (const [index, sentence] of ['我 去 图书馆', '食堂 在 哪儿', '我 住 在 宿舍', '教室 在 二 楼'].entries()) {
    if (index === 0) {
      await page.getByRole('button', { name: '学校', exact: true }).dragTo(answer)
      await cancelSwitch(page)
      await expect(answer).toContainText('学校')
      await answer
        .getByRole('button')
        .dragTo(page.getByRole('group', { name: 'Word tiles' }), { targetPosition: { x: 1, y: 1 } })
      await expect(answer.getByRole('button')).toHaveCount(0)
      await page.getByRole('button', { name: '学校', exact: true }).click()
      await answer.getByRole('button').click()
    }
    for (const word of sentence.split(' ')) await page.getByRole('button', { name: word, exact: true }).click()
    await checkCorrect(page)
  }
  await expect(page.getByTestId('set-done')).toContainText('4 of 4 sentences correct')
})

test('Tracing keeps the first character and requires the second one before completion', async ({
  page,
  expectedConsoleErrors,
}) => {
  await openSet(page, 'tracing', 'Write 中文')
  const canvas = page.locator('canvas.tracing-pad-canvas')
  const done = page.getByTestId('tracing-done')
  // Approximate the two glyphs in canvas coordinates, one pointer stroke at a time.
  const strokes = [
    [
      [54, 96],
      [62, 202],
    ],
    [
      [56, 98],
      [247, 98],
      [240, 202],
    ],
    [
      [62, 195],
      [240, 195],
    ],
    [
      [150, 35],
      [150, 265],
    ],
    [
      [438, 36],
      [459, 74],
    ],
    [
      [342, 94],
      [557, 94],
    ],
    [
      [505, 96],
      [480, 155],
      [426, 213],
      [351, 253],
    ],
    [
      [393, 104],
      [435, 171],
      [493, 223],
      [555, 251],
    ],
  ] as const
  const tools = page.locator('.practice-trace')
  const undo = tools.getByRole('button', { name: 'Undo', exact: true })
  const clear = tools.getByRole('button', { name: 'Clear', exact: true })
  for (const [index, stroke] of [strokes[0], strokes[0], ...strokes].entries()) {
    await canvas.scrollIntoViewIfNeeded()
    const box = requireFixture(await canvas.boundingBox(), 'tracing pad')
    for (const [point, [x, y]] of stroke.entries()) {
      await page.mouse.move(box.x + (x * box.width) / 600, box.y + (y * box.height) / 300, { steps: point ? 6 : 1 })
      if (!point) await page.mouse.down()
    }
    await page.mouse.up()
    if (index < 2) {
      await expect(undo).toHaveAttribute('aria-disabled', 'false')
      await (index === 0 ? undo : clear).click()
      await expect(clear).toHaveAttribute('aria-disabled', 'true')
      await expect(done).toBeDisabled()
    }
    if (index === 5) {
      await cancelSwitch(page)
      await expect(page.getByTestId('stroke-count')).toContainText('Character 2 of 2')
      await expect(done).toBeDisabled()
    }
  }
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/students/practice/tracing/sets', (route) => route.abort('connectionreset'), { times: 1 })
  await done.click()
  const result = page.getByTestId('set-done')
  await expect(result).toContainText('中文 complete')
  await page.getByRole('navigation', { name: 'Practice sets' }).getByRole('button', { name: 'Try again' }).click()
  await expect(result).toContainText('中文 complete')
  await page.getByTestId('practise-again').click()
  await expect(page.getByTestId('stroke-count')).toContainText('Character 1 of 2')
  await expect(done).toBeDisabled()

  // Whoever reaches the pad with the keyboard reads beside it which keys draw.
  const keys = tools.locator('.tracing-keys')
  await expect(keys).toBeHidden()
  await canvas.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(canvas).toBeFocused()
  await expect(keys).toBeVisible()
  await expect(keys).toContainText('Space or Enter starts or ends a stroke')
  for (const key of ['Space', 'ArrowDown', 'ArrowDown', 'Space']) await page.keyboard.press(key)
  await expect(page.getByTestId('stroke-count')).toContainText('1 of 4 strokes')
  await page.keyboard.press('Tab')
  await expect(keys).toBeHidden()
})
