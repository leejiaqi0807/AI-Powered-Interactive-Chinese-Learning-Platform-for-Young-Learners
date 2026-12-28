import { copyFileSync, openSync, closeSync, ftruncateSync, statSync, writeSync } from 'node:fs'
import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  requireFixture,
  resetNextRequest,
  saveAndWait,
  signIn,
  signOut,
  test,
} from './support'

const videoLimit = 200 * 1024 * 1024

// Extend a valid, silent one-second test pattern with a standard MP4 free-space box.
// The large files exist only inside this test's disposable output directory.
function makeRecording(file: string, bytes: number) {
  copyFileSync('e2e/fixtures/Clock.mp4', file)
  const used = statSync(file).size
  const descriptor = openSync(file, 'r+')
  try {
    const box = Buffer.alloc(8)
    box.writeUInt32BE(bytes - used)
    box.write('free', 4, 'ascii')
    writeSync(descriptor, box, 0, 8, used)
    ftruncateSync(descriptor, bytes)
  } finally {
    closeSync(descriptor)
  }
}

function routeId(page: Page) {
  const id = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(id).toBeGreaterThan(0)
  return id
}

test('a full draft enforces class and lesson limits, previews a MOV and the largest MP4, then deletes only its own records', async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  const beyond = info.outputPath('Oversized.mp4')
  const limit = info.outputPath('ExactLimit.mp4')
  makeRecording(beyond, videoLimit + 1)
  makeRecording(limit, videoLimit)
  const name = 'Practice numbers '.padEnd(200, '数')
  const description = 'A lesson for each day. '.repeat(100).slice(0, 2000)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(name + 'x')
  await expect(form.getByTestId('class-title')).toHaveValue(name)
  await form.locator('textarea').fill(description + 'x')
  await expect(form.locator('textarea')).toHaveValue(description)
  const best = form.locator('select[id$="-best-after"]')
  const max = (await best.locator('option').count()) - 1
  expect(max).toBeGreaterThanOrEqual(8)
  await best.selectOption({ index: max })
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(name)
  const id = routeId(page)
  expect(
    fixtureSql(
      `SELECT CHAR_LENGTH(title),CHAR_LENGTH(description),best_after_unit FROM course_packages WHERE id=${id}`,
    ).trim(),
  ).toBe('200\t2000\t' + max)
  const dialog = page.getByTestId('unit-dialog')
  await page.getByTestId('add-first-unit').click()
  await dialog.getByRole('textbox').fill('Counting'.padEnd(201, '数'))
  await dialog.getByTestId('unit-dialog-confirm').click()
  await page.locator('.class-unit-add button').click()
  const title = 'Calendar'.padEnd(200, '日')
  await dialog.getByRole('textbox').fill(title + 'X')
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue(title)
  const lesson = routeId(page)
  const editor = new URL(page.url()).pathname
  const preview = page.locator('main a[href="' + editor + '/preview"]').last()
  const materials = page.locator('main a[href="' + editor + '"]').last()
  const input = page.locator('#lesson-video-file')
  await input.setInputFiles('e2e/fixtures/Playback.webm')
  const attachment = page.locator('.lesson-video-file')
  await expect(attachment).toContainText('Playback')
  await preview.click()
  await expect(page.locator('.lesson-video')).toContainText('Playback')
  await expect(page.locator('.key-phrase-chinese')).toHaveCount(0)
  await materials.click()
  await attachment.getByRole('button').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(attachment).toHaveCount(0)
  const add = page.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button')
  const rows = page.locator('.lesson-phrases [data-row-item]')
  for (let day = 1; day <= 30; day++) {
    await add.click()
    const fields = rows.last().locator('input')
    await fields.nth(0).fill(day + '号')
    await fields.nth(1).fill(day + ' hào')
    await fields.nth(2).fill('Day ' + day)
  }
  await expect(rows).toHaveCount(30)
  await expect(add).toHaveCount(0)
  await saveAndWait(page.getByTestId('save-draft'))
  await page.reload()
  await expect(rows).toHaveCount(30)
  await expect(rows.last().locator('input').nth(1)).toHaveValue('30 hào')
  expect(Number(fixtureSql(`SELECT COUNT(*) FROM lesson_key_phrases WHERE lesson_id=${lesson}`))).toBe(30)

  await preview.click()
  await expect(page.locator('.key-phrase-chinese')).toHaveCount(30)
  await expect(page.locator('.lesson-video')).toHaveCount(0)
  await materials.click()
  const failed = page.locator('#lesson-video-error')
  let calls = 0
  const endpoint = `/api/v1/admin/lessons/${lesson}/video`
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === endpoint) calls++
  })
  await input.setInputFiles({ name: 'Empty.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(0) })
  await expect(failed).toBeVisible()
  await input.setInputFiles(beyond)
  await expect(failed).toContainText('200 MB')
  expect(calls).toBe(0)
  for (const [file, mime, bytes] of [
    ['e2e/fixtures/Clock.mov', 'video/quicktime', statSync('e2e/fixtures/Clock.mov').size],
    [limit, 'video/mp4', videoLimit],
  ] as const) {
    const uploaded = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === endpoint,
      { timeout: 45_000 },
    )
    await input.setInputFiles(file)
    expect((await uploaded).status()).toBe(200)
    await expect(page.locator('.lesson-video-file')).toContainText(file === limit ? 'ExactLimit' : 'Clock')
    await expect(failed).toHaveCount(0)
    expect(
      fixtureSql(
        `SELECT f.content_type,f.file_size FROM uploaded_files f JOIN recorded_lesson_videos v ON f.id=v.uploaded_file_id WHERE v.lesson_id=${lesson} AND v.active`,
      ).trim(),
    ).toBe(mime + '\t' + bytes)
    await page
      .locator('main a[href="' + editor + '/preview"]')
      .first()
      .click()
    await expect(page.locator('.lesson-preview-title')).toHaveText(title)
    const clip = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/stream'), { timeout: 35_000 })
    await page.getByTestId('video-play').click()
    expect((await clip).headers()['content-type']).toContain(mime)
    await expect
      .poll(
        () => page.locator('.lesson-video video').evaluateAll((nodes) => nodes.some((node) => node.ended === true)),
        { timeout: 30_000 },
      )
      .toBe(true)
    await page.getByTestId('video-close').click()
    await page
      .locator('main a[href="' + editor + '"]')
      .last()
      .click()
    await expect(input).toBeEnabled()
  }
  expect(calls).toBe(2)
  await fillActivityLimits(page, lesson)
  await materials.click()
  await expect(page.getByTestId('open-publish')).toBeDisabled()
  await page.getByTestId('archive-lesson').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-lesson')).toBeVisible()
  const quizTab = page.locator('main a[href="' + editor + '/quiz"]').last()
  await quizTab.click()
  await expect(page.locator('#lesson-quiz-title')).toBeAttached()
  await expect(page.getByTestId('add-first-question')).toHaveCount(0)
  await page.getByTestId('restore-lesson').click()
  await expect(page.getByTestId('archive-lesson')).toBeVisible()
  await expect(page.getByTestId('add-first-question')).toBeEnabled()
  await materials.click()
  await expect(rows).toHaveCount(30)
  await page.getByRole('link', { name, exact: true }).click()
  await page.getByTestId('delete-class').click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.locator('h1')).toHaveText(name)
  await page.getByTestId('delete-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL(/\/admin\/content(?:\?|$)/)
  expect(
    fixtureSql(`SELECT (SELECT COUNT(*) FROM course_packages WHERE id=${id}),
    (SELECT COUNT(*) FROM learning_modules WHERE course_package_id=${id}),
    (SELECT COUNT(*) FROM lessons WHERE id=${lesson}),
    (SELECT COUNT(*) FROM recorded_lesson_videos WHERE lesson_id=${lesson}),
    (SELECT COUNT(*) FROM lesson_key_phrases WHERE lesson_id=${lesson}),
    (SELECT COUNT(*) FROM uploaded_files WHERE file_name IN ('ExactLimit.mp4','Clock.mov'))`).trim(),
  ).toBe('0\t0\t0\t0\t0\t0')
  expect(activityCounts(lesson)).toBe('0\t0\t0')
})

