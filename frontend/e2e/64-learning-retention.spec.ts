import type { Page } from '@playwright/test'

import type {
  AdminPracticeSetDetail,
  AnswerInsights,
  HintStep,
  LessonPlay,
  LessonResult,
  LevelCheckQuestionDetail,
  PracticeResult,
  QuestionView,
  RevisionResult,
  RevisionSession,
} from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { placementBank, withoutPlacementQuestions } from './placementBank'
import { answerLevelCheck, buildSetupDraft, chooseAnswer, reachLevelPicker } from './studentSupport'
import {
  expect,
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

function posted<T>(page: Page, path: string) {
  return page
    .waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith(path),
    )
    .then(async (response) => {
      expect(response.ok(), path).toBe(true)
      return resultOf<T>(response)
    })
}

// Restore the original questions and leave all newly authored questions as drafts.
async function withTemporaryQuestions(admin: Page, run: () => Promise<void>) {
  await withoutPlacementQuestions(admin, async () => {
    await admin.goto('/admin/content/learning-path')
    await expect(admin.getByTestId('question-row').first()).toBeVisible()
    try {
      await run()
    } finally {
      await admin.goto('/admin/content/learning-path')
      await placementBank(admin).withdrawAll()
    }
  })
}

test('admin saves eight placement items, retries a shrinking bank with a student and checks the stored plan and counts', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(360_000)
  const bank = [
    ['VOCABULARY', 'BEGINNER_1', 'EASY', 'Which word means tea?', '茶', '水', '饭'],
    ['LISTENING', 'BEGINNER_1', 'MEDIUM', 'What did you hear?', '早安', '晚安', '谢谢'],
    ['CHARACTERS', 'BEGINNER_2', 'HARD', 'Which character means tree?', '树', '车', '人'],
    ['NUMBERS', 'BEGINNER_2', 'MEDIUM', 'What is 二百零五?', '205', '250', '25'],
    ['PINYIN', 'ELEMENTARY', 'EASY', 'Which is the pinyin for 谢谢?', 'xièxie', 'xuéxiào', 'xǐhuan'],
    ['GRAMMAR', 'ELEMENTARY', 'HARD', 'Finish 我正在看…', '书', '的', '吗'],
    ['SENTENCES', 'INTERMEDIATE', 'MEDIUM', 'How do you ask for the bill?', '请买单。', '请进。', '请坐。'],
    ['IDIOMS', 'INTERMEDIATE', 'HARD', 'Which means adding needless detail?', '画蛇添足', '一心一意', '入乡随俗'],
  ] as const
  const learner = otherDevice.page
  const owner = await registerStudent(learner, 'Placement Retrier', 'shrinking-bank')
  const id = studentId(owner.email)
  const plans = () => Number(fixtureSql('SELECT COUNT(*) FROM learning_plans WHERE student_id=' + id))
  const next = await reachLevelPicker(learner, 'STUDY')
  await learner.locator('[data-value="NOT_SURE"]').click()

  const ids: number[] = []
  const drawer = page.getByTestId('question-drawer')
  const status = drawer.locator('select[id$="-status"]')
  const question = (i: number) => requireFixture(bank[i], 'placement question ' + i)
  const row = (i: number) => page.getByTestId('question-row').filter({ hasText: question(i)[3] })
  const filter = page.getByTestId('question-search')
  async function findQuestion(i: number) {
    await filter.fill(question(i)[3])
    await filter.press('Enter')
    await expect(row(i)).toBeVisible()
  }
  async function publish(i: number) {
    await findQuestion(i)
    await row(i).getByTestId('publish-question').click()
    await expect(row(i)).toContainText('Published')
  }
  async function answer(i: number) {
    const item = question(i)
    await expect(learner.getByText(item[3], { exact: true })).toBeVisible()
    await expect(learner.getByTestId('hint-show')).toHaveCount(0)
    await answerLevelCheck(learner, item[4])
  }
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
  await withTemporaryQuestions(page, async () => {
    for (const [i, [skill, level, difficulty, prompt, ...options]] of bank.entries()) {
      await page.getByTestId('new-question').first().click()
      await page.getByTestId('question-prompt').fill(prompt)
      await drawer.locator('select[id$="-skill"]').selectOption(skill)
      await drawer.locator('select[id$="-level"]').selectOption(level)
      await drawer.locator('select[id$="-difficulty"]').selectOption(difficulty)
      if (skill === 'LISTENING') await drawer.locator('input[id$="-audio"]').fill(options[0])
      for (const [pos, value] of options.entries()) await page.getByTestId('answer-' + pos).fill(value)
      await drawer.getByRole('radio').first().check()
      if (i < 2) await status.selectOption('PUBLISHED')
      const created = posted<LevelCheckQuestionDetail>(page, '/admin/learning-path/level-check-questions')
      await page.getByTestId('question-save').click()
      const detail = await created
      const state = i < 2 ? 'PUBLISHED' : 'DRAFT'
      expect(detail).toMatchObject({ skill, level, difficulty, prompt, status: state, answeredCount: 0 })
      ids.push(detail.id)
      expect(
        fixtureSql(
          'SELECT prompt,skill,mandarin_level,difficulty,publish_status FROM level_check_questions WHERE id=' +
            detail.id,
        ).trim(),
      ).toBe([prompt, skill, level, difficulty, state].join('\t'))
      expect(
        fixtureSql(
          'SELECT option_text,correct+0 FROM level_check_options WHERE question_id=' + detail.id + ' ORDER BY position',
        )
          .trim()
          .split(/\r?\n/),
      ).toEqual(options.map((text, j) => text + '\t' + (j === 0 ? 1 : 0)))
      await expect(drawer).toBeHidden()
      await findQuestion(i)
      await row(i).click()
      await expect(page.getByTestId('question-prompt')).toHaveValue(prompt)
      await expect(drawer.locator('select[id$="-skill"]')).toHaveValue(skill)
      await expect(drawer.locator('select[id$="-level"]')).toHaveValue(level)
      await expect(drawer.locator('select[id$="-difficulty"]')).toHaveValue(difficulty)
      await expect(status).toHaveValue(i < 2 ? 'PUBLISHED' : 'DRAFT')
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
    }
    const insufficient = learner.getByText(/enough questions to estimate your level/)
    await next.click()
    await expect(insufficient).toBeVisible()
    expect(plans()).toBe(0)
    await publish(2)
    await next.click()
    await expect(learner.getByText(bank[0][3], { exact: true })).toBeVisible()
    await row(2).click()
    await status.selectOption('DRAFT')
    await page.getByTestId('question-save').click()
    await expect(row(2)).toContainText('Draft')
    await answer(0)
    await expect(insufficient).toBeVisible()
    expect(plans()).toBe(0)
    for (let i = 2; i < bank.length; i++) await publish(i)
    await next.click()
    for (const i of bank.keys()) await answer(i)
    await expect(learner.getByTestId('level-check-done')).toContainText('HSK 4+')
    await next.click()
    await next.click()
    await expect(learner.locator('.plan-result-level')).toContainText('HSK 4+')
    await next.click()
    await learner.getByRole('button', { name: 'Start my path' }).click()
    await expect(learner.getByTestId('home-next')).toBeVisible()
    await signOut(learner, owner)
    await signIn(learner, owner, '/student/home')
    await expect(learner.getByTestId('home-continue')).toContainText('Start Unit 11')
    expect(
      fixtureSql(
        'SELECT level_check_answered FROM learning_plans WHERE confirmed AND active AND student_id=' + id,
      ).trim(),
    ).toBe('8')
    expect(Number(fixtureSql('SELECT COUNT(*) FROM points_transactions WHERE student_id=' + id))).toBe(0)
    expect(
      fixtureSql(
        'SELECT COUNT(*),SUM(answered_count),SUM(correct_count) FROM level_check_questions WHERE id IN (' +
          ids.join(',') +
          ')',
      ).trim(),
    ).toBe('8\t9\t9')
    await findQuestion(0)
    await row(0).click()
    await expect(drawer).toContainText('100%')
    await page.keyboard.press('Escape')
  })
  expect(
    fixtureSql(
      "SELECT COUNT(*) FROM level_check_questions WHERE publish_status='DRAFT' AND id IN (" + ids.join(',') + ')',
    ).trim(),
  ).toBe('8')
})

