import { setTimeout as wait } from 'node:timers/promises'

import type { Page } from '@playwright/test'

import type { AdminAiSettings } from '../src/types/ai'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { CONFLICT, expect, resultOf, signIn, test } from './support'

const path = '/admin/ai/settings'
const endpoint = '/api/v1' + path
const field = (page: Page) => page.getByLabel(/^AI notice text/)
const save = (page: Page) => page.locator('.admin-ai-save')
const notice = () =>
  fixtureSql("SELECT setting_value FROM system_settings WHERE setting_key='ai_disclaimer_text'").trim()
const count = () =>
  Number(
    fixtureSql(
      "SELECT COUNT(*) FROM audit_logs WHERE action_type='ADMIN_PLATFORM_SETTINGS_UPDATED' AND target_type='SYSTEM_SETTING'",
    ),
  )

async function submit(page: Page, expected: 200 | 409, renew: boolean) {
  const chain: string[] = []
  const done = page.waitForResponse((r) => {
    const status = r.status()
    const url = new URL(r.url()).pathname
    if (url === '/api/v1/auth/refresh') chain.push('refresh ' + status)
    if (url !== endpoint || r.request().method() !== 'PUT') return false
    chain.push('save ' + status)
    return status !== 401
  })
  await save(page).click()
  const receipt = await done
  expect(chain).toEqual(renew ? ['save 401', 'refresh 200', 'save ' + expected] : ['save ' + expected])
  if (expected === 200) {
    expect((await resultOf<AdminAiSettings>(receipt)).aiNoticeText).toBe(await field(page).inputValue())
    await expect(save(page)).toBeDisabled()
  }
}

test('two long-lived settings drafts renew once each without duplicating a save or bypassing revision checks', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(1_100_000)
  const peer = otherDevice.page
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  const first = 'Bring any uncertain corrections to your teacher before the next class.'
  const second = 'Let your teacher check this explanation before using it in class.'
  const original = notice()
  const baseline = count()
  for (const [device, draft] of [
    [page, first],
    [peer, second],
  ] as const) {
    await signIn(device, E2E_ACCOUNTS.admin, path)
    await expect(field(device)).toHaveValue(original)
    await field(device).fill(draft)
    await expect(save(device)).toBeEnabled()
  }
  // Let both ordinary 15-minute access tokens expire. Both seven-day refresh cookies stay valid.
  await wait(905_000)
  expect(count()).toBe(baseline)
  await submit(page, 200, true)
  expect(notice()).toBe(first)
  expect(count()).toBe(baseline + 1)
  await submit(peer, 409, true)
  await expect(field(peer)).toHaveValue(second)
  await expect(save(peer)).toBeDisabled()
  expect(notice()).toBe(first)
  expect(count()).toBe(baseline + 1)
  await peer.locator('.data-notice button').click()
  await expect(field(peer)).toHaveValue(first)
  await field(peer).fill(second)
  await submit(peer, 200, false)
  expect(notice()).toBe(second)
  expect(count()).toBe(baseline + 2)
  await page.reload()
  await expect(field(page)).toHaveValue(second)
  await field(page).fill(original)
  await submit(page, 200, false)
  expect(count()).toBe(baseline + 3)
  await peer.reload()
  await expect(field(peer)).toHaveValue(original)
  expect(notice()).toBe(original)
})
