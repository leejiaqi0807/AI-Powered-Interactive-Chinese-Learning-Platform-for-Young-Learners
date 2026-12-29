import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId } from './localDatabase'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  numberIn,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

async function openClass(admin: Page, title: string) {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).getByRole('link', { name: 'Content' }).click()
  await admin.getByTestId('admin-classes-type').selectOption('CLASS')
  await admin.getByTestId('admin-classes-status').selectOption('PUBLISHED')
  const search = admin.locator('#admin-classes-search')
  await search.fill(title)
  await search.press('Enter')
  const rows = admin.getByTestId('admin-classes-row')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('td').first()).toHaveText(title)
  await rows.getByRole('link').click()
  await expect(admin.locator('h1')).toHaveText(title)
  return numberIn(admin.url(), /\/classes\/(\d+)/)
}

async function registerReader(page: Page, label: string) {
  const learner = await registerStudent(page, 'Class Reader', label)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await expect(page).toHaveURL('/student/classes/find')
  return learner
}

const explore = (page: Page) => page.getByRole('main').getByRole('link', { name: 'Explore classes', exact: true })
const films = 'Chinese Through Film'
const interest = 'Personal interest'
const filmCard = (page: Page) => page.locator('.class-catalogue-card').filter({ hasText: films })
const filters = (page: Page) => page.getByRole('group', { name: 'Filter classes by theme' })
const interestChip = (page: Page) => filters(page).getByRole('button', { name: interest + ' · 1', exact: true })