test('lesson and single-item Revision hints survive completion, correction, sign-out and a visit to Progress', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const account = await registerStudent(page, 'Hint Reader', 'retained-hints')
  const id = studentId(account.email)
  const hints = () => fixtureSql('SELECT item_ref FROM served_hints WHERE student_id=' + id + ' ORDER BY id').trim()
  const history: string[] = []
  async function ask(path: string, question: QuestionView, ref: string) {
    const saved = posted<HintStep>(page, path + '/hint')
    await page.getByTestId('hint-show').click()
    const data = await saved
    await expect(page.getByTestId('hint-card')).toBeVisible()
    expect(data.ruledOut).toHaveLength(1)
    for (const text of data.ruledOut) {
      const index = question.options.findIndex((o) => o.text === text)
      expect(index).toBeGreaterThanOrEqual(0)
      await expect(page.getByTestId('option-' + index)).toBeDisabled()
    }
    history.push(ref)
    expect(hints().split(/\r?\n/)).toEqual(history)
    return data
  }

  await (await buildSetupDraft(page)).click()
  await expect(page.getByTestId('home-continue')).toContainText('Start Unit 1')
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + account.name, exact: true })
    .click()
  const mode = page.getByTestId('hint-mode-on-request')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await sidebar(page).getByRole('link', { name: /^Home/ }).click()
  const opened = page.waitForResponse('**/students/learn/lessons/*')
  await page.getByTestId('home-continue').click()
  const response = await opened
  const lessonId = Number(new URL(response.url()).pathname.split('/').pop())
  const path = '/students/learn/lessons/' + lessonId
  const play = await resultOf<LessonPlay>(response)
  expect(play.title).toContain('The four tones')
  const first = requireFixture(play.questions[0], 'first tone')
  expect(first).toMatchObject({ type: 'PINYIN', hanzi: '妈' })
  expect(hints()).toBe('')
  const hint = await ask(path, first, 'LESSON#' + lessonId + '#' + first.id)
  for (const [i, q] of play.questions.entries()) {
    const right = fixtureSql('SELECT answer FROM learn_questions WHERE id=' + q.id).trim()
    const chosen = i
      ? right
      : requireFixture(
          q.options.find((o) => o.text !== right && !hint.ruledOut.includes(o.text)),
          'a remaining distractor',
        ).text
    await chooseAnswer(page, q, chosen)
    const checked = posted<{ correct: boolean }>(page, path + '/check')
    await page.getByTestId('check').click()
    expect((await checked).correct).toBe(i !== 0)
    await page.getByTestId('continue').click()
  }
  const completed = posted<LessonResult>(page, path + '/complete')
  await page.getByTestId('say-done').click()
  expect(await completed).toMatchObject({ passed: true, xp: { xpEarned: 10 } })
  await page.getByTestId('lesson-revision').click()
  const row = page.getByTestId('revision-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('correct: mā')
  const mistakeId = Number(
    fixtureSql(
      'SELECT id FROM learning_mistakes WHERE cleared_at IS NULL AND student_id=' +
        id +
        " AND item_ref='LEARN#" +
        first.id +
        "'",
    ),
  )
  expect(mistakeId).toBeGreaterThan(0)
  const loaded = page.waitForResponse(/\/students\/mistakes\/review(?:\?|$)/)
  await row.getByTestId('review-one').click()
  const batch = await resultOf<RevisionSession>(loaded)
  expect(batch.context).toMatchObject([{ fromLearn: true, wrongCount: 1 }])
  const question = requireFixture(batch.questions[0], 'Revision tone')
  expect(question.id).toBe(mistakeId)
  const review = '/students/mistakes/review'
  await ask(review, question, 'MISTAKES#' + mistakeId)
  await chooseAnswer(page, question, 'mā')
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  const reviewed = posted<RevisionResult>(page, review + '/complete')
  await page.getByTestId('continue').click()
  expect(await reviewed).toMatchObject({ cleared: 1, left: 0, xp: { xpEarned: 10, bonusXp: 5 } })
  await page.getByTestId('review-done').click()
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  await signOut(page, account)
  const insights = page.waitForResponse('**/students/progress/answers')
  await signIn(page, account, '/student/progress')
  expect(await resultOf<AnswerInsights>(insights)).toMatchObject({ hintsUsed: 2, mostHintsIn: null })
  await expect(page.locator('.progress-answers')).toContainText('2 used')
  expect(hints().split(/\r?\n/)).toEqual(history)
  expect(fixtureSql('SELECT COUNT(DISTINCT run_id) FROM served_hints WHERE student_id=' + id).trim()).toBe('2')
  expect(
    fixtureSql(
      'SELECT attempts FROM learn_lesson_completions WHERE student_id=' + id + ' AND lesson_id=' + lessonId,
    ).trim(),
  ).toBe('1')
  expect(
    fixtureSql('SELECT COUNT(*) FROM learning_mistakes WHERE id=' + mistakeId + ' AND cleared_at IS NOT NULL').trim(),
  ).toBe('1')
  expect(fixtureSql('SELECT total_points FROM student_profiles WHERE id=' + id).trim()).toBe('25')
})