test('a failed reorder keeps the class intact and taking down every lesson except the last keeps enrolment open', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(140_000)
  const course = '/admin/content/classes/8'
  const route = (id: number) => course + '/lessons/' + id
  const publishedLessonIds = () =>
    fixtureSql(
      `SELECT l.id FROM lessons l JOIN learning_modules m ON m.id=l.module_id WHERE m.course_package_id=8 AND l.content_status='PUBLISHED' ORDER BY m.sort_order,l.unit_position`,
    )
      .trim()
      .split(/\s+/)
      .map(Number)
  const lessons = publishedLessonIds()
  expect(lessons).toHaveLength(4)
  const first = requireFixture(lessons[0], 'first lesson')
  const second = requireFixture(lessons[1], 'second lesson')
  await signIn(page, E2E_ACCOUNTS.admin, course)
  const top = page.getByTestId('class-lesson').first()
  const up = (id: number) => page.getByTestId('move-earlier-' + id)
  const edit = (id: number) => top.getByTestId('edit-lesson-' + id)
  await expect(edit(first)).toBeVisible()
  expectedConsoleErrors.push(CONNECTION_RESET, CONFLICT)
  await resetNextRequest(page, /\/lessons\/\d+\/move-earlier(?:\?|$)/)
  await up(second).click()
  await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 30_000 })
  await expect(edit(first)).toBeVisible()
  await up(second).click()
  await expect(edit(second)).toBeVisible()
  await page.reload()
  await expect(edit(second)).toBeVisible()
  await up(first).click()
  await expect(edit(first)).toBeVisible()

  const withdraw = lessons.slice(1)
  for (const id of withdraw) {
    await page.goto(route(id))
    await page.getByTestId('archive-lesson').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('restore-lesson')).toBeVisible()
  }
  await page.goto(route(first))
  await page.getByTestId('archive-lesson').click()
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/lessons/' + first + '/archive'))
  await page.getByTestId('confirm-dialog-confirm').click()
  expect((await refused).status()).toBe(409)
  await expect(page.getByTestId('confirm-dialog').getByRole('alert')).toContainText(/at least one published lesson/i)
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('archive-lesson')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await page.goto('/classes')
  const card = page.locator('.class-catalogue-card').filter({ hasText: 'Serving Customers' })
  await expect(card).toContainText('1 lesson')
  await signIn(page, E2E_ACCOUNTS.admin, course)
  for (const id of withdraw) {
    await page.goto(route(id))
    await page.getByTestId('restore-lesson').click()
    await expect(page.getByTestId('archive-lesson')).toBeVisible()
  }
  await signOut(page, E2E_ACCOUNTS.admin)
  await page.goto('/classes')
  await expect(card).toContainText('4 lessons')
  expect(publishedLessonIds()).toEqual(lessons)
})

