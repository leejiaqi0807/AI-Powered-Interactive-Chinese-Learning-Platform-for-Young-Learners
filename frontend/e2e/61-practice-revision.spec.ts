import type { Page } from '@playwright/test'

import type {
  AdminPracticeSetDetail,
  PracticeResult,
  PracticeSet,
  RevisionResult,
  RevisionSession,
} from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import {
  CONFLICT,
  expect,
  postponeSetup,
  registerStudent,
  requireFixture,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

const revision = '/student/practice/revision'
const rows = (page: Page) => page.getByTestId('revision-row')
const library = '/admin/content/practice'
const balance = (owner: number) => Number(fixtureSql('SELECT total_points FROM student_profiles WHERE id=' + owner))
const waiting = (owner: number) =>
  Number(fixtureSql('SELECT COUNT(*) FROM learning_mistakes WHERE cleared_at IS NULL AND student_id=' + owner))

async function startSet(page: Page, slug: string, id: number, title: string) {
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await expect(page).toHaveURL('/student/practice/flashcards')
  if (slug !== 'flashcards') await page.getByTestId('type-' + slug).click()
  await page.getByRole('navigation', { name: 'Practice sets' }).getByRole('searchbox').fill(title)
  const link = page.getByTestId('set-' + id)
  await expect(link).toContainText(title)
  const ready = page.waitForResponse('**/students/practice/' + slug + '/sets/' + id)
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'true')
  return resultOf<PracticeSet>(ready)
}

async function saveChange(admin: Page, slug: string, id: number) {
  const saved = admin.waitForResponse(
    (r) =>
      r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/admin/practice-sets/' + slug + '/' + id),
  )
  await admin.getByTestId('editor-save').click()
  const current = await resultOf<AdminPracticeSetDetail>(saved)
  await expect(admin.getByTestId('set-editor')).toBeHidden()
  await expect(admin.getByTestId('set-details')).toContainText(current.title)
  expect(current).toMatchObject({ id, status: 'PUBLISHED' })
  return current
}

async function reloadSet(page: Page, slug: string, id: number) {
  const recover = page.locator('.practice-stage .state-panel.is-error')
  await expect(recover).toBeVisible()
  const latest = page.waitForResponse('**/students/practice/' + slug + '/sets/' + id)
  await recover.getByRole('button').click()
  const current = await resultOf<PracticeSet>(latest)
  await expect(recover).toBeHidden()
  return current
}

async function reviewAll(page: Page, correct: ReadonlyMap<string, string>) {
  const pending = page.waitForResponse(/\/students\/mistakes\/review(?:\?|$)/)
  await page.getByTestId('start-review').click()
  const batch = await resultOf<RevisionSession>(pending)
  expect(batch.questions.length).toBe(correct.size)
  expect(batch.context.every((c) => !c.fromLearn && c.wrongCount === 1)).toBe(true)
  const finished = page.waitForResponse('**/students/mistakes/review/complete?*')
  const seen = new Set<string>()
  for (const item of batch.questions) {
    const word = requireFixture(item.hanzi ?? item.audioText, 'word')
    const answer = requireFixture(correct.get(word), word)
    seen.add(word)
    const index = item.options.findIndex((row) => row.text === answer)
    expect(index).toBeGreaterThanOrEqual(0)
    await page.getByTestId('option-' + index).click()
    await page.getByTestId('check').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
    await page.getByTestId('continue').click()
  }
  expect(seen.size).toBe(correct.size)
  const receipt = await resultOf<RevisionResult>(finished)
  expect(receipt).toMatchObject({ cleared: correct.size, left: 0, changed: 0, xp: { xpEarned: 10 } })
  await expect(page.getByTestId('review-complete')).toContainText('All fixed!')
  await page.getByTestId('review-done').click()
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  return { batch, receipt }
}

