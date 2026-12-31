import type { Page } from '@playwright/test'

import type { AdminAiUsageLogResponse } from '../src/types/ai'
import type { AuditEntry } from '../src/types/ops'
import type { PageResponse } from '../src/types/api'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { downloadCsvRows, expect, requireFixture, resultOf, saveLanguage, signIn, test, waitForApi } from './support'

// Populate history without making thousands of provider calls or issuing external requests.
// The ledger and CSV still come from the live administrator interface and real persistence code.
function addHistory() {
  // Audit filters use the platform day. DATETIME columns use the JVM's local time.
  const zone = process.env.MS_QA_PLATFORM_ZONE ?? ''
  expect(zone).toMatch(/^UTC[+-]\d{2}:00$/)
  const midnight = Date.parse('2025-06-01T00:00:00' + zone.slice(3))
  const start = midnight + 9 * 3_600_000
  const localTime = (ms: number) =>
    new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ')
  const series = `WITH RECURSIVE n AS (SELECT 1 AS i UNION ALL SELECT i+1 FROM n WHERE i<101),
    sample AS (SELECT (a.i-1)*101+b.i AS num FROM n a CROSS JOIN n b),
    history AS (SELECT num, TIMESTAMP('${localTime(start)}')+INTERVAL num SECOND AS dt FROM sample)`
  fixtureSql(`INSERT INTO ai_usage_logs (created_at,updated_at,user_id,status,user_role,feature_key,input_summary,output_summary,error_summary)
    ${series} SELECT dt,dt,2,'FAILED','STUDENT','CHAT_TUTOR','private-marker-input','private-marker-output','Provider answered with HTTP 503.'
    FROM history WHERE num<=10005;
    INSERT INTO audit_logs (actor_user_id,created_at,updated_at,action_type,target_type,actor_email,description,request_id,target_label)
    ${series} SELECT 1,dt,dt,'ADMIN_CLASS_CREATE','CoursePackage','admin@fyp.local',CONCAT('Volume line ',num),CONCAT('vol-',num),CONCAT('Volume_target ',num)
    FROM history WHERE num<=5005;
    INSERT INTO audit_logs (actor_user_id,created_at,updated_at,action_type,target_type,actor_email,description,request_id,target_label)
    SELECT 1,dt,dt,'ADMIN_CLASS_CREATE','CoursePackage','admin@fyp.local','Outside selected day',marker,CONCAT('Volume_target ',marker)
    FROM (SELECT TIMESTAMP('${localTime(midnight - 1000)}') AS dt, 'vol-before' AS marker
      UNION ALL SELECT TIMESTAMP('${localTime(midnight + 86_400_000)}'), 'vol-after') AS boundaries;`)
  return start
}

async function readPage<T>(page: Page, path: string, action: () => Promise<unknown>) {
  const pending = waitForApi(page, 'GET', path)
  await action()
  const result = await resultOf<PageResponse<T>>(pending)
  expect(JSON.stringify(result)).not.toContain('private-marker')
  return result
}