test('Undo restores the original draft and published states and typing candidates only count once submitted', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  const account = await registerStudent(page, 'Pinyin Reader', 'retained-typing')
  const owner = studentId(account.email)
  await postponeSetup(page)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const title = 'Words at tea time'
  // With an active filter the library reopens a new draft in its details drawer.
  await admin.locator('#library-type').selectOption('TYPING')
  await admin.getByTestId('new-activity').click()
  await admin.getByTestId('editor-type').selectOption('TYPING')
  await admin.getByTestId('editor-title').fill(title)
  const fields = admin.getByTestId('editor-item').first().getByRole('textbox')
  for (const [i, value] of ['茶', 'chá', 'tea', '查 差'].entries()) await fields.nth(i).fill(value)
  const saved = posted<AdminPracticeSetDetail>(admin, '/admin/practice-sets/typing')
  await admin.getByTestId('editor-save').click()
  const set = await saved
  expect(set).toMatchObject({ title, type: 'TYPING', status: 'DRAFT' })
  expect(set.xpReward).toBeGreaterThan(0)
  const id = set.id
  await expect(admin.getByTestId('set-details')).toContainText(title)
  await admin.keyboard.press('Escape')
  const row = admin.locator('tr[data-set-key="TYPING:' + id + '"]')
  const status = () => fixtureSql('SELECT content_status FROM typing_exercises WHERE id=' + id).trim()
  const history = () =>
    fixtureSql(
      "SELECT action_type FROM audit_logs WHERE target_type='PRACTICE_TYPING' AND target_id=" + id + ' ORDER BY id',
    )
      .trim()
      .split(/\r?\n/)
  async function revisit(state: string) {
    await admin.reload()
    const search = admin.getByTestId('library-search')
    await search.fill(title)
    await search.press('Enter')
    await expect(row).toContainText(title)
    await expect(row).toContainText(state)
  }
  async function archiveUndo(previous: 'Draft' | 'Published') {
    await revisit(previous)
    await row.click()
    await admin.getByTestId('set-archive').click()
    await expect(row).toContainText('Archived')
    const undo = admin.getByTestId('toast').getByRole('button', { name: 'Undo' })
    await undo.hover()
    expect(status()).toBe('ARCHIVED')
    const restored = posted<AdminPracticeSetDetail>(admin, '/admin/practice-sets/typing/' + id + '/unarchive')
    await undo.click()
    expect(await restored).toMatchObject({ id, title, status: previous.toUpperCase() })
    await expect(row).toContainText(previous)
    expect(status()).toBe(previous.toUpperCase())
    await revisit(previous)
  }
  await archiveUndo('Draft')
  expect(history()).toEqual(['PRACTICE_SET_CREATE', 'PRACTICE_SET_ARCHIVE', 'PRACTICE_SET_RESTORE'])
  await row.click()
  await admin.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  await page.getByTestId('type-typing').click()
  await page.getByRole('navigation', { name: 'Practice sets' }).getByRole('searchbox').fill(title)
  const link = page.getByTestId('set-' + id)
  await expect(link).toContainText(title)
  const bookmark = await requiredAttribute(link, 'href')
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'true')

  const path = '/students/practice/typing/sets/' + id
  const input = page.getByTestId('typing-input')
  const sure = page.getByTestId('answer-sure')
  const option = (name: string) => page.getByTestId('candidates').getByRole('button', { name, exact: true })
  async function candidates(typed: string) {
    const loaded = posted<{ words: string[] }>(page, path + '/candidates')
    await input.fill(typed)
    const { words } = await loaded
    if (typed === 'cha') {
      expect([...words].sort()).toEqual(['茶', '查', '差'].sort())
      for (const word of words) await expect(option(word)).toBeVisible()
    } else {
      expect(words).toEqual([])
      await expect(page.locator('.practice-typing-nomatch')).toContainText(typed)
      await expect(sure).toBeDisabled()
    }
  }
  function checkRecords(times: number) {
    expect(
      fixtureSql(
        'SELECT COUNT(*) FROM practice_answers WHERE student_id=' +
          owner +
          " AND practice_type='TYPING' AND correct AND confidence='SURE'",
      ).trim(),
    ).toBe(String(times))
    expect(
      fixtureSql(
        'SELECT COUNT(*) FROM practice_completions WHERE student_id=' +
          owner +
          " AND practice_type='TYPING' AND activity_id=" +
          id +
          ' AND correct_count=1 AND item_count=1',
      ).trim(),
    ).toBe(String(times))
    expect(fixtureSql('SELECT COUNT(*) FROM learning_mistakes WHERE student_id=' + owner).trim()).toBe('0')
    expect(
      fixtureSql(
        'SELECT COUNT(*),COALESCE(SUM(points_delta),0) FROM points_transactions WHERE student_id=' +
          owner +
          ' AND source_id=' +
          id +
          " AND source_type='PRACTICE_TYPING'",
      ).trim(),
    ).toBe(times ? '1\t' + set.xpReward : '0\t0')
  }
  async function submit(n: number) {
    await expect(option('茶')).toHaveAttribute('aria-pressed', 'true')
    await sure.click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
    const finished = posted<PracticeResult>(page, path + '/complete')
    await page.getByTestId('continue').click()
    expect(await finished).toMatchObject({
      type: 'TYPING',
      correctCount: 1,
      allCorrect: true,
      xp: { xpEarned: n === 1 ? set.xpReward : 0 },
    })
    await expect(page.getByTestId('set-done')).toContainText(n === 1 ? '1 of 1' : 'You earned this set’s XP before.')
    checkRecords(n)
  }
  await candidates('zzzz')
  await candidates('cha')
  await option('查').click()
  await expect(sure).toBeEnabled()
  await candidates('zzz')
  await candidates('cha')
  await expect(sure).toBeDisabled()
  await input.press(await option('茶').locator('.practice-candidate-key').innerText())
  checkRecords(0)
  await submit(1)
  await archiveUndo('Published')
  expect(history()).toEqual([
    'PRACTICE_SET_CREATE',
    'PRACTICE_SET_ARCHIVE',
    'PRACTICE_SET_RESTORE',
    'PRACTICE_SET_PUBLISH',
    'PRACTICE_SET_ARCHIVE',
    'PRACTICE_SET_PUBLISH',
  ])
  await signOut(page, account)
  await signIn(page, account, bookmark)
  await expect(link).toContainText('Completed')
  await candidates('cha')
  await option('茶').click()
  checkRecords(1)
  await submit(2)
  await page.reload()
  await expect(link).toContainText('Completed')
  checkRecords(2)
})
