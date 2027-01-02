import type { Locator, Page } from '@playwright/test'

import type { PageResponse } from '../src/types/api'
import type {
  AdminPracticeSetRow,
  LessonPlay,
  LessonResult,
  PracticeResult,
  QuestionView,
  RevisionResult,
  RevisionSession,
  SkillProgress,
} from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { managePath } from './placementBank'
import {
  AMIRA,
  buildSetupDraft,
  changeUnits,
  chooseAnswer,
  finishLesson,
  publishedUnits,
  returnToMap,
  selectWordTiles,
} from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  resetNextRequest,
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  requireFixture,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

// All application writes in this suite come from the browser. Queries observe the disposable demo.
const revision = '/student/practice/revision'
const review = '/student/practice/review'
const reviewUrl = /\/api\/v1\/students\/mistakes\/review(?:\?|$)/
const graded = '**/students/mistakes/review/check'
const finishUrl = '**/students/mistakes/review/complete?*'
const lessonUrl = '**/students/learn/lessons/*'
const lessonDone = lessonUrl + '/complete?*'
const library = 'a[href="/admin/content/practice"]'
const pathTab = 'a[href="/admin/content/learning-path"]'
const cells = (page: Page) => page.getByTestId('revision-row')
const done = (page: Page) => page.getByTestId('review-complete')
const balance = (id: number) => Number(fixtureSql('SELECT total_points FROM student_profiles WHERE id=' + id))
const waiting = (id: number) =>
  Number(fixtureSql('SELECT COUNT(*) FROM learning_mistakes WHERE cleared_at IS NULL AND student_id=' + id))
const step = (s: RevisionSession, i: number) => requireFixture(s.questions[i], 'review question ' + i)
function key(owner: number, q: QuestionView) {
  const answer = fixtureSql('SELECT answer FROM learning_mistakes WHERE student_id=' + owner + ' AND id=' + q.id).trim()
  expect(answer.length).toBeGreaterThan(0)
  return answer
}

async function startReview(button: Locator) {
  const loaded = button.page().waitForResponse(reviewUrl)
  await button.click()
  const batch = await resultOf<RevisionSession>(loaded)
  await expect(button.page().getByTestId('question-stage')).toBeVisible()
  return batch
}

async function answerReview(page: Page, owner: number, q: QuestionView, correct = true) {
  const right = key(owner, q)
  const word = correct
    ? right
    : requireFixture(
        q.options.find((item) => item.text !== right),
        'wrong choice',
      ).text
  await chooseAnswer(page, q, word)
  const checked = page.waitForResponse(graded)
  await page.getByTestId('check').click()
  expect(await resultOf(checked)).toMatchObject({ correct })
  await expect(page.getByTestId('check-bar')).toContainText(correct ? 'Correct!' : 'It stays on your Revision list.')
}

async function completeReview(page: Page) {
  const saved = page.waitForResponse(finishUrl)
  await page.getByTestId('continue').click()
  const result = await resultOf<RevisionResult>(saved)
  await expect(done(page)).toBeVisible()
  return result
}

async function clearBatch(page: Page, owner: number, batch: RevisionSession) {
  expect(batch.questions.length).toBeGreaterThan(0)
  for (const [i, q] of batch.questions.entries()) {
    if (i) await page.getByTestId('continue').click()
    await answerReview(page, owner, q)
  }
  return completeReview(page)
}

async function practice(page: Page) {
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await expect(page).toHaveURL('/student/practice/flashcards')
}

async function flashcards(page: Page, count: number, learning: number[] = []) {
  const saved = page.waitForResponse('**/students/practice/flashcards/sets/*/complete?*')
  for (let i = 0; i < count; i++) {
    await page.getByTestId('flip').click()
    await page.getByTestId(learning.includes(i) ? 'rate-learning' : 'rate-known').click()
  }
  const result = await resultOf<PracticeResult>(saved)
  await expect(page.getByTestId('set-done')).toBeVisible()
  return result
}

