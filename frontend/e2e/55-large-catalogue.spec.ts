import type { Locator, Page, Response } from '@playwright/test'

import type { AdminContentRow } from '../src/types/adminClasses'
import type { PageResponse } from '../src/types/api'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, readFixture, studentId } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  numberIn,
  postponeSetup,
  registerStudent,
  requireFixture,
  resetNextRequest,
  resultOf,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

// Dedicated demo stack. The eight live classes plus 92 workshops make exactly one API
// page. Restoring the archived class will then cross the boundary, 100 -> 101.
const workshopCount = 92
const batchSize = 4
const label = (n: number) => String(n).padStart(3, '0')
const workshopTitle = (n: number) => 'Character workshop ' + label(n)
const unitNames = ['First pair', 'Second pair'] as const
type Word = readonly [string, string, string]
const vocabulary: readonly Word[] = [
  ['东', 'dōng', 'east'],
  ['西', 'xī', 'west'],
  ['北', 'běi', 'north'],
  ['南', 'nán', 'south'],
  ['山', 'shān', 'mountain'],
  ['河', 'hé', 'river'],
  ['云', 'yún', 'cloud'],
  ['树', 'shù', 'tree'],
  ['红', 'hóng', 'red'],
  ['蓝', 'lán', 'blue'],
  ['白', 'bái', 'white'],
  ['黑', 'hēi', 'black'],
  ['茶', 'chá', 'tea'],
  ['水', 'shuǐ', 'water'],
  ['米', 'mǐ', 'rice'],
  ['鱼', 'yú', 'fish'],
]

function wordFor(workshop: number, lesson: number): Word {
  const offset = ((workshop - 1) % 4) * 4
  return requireFixture(vocabulary[offset + (lesson % 4)], 'workshop character')
}

const lessonTitle = (word: Word) => 'Reading ' + word[2]

async function content(page: Page) {
  await sidebar(page).getByRole('link', { name: 'Content' }).click()
  await expect(page.getByTestId('admin-classes-new')).toBeVisible()
}

function listRequest(page: Page, accepts: (query: URLSearchParams) => boolean) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith('/admin/classes') && accepts(url.searchParams)
  })
}

/** Search through the content UI before creating anything. A rerun can reopen a saved
 * draft or recheck an already published class on the same disposable stack. */
async function findWorkshop(page: Page, title: string) {
  await page.getByTestId('admin-classes-type').selectOption('CLASS')
  const search = page.locator('#admin-classes-search')
  const response = listRequest(page, (query) => query.get('keyword') === title && query.get('type') === 'CLASS')
  await search.fill(title)
  await search.press('Enter')
  const results = await resultOf<PageResponse<AdminContentRow>>(response)
  const rows = page.getByTestId('admin-classes-row')
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === title && url.searchParams.get('type') === 'CLASS')
  if (results.totalItems === 0) {
    await expect(page.getByTestId('admin-classes-clear')).toBeVisible()
    await expect(rows).toHaveCount(0)
    return false
  }
  expect(results.totalItems).toBe(1)
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('td').first()).toHaveText(title)
  await rows.getByRole('link').click()
  await expect(page.locator('h1')).toHaveText(title)
  return true
}

async function nameItem(page: Page, name: string) {
  const dialog = page.getByTestId('unit-dialog')
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(dialog).toBeHidden()
}

async function fillWord(row: Locator, word: Word) {
  for (const [index, value] of word.entries()) await row.locator('input').nth(index).fill(value)
}