test('filtered AI and audit downloads keep the newest 10000 and 5000 rows with no private text', async ({ page }) => {
  test.setTimeout(150_000)
  const start = addHistory()
  const latest = (kind: string) =>
    fixtureSql(
      `SELECT description FROM audit_logs WHERE action_type='${kind}_EXPORTED' ORDER BY id DESC LIMIT 1`,
    ).trim()
  const next = page.locator('nav .pagination-pages button').last()
  const previous = page.locator('nav .pagination-pages button').first()
  const usage = (action: () => Promise<unknown>) =>
    readPage<AdminAiUsageLogResponse>(page, '/admin/ai/usage-logs', action)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/usage')
  const feature = page.locator('select[id$="-feature"]')
  const result = page.locator('select[id$="-result"]')
  const role = page.locator('select[id$="-role"]')
  const usageLimit = page.locator('[id$="-export-limit"]')
  await expect(usageLimit).toContainText('10,000')
  const features = [
    'XIAOMEI_CONVERSATION',
    'QUIZ_GENERATOR',
    'STORY_GENERATOR',
    'PRACTICE_CHECK',
    'QUIZ_DRAFT',
    'LEARNING_PLAN',
    'CHAT_TUTOR',
  ]
  await expect(feature.locator('option')).toHaveCount(features.length + 1)
  for (const key of features) {
    const filtered = await usage(() => feature.selectOption(key))
    const rows = Number(fixtureSql(`SELECT COUNT(*) FROM ai_usage_logs WHERE feature_key='${key}'`))
    expect(filtered.totalItems).toBe(rows)
    expect(filtered.items.every((row) => row.featureKey === key)).toBe(true)
    await expect(feature).toHaveValue(key)
  }
  for (const key of ['SUCCESS', 'UNAVAILABLE', 'FAILED']) {
    const filtered = await usage(() => result.selectOption(key))
    const rows = Number(
      fixtureSql(`SELECT COUNT(*) FROM ai_usage_logs WHERE feature_key='CHAT_TUTOR' AND status='${key}'`),
    )
    expect(filtered.totalItems).toBe(rows)
    expect(filtered.items.every((row) => row.status === key)).toBe(true)
  }
  const filtered = await usage(() => role.selectOption('STUDENT'))
  expect(filtered.totalItems).toBeGreaterThanOrEqual(10005)
  expect(filtered.items).toHaveLength(10)
  const second = await usage(() => next.click())
  expect(second.page).toBe(1)
  expect(second.items[0]?.id).not.toBe(filtered.items[0]?.id)
  await expect(previous).toBeEnabled()
  const back = await usage(() => previous.click())
  expect(back.items).toEqual(filtered.items)
  await expect(previous).toBeDisabled()
  const detail = page.locator('[data-testid^="admin-ai-error-toggle-"]').first()
  await detail.click()
  await expect(page.locator('.admin-ai-log-detail')).toBeVisible()
  await detail.click()
  await expect(page.locator('.admin-ai-log-detail')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('private-marker')
  const output = await downloadCsvRows(page)
  expect(output.some((line) => line.includes('private-marker'))).toBe(false)
  expect(output[0]).toBe('Time,Role,Feature,Result')
  expect(output).toHaveLength(10001)
  expect(output.slice(1).every((row) => /^[^,]+,STUDENT,CHAT_TUTOR,FAILED$/.test(row))).toBe(true)
  const dates = output.slice(1).map((line) => Date.parse(line.split(',')[0] ?? ''))
  expect(dates.every((date, i) => Number.isFinite(date) && (!i || date <= (dates[i - 1] ?? 0)))).toBe(true)
  expect(output.at(-1)).toMatch(/,STUDENT,CHAT_TUTOR,FAILED$/)
  expect(output.join(' ')).not.toContain('Provider answered with HTTP 503.')
  expect(latest('AI_USAGE_LOG')).toContain('10000 AI usage log rows')
  const none = await usage(() => role.selectOption('ADMIN'))
  expect(none.totalItems).toBe(0)
  await expect(usageLimit).toHaveCount(0)
  await usage(() => page.getByTestId('admin-ai-usage-clear').click())
  await expect(usageLimit).toBeVisible()
  for (const control of [feature, result, role]) await expect(control).toHaveValue('')

  // Returning one field to All keeps the other two in force, independently of Clear all.
  await usage(() => feature.selectOption('CHAT_TUTOR'))
  await usage(() => result.selectOption('FAILED'))
  await usage(() => role.selectOption('STUDENT'))
  for (const [control, where] of [
    [feature, "status='FAILED' AND user_role='STUDENT'"],
    [result, "user_role='STUDENT'"],
    [role, '1=1'],
  ] as const) {
    const expanded = await usage(() => control.selectOption(''))
    await expect(control).toHaveValue('')
    expect(expanded.page).toBe(0)
    expect(expanded.totalItems).toBe(Number(fixtureSql('SELECT COUNT(*) FROM ai_usage_logs WHERE ' + where)))
    await expect(page.locator('.admin-ai-usage tbody tr').first()).toBeVisible()
  }

  const audit = (action: () => Promise<unknown>) => readPage<AuditEntry>(page, '/admin/audit-logs', action)
  await audit(() => page.goto('/admin/audit-log'))
  const logLimit = page.locator('#admin-audit-export-limit')
  await expect(logLimit).toContainText('5,000')
  const row = page.getByTestId('admin-audit-row')
  const keyword = page.getByTestId('admin-audit-search')
  await audit(() => keyword.fill('Volume_target'))
  const allDates = await audit(() => page.getByTestId('admin-audit-action').selectOption('ADMIN_CLASS_CREATE'))
  expect(allDates.totalItems).toBe(5007)
  const from = await audit(() => page.getByTestId('admin-audit-from').fill('2025-06-01'))
  expect(from.totalItems).toBe(5006)
  const to = await audit(() => page.getByTestId('admin-audit-to').fill('2025-06-01'))
  expect(to.totalItems).toBe(5005)
  const selections = await audit(() => page.locator('#admin-audit-actor').fill('ADMIN@fyp.local'))
  expect(selections.totalItems).toBe(5005)
  expect(selections.items).toHaveLength(10)
  expect(selections.items[0]?.targetLabel).toBe('Volume_target 5005')
  await expect(row.first()).toContainText('Volume_target 5005')
  const more = await audit(() => next.click())
  expect(more.page).toBe(1)
  await expect(row.first()).toContainText('Volume_target 4995')
  const entries = await downloadCsvRows(page)
  expect(entries).toHaveLength(5001)
  expect(entries[0]).toBe('Time,Action,Category')
  // The description, actor and target stay out of the export. The fixture creates one event per second.
  expect(
    entries.slice(1).every((entry, i) => {
      const [time, ...columns] = entry.split(',')
      return Date.parse(time!) === start + (5005 - i) * 1000 && columns.join(',') === 'ADMIN_CLASS_CREATE,CONTENT'
    }),
  ).toBe(true)
  expect(entries.join(' ')).not.toMatch(/Volume line|Volume_target|admin@fyp\.local|vol-\d+/i)
  expect(latest('AUDIT_LOG')).toContain('5000 audit log rows')
  await row.first().getByRole('button').click()
  const panel = page.getByTestId('admin-audit-drawer')
  await expect(panel).toBeVisible()
  const current = page.url()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await saveLanguage(page, '中文', 'zh-CN')
  await page.goto(current)
  await expect(panel.getByTestId('admin-audit-recorded')).toHaveText('Volume line 4995')
  await page.keyboard.press('Escape')
  await expect(row.first()).toContainText('Volume_target 4995')
  const noMatches = await audit(() => keyword.fill('Volume%target'))
  expect(noMatches.totalItems).toBe(0)
  await expect(logLimit).toHaveCount(0)
  const reset = await audit(() => page.getByTestId('admin-audit-clear').click())
  expect(reset.totalItems).toBeGreaterThan(5005)
  await expect(keyword).toHaveValue('')
  await expect(row).toHaveCount(10)
  expect(requireFixture(reset.items[0], 'language audit entry').actionType).toBe('PROFILE_UPDATED')
  expect(reset.items.slice(1, 3).map((item) => item.actionType)).toEqual([
    'AUDIT_LOG_EXPORTED',
    'AI_USAGE_LOG_EXPORTED',
  ])
  await saveLanguage(page, 'EN', 'en')
})

test('every directory filter and observed audit action matches the returned page and displayed rows, including clearing', async ({
  page,
}) => {
  test.setTimeout(200_000)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/dashboard')
  const fields = [
    ['/admin/users', 'users', 'admin-users-role', 'role', 'admin-users-row', 2],
    ['/admin/users', 'users', 'admin-users-account', 'active', 'admin-users-row', 3],
    ['/admin/content', 'classes', 'admin-classes-type', 'type', 'admin-classes-row', 2],
    ['/admin/content', 'classes', 'admin-classes-status', 'status', 'admin-classes-row', 4],
    ['/admin/content/practice', 'practice-sets', 'library-type', 'type', 'library-row', 2],
    ['/admin/content/practice', 'practice-sets', 'library-status', 'status', 'library-row', 4],
    [
      '/admin/content/learning-path',
      'learning-path/level-check-questions',
      'level-check-status',
      'status',
      'question-row',
      5,
    ],
    ['/admin/audit-log', 'audit-logs', 'admin-audit-action', 'actionType', 'admin-audit-row', 1],
  ] as const
  type Row = Record<string, string | boolean | number>
  for (const [path, api, field, key, rowId, column] of fields) {
    const loaded = () => waitForApi(page, 'GET', '/admin/' + api)
    const initial = loaded()
    await page.goto(path)
    const all = await resultOf<PageResponse<Row>>(initial)
    const rows = page.getByTestId(rowId)
    await expect(rows).toHaveCount(all.items.length)
    const filter = page.locator('#' + field)
    await expect(filter).toHaveValue('')
    await expect(filter.locator('option').nth(1)).toBeAttached()
    const options = await filter
      .locator('option')
      .evaluateAll((items) => items.map((o) => ({ value: o.getAttribute('value')!, label: o.textContent!.trim() })))
    expect(options[0]?.value).toBe('')
    let total = 0
    for (const { value, label } of [...options.slice(1), options[0]!]) {
      await test.step(field + ' ' + (value || 'all'), async () => {
        const ready = loaded()
        await filter.selectOption(value)
        const response = await ready
        const query = new URL(response.url()).searchParams
        const wanted = key === 'active' ? value === 'ACTIVE' : value
        const sent = field === 'library-type' ? value.toLowerCase().replace('_', '-') : String(wanted)
        expect(query.get(key)).toBe(value ? sent : null)
        const list = await resultOf<PageResponse<Row>>(response)
        expect(list.page).toBe(all.page)
        await expect(filter).toHaveValue(value)
        await expect(rows).toHaveCount(list.items.length)
        if (value) {
          total += list.totalItems
          expect(list.items.every((item) => item[key] === wanted)).toBe(true)
          if (!list.items.length) {
            expect(list.totalItems).toBe(0)
            await expect(
              page.getByTestId(rowId === 'question-row' ? 'questions-clear' : rowId.replace('-row', '-clear')),
            ).toBeVisible()
          } else {
            const shown = rows.locator(`td:nth-child(${column})` + (key === 'actionType' ? ' strong' : ''))
            await expect(shown).toContainText(list.items.map(() => label))
            if (key === 'actionType') {
              expect(value).toMatch(/^[A-Z0-9_]+$/)
              expect(Number(fixtureSql(`SELECT COUNT(*) FROM audit_logs WHERE action_type='${value}'`))).toBe(
                list.totalItems,
              )
            }
          }
        } else {
          expect(list.totalItems).toBe(all.totalItems)
          expect(list.items.map((r) => r.id)).toEqual(all.items.map((r) => r.id))
        }
      })
    }
    expect(total, field).toBe(all.totalItems)
  }
})