test('after completing the final flashcards, Try opens the next published activity even when Listening has no sets', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(180_000)
  const student = await registerStudent(page, 'Next Reader', 'edge-next')
  const owner = studentId(student.email)
  await postponeSetup(page)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const type = admin.locator('#library-type')
  const original = () =>
    fixtureSql(
      "SELECT CONCAT('FLASHCARDS:',id) FROM flashcards WHERE lesson_id IS NULL AND content_status='PUBLISHED' UNION ALL SELECT CONCAT('LISTENING:',id) FROM listening_exercises WHERE content_status='PUBLISHED' ORDER BY 1",
    )
      .trim()
      .split(/\s+/)
  const initial = original()
  const removed: string[] = []
  async function switchSet(key: string, publish: boolean) {
    const category = key.split(':')[0]!
    if ((await type.inputValue()) !== category) {
      const loading = admin.waitForResponse('**/admin/practice-sets?*')
      await type.selectOption(category)
      await resultOf(loading)
    }
    const row = admin.locator('tr[data-set-key="' + key + '"]')
    await expect(row).toContainText(publish ? 'Draft' : 'Published')
    await row.click()
    await admin.getByTestId(publish ? 'set-publish' : 'set-unpublish').click()
    await expect(row).toContainText(publish ? 'Published' : 'Draft')
    await admin.keyboard.press('Escape')
    await expect(admin.getByTestId('set-details')).toBeHidden()
  }
  try {
    await expect(admin.getByTestId('library-row').first()).toBeVisible()
    for (const key of initial.filter((key) => key !== 'FLASHCARDS:1')) {
      await switchSet(key, false)
      removed.push(key)
    }
    expect(original()).toEqual(['FLASHCARDS:1'])
    expect(
      Number(
        fixtureSql("SELECT COUNT(*) FROM tracing_exercises WHERE lesson_id IS NULL AND content_status='PUBLISHED'"),
      ),
    ).toBeGreaterThan(0)
    await practice(page)
    await expect(page.getByTestId('set-1')).toHaveAttribute('aria-current', 'true')
    const result = await flashcards(page, 6)
    expect(result).toMatchObject({ nextSet: null, allCorrect: true, xp: { xpEarned: 10 } })
    expect(balance(owner)).toBe(10)
    await page.getByTestId('next-type').click()
    const empty = page.getByText('No sets here yet')
    const surface = page.locator('canvas.tracing-pad-canvas')
    await expect(empty.or(surface)).toBeVisible()
    expect(
      new URL(page.url()).pathname,
      'The action after a successful set should open the next playable activity.',
    ).toBe('/student/practice/tracing')
    await expect(surface).toBeVisible()
    await expect(empty).toHaveCount(0)
    await page.getByTestId('type-flashcards').click()
    await expect(page.getByTestId('set-1')).toHaveAttribute('aria-current', 'true')
    expectedConsoleErrors.push(CONNECTION_RESET)
    await resetNextRequest(page, '**/students/practice/listening/sets')
    expect(await flashcards(page, 6)).toMatchObject({ xp: { xpEarned: 0 } })
    await page.locator('.practice-footer .data-notice').getByRole('button').click()
    await expect(page.getByTestId('next-type')).toHaveAttribute('href', '/student/practice/tracing')
    expect(balance(owner)).toBe(10)
    expect(fixtureSql('SELECT COUNT(*) FROM practice_completions WHERE student_id=' + owner).trim()).toBe('2')
  } finally {
    for (const key of removed.reverse()) await switchSet(key, true)
  }
  expect(original()).toEqual(initial)
  await signOut(page, student)
  await signIn(page, student, '/student/practice/listening')
  await expect(page.getByTestId('listening-player')).toBeVisible()
  expect(balance(owner)).toBe(10)
})

test('an actual reminder opens six waiting items, moves from Learn to Practice and remains useful after both groups are cleared', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const id = studentId(AMIRA.email)
  const uid = userId(AMIRA.email)
  const status = () =>
    fixtureSql(
      "SELECT notification_status FROM notifications WHERE notification_type='MISTAKES_TO_REVIEW' AND user_id=" + uid,
    ).trim()
  await signIn(page, AMIRA, '/student/notifications')
  const reminder = page.getByRole('button', { name: 'Open: Revision reminder' })
  await expect(page.getByText('You have 6 items to review. Allow about 3 minutes.')).toBeVisible()
  expect(waiting(id)).toBe(6)
  expect(status()).toBe('UNREAD')
  await reminder.click()
  await expect(page).toHaveURL(revision)
  await expect(cells(page)).toHaveCount(6)
  expect(status()).toBe('READ')
  await page.getByTestId('filter-learn').click()
  await expect(cells(page)).toHaveCount(2)
  await expect(page).toHaveURL(revision + '?source=LEARN')
  await page.reload()
  await expect(page.getByTestId('filter-learn')).toHaveAttribute('aria-pressed', 'true')
  const learned = await startReview(page.getByTestId('start-review'))
  expect(learned.context.map((c) => c.fromLearn)).toEqual([true, true])
  expect(await clearBatch(page, id, learned)).toMatchObject({
    cleared: 2,
    left: 4,
    learnLeft: 0,
    practiceLeft: 4,
    xp: { xpEarned: 10, bonusXp: 5 },
  })
  expect(balance(id)).toBe(294)
  expect(waiting(id)).toBe(4)
  const more = page.getByTestId('review-more')
  await expect(more).toHaveText('Review items from Practice (4)')
  const practiceItems = await startReview(more)
  await expect(page).toHaveURL(review + '?source=PRACTICE')
  expect(practiceItems.context.map((c) => c.fromLearn)).toEqual([false, false, false, false])
  expect(practiceItems.context.filter((c) => c.stillLearning)).toHaveLength(3)
  expect(await clearBatch(page, id, practiceItems)).toMatchObject({
    cleared: 4,
    left: 0,
    learnLeft: 0,
    practiceLeft: 0,
    xp: { xpEarned: 0, bonusXp: 0 },
  })
  await expect(done(page)).toContainText('All fixed!')
  await expect(more).toHaveCount(0)
  expect(waiting(id)).toBe(0)
  expect(balance(id)).toBe(294)
  await page.getByTestId('review-done').click()
  await expect(page).toHaveURL(revision + '?source=PRACTICE')
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  await signOut(page, AMIRA)
  await signIn(page, AMIRA, '/student/notifications')
  await reminder.click()
  await expect(page).toHaveURL(revision)
  await page.locator('.practice-stage a[href="/student/practice/flashcards"]').click()
  await expect(page.getByTestId('flashcards-player')).toBeVisible()
  expect(status()).toBe('READ')
  expect(waiting(id)).toBe(0)
})