async function prepareLesson(page: Page, word: Word, other: Word) {
  await expect(page.locator('#lesson-title')).toHaveValue(lessonTitle(word))
  const phrase = page.locator('.lesson-phrases [data-row-item]')
  if (!(await phrase.count())) {
    await page.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button').click()
    await fillWord(phrase, word)
    await page.getByTestId('save-draft').click()
    await expect(page.getByTestId('save-draft')).toBeDisabled()
  } else {
    await expect(phrase).toHaveCount(1)
    for (const [col, value] of word.entries()) await expect(phrase.locator('input').nth(col)).toHaveValue(value)
  }
  const file = page.locator('#lesson-video-file')
  await expect(file).toBeEnabled()
  const video = page.locator('.lesson-video-file')
  if (!(await video.count())) await file.setInputFiles('e2e/fixtures/Playback.webm')
  await expect(video).toContainText('Playback')

  await page.getByRole('link', { name: /^Activities/ }).click()
  const slots = page.getByTestId('activity-slot')
  await expect(slots).toHaveCount(3)
  const drawer = page.getByTestId('activity-drawer')
  for (const [position, name] of ['Review', 'Write', 'Match'].entries()) {
    const title = name + ' ' + word[2]
    const add = page.getByTestId('add-activity-' + (position + 1))
    if (await add.count()) {
      await add.click()
      await drawer.getByTestId('activity-title').fill(title)
      const rows = drawer.locator('[data-row-item]')
      if (position === 0) {
        await rows.first().locator('[data-row-remove]').click()
        await expect(drawer.getByTestId('no-cards')).toBeVisible()
      } else {
        await fillWord(rows.first(), word)
        if (position === 2) await fillWord(rows.last(), other)
      }
      await drawer.getByRole('button', { name: 'Save activity' }).click()
      await expect(drawer).toBeHidden()
    }
    await expect(slots.nth(position).locator('.row-list-title')).toHaveText(title)
  }

  await page.getByRole('link', { name: /^Quiz/ }).click()
  const rows = page.getByTestId('quiz-question')
  const first = page.getByTestId('add-first-question')
  await expect(first.or(rows.first())).toBeVisible()
  const saved = await rows.count()
  const [hanzi, pinyin, meaning] = word
  const [paired, reading, translation] = other
  const prompts = [
    [`${hanzi} means ${meaning}.`, true],
    [`${hanzi} is pronounced ${reading}.`, false],
    [`${paired} means ${meaning}.`, false],
    [`${pinyin} is the reading of ${hanzi}.`, true],
    [`${paired} means ${translation}.`, true],
  ] as const
  const editor = page.getByRole('dialog')
  for (const [index, [prompt, correct]] of prompts.entries()) {
    if (index >= saved) {
      await (index ? page.getByTestId('add-question') : first).click()
      await editor.locator('select').selectOption('TRUE_FALSE')
      await editor.locator('textarea[id$="-text"]').fill(prompt)
      await editor
        .getByRole('radio')
        .nth(correct ? 0 : 1)
        .check()
      await editor.getByTestId('question-save').click()
      await expect(rows).toHaveCount(index + 1)
    }
    await expect(rows.nth(index).locator('.row-list-title')).toHaveText(prompt)
  }
  await expect(rows).toHaveCount(5)
  await page.getByTestId('open-publish').click()
  await page.getByTestId('publish-confirm').click()
  await page.getByTestId('open-class').click()
}

async function checkWorkshop(page: Page, n: number) {
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await expect(page.locator('h1')).toHaveText(workshopTitle(n))
  const units = page.getByTestId('class-unit')
  await expect(units.locator('h3')).toHaveText([...unitNames])
  await expect(page.getByTestId('class-lesson')).toHaveCount(4)
  for (const index of [0, 1, 2, 3]) {
    const lesson = units
      .nth(Math.floor(index / 2))
      .getByTestId('class-lesson')
      .nth(index % 2)
    await expect(lesson.locator('.row-list-title')).toHaveText(lessonTitle(wordFor(n, index)))
    await expect(lesson).toContainText('Published')
  }
  const id = await numberIn(page.url(), /\/classes\/(\d+)/)
  const result = fixtureSql(`SELECT COUNT(DISTINCT m.id),COUNT(DISTINCT l.id),COUNT(DISTINCT v.uploaded_file_id),
    COUNT(DISTINCT p.id),COUNT(DISTINCT f.id),COUNT(DISTINCT t.id),COUNT(DISTINCT g.id),COUNT(DISTINCT q.id),COUNT(i.id)
    FROM course_packages c JOIN learning_modules m ON m.course_package_id=c.id JOIN lessons l ON l.module_id=m.id
    JOIN recorded_lesson_videos v ON v.lesson_id=l.id AND v.active JOIN lesson_key_phrases p ON p.lesson_id=l.id
    JOIN flashcards f ON f.lesson_id=l.id JOIN tracing_exercises t ON t.lesson_id=l.id JOIN matching_games g ON g.lesson_id=l.id
    JOIN quizzes q ON q.lesson_id=l.id JOIN quiz_questions i ON i.quiz_id=q.id
    WHERE c.id=${id} AND c.content_status='PUBLISHED' AND l.content_status='PUBLISHED' AND q.content_status='PUBLISHED'
    AND f.content_status='PUBLISHED' AND t.content_status='PUBLISHED' AND g.content_status='PUBLISHED'`)
  expect(result.trim(), workshopTitle(n)).toBe([2, 4, 4, 4, 4, 4, 4, 4, 20].join('\t'))
}

