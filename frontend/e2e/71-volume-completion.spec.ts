import type { Page } from '@playwright/test'

import type { AdminAiSettings } from '../src/types/ai'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { model, startProvider, stopProvider } from './localProvider'
import {
  downloadCsvRows,
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  resultOf,
  signIn,
  signOut,
  test,
} from './support'

// Opt in only on a disposable local stack. Keep the action and response timeline, but avoid
// recording tens of thousands of full DOM snapshots while the two users build up the ledgers.
test.use({ trace: 'off' })
test.beforeAll(startProvider)
test.afterAll(stopProvider)

const students = 25
const attempts = 401
const updates = 5005
const seededSettings = 1
const usageFilter = " FROM ai_usage_logs WHERE user_role='STUDENT' AND feature_key='CHAT_TUTOR' AND status='FAILED'"
const auditFilter = " FROM audit_logs WHERE action_type='ADMIN_PLATFORM_SETTINGS_UPDATED'"
const newest = ' ORDER BY created_at DESC,id DESC'
const count = (filter: string) => Number(fixtureSql('SELECT COUNT(*)' + filter))

async function buildUsage(learner: Page) {
  const input = learner.locator('.ai-ask-bar textarea')
  for (let i = 0; i < students; i++) {
    const account = await registerStudent(learner, 'Mandarin Reader ' + String.fromCharCode(65 + i), 'ledger')
    await postponeSetup(learner)
    await learner.goto('/student/ai/ask')
    await input.fill(model.failedQuestion)
    for (let n = 0; n < attempts; n++) {
      // Leave both quotas in force. The loopback provider rejects the first attempts.
      // Further retries within the minute are declined by the server itself.
      const sent = learner.waitForResponse('**/ai/chat/stream')
      await input.press('Enter')
      const response = await sent
      expect([200, 429]).toContain(response.status())
      await expect(input).toHaveValue(model.failedQuestion)
      if (!n) await expect(learner.locator('.ai-answer.is-problem').first()).toBeVisible()
    }
    await signOut(learner, account)
    expect(count(usageFilter)).toBe((i + 1) * attempts)
  }
  const refused = count(usageFilter + " AND error_summary='The user reached their own AI request limit.'")
  expect(refused).toBeGreaterThan(0)
  expect(model.requests.length).toBe(students * attempts - refused)
}

async function buildAudit(admin: Page) {
  await signIn(admin, E2E_ACCOUNTS.admin, '/admin/ai/settings')
  const field = admin.getByLabel(/^AI notice text/)
  const button = admin.locator('.admin-ai-save')
  const initial = await field.inputValue()
  for (let i = 1; i <= updates; i++) {
    const text = i === updates ? initial : 'Confirm AI responses with a teacher. Notice version ' + i + '.'
    await field.fill(text)
    // A long editing session may require a normal cookie refresh and one automatic retry.
    // Observe the complete chain for this click. Never initiate a refresh from the test.
    const receipts: number[] = []
    const sent = admin.waitForResponse((r) => {
      const path = new URL(r.url()).pathname
      if (receipts.length && path === '/api/v1/auth/refresh') receipts.push(r.status())
      if (r.request().method() !== 'PUT' || path !== '/api/v1/admin/ai/settings') return false
      receipts.push(r.status())
      return receipts.length > 1 || r.status() !== 401
    })
    await button.click()
    expect((await resultOf<AdminAiSettings>(sent)).aiNoticeText).toBe(text)
    expect(receipts).toEqual(receipts[0] === 401 ? [401, 200, 200] : [200])
    await expect(button).not.toHaveAttribute('aria-busy', 'true')
    await expect(button).toBeDisabled()
    if (i % 250 === 0) expect(count(auditFilter)).toBe(i + seededSettings)
  }
  await admin.reload()
  await expect(field).toHaveValue(initial)
  expect(count(auditFilter)).toBe(updates + seededSettings)
}

function compareRows(rows: string[], filter: string, limit: number) {
  expect(rows).toHaveLength(limit)
  // CsvWriter exports timestamps to the second with a platform offset. Compare instants using
  // server-local DATETIME values at that same precision, preserving the database's full sort order.
  const dates = fixtureSql('SELECT DATE_FORMAT(created_at,"%Y-%m-%dT%H:%i:%s")' + filter + newest + ' LIMIT ' + limit)
    .trim()
    .split(/\r?\n/)
    .map((date) => Date.parse(date))
  expect(dates.every(Number.isFinite)).toBe(true)
  expect(rows.map((row) => Date.parse(row.split(',')[0]!))).toEqual(dates)
}

test('real retries and settings edits export only the newest 10000 usage rows and 5000 audit entries', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(3600000)
  otherDevice.expectedConsoleErrors.push(failedWith(429))
  expect(count(usageFilter)).toBe(0)
  expect(count(auditFilter)).toBe(seededSettings)
  await Promise.all([buildUsage(otherDevice.page), buildAudit(page)])

  await page.goto('/admin/ai/usage')
  await page.locator('select[id$="-feature"]').selectOption('CHAT_TUTOR')
  await page.locator('select[id$="-result"]').selectOption('FAILED')
  await page.locator('select[id$="-role"]').selectOption('STUDENT')
  await expect(page.locator('[id$="-export-limit"]')).toContainText('10,000')
  const usage = await downloadCsvRows(page)
  expect(usage.shift()).toBe('Time,Role,Feature,Result')
  compareRows(usage, usageFilter, 10000)
  const identities = fixtureSql(
    'SELECT (SELECT display_name FROM users WHERE users.id=ai_usage_logs.user_id)' +
      usageFilter +
      newest +
      ' LIMIT 10000',
  )
    .trim()
    .split(/\r?\n/)
  const errors = fixtureSql('SELECT error_summary' + usageFilter + newest + ' LIMIT 10000')
    .trim()
    .split(/\r?\n/)
  expect(
    usage.every(
      (row, i) =>
        row.endsWith(',STUDENT,CHAT_TUTOR,FAILED') &&
        row.split(',').length === 4 &&
        !row.includes(',' + identities[i] + ',') &&
        !row.includes(',' + errors[i]) &&
        !row.includes(model.failedQuestion),
    ),
  ).toBe(true)
  expect(
    count(
      " FROM audit_logs WHERE action_type='AI_USAGE_LOG_EXPORTED' AND description LIKE '%10000 AI usage log rows%'",
    ),
  ).toBe(1)

  await page.goto('/admin/audit-log')
  await page.getByTestId('admin-audit-action').selectOption('ADMIN_PLATFORM_SETTINGS_UPDATED')
  await expect(page.locator('#admin-audit-export-limit')).toContainText('5,000')
  const audit = await downloadCsvRows(page)
  expect(audit.shift()).toBe('Time,Action,Category')
  compareRows(audit, auditFilter, 5000)
  expect(
    audit.every(
      (row) =>
        row.includes(',ADMIN_PLATFORM_SETTINGS_UPDATED,') &&
        !row.includes(E2E_ACCOUNTS.admin.email) &&
        row.split(',').length === 3 &&
        !row.includes('Admin changed the AI notice.'),
    ),
  ).toBe(true)
  expect(
    count(" FROM audit_logs WHERE action_type='AUDIT_LOG_EXPORTED' AND description LIKE '%5000 audit log rows%'"),
  ).toBe(1)
})