test('Revision reloads a changed first item, omits an unavailable middle one and preserves a later answer from another tab', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  test.setTimeout(140_000)
  const student = await registerStudent(page, 'Shared Review', 'edge-revision')
  const id = studentId(student.email)
  await postponeSetup(page)
  await page.goto('/student/account')
  const mode = page.getByTestId('hint-mode-on-request')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await practice(page)
  await expect(page.getByTestId('set-1')).toHaveAttribute('aria-current', 'true')
  await flashcards(page, 6, [0, 1, 2, 3])
  await page.getByRole('link', { name: /^Revision/ }).click()
  await expect(cells(page)).toHaveCount(4)
  expect(waiting(id)).toBe(4)
  expect(balance(id)).toBe(10)
  await page.getByTestId('filter-learn').click()
  await expect(page.getByText('None from here')).toBeVisible()
  await expect(page.getByTestId('start-review')).toHaveCount(0)
  await page.getByTestId('filter-practice').click()
  await expect(cells(page)).toHaveCount(4)
  const other = await context.newPage()
  await other.goto(page.url())
  await expect(cells(other)).toHaveCount(4)
  const fromOtherTab = async (q: QuestionView, correct: boolean) => {
    await other.bringToFront()
    const link = other.locator('a[data-testid="review-one"][href$="revisionItemId=' + q.id + '"]')
    const solo = await startReview(link)
    expect(solo.questions.map((q) => q.id)).toEqual([q.id])
    await answerReview(other, id, step(solo, 0), correct)
    const receipt = await completeReview(other)
    expect(receipt.cleared).toBe(correct ? 1 : 0)
    await other.getByTestId('review-done').click()
    await expect(other).toHaveURL(revision + '?source=PRACTICE')
    await expect(cells(other)).toHaveCount(receipt.left)
    await page.bringToFront()
    return receipt
  }
  const original = await startReview(page.getByTestId('start-review'))
  expect(original.questions).toHaveLength(4)
  await expect(page.getByTestId('hint-show')).toBeVisible()
  const first = step(original, 0)
  // A newer wrong answer isn't a deletion. A stale hint must not tell the user how to answer an old copy.
  expect(await fromOtherTab(first, false)).toMatchObject({ cleared: 0, left: 4, xp: { xpEarned: 0 } })
  expectedConsoleErrors.push(CONFLICT)
  const hint = page.waitForResponse('**/students/mistakes/review/hint')
  await page.getByTestId('hint-show').click()
  expect((await hint).status()).toBe(409)
  const reload = page.getByTestId('review-reload')
  await expect(reload).toBeVisible()
  await expect(page.getByTestId('hint-card')).toBeHidden()
  const updated = await startReview(reload)
  const changed = updated.questions.findIndex((q) => q.id === first.id)
  expect(updated.context[changed]).toMatchObject({ wrongCount: 2, stillLearning: false })
  expect(waiting(id)).toBe(4)
  // Clearing the first question leaves a smaller batch. No empty submission is sent.
  const checked = step(updated, 0)
  expect(await fromOtherTab(checked, true)).toMatchObject({ cleared: 1, left: 3, xp: { xpEarned: 10, bonusXp: 5 } })
  expectedConsoleErrors.push(failedWith(404))
  const gone = page.waitForResponse(graded)
  await page.getByTestId('skip').click()
  expect((await gone).status()).toBe(404)
  await expect(reload).toBeVisible()
  const remaining = await startReview(reload)
  expect(remaining.questions).toHaveLength(3)
  expect(remaining.questions.map((q) => q.id)).not.toContain(checked.id)
  expect(balance(id)).toBe(25)
  const earlier = step(remaining, 0)
  const middle = step(remaining, 1)
  const last = step(remaining, 2)
  await answerReview(page, id, earlier)
  await page.getByTestId('continue').click()
  await expect(page.getByText('Revision · 2 of 3')).toBeVisible()
  // Another attempt after checking, but before saving, must keep its latest wrong answer.
  await fromOtherTab(earlier, false)
  await fromOtherTab(middle, true)
  expectedConsoleErrors.push(failedWith(404))
  const unavailable = page.waitForResponse(graded)
  await page.getByTestId('skip').click()
  expect((await unavailable).status()).toBe(404)
  const omit = page.getByTestId('review-omit')
  await expect(omit).toHaveText('Skip this question')
  await omit.click()
  await answerReview(page, id, last)
  const saving = page.waitForResponse(finishUrl)
  expect(await completeReview(page)).toMatchObject({
    cleared: 1,
    changed: 1,
    left: 1,
    practiceLeft: 1,
    xp: { xpEarned: 0, bonusXp: 0 },
  })
  const answers = (await saving).request().postDataJSON().answers
  expect(answers.map((a: { questionId: number }) => a.questionId)).toEqual([earlier.id, last.id])
  await expect(done(page)).toContainText('One answer changed elsewhere and still needs review.')
  expect(waiting(id)).toBe(1)
  const again = await startReview(page.getByTestId('review-more'))
  expect(again.questions.map((q) => q.id)).toEqual([earlier.id])
  expect(again.context[0]?.wrongCount).toBe(remaining.context[0]!.wrongCount + 1)
  expect(await clearBatch(page, id, again)).toMatchObject({ cleared: 1, left: 0, changed: 0, xp: { xpEarned: 0 } })
  await page.getByTestId('review-done').click()
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  await other.reload()
  await expect(other.getByText('Nothing to review yet')).toBeVisible()
  expect(waiting(id)).toBe(0)
  expect(balance(id)).toBe(25)
  await other.close()
  await signOut(page, student)
  await signIn(page, student, revision)
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  expect(balance(id)).toBe(25)
})