async function workshop(page: Page, n: number) {
  const title = workshopTitle(n)
  const existed = await findWorkshop(page, title)
  if (!existed) {
    await page.getByTestId('admin-classes-new').click()
    const form = page.getByTestId('new-class-dialog')
    await form.getByTestId('class-title').fill(title)
    await form.locator('textarea').fill('Read and write four characters with study group ' + label(n) + '.')
    await form.locator('select[id$="-theme"]').selectOption({ label: 'Personal interest' })
    await form.getByTestId('new-class-create').click()
    await expect(page.locator('h1')).toHaveText(title)
  }
  const publish = page.getByTestId('publish-class')
  await expect(publish.or(page.getByTestId('archive-class'))).toBeVisible()
  if (await publish.isVisible()) {
    const units = page.getByTestId('class-unit')
    for (const [index, unit] of unitNames.entries()) {
      if ((await units.count()) === index) {
        await page.getByTestId(index === 0 ? 'add-first-unit' : 'add-unit').click()
        await nameItem(page, unit)
      }
      await expect(units.nth(index).locator('h3')).toHaveText(unit)
    }
    for (const index of [0, 1, 2, 3]) {
      const word = wordFor(n, index)
      const title = lessonTitle(word)
      const unit = units.nth(Math.floor(index / 2))
      const rows = unit.getByTestId('class-lesson')
      const row = rows.nth(index % 2)
      if ((await rows.count()) === index % 2) {
        await unit.locator('.class-unit-add button').click()
        await nameItem(page, title)
      } else {
        await expect(row.locator('.row-list-title')).toHaveText(title)
        if ((await row.innerText()).includes('Published')) continue
        await expect(row).toContainText('Draft')
        await row.getByRole('link').click()
      }
      await test.step(workshopTitle(n) + ' / ' + title, () => prepareLesson(page, word, wordFor(n, index + 1)))
      await expect(row).toContainText('Published')
    }
    await publish.click()
    await page.getByTestId('publish-class-confirm').click()
    await expect(page.getByTestId('archive-class')).toBeVisible()
  }
  await page.reload()
  await checkWorkshop(page, n)
}

// Run in registration order, one login per batch. Tabs share the same administrator
// and never edit the same class. Close the extra tabs before signing out.
for (let start = 1; start <= workshopCount; start += batchSize) {
  const numbers = Array.from({ length: batchSize }, (_, i) => start + i)
  test(`workshops ${label(start)} to ${label(start + batchSize - 1)} are published with all four lessons`, async ({
    page,
  }) => {
    test.setTimeout(480_000)
    await signIn(page, E2E_ACCOUNTS.admin)
    await content(page)
    const tabs = [page]
    for (let i = 1; i < numbers.length; i++) {
      const tab = await page.context().newPage()
      await tab.goto(page.url())
      await expect(tab.getByTestId('admin-classes-new')).toBeVisible()
      tabs.push(tab)
    }
    const outcomes = await Promise.allSettled(
      tabs.map((tab, i) => {
        const n = requireFixture(numbers[i], 'workshop number')
        return test.step(workshopTitle(n), () => workshop(tab, n))
      }),
    )
    const failures: string[] = []
    for (const [i, outcome] of outcomes.entries()) {
      if (outcome.status === 'rejected') {
        const tab = requireFixture(tabs[i], 'failed workshop')
        failures.push(
          `${workshopTitle(requireFixture(numbers[i], 'failed number'))} at ${new URL(tab.url()).pathname}\n${String(outcome.reason)}`,
        )
      }
    }
    if (failures.length) throw new Error(failures.join('\n'))
    for (const tab of tabs.slice(1)) await tab.close()
    await signOut(page, E2E_ACCOUNTS.admin)
  })
}

type Course = { id: number; title: string }
type Audience = 'public' | 'student'

const foundations = 'Mandarin Foundations'
const titles = (rows: Course[]) => rows.map(({ title }) => title)
const cards = (page: Page) => page.locator('.class-catalogue-card-link')
const arrows = (page: Page) => page.locator('main .pagination-pages button')
const sections = (page: Page) => page.getByRole('navigation', { name: 'Classes sections' })
const themes = (page: Page) => page.getByRole('group', { name: 'Filter classes by theme' })
const retry = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Try again', exact: true })
const listPath = (audience: Audience) => (audience === 'public' ? '/classes' : '/student/classes/find')