async function selectFilm(page: Page) {
  await interestChip(page).click()
  await expect(interestChip(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.class-catalogue-card-link')).toHaveText([films])
  await expect(filmCard(page).locator('.class-catalogue-card-tags .tag')).toHaveText(interest)
  await expect(page).toHaveURL((url) => url.searchParams.get('theme') === interest)
  return new URL(page.url())
}

async function checkUnfiltered(page: Page, path: string, names: string[]) {
  await expect(page).toHaveURL(path)
  await expect(page.locator('.class-catalogue-card-link')).toHaveText(names)
  await expect(filters(page).getByRole('button', { name: /^All\b/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(filters(page).getByRole('button', { name: /^Personal interest/ })).toHaveCount(0)
  await expect(filmCard(page).locator('.class-catalogue-card-tags .tag')).toHaveCount(0)
  await expect(filmCard(page)).toContainText('6 lessons')
}

test('removing the only use of a theme clears old visitor and learner filters without losing the six lessons', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(120_000)
  const admin = otherDevice.page
  const id = await openClass(admin, films)
  await admin.getByRole('link', { name: 'Details', exact: true }).click()
  const theme = admin.locator('select[id$="-theme"]')
  const selected = theme.locator('option:checked')
  await expect(selected).toHaveText(interest)
  const original = await theme.inputValue()
  expect(Number(original)).toBeGreaterThan(0)
  const change = async (name: string, value: string) => {
    await theme.selectOption({ label: name })
    const save = admin.getByTestId('save-details')
    const updated = admin.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/admin/classes/' + id),
    )
    await save.click()
    expect((await updated).status()).toBe(200)
    await expect(save).toBeDisabled()
    await admin.reload()
    await expect(selected).toHaveText(name)
    expect(fixtureSql(`SELECT category_id,content_status FROM course_packages WHERE id=${id}`).trim()).toBe(
      [value, 'PUBLISHED'].join('\t'),
    )
  }

  await page.goto('/')
  await explore(page).click()
  const links = page.locator('.class-catalogue-card-link')
  await expect(links).toHaveCount(8)
  const names = await links.allTextContents()
  const publicFilter = await selectFilm(page)
  await filmCard(page).getByRole('link').click()
  const facts = page.getByTestId('pub-class-facts')
  const preview = page.locator('.pub-class-lesson .row-list-title')
  await expect(facts).toContainText(interest)
  await expect(preview).toHaveCount(6)
  const schedule = await preview.allTextContents()
  expect(new Set(schedule).size).toBe(6)

  const reader = await registerReader(page, 'no-topic')
  await expect(links).toHaveText(names)
  const personalFilter = await selectFilm(page)
  const studentLink = page.getByRole('link', { name: 'View class ' + films, exact: true })
  await studentLink.click()
  const heading = page.locator('.class-page-header .page-title-copy')
  const locked = page.locator('.student-class-locked .row-list-title')
  await expect(heading).toContainText(interest)
  await expect(locked).toHaveText(schedule)
  await page.getByRole('main').getByRole('link', { name: 'Find classes', exact: true }).click()
  await expect(page).toHaveURL(personalFilter.href)

  try {
    await change('Not set', 'NULL')
    await page.reload()
    await checkUnfiltered(page, '/student/classes/find', names)
    await studentLink.click()
    await expect(heading.locator('h1')).toHaveText(films)
    await expect(heading.locator('p')).toHaveCount(0)
    await expect(locked).toHaveText(schedule)
    await expect(page.getByTestId('join-class')).toBeEnabled()
    await signOut(page, reader)

    await page.goto(publicFilter.href)
    await checkUnfiltered(page, '/classes', names)
    await expect(filmCard(page).locator('.class-catalogue-card-tags')).toHaveCount(0)
    await filmCard(page).getByRole('link').click()
    await expect(preview).toHaveText(schedule)
    await expect(facts).not.toContainText(interest)
  } finally {
    if ((await selected.innerText()) === 'Not set') await change(interest, original)
  }

  await page.reload()
  await expect(facts).toContainText(interest)
  await expect(preview).toHaveText(schedule)
  await page.getByRole('main').getByRole('link', { name: 'Classes', exact: true }).click()
  expect((await selectFilm(page)).href).toBe(publicFilter.href)
  await signIn(page, reader, personalFilter.pathname + personalFilter.search)
  await expect(interestChip(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(links).toHaveText([films])
  await expect(filmCard(page).locator('.class-catalogue-card-tags .tag')).toHaveText(interest)
  await studentLink.click()
  await expect(heading).toContainText(interest)
  await expect(locked).toHaveText(schedule)
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + films, exact: true }).click()
  await expect(page.locator('a.student-class-lesson .row-list-title')).toHaveText(schedule)
  expect(
    fixtureSql(`SELECT course_package_id FROM class_enrolments WHERE student_id=${studentId(reader.email)}`).trim(),
  ).toBe(String(id))
})

const course = 'Serving Customers'
const firstUnit = ['Greeting Customers', 'Giving Prices']
const secondUnit = ['Simple Questions', 'Thanking Customers']
const units = (page: Page) => page.locator('.student-class-unit')
const active = (page: Page) => page.locator('a.student-class-lesson .row-list-title')
const backToClass = (page: Page) =>
  page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: course })

async function enrol(page: Page, label: string, lessons: string[]) {
  const learner = await registerReader(page, label)
  await page.getByRole('link', { name: 'View class ' + course, exact: true }).click()
  await expect(page.locator('.student-class-locked .row-list-title')).toHaveText(lessons)
  await page.getByTestId('join-class').click()
  await page.getByRole('link', { name: 'Open class: ' + course, exact: true }).click()
  await expect(active(page)).toHaveText(lessons)
  return learner
}

async function submitQuiz(page: Page, answers: RegExp[], resume = false) {
  for (const [i, answer] of answers.entries()) {
    await expect(page.getByTestId('quiz-position')).toHaveText('Question ' + (i + 1) + ' of 5')
    const choice = page.getByRole('radio', { name: answer })
    if (i === 0 && resume) await expect(choice).toBeChecked()
    else await choice.click()
    await page.getByTestId(i === 4 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText('5 out of 5 (100%)')
  await expect(page).toHaveURL(/\?attempt=\d+$/)
  const attempt = await numberIn(page.url(), /\?attempt=(\d+)/)
  await page.getByTestId('focus-close').click()
  await backToClass(page).click()
  await expect(page.locator('h1')).toHaveText(course)
  return attempt
}

async function reopen(editor: Page) {
  await editor.getByTestId('restore-lesson').click()
  await expect(editor.getByTestId('archive-lesson')).toBeVisible()
}

test('a unit with no live lessons shows only personal history, and restoring it reopens the paused quiz', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(150_000)
  const admin = otherDevice.page
  const id = await openClass(admin, course)
  const old = await enrol(page, 'unit-history', [...firstUnit, ...secondUnit])
  const student = studentId(old.email)
  const classPath = new URL(page.url()).pathname
  expect(classPath).toBe('/student/classes/' + id)

  // A submitted paper, an unfinished paper and two untouched lessons in the other unit.
  await page.getByTestId('continue-class').click()
  await expect(page.locator('h1')).toHaveText('Greeting Customers')
  await page.getByTestId('quiz-start').click()
  const submitted = await submitQuiz(page, [
    /^welcome$/,
    /^you \(polite\)$/,
    /^欢迎光临/,
    /^Please sit down\.$/,
    /^您要什么/,
  ])
  await page.getByRole('link', { name: /^Giving Prices / }).click()
  const start = page.getByTestId('quiz-start')
  await start.click()
  const saved = page.waitForResponse(/\/quiz-attempts\/\d+\/answers\?/)
  await page.getByRole('radio', { name: 'price', exact: true }).click()
  expect((await saved).status()).toBe(200)
  await page.getByTestId('focus-close').click()
  await page.getByTestId('quiz-pause').click()
  await expect(start).toHaveText('Resume quiz')
  await backToClass(page).click()
  await expect(units(page)).toHaveCount(2)
  const history = () =>
    fixtureSql(`SELECT a.id,a.submitted+0,COUNT(i.id),SUM(i.selected_option_id)
    FROM quiz_attempts a JOIN quiz_attempt_answers i ON i.quiz_attempt_id=a.id
    WHERE a.student_id=${student} GROUP BY a.id,a.submitted ORDER BY a.id`)
      .trim()
      .split(/\r?\n/)
  const before = history()
  expect(before).toHaveLength(2)
  expect(before[0]).toMatch(new RegExp('^' + submitted + '\\t1\\t5\\t\\d+$'))
  expect(before[1]).toMatch(/^\d+\t0\t1\t\d+$/)
  const paused = Number(before[1]?.split('\t')[0])
  expect(paused).toBeGreaterThan(submitted)

  const editors: Page[] = []
  const classUnits = units(page)
  const first = classUnits.first()
  const unitNames = ['Unit 1: At the Counter', 'Unit 2: Helping Customers']
  const all = [...firstUnit, ...secondUnit]
  const firstFacts = first.locator('.row-list-meta')
  const next = page.getByTestId('continue-class')
  try {
    for (const title of firstUnit) {
      const tab = admin.context().waitForEvent('page')
      await admin
        .getByTestId('class-unit')
        .first()
        .getByTestId('class-lesson')
        .filter({ hasText: title })
        .getByRole('link')
        .click({ modifiers: ['ControlOrMeta'] })
      const editor = await tab
      editors.push(editor)
      await expect(editor.locator('#lesson-title')).toHaveValue(title)
      await editor.getByTestId('archive-lesson').click()
      await editor.getByTestId('confirm-dialog-confirm').click()
      await expect(editor.getByTestId('restore-lesson')).toBeVisible()
      await page.reload()
      if (title === 'Greeting Customers') {
        await expect(firstFacts).toHaveText('0 of 1 done')
        await expect(next).toContainText('Giving Prices')
      }
    }
    await expect(classUnits.locator('h2')).toHaveText(unitNames)
    await expect(firstFacts).toHaveCount(0)
    await expect(classUnits.last().locator('.row-list-meta')).toHaveText('0 of 2 done')
    await expect(next).toContainText('Simple Questions')
    await expect(first.locator('.student-class-lesson-title')).toHaveText(firstUnit)
    const readOnly = first.locator('a.student-class-lesson')
    await expect(readOnly).toContainText('No longer available · results')
    await expect(first.locator('.is-unavailable')).toContainText('Giving Prices')
    await expect(first.locator('.is-unavailable')).toContainText('No longer available')
    await expect(first.getByRole('link')).toHaveCount(1)
    expect(history()).toEqual(before)
    await readOnly.click()
    await expect(page.getByRole('heading', { name: 'This lesson is no longer available' })).toBeVisible()
    await expect(start).toHaveCount(0)
    await page
      .locator('main a[href$="/attempts/' + submitted + '"]')
      .first()
      .click()
    await expect(page.getByRole('definition')).toHaveText('5 out of 5 (100%)')
    await backToClass(page).click()
    await expect(firstFacts).toHaveCount(0)
    await signOut(page, old)

    // Neither a visitor nor a new member has history in unit 1. Unit 2 keeps its number.
    await explore(page).click()
    await page.getByRole('link', { name: course, exact: true }).click()
    await expect(page.locator('.pub-class-unit h3')).toHaveText(['Unit 2: Helping Customers'])
    await expect(page.locator('.pub-class-lesson .row-list-title')).toHaveText(secondUnit)
    const fresh = await enrol(page, 'unit-fresh', secondUnit)
    await expect(classUnits.locator('h2')).toHaveText(['Unit 2: Helping Customers'])
    await expect(next).toContainText('Simple Questions')
    await expect(page.locator('.is-unavailable')).toHaveCount(0)

    // Restore both in their original order. Previously unseen lessons become available.
    for (const editor of editors) await reopen(editor)
    await page.reload()
    await expect(classUnits.locator('h2')).toHaveText(unitNames)
    await expect(active(page)).toHaveText(all)
    await expect(classUnits.locator('.row-list-meta')).toHaveText(['0 of 2 done', '0 of 2 done'])
    await expect(next).toContainText('Greeting Customers')
    await expect(page.locator('a.student-class-lesson').filter({ hasText: 'Not started' })).toHaveCount(4)
    await signOut(page, fresh)

    await signIn(page, old, classPath)
    await expect(active(page)).toHaveText(all)
    await expect(firstFacts).toHaveText('0 of 2 done')
    await expect(first.getByRole('link')).toHaveCount(2)
    expect(history()).toEqual(before)
    await page.getByRole('link', { name: /^Giving Prices / }).click()
    await expect(start).toHaveText('Resume quiz')
    await start.click()
    const resumed = await submitQuiz(
      page,
      [/^price$/, /^altogether$/, /^一共五十块/, /^This one is twenty ringgit\.$/, /^这是找您的钱/],
      true,
    )
    expect(resumed).toBe(paused)
    const after = history()
    expect(after).toHaveLength(2)
    expect(after[0]).toBe(before[0])
    expect(after[1]).toMatch(new RegExp('^' + paused + '\\t1\\t5\\t\\d+$'))
    await page.reload()
    await expect(active(page)).toHaveText(all)
    await expect(next).toContainText('Greeting Customers')
  } finally {
    for (const editor of editors) {
      if (await editor.getByTestId('restore-lesson').isVisible()) await reopen(editor)
      await editor.close()
    }
  }
})

// A lesson has no separate Delete action. Removing its unpublished parent removes
// the lesson too. Follow the saved editor address through both real 404 pages.
test('the lesson editor retries a failed read and guides a deleted lesson bookmark back to Content', async ({
  page,
  expectedConsoleErrors,
}) => {
  const title = 'Short lessons for commuters'
  const unit = 'Travel practice'
  const name = 'Finding the platform'
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page).getByRole('link', { name: 'Content' }).click()
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(title)
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(title)
  const parent = await numberIn(page.url(), /\/classes\/(\d+)/)
  const nameDialog = page.getByTestId('unit-dialog')
  await page.getByTestId('add-first-unit').click()
  await nameDialog.getByRole('textbox').fill(unit)
  await nameDialog.getByTestId('unit-dialog-confirm').click()
  await page.getByRole('button', { name: 'Add lesson to ' + unit }).click()
  await nameDialog.getByRole('textbox').fill(name)
  await nameDialog.getByTestId('unit-dialog-confirm').click()
  const field = page.locator('#lesson-title')
  await expect(field).toHaveValue(name)
  const lesson = await numberIn(page.url(), /\/lessons\/(\d+)/)
  const endpoint = (url: URL) => url.pathname.endsWith('/admin/lessons/' + lesson)
  const back = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: title })
  await back.click()
  await expect(page.getByTestId('class-lesson')).toHaveCount(1)

  expectedConsoleErrors.push(CONNECTION_RESET)
  const release = Promise.withResolvers<void>()
  let method = ''
  await resetNextRequest(page, endpoint, async (route) => {
    method = route.request().method()
    await release.promise
  })
  try {
    await page.getByTestId('class-lesson').getByRole('link').click()
    await expect(page.getByRole('heading', { name: 'Loading the lesson' })).toBeVisible()
    await expect(field).toHaveCount(0)
  } finally {
    release.resolve()
  }
  const error = page.locator('main .state-panel')
  const retry = error.getByRole('button', { name: 'Try again' })
  await expect(error).toContainText('This lesson could not be loaded')
  await expect(error.getByRole('link', { name: 'Open class' })).toBeVisible()
  await expect(field).toHaveCount(0)
  expect(method).toBe('GET')
  const second = page.waitForResponse((r) => endpoint(new URL(r.url())) && r.request().method() === 'GET')
  await retry.click()
  expect((await second).status()).toBe(200)
  await expect(field).toHaveValue(name)
  const bookmark = page.url()
  const newName = 'Finding the ticket counter'
  await field.fill(newName)
  await saveAndWait(page.getByTestId('save-draft'))
  await page.reload()
  await expect(field).toHaveValue(newName)
  await back.click()
  await expect(page.getByTestId('class-lesson')).toContainText(newName)
  await page.getByTestId('delete-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL(/\/admin\/content(?:\?|$)/)
  const counts = () =>
    fixtureSql(`SELECT (SELECT COUNT(*) FROM course_packages WHERE id=${parent}),
        (SELECT COUNT(*) FROM lessons WHERE id=${lesson})`).trim()
  expect(counts()).toBe('0\t0')

  expectedConsoleErrors.push(failedWith(404))
  const gone = page.waitForResponse((r) => endpoint(new URL(r.url())) && r.request().method() === 'GET')
  await page.goto(bookmark)
  expect((await gone).status()).toBe(404)
  await expect(error).toContainText('This lesson could not be loaded')
  await expect(retry).toHaveCount(0)
  await expect(field).toHaveCount(0)
  const missing = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/admin/classes/' + parent))
  await error.getByRole('link', { name: 'Open class', exact: true }).click()
  expect((await missing).status()).toBe(404)
  await expect(error).toContainText('This class could not be loaded')
  await expect(retry).toHaveCount(0)
  await error.getByRole('link', { name: 'Open Classes', exact: true }).click()
  await expect(page).toHaveURL('/admin/content')
  await expect(page.getByTestId('admin-classes-new')).toBeVisible()
  const search = page.locator('#admin-classes-search')
  for (const query of [title, newName]) {
    const checked = page.waitForResponse((r) => {
      const url = new URL(r.url())
      return url.pathname.endsWith('/admin/classes') && url.searchParams.get('keyword') === query
    })
    await search.fill(query)
    await search.press('Enter')
    expect((await checked).status()).toBe(200)
    await expect(page.getByTestId('admin-classes-clear')).toBeVisible()
    await expect(page.getByTestId('admin-classes-row')).toHaveCount(0)
  }
  expect(counts()).toBe('0\t0')
})