test('moving a long-standing set to draft retires its unread notice without announcing the set again', async ({
  page,
  otherDevice,
}) => {
  const account = E2E_ACCOUNTS.student
  const title = 'At the Café'
  const uid = userId(account.email)
  const id = Number(
    fixtureSql(
      "SELECT id FROM listening_exercises WHERE title='At the Café' AND created_by_user_id IS NULL AND content_status='PUBLISHED'",
    ),
  )
  expect(id).toBeGreaterThan(0)
  const notices = () =>
    Number(
      fixtureSql(
        'SELECT COUNT(*) FROM notifications WHERE user_id=' +
          uid +
          " AND notification_type='NEW_PRACTICE_SET' AND target_type='PRACTICE_LISTENING' AND target_id=" +
          id,
      ),
    )
  const item = page.getByTestId('notification-item').filter({ hasText: title })
  const reminder = page.getByTestId('notification-item').filter({ hasText: 'Revision reminder' })
  await signIn(page, account, '/student/notifications')
  await expect(item.getByTestId('notification-mark-read')).toBeVisible()
  await expect(reminder).toBeVisible()
  expect(notices()).toBe(1)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, library)
  await admin.getByTestId('library-search').fill(title)
  const row = admin.locator('tr[data-set-key="LISTENING:' + id + '"]')
  await expect(row).toContainText('Published')
  await row.click()
  await admin.getByTestId('set-unpublish').click()
  await expect(row).toContainText('Draft')
  try {
    await page.reload()
    await expect(reminder).toBeVisible()
    await expect(item).toHaveCount(0)
    expect(notices()).toBe(0)
  } finally {
    await row.click()
    await admin.getByTestId('set-publish').click()
    await expect(row).toContainText('Published')
  }
  await signOut(page, account)
  await signIn(page, account, '/student/notifications')
  await expect(reminder).toBeVisible()
  await expect(item).toHaveCount(0)
  expect(notices()).toBe(0)
  await sidebar(page)
    .getByRole('link', { name: /^Practice/ })
    .click()
  await page.getByTestId('type-listening').click()
  await page.getByRole('navigation', { name: 'Practice sets' }).getByRole('searchbox').fill(title)
  await page.getByTestId('set-' + id).click()
  await expect(page.getByTestId('set-' + id)).toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('listening-player')).toBeVisible()
})