test('both sentence questions move from a completed lesson into Learn revision and a saved link cannot reopen a cleared item', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const learner = await registerStudent(page, 'Project Reader', 'edge-sentences')
  const id = studentId(learner.email)
  await (await buildSetupDraft(page, 'STUDY', 'INTERMEDIATE')).click()
  const first = page.getByTestId('home-continue')
  await expect(first).toContainText('Start Unit 11')
  const lesson = page.waitForResponse(lessonUrl)
  await first.click()
  const play = await resultOf<LessonPlay>(lesson)
  expect(play.title).toContain('Confirming deadlines')
  const origin = new URL(page.url()).pathname.split('/').pop()
  expect(play.questions.filter((q) => q.answerKind === 'BUILD').map((q) => q.type)).toEqual([
    'LISTEN_BUILD',
    'TRANSLATE_BUILD',
  ])
  for (const q of play.questions) {
    const right = fixtureSql('SELECT answer FROM learn_questions WHERE id=' + q.id).trim()
    // Choosing a wrong tile on the listening prompt is an answer even without local speech playback.
    const incorrect = q.answerKind === 'BUILD'
    const answer = incorrect
      ? requireFixture(
          q.tiles.find((tile) => tile !== right.split(' ')[0]),
          'different word',
        )
      : right
    await chooseAnswer(page, q, answer)
    const check = page.waitForResponse(lessonUrl + '/check*')
    await page.getByTestId('check').click()
    expect(await resultOf(check)).toMatchObject({ correct: !incorrect })
    await page.getByTestId('continue').click()
  }
  expect(waiting(id)).toBe(2)
  const completed = page.waitForResponse(lessonDone)
  await page.getByTestId('say-done').click()
  expect(await resultOf<LessonResult>(completed)).toMatchObject({ passed: true, xp: { xpEarned: 10 } })
  await page.getByTestId('lesson-revision').click()
  await expect(cells(page)).toHaveCount(2)
  await page.getByTestId('filter-learn').click()
  await expect(page).toHaveURL(revision + '?fromStudy=' + origin + '&source=LEARN')
  const spoken = cells(page).filter({ hasText: 'Click what you hear: 谁负责确认细节' })
  const translated = cells(page).filter({ hasText: 'Translate “Please submit the report before Friday.” into Chinese' })
  await expect(spoken).toContainText('correct: 谁负责确认细节')
  await expect(translated).toContainText('correct: 请在周五之前提交报告')
  const bookmark = await requiredAttribute(spoken.getByTestId('review-one'), 'href')
  const single = await startReview(spoken.getByTestId('review-one'))
  expect(step(single, 0).type).toBe('LISTEN_BUILD')
  await expect(page.getByTestId('question-stage')).toContainText('Learn · Confirming deadlines')
  expect(await clearBatch(page, id, single)).toMatchObject({
    cleared: 1,
    left: 1,
    learnLeft: 1,
    xp: { xpEarned: 10, bonusXp: 5 },
  })
  await expect(page.getByTestId('review-more')).toHaveText('Review items from Learn (1)')
  await page.getByTestId('review-done').click()
  await expect(translated).toBeVisible()
  await expect(spoken).toHaveCount(0)
  await signOut(page, learner)
  await signIn(page, learner, bookmark)
  await expect(page.getByText('This item is no longer available')).toBeVisible()
  await page.getByRole('link', { name: 'Open Revision' }).click()
  await expect(page).toHaveURL(revision + '?fromStudy=' + origin + '&source=LEARN')
  await expect(cells(page)).toHaveCount(1)
  const remaining = await startReview(page.getByTestId('start-review'))
  expect(step(remaining, 0).type).toBe('TRANSLATE_BUILD')
  await expect(page.getByTestId('question-stage')).toContainText('Build the sentence in Chinese')
  expect(await clearBatch(page, id, remaining)).toMatchObject({ cleared: 1, left: 0, changed: 0, xp: { xpEarned: 0 } })
  await page.locator('a[href="/student/learn/lessons/' + origin + '"]').click()
  await expect(page).toHaveURL('/student/learn/lessons/' + origin)
  await expect(page.locator('h1')).toContainText('Confirming deadlines')
  await page.getByTestId('focus-close').click()
  await expect(page.getByTestId('next-goal')).toBeVisible()
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByTestId('home-next')).toContainText('Explaining changes')
  expect(balance(id)).toBe(25)
  expect(waiting(id)).toBe(0)
  expect(
    fixtureSql(
      "SELECT question_kind FROM learning_mistakes WHERE mistake_source='LEARN' AND cleared_at IS NOT NULL AND student_id=" +
        id +
        ' ORDER BY question_kind',
    )
      .trim()
      .split(/\r?\n/)
      .sort(),
  ).toEqual(['LISTEN_BUILD', 'TRANSLATE_BUILD'])
})

