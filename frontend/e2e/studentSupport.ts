import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

import type { PageResponse } from '../src/types/api'
import type { ClassCard, QuizResult, QuizSession, StudentClass, StudentLesson } from '../src/types/classes'
import type { LearningPlan } from '../src/types/plan'
import type { LessonPlay, LessonResult, LevelCheckLevel, QuestionView } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, readFixture } from './localDatabase'
import { API_BASE_URL, numberIn, requireFixture, resultOf, signIn, waitForApi } from './support'

/** Preview and archived lessons show the quiz button, but neither may create a new attempt. */
export async function expectReadOnlyQuiz(button: Locator): Promise<void> {
  const page = button.page()
  const path = page.url()
  const attempts = () => fixtureSql('SELECT COUNT(*), MAX(id), MAX(updated_at) FROM quiz_attempts')
  const before = attempts()
  await expect(button).toBeDisabled()
  await button.scrollIntoViewIfNeeded()
  const box = requireFixture(await button.boundingBox(), 'disabled quiz button')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page).toHaveURL(path)
  await expect(button).toBeDisabled()
  expect(attempts()).toBe(before)
}

/** Skip the questions on screen, of a lesson, a review or a level check, until `end` takes their place. */
export async function skipUntil(page: Page, end: Locator): Promise<void> {
  const skip = page.getByTestId('skip')
  for (let skipped = 0; ; skipped++) {
    await expect(skip.or(end)).toBeVisible()
    if (await end.isVisible()) return
    expect(skipped, 'questions skipped').toBeLessThan(20)
    await skip.click()
    await page.getByTestId('continue').click()
  }
}

/** Select the next available copy when a sentence uses the same tile more than once. */
export async function selectWordTiles(page: Page, sentence: string) {
  const bank = page.getByRole('group', { name: 'Word tiles' })
  for (const name of sentence.split(' ')) {
    await bank.getByRole('button', { name, exact: true, disabled: false }).first().click()
  }
}

export async function chooseAnswer(page: Page, question: QuestionView, answer: string) {
  if (question.answerKind !== 'CHOICE') return selectWordTiles(page, answer)
  const index = question.options.findIndex((option) => option.text === answer)
  expect(index, answer).toBeGreaterThanOrEqual(0)
  await page.getByTestId('option-' + index).click()
}

export interface CurriculumStop {
  id: number
  kind: LessonPlay['kind']
  xp: number
  answers: Record<number, string>
}

/** Play the questions served for this lesson, skipping after a chosen score to check the pass threshold. */
export async function playCurriculumStop(
  page: Page,
  stop: CurriculumStop,
  lesson: LessonPlay,
  correctCount = lesson.questions.length,
) {
  const complete = waitForApi(page, 'POST', `/students/learn/lessons/${stop.id}/complete`)
  for (const [position, question] of lesson.questions.entries()) {
    const answer = stop.answers[question.id]
    if (!answer) throw new Error('Missing fixture answer for question ' + question.id)
    if (position >= correctCount) {
      await expect(page.getByTestId('audio-failed')).toHaveCount(0)
      await page.getByTestId('skip').click()
    } else {
      await chooseAnswer(page, question, answer)
      if (question.answerKind !== 'CHOICE') {
        await expect(page.getByTestId('build-answer').getByRole('button')).toHaveText(answer.split(' '))
      }
      await page.getByTestId('check').click()
      await expect(page.getByRole('status').filter({ hasText: 'Nice!' })).toBeVisible()
    }
    await page.getByTestId('continue').click()
  }
  if (stop.kind !== 'CHECKPOINT') await page.getByTestId('say-done').click()
  return resultOf<LessonResult>(complete)
}

export async function returnToMap(page: Page, result: LessonResult) {
  await page.getByTestId('lesson-continue').click()
  if (result.xp.rankUp) await page.getByTestId('rank-up-keep-going').click()
  await expect(page).toHaveURL('/student/learn')
  await expect(page.getByTestId('next-goal')).toBeVisible()
}