/** Verify both the order and the complete set, including a tie on the created or updated timestamp. */
function published(count: number, order: 'catalogue' | 'admin' = 'catalogue') {
  const column = order === 'catalogue' ? 'created_at' : 'updated_at'
  const rows = readFixture<Course>(`SELECT HEX(JSON_OBJECT('id',id,'title',title)) FROM course_packages
      WHERE content_status='PUBLISHED' ORDER BY ${column} DESC,id DESC`)
  expect(rows).toHaveLength(count)
  expect(new Set(titles(rows)).size).toBe(count)
  return rows
}

async function checkRead(response: Response, expected: Course[], index: number, size: number) {
  const url = new URL(response.url())
  expect(url.searchParams.get('page')).toBe(String(index))
  expect(url.searchParams.get('size')).toBe(String(size))
  const result = await resultOf<PageResponse<Course>>(response)
  expect(result.page).toBe(index)
  expect(result.totalItems).toBe(expected.length)
  expect(result.totalPages).toBe(Math.ceil(expected.length / size))
  expect(result.items.map(({ id, title }) => ({ id, title }))).toEqual(expected.slice(index * size, (index + 1) * size))
}

async function archive(admin: Page) {
  await admin.getByTestId('archive-class').click()
  await admin.getByTestId('confirm-dialog-confirm').click()
  await expect(admin.getByTestId('restore-class')).toBeVisible()
}

async function restore(admin: Page) {
  await admin.getByTestId('restore-class').click()
  await expect(admin.getByTestId('archive-class')).toBeVisible()
}

async function checkAdminPages(admin: Page, count: number) {
  const expected = published(count, 'admin')
  const rows = admin.getByTestId('admin-classes-row')
  const pager = arrows(admin)
  const pages = Math.ceil(count / 10)
  await content(admin)
  await admin.getByTestId('admin-classes-type').selectOption('CLASS')
  const status = admin.getByTestId('admin-classes-status')
  for (let i = 0; i < pages; i++) {
    const pending = listRequest(
      admin,
      (query) =>
        query.get('type') === 'CLASS' && query.get('status') === 'PUBLISHED' && query.get('page') === String(i),
    )
    if (i === 0) await status.selectOption('PUBLISHED')
    else await pager.last().click()
    await checkRead(await pending, expected, i, 10)
    const group = expected.slice(i * 10, (i + 1) * 10)
    await expect(rows.locator('td:first-child')).toHaveText(titles(group))
    await expect(rows.locator('td:nth-child(4)')).toHaveText(group.map(() => 'Published'))
    if (i === 0) await expect(pager.first()).toBeDisabled()
  }
  await expect(pager.last()).toBeDisabled()
  await expect(admin).toHaveURL((url) => url.searchParams.get('page') === String(pages))
  const bookmark = admin.url()
  const last = requireFixture(expected.at(-1), 'final admin record')
  await rows.last().getByRole('link').click()
  await expect(admin.locator('h1')).toHaveText(last.title)
  expect(await numberIn(admin.url(), /\/classes\/(\d+)/)).toBe(last.id)
  await admin.goBack()
  const lastPage = titles(expected.slice((pages - 1) * 10))
  await expect(admin).toHaveURL(bookmark)
  await expect(rows.locator('td:first-child')).toHaveText(lastPage)
  await admin.reload()
  await expect(status).toHaveValue('PUBLISHED')
  await expect(admin.getByTestId('admin-classes-type')).toHaveValue('CLASS')
  await expect(rows.locator('td:first-child')).toHaveText(lastPage)
  await pager.first().click()
  await expect(rows.locator('td:first-child')).toHaveText(titles(expected.slice((pages - 2) * 10, (pages - 1) * 10)))
  await pager.last().click()
  await expect(rows.locator('td:first-child')).toHaveText(lastPage)
}

function isCatalogue(url: URL, audience: Audience) {
  return url.pathname.endsWith(audience === 'public' ? '/public/classes' : '/students/classes/catalogue')
}

function observePages(page: Page, audience: Audience) {
  const reads: Response[] = []
  const record = (response: Response) => {
    if (response.request().method() === 'GET' && isCatalogue(new URL(response.url()), audience)) reads.push(response)
  }
  page.on('response', record)
  return () => {
    page.off('response', record)
    return reads
  }
}

async function enter(page: Page, audience: Audience) {
  const name = audience === 'public' ? 'Explore classes' : 'Find classes'
  await page.getByRole('main').getByRole('link', { name, exact: true }).click()
}

