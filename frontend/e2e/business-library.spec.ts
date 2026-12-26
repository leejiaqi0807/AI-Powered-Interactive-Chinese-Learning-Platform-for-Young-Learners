import type { Page } from '@playwright/test'

import { PRACTICE_TYPES, type PracticeType, type PracticeResult } from '../src/types/learn'
import { readFixture } from './courseJourney'
import { fixtureSql } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { skipUntil } from './studentSupport'
import { CONNECTION_RESET, expect, registerStudent, requireFixture, resultOf, test } from './support'

// All answers used by the tester come from a separate read of the disposable seeds, never the learner endpoint.
const sources = {
  FLASHCARDS: 'flashcards',
  LISTENING: 'listening_exercises',
  TRACING: 'tracing_exercises',
  DRAG_DROP: 'drag_drop_activities',
  MATCHING: 'matching_games',
  TYPING: 'typing_exercises',
} as const
type SetKey = { type: PracticeType; id: number; title: string; xp: number; level: number }
function catalogue() {
  return readFixture<SetKey>(
    PRACTICE_TYPES.map(
      (type) => `
    (SELECT HEX(JSON_OBJECT('id',id,'title',title,'xp',xp_reward,'level',hsk_level,'type','${type}'))
     FROM ${sources[type]} WHERE content_status='PUBLISHED' AND created_by_user_id IS NULL
     ${['FLASHCARDS', 'TRACING', 'MATCHING'].includes(type) ? 'AND lesson_id IS NULL' : ''}
     )`,
    ).join(' UNION ALL '),
  ).sort((a, b) => PRACTICE_TYPES.indexOf(a.type) - PRACTICE_TYPES.indexOf(b.type) || a.level - b.level || a.id - b.id)
}

// Hand-drawn paths in a 100 by 100 character cell. The app counts strokes by their starting square.
const strokes: Record<string, number[][]> = {
  学: [
    [22, 12, 31, 25],
    [43, 8, 50, 22],
    [76, 9, 63, 26],
    [14, 30, 10, 47],
    [15, 32, 89, 32, 80, 47],
    [28, 48, 68, 48, 49, 61],
    [49, 61, 52, 79, 48, 93, 35, 88],
    [9, 68, 90, 68],
  ],
  中: [
    [18, 27, 19, 71],
    [19, 28, 82, 28, 80, 70],
    [20, 64, 80, 64],
    [50, 7, 50, 94],
  ],
  文: [
    [43, 8, 52, 20],
    [10, 28, 91, 28],
    [71, 31, 62, 54, 42, 74, 10, 90],
    [29, 35, 48, 66, 69, 83, 93, 88],
  ],
  你: [
    [29, 8, 17, 29, 6, 44],
    [19, 31, 19, 94],
    [53, 8, 42, 26, 32, 37],
    [46, 25, 90, 25, 82, 40],
    [61, 36, 61, 91, 49, 86],
    [45, 49, 32, 73],
    [75, 49, 88, 72],
  ],
  好: [
    [28, 10, 14, 60, 40, 78],
    [41, 28, 32, 63, 12, 89],
    [5, 38, 47, 32],
    [53, 17, 88, 17, 70, 40],
    [70, 39, 70, 90, 59, 85],
    [44, 52, 96, 51],
  ],
  谢: [
    [9, 13, 20, 24],
    [5, 41, 19, 40, 18, 78, 30, 67],
    [47, 8, 41, 19],
    [35, 18, 35, 64],
    [35, 19, 57, 19, 57, 92, 48, 88],
    [35, 32, 55, 32],
    [35, 46, 56, 46],
    [27, 64, 56, 58],
    [62, 48, 48, 69, 27, 84],
    [61, 37, 96, 35],
    [85, 10, 85, 92, 75, 87],
    [65, 48, 74, 61],
  ],
  日: [
    [25, 14, 25, 88],
    [25, 14, 76, 14, 75, 88],
    [26, 48, 73, 48],
    [26, 82, 75, 82],
  ],
  月: [
    [27, 12, 27, 53, 24, 75, 13, 93],
    [28, 12, 77, 12, 77, 92, 63, 88],
    [29, 37, 75, 37],
    [27, 61, 75, 61],
  ],
}

