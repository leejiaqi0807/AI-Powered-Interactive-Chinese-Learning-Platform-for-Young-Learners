import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Page } from '@playwright/test'
import type { AdminClassPage, LessonEditor } from '../src/types/adminClasses'
import type { AdminPracticeSetDetail, PracticeResult } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { changeUnits, publishedUnits, skipUntil } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  requireFixture,
  CONNECTION_RESET,
  expect,
  failedWith,
  observeAudit,
  registerStudent,
  resultOf,
  signIn,
  signOut,
  test,
} from './support'

test('publishing an edited six-choice placement item reaches a new learner through assessment, plan and first lesson', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  await useLocalSpeech(page, 'success')
  const admin = '/admin/content/learning-path'
  await signIn(page, E2E_ACCOUNTS.admin, admin)
  const unit = page.getByTestId('unit-detail')
  await page.getByTestId('open-unit-1').click()
  await unit.getByTestId('unit-unpublish').click()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/admin/learning-path/units/1/unpublish*', (route) => route.abort('connectionreset'), { times: 1 })
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(unit.getByRole('alert')).toBeVisible()
  expect(fixtureSql('SELECT publish_status FROM learn_units WHERE id=1').trim()).toBe('PUBLISHED')
  await unit.getByTestId('unit-unpublish').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(unit.getByTestId('unit-publish')).toBeVisible()
  expect(fixtureSql('SELECT publish_status FROM learn_units WHERE id=1').trim()).toBe('DRAFT')
  await unit.getByTestId('unit-publish').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(unit.getByTestId('unit-unpublish')).toBeVisible()
  await unit.locator('.overlay-footer').getByRole('button', { name: 'Close' }).click()
  expect(fixtureSql('SELECT publish_status FROM learn_units WHERE id=1').trim()).toBe('PUBLISHED')

  // The published entry item for an unsure beginner is the only medium HSK 1 vocabulary prompt.
  const id = Number(
    fixtureSql(
      "SELECT id FROM level_check_questions WHERE skill='VOCABULARY' AND mandarin_level='BEGINNER_1' AND difficulty='MEDIUM' AND publish_status='PUBLISHED'",
    ),
  )
  const answered = () => Number(fixtureSql(`SELECT answered_count FROM level_check_questions WHERE id=${id}`))
  const baseline = answered()
  const search = page.getByTestId('question-search')
  await search.fill('多少钱')
  const row = page.locator(`tr[data-question-id="${id}"]`)
  await row.getByRole('button', { name: /^Open/ }).click()
  const drawer = page.getByTestId('question-drawer')
  const prompt = (await page.getByTestId('question-prompt').inputValue()).startsWith('At a market')
    ? 'At a cafe, what does 多少钱？ mean?'
    : 'At a market, what does 多少钱？ mean?'
  await page.getByTestId('question-prompt').fill(prompt)
  const choices = drawer.getByRole('radio')
  await expect(choices.first()).toBeVisible()
  const remove = drawer.locator('[data-row-remove]')
  for (let index = await choices.count(); index > 2; index--) await remove.last().click()
  await expect(remove.first()).toBeDisabled()
  const add = drawer.getByRole('button', { name: 'Add answer' })
  for (let index = 2; index < 6; index++) await add.click()
  await expect(add).toBeDisabled()
  await expect(choices).toHaveCount(6)
  const answers = [
    'What is this?',
    'What time is it?',
    'Who are you?',
    'Where is the shop?',
    'How far is it?',
    'How much does it cost?',
  ]
  for (const [index, label] of answers.entries()) await page.getByTestId('answer-' + index).fill(label)
  await choices.last().check()
  await page.getByTestId('question-save').click()
  await expect(drawer).toBeHidden()
  await expect(row).toContainText(prompt)
  expect(fixtureSql(`SELECT COUNT(*), SUM(correct+0) FROM level_check_options WHERE question_id=${id}`).trim()).toBe(
    '6\t1',
  )
  // Changing filters leaves the saved question off the page. Writing another row locks both entry points.
  await search.clear()
  await page.getByTestId('question-status').selectOption({ label: 'Draft' })
  const other = page.getByTestId('question-row').first()
  await expect(other).toContainText('Draft')
  const otherId = Number(await other.getAttribute('data-question-id'))
  expect(otherId).toBeGreaterThan(0)
  const otherStatus = () => fixtureSql(`SELECT publish_status FROM level_check_questions WHERE id=${otherId}`).trim()
  const saved = page.getByTestId('open-saved-question')
  await expect(saved).toBeEnabled()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const url = '**/level-check-questions/' + otherId + '/publish*'
  await page.route(
    url,
    async (route) => {
      await pending
      await route.continue()
    },
    { times: 1 },
  )
  try {
    const sending = page.waitForRequest(url)
    await other.getByTestId('publish-question').click()
    await sending
    await expect(saved).toBeDisabled()
    await expect(page.getByTestId('new-question')).toBeDisabled()
    expect(otherStatus()).toBe('DRAFT')
  } finally {
    release()
  }
  const restored = page.locator(`tr[data-question-id="${otherId}"]`)
  await expect(restored).toHaveCount(0)
  expect(otherStatus()).toBe('PUBLISHED')
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(restored).toContainText('Draft')
  expect(otherStatus()).toBe('DRAFT')
  await expect(saved).toBeEnabled()
  await saved.click()
  await expect(page.getByTestId('question-prompt')).toHaveValue(prompt)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await signOut(page, E2E_ACCOUNTS.admin)

  const student = await registerStudent(page, 'Market Learner', 'market-level')
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="STUDY"]').click()
  await next.click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await page.locator('[data-value="NOT_SURE"]').click()
  await page.route('**/students/level-check/next', (route) => route.abort('connectionreset'), { times: 1 })
  await next.click()
  const again = page.getByRole('button', { name: 'Try again' })
  await expect(again).toBeVisible()
  expect(answered()).toBe(baseline)
  await again.click()
  await expect(page.getByText(prompt, { exact: true })).toBeVisible()
  const options = page.getByRole('list', { name: 'Answers' }).getByRole('button')
  await expect(options).toHaveCount(answers.length)
  for (const label of answers) await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'How much does it cost?', exact: true }).click()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-bar')).toContainText('Nice!')
  await page.getByTestId('continue').click()
  await skipUntil(page, page.getByTestId('level-check-done'))
  await next.click()
  await next.click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await page.getByRole('button', { name: 'Start my path' }).click()
  await expect(page).toHaveURL('/student/home')
  await expect.poll(answered).toBe(baseline + 1)
  const plan = fixtureSql(
    `SELECT COUNT(*),MAX(p.level_check_answered) FROM learning_plans p JOIN student_profiles s ON s.id=p.student_id JOIN users u ON u.id=s.user_id WHERE p.active AND p.confirmed AND u.email='${student.email}'`,
  )
    .trim()
    .split('\t')
  expect(Number(plan[0])).toBe(1)
  expect(Number(plan[1])).toBeGreaterThanOrEqual(3)
  await page.reload()
  await page.getByTestId('home-next').locator('a').first().click()
  await expect(page.getByTestId('skip')).toBeVisible()
  expect(answered()).toBe(baseline + 1)
})