async function matched(page: Page, count: number) {
  await expect(page.getByRole('heading', { name: count + ' classes matched', exact: true })).toBeVisible()
}

async function loadCatalogue(page: Page, audience: Audience, expected: Course[], open: () => Promise<unknown>) {
  const finish = observePages(page, audience)
  await open()
  await matched(page, expected.length)
  const reads = finish()
  expect(reads).toHaveLength(Math.ceil(expected.length / 100))
  for (const [index, response] of reads.entries()) await checkRead(response, expected, index, 100)
  if (audience === 'public')
    await expect(themes(page).getByRole('button', { name: 'All · ' + expected.length })).toBeVisible()
  else
    await expect(
      sections(page).getByRole('link', { name: 'Find classes ' + expected.length, exact: true }),
    ).toBeVisible()
}

// All user-facing pages, including both sides of the 100th item on page nine. Filtering
// and scrolling through a loaded catalogue should not fetch the server pages again.
async function readAll(page: Page, audience: Audience, expected: Course[], theme?: string) {
  const finish = observePages(page, audience)
  const pager = arrows(page)
  const names: string[] = []
  await matched(page, expected.length)
  await expect(pager.first()).toBeDisabled()
  for (let start = 0; start < expected.length; start += 12) {
    if (start) await pager.last().click()
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === listPath(audience) &&
        url.searchParams.get('theme') === (theme ?? null) &&
        url.searchParams.get('page') === (start ? String(start / 12 + 1) : null),
    )
    await expect(cards(page)).toHaveText(titles(expected.slice(start, start + 12)))
    names.push(...(await cards(page).allTextContents()))
  }
  expect(names).toEqual(titles(expected))
  expect(new Set(names).size).toBe(expected.length)
  await expect(pager.last()).toBeDisabled()
  expect(finish()).toHaveLength(0)
}

async function expectRetry(page: Page) {
  await expect(page.getByRole('heading', { name: 'Classes could not be loaded' })).toBeVisible()
  await expect(retry(page)).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await expect(themes(page)).toHaveCount(0)
  await expect(arrows(page)).toHaveCount(0)
}

async function loseSecondPage(page: Page, audience: Audience, expected: Course[], expectedErrors: RegExp[]) {
  let interrupted = false
  expectedErrors.push(CONNECTION_RESET)
  await resetNextRequest(
    page,
    (url) => isCatalogue(url, audience) && url.searchParams.get('page') === '1',
    () => {
      interrupted = true
    },
  )
  const finish = observePages(page, audience)
  await enter(page, audience)
  await expectRetry(page)
  expect(interrupted).toBe(true)
  const before = finish()
  expect(before).toHaveLength(1)
  await checkRead(requireFixture(before[0], 'first server page'), expected, 0, 100)
  await loadCatalogue(page, audience, expected, () => retry(page).click())
}

async function openLast(page: Page, audience: Audience, expected: Course[]) {
  const path = listPath(audience)
  const last = requireFixture(expected.at(-1), 'last live class')
  const ninth = titles(expected.slice(96))
  await expect(page).toHaveURL(path + '?page=9')
  await expect(cards(page)).toHaveText(ninth)
  await cards(page).last().click()
  await expect(page.locator('h1')).toHaveText(last.title)
  expect(await numberIn(page.url(), /\/classes\/(\d+)/)).toBe(last.id)
  if (audience === 'student') {
    await expect(page.getByTestId('class-preview-facts')).toContainText('join to open the lessons')
    await expect(page.locator('.student-class-locked').first()).toBeVisible()
    await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  } else {
    await page.goBack()
  }
  await expect(page).toHaveURL(path + '?page=9')
  await expect(cards(page)).toHaveText(ninth)
  await loadCatalogue(page, audience, expected, () => page.reload())
  await expect(cards(page)).toHaveText(ninth)
  await arrows(page).first().click()
  await expect(cards(page)).toHaveText(titles(expected.slice(84, 96)))
  await arrows(page).last().click()
  await expect(cards(page)).toHaveText(ninth)
  await page.goto(path + '?page=9999')
  await expect(page).toHaveURL(path + '?page=9')
  await expect(cards(page)).toHaveText(ninth)
  return last
}