test('empty class, level-check and practice searches retain the authoring entry and return to the original catalogue after cancellation', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page).locator('a[href="/admin/content"]').click()
  const totals = () =>
    fixtureSql(
      'SELECT (SELECT COUNT(*) FROM level_check_questions),(SELECT COUNT(*) FROM tracing_exercises),(SELECT COUNT(*) FROM flashcards)',
    ).trim()
  const before = totals()
  for (const [tab, field, clear, add, row] of [
    ['', '#admin-classes-search', 'admin-classes-clear', 'admin-classes-new', 'admin-classes-row'],
    [pathTab, '[data-testid="question-search"]', 'questions-clear', 'new-question', 'question-row'],
    [library, '[data-testid="library-search"]', 'library-clear', 'new-activity', 'library-row'],
  ] as const) {
    if (tab) await page.locator(tab).click()
    const records = page.getByTestId(row)
    await expect(records.first()).toBeVisible()
    const query = 'Unlisted topic for advanced visitors'
    await page.locator(field).fill(query)
    await expect(page.getByTestId(clear)).toBeVisible()
    await expect(records).toHaveCount(0)
    // The seeded catalogues keep drafts and archived records. Only the filtered form can be empty.
    await page.getByTestId(add).first().click()
    const editor = page.getByRole('dialog')
    await expect(editor).toBeVisible()
    if (tab === library) {
      await page.getByTestId('editor-type').selectOption('TRACING')
      await editor.locator('input[id$="-chars"]').fill('中文')
      const strokes = page.getByTestId('editor-character-strokes')
      await expect(strokes).toHaveCount(2)
      await strokes.first().fill('4')
      await strokes.last().fill('4')
    }
    await editor.locator('.overlay-footer').getByRole('button', { name: 'Cancel' }).click()
    if (tab === library) await page.getByTestId('confirm-dialog-confirm').click()
    await expect(editor).toBeHidden()
    await expect(page.locator(field)).toHaveValue(query)
    await page.getByTestId(clear).click()
    await expect(records.first()).toBeVisible()
    await expect(page.locator(field)).toHaveValue('')
    expect(totals()).toBe(before)
  }
})

async function progress(page: Page) {
  const pending = page.waitForResponse('**/students/progress/skills')
  await sidebar(page).getByRole('link', { name: 'Progress' }).click()
  const result = await resultOf<SkillProgress>(pending)
  await expect(page.locator('.progress-skill-percent')).toHaveText(
    result.skills.map((row) => (row.total ? row.percent + '%' : '—')),
  )
  return result
}

