import type { AdminAnalyticsResponse } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import {
  CONFLICT,
  CONNECTION_RESET,
  downloadCsvRows,
  expect,
  failedWith,
  loseNextReply,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  submitSignIn,
  test,
} from './support'

test('a shared directory rejects stale access changes and recovers both missing receipts without duplicate events', async ({
  page,
  context,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const student = otherDevice.page
  const account = await registerStudent(student, 'Directory Reader', 'directory-reader')
  await postponeSetup(student)
  const id = userId(account.email)
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  const search = page.getByTestId('admin-users-search')
  await search.fill(E2E_ACCOUNTS.admin.email)
  await search.press('Enter')
  await expect(page.getByTestId('admin-users-access-hint')).toContainText('This is your account')
  await expect(page.getByTestId('admin-users-deactivate')).toHaveCount(0)
  await search.fill(account.email)
  await search.press('Enter')
  await page.getByTestId('admin-users-row').filter({ hasText: account.email }).getByRole('button').click()
  await expect(page.getByTestId('admin-users-detail')).toContainText(account.email)
  const earlier = await context.newPage()
  await earlier.goto(page.url())
  await earlier.getByTestId('admin-users-deactivate').click()
  await earlier.getByTestId('admin-users-reason').fill('Superseded reason')
  await page.getByTestId('admin-users-deactivate').click()
  const reason = 'Review learner registration and access'
  await page.getByTestId('admin-users-reason').fill(reason)
  expectedConsoleErrors.push(CONFLICT, CONNECTION_RESET)
  await loseNextReply(page, /\/admin\/users\/\d+\/deactivate\?/)
  await page.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(page.getByTestId('admin-users-deactivation')).toContainText(reason)
  await earlier.getByTestId('admin-users-status-dialog-confirm').click()
  await expect(earlier.getByTestId('admin-users-access-error')).toBeVisible()
  await expect(earlier.getByTestId('admin-users-deactivation')).toContainText(reason)
  await earlier.close()
  await student.goto('/student/notifications')
  await expect(student.getByTestId('login-submit')).toBeVisible()
  await loseNextReply(page, /\/admin\/users\/\d+\/reactivate\?/)
  await page.getByTestId('admin-users-reactivate').click()
  await expect(page.getByTestId('admin-users-deactivate')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('admin-users-detail')).toContainText(account.email)
  await page.getByTestId('admin-users-audit-all').click()
  await expect(page.getByTestId('admin-audit-user-chip')).toContainText(account.name)
  await page.getByTestId('admin-audit-action').selectOption('ADMIN_USER_DEACTIVATE')
  const rows = page.getByTestId('admin-audit-row')
  await expect(rows).toHaveCount(1)
  await rows.first().click()
  await expect(page.getByTestId('admin-audit-reason')).toHaveText(reason)
  await page.keyboard.press('Escape')
  await resetNextRequest(page, /\/admin\/audit-logs\/export\?/)
  await page.getByTestId('admin-audit-export').click()
  await expect(page.locator('.data-notice[role=alert]')).toBeVisible()
  const csv = await downloadCsvRows(page)
  expect(csv).toHaveLength(2)
  expect(csv[1]).toMatch(/,ADMIN_USER_DEACTIVATE,ACCOUNT$/)
  expect(csv[1]).not.toContain(reason)
  expect(csv[1]).not.toContain(account.email)
  expect(
    fixtureSql(`SELECT action_type FROM audit_logs WHERE target_type='User' AND target_id=${id}
    AND action_type IN ('ADMIN_USER_DEACTIVATE','ADMIN_USER_REACTIVATE') ORDER BY id`)
      .trim()
      .split(/\r?\n/),
  ).toEqual(['ADMIN_USER_DEACTIVATE', 'ADMIN_USER_REACTIVATE'])
  await submitSignIn(student, account)
  await expect(student).toHaveURL('/student/notifications')
  await expect(student.getByTestId('notification-item').filter({ hasText: /reactivat/i })).toHaveCount(1)
})

test('period selection keeps the displayed week through a failed month request and exports the recovered totals', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page).getByRole('link', { name: 'Analytics' }).click()
  const week = page.getByTestId('admin-insights-period-7')
  const month = page.getByTestId('admin-insights-period-30')
  const dates = async () => (await downloadCsvRows(page)).filter((line) => /^\d{4}-\d\d-\d\d,\d+$/.test(line))
  await expect(week).toBeEnabled()
  const original = await dates()
  expect(original).toHaveLength(7)
  expectedConsoleErrors.push(CONNECTION_RESET)
  const query = '**/admin/analytics?days=30'
  await resetNextRequest(page, query)
  await month.click()
  const retry = page.locator('.data-notice button')
  await expect(retry).toBeVisible()
  await expect(week).toHaveAttribute('aria-pressed', 'true')
  expect(await dates()).toEqual(original)
  const loaded = page.waitForResponse(query)
  await retry.click()
  const data = await resultOf<AdminAnalyticsResponse>(loaded)
  await expect(page).toHaveURL('/admin/analytics?days=30')
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(retry).toHaveCount(0)
  await page.reload()
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  const csv = await downloadCsvRows(page)
  expect(csv).toContain('Period,' + data.from + ',' + data.to)
  expect(csv).toContain('Users,' + fixtureSql('SELECT COUNT(*) FROM users WHERE deleted_at IS NULL').trim())
  expect(data.registrations).toHaveLength(30)
  expect(csv).toContain('New registrations,' + data.registrations.reduce((n, day) => n + day.count, 0))
  for (const day of data.registrations) expect(csv).toContain(day.date + ',' + day.count)
  await week.click()
  await expect(page).toHaveURL('/admin/analytics')
  expect(await dates()).toEqual(original)
})