async function trace(page: Page, id: number) {
  const characters = Array.from(fixtureSql(`SELECT target_character FROM tracing_exercises WHERE id=${id}`).trim())
  const pad = page.locator('canvas.tracing-pad-canvas')
  await pad.scrollIntoViewIfNeeded()
  const rect = requireFixture(await pad.boundingBox(), 'writing surface')
  const done = page.getByTestId('tracing-done')
  let count = 0
  for (const [i, char] of characters.entries()) {
    for (const path of requireFixture(strokes[char], char)) {
      await expect(done).toBeDisabled()
      for (let p = 0; p < path.length; p += 2) {
        await page.mouse.move(
          rect.x + (rect.width * (i + path[p]! / 100)) / characters.length,
          rect.y + (rect.height * path[p + 1]!) / 100,
          { steps: p === 0 ? 1 : 4 },
        )
        if (p === 0) await page.mouse.down()
      }
      await page.mouse.up()
      count++
    }
  }
  expect(count).toBe(Number(fixtureSql(`SELECT stroke_count FROM tracing_exercises WHERE id=${id}`)))
  await expect(done).toBeEnabled()
  await done.click()
  return 1
}

function pairs(type: 'FLASHCARDS' | 'MATCHING', id: number) {
  const columns =
    type === 'FLASHCARDS'
      ? ['hanzi', 'meaning', 'flashcard_items', 'flashcard_id']
      : ['left_text', 'right_text', 'matching_game_items', 'matching_game_id']
  const [word, meaning, source, parent] = columns
  return readFixture<{ word: string; meaning: string }>(
    `SELECT HEX(JSON_OBJECT('word',${word},'meaning',${meaning})) FROM ${source} WHERE ${parent}=${id} ORDER BY sort_order`,
  )
}

async function flashcards(page: Page, id: number, stillLearning = false) {
  const cards = pairs('FLASHCARDS', id)
  for (const card of cards) {
    await expect(page.locator('.practice-card-hanzi')).toHaveText(card.word)
    await page.getByTestId('flip').click()
    await expect(page.locator('.practice-card-meaning')).toHaveText(card.meaning)
    await page.getByTestId(stillLearning ? 'rate-learning' : 'rate-known').click()
  }
  return cards.length
}
async function match(page: Page, id: number) {
  const board = pairs('MATCHING', id)
  for (const [index, { word, meaning }] of board.entries()) {
    const tile = page.locator('.practice-match-hanzi').and(page.getByText(word, { exact: true }))
    await tile.click()
    await page.getByTestId('meaning-' + meaning).click()
    if (index + 1 < board.length)
      await expect(page.getByTestId('check-bar')).toContainText('Correct! ' + word + ' — ' + meaning)
  }
  await expect(page.getByTestId('check-bar')).toContainText(board.length + ' of ' + board.length + ' pairs right')
  await page.getByTestId('continue').click()
  return board.length
}

async function confident(page: Page) {
  await page.getByTestId('answer-sure').click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  await page.getByTestId('continue').click()
}
async function listen(page: Page, id: number, spoken: string[]) {
  const { questions } = readFixture<{ questions: { answer: string; audioText: string }[] }>(
    `SELECT HEX(question_payload) FROM listening_exercises WHERE id=${id}`,
  )[0]!
  for (const { answer, audioText } of questions) {
    const prior = spoken.length
    await page.locator('.learn-listen-play').click()
    await expect.poll(() => spoken[prior]).toBe(audioText)
    const choices = page.locator('.learn-option-text')
    const total = await choices.count()
    expect(total).toBeGreaterThanOrEqual(2)
    expect(total).toBeLessThanOrEqual(6)
    await choices.getByText(answer, { exact: true }).click()
    await confident(page)
  }
  return questions.length
}
async function sentences(page: Page, id: number) {
  const items = readFixture<{ sentence: string }>(
    `SELECT HEX(JSON_OBJECT('sentence',drag_text)) FROM drag_drop_items WHERE drag_drop_activity_id=${id} ORDER BY sort_order`,
  )
  for (const { sentence } of items) {
    const tiles = sentence.split(' ')
    for (const tile of tiles) {
      await page
        .getByRole('group', { name: 'Word tiles' })
        .getByRole('button', { name: tile, exact: true, disabled: false })
        .first()
        .click()
    }
    await expect(page.getByTestId('build-answer').getByRole('button')).toHaveText(tiles)
    await confident(page)
  }
  return items.length
}
async function typeWords(page: Page, id: number) {
  const { words } = readFixture<{ words: { hanzi: string; pinyin: string }[] }>(
    `SELECT HEX(word_payload) FROM typing_exercises WHERE id=${id}`,
  )[0]!
  for (const { hanzi, pinyin } of words) {
    const typed = pinyin.normalize('NFD').replace(/[\p{M}\s]/gu, '')
    await page.getByTestId('typing-input').fill(typed)
    await page.getByTestId('candidates').getByRole('button', { name: hanzi, exact: true }).click()
    await confident(page)
  }
  return words.length
}