test('a new class survives a failed editor download, reopens once and is removed from the catalogue after deletion', async ({
  page,
  expectedConsoleErrors,
}) => {
  const name = 'Greeting class ' + Date.now()
  const entries = () => fixtureSql(`SELECT COUNT(*) FROM course_packages WHERE title='${name}'`).trim()
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  expect(entries()).toBe('0')
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(name)
  expectedConsoleErrors.push(CONNECTION_RESET)
  // A failed module preload may be retried immediately. Keep the editor offline until the administrator can retry.
  const editor = '**/assets/AdminClassPage-*.js'
  let writes = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/admin/classes')) writes++
  })
  await page.route(editor, (route) => route.abort('connectionreset'))
  await form.getByTestId('new-class-create').click()
  await expect(form).toBeHidden()
  const retry = page.getByRole('button', { name: 'Try again', exact: true })
  await expect(retry).toBeVisible()
  await page.unroute(editor)
  expect(entries()).toBe('1')
  const row = page.getByTestId('admin-classes-row').filter({ hasText: name })
  await expect(row).toContainText('Draft')
  await retry.click()
  await expect(page.locator('h1')).toHaveText(name)
  const id = routeId(page)
  expect(writes).toBe(1)
  expect(fixtureSql(`SELECT id FROM course_packages WHERE title='${name}'`).trim()).toBe(String(id))
  await page.reload()
  await expect(page.locator('h1')).toHaveText(name)
  await page.getByTestId('delete-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL(/\/admin\/content(?:\?|$)/)
  await expect(page.getByTestId('admin-classes-row').first()).toBeVisible()
  await expect(row).toHaveCount(0)
  expect(entries()).toBe('0')
})

