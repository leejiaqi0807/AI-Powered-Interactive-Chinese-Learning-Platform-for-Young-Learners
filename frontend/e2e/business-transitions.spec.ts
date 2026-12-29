import type { AdminPracticeSetDetail } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { reachLevelPicker } from './studentSupport'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  requiredAttribute,
  requireFixture,
  resetNextRequest,
  resultOf,
  saveAndWait,
  signIn,
  signOut,
  test,
  waitForApi,
} from './support'

test('optional flashcard fields survive publishing, study and assigning a level to an older set', async ({
  page,
  otherDevice,
}) => {
  const learner = otherDevice.page
  const account = await registerStudent(learner, 'Card Reader', 'card-detail')
  await postponeSetup(learner)
  const owner = studentId(account.email)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  await page.getByTestId('new-activity').click()
  const title = 'At the fruit market'
  await page.getByTestId('editor-title').fill(title)
  const cards = [
    ['苹果', '', 'apple', '我有一个苹果。', ''],
    ['梨', 'lí', 'pear', '', 'This pear is sweet.'],
    ['桃子', '', 'peach', '', ''],
  ] as const
  for (const [i, card] of cards.entries()) {
    if (i) await page.getByRole('button', { name: 'Add card' }).click()
    const fields = page.getByTestId('editor-item').nth(i).getByRole('textbox')
    for (const [field, text] of card.entries()) if (text) await fields.nth(field).fill(text)
  }
  const created = waitForApi(page, 'POST', '/admin/practice-sets/flashcards')
  await page.getByTestId('editor-save').click()
  const set = await resultOf<AdminPracticeSetDetail>(created)
  expect(set.items[1]).toMatchObject({ example: null, exampleMeaning: cards[1][4] })
  await expect(page.getByTestId('set-editor')).toBeHidden()
  // Older sets may have no level. New content always gets one in the editor.
  fixtureSql(`UPDATE flashcards SET hsk_level=NULL WHERE id=${set.id} AND content_status='DRAFT'`)
  await page.reload()
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await page.getByTestId('library-search').fill(title)
  await expect(row).toContainText('Draft')
  await row.click()
  await page.getByTestId('set-edit').click()
  const level = page.getByTestId('set-editor').locator('select[id$="-level"]')
  await expect(level.locator('option:checked')).toHaveText('Not set')
  await level.selectOption('6')
  await expect(level).toHaveValue('6')
  await level.selectOption({ label: 'Not set' })
  await expect(level.locator('option:checked')).toHaveText('Not set')
  await expect(page.getByRole('textbox', { name: 'What the example means, card 2' })).toHaveValue(cards[1][4])
  await page.getByTestId('editor-title').fill(title + ' today')
  await page.getByTestId('editor-save').click()
  await expect(page.getByTestId('set-details')).toContainText(title + ' today')
  await page.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  expect(fixtureSql(`SELECT hsk_level,content_status FROM flashcards WHERE id=${set.id}`).trim()).toBe(
    'NULL\tPUBLISHED',
  )

  await learner.goto('/student/practice/flashcards')
  const list = learner.getByRole('navigation', { name: 'Practice sets' })
  await list.getByRole('searchbox').fill(title)
  const group = list.locator('.practice-set-group')
  await expect(group).toContainText('More sets')
  const link = learner.getByTestId('set-' + set.id)
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'true')
  const face = learner.getByTestId('flashcard')
  for (const [word, pinyin, meaning, example, translation] of cards) {
    await expect(face).toContainText(word)
    await expect(face.locator('.practice-card-pinyin')).toHaveCount(pinyin ? 1 : 0)
    await learner.getByTestId('flip').click()
    await expect(face.locator('.practice-card-meaning')).toHaveText(meaning)
    const sentence = face.locator('.practice-card-example')
    if (example || translation) await expect(sentence).toHaveText(example || translation)
    else await expect(sentence).toHaveCount(0)
    await learner.getByTestId('rate-known').click()
  }
  await expect(learner.getByTestId('set-done')).toBeVisible()
  for (let hsk = 1; hsk <= 6; hsk++) {
    await row.click()
    await page.getByTestId('set-edit').click()
    await level.selectOption(String(hsk))
    await page.getByTestId('editor-save').click()
    const details = page.getByTestId('set-details')
    await expect(details).toContainText('HSK ' + hsk)
    await learner.reload()
    await expect(link).toContainText('Completed')
    await expect(group.filter({ has: link })).toContainText('HSK ' + hsk)
    if (hsk < 6) {
      await page.keyboard.press('Escape')
      await expect(details).toBeHidden()
    }
  }
  for (const [word] of cards) {
    await expect(face).toContainText(word)
    await learner.getByTestId('flip').click()
    await learner.getByTestId('rate-known').click()
  }
  await expect(learner.getByTestId('set-done')).toBeVisible()
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM practice_completions WHERE student_id=${owner} AND practice_type='FLASHCARDS' AND activity_id=${set.id} AND item_count=3 AND correct_count=3`,
    ).trim(),
  ).toBe('2')
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM points_transactions WHERE student_id=${owner} AND source_id=${set.id} AND reason LIKE 'At the fruit market%'`,
    ).trim(),
  ).toBe('1')
  await page.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
})