/** Use only the isolated fixture for the key. The UI and the server still grade each response. */
function lessonAnswers(id: number) {
  expect(Number.isSafeInteger(id) && id > 0).toBe(true)
  const rows = readFixture<{ questionId: number; answer: string }>(`
    SELECT HEX(JSON_OBJECT('questionId',q.id,'answer',q.answer))
    FROM learn_questions q LEFT JOIN learn_units u ON q.source_unit_id=u.id
    WHERE q.lesson_id=${id} AND (q.source_unit_id IS NULL OR u.publish_status='PUBLISHED')
    ORDER BY q.position,q.id`)
  expect(rows.length).toBeGreaterThan(0)
  return rows
}

/** Leave one scored miss when the next step is to open Revision. */
export async function answerLesson(page: Page, withMiss = false) {
  const stage = page.getByTestId('question-stage')
  await expect(stage).toBeVisible()
  const id = Number(new URL(page.url()).pathname.split('/').pop())
  const questions = lessonAnswers(id)
  if (withMiss) expect(questions.length).toBeGreaterThanOrEqual(4)
  for (const [index, { answer }] of questions.entries()) {
    await expect(stage).toBeVisible()
    if (withMiss && index === 0) {
      await page.getByTestId('skip').click()
    } else {
      if (await page.getByTestId('option-0').isVisible()) {
        await stage.locator('.learn-option-text').getByText(answer, { exact: true }).first().click()
      } else await selectWordTiles(page, answer)
      await page.getByTestId('check').click()
      await expect(page.getByRole('status').filter({ hasText: 'Nice!' })).toBeVisible()
    }
    await page.getByTestId('continue').click()
  }
  await expect(page.getByTestId('say-done')).toBeVisible()
}

export async function finishLesson(page: Page, withMiss = false) {
  const say = page.getByTestId('say-done')
  await answerLesson(page, withMiss)
  const saved = page.waitForResponse('**/students/learn/lessons/*/complete?*')
  await say.click()
  const result = await resultOf<LessonResult>(saved)
  expect(result.passed).toBe(true)
  await returnToMap(page, result)
  return result
}

/** Complete prerequisites by submitting the correct answers for every served question. */
export async function completeLessonQuestions(request: APIRequestContext, headers: Record<string, string>, id: number) {
  const lesson = API_BASE_URL + '/students/learn/lessons/' + id
  const { questions } = await resultOf<LessonPlay>(request.get(lesson, { headers }))
  const answers = lessonAnswers(id)
  expect(answers.map((q) => q.questionId)).toEqual(questions.map((q) => q.id))
  const saved = await resultOf<LessonResult>(request.post(lesson + '/complete', { headers, data: { answers } }))
  expect(saved).toMatchObject({ passed: true, accuracy: 100 })
}

/** Search from the current catalogue page through the last one, including checks that a draft stays hidden. */
export async function findClass(page: Page, title: string) {
  const results = page.locator('.class-catalogue-results')
  await expect(results).toBeVisible()
  const link = results.getByRole('link', { name: 'View class ' + title, exact: true })
  const next = results.locator('.pagination-pages button').last()
  while (!(await link.isVisible()) && (await next.isVisible()) && (await next.isEnabled())) {
    const summary = results.locator('.pagination-summary')
    const previous = await summary.innerText()
    await next.click()
    await expect(summary).not.toHaveText(previous)
  }
  return link
}

export async function classNamed(request: APIRequestContext, title: string): Promise<number> {
  const { items } = await resultOf<PageResponse<ClassCard>>(
    request.get(API_BASE_URL + '/public/classes?page=0&size=20'),
  )
  return requireFixture(
    items.find((item) => item.title === title),
    `class "${title}"`,
  ).id
}

/** Join a published class through the API and open its first lesson on the learner's other device. */
export async function joinFirstLesson(request: APIRequestContext, headers: Record<string, string>, classId: number) {
  const classes = API_BASE_URL + '/students/classes'
  await resultOf(request.post(`${classes}/${classId}/join`, { headers, params: { requestId: crypto.randomUUID() } }))
  const { units } = await resultOf<StudentClass>(request.get(`${classes}/${classId}`, { headers }))
  const first = requireFixture(units[0]?.lessons[0], `first lesson of class ${classId}`)
  const lesson = await resultOf<StudentLesson>(request.get(`${classes}/lessons/${first.id}`, { headers }))
  const quiz = requireFixture(lesson.quiz, `quiz of lesson ${first.id}`)
  return { lesson, lessonId: first.id, quiz }
}