test('a listening draft needs spoken text before publishing and a stale publish cannot replace a corrected choice', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
  const title = 'Pick the spoken drink at breakfast'
  const search = page.getByTestId('question-search')
  await search.fill(title)
  await search.press('Enter')
  await expect(page.getByTestId('questions-clear')).toBeVisible()
  await page.getByTestId('new-question').click()
  const drawer = page.getByTestId('question-drawer')
  const save = page.getByTestId('question-save')
  await save.click()
  await expect(page.getByTestId('question-prompt')).toBeFocused()
  await page.getByTestId('question-prompt').fill(title)
  await drawer.locator('select[id$="-skill"]').selectOption('LISTENING')
  await drawer.locator('[data-row-remove]').first().click()
  await expect(drawer.locator('[data-row-remove]').first()).toBeDisabled()
  await page.getByTestId('answer-0').fill('牛奶')
  await page.getByTestId('answer-1').fill(' 牛奶 ')
  await save.click()
  await expect(page.getByTestId('answer-1')).toBeFocused()
  await page.getByTestId('answer-1').fill('红茶')
  await save.click()
  await expect(drawer.getByRole('alert')).toContainText('Tick exactly one right answer')
  await drawer.getByRole('radio').last().check()
  await save.click()
  const row = page.getByTestId('question-row').filter({ hasText: title })
  await expect(row).toContainText('Draft')
  const publish = row.getByTestId('publish-question')
  expectedConsoleErrors.push(failedWith(400), CONFLICT, CONNECTION_RESET)
  await publish.click()
  await expect(page.locator('.data-notice')).toContainText('read aloud')
  await expect(row).toContainText('Draft')
  await row.locator('td').first().click()
  await drawer.locator('input[id$="-audio"]').fill('红茶')
  await save.click()
  await expect(row).toContainText('红茶')
  const earlier = await context.newPage()
  await earlier.goto(page.url())
  await expect(earlier.getByTestId('question-row')).toContainText('红茶')
  await row.locator('td').first().click()
  await page.getByTestId('answer-1').fill('绿茶')
  await drawer.locator('input[id$="-audio"]').fill('绿茶')
  await save.click()
  await expect(row).toContainText('绿茶')
  await earlier.getByTestId('publish-question').click()
  await expect(earlier.locator('.data-notice')).toBeVisible()
  await expect(earlier.getByTestId('question-row')).toContainText('绿茶')
  await expect(earlier.getByTestId('question-row')).toContainText('Draft')
  await earlier.close()
  await loseNextReply(page, /\/level-check-questions\/\d+\/publish\?/)
  await publish.click()
  await expect(row).toContainText('Published')
  await expect(page.getByTestId('toast').getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await page.reload()
  await expect(row).toContainText('Published')
  await row.getByRole('button').click()
  await expect(drawer.getByRole('radio').last()).toBeChecked()
  await expect(page.getByTestId('answer-1')).toHaveValue('绿茶')
  expect(
    fixtureSql(`SELECT q.publish_status, q.audio_text, o.option_text FROM level_check_questions q
    JOIN level_check_options o ON o.question_id=q.id WHERE q.prompt='${title}' AND o.correct`).trim(),
  ).toBe('PUBLISHED\t绿茶\t绿茶')
  await drawer.locator('select[id$="-status"]').selectOption('DRAFT')
  await save.click()
  await expect(row).toContainText('Draft')
})