test('a receipt survives withdrawal of the whole catalogue, a failed refresh and restoration without a second award', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const account = await registerStudent(page, 'Set Collector', 'set-collector')
  await postponeSetup(page)
  const owner = studentId(account.email)
  const history = () =>
    fixtureSql(
      `SELECT COUNT(*),MAX(s.total_points) FROM student_profiles s JOIN practice_completions c ON s.id=c.student_id WHERE s.id=${owner} AND c.practice_type='FLASHCARDS' AND c.activity_id=1 AND correct_count=6`,
    ).trim()
  const peer = await page.context().newPage()
  await peer.goto('/student/account')
  const changeGoal = async (xp: number) => {
    const button = peer.getByTestId('account-goal-' + xp)
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await peer.getByTestId('account-save').click()
    await expect.poll(() => Number(fixtureSql('SELECT daily_goal_xp FROM student_profiles WHERE id=' + owner))).toBe(xp)
  }
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const inventory = () =>
    fixtureSql("SELECT id FROM flashcards WHERE lesson_id IS NULL AND content_status='PUBLISHED' ORDER BY id").trim()
  const before = inventory()
  const keys = before.split(/\s+/).map(Number)
  expect(keys.length).toBeGreaterThan(1)
  await admin.locator('#library-type').selectOption('FLASHCARDS')
  const switchSet = async (id: number, publish: boolean) => {
    const target = admin.locator(`tr[data-set-key="FLASHCARDS:${id}"]`)
    await expect(target).toContainText(publish ? 'Draft' : 'Published')
    await target.click()
    await admin.getByTestId(publish ? 'set-publish' : 'set-unpublish').click()
    await expect(target).toContainText(publish ? 'Published' : 'Draft')
    await admin.keyboard.press('Escape')
    await expect(admin.getByTestId('set-details')).toBeHidden()
  }
  await page.goto('/student/practice/flashcards')
  const original = page.getByTestId('set-1')
  await original.click()
  const finish = async () => {
    for (let index = 0; index < 6; index++) {
      await page.getByTestId('flip').click()
      await page.getByTestId('rate-known').click()
    }
  }
  await finish()
  const done = page.getByTestId('set-done')
  const next = page.getByTestId('next-set')
  const again = page.getByTestId('practise-again')
  await expect(done).toContainText('+10 XP')
  await expect(next).toBeVisible()
  await expect(original).toContainText('Completed')
  expect(history()).toBe('1\t10')
  const withdrawn: number[] = []
  try {
    const nextId = async () => {
      const href = await requiredAttribute(next, 'href')
      return Number(new URL(href, page.url()).searchParams.get('set'))
    }
    const suggested = await nextId()
    expect(keys).toContain(suggested)
    await switchSet(suggested, false)
    withdrawn.push(suggested)
    await changeGoal(30)
    await expect(page.getByTestId('set-' + suggested)).toHaveCount(0)
    await expect(again).toBeVisible()
    const replacement = await nextId()
    expect(keys.filter((id) => id !== 1 && id !== suggested)).toContain(replacement)
    for (const id of keys.filter((id) => id !== suggested)) {
      await switchSet(id, false)
      withdrawn.push(id)
    }
    expect(inventory()).toBe('')
    // Replay discovers the withdrawal before a catalogue change arrives from another tab.
    const sets = '/students/practice/flashcards/sets'
    expectedConsoleErrors.push(failedWith(404))
    const replay = waitForApi(page, 'GET', sets + '/1')
    await again.click()
    expect((await replay).status()).toBe(404)
    await expect(done).toContainText('+10 XP')
    await expect(done).toContainText('This practice set is unavailable')
    await expect(again).toHaveCount(0)
    await expect(original).toHaveCount(0)
    const refreshed = waitForApi(page, 'GET', sets)
    await changeGoal(20)
    await resultOf(refreshed)
    await expect(original).toHaveCount(0)
    await expect(done).toContainText('This practice set is unavailable')
    await expect(again).toHaveCount(0)
    await expect(next).toHaveCount(0)
    await resetNextRequest(page, '**' + sets)
    expectedConsoleErrors.push(CONNECTION_RESET)
    await changeGoal(30)
    const notice = page.locator('.practice-stage .data-notice')
    await expect(notice).toContainText('Result saved. The set list couldn’t refresh.')
    await expect(done).toContainText('+10 XP')
    expect(history()).toBe('1\t10')
    await expect(next).toHaveCount(0)
    const [alternative] = await Promise.all([
      page.context().waitForEvent('page', { timeout: 15_000 }),
      page.getByTestId('next-type').click({ modifiers: ['ControlOrMeta'] }),
    ])
    await expect(alternative).toHaveURL('/student/practice/listening')
    await expect(alternative.getByTestId('listening-player')).toBeVisible()
    await alternative.close()
  } finally {
    for (const id of withdrawn) await switchSet(id, true)
    await peer.close()
  }
  expect(inventory()).toBe(before)
  await page.locator('.practice-stage .data-notice').getByRole('button', { name: 'Try again' }).click()
  await expect(original).toContainText('Completed')
  await expect(done).toContainText('+10 XP')
  await expect(next).toBeVisible()
  await expect(again).toBeEnabled()
  await again.click()
  await finish()
  await expect(done).toContainText('You earned this set’s XP before.')
  expect(history()).toBe('2\t10')
  await next.click()
  await expect(page.getByTestId('flashcards-player')).toBeVisible()
  await expect(original).not.toHaveAttribute('aria-current', 'true')
})

