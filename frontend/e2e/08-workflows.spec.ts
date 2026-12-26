import { readFile } from 'node:fs/promises'

import type { ClassTopic, PageResponse } from '../src/types/api'
import type { ClassCard } from '../src/types/classes'
import { E2E_ACCOUNTS } from './accounts'
import { skipUntil } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  deliverTwice,
  expect,
  expectNativeSubmitBlocked,
  failedWith,
  numberIn,
  registerStudent,
  resultOf,
  signIn,
  signOut,
  test,
} from './support'

test('a published flashcard set reaches Revision through its notification and survives withdrawal', async ({
  page,
  expectedConsoleErrors,
}) => {
  const title = 'One word, two meanings'
  const learner = await registerStudent(page, 'Revision Learner', 'senses')
  // Only learners with recent XP receive announcements. Finish the first set without creating review items.
  await page.goto('/student/practice/flashcards')
  const count = await numberIn(page.getByTestId('practice-counter').innerText(), /of (\d+)/)
  for (let card = 0; card < count; card++) {
    await page.getByTestId('flip').click()
    await page.getByTestId('rate-known').click()
  }
  await expect(page.getByTestId('set-done')).toBeVisible()
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-title').fill(title)
  async function card(index: number, word: string, pinyin: string, meaning: string) {
    if (index) await page.getByRole('button', { name: 'Add card' }).click()
    const fields = page.getByTestId('editor-item').nth(index).getByRole('textbox')
    await fields.nth(0).fill(word)
    await fields.nth(1).fill(pinyin)
    await fields.nth(2).fill(meaning)
  }
  await card(0, '花', 'huā', 'flower')
  await card(1, '花', 'huā', 'to spend')
  expectedConsoleErrors.push(failedWith(400))
  await page.getByTestId('editor-save').click()
  await expect(page.getByTestId('set-editor')).toContainText('Add a different word and meaning')
  await card(2, '水', 'shuǐ', 'water')
  await page.getByTestId('editor-save').click()
  await expect(page.getByTestId('set-editor')).toBeHidden()
  const set = page.getByTestId('library-row').filter({ hasText: title })
  await page.getByTestId('library-search').fill(title)
  await expect(set).toContainText('Draft')
  await set.click()
  await page.getByTestId('set-publish').click()
  await expect(set).toContainText('Published')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  const notice = page.getByTestId('notification-item').filter({ hasText: title })
  await notice.getByTestId('notification-open').click()
  await expect(page).toHaveURL(/\/student\/practice\/flashcards\?set=\d+/)
  const setUrl = page.url()
  for (const meaning of ['flower', 'to spend', 'water']) {
    await page.getByRole('button', { name: 'Show meaning' }).click()
    await expect(page.getByText(meaning, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: meaning === 'flower' ? 'Still learning' : 'Got it' }).click()
  }
  await expect(page.getByTestId('set-done')).toBeVisible()
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  await page.getByTestId('library-search').fill(title)
  await set.click()
  await page.getByTestId('set-archive').click()
  await expect(set).toContainText('Archived')
  const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo' })
  await undo.click()
  await expect(set).toContainText('Published')
  await set.click()
  await page.getByTestId('set-unpublish').click()
  await expect(set).toContainText('Draft')
  await undo.click()
  await expect(set).toContainText('Published')
  await set.click()
  await page.getByTestId('set-archive').click()
  const archivedTitle = set.locator('span[role="button"]')
  for (const key of ['Space', 'Enter']) {
    await archivedTitle.press(key)
    await expect(page.getByRole('dialog')).toContainText(title)
    await expect(page.getByTestId('set-edit')).toHaveCount(0)
    await page.locator('.overlay:not([inert])').click({ position: { x: 10, y: 10 } })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(set).toContainText('Archived')
  }
  await set.getByTestId('library-restore').click()
  await expect(set).toContainText('Draft')
  await set.click()
  await page.getByTestId('set-edit').click()
  await page.getByTestId('editor-title').fill(title + ' (edited)')
  await page.getByTestId('editor-save').click()
  await expect(set).toContainText('(edited)')
  await expect(page.getByTestId('set-details-history')).toContainText('Restored')
  await page.keyboard.press('Escape')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  await notice.getByTestId('notification-open').click()
  await expect(page).toHaveURL(setUrl)
  const unavailable = page.getByTestId('unavailable-set')
  await expect(unavailable).toBeVisible()
  await unavailable.getByRole('link').click()
  await expect(page).not.toHaveURL(setUrl)
  await page.goto('/student/practice/mistakes?source=practice')
  await page.getByTestId('review-one').click()
  await expect(page).toHaveURL(/review\?source=PRACTICE&revisionItemId=\d+/)
  const options = page.locator('.learn-option')
  await expect(options).toHaveCount(2)
  await expect(options.filter({ hasText: 'water' })).toBeVisible()
  await options.filter({ hasText: 'flower' }).click()
  await page.getByTestId('check').click()
  await page.getByTestId('continue').click()
  await expect(page.getByTestId('review-complete').locator('dd')).toHaveText(['+10', '1', '0'])
  const newTab = page.context().waitForEvent('page')
  await page.locator('a[href="/student/learn"]').click({ modifiers: ['ControlOrMeta'] })
  const learnTab = await newTab
  await expect(learnTab).toHaveURL('/student/learn')
  await expect(learnTab.getByRole('main')).toBeVisible()
  await learnTab.close()
  await page.getByTestId('review-done').click()
  await expect(page).toHaveURL(/\/student\/practice\/revision\?source=PRACTICE/)
  await page.reload()
  await expect(page.getByTestId('review-one')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Flashcards/i }).last()).toBeVisible()
})