test('catalogue boundary | administrator and visitor see every class at 100 and 101, including a retry after page two fails', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(180_000)
  const admin = otherDevice.page
  await signIn(admin, E2E_ACCOUNTS.admin)
  await content(admin)
  expect(await findWorkshop(admin, foundations)).toBe(true)
  const bookmark = admin.url()
  // Returning to an existing disposable run can start at 101. Use the UI to reinstate the first boundary.
  if (await admin.getByTestId('archive-class').isVisible()) await archive(admin)
  await expect(admin.getByTestId('restore-class')).toBeVisible()
  const hundred = published(100)
  const work = Array.from({ length: workshopCount }, (_, i) => workshopTitle(i + 1))
  expect(titles(hundred.slice(0, workshopCount)).sort()).toEqual(work)
  await checkAdminPages(admin, 100)
  await page.goto('/')
  await loadCatalogue(page, 'public', hundred, () => enter(page, 'public'))
  await readAll(page, 'public', hundred)
  await expect(themes(page).getByRole('button', { name: 'Daily life · 1' })).toBeVisible()
  await openLast(page, 'public', hundred)
  await admin.goto(bookmark)
  await expect(admin.locator('h1')).toHaveText(foundations)
  await restore(admin)
  const all = published(101)
  expect(all.slice(0, 100)).toEqual(hundred)
  expect(all.at(-1)?.title).toBe(foundations)
  await checkAdminPages(admin, 101)
  await page.goto('/')
  await loseSecondPage(page, 'public', all, expectedConsoleErrors)
  await readAll(page, 'public', all)
  await openLast(page, 'public', all)

  const chips = themes(page)
  await chips.getByRole('button', { name: 'Daily life · 2' }).click()
  await matched(page, 2)
  await expect(cards(page)).toHaveText(['Everyday Conversations', foundations])
  await expect(arrows(page)).toHaveCount(0)
  await chips.getByRole('button', { name: 'Personal interest · 93' }).click()
  const personal = all.filter(({ title }) => work.includes(title) || title === 'Chinese Through Film')
  await readAll(page, 'public', personal, 'Personal interest')
  await cards(page).last().click()
  await expect(page.locator('h1')).toHaveText('Chinese Through Film')
  await page.getByRole('main').getByRole('link', { name: 'Classes', exact: true }).click()
  await expect(cards(page)).toHaveText(titles(personal.slice(84)))
  await expect(chips.getByRole('button', { name: 'Personal interest · 93' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('catalogue-see-all').click()
  await expect(page).toHaveURL('/classes')
  await expect(cards(page)).toHaveText(titles(all.slice(0, 12)))
  await expect(chips.getByRole('button', { name: 'All · 101' })).toBeFocused()
  await signOut(admin, E2E_ACCOUNTS.admin)
})

async function newReader(page: Page, label: string) {
  const learner = await registerStudent(page, 'Catalogue Reader', label)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await expect(sections(page).getByRole('link', { name: 'Find classes 101' })).toBeVisible()
  return learner
}

test('catalogue boundary | learner joins the last class, finds the other 100 and returns it to Find classes by leaving', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const all = published(101)
  const learner = await newReader(page, 'last-reader')
  const student = studentId(learner.email)
  const membership = () =>
    fixtureSql(`SELECT course_package_id FROM class_enrolments WHERE student_id=${student}`).trim()
  expect(membership()).toBe('')
  await loseSecondPage(page, 'student', all, expectedConsoleErrors)
  await readAll(page, 'student', all)
  const last = await openLast(page, 'student', all)
  expect(last.title).toBe(foundations)
  const bookmark = page.url()
  const chosen = page.getByRole('link', { name: 'View class ' + last.title, exact: true })
  const open = page.getByRole('link', { name: 'Open class: ' + last.title, exact: true })
  await chosen.click()
  await expect(page.locator('.student-class-locked')).toHaveCount(5)
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(open).toBeVisible()
  expect(membership()).toBe(String(last.id))
  await open.click()
  await expect(page.getByTestId('leave-class')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('continue-class')).toBeVisible()
  await expect(page.locator('.student-class-locked')).toHaveCount(0)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  const others = all.slice(0, 100)
  const tabs = sections(page)
  await expect(tabs.getByRole('link', { name: 'My classes 1', exact: true })).toBeVisible()
  await loadCatalogue(page, 'student', others, () => tabs.getByRole('link', { name: 'Find classes 100' }).click())
  await readAll(page, 'student', others)
  await expect(themes(page).getByRole('button', { name: 'Daily life · 1' })).toBeVisible()
  await page.goto(bookmark)
  await expect(cards(page)).toHaveText(titles(others.slice(96)))
  await expect(chosen).toHaveCount(0)
  await tabs.getByRole('link', { name: 'My classes 1', exact: true }).click()
  await open.click()
  await page.getByTestId('leave-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL('/student/classes')
  await expect(tabs.getByRole('link', { name: 'Find classes 101' })).toBeVisible()
  await expect(open).toHaveCount(0)
  expect(membership()).toBe('')
  await loadCatalogue(page, 'student', all, () => enter(page, 'student'))
  await themes(page).getByRole('button', { name: 'Daily life · 2' }).click()
  await expect(cards(page)).toHaveText(['Everyday Conversations', foundations])
  await chosen.click()
  await expect(page.getByTestId('join-class')).toBeEnabled()
  await signOut(page, learner)
  await signIn(page, learner, new URL(bookmark).pathname + new URL(bookmark).search)
  await expect(cards(page)).toHaveText(titles(all.slice(96)))
  await expect(chosen).toBeVisible()
  expect(membership()).toBe('')
})

// Delay a request before the server receives it. Neither endpoint nor response is
// changed. The administrator uses a separate device, so no cross-tab refresh can
// disguise what the catalogue does when two of its own reads disagree.
async function delayBetweenReads(page: Page, audience: Audience, sequence: number[]) {
  const gates = sequence.map((index) => ({ index, release: Promise.withResolvers<void>() }))
  const intercepted: number[] = []
  let request = 0
  await page.route(
    (url) => isCatalogue(url, audience),
    async (route) => {
      const current = request++
      const gate = gates[current - 1] // the first read at offset zero always goes through
      if (gate) {
        intercepted.push(Number(new URL(route.request().url()).searchParams.get('page')))
        await gate.release.promise
      }
      await route.continue()
    },
  )
  return {
    async during(index: number, change: () => Promise<void>) {
      const gate = requireFixture(gates[index], 'held catalogue request')
      await expect.poll(() => intercepted[index], { message: 'waiting for server page ' + gate.index }).toBe(gate.index)
      await change()
      gate.release.resolve()
    },
    finish() {
      for (const gate of gates) gate.release.resolve()
    },
  }
}

for (const audience of ['public', 'student'] as const) {
  const repeated = audience === 'student'
  const outcome = repeated
    ? 'offers a manual retry after two conflicting reads'
    : 'restarts the full read after one archive'
  test(`catalogue overlap | ${audience} ${outcome}`, async ({ page, otherDevice }) => {
    test.setTimeout(150_000)
    const all = published(101)
    const admin = otherDevice.page
    const title = workshopTitle(1)
    expect(titles(all.slice(0, 100))).toContain(title)
    expect(all.at(-1)?.title).toBe(foundations)
    const remaining = all.filter((course) => course.title !== title)
    await signIn(admin, E2E_ACCOUNTS.admin)
    await content(admin)
    expect(await findWorkshop(admin, title)).toBe(true)
    if (audience === 'public') await page.goto('/')
    else await newReader(page, 'catalogue-race')
    const finish = observePages(page, audience)
    // Page 1 (offset 100) now sees only 100 classes. The last live class moved to
    // offset 99. Combining these two reads would hide that class and show the archived one.
    const delayed = await delayBetweenReads(page, audience, repeated ? [1, 0, 1] : [1])
    const withdraw = async () => {
      await archive(admin)
      expect(published(100)).toEqual(remaining)
    }
    try {
      await enter(page, audience)
      await delayed.during(0, withdraw)
      if (repeated) {
        // Restore before the automatic restart, then withdraw again right before its
        // second page. Neither inconsistent result can be shown as a complete list.
        await delayed.during(1, async () => {
          await restore(admin)
          expect(published(101)).toEqual(all)
        })
        await delayed.during(2, withdraw)
        await expectRetry(page)
      } else {
        await matched(page, 100)
      }
      const reads = finish()
      expect(reads).toHaveLength(repeated ? 4 : 3)
      await checkRead(requireFixture(reads[0], 'original page zero'), all, 0, 100)
      await checkRead(requireFixture(reads[1], 'first page after archive'), remaining, 1, 100)
      await checkRead(requireFixture(reads[2], 'automatic restart'), repeated ? all : remaining, 0, 100)
      if (repeated) {
        await checkRead(requireFixture(reads[3], 'second page after another archive'), remaining, 1, 100)
        await loadCatalogue(page, audience, remaining, () => retry(page).click())
      }
      await expect(themes(page).getByRole('button', { name: 'Personal interest · 92' })).toBeVisible()
      await readAll(page, audience, remaining)
      await expect(cards(page).last()).toHaveText(foundations)
      await loadCatalogue(page, audience, remaining, () => page.reload())
      await expect(cards(page)).toHaveText(titles(remaining.slice(96)))
    } finally {
      delayed.finish()
      if (await admin.getByTestId('restore-class').isVisible()) await restore(admin)
    }
    expect(published(101)).toEqual(all)
    await loadCatalogue(page, audience, all, () => page.reload())
    await expect(cards(page)).toHaveText(titles(all.slice(96)))
    await themes(page).getByRole('button', { name: 'Personal interest · 93' }).click()
    await readAll(
      page,
      audience,
      all.filter(({ title }) => title.startsWith('Character workshop ') || title === 'Chinese Through Film'),
      'Personal interest',
    )
    await signOut(admin, E2E_ACCOUNTS.admin)
  })
}

// One extra, later-created workshop lets a restored class push the old 100th item
// onto server page one, either with or without a change in the total count.
async function prepareNewest(admin: Page) {
  const n = workshopCount + 1
  const firstList = admin.url()
  const exists = await findWorkshop(admin, workshopTitle(n))
  if (!exists || (await admin.getByTestId('publish-class').isVisible())) {
    await admin.goto(firstList)
    await workshop(admin, n)
  }
  if (await admin.getByTestId('archive-class').isVisible()) await archive(admin)
  await expect(admin.getByTestId('restore-class')).toBeVisible()
  return n
}

for (const audience of ['public', 'student'] as const) {
  const exchange = audience === 'student'
  const outcome = exchange
    ? 'restarts even when the count is unchanged and a class overlaps'
    : 'sees a restored class at 102'
  test(`catalogue growth | ${audience} ${outcome}`, async ({ page, otherDevice }) => {
    test.setTimeout(240_000)
    const admin = otherDevice.page
    await signIn(admin, E2E_ACCOUNTS.admin)
    await content(admin)
    const firstList = admin.url()
    const n = await prepareNewest(admin)
    const oldest = exchange ? await admin.context().newPage() : null
    if (oldest) {
      await oldest.goto(firstList)
      expect(await findWorkshop(oldest, foundations)).toBe(true)
      if (await oldest.getByTestId('restore-class').isVisible()) await restore(oldest)
      await expect(oldest.getByTestId('archive-class')).toBeVisible()
    }
    const before = published(101)
    expect(titles(before)).not.toContain(workshopTitle(n))
    expect(before.at(-1)?.title).toBe(foundations)
    if (audience === 'public') await page.goto('/')
    else await newReader(page, 'catalogue-swap')
    const finish = observePages(page, audience)
    const delayed = await delayBetweenReads(page, audience, [1])
    try {
      await enter(page, audience)
      await delayed.during(0, async () => {
        await restore(admin)
        if (oldest) await archive(oldest)
      })
      const current = published(exchange ? 101 : 102)
      expect(current[0]?.title).toBe(workshopTitle(n))
      expect(current.slice(1)).toEqual(exchange ? before.slice(0, 100) : before)
      expect(current[100]).toEqual(before[99])
      await matched(page, current.length)
      const reads = finish()
      expect(reads).toHaveLength(4)
      await checkRead(requireFixture(reads[0], 'first page before restoration'), before, 0, 100)
      await checkRead(requireFixture(reads[1], 'overlapping second page'), current, 1, 100)
      await checkRead(requireFixture(reads[2], 'new first page'), current, 0, 100)
      await checkRead(requireFixture(reads[3], 'new second page'), current, 1, 100)
      await checkWorkshop(admin, n)
      const chips = themes(page)
      await expect(chips.getByRole('button', { name: 'Personal interest · 94' })).toBeVisible()
      await expect(chips.getByRole('button', { name: exchange ? 'Daily life · 1' : 'Daily life · 2' })).toBeVisible()
      await readAll(page, audience, current)
      await openLast(page, audience, current)
    } finally {
      delayed.finish()
      if (oldest) {
        if (await oldest.getByTestId('restore-class').isVisible()) await restore(oldest)
        await oldest.close()
      }
      if (await admin.getByTestId('archive-class').isVisible()) await archive(admin)
    }
    expect(published(101)).toEqual(before)
    await loadCatalogue(page, audience, before, () => page.reload())
    await expect(cards(page)).toHaveText(titles(before.slice(96)))
    await themes(page).getByRole('button', { name: 'Daily life · 2' }).click()
    await expect(cards(page)).toHaveText(['Everyday Conversations', foundations])
    await signOut(admin, E2E_ACCOUNTS.admin)
  })
}