test('restoring from the archived drawer, undoing and re-publishing a draft reaches the learner exactly once', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const title = 'Hot drinks at sunrise'
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-title').fill(title)
  await page.getByRole('button', { name: 'Add card' }).click()
  for (const [index, [word, pinyin, meaning]] of (
    [
      ['茶', 'chá', 'tea'],
      ['咖啡', 'kāfēi', 'coffee'],
    ] as const
  ).entries()) {
    const fields = page.getByTestId('editor-item').nth(index).getByRole('textbox')
    await fields.nth(0).fill(word)
    await fields.nth(1).fill(pinyin)
    await fields.nth(2).fill(meaning)
  }
  await page.getByTestId('editor-save').click()
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await expect(row).toContainText('Draft')
  await row.click()
  await page.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(row).toContainText('Draft')
  await row.click()
  await page.getByTestId('set-archive').click()
  await expect(row).toContainText('Archived')
  await row.getByText(title).click()
  await page.getByTestId('set-restore').click()
  await expect(row).toContainText('Draft')
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(row).toContainText('Archived')
  await row.getByText(title).click()
  expectedConsoleErrors.push(CONNECTION_RESET)
  await loseNextReply(page, /\/practice-sets\/flashcards\/\d+\/restore\?/)
  await page.getByTestId('set-restore').click()
  await expect(row).toContainText('Draft')
  await page.reload()
  await row.click()
  await expect(page.getByTestId('set-details-history')).toContainText('Restored')
  const student = otherDevice.page
  await registerStudent(student, 'Morning Reader', 'morning')
  await student.goto('/student/practice/flashcards')
  const link = student
    .getByRole('navigation', { name: 'Practice sets' })
    .getByRole('link', { name: new RegExp('^' + title) })
  await expect(student.getByTestId('flip')).toBeVisible()
  await expect(link).toHaveCount(0)
  await page.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await student.reload()
  await expect(link).toHaveCount(1)
  await link.click()
  for (const meaning of ['tea', 'coffee']) {
    await student.getByTestId('flip').click()
    await expect(student.getByText(meaning, { exact: true })).toBeVisible()
    await student.getByTestId('rate-known').click()
  }
  await expect(student.getByTestId('set-done')).toBeVisible()
  await page.reload()
  await row.click()
  await expect(page.getByTestId('set-details')).toContainText('1 learner')
  expect(fixtureSql(`SELECT content_status FROM flashcards WHERE lesson_id IS NULL AND title='${title}'`).trim()).toBe(
    'PUBLISHED',
  )
})

test('the notice survives a lost save response and agrees across the public guidance, learner helper and audit entry', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/settings')
  const notice = page.getByLabel(/^AI notice text/)
  const safety = page.getByRole('switch', { name: /AI safety check/ })
  const original = await notice.inputValue()
  const wasEnabled = await safety.isChecked()
  const text = 'Double-check new vocabulary and pronunciation with a teacher.'
  const save = page.locator('.admin-ai-save')
  await notice.fill(text)
  expectedConsoleErrors.push(CONNECTION_RESET)
  await loseNextReply(page, /\/admin\/ai\/settings\?/)
  await save.click()
  await expect(page.locator('.data-notice')).toBeVisible()
  await expect(notice).toHaveValue(text)
  await saveAndWait(save)
  await page.reload()
  await expect(notice).toHaveValue(text)
  await expect(safety).toBeChecked({ checked: wasEnabled })
  expect(fixtureSql("SELECT setting_value FROM system_settings WHERE setting_key='ai_disclaimer_text'").trim()).toBe(
    text,
  )
  const student = otherDevice.page
  await student.goto('/responsible-ai')
  await expect(student.locator('#responsible-ai-limits .legal-note')).toContainText(text)
  await signIn(student, E2E_ACCOUNTS.student, '/student/ai/ask')
  await expect(student.locator('.ai-notice-line')).toContainText(text)
  await student.getByTestId('ai-responsible-link').click()
  await expect(student.getByTestId('ai-responsible-drawer')).toContainText(text)
  await student.keyboard.press('Escape')
  await page.locator('a[href*="action=ADMIN_PLATFORM_SETTINGS_UPDATED"]').click()
  await page.getByTestId('admin-audit-row').first().click()
  await expect(page.getByTestId('admin-audit-drawer')).toContainText('changed the AI notice')
  await page.keyboard.press('Escape')
  await page.goBack()
  await notice.fill(original)
  await saveAndWait(save)
  await student.reload()
  await expect(student.locator('.ai-notice-line')).toContainText(original)
})