test('a complete thirty-card set recovers failed preview and publication before a learner earns the award and is counted', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(185_000)
  const title = 'Counting to thirty ' + Date.now()
  const library = '/admin/content/practice'
  const student = await registerStudent(page, 'Counting Learner', 'counting')
  await page.goto('/student/practice/flashcards')
  await expect(page.getByTestId('flashcards-player')).toBeVisible()
  await expect(page.getByText(title)).toHaveCount(0)
  await signOut(page, student)
  await signIn(page, E2E_ACCOUNTS.admin, library)
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-title').fill(title)
  const add = page.getByRole('button', { name: 'Add card' })
  const cards = page.getByTestId('editor-item')
  const ones = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']
  const sounds = ['', 'yī', 'èr', 'sān', 'sì', 'wǔ', 'liù', 'qī', 'bā', 'jiǔ']
  const pairs = Array.from({ length: 30 }, (_, i) => {
    const n = i + 1
    const tens = Math.floor(n / 10)
    const word = (tens ? (tens > 1 ? ones[tens] : '') + '十' : '') + ones[n % 10]
    const pinyin = [tens > 1 ? sounds[tens] : '', tens ? 'shí' : '', sounds[n % 10]].filter(Boolean).join(' ')
    return [word, pinyin, 'Number ' + n] as const
  })
  for (const [index, tuple] of pairs.entries()) {
    if (index) await add.click()
    const inputs = cards.nth(index).getByRole('textbox')
    for (const [field, value] of tuple.entries()) await inputs.nth(field).fill(value)
  }
  await expect(cards).toHaveCount(30)
  await expect(add).toBeDisabled()
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/admin/practice-sets/flashcards'),
  )
  await page.getByTestId('editor-save').click()
  const set = await resultOf<AdminPracticeSetDetail>(created)
  expect(set.items).toHaveLength(30)
  expect(set.status).toBe('DRAFT')
  const details = page.getByTestId('set-details')
  await expect(page.getByTestId('set-editor')).toBeHidden()
  await page.reload()
  const search = page.getByTestId('library-search')
  await search.fill(title)
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await expect(row).toContainText('Draft')
  const path = '/admin/practice-sets/flashcards/' + set.id
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**' + path, (route) => route.abort('connectionreset'), { times: 1 })
  await row.getByRole('button').click()
  await details.getByRole('button', { name: 'Try again' }).click()
  await expect(details).toContainText(title)
  await page.route('**' + path + '/publish*', (route) => route.abort('connectionreset'), { times: 1 })
  const publish = page.getByTestId('set-publish')
  await publish.click()
  await expect(details.getByRole('alert')).toBeVisible()
  const state = () =>
    fixtureSql(
      `SELECT content_status,COUNT(*) FROM flashcards f JOIN flashcard_items i ON f.id=i.flashcard_id WHERE f.id=${set.id} GROUP BY content_status`,
    ).trim()
  expect(state()).toBe('DRAFT\t30')
  await publish.click()
  await expect(row).toContainText('Published')
  expect(state()).toBe('PUBLISHED\t30')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, student, '/student/practice/flashcards')
  await page.getByTestId('set-' + set.id).click()
  await expect(page.getByTestId('flashcards-player')).toBeVisible()
  const receipt = page.waitForResponse('**/practice/flashcards/sets/' + set.id + '/complete?*', { timeout: 95_000 })
  for (const [word, , meaning] of pairs) {
    await expect(page.getByTestId('flashcard')).toContainText(word)
    await page.getByTestId('flip').click()
    await expect(page.getByText(meaning, { exact: true })).toBeVisible()
    await page.getByTestId('rate-known').click()
  }
  const result = await resultOf<PracticeResult>(receipt)
  expect(result).toMatchObject({ correctCount: 30, allCorrect: true, xp: { xpEarned: set.xpReward } })
  await expect(page.getByTestId('set-done')).toContainText('+' + (set.xpReward + result.xp.bonusXp) + ' XP')
  await page.reload()
  await expect(page.getByTestId('set-' + set.id)).toContainText('Completed')
  expect(
    fixtureSql(
      `SELECT c.correct_count,c.item_count FROM practice_completions c JOIN student_profiles s ON c.student_id=s.id JOIN users u ON u.id=s.user_id WHERE u.email='${student.email}' AND c.activity_id=${set.id} AND c.practice_type='FLASHCARDS'`,
    ).trim(),
  ).toBe('30\t30')
  await signOut(page, student)
  await signIn(page, E2E_ACCOUNTS.admin, library)
  await search.fill(title)
  await row.click()
  await expect(details).toContainText('1 learner')
})