test('archiving in another session protects unsaved class details through review, restore and public readback', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const path = '/admin/content/classes/5/details'
  const admin = E2E_ACCOUNTS.admin
  const peer = otherDevice.page
  await signIn(page, admin, path)
  await signIn(peer, admin, path)
  const form = page.locator('main textarea').first()
  const original = await form.inputValue()
  const local = 'Ask the price and make a purchase at a market.'
  await form.fill(local)
  await peer.getByTestId('archive-class').click()
  await peer.getByTestId('confirm-dialog-confirm').click()
  await expect(peer.getByTestId('restore-class')).toBeVisible()
  const state = () => fixtureSql('SELECT content_status,description FROM course_packages WHERE id=5').trim()
  const save = page.getByTestId('save-details')
  expectedConsoleErrors.push(CONFLICT)
  await save.click()
  await page.getByRole('button', { name: 'Review saved details' }).click()
  await expect(page.getByTestId('class-notice')).toContainText('your unsaved changes')
  await expect(form).toHaveValue(local)
  await expect(form).toBeDisabled()
  await expect(save).toHaveCount(0)
  expect(state()).toBe('ARCHIVED\t' + original)
  await page.getByTestId('topbar-account').click()
  await expect(page.getByTestId('confirm-dialog')).toContainText('Leave without saving?')
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page).toHaveURL(path)
  await expect(form).toHaveValue(local)
  await page.getByTestId('restore-class').click()
  await expect(form).toBeEnabled()
  await expect(form).toHaveValue(local)
  expect(state()).toBe('PUBLISHED\t' + original)
  await signOut(peer, admin)
  await peer.goto('/classes/5')
  await expect(peer.locator('.pub-class-about')).toHaveText(original)
  await saveAndWait(save)
  expect(state()).toBe('PUBLISHED\t' + local)
  await peer.reload()
  await expect(peer.locator('.pub-class-about')).toHaveText(local)
  await form.fill(original)
  await saveAndWait(save)
  await peer.reload()
  await expect(peer.locator('.pub-class-about')).toHaveText(original)
})