test('a password change and an admin suspension retire previous sessions and preserve the learner profile', async ({
  page,
  request,
}) => {
  const original = await registerStudent(page, 'Returning Learner', 'return')
  const account = { ...original, password: 'New-Password-2026!' }
  const previous = await apiAuthHeaders(request, original)
  await page.goto('/student/account')
  await page.locator('#account-currentPassword').fill(original.password)
  await page.locator('#account-newPassword').fill(account.password)
  await page.locator('#account-confirmPassword').fill(account.password)
  await page.getByTestId('account-change-password').click()
  await expect(page.getByText('Password changed.', { exact: true })).toBeVisible()
  const me = API_BASE_URL + '/auth/me'
  expect((await request.get(me, { headers: previous })).status()).toBe(401)
  await page.reload()
  await expect(page.locator('#account-email')).toHaveValue(account.email)
  const other = await apiAuthHeaders(request, account)
  expect((await request.get(me, { headers: other })).status()).toBe(200)
  await signOut(page, account)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await page.getByTestId('admin-users-search').fill(account.email)
  await page.getByRole('button', { name: 'Open ' + account.name }).click()
  await page.getByTestId('admin-users-deactivate').click()
  await page.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(page.locator('#admin-users-reason-error')).toBeVisible()
  await page.getByTestId('admin-users-status-dialog-cancel').click()
  expect((await request.get(me, { headers: other })).status()).toBe(200)
  await page.getByTestId('admin-users-deactivate').click()
  await page.getByTestId('admin-users-reason').fill('Duplicate account review')
  await page.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(page.getByTestId('admin-users-deactivation')).toContainText('Duplicate account review')
  expect((await request.get(me, { headers: other })).status()).toBe(401)
  await page.getByTestId('admin-users-reactivate').click()
  await expect(page.getByTestId('admin-users-deactivate')).toBeVisible()
  expect((await request.get(me, { headers: other })).status()).toBe(401)
  await page.getByTestId('admin-users-audit-all').click()
  await expect(page.getByTestId('admin-audit-user-chip')).toContainText(account.name)
  await expect(page.getByTestId('admin-audit-row').first()).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, account, '/student/account')
  await expect(page.locator('#account-name')).toHaveValue(account.name)
})

test('invalid and repeated Revision selections cannot start an unrelated batch', async ({ request, page }) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const review = API_BASE_URL + '/students/mistakes/review'
  for (const query of ['mistakeId=', 'mistakeId=1&mistakeId=2', 'mistakeId=0', 'source=noSuchSource']) {
    expect((await request.get(review + '?' + query, { headers })).status(), query).toBe(400)
  }
  await signIn(page, E2E_ACCOUNTS.student, '/student/practice/review?mistakeId=')
  await expect(page.getByText('This item is no longer available')).toBeVisible()
  await page.goto('/student/practice/review?source=LEARN&source=PRACTICE')
  await page.locator('a[href="/student/practice/revision"]').click()
  await expect(page.getByTestId('start-review')).toBeVisible()
})

test('reassessment survives a lost receipt after cancelling leave and reopens from Progress', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const unknown = page.getByTestId('retake-check-plan')
  const deliveries = await deliverTwice(page, '**/api/v1/students/plan/level-check')
  await signIn(page, E2E_ACCOUNTS.student, '/student/progress/plan')
  await page.locator('a[href="/student/progress/plan/level-check"]').click()
  await page.getByTestId('skip').click()
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await page.getByTestId('continue').click()
  const confirm = page.getByTestId('apply-placement')
  await skipUntil(page, confirm.or(unknown))
  if (await confirm.isVisible()) await confirm.click()
  await expect(unknown).toBeVisible()
  const opened = page.context().waitForEvent('page')
  await unknown.click({ modifiers: ['ControlOrMeta'] })
  const plan = await opened
  await expect(plan.getByTestId('plan-stats')).toBeVisible()
  await plan.close()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByTestId('level-check-done')).toBeVisible()
  expect(deliveries).toHaveLength(2)
  expect(deliveries[1]).toEqual(deliveries[0])
  await page.getByTestId('back-to-plan').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('plan-tasks')).toBeVisible()
})