test('a submitted quiz keeps its live hint rule through a failed copy, overlapping writes, draft recovery and discard', async ({
  page,
  expectedConsoleErrors,
}) => {
  const origin = '/admin/content/classes/1/lessons/1/quiz'
  const setting = (id: number) =>
    fixtureSql(
      `SELECT l.content_status,q.hints_allowed+0 FROM lessons l JOIN quizzes q ON q.lesson_id=l.id WHERE l.id=${id}`,
    ).trim()
  const copies = () => Number(fixtureSql('SELECT COUNT(*) FROM lessons WHERE revision_of_lesson_id IS NULL'))
  const count = copies()
  const copy = page.getByTestId('copy-lesson')
  const hints = page.getByTestId('quiz-hints')
  const retry = page.getByTestId('retry-save')
  await signIn(page, E2E_ACCOUNTS.admin, origin)
  await expect(copy).toBeVisible()
  await expect(hints).toBeChecked()
  expect(setting(1)).toBe('PUBLISHED\t1')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, '**/admin/lessons/1/copy*')
  await copy.click()
  await expect(retry).toBeEnabled()
  expect(copies()).toBe(count)
  const write = /\/admin\/lessons\/1\/quizzes\/1(?:\?.*)?$/
  const held = Promise.withResolvers<void>()
  await page.route(
    write,
    async (route) => {
      await held.promise
      await route.continue()
    },
    { times: 1 },
  )
  const updated = page.waitForResponse(write)
  try {
    await hints.click()
    await expect(hints).toBeDisabled()
    await expect(copy).toBeDisabled()
    await expect(retry).toBeDisabled()
    expect(setting(1)).toBe('PUBLISHED\t1')
    expect(copies()).toBe(count)
  } finally {
    held.resolve()
  }
  expect((await updated).ok()).toBe(true)
  await expect(hints).not.toBeChecked()
  await expect(copy).toBeEnabled()
  expect(setting(1)).toBe('PUBLISHED\t1')
  await page.reload()
  await expect(hints).toBeEnabled()
  await expect(hints).not.toBeChecked()
  await copy.click()
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/quiz') && url.pathname !== origin)
  const newId = Number(new URL(page.url()).pathname.split('/').at(-2))
  await expect(page.getByTestId('quiz-question')).toHaveCount(5)
  await expect(hints).not.toBeChecked()
  expect(setting(newId)).toBe('DRAFT\t0')
  expect(copies()).toBe(count + 1)
  await page.goto(origin)
  await page.getByTestId('discard-changes').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(hints).toBeChecked()
  await expect(page.getByTestId('discard-changes')).toHaveCount(0)
  expect(setting(1)).toBe('PUBLISHED\t1')
  expect(setting(newId)).toBe('DRAFT\t0')
  const course = '/admin/content/classes/1'
  await page.goto(course)
  await page.getByTestId('archive-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('restore-class')).toBeVisible()
  await page.goto(origin)
  await expect(page.getByTestId('read-only-reason')).toBeVisible()
  await expect(page.getByTestId('quiz-question')).toHaveCount(5)
  await expect(copy).toHaveCount(0)
  await expect(hints).toBeDisabled()
  await expect(hints).toBeChecked()
  expect(copies()).toBe(count + 1)
  await page.goto(course)
  await page.getByTestId('restore-class').click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await page.goto(origin)
  await expect(copy).toBeEnabled()
  await expect(hints).toBeEnabled()
  expect(setting(1)).toBe('PUBLISHED\t1')
  expect(setting(newId)).toBe('DRAFT\t0')
})

function activityCounts(lesson: number) {
  return fixtureSql(`SELECT
    (SELECT COUNT(*) FROM flashcard_items i JOIN flashcards f ON f.id=i.flashcard_id WHERE f.lesson_id=${lesson}),
    (SELECT COALESCE(SUM(CHAR_LENGTH(target_character)),0) FROM tracing_exercises WHERE lesson_id=${lesson}),
    (SELECT COUNT(*) FROM matching_game_items i JOIN matching_games g ON g.id=i.matching_game_id WHERE g.lesson_id=${lesson})`).trim()
}