// The optional badge slot is present only for a class in this learner's active plan.
// A tag container with no theme but with the plan badge is a separate rendering path.
test('a class without a theme still displays its plan badge and no longer matches its previous filter', async ({
  page,
  otherDevice,
}) => {
  const admin = otherDevice.page
  const title = 'Travel Mandarin'
  const id = await openClass(admin, title)
  await admin.getByRole('link', { name: 'Details', exact: true }).click()
  const theme = admin.locator('select[id$="-theme"]')
  const selected = theme.locator('option:checked')
  await expect(selected).toHaveText('Travel')
  const original = await theme.inputValue()
  const save = async (label: string, value: string) => {
    await theme.selectOption({ label })
    await saveAndWait(admin.getByTestId('save-details'))
    expect(fixtureSql(`SELECT category_id FROM course_packages WHERE id=${id}`).trim()).toBe(value)
  }
  await signIn(page, E2E_ACCOUNTS.student)
  await sidebar(page).getByRole('link', { name: 'Classes' }).click()
  await page
    .getByRole('navigation', { name: 'Classes sections' })
    .getByRole('link', { name: /^Find classes/ })
    .click()
  const card = page.locator('.class-catalogue-card').filter({ hasText: title })
  const tags = card.locator('.class-catalogue-card-tags .tag')
  const travel = filters(page).getByRole('button', { name: 'Travel · 2', exact: true })
  await travel.click()
  await expect(tags).toHaveText(['Travel', 'In your plan'])
  const bookmark = page.url()
  const names = page.locator('.class-catalogue-card-link')
  await expect(names).toHaveText(['Shopping and Prices', title])
  try {
    await save('Not set', 'NULL')
    await page.reload()
    await expect(page).toHaveURL(bookmark)
    await expect(filters(page).getByRole('button', { name: 'Travel · 1' })).toHaveAttribute('aria-pressed', 'true')
    await expect(names).toHaveText(['Shopping and Prices'])
    await filters(page).getByRole('button', { name: 'All', exact: true }).click()
    await expect(tags).toHaveText(['In your plan'])
    await expect(card.getByTestId('in-your-plan')).toBeVisible()
    await card.getByRole('link').click()
    await expect(page.locator('h1')).toHaveText(title)
    await expect(page.locator('.class-page-header .page-title-copy p')).toHaveCount(0)
    await expect(page.locator('.student-class-locked')).toHaveCount(5)
    await expect(page.getByTestId('join-class')).toBeEnabled()
  } finally {
    if ((await selected.innerText()) === 'Not set') await save('Travel', original)
  }
  await page.goto(bookmark)
  await expect(travel).toHaveAttribute('aria-pressed', 'true')
  await expect(names).toHaveText(['Shopping and Prices', title])
  await expect(tags).toHaveText(['Travel', 'In your plan'])
  await card.getByRole('link').click()
  await expect(page.locator('.class-page-header .page-title-copy p')).toHaveText('Travel')
  await expect(page.locator('.student-class-locked')).toHaveCount(5)
})