test('published cards distinguish a corrected answer, a corrected word, a replacement and a spelling update without replaying XP', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const account = await registerStudent(page, 'Card Reviewer', 'published-cards')
  await postponeSetup(page)
  const owner = studentId(account.email)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, library)
  const title = 'Words in nature'
  const before = [
    ['白天', 'bái tiān', 'nighttime'],
    ['月亮', 'yuè liang', 'moon'],
    ['蜜蜂', 'mi feng', 'bee'],
    ['火', 'huǒ', 'sea'],
  ] as const
  const after = [
    ['白天', 'bái tiān', 'daytime'],
    ['星星', 'xīng xing', 'star'],
    ['蜜蜂', 'mì fēng', 'bee'],
    ['海', 'hǎi', 'sea'],
  ] as const
  async function edit(cards: ReadonlyArray<readonly string[]>, create = false) {
    for (const [i, values] of cards.entries()) {
      if (create && i) await admin.getByRole('button', { name: 'Add card' }).click()
      const fields = admin.getByTestId('editor-item').nth(i).getByRole('textbox')
      for (const [field, value] of values.entries()) await fields.nth(field).fill(value)
    }
  }
  async function play(cards: ReadonlyArray<readonly [string, string, string]>, known: boolean) {
    const face = page.getByTestId('flashcard')
    for (const [word, pronunciation, meaning] of cards) {
      await expect(face.locator('.practice-card-hanzi')).toHaveText(word)
      await expect(face.locator('.practice-card-pinyin')).toHaveText(pronunciation)
      await page.getByTestId('flip').click()
      await expect(face.locator('.practice-card-meaning')).toHaveText(meaning)
      await page.getByTestId(known ? 'rate-known' : 'rate-learning').click()
    }
  }
  await admin.getByTestId('new-activity').click()
  await admin.getByTestId('editor-title').fill(title)
  await admin.getByTestId('set-editor').locator('select[id$="-level"]').selectOption('1')
  await edit(before, true)
  const pending = admin.waitForResponse('**/admin/practice-sets/flashcards?*')
  await admin.getByTestId('editor-save').click()
  const created = await resultOf<AdminPracticeSetDetail>(pending)
  expect(created).toMatchObject({ title, status: 'DRAFT', xpReward: 10 })
  const id = created.id
  const cardIds = () =>
    fixtureSql('SELECT id FROM flashcard_items WHERE flashcard_id=' + id + ' ORDER BY sort_order')
      .trim()
      .split(/\r?\n/)
  const completions = () =>
    fixtureSql(
      'SELECT correct_count,item_count FROM practice_completions WHERE student_id=' +
        owner +
        " AND practice_type='FLASHCARDS' AND activity_id=" +
        id +
        ' ORDER BY id',
    ).trim()
  const awards = () =>
    Number(
      fixtureSql(
        'SELECT COUNT(*) FROM points_transactions WHERE student_id=' +
          owner +
          ' AND source_id=' +
          id +
          " AND reason LIKE 'Words in nature%'",
      ),
    )
  const keys = cardIds()
  expect(keys).toHaveLength(4)
  const row = admin.getByTestId('library-row').filter({ hasText: title })
  await admin.getByTestId('library-search').fill(title)
  await expect(row).toContainText('Draft')
  await row.click()
  await admin.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  const opened = await startSet(page, 'flashcards', id, title)
  expect(opened.items.map((item) => item.key)).toEqual(keys)
  const saved = '**/students/practice/flashcards/sets/' + id + '/complete?*'
  const first = page.waitForResponse(saved)
  await play(before, false)
  expect(await resultOf<PracticeResult>(first)).toMatchObject({
    allCorrect: false,
    correctCount: 0,
    xp: { xpEarned: 10 },
  })
  await expect(page.getByTestId('set-done')).toBeVisible()
  expect(waiting(owner)).toBe(4)
  expect(balance(owner)).toBe(10)
  await page.getByRole('link', { name: /^Revision/ }).click()
  await expect(rows(page)).toHaveCount(4)
  for (const [word, , meaning] of before) await expect(rows(page).filter({ hasText: word })).toContainText(meaning)
  const stale = await startSet(page, 'flashcards', id, title)
  expect(stale.revision).toBe(opened.revision)
  await play(before.slice(0, 3), true)
  await row.click()
  await admin.getByTestId('set-edit').click()
  await edit(after)
  const current = await saveChange(admin, 'flashcards', id)
  expect(current.items.map((item) => item.hanzi)).toEqual(after.map(([word]) => word))
  expect(current.playedBy).toBe(1)
  const changed = cardIds()
  expect(changed).toHaveLength(4)
  expect(changed[2]).toBe(keys[2])
  for (const i of [0, 1, 3]) expect(keys).not.toContain(changed[i])
  const mistakeState = () =>
    fixtureSql(
      'SELECT hanzi,pinyin,answer,cleared_at IS NOT NULL,wrong_count FROM learning_mistakes WHERE student_id=' +
        owner +
        " AND mistake_source='PRACTICE' ORDER BY id",
    )
      .trim()
      .split(/\r?\n/)
      .sort()
  expect(mistakeState()).toEqual(
    [
      '白天\tbái tiān\tnighttime\t1\t1',
      '月亮\tyuè liang\tmoon\t0\t1',
      '蜜蜂\tmì fēng\tbee\t0\t1',
      '火\thuǒ\tsea\t1\t1',
    ].sort(),
  )
  expect(waiting(owner)).toBe(2)
  expect(balance(owner)).toBe(10)
  expectedConsoleErrors.push(CONFLICT)
  const rejected = page.waitForResponse(saved)
  await play(before.slice(3), true)
  expect((await rejected).status()).toBe(409)
  expect(completions()).toBe('0\t4')
  expect(awards()).toBe(1)
  expect(waiting(owner)).toBe(2)
  const updated = await reloadSet(page, 'flashcards', id)
  expect(updated.revision).not.toBe(stale.revision)
  expect(updated.items.map((item) => item.key)).toEqual(changed)
  const replay = page.waitForResponse(saved)
  await play(after, true)
  expect(await resultOf<PracticeResult>(replay)).toMatchObject({
    allCorrect: true,
    correctCount: 4,
    xp: { xpEarned: 0, bonusXp: 0 },
  })
  await expect(page.getByTestId('set-done')).toBeVisible()
  await expect(page.getByTestId('set-' + id)).toContainText('Completed')
  await page.getByRole('link', { name: /^Revision/ }).click()
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).filter({ hasText: '月亮' })).toContainText('moon')
  await expect(rows(page).filter({ hasText: '蜜蜂' })).toContainText('bee')
  const { batch, receipt } = await reviewAll(
    page,
    new Map([
      ['月亮', 'moon'],
      ['蜜蜂', 'bee'],
    ]),
  )
  expect(batch.context.every((c) => c.stillLearning)).toBe(true)
  const refreshed = requireFixture(
    batch.questions.find((q) => q.hanzi === '蜜蜂'),
    'updated spelling',
  )
  expect(refreshed.pinyin).toBe('mì fēng')
  expect(refreshed.options.map((o) => o.text).sort()).toEqual(['bee', 'daytime', 'sea', 'star'])
  expect(receipt.xp.bonusXp).toBe(5)
  await signOut(page, account)
  await signIn(page, account, revision)
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  expect(waiting(owner)).toBe(0)
  expect(balance(owner)).toBe(25)
  expect(awards()).toBe(1)
  expect(completions().split(/\r?\n/)).toEqual(['0\t4', '4\t4'])
})