async function fillActivityLimits(page: Page, lesson: number) {
  await page.getByRole('link', { name: /^Activities/ }).click()
  const drawer = page.getByTestId('activity-drawer')
  const characters = '一二三四五六七八'
  const pinyin = 'yī èr sān sì wǔ liù qī bā'.split(' ')
  const rows = drawer.locator('[data-row-item]')
  for (const [position, maximum] of [20, 8, 12].entries()) {
    await page.getByTestId('add-activity-' + (position + 1)).click()
    await drawer.getByTestId('activity-title').fill('Dates ' + maximum)
    const more = drawer.locator('.lesson-rows-head button')
    for (let i = 0; i < maximum; i++) {
      if (i >= (position === 2 ? 2 : 1)) await more.click()
      const fields = rows.nth(i).locator('input')
      await fields.nth(0).fill(position === 1 ? characters[i]! : i + 1 + '号')
      await fields.nth(1).fill(position === 1 ? pinyin[i]! : i + 1 + ' hào')
      await fields.nth(2).fill(position === 1 ? String(i + 1) : 'Day ' + (i + 1))
    }
    await expect(rows).toHaveCount(maximum)
    await expect(more).toHaveCount(0)
    await drawer.getByRole('button', { name: 'Save activity' }).click()
    await expect(drawer).toBeHidden()
    await page.reload()
    await page.getByTestId('activity-slot').nth(position).getByRole('button').click()
    await expect(rows).toHaveCount(maximum)
    await expect(more).toHaveCount(0)
    await expect(rows.last().locator('input').first()).toHaveValue(position === 1 ? '八' : maximum + '号')
    await drawer.getByRole('button', { name: 'Cancel' }).click()
    await expect(drawer).toBeHidden()
  }
  expect(activityCounts(lesson)).toBe('20\t8\t12')
}

test('class search folds case but preserves pinyin tones and literal percent and underscore after reload', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  const tag = 'Tone' + Date.now()
  const titles = ['sā%_', 'sa%_', 'sá%_', 'sāXY', 'sā%Z'].map((part) => tag + part)
  const stored = () => fixtureSql("SELECT COUNT(*) FROM course_packages WHERE title LIKE '" + tag + "%'").trim()
  expect(stored()).toBe('0')
  for (const title of titles) {
    await page.getByTestId('admin-classes-new').click()
    const form = page.getByTestId('new-class-dialog')
    await form.getByTestId('class-title').fill(title)
    await form.getByTestId('new-class-create').click()
    await expect(page.locator('h1')).toHaveText(title)
    const id = routeId(page)
    const hex = fixtureSql('SELECT HEX(title) FROM course_packages WHERE id=' + id).trim()
    expect(hex).toBe(Buffer.from(title).toString('hex').toUpperCase())
    await page.goto('/admin/content')
  }
  expect(stored()).toBe(String(titles.length))
  const search = page.locator('#admin-classes-search')
  const rows = page.getByTestId('admin-classes-row')
  for (const title of titles) {
    const keyword = title.toUpperCase()
    const query = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname.endsWith('/admin/classes') && url.searchParams.get('keyword') === keyword
    })
    await search.fill(keyword)
    const response = await query
    expect(response.ok()).toBe(true)
    expect(await response.json()).toMatchObject({ data: { totalItems: 1, items: [{ title }] } })
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(title)
    await expect(page).toHaveURL((url) => url.searchParams.get('q') === keyword)
    await page.reload()
    await expect(search).toHaveValue(keyword)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(title)
    await rows.getByRole('link', { name: 'Open ' + title, exact: true }).click()
    await expect(page.locator('h1')).toHaveText(title)
    await page.getByTestId('delete-class').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page).toHaveURL(/\/admin\/content(?:\?|$)/)
    await search.fill(keyword)
    await expect(page.getByRole('heading', { name: 'No classes or lessons match “' + keyword + '”' })).toBeVisible()
  }
  expect(stored()).toBe('0')
})