async function traceStudy(page: Page) {
  const paths = [
    [22, 12, 31, 25],
    [43, 8, 50, 22],
    [76, 9, 63, 26],
    [14, 30, 10, 47],
    [15, 32, 89, 32, 80, 47],
    [28, 48, 68, 48, 49, 61],
    [49, 61, 52, 79, 48, 93, 35, 88],
    [9, 68, 90, 68],
  ]
  const surface = page.locator('canvas.tracing-pad-canvas')
  await surface.scrollIntoViewIfNeeded()
  const box = requireFixture(await surface.boundingBox(), 'tracing pad')
  for (const path of paths) {
    await expect(page.getByTestId('tracing-done')).toBeDisabled()
    for (let i = 0; i < path.length; i += 2) {
      await page.mouse.move(box.x + (box.width * path[i]!) / 100, box.y + (box.height * path[i + 1]!) / 100, {
        steps: i ? 4 : 1,
      })
      if (!i) await page.mouse.down()
    }
    await page.mouse.up()
  }
  await page.getByTestId('tracing-done').click()
}

async function fourActivities(page: Page, owner: number, sets: number[]) {
  const skills = ['VOCABULARY', 'LISTENING', 'CHARACTERS', 'SENTENCES']
  const activities = ['FLASHCARDS', 'LISTENING', 'TRACING', 'DRAG_DROP']
  const foot = page.locator('.progress-skills-foot')
  let total = 0
  for (const [i, type] of activities.entries()) {
    const set = sets[i]!
    const slug = type.toLowerCase().replace('_', '-')
    const before = await progress(page)
    expect(before).toMatchObject({ weakest: i ? skills[i] : null, nextPractice: type })
    expect(before.skills).toEqual(
      skills.map((skill, index) => ({
        skill,
        total: 1,
        percent: index < i ? 100 : 0,
        weeklyChange: index < i ? 100 : 0,
      })),
    )
    await foot.getByRole('link').click()
    await expect(page).toHaveURL('/student/practice/' + slug)
    const selected = page.getByTestId('set-' + set)
    await expect(selected).toHaveAttribute('aria-current', 'true')
    const saved = page.waitForResponse('**/students/practice/' + slug + '/sets/' + set + '/complete?*', {
      timeout: 60_000,
    })
    if (type === 'FLASHCARDS') {
      const list = page.getByRole('navigation', { name: 'Practice sets' })
      const field = list.getByRole('searchbox')
      const toggle = list.locator('.practice-set-group-toggle')
      const title = await requiredAttribute(selected, 'title')
      for (const search of ['', title]) {
        await field.fill(search)
        await expect(selected).toBeVisible()
        await toggle.click()
        await expect(selected).toBeHidden()
        await toggle.click()
        await expect(selected).toBeVisible()
      }
      await field.fill('not a published topic')
      await page.getByTestId('sets-no-match').getByRole('button').click()
      await expect(field).toHaveValue('')
      await expect(selected).toHaveAttribute('aria-current', 'true')
      await flashcards(page, 6)
    } else if (type === 'LISTENING') {
      for (const word of ['三', '八', '十二', '五十', '九十九']) {
        await page.locator('.learn-option-text').getByText(word, { exact: true }).click()
        await page.getByTestId('answer-sure').click()
        await expect(page.getByTestId('check-bar')).toContainText('Correct!')
        await page.getByTestId('continue').click()
      }
    } else if (type === 'TRACING') {
      await traceStudy(page)
    } else {
      const answers = fixtureSql(
        'SELECT drag_text FROM drag_drop_items WHERE drag_drop_activity_id=' + set + ' ORDER BY sort_order',
      )
        .trim()
        .split(/\r?\n/)
      for (const sentence of answers) {
        await selectWordTiles(page, sentence)
        await page.getByTestId('answer-sure').click()
        await expect(page.getByTestId('check-bar')).toContainText('Correct!')
        await page.getByTestId('continue').click()
      }
    }
    const receipt = await resultOf<PracticeResult>(saved)
    expect(receipt).toMatchObject({ type, allCorrect: true, nextSet: null })
    expect(receipt.xp.xpEarned).toBeGreaterThan(0)
    total += receipt.xp.xpEarned + receipt.xp.bonusXp
    if (receipt.xp.rankUp) await page.getByTestId('rank-up-keep-going').click()
    await expect(page.getByTestId('set-done')).toBeVisible()
    expect(balance(owner)).toBe(total)
    expect(
      fixtureSql(
        'SELECT COUNT(*) FROM practice_completions WHERE student_id=' + owner + ' AND correct_count=item_count',
      ).trim(),
    ).toBe(String(i + 1))
  }
  return total
}