test('a placement bank shrinking below three skills gives no plan until staff publish and the learner retries', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(165_000)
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
  const spoken = await useLocalSpeech(learner, 'success')
  const owner = await registerStudent(learner, 'Placement Retrier', 'shrinking-bank')
  const id = studentId(owner.email)
  const plans = () => Number(fixtureSql('SELECT COUNT(*) FROM learning_plans WHERE student_id=' + id))
  const next = await reachLevelPicker(learner, 'STUDY')
  await learner.locator('[data-value="NOT_SURE"]').click()

  // Make a fresh bank in this group without deleting the seeded questions or changing their answer counts.
  const prior = fixtureSql("SELECT id FROM level_check_questions WHERE publish_status='PUBLISHED'").trim().split(/\s+/)
  if (!prior.every((value) => /^\d+$/.test(value))) throw new Error('Missing original bank')
  const last = Number(fixtureSql('SELECT MAX(id) FROM level_check_questions'))
  fixtureSql("UPDATE level_check_questions SET publish_status='DRAFT' WHERE id IN (" + prior.join(',') + ')')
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
    if (i === 1) {
      await learner.locator('.learn-listen-play').click()
      await expect.poll(() => spoken).toContain(item[4])
    }
    await learner.getByRole('list', { name: 'Answers' }).getByRole('button', { name: item[4], exact: true }).click()
    await learner.getByTestId('check').click()
    await expect(learner.getByTestId('check-bar')).toContainText('Nice!')
    await learner.getByTestId('continue').click()
  }
  try {
    await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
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
      await page.getByTestId('question-save').click()
      await expect(drawer).toBeHidden()
      await page.getByTestId('open-saved-question').click()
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
    await learner.reload()
    await expect(learner.getByTestId('home-next')).toBeVisible()
    expect(
      fixtureSql(
        'SELECT level_check_answered FROM learning_plans WHERE confirmed AND active AND student_id=' + id,
      ).trim(),
    ).toBe('8')
    expect(Number(fixtureSql('SELECT COUNT(*) FROM points_transactions WHERE student_id=' + id))).toBe(0)
    expect(
      fixtureSql(
        'SELECT COUNT(*),SUM(answered_count),SUM(correct_count) FROM level_check_questions WHERE id>' + last,
      ).trim(),
    ).toBe('8\t9\t9')
    await findQuestion(0)
    await row(0).click()
    await expect(drawer).toContainText('100%')
  } finally {
    fixtureSql("UPDATE level_check_questions SET publish_status='DRAFT' WHERE id>" + last)
    fixtureSql("UPDATE level_check_questions SET publish_status='PUBLISHED' WHERE id IN (" + prior.join(',') + ')')
  }
})