/** Both the animated model and the freehand fallback identify the target character. */
export async function expectTraceCharacter(page: Page, character: string) {
  const model = page.locator('.class-tracing-model')
  await expect(
    model
      .getByRole('img', { name: character, exact: true })
      .or(model.locator('.class-tracing-glyph').and(page.getByText(character, { exact: true }))),
  ).toBeVisible()
}

/** Follow the model with real pointer strokes. A freehand character needs a single stroke. */
export async function traceClassCharacter(page: Page): Promise<void> {
  const pad = page.locator('canvas.tracing-pad-canvas')
  await pad.scrollIntoViewIfNeeded()
  const box = requireFixture(await pad.boundingBox(), 'tracing pad')
  const model = page.locator('svg.stroke-model')
  const strokes = await model
    .locator('path:not(.stroke-current)')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('d') ?? ''))
  const finish = page.getByTestId('activity-finish')
  for (const [i, line] of (strokes.length ? strokes : ['M256 440 L512 440 L768 440']).entries()) {
    await expect(finish).toHaveAttribute('aria-disabled', 'true')
    if (strokes.length) await expect(model.locator('.stroke-current')).toHaveAttribute('d', line)
    const points = [...line.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)]
    expect(points.length).toBeGreaterThanOrEqual(2)
    for (const [point, match] of points.entries()) {
      await page.mouse.move(
        box.x + (box.width * Number(match[1])) / 1024,
        box.y + (box.height * (900 - Number(match[2]))) / 1024,
      )
      if (point === 0) await page.mouse.down()
    }
    await page.mouse.up()
    await expect(page.getByTestId('tracing-progress')).toContainText(i + 1 + ' stroke')
  }
  await expect(finish).toHaveAttribute('aria-disabled', 'false')
}

/** Walk a fresh deck. The caller checks the result, which can be a withdrawal during play. */
export async function finishClassCards(page: Page, { showMeanings = true } = {}) {
  const count = await numberIn(page.locator('.class-flashcard-stack .class-player-count').innerText(), /(\d+)$/)
  expect(count).toBeGreaterThan(0)
  for (let card = 1; card <= count; card++) {
    if (showMeanings) await page.getByRole('button', { name: /Show meaning$/ }).click()
    await page.getByTestId(card === count ? 'activity-finish' : 'flashcard-next').click()
  }
}

export async function traceClassWord(page: Page, word: string) {
  for (const character of word) {
    await expectTraceCharacter(page, character)
    await traceClassCharacter(page)
    await page.getByTestId('activity-finish').click()
  }
}

export async function pairClassItems(page: Page, word: string, meaning: string) {
  await page
    .locator('.class-matching-chinese')
    .and(page.getByText(word, { exact: true }))
    .click()
  await page
    .locator('.class-matching-meaning')
    .filter({ hasText: new RegExp('^' + RegExp.escape(meaning) + '$') })
    .click()
}

/** Complete the demo Meeting Classmates board without depending on the shuffled order of answers. */
export async function matchClassmates(page: Page) {
  for (const [word, meaning] of [
    ['你叫什么名字？', '我叫 Amira。'],
    ['你是老师吗？', '不是，我是学生。'],
    ['你是学生吗？', '是，我是大学生。'],
    ['谢谢！', '不客气！'],
  ] as const) {
    await pairClassItems(page, word, meaning)
  }
}