test('four completed skills reopen on a new unit with no matching practice, through the map, its checkpoint and the restored catalogue', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(420_000)
  const learner = await registerStudent(page, 'Four Skills', 'edge-four')
  const owner = studentId(learner.email)
  await (await buildSetupDraft(page)).click()
  await practice(page)
  await page.getByTestId('type-matching').click()
  const highlighted = page.locator('.practice-set-row[aria-current=true]')
  await highlighted.click()
  await expect(page).toHaveURL(/\/practice\/matching\?set=\d+$/)
  const bookmark = await requiredAttribute(highlighted, 'href')
  await sidebar(page).getByRole('link', { name: 'Home' }).click()
  const admin = otherDevice.page
  await managePath(admin)
  const original = publishedUnits()
  const withdrawn = new Set<string>()
  const filter = admin.locator('#library-status')
  const row = admin.getByTestId('library-row')
  const all = '**/admin/practice-sets?*'
  const filterBy = async (status: string) => {
    const pending = admin.waitForResponse(all)
    await filter.selectOption(status)
    return resultOf<PageResponse<AdminPracticeSetRow>>(pending)
  }
  async function change(target: Locator, publish: boolean) {
    const key = await requiredAttribute(target, 'data-set-key')
    if (publish) expect(withdrawn.has(key)).toBe(true)
    await target.click()
    const loaded = admin.waitForResponse(all)
    await admin.getByTestId(publish ? 'set-publish' : 'set-unpublish').click()
    await resultOf(loaded)
    if (publish) withdrawn.delete(key)
    else withdrawn.add(key)
    await expect(admin.getByTestId('set-details')).toBeHidden()
    await expect(admin.locator('tr[data-set-key="' + key + '"]')).toHaveCount(0)
  }
  const sets = [
    1,
    Number(
      fixtureSql(
        "SELECT id FROM listening_exercises WHERE title='Numbers You Hear' AND content_status='PUBLISHED' AND created_by_user_id IS NULL",
      ),
    ),
    Number(
      fixtureSql(
        "SELECT id FROM tracing_exercises WHERE target_character='学' AND lesson_id IS NULL AND content_status='PUBLISHED' AND created_by_user_id IS NULL",
      ),
    ),
    Number(
      fixtureSql(
        "SELECT MIN(id) FROM drag_drop_activities WHERE content_status='PUBLISHED' AND created_by_user_id IS NULL",
      ),
    ),
  ]
  expect(sets.every((n) => Number.isSafeInteger(n) && n > 0)).toBe(true)
  const keep = ['FLASHCARDS', 'LISTENING', 'TRACING', 'DRAG_DROP'].map((type, i) => type + ':' + sets[i])
  let total: number
  try {
    await changeUnits(admin, [...original].reverse(), false)
    await admin.locator(library).click()
    await expect(row.first()).toBeVisible()
    const first = await filterBy('PUBLISHED')
    expect(first.totalItems).toBe(31)
    const hide = admin
      .locator('tr[data-set-key]' + keep.map((k) => ':not([data-set-key="' + k + '"])').join(''))
      .first()
    for (let i = 4; i < first.totalItems; i++) {
      await expect(hide).toContainText('Published')
      await change(hide, false)
    }
    await expect(row).toHaveCount(4)
    for (const k of keep) await expect(admin.locator('tr[data-set-key="' + k + '"]')).toBeVisible()
    total = await fourActivities(page, owner, sets)
    expect(waiting(owner)).toBe(0)
    // Both Matching and Typing are unavailable, so the recommendation wraps around to Flashcards.
    await page.getByTestId('next-type').click()
    await expect(page).toHaveURL('/student/practice/flashcards')
    await expect(page.getByTestId('set-1')).toContainText('Completed')
    await page.goto(bookmark)
    const removed = page.getByTestId('unavailable-set')
    await expect(removed).toBeVisible()
    await removed.getByRole('link').click()
    await expect(page).toHaveURL('/student/practice/flashcards')
    await expect(page.getByTestId('set-1')).toContainText('Completed')
    const complete = await progress(page)
    expect(complete).toMatchObject({ weakest: 'VOCABULARY', nextPractice: null })
    expect(complete.skills.map((r) => [r.total, r.percent, r.weeklyChange])).toEqual(
      Array.from({ length: 4 }, () => [1, 100, 100]),
    )
    const foot = page.locator('.progress-skills-foot')
    await expect(foot).toContainText('You’ve completed all available skill activities.')
    await foot.getByRole('link').click()
    await expect(page).toHaveURL('/student/practice/flashcards')
    await expect(page.getByTestId('set-1')).toContainText('Completed')
    await admin.locator(pathTab).click()
    await changeUnits(admin, [4], true)
    const reopened = await progress(page)
    expect(reopened).toMatchObject({ weakest: 'VOCABULARY', nextPractice: null })
    expect(reopened.skills.map((row) => [row.total, row.percent])).toEqual(Array.from({ length: 4 }, () => [6, 17]))
    await foot.getByRole('link', { name: 'Open learning path' }).click()
    await expect(page).toHaveURL('/student/learn')
    await expect(page.getByText('You are here · Unit 4', { exact: true })).toBeVisible()
    const current = page
      .locator('.learn-level')
      .filter({ has: page.locator('.learn-level-halo') })
      .getByRole('button')
    // Each of the five ordinary lessons counts once for every tested skill. The review and checkpoint do not.
    for (let i = 0; i < 6; i++) {
      if (i === 0) {
        await current.click()
        await expect(current).toHaveAttribute('aria-expanded', 'true')
        await current.click()
        await expect(current).toHaveAttribute('aria-expanded', 'false')
      }
      await current.click()
      const opened = page.waitForResponse(lessonUrl)
      await page
        .getByRole('dialog')
        .getByRole('link', { name: /^Start/ })
        .click()
      expect((await resultOf<LessonPlay>(opened)).kind).toBe(i === 5 ? 'REVIEW' : 'LESSON')
      const receipt = await finishLesson(page)
      total += receipt.xp.xpEarned + receipt.xp.bonusXp
      expect(balance(owner)).toBe(total)
    }
    const checkpoint = page.getByTestId('checkpoint-start')
    await expect(checkpoint).toBeVisible()
    const reread = await progress(page)
    expect(reread.skills.map((r) => [r.total, r.percent])).toEqual(Array.from({ length: 4 }, () => [6, 100]))
    await expect(foot).toContainText('You’ve completed all available skill activities.')
    await sidebar(page).getByRole('link', { name: 'Home' }).click()
    const start = page.getByTestId('home-continue')
    await expect(start).toContainText('Take the checkpoint')
    const opened = page.waitForResponse(lessonUrl)
    await start.click()
    const final = await resultOf<LessonPlay>(opened)
    expect(final.kind).toBe('CHECKPOINT')
    expect(final.questions.length).toBeGreaterThan(0)
    const saved = page.waitForResponse(lessonDone, { timeout: 60_000 })
    for (const item of final.questions) {
      await chooseAnswer(page, item, fixtureSql('SELECT answer FROM learn_questions WHERE id=' + item.id).trim())
      await page.getByTestId('check').click()
      await expect(page.getByTestId('check-bar')).toContainText('Nice!')
      await page.getByTestId('continue').click()
    }
    const result = await resultOf<LessonResult>(saved)
    expect(result).toMatchObject({ accuracy: 100, passed: true, xp: { xpEarned: 50 } })
    total += 50
    await returnToMap(page, result)
    expect(balance(owner)).toBe(total)
    expect((await progress(page)).skills).toEqual(reread.skills)
    // Retain only the flashcards, then remove them too. The skill is still complete through Unit 4.
    await admin.locator(library).click()
    await expect(row.first()).toBeVisible()
    await filterBy('PUBLISHED')
    for (const key of keep.slice(1)) await change(admin.locator('tr[data-set-key="' + key + '"]'), false)
    await practice(page)
    expect(await flashcards(page, 6)).toMatchObject({ nextSet: null, xp: { xpEarned: 0 } })
    const fallback = page.getByTestId('next-type')
    await expect(fallback).toHaveText('Progress')
    await fallback.click()
    await expect(page).toHaveURL('/student/progress')
    await change(admin.locator('tr[data-set-key="FLASHCARDS:1"]'), false)
    await expect(admin.getByTestId('library-clear')).toBeVisible()
    await expect(row).toHaveCount(0)
    await page.reload()
    await expect(foot).toContainText('You’ve completed all available skill activities.')
    await foot.getByRole('link').click()
    await expect(page).toHaveURL('/student/learn')
    await practice(page)
    await expect(page.getByText('No sets here yet')).toBeVisible()
    await expect(page.locator('.practice-stage a')).toHaveCount(0)
    await signOut(page, learner)
    const other = await registerStudent(page, 'Another Reader', 'edge-none')
    await postponeSetup(page)
    await practice(page)
    await page.getByRole('link', { name: /^Revision/ }).click()
    await expect(page.getByText('Nothing to review yet')).toBeVisible()
    await page.locator('.practice-stage a[href="/student/learn"]').click()
    await expect(page.getByTestId('next-goal')).toBeVisible()
    await signOut(page, other)
    await signIn(page, learner)
    await expect(page).toHaveURL('/student/home')
  } finally {
    await admin.goto('/admin/content/practice')
    await expect(row.first()).toBeVisible()
    const drafts = await filterBy('DRAFT')
    expect(drafts.totalItems).toBe(withdrawn.size)
    while (withdrawn.size > 0) {
      await expect(row.first()).toContainText('Draft')
      await change(row.first(), true)
    }
    expect((await filterBy('PUBLISHED')).totalItems).toBe(31)
    await admin.locator(pathTab).click()
    const current = publishedUnits()
    await changeUnits(
      admin,
      original.filter((n) => !current.includes(n)),
      true,
    )
  }
  expect(publishedUnits()).toEqual(original)
  await signOut(page, learner)
  await signIn(page, learner, bookmark)
  await expect(page.locator('.practice-match-hanzi').first()).toBeVisible()
  const restored = await progress(page)
  expect(restored.skills.every((item) => item.total > 1 && item.percent > 0 && item.percent < 100)).toBe(true)
  await expect(page.getByText('You’ve completed all available skill activities.')).toHaveCount(0)
  expect(balance(owner)).toBe(total)
})