// Supply enough complete courses for the catalogue pager using the application publication rules.
async function growCatalogue(request: APIRequestContext) {
  const existing = () => Number(fixtureSql("SELECT COUNT(*) FROM course_packages WHERE content_status='PUBLISHED'"))
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin'
  const post = <T>(path: string, data?: object) => resultOf<T>(request.post(base + path, { headers, data }))
  const clip = { name: 'Playback.webm', mimeType: 'video/webm', buffer: await readFile('e2e/fixtures/Playback.webm') }
  const hello = { chinese: '你好', pinyin: 'nǐ hǎo', meaning: 'hello' }
  const goodbye = { chinese: '再见', pinyin: 'zàijiàn', meaning: 'goodbye' }
  const words = [
    ['你好', 'hello'],
    ['谢谢', 'thank you'],
    ['再见', 'goodbye'],
    ['早上好', 'good morning'],
    ['对不起', 'sorry'],
  ] as const
  for (let n = existing(); n < 13; n++) {
    const course = await post<AdminClassPage>('/classes', {
      title: 'Workshop on greetings ' + (n + 1),
      description: 'Morning conversation in Mandarin',
      categoryId: 1,
    })
    const path = '/classes/' + course.id
    for (const title of ['Meeting people', 'Saying goodbye']) {
      const created = await post<AdminClassPage>(path + '/units', { title })
      const unit = requireFixture(created.units.at(-1), 'workshop unit')
      for (const number of [1, 2]) {
        const name = title + ' ' + number
        const lesson = await post<LessonEditor>('/units/' + unit.id + '/lessons', { title: name })
        const route = '/lessons/' + lesson.lessonId
        await resultOf(
          request.put(base + route + '/content', { headers, data: { title: name, keyPhrases: [hello, goodbye] } }),
        )
        await resultOf(
          request.post(base + route + '/video', {
            headers,
            multipart: { title: 'Playback', file: clip, durationSeconds: 1 },
          }),
        )
        await post(route + '/activities', { type: 'FLASHCARDS', title: 'Review greetings', cards: [] })
        await post(route + '/activities', {
          type: 'TRACING',
          title: 'Trace 你',
          characters: [{ character: '你', pinyin: 'nǐ', meaning: 'you' }],
        })
        await post(route + '/activities', { type: 'MATCHING', title: 'Match the phrases', pairs: [hello, goodbye] })
        const result = await post<LessonEditor>(route + '/quizzes', { title: 'Greetings', hintsAllowed: false })
        const quiz = requireFixture(result.quiz, 'quiz')
        for (const [word, meaning] of words)
          await post(route + '/quizzes/' + quiz.id + '/questions', {
            questionText: 'Which word means ' + meaning + '?',
            questionType: 'MULTIPLE_CHOICE',
            points: 5,
            options: [
              { optionText: word, correctOption: true },
              { optionText: '晚上好', correctOption: false },
            ],
          })
        expect((await post<LessonEditor>(route + '/publish')).status).toBe('PUBLISHED')
      }
    }
    expect((await post<AdminClassPage>(path + '/publish')).status).toBe('PUBLISHED')
  }
  return existing()
}
async function lastCatalogueCard(page: Page, total: number) {
  const cards = page.locator('.class-catalogue-card-link')
  await expect(cards).toHaveCount(12)
  const first = await cards.allTextContents()
  const pager = page.locator('main .pagination-pages button')
  await expect(pager.first()).toBeDisabled()
  await pager.last().click()
  await expect(page).toHaveURL(/page=2/)
  await expect(cards).toHaveCount(total - 12)
  const second = await cards.allTextContents()
  expect(new Set([...first, ...second]).size).toBe(total)
  await expect(pager.last()).toBeDisabled()
  await page.reload()
  await expect(cards).toHaveText(second)
  await pager.first().click()
  await expect(cards).toHaveText(first)
  await pager.last().click()
  await expect(cards).toHaveText(second)
  return cards.last()
}
test('both catalogues keep twelve per page and resolve stale page links through enrolment on the final card', async ({
  page,
  request,
}) => {
  test.setTimeout(200_000)
  const total = await growCatalogue(request)
  await page.goto('/')
  await page.getByRole('main').getByRole('link', { name: 'Explore classes' }).click()
  const last = await lastCatalogueCard(page, total)
  const title = await last.innerText()
  await last.click()
  await expect(page.getByRole('main')).toContainText(title)
  await page.goBack()
  await expect(page).toHaveURL(/page=2/)
  await page.goto('/classes?page=9999')
  await expect(page).toHaveURL(/page=2$/)
  await expect(last).toHaveText(title)
  const student = await registerStudent(page, 'Catalogue Reader', 'large-catalogue')
  await page.goto('/student/classes/find')
  const chosen = await lastCatalogueCard(page, total)
  const selected = await chosen.innerText()
  await chosen.click()
  await expect(page.locator('h1')).toHaveText(selected)
  const id = Number(new URL(page.url()).pathname.split('/').at(-1))
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(page.getByRole('heading', { name: selected, exact: true })).toBeVisible()
  await page.locator(`main a[href="/student/classes/${id}"]`).click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('leave-class')).toBeVisible()
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM class_enrolments e JOIN student_profiles s ON e.student_id=s.id JOIN users u ON u.id=s.user_id WHERE u.email='${student.email}' AND e.course_package_id=${id}`,
    ).trim(),
  ).toBe('1')
  await page.goto('/student/classes')
  await expect(page.getByRole('main')).toContainText(selected)
})

// Build an existing inbox without sending mail or flooding registration/support channels.
function seedQueue(owner: number, admin: number, tag: string) {
  fixtureSql(`START TRANSACTION;
    SET @first=(SELECT next_number FROM support_request_numbers WHERE id=1 FOR UPDATE);
    INSERT INTO support_requests(created_at,updated_at,request_number,requester_user_id,requester_email,subject,requester_role,request_topic,request_status,waiting_since)
    WITH RECURSIVE ix AS (SELECT 1 AS n UNION ALL SELECT n+1 FROM ix WHERE n<23)
    SELECT NOW(6)-INTERVAL n SECOND,NOW(6)-INTERVAL n SECOND,@first+n-1,${owner},u.email,CONCAT('${tag} request ',n),'STUDENT','LEARNING','OPEN',NOW(6)-INTERVAL n SECOND FROM ix JOIN users u ON u.id=${owner};
    UPDATE support_request_numbers SET next_number=@first+23 WHERE id=1;
    INSERT INTO support_messages(created_at,updated_at,author_user_id,from_support,request_id,body)
    SELECT created_at,updated_at,requester_user_id,0,id,CONCAT('Please explain the word in ',subject) FROM support_requests WHERE request_number BETWEEN @first AND @first+22;
    INSERT INTO notifications(created_at,updated_at,user_id,target_type,target_id,target_path,title,message,notification_status,notification_type)
    SELECT r.created_at,r.updated_at,${admin},'SupportRequest',r.id,CONCAT('/admin/support?request=',r.id),'New support request',CONCAT(u.display_name,' sent #',r.request_number,' “',r.subject,'”. Reply within 2 working days.'),'UNREAD','SUPPORT_REQUEST'
    FROM support_requests r JOIN users u ON u.id=r.requester_user_id WHERE r.request_number BETWEEN @first AND @first+22;
    COMMIT;`)
}
test('a support case beyond the first page stays identifiable across the admin directory, queue, inbox and learner reply', async ({
  page,
}) => {
  test.setTimeout(140_000)
  const reader = await registerStudent(page, 'Queue Reader', 'queue-reader')
  await page.goto('/student/support')
  await expect(page.locator('#ticket-body')).toBeVisible()
  await signOut(page, reader)
  const user = (email: string) => Number(fixtureSql(`SELECT id FROM users WHERE email='${email}'`))
  const owner = user(reader.email)
  const admin = user(E2E_ACCOUNTS.admin.email)
  const tag = 'Paging' + Date.now()
  seedQueue(owner, admin, tag)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  const items = page.getByTestId('admin-support-item')
  const search = page.getByTestId('admin-support-search')
  const pager = page.locator('main .pagination-pages button')
  await search.fill(tag)
  await search.press('Enter')
  await expect(items).toHaveCount(20)
  await expect(items.first()).toContainText(tag)
  const originals = await items.allTextContents()
  await pager.last().click()
  await expect(items).toHaveCount(3)
  expect(new Set([...originals, ...(await items.allTextContents())]).size).toBe(23)
  await page.reload()
  await expect(search).toHaveValue(tag)
  await expect(items).toHaveCount(3)
  await items.last().click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(reader.email)
  const number = Number((await items.last().innerText()).match(/#(\d+)/)?.[1])
  expect(number).toBeGreaterThan(0)
  const target = Number(
    fixtureSql(`SELECT id FROM support_requests WHERE request_number=${number} AND requester_user_id=${owner}`),
  )
  expect(target).toBeGreaterThan(0)
  await expect(detail).toContainText('#' + number)

  await page.goto('/admin/users')
  const accounts = page.getByTestId('admin-users-row')
  await expect(accounts).toHaveCount(10)
  const first = await accounts.locator('.admin-cell-title').allTextContents()
  await pager.last().click()
  await expect(pager.first()).toBeEnabled()
  await expect(accounts.first()).toBeVisible()
  await expect
    .poll(async () => first.includes((await accounts.first().locator('.admin-cell-title').textContent()) ?? ''))
    .toBe(false)
  const name = await accounts.first().locator('strong').innerText()
  await accounts.first().getByRole('button').click()
  const card = page.getByTestId('admin-users-detail')
  await expect(card).toContainText(name)
  const filter = page.getByTestId('admin-users-search')
  await filter.fill(reader.email)
  await filter.press('Enter')
  await expect(accounts).toHaveCount(1)
  await expect(accounts).toContainText(reader.email)
  await accounts.first().click()
  await expect(card).toContainText(reader.email)

  await page.goto('/admin/notifications')
  const notes = page.getByTestId('notification-item')
  await expect(notes).toHaveCount(20)
  await pager.last().click()
  const note = notes.filter({ hasText: tag }).first()
  await expect(note).toBeVisible()
  const linked = Number((await note.innerText()).match(/#(\d+)/)?.[1])
  expect(linked).toBeGreaterThan(0)
  const id = Number(
    fixtureSql(`SELECT id FROM support_requests WHERE request_number=${linked} AND requester_user_id=${owner}`),
  )
  await note.getByTestId('notification-open').click()
  await expect(page).toHaveURL(
    (url) => url.pathname === '/admin/support' && url.searchParams.get('request') === String(id),
  )
  await expect(detail).toContainText('#' + linked)
  await expect(detail).toContainText(reader.email)
  const reply = 'The word on request ' + linked + ' means good morning.'
  await page.getByTestId('admin-support-reply').fill(reply)
  await page.getByTestId('admin-support-send').click()
  await expect(detail).toContainText(reply)
  await expect
    .poll(() => fixtureSql(`SELECT request_status FROM support_requests WHERE id=${id}`).trim())
    .toBe('ANSWERED')
  expect(
    fixtureSql(
      `SELECT COUNT(*) FROM support_requests WHERE requester_user_id=${owner} AND request_status='OPEN'`,
    ).trim(),
  ).toBe('22')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, reader, '/student/notifications')
  await notes
    .filter({ hasText: '#' + linked })
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL(
    (url) => url.pathname === '/student/support' && url.searchParams.get('request') === String(linked),
  )
  await expect(page.locator('.support-messages')).toContainText(reply)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  expect(fixtureSql(`SELECT request_status,closed_by FROM support_requests WHERE id=${id}`).trim()).toBe(
    'SOLVED\tREQUESTER',
  )
})

test('both desktop workspaces switch at the exact navigation and spacing boundaries and a keyboard learner can undo after four seconds', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  async function navigation() {
    const main = page.locator('.dashboard-main')
    const aside = page.locator('.sidebar-docked')
    const opener = page.getByRole('button', { name: 'Workspace navigation' })
    await expect(main).toBeVisible()
    for (const [width, side, gutter] of [
      [1201, 248, 32],
      [1200, 208, 24],
      [1024, 208, 24],
    ] as const) {
      await page.setViewportSize({ width, height: 800 })
      await expect(aside).toBeVisible()
      await expect(aside).toHaveCSS('width', side + 'px')
      await expect(main).toHaveCSS('padding-left', gutter + 'px')
      await expect(opener).toBeHidden()
    }
    await page.setViewportSize({ width: 1023, height: 800 })
    await expect(aside).toBeHidden()
    await expect(opener).toBeVisible()
    await opener.focus()
    await page.keyboard.press('Enter')
    const drawer = page.getByRole('dialog', { name: 'Workspace navigation' })
    const close = drawer.getByRole('button', { name: 'Close' })
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    const last = drawer.getByRole('link').last()
    await expect(last).toBeFocused()
    expect(
      await last.evaluate((node) => {
        const style = node.ownerDocument.defaultView!.getComputedStyle(node)
        return (
          node.matches(':focus-visible') &&
          ((style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none')
        )
      }),
    ).toBe(true)
    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    expect(
      await drawer.evaluate((node) =>
        parseFloat(node.ownerDocument.defaultView!.getComputedStyle(node).animationDuration),
      ),
    ).toBeLessThan(0.001)
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect(aside).toBeVisible()
    await expect(opener).toBeHidden()
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/dashboard')
  await navigation()
  await signOut(page, E2E_ACCOUNTS.admin)
  const learner = await registerStudent(page, 'Keyboard Reader', 'keys-reader')
  await page.goto('/student/classes/1')
  await navigation()
  const join = page.getByTestId('join-class')
  await join.focus()
  await page.keyboard.press('Enter')
  const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  const enrolled = () =>
    Number(
      fixtureSql(
        `SELECT COUNT(*) FROM class_enrolments e JOIN student_profiles s ON e.student_id=s.id JOIN users u ON u.id=s.user_id WHERE u.email='${learner.email}' AND e.course_package_id=1`,
      ),
    )
  expect(enrolled()).toBe(1)
  await page.mouse.move(1, 1)
  const shown = await page.evaluate(() => performance.now())
  await page.waitForFunction((start) => performance.now() - start >= 4050, shown)
  await expect(undo).toBeVisible()
  await undo.focus()
  await page.keyboard.press('Enter')
  await expect.poll(enrolled).toBe(0)
  await page.reload()
  await expect(page.locator('main a[href="/student/classes/1"]')).toHaveCount(0)
  await page.goto('/student/classes/1')
  await expect(join).toBeVisible()
})

test('temporary withdrawal of the entire path and practice library keeps the advanced plan and resumes the correct lesson', async ({
  page,
}) => {
  test.setTimeout(310_000)
  const student = await registerStudent(page, 'Advanced Learner', 'withdrawals')
  const owner = Number(
    fixtureSql(`SELECT s.id FROM student_profiles s JOIN users u ON s.user_id=u.id WHERE u.email='${student.email}'`),
  )
  const goal = () =>
    fixtureSql(
      `SELECT p.id,p.placed_level,p.path_start_level,s.total_points FROM learning_plans p JOIN student_profiles s ON s.id=p.student_id WHERE p.student_id=${owner} AND p.active AND p.confirmed`,
    ).trim()
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="EVERYDAY"]').click()
  await next.click()
  await page.locator('[data-value="SHORT_CHATS"]').click()
  await next.click()
  await page.getByTestId('date-none').click()
  await next.click()
  await page.locator('[data-value="INTERMEDIATE"]').click()
  await next.click()
  await page.locator('[data-value="LISTENING"]').click()
  await next.click()
  await expect(page.getByTestId('plan-result')).toBeVisible()
  await next.click()
  await next.click()
  const home = page.getByTestId('home-next')
  await expect(home).toContainText('Planning a team project')
  const original = goal()
  const route = await home.getByRole('link').first().getAttribute('href')
  expect(route).toMatch(/\/student\/learn\/lessons\/\d+/)
  await signOut(page, student)

  const path = '/admin/content/learning-path'
  const practice = '/admin/content/practice'
  const prior = publishedUnits()
  await signIn(page, E2E_ACCOUNTS.admin, path)
  await changeUnits(page, [12, 11], false)
  expect(publishedUnits()).toEqual(prior.filter((n) => n <= 10))
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, student, '/student/learn')
  await expect(page.getByTestId('optional-review').first()).toBeVisible()
  await expect(page.getByTestId('next-goal')).toContainText('The path is being prepared')
  await page.goto('/student/progress/plan')
  await expect(page.getByTestId('no-plan-lessons')).toBeVisible()
  expect(goal()).toBe(original)
  await signOut(page, student)
  await signIn(page, E2E_ACCOUNTS.admin, path)
  await changeUnits(page, publishedUnits().reverse(), false)
  expect(publishedUnits()).toEqual([])

  const rows = page.getByTestId('library-row')
  const details = page.getByTestId('set-details')
  const switched: string[] = []
  await page.goto(practice)
  const status = page.locator('#library-status')
  await status.selectOption('PUBLISHED')
  await expect(rows).toHaveCount(10)
  const swap = async (action: 'publish' | 'unpublish') => {
    const selected = rows.first()
    await expect(selected).toContainText(action === 'publish' ? 'Draft' : 'Published')
    const key = await selected.getAttribute('data-set-key')
    expect(key).toBeTruthy()
    const title = await selected.locator('td').first().innerText()
    await selected.click()
    await expect(details).toContainText(title)
    const reload = page.waitForResponse(
      (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/admin/practice-sets'),
    )
    await details.getByTestId('set-' + action).click()
    expect((await reload).status()).toBe(200)
    await expect(details).toBeHidden()
    await expect(page.locator(`[data-set-key="${key}"]`)).toHaveCount(0)
    return key!
  }
  while (await rows.count()) {
    expect(switched.length).toBeLessThan(100)
    switched.push(await swap('unpublish'))
  }
  expect(switched.length).toBeGreaterThanOrEqual(31)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, student, '/student/learn')
  await expect(page.getByText('The path is being prepared', { exact: true })).toBeVisible()
  await expect(page.getByTestId('next-goal')).toHaveCount(0)
  await page.goto('/student/home')
  await expect(home).toContainText('The path is being prepared')
  await home.getByRole('link', { name: 'Open Practice' }).click()
  await expect(page.getByText('No sets here yet', { exact: true })).toBeVisible()
  await page.goto('/student/progress')
  await expect(page.getByText('Skill progress will appear when activities are published.')).toBeVisible()
  expect(goal()).toBe(original)
  await signOut(page, student)

  await signIn(page, E2E_ACCOUNTS.admin, practice)
  await status.selectOption('DRAFT')
  await expect(rows).toHaveCount(10)
  const restored: string[] = []
  for (const key of switched.reverse()) {
    await expect(rows.first()).toHaveAttribute('data-set-key', key)
    restored.push(await swap('publish'))
  }
  expect(restored).toEqual(switched)
  await page.goto(path)
  await changeUnits(page, prior, true)
  expect(publishedUnits()).toEqual(prior)
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, student, '/student/practice/flashcards')
  await expect(page.getByTestId('flashcards-player')).toBeVisible()
  await page.goto('/student/progress')
  await expect(page.locator('.progress-skills-foot')).toBeVisible()
  await expect(page.getByText('Skill progress will appear when activities are published.')).toHaveCount(0)
  await page.goto('/student/home')
  await expect(home).toContainText('Planning a team project')
  expect(goal()).toBe(original)
  await expect(home.getByRole('link').first()).toHaveAttribute('href', route!)
  await home.getByRole('link').first().click()
  await expect(page.getByTestId('skip')).toBeVisible()
})

test('class withdrawal and joining in opposite orders reject late admission and retain the earlier member as read-only', async ({
  page,
  browser,
  expectedConsoleErrors,
}) => {
  const student = await registerStudent(page, 'Waiting Learner', 'join-archive')
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  const admin = await browser.newPage({ baseURL: new URL(page.url()).origin })
  await observeAudit(admin.context())
  const course = '/student/classes/2'
  const members = () =>
    fixtureSql(
      `SELECT COUNT(*) FROM class_enrolments e JOIN student_profiles s ON s.id=e.student_id JOIN users u ON u.id=s.user_id WHERE e.course_package_id=2 AND u.email='${student.email}'`,
    ).trim()
  const join = page.getByTestId('join-class')
  const archive = admin.getByTestId('archive-class')
  const restore = admin.getByTestId('restore-class')
  const confirm = admin.getByTestId('confirm-dialog-confirm')
  const entering = '**/students/classes/2/join*'
  const closing = '**/admin/classes/2/archive*'
  try {
    await page.goto(course)
    await expect(join).toBeEnabled()
    await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/classes/2')
    expect(members()).toBe('0')
    const gate = Promise.withResolvers<void>()
    let held = false
    await page.route(entering, async (route) => {
      if (!held) {
        held = true
        await gate.promise
      }
      await route.continue()
    })
    expectedConsoleErrors.push(failedWith(404))
    const refused = page.waitForResponse(entering)
    try {
      await Promise.all([page.waitForRequest(entering), join.click()])
      await expect(join).toBeDisabled()
      await archive.click()
      await confirm.click()
      await expect(restore).toBeVisible()
      expect(members()).toBe('0')
    } finally {
      gate.resolve()
    }
    expect((await refused).status()).toBe(404)
    await expect(join).toHaveCount(0)
    await expect(page.locator('main a[href="/student/classes"]').first()).toBeVisible()
    expect(members()).toBe('0')
    await restore.click()
    await expect(archive).toBeVisible()
    await page.reload()
    await expect(join).toBeEnabled()

    const pause = Promise.withResolvers<void>()
    await admin.route(closing, async (route) => {
      await pause.promise
      await route.continue()
    })
    const withdrawn = admin.waitForResponse(closing)
    try {
      await archive.click()
      await Promise.all([admin.waitForRequest(closing), confirm.click()])
      const joined = page.waitForResponse(entering)
      await join.click()
      expect((await joined).ok()).toBe(true)
      await expect(page).toHaveURL('/student/classes')
      expect(members()).toBe('1')
    } finally {
      pause.resolve()
    }
    expect((await withdrawn).ok()).toBe(true)
    await expect(restore).toBeVisible()
    await page.goto(course)
    await expect(page.getByTestId('class-archived')).toBeVisible()
    await expect(join).toHaveCount(0)
    const leave = page.getByTestId('leave-class')
    await expect(leave).toHaveCount(0)
    expect(members()).toBe('1')
    const attempts = () =>
      fixtureSql(
        `SELECT COUNT(a.id), MAX(s.total_points) FROM student_profiles s JOIN users u ON u.id=s.user_id LEFT JOIN quiz_attempts a ON a.student_id=s.id WHERE u.email='${student.email}'`,
      ).trim()
    await page.locator('a.student-class-lesson').first().click()
    const quiz = page.getByTestId('quiz-start')
    await expect(quiz).toBeDisabled()
    await expect(quiz).toHaveText('Start quiz')
    await expect(page.locator('.student-lesson-best-figure')).toHaveCount(0)
    await expect(page.locator('a.student-lesson-activity')).toHaveCount(0)
    expect(attempts()).toBe('0\t0')
    await restore.click()
    await expect(archive).toBeVisible()
    await page.reload()
    await expect(quiz).toHaveAttribute('href', /quiz/)
    await expect(page.locator('a.student-lesson-activity')).toHaveCount(3)
    expect(attempts()).toBe('0\t0')
    await page.goto(course)
    await leave.click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page).toHaveURL('/student/classes')
    expect(members()).toBe('0')
    await page.goto(course)
    await expect(join).toBeEnabled()
  } finally {
    await admin.close()
  }
})

test('withdrawal between the result and a replay preserves the receipt, next set and original award', async ({
  page,
  browser,
  expectedConsoleErrors,
}) => {
  const student = await registerStudent(page, 'Returning Learner', 'withdraw-replay')
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  const practice = '/student/practice/flashcards'
  await page.goto(practice)
  const original = page.getByTestId('set-1')
  await expect(original).toContainText('Campus Words')
  await original.click()
  const admin = await browser.newPage({ baseURL: new URL(page.url()).origin })
  await observeAudit(admin.context())
  const saved = () =>
    fixtureSql(
      `SELECT COUNT(c.id), MAX(c.correct_count), MAX(s.total_points) FROM student_profiles s JOIN users u ON u.id=s.user_id LEFT JOIN practice_completions c ON c.student_id=s.id WHERE u.email='${student.email}'`,
    ).trim()
  try {
    await signIn(admin, E2E_ACCOUNTS.admin, '/admin/content/practice')
    await admin.getByTestId('library-search').fill('Campus Words')
    const row = admin.getByTestId('library-row').filter({ hasText: 'Campus Words' })
    await expect(row).toHaveCount(1)
    await row.click()
    const receipt = page.waitForResponse('**/practice/flashcards/sets/1/complete?*')
    for (let index = 0; index < 6; index++) {
      await page.getByTestId('flip').click()
      await page.getByTestId('rate-known').click()
    }
    const result = await resultOf<PracticeResult>(receipt)
    expect(result).toMatchObject({ correctCount: 6, allCorrect: true, xp: { xpEarned: 10 } })
    const next = page.getByTestId('next-set')
    const again = page.getByTestId('practise-again')
    const done = page.getByTestId('set-done')
    await expect(done).toContainText('+10 XP')
    await expect(next).toHaveAttribute('href', practice + '?set=' + result.nextSet!.id)
    await expect(original).toContainText('Completed')
    expect(saved()).toBe('1\t6\t10')
    await admin.getByTestId('set-unpublish').click()
    await expect(row).toContainText('Draft')
    expectedConsoleErrors.push(failedWith(404))
    await again.click()
    await expect(done).toContainText('This practice set is unavailable')
    await expect(done).toContainText('+10 XP')
    await expect(again).toHaveCount(0)
    await expect(original).toHaveCount(0)
    await next.click()
    await expect(page).toHaveURL(practice + '?set=' + result.nextSet!.id)
    await expect(page.getByTestId('flashcards-player')).toBeVisible()
    expect(saved()).toBe('1\t6\t10')
    await row.click()
    await admin.getByTestId('set-publish').click()
    await expect(row).toContainText('Published')
    await page.reload()
    await expect(original).toContainText('Completed')
    await original.click()
    await expect(page.getByTestId('flashcards-player')).toBeVisible()
    expect(saved()).toBe('1\t6\t10')
  } finally {
    await admin.close()
  }
})

test('no classes, every class joined and another newly restored class show distinct catalogue outcomes', async ({
  page,
  browser,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const available = () =>
    fixtureSql("SELECT id FROM course_packages WHERE content_status='PUBLISHED' ORDER BY id").trim()
  const snapshot = available()
  const ids = snapshot.split(/\s+/).map(Number)
  expect(ids.length).toBeGreaterThan(1)
  await page.goto('/')
  const admin = await browser.newPage({ baseURL: new URL(page.url()).origin })
  await observeAudit(admin.context())
  const path = '/admin/content/classes/'
  const archive = admin.getByTestId('archive-class')
  const restore = admin.getByTestId('restore-class')
  async function reopen(id: number) {
    await admin.goto(path + id)
    await restore.click()
    await expect(archive).toBeVisible()
  }
  try {
    await signIn(admin, E2E_ACCOUNTS.admin, path + ids[0])
    for (const id of ids) {
      if (id !== ids[0]) await admin.goto(path + id)
      await archive.click()
      await admin.getByTestId('confirm-dialog-confirm').click()
      await expect(restore).toBeVisible()
    }
    expect(available()).toBe('')
    await page.getByRole('main').getByRole('link', { name: 'Explore classes' }).click()
    const panel = page.locator('main .state-panel')
    await expect(panel).toContainText('No classes yet')
    const student = await registerStudent(page, 'New Member', 'catalogue-empty')
    const find = '/student/classes/find'
    await page.route('**/api/v1/students/classes/catalogue/membership', (route) => route.abort('connectionreset'), {
      times: 1,
    })
    expectedConsoleErrors.push(CONNECTION_RESET)
    await page.goto(find)
    await panel.getByRole('button', { name: 'Try again' }).click()
    await expect(panel).toContainText('No classes yet')
    await expect(panel.getByRole('link')).toHaveCount(0)
    const first = ids[0]!
    await reopen(first)
    await page.reload()
    const link = (id: number) => page.locator(`main a[href="/student/classes/${id}"]`)
    await link(first).click()
    await page.getByTestId('join-class').click()
    await expect(page).toHaveURL('/student/classes')
    await page.goto(find)
    await expect(panel).toContainText('You have joined every class')
    await panel.locator('a[href="/student/classes"]').click()
    await expect(link(first)).toBeVisible()
    for (const id of ids.slice(1)) await reopen(id)
    expect(available()).toBe(snapshot)
    await page.goto(find)
    await expect(link(first)).toHaveCount(0)
    await expect(link(ids[1]!)).toBeVisible()
    await link(ids[1]!).click()
    await expect(page.getByTestId('join-class')).toBeEnabled()
    expect(
      fixtureSql(
        `SELECT e.course_package_id FROM class_enrolments e JOIN student_profiles s ON s.id=e.student_id JOIN users u ON u.id=s.user_id WHERE u.email='${student.email}'`,
      ).trim(),
    ).toBe(String(first))
  } finally {
    await admin.close()
  }
})