test('returning switches, hint delays and provider sources to their original values still saves after lost replies', async ({
  page,
  expectedConsoleErrors,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/settings')
  expectedConsoleErrors.push(CONNECTION_RESET, CONFLICT)
  const safety = page.getByRole('switch', { name: /AI safety check/ })
  const save = page.locator('.admin-ai-save')
  const stored = () =>
    fixtureSql("SELECT setting_value FROM system_settings WHERE setting_key='ai_safety_check_enabled'").trim()
  const original = await safety.isChecked()
  await safety.click()
  await loseNextReply(page, /\/admin\/ai\/settings\?/)
  await save.click()
  await expect(page.locator('.data-notice')).toBeVisible()
  expect(stored()).toBe(String(!original))
  await safety.click()
  await expect(safety).toBeChecked({ checked: original })
  await expect(save).toBeEnabled()
  const providers = page.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' })
  await providers.click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await saveAndWait(save)
  expect(stored()).toBe(String(original))
  const delay = page.getByTestId('hint-rule-HSK1').locator('select').first()
  const before = await delay.inputValue()
  await delay.selectOption(before === '20' ? '30' : '20')
  const saveDelay = page.getByTestId('save-hint-rules')
  await loseNextReply(page, /\/admin\/ai\/hints\?/)
  await saveDelay.click()
  await expect(page.locator('.field-error[role=alert]')).toBeVisible()
  await delay.selectOption(before)
  await expect(saveDelay).toBeEnabled()
  await saveAndWait(saveDelay)
  await page.reload()
  await expect(delay).toHaveValue(before)
  await expect(safety).toBeChecked({ checked: original })
  await providers.click()
  const card = page.getByTestId('ai-provider-CHAT_TUTOR')
  const primary = card.getByTestId('ai-provider-source-' + (await card.locator('input:checked').inputValue()))
  const off = card.getByTestId('ai-provider-source-OFF')
  const saveProvider = card.getByTestId('ai-provider-save')
  await expect(primary).toBeChecked()
  await off.check()
  await loseNextReply(page, /\/admin\/ai\/providers\/CHAT_TUTOR\?/)
  await saveProvider.click()
  await expect(card.getByTestId('ai-provider-error')).toBeVisible()
  await primary.check()
  await expect(saveProvider).toBeEnabled()
  await saveProvider.click()
  await card.getByTestId('ai-provider-load-saved').click()
  await expect(off).toBeChecked()
  await primary.check()
  await saveAndWait(saveProvider)
  await page.reload()
  await expect(primary).toBeChecked()
})

test('the dashboard opens the exact new draft and hint report and retires each item after its owner acts', async ({
  page,
  otherDevice,
}) => {
  const student = otherDevice.page
  const learner = await registerStudent(student, 'Dashboard Reporter', 'dashboard-hint')
  await student.goto('/student/account')
  const mode = student.getByTestId('hint-mode-on-request')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await student.goto('/student/practice/typing')
  await student.getByTestId('hint-show').click()
  await student.getByTestId('hint-report').click()
  const report = student.getByTestId('hint-report-dialog')
  const note = 'Please explain where the tone goes in this word.'
  const reply = 'The tone goes on the main vowel of the syllable.'
  await report.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await report.getByRole('textbox').fill(note)
  await student.getByTestId('hint-report-send').click()
  await expect(student.getByTestId('hint-report')).toBeDisabled()
  const owner = userId(learner.email)
  const reportId = Number(
    fixtureSql(`SELECT id FROM ai_response_reports WHERE student_user_id=${owner} AND feature_key='HINT'`),
  )
  expect(reportId).toBeGreaterThan(0)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  await page.getByRole('button', { name: 'New class' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New class' })
  const title = 'Morning Mandarin draft'
  await dialog.getByLabel(/^Title/).fill(title)
  await dialog.getByRole('button', { name: 'Create class' }).click()
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  const draft = page.url()
  const home = sidebar(page).getByRole('link', { name: 'Dashboard' })
  await home.click()
  const classLink = page
    .getByTestId('admin-home-queue-class-drafts')
    .locator('a.admin-home-row')
    .filter({ hasText: title })
  await classLink.click()
  await expect(page).toHaveURL(draft)
  await page.getByTestId('delete-class').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete class' }).click()
  await expect(page).toHaveURL(/\/admin\/content(\?.*)?$/)
  await home.click()
  const reportLink = page
    .getByTestId('admin-home-queue-reports')
    .locator('a.admin-home-row')
    .filter({ hasText: learner.name })
  await expect(reportLink).toBeVisible()
  await expect(classLink).toHaveCount(0)
  await reportLink.click()
  await expect(page).toHaveURL((url) => url.searchParams.get('report') === String(reportId))
  const detail = page.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(note)
  await detail.getByRole('textbox').fill(reply)
  await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(detail).toContainText(reply)
  await home.click()
  await expect(page.getByTestId('admin-home-queue-reports')).toBeVisible()
  await expect(reportLink).toHaveCount(0)
  expect(fixtureSql(`SELECT status,reviewer_note FROM ai_response_reports WHERE id=${reportId}`).trim()).toBe(
    'RESOLVED\t' + reply,
  )
  const notices = await student.context().newPage()
  await notices.goto('/student/notifications')
  await notices
    .getByTestId('notification-item')
    .filter({ hasText: /admin replied/i })
    .getByTestId('notification-open')
    .click()
  await expect(notices.getByTestId('ai-my-reports')).toContainText(reply)
  await notices.reload()
  await expect(notices.getByTestId('ai-my-reports')).toContainText(reply)
})

test('the speech provider validates all three fields and preserves a masked key through source changes', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/providers')
  await expect(page.getByTestId('ai-master-switch-off')).toBeVisible()
  const card = page.getByTestId('ai-provider-PRONUNCIATION_CHECK')
  const save = card.getByTestId('ai-provider-save')
  const custom = card.getByTestId('ai-provider-source-CUSTOM')
  const initial = card.getByTestId('ai-provider-source-DEFAULT')
  const off = card.getByTestId('ai-provider-source-OFF')
  await expect(initial).toBeChecked()
  await custom.check()
  const id = card.getByLabel(/^SecretId/)
  const app = card.getByLabel(/^AppId/)
  const key = card.getByLabel(/^SecretKey/)
  const show = card.getByRole('button', { name: 'Show key' })
  await id.fill('contains spaces')
  await app.fill('123a')
  await save.click()
  await expect(id).toBeFocused()
  await expect(app).toHaveAttribute('aria-invalid', 'true')
  await expect(key).toHaveAttribute('aria-invalid', 'true')
  await id.fill('local-speech-test-only')
  const appId = '12345678901234567890'
  await app.fill(appId)
  const secret = 'disposable-speech-test-X752'
  await key.fill(secret)
  await show.click()
  await expect(key).toHaveAttribute('type', 'text')
  await expect(key).toHaveValue(secret)
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes('/admin/ai/providers/PRONUNCIATION_CHECK'),
  )
  await saveAndWait(save)
  expect(await (await saved).text()).not.toContain(secret)
  await expect(key).toHaveValue('')
  await expect(key).toHaveAttribute('type', 'password')
  await expect(card.getByTestId('ai-provider-key-hint')).toContainText('…X752')
  await expect(card.getByTestId('ai-provider-test')).toHaveCount(0)
  const stored = () =>
    fixtureSql(
      `SELECT source, app_id, LENGTH(secret_ciphertext)>0 FROM ai_feature_configs WHERE feature='PRONUNCIATION_CHECK'`,
    ).trim()
  expect(stored()).toBe('CUSTOM\t' + appId + '\t1')
  await off.check()
  await saveAndWait(save)
  await page.reload()
  await expect(off).toBeChecked()
  expect(stored()).toBe('OFF\t' + appId + '\t1')
  await custom.check()
  await expect(app).toHaveValue(appId)
  await expect(id).toHaveValue('local-speech-test-only')
  await expect(key).toHaveValue('')
  await app.fill('1')
  await saveAndWait(save)
  expect(stored()).toBe('CUSTOM\t1\t1')
  await initial.check()
  await saveAndWait(save)
  await page.reload()
  await expect(initial).toBeChecked()
  await expect(card.getByTestId('ai-provider-source-hint')).toContainText('…X752')
  expect(stored()).toBe('DEFAULT\t1\t1')
})