test('an edited listening set rejects an in-flight check, refreshes a retained question and keeps an unrelated replacement in Revision', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(160_000)
  const account = await registerStudent(page, 'Listening Reviewer', 'published-hearing')
  await postponeSetup(page)
  const owner = studentId(account.email)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, library)
  const title = 'Counting by ear'
  type Question = readonly [string, string, string, string]
  const sharedPrompt = 'Which number did you hear?'
  const before: Question[] = [
    ['How many cats?', '一', 'one', 'none'],
    ['How many trees?', '二', 'three', 'two'],
    ['How many biscuits?', '三', 'three', 'thirty'],
    ['How many pages?', '四', 'four', 'forty'],
    [sharedPrompt, '五', 'five', 'fifty'],
    ['What is the lucky number?', '七', 'seven', 'seventy'],
  ]
  // The first four keep just the answer, audio, unique prompt or distractors.
  // The shared prompt alone cannot link 五 to 六. The retained 七 now uses that prompt too.
  const after: Question[] = [
    ['How many cats are here?', '一只猫', 'one', 'eleven'],
    ['How many trees grow here?', '二', 'two', 'twenty'],
    ['How many biscuits?', '八', 'eight', 'eighty'],
    ['How many notes?', '十', 'ten', 'forty'],
    [sharedPrompt, '六', 'six', 'sixty'],
    [sharedPrompt, '七', 'seven', 'seventeen'],
  ]
  async function edit(questions: Question[], create = false) {
    for (const [i, [prompt, spoken, answer, decoy]] of questions.entries()) {
      if (create && i) await admin.getByRole('button', { name: 'Add question' }).click()
      const group = admin.getByTestId('editor-item').nth(i)
      const boxes = group.getByRole('textbox')
      await boxes.nth(0).fill(prompt)
      await boxes.nth(1).fill(spoken)
      const options = group.locator('.admin-learning-option[data-row-item]')
      await options.nth(0).getByRole('textbox').first().fill(answer)
      await options.nth(1).getByRole('textbox').first().fill(decoy)
      await expect(group.getByRole('radio').first()).toBeChecked()
    }
  }
  await admin.getByTestId('new-activity').click()
  await admin.getByTestId('editor-type').selectOption('LISTENING')
  await admin.getByTestId('editor-title').fill(title)
  await edit(before, true)
  const pending = admin.waitForResponse('**/admin/practice-sets/listening?*')
  await admin.getByTestId('editor-save').click()
  const created = await resultOf<AdminPracticeSetDetail>(pending)
  expect(created).toMatchObject({ title, status: 'DRAFT', xpReward: 18 })
  const id = created.id
  const row = admin.getByTestId('library-row').filter({ hasText: title })
  await admin.getByTestId('library-search').fill(title)
  await expect(row).toContainText('Draft')
  await row.click()
  await admin.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  const base = '**/students/practice/listening/sets/' + id
  const answers = () =>
    Number(
      fixtureSql('SELECT COUNT(*) FROM practice_answers WHERE student_id=' + owner + " AND practice_type='LISTENING'"),
    )
  const option = (text: string) => page.locator('.learn-option-text').getByText(text, { exact: true })
  async function play(questions: Question[], correct: boolean) {
    const saved = page.waitForResponse(base + '/complete?*')
    for (const [, , right, wrong] of questions) {
      await option(correct ? right : wrong).click()
      const checked = page.waitForResponse(base + '/check?*')
      await page.getByTestId('answer-sure').click()
      expect(await resultOf(checked)).toMatchObject({ correct, correctAnswer: right, effectiveConfidence: 'SURE' })
      await expect(page.getByTestId('check-bar')).toBeVisible()
      await page.getByTestId('continue').click()
    }
    const receipt = await resultOf<PracticeResult>(saved)
    expect(receipt).toMatchObject({ allCorrect: correct, correctCount: correct ? 6 : 0, itemCount: 6 })
    await expect(page.getByTestId('set-done')).toBeVisible()
    return receipt.xp.xpEarned
  }
  const original = await startSet(page, 'listening', id, title)
  expect(await play(before, false)).toBe(0)
  expect(waiting(owner)).toBe(6)
  expect(answers()).toBe(6)
  expect(balance(owner)).toBe(0)
  await page.getByTestId('practise-again').click()
  await option('one').click()
  await row.click()
  await admin.getByTestId('set-edit').click()
  await edit(after)
  const latest = await saveChange(admin, 'listening', id)
  expect(latest.items.map((item) => item.audioText)).toEqual(after.map((q) => q[1]))
  expect(waiting(owner)).toBe(2)
  expect(
    fixtureSql(
      'SELECT audio_text,answer,prompt,wrong_count FROM learning_mistakes WHERE student_id=' +
        owner +
        ' AND cleared_at IS NULL ORDER BY id',
    )
      .trim()
      .split(/\r?\n/),
  ).toEqual([`五\tfive\t${sharedPrompt}\t1`, `七\tseven\t${sharedPrompt}\t1`])
  expectedConsoleErrors.push(CONFLICT)
  const rejected = page.waitForResponse(base + '/check?*')
  await page.getByTestId('answer-sure').click()
  expect((await rejected).status()).toBe(409)
  expect(answers()).toBe(6)
  expect(balance(owner)).toBe(0)
  const current = await reloadSet(page, 'listening', id)
  expect(current.revision).not.toBe(original.revision)
  const keys = original.items.map((row) => row.key)
  for (const item of current.items.slice(0, 5)) expect(keys).not.toContain(item.key)
  expect(current.items[5]?.key).toBe(keys[5])
  expect(await play(after, true)).toBe(18)
  expect(waiting(owner)).toBe(2)
  expect(answers()).toBe(12)
  await page.getByRole('link', { name: /^Revision/ }).click()
  await expect(rows(page)).toHaveCount(2)
  const shared = rows(page).filter({ hasText: sharedPrompt })
  await expect(shared.filter({ hasText: 'correct: five' })).toHaveCount(1)
  await expect(shared.filter({ hasText: 'correct: seven' })).toHaveCount(1)
  const { batch, receipt } = await reviewAll(
    page,
    new Map([
      ['五', 'five'],
      ['七', 'seven'],
    ]),
  )
  expect(batch.context.every((c) => !c.stillLearning)).toBe(true)
  const refreshed = requireFixture(
    batch.questions.find((q) => q.audioText === '七'),
    'reworded listening question',
  )
  expect(refreshed.options.map((o) => o.text).sort()).toEqual(['seven', 'seventeen'])
  expect(receipt.xp.bonusXp).toBe(5)
  await signOut(page, account)
  await signIn(page, account, revision)
  await expect(page.getByText('Nothing to review yet')).toBeVisible()
  expect(waiting(owner)).toBe(0)
  expect(balance(owner)).toBe(33)
  expect(
    fixtureSql(
      'SELECT correct_count FROM practice_completions WHERE student_id=' +
        owner +
        " AND practice_type='LISTENING' AND activity_id=" +
        id +
        ' ORDER BY id',
    )
      .trim()
      .split(/\r?\n/),
  ).toEqual(['0', '6'])
})