/** Take a class quiz over the API, carrying the saved version forward between answers. */
export async function submitClassQuiz(
  request: APIRequestContext,
  headers: Record<string, string>,
  quizId: number,
  mode: 'first' | 'perfect' = 'first',
): Promise<number> {
  const classes = API_BASE_URL + '/students/classes'
  const attempt = await resultOf<QuizSession>(request.post(`${classes}/quizzes/${quizId}/attempts`, { headers }))
  const saved = `${classes}/quiz-attempts/${attempt.attemptId}`
  const keys =
    mode === 'perfect'
      ? readFixture<{ id: number; option: number | null; answer: string | null }>(`
    SELECT HEX(JSON_OBJECT('id',a.id,'option',o.id,'answer',a.correct_answer_text))
    FROM quiz_questions a LEFT JOIN quiz_options o ON o.question_id=a.id AND o.correct_option
    WHERE a.quiz_id=${quizId}`)
      : []
  let expectedUpdatedAt = attempt.updatedAt
  for (const { id: questionId, options } of attempt.questions) {
    const key =
      mode === 'perfect'
        ? requireFixture(
            keys.find((k) => k.id === questionId),
            'quiz key',
          )
        : null
    const data = options[0]
      ? { questionId, optionId: key?.option ?? options[0].id }
      : { questionId, answerText: key?.answer ?? '好' }
    const params = { expectedUpdatedAt }
    expectedUpdatedAt = (
      await resultOf<{ updatedAt: string }>(request.put(saved + '/answers', { headers, params, data }))
    ).updatedAt
  }
  const submitted = await resultOf<QuizResult>(request.post(saved + '/submit', { headers }))
  if (mode === 'perfect') expect(submitted.percent).toBe(100)
  return attempt.attemptId
}

/**
 * The demo learner Amira Hassan. The suite finds her in Unit 1 of Learn with 279 XP (Rank 3), 20 / 30 XP today, a 7-day
 * streak, 6 mistakes, the plan "Travel to Shanghai" and the class "Mandarin for Campus Life". What a spec changes stays
 * for the ones after it.
 */
export const AMIRA = E2E_ACCOUNTS.student
// Starts with seven Unit 1 lessons, 125 XP and all three daily review awards available.
export const ZHANG_YI = { ...E2E_ACCOUNTS.student, name: 'Zhang Yi', email: 'zhang.yi@fyp.local' }
export const MY_CLASS = 'Mandarin for Campus Life'
/** One correct answer and one distractor per question in DemoClassContent.MEETING_CLASSMATES. */
export const CLASSMATES_QUIZ = [
  { correct: /^我叫 Amira。/, wrong: /^我是学生。/ },
  { correct: /^Student$/, wrong: /^Teacher$/ },
  { correct: /^Nice to meet you\.$/, wrong: /^My name is Amira\.$/ },
  { correct: /^Name$/, wrong: /^Student$/ },
  { correct: /^你是学生吗？/, wrong: /^你是老师吗？/ },
] as const

/** XP ranks: every 100 XP is one rank (utils/xpLevel). */
const RANK_TITLES = ['Starter', 'Explorer', 'Regular', 'Committed', 'Spark Champion']
/** The bonus for reaching today's goal (RewardRules.DAILY_GOAL_BONUS_XP). */
export const GOAL_BONUS_XP = 5

export async function signInAmira(page: Page, redirect?: string): Promise<void> {
  await signIn(page, AMIRA, redirect)
  if (!redirect) await expect(page).toHaveURL(/\/student\/home$/)
}

/** The sidebar's status card with the total XP ("Rank 3 · Regular 279 XP · 7-day streak"). */
export function sidebarStatus(page: Page): Locator {
  return page.getByRole('link', { name: /\d+ XP · / })
}

/** "Rank 4 · Committed" for a total of XP. */
export function rankName(xp: number): string {
  const rank = Math.floor(xp / 100) + 1
  return `Rank ${rank} · ${RANK_TITLES[Math.min(rank, RANK_TITLES.length) - 1]}`
}

/**
 * A result that takes Amira past a rank (every 100 XP) opens "You reached Rank N · …" over it; Keep going closes it.
 * Nothing opens when the XP stays in the same rank.
 */
export async function passRankUp(page: Page, xpBefore: number, earned: number): Promise<void> {
  if (Math.floor((xpBefore + earned) / 100) === Math.floor(xpBefore / 100)) return
  const rankUp = page.getByRole('dialog', { name: `You reached ${rankName(xpBefore + earned)}` })
  await expect(rankUp).toBeVisible()
  await rankUp.getByRole('button', { name: 'Keep going' }).click()
  await expect(rankUp).toBeHidden()
}

/** Search the sets beside an open practice activity and open the one with this title. */
export async function selectPracticeSet(page: Page, title: string): Promise<void> {
  const sets = page.getByRole('navigation', { name: 'Practice sets' })
  await sets.getByRole('searchbox').fill(title)
  // The space after the title keeps "Numbers" from opening "Numbers and Prices".
  await sets.getByRole('link', { name: new RegExp(`^${RegExp.escape(title)} `) }).click()
}