function perform(page: Page, { type, id }: SetKey, spoken: string[]) {
  switch (type) {
    case 'FLASHCARDS':
      return flashcards(page, id)
    case 'LISTENING':
      return listen(page, id, spoken)
    case 'TRACING':
      return trace(page, id)
    case 'DRAG_DROP':
      return sentences(page, id)
    case 'MATCHING':
      return match(page, id)
    case 'TYPING':
      return typeWords(page, id)
  }
}

function slug(type: PracticeType) {
  return type.toLowerCase().replace('_', '-')
}
async function practise(page: Page, label: string) {
  const user = await registerStudent(page, 'Library Student', label)
  const id = Number(
    fixtureSql(`SELECT s.id FROM student_profiles s JOIN users u ON u.id=s.user_id WHERE u.email='${user.email}'`),
  )
  expect(id).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Practice/ })
    .first()
    .click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  return id
}

test('all 31 installed sets lead into the next set or activity and keep every first completion after reload', async ({
  page,
}) => {
  test.setTimeout(480_000)
  const spoken = await useLocalSpeech(page, 'success')
  const id = await practise(page, 'allsets')
  const rows = catalogue()
  expect(rows).toHaveLength(31)
  expect(rows.filter((row) => row.level === 1)).toHaveLength(24)
  expect(rows.filter((row) => row.level === 2)).toHaveLength(7)
  let total = 0
  for (const [index, item] of rows.entries()) {
    const { type, xp, title } = item
    await test.step(type + ' ' + title, async () => {
      const key = page.getByTestId('set-' + item.id)
      await expect(page.locator('.practice-stage h2').first()).toContainText(title)
      await expect(key).toHaveAttribute('aria-current', 'true')
      const finishing = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith(`/${slug(type)}/sets/${item.id}/complete`),
        { timeout: 60_000 },
      )
      const count = await perform(page, item, spoken)
      const result = await resultOf<PracticeResult>(finishing)
      expect(count).toBeGreaterThan(0)
      const bonus = total < 20 && total + xp >= 20 ? 5 : 0
      const previous = total
      total += xp + bonus
      expect(result).toMatchObject({
        type,
        allCorrect: true,
        correctCount: count,
        itemCount: count,
        xp: { xpEarned: xp, bonusXp: bonus, todayXp: total },
      })
      if (Math.floor(previous / 100) < Math.floor(total / 100)) {
        expect(result.xp.rankUp).not.toBeNull()
        const greeting = page.getByRole('dialog')
        await expect(greeting).toContainText('Rank ' + (Math.floor(total / 100) + 1))
        await greeting.getByRole('button', { name: 'Keep going' }).click()
      } else expect(result.xp.rankUp).toBeNull()
      await expect(page.getByTestId('set-done')).toBeVisible()
      await expect(page.getByTestId('daily-goal')).toContainText(total + ' / 20 XP')
      const next = rows[(index + 1) % rows.length]!
      const base = '/student/practice/' + slug(next.type)
      if (next.type === type) {
        expect(result.nextSet).toMatchObject({ id: next.id, title: next.title })
        await expect(page.getByTestId('next-set')).toContainText(next.title)
        await page.getByTestId('next-set').click()
        await expect(page).toHaveURL(base + '?set=' + next.id)
      } else {
        expect(result.nextSet).toBeNull()
        await page.getByTestId('next-type').click()
        await expect(page).toHaveURL(base)
      }
      expect(
        fixtureSql(
          `SELECT s.total_points,c.correct_count,c.item_count FROM student_profiles s JOIN practice_completions c ON s.id=c.student_id WHERE s.id=${id} AND c.activity_id=${item.id} AND c.practice_type='${type}'`,
        ).trim(),
      ).toBe([total, count, count].join('\t'))
      process.stdout.write('SET_AUDIT ' + [type, item.id, item.level, count, xp, bonus, total].join(' ') + '\n')
    })
  }
  await page.reload()
  await expect(page.getByTestId('daily-goal')).toContainText(total + ' / 20 XP')
  await page.goto('/student/progress')
  await expect(page.getByRole('button', { name: /^300 XP .*Earned$/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your rank' })).toContainText('Spark Champion')
  expect(Number(fixtureSql(`SELECT COUNT(*) FROM practice_completions WHERE student_id=${id}`))).toBe(rows.length)
  expect(Number(fixtureSql(`SELECT COUNT(*) FROM learning_mistakes WHERE student_id=${id}`))).toBe(0)
})

test('a 36-card revision queue crosses a page and a rank, clears in two sessions and offers the remaining Learn group', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(200_000)
  const student = await practise(page, 'batches')
  const xp = () => Number(fixtureSql(`SELECT total_points FROM student_profiles WHERE id=${student}`))
  const sets = catalogue().filter((row) => row.type === 'FLASHCARDS')
  for (const [index, set] of sets.entries()) {
    await expect(page.getByTestId('set-' + set.id)).toHaveAttribute('aria-current', 'true')
    await flashcards(page, set.id, true)
    await expect(page.getByTestId('set-done')).toBeVisible()
    if (index < sets.length - 1) await page.getByTestId('next-set').click()
  }
  expect(xp()).toBe(70)
  for (let lesson = 1; lesson <= 2; lesson++) {
    await page.goto('/student/home')
    await page.getByTestId('home-next').getByRole('link').first().click()
    await expect(page).toHaveURL('/student/learn/lessons/' + lesson)
    if (lesson === 1) {
      expectedConsoleErrors.push(CONNECTION_RESET)
      await page.route('**/students/learn/lessons/1/check*', (route) => route.abort('connectionreset'), { times: 1 })
      await page.getByTestId('skip').click()
      await expect(page.locator('.callout.is-danger[role=alert]')).toBeVisible()
      expect(xp()).toBe(70)
      await expect(page.getByTestId('skip')).toBeEnabled()
    }
    await skipUntil(page, page.getByTestId('say-done'))
    await page.getByTestId('say-done').click()
    await page.getByTestId('lesson-continue').click()
    await expect(page).toHaveURL('/student/learn')
  }
  expect(xp()).toBe(90)
  const pending = () =>
    readFixture<{ word: string; answer: string }>(
      `SELECT HEX(JSON_OBJECT('word',hanzi,'answer',answer)) FROM learning_mistakes WHERE student_id=${student} AND mistake_source='PRACTICE' AND cleared_at IS NULL ORDER BY last_wrong_at,id`,
    )
  const cards = pending()
  expect(cards).toHaveLength(36)
  await page.goto('/student/practice/revision')
  await expect(page.getByTestId('revision-row').first()).toBeVisible()
  await page.route('**/students/mistakes?*', (route) => route.abort('connectionreset'), { times: 1 })
  await page.getByTestId('filter-practice').click()
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  await expect(page.getByTestId('revision-row')).toHaveCount(0)
  expect(pending()).toEqual(cards)
  await retry.click()
  await expect(page.getByTestId('filter-practice')).toHaveAttribute('aria-pressed', 'true')
  const rows = page.getByTestId('revision-row')
  await expect(rows.first()).toContainText(cards.at(-1)!.word)
  const firstPage = await rows.count()
  expect(firstPage).toBeLessThan(36)
  const arrows = page.locator('.pagination-pages button')
  await arrows.last().click()
  await expect(page).toHaveURL(/page=2/)
  await expect(rows.first()).toContainText(cards.at(-1 - firstPage)!.word)
  await page.reload()
  await expect(page.getByTestId('filter-practice')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.first()).toContainText(cards.at(-1 - firstPage)!.word)
  await arrows.first().click()
  await expect(rows.first()).toContainText(cards.at(-1)!.word)
  await page.getByTestId('start-review').click()
  for (const [batch, list] of [cards.slice(0, 20), cards.slice(20)].entries()) {
    for (const [index, { word, answer }] of list.entries()) {
      await expect(page.getByText('Revision · ' + (index + 1) + ' of ' + list.length, { exact: true })).toBeVisible()
      const question = page.getByRole('region', { name: 'Select the correct meaning' })
      await expect(question).toContainText(word)
      await question.getByRole('button', { name: answer, exact: true }).click()
      await page.getByTestId('check').click()
      await expect(page.getByTestId('check-bar')).toContainText('Correct!')
      if (index + 1 === list.length) expect(pending()).toHaveLength(list.length + (batch === 0 ? 16 : 0))
      await page.getByTestId('continue').click()
    }
    if (batch === 0) {
      await expect(page.getByTestId('rank-up')).toContainText('Rank 2')
      await page.getByTestId('rank-up-keep-going').click()
    } else await expect(page.getByTestId('review-xp-note')).toBeVisible()
    await expect(page.getByTestId('review-complete')).toContainText('100 / 20 XP')
    expect(xp()).toBe(100)
    expect(pending()).toEqual(batch === 0 ? cards.slice(20) : [])
    await page.getByTestId('review-more').click()
  }
  await expect(page).toHaveURL(/review\?source=LEARN/)
  await page.getByRole('button', { name: 'Leave the review' }).click()
  await expect(page.getByTestId('filter-learn')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.first()).toBeVisible()
  await expect(page.getByTestId('filter-practice')).toContainText('0')
  expect(
    Number(
      fixtureSql(
        `SELECT COUNT(*) FROM points_transactions WHERE student_id=${student} AND source_type='MISTAKES_REVIEW'`,
      ),
    ),
  ).toBe(1)
})
