import { readFile } from 'node:fs/promises'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  CONNECTION_RESET,
  expect,
  expectNativeSubmitBlocked,
  numberIn,
  registerStudent,
  signIn,
  signOut,
  test,
} from './support'

test('a published flashcard set reaches Revision through its notification and survives withdrawal', async ({
  page,
  expectedConsoleErrors,
}) => {
  const title = 'One word, two meanings'
  const name = 'Revision Learner'
  const email = await registerStudent(page, name, 'senses')
  const learner = { name, email, password: NEW_STUDENT_PASSWORD }
  await expect(page).toHaveURL(/\/student\/setup/)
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
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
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
  const name = 'Returning Learner'
  const email = await registerStudent(page, name, 'return')
  await expect(page).toHaveURL(/\/student\/setup/)
  const original = { name, email, password: NEW_STUDENT_PASSWORD }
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
  await expect(page.locator('#account-email')).toHaveValue(email)
  const other = await apiAuthHeaders(request, account)
  expect((await request.get(me, { headers: other })).status()).toBe(200)
  await signOut(page, account)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/users')
  await page.getByTestId('admin-users-search').fill(email)
  await page.getByRole('button', { name: 'Open ' + name }).click()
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
  await expect(page.getByTestId('admin-audit-user-chip')).toContainText(name)
  await expect(page.getByTestId('admin-audit-row').first()).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, account, '/student/account')
  await expect(page.locator('#account-name')).toHaveValue(name)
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
  const path = '**/api/v1/students/plan/level-check'
  const unknown = page.getByTestId('retake-check-plan')
  let body: unknown
  let receipt: unknown
  await page.route(
    path,
    async (route) => {
      body = route.request().postDataJSON()
      const saved = await route.fetch()
      expect(saved.ok()).toBe(true)
      receipt = (await saved.json()).data
      await route.abort('connectionreset')
    },
    { times: 1 },
  )
  await signIn(page, E2E_ACCOUNTS.student, '/student/progress/plan')
  await page.locator('a[href="/student/progress/plan/level-check"]').click()
  await page.getByTestId('skip').click()
  await page.getByTestId('focus-close').click()
  await page.getByTestId('confirm-dialog-cancel').click()
  const done = page.getByTestId('level-check-done')
  const confirm = page.getByTestId('apply-placement')
  for (let step = 0; step < 20; step++) {
    await page.getByTestId('continue').click()
    const skip = page.getByTestId('skip')
    await expect(skip.or(done).or(confirm).or(unknown)).toBeVisible()
    if (!(await skip.isVisible())) break
    await skip.click()
  }
  if (await confirm.isVisible()) await confirm.click()
  await expect(unknown).toBeVisible()
  const opened = page.context().waitForEvent('page')
  await unknown.click({ modifiers: ['ControlOrMeta'] })
  const plan = await opened
  await expect(plan.getByTestId('plan-stats')).toBeVisible()
  await plan.close()
  const replay = page.waitForResponse(path)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  const response = await replay
  expect(response.ok()).toBe(true)
  expect(response.request().postDataJSON()).toEqual(body)
  expect((await response.json()).data).toEqual(receipt)
  await expect(done).toBeVisible()
  await page.getByTestId('back-to-plan').click()
  await expect(page.getByTestId('plan-stats')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('plan-tasks')).toBeVisible()
  await page.goto('/student/classes/0')
  await expect(page.getByTestId('system-home')).toBeVisible()
  await page.getByTestId('system-home').click()
  await expect(page).toHaveURL(/\/student\/home/)
})

test('public topics are identifiable and admin exports contain the selected records', async ({ page, request }) => {
  const topics = await request.get(API_BASE_URL + '/public/categories')
  expect(topics.status()).toBe(200)
  const { data } = (await topics.json()) as { data: { id: number; name: string }[] }
  expect(data.length).toBeGreaterThan(0)
  expect(new Set(data.map((row) => row.id)).size).toBe(data.length)
  expect(data.every((row) => row.id > 0 && row.name.trim())).toBe(true)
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