/** Only the unfinished units assigned to this milestone should appear on the live plan. */
export async function checkMilestone(page: Page) {
  const loaded = page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/students/plan'),
  )
  await page.reload()
  const plan = await resultOf<LearningPlan>(loaded)
  const boundary = requireFixture(plan.milestone, 'active milestone')
  const due = plan.steps.filter(
    (step) =>
      boundary.stepPositions.includes(step.position) &&
      step.kind === 'LEARN_UNIT' &&
      step.status !== 'DONE' &&
      step.status !== 'UNAVAILABLE',
  )
  const panel = page.getByTestId('plan-milestone')
  const date = new Date(boundary.date + 'T00:00:00Z')
  const month = date.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })
  await expect(panel.getByRole('heading')).toContainText(`${date.getUTCDate()} ${month.slice(0, 3)}`)
  expect(due.length).toBeGreaterThan(0)
  await expect(panel.getByRole('listitem')).toHaveText(due.map((step) => step.title))
  if (boundary.text) await expect(panel).toContainText(boundary.text)
  else await expect(panel.locator('.plan-ai-note')).toHaveCount(0)
  return panel
}

export const publishedUnits = () =>
  fixtureSql("SELECT position FROM learn_units WHERE publish_status='PUBLISHED' ORDER BY position")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(Number)

export async function changeUnits(page: Page, rows: number[], publish: boolean) {
  for (const n of rows) {
    await page.getByTestId('open-unit-' + n).click()
    const unit = page.getByTestId('unit-detail')
    await unit.getByTestId(publish ? 'unit-publish' : 'unit-unpublish').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(unit.getByTestId(publish ? 'unit-unpublish' : 'unit-publish')).toBeVisible()
    await unit.locator('.overlay-footer').getByRole('button', { name: 'Close' }).click()
    await expect(page.getByTestId('unit-row-' + n)).toContainText(publish ? 'Published' : 'Draft')
  }
}

export async function reachLevelPicker(page: Page, reason: 'TRAVEL' | 'STUDY' = 'TRAVEL'): Promise<Locator> {
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator(`[data-value="${reason}"]`).click()
  await next.click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await expect(page.getByTestId('self-level-choices')).toBeVisible()
  return next
}

export async function answerLevelCheck(page: Page, answer: string) {
  await page.getByRole('list', { name: 'Answers' }).getByRole('button', { name: answer, exact: true }).click()
  await page.getByRole('button', { name: 'Check', exact: true }).click()
  await expect(page.getByTestId('check-bar')).toContainText('Nice!')
  await page.getByTestId('continue').click()
}

/** The published question sequence shared by first-time setup and a retake from HSK 1. */
export async function completeAdvancedCheck(page: Page, result: 'level-check-done' | 'placement-result') {
  for (const answer of [
    'How much is it?',
    '你叫什么名字？',
    '买',
    '350',
    'rènzhēn',
    '懂',
    'Continue despite a limited budget.',
    'Fix a fence after losing a sheep to prevent more losses.',
  ]) {
    await answerLevelCheck(page, answer)
  }
  await expect(page.getByTestId(result)).toContainText('HSK 4+')
}

/** Use the default pace, no deadline, and an explicit level. Stop on the preview so callers can inspect it. */
export async function buildPlanPreview(
  page: Page,
  reason: 'TRAVEL' | 'STUDY' = 'TRAVEL',
  level: 'NEW' | LevelCheckLevel = 'NEW',
): Promise<Locator> {
  const next = await reachLevelPicker(page, reason)
  await page.locator(`[data-value="${level}"]`).click()
  await next.click()
  await next.click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  return next
}

/** Show the road map of an unconfirmed draft, with "Start my path" still available. */
export async function buildSetupDraft(
  page: Page,
  reason: 'TRAVEL' | 'STUDY' = 'TRAVEL',
  level: 'NEW' | LevelCheckLevel = 'NEW',
): Promise<Locator> {
  const next = await buildPlanPreview(page, reason, level)
  await next.click()
  await expect(page.getByTestId('plan-path')).toBeVisible()
  return next
}