test('every public topic filters to the right published classes and survives their return links', async ({
  page,
  expectedConsoleErrors,
}) => {
  const topicsResponse = page.waitForResponse('**/api/v1/public/categories')
  const classesResponse = page.waitForResponse('**/api/v1/public/classes?*')
  await page.goto('/classes')
  const topics = await resultOf<ClassTopic[]>(topicsResponse)
  const { items, totalPages } = await resultOf<PageResponse<ClassCard>>(classesResponse)
  expect(totalPages).toBe(1)
  expect(topics.length).toBeGreaterThan(0)
  expect(new Set(topics.map((row) => row.id)).size).toBe(topics.length)
  expect(topics.every((row) => row.id > 0 && row.name.trim())).toBe(true)
  const filters = page.getByRole('group', { name: 'Filter classes by theme' })
  const list = page.locator('.class-catalogue-grid')
  for (const { name } of topics) {
    const cards = items.filter((card) => card.topicName === name)
    const button = filters.getByRole('button', { name: name + ' · ' + cards.length, exact: true })
    if (!cards.length) {
      await expect(button).toHaveCount(0)
      continue
    }
    await button.click()
    await expect(list.getByRole('link')).toHaveCount(cards.length)
    for (const { id, title } of cards) {
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      await list.getByRole('link', { name: title, exact: true }).click()
      await expect(page).toHaveURL((url) => url.pathname === '/classes/' + id && url.searchParams.get('theme') === name)
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
      await page.getByRole('main').getByRole('link', { name: 'Classes', exact: true }).click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
  }
  // Ordering metadata is optional. A failed load must not hide the classes or drop the current filter.
  const selected = new URL(page.url()).searchParams.get('theme')
  expect(selected).toBeTruthy()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/api/v1/public/categories', (route) => route.abort('connectionreset'), { times: 1 })
  await page.reload()
  await expect(list.getByRole('link')).toHaveCount(items.filter((card) => card.topicName === selected).length)
  await page.getByTestId('catalogue-see-all').click()
  await expect(page).toHaveURL('/classes')
  await expect(list.getByRole('link')).toHaveCount(items.length)
})

test('admin exports contain the selected records', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/analytics?days=30')
  async function csv() {
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export CSV' }).click()
    const file = await pending
    expect(file.suggestedFilename()).toMatch(/\.csv$/)
    const contents = await readFile(await file.path(), 'utf8')
    expect(contents.startsWith('\uFEFF')).toBe(true)
    return contents.slice(1).trim().split('\r\n')
  }
  const analytics = await csv()
  expect(analytics[0]).toBe('MandarinSpark analytics')
  expect(analytics.filter((line) => /^\d{4}-\d\d-\d\d,\d+$/.test(line))).toHaveLength(30)
  expect(analytics).toContain('Activity in the selected period,Value')
  await page.goto('/admin/ai/usage')
  expect((await csv())[0]).toBe('Time,User,Role,Feature,Result,Detail')
  await page.goto('/admin/audit-log')
  const downloads: string[] = []
  page.on('download', (item) => downloads.push(item.suggestedFilename()))
  const filter = page.locator('form.admin-audit-filters')
  await expectNativeSubmitBlocked(filter)
  await page.getByTestId('admin-audit-from').fill('2025-01-02')
  await page.getByTestId('admin-audit-to').fill('2025-01-01')
  await expect(page.locator('#admin-audit-range-error')).toBeVisible()
  await expect(page.getByTestId('admin-audit-export')).toBeDisabled()
  await page.getByTestId('admin-audit-from').fill('')
  await page.getByTestId('admin-audit-to').fill('')
  await expect(page.getByTestId('admin-audit-row').first()).toBeVisible()
  expect(downloads).toEqual([])
  const audit = await csv()
  expect(audit[0]).toBe('Time,Action,Category,Actor,Actor email,Target,Target email,Reason,Description')
  expect(audit.length).toBeGreaterThan(1)
})

test('an audit link outside the current results can recover its detail without losing the filter', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/audit-log')
  const row = page.getByTestId('admin-audit-row').first()
  await row.getByRole('button').click()
  const drawer = page.getByTestId('admin-audit-drawer')
  const description = drawer.locator('.admin-audit-what')
  await expect(description).not.toBeEmpty()
  const original = await description.innerText()
  const address = new URL(page.url())
  const entry = address.searchParams.get('entry')
  expect(entry).toMatch(/^\d+$/)
  address.searchParams.set('q', 'UnrelatedAuditSearch')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await page.route('**/admin/audit-logs/' + entry, (route) => route.abort('connectionreset'), { times: 1 })
  await page.goto(address.href)
  await expect(row).toHaveCount(0)
  await drawer.getByRole('alert').getByRole('button').click()
  await expect(description).toHaveText(original)
  await page.reload()
  await expect(description).toHaveText(original)
  await drawer.getByRole('button', { name: 'Close' }).click()
  await expect(drawer).toHaveCount(0)
  await expect(page).toHaveURL('/admin/audit-log?q=UnrelatedAuditSearch')
  await page.getByTestId('admin-audit-clear').click()
  await expect(row).toBeVisible()
  await expect(page).toHaveURL('/admin/audit-log')
})
