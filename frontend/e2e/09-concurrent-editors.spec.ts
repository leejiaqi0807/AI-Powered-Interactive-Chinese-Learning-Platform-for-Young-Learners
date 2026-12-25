import type { Page } from '@playwright/test'

import type { SupportMessage, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { CONFLICT, CONNECTION_RESET, expect, requiredAttribute, signIn, test, vary } from './support'

test.use({ actionTimeout: 10000 })

test('reviewing a newer class keeps non-overlapping edits and restores the original details after verification', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const url = '/admin/content/classes/1/details'
  await signIn(page, E2E_ACCOUNTS.admin, url)
  const peer = await context.newPage()
  await peer.goto(url)
  const title = (tab: Page) => tab.getByTestId('class-title')
  const description = (tab: Page) => tab.locator('main textarea').first()
  const original = await title(page).inputValue()
  const about = await description(page).inputValue()
  const revised = 'Conversational Chinese for the campus'
  const detail = 'A description for small group activities.'
  await expect(title(peer)).toHaveValue(original)
  await title(peer).fill('A conflicting name')
  await description(peer).fill(detail)
  await title(page).fill(revised)
  await page.getByTestId('save-details').click()
  await expect(page.locator('h1')).toHaveText(revised)
  await peer.getByTestId('save-details').click()
  await peer.locator('.data-notice button').click()
  await expect(title(peer)).toHaveValue(revised)
  await expect(description(peer)).toHaveValue(detail)
  await peer.getByTestId('save-details').click()
  await expect(peer.getByTestId('save-details')).toBeDisabled()
  await expect(peer.locator('.data-notice')).toHaveCount(0)
  await page.reload()
  await expect(description(page)).toHaveValue(detail)
  await peer.close()
  await title(page).fill(original)
  await description(page).fill(about)
  await page.getByTestId('save-details').click()
  await expect(page.locator('h1')).toHaveText(original)
  await page.reload()
  await expect(title(page)).toHaveValue(original)
  await expect(description(page)).toHaveValue(about)
})

test('stale AI provider settings can load the saved source without retaining a local test key', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const url = '/admin/ai/providers'
  const card = (tab: Page) => tab.getByTestId('ai-provider-CHAT_TUTOR')
  const save = (tab: Page) => card(tab).getByTestId('ai-provider-save')
  await signIn(page, E2E_ACCOUNTS.admin, url)
  const peer = await context.newPage()
  await peer.goto(url)
  await card(peer).getByTestId('ai-provider-source-CUSTOM').check()
  await card(peer)
    .getByLabel(/^Provider/)
    .selectOption('deepseek')
  await card(peer)
    .getByLabel(/^Model/)
    .fill('deepseek-chat')
  await card(peer)
    .getByLabel(/^API key/)
    .fill('sk-e2e-fake-stale-value')
  await card(page).getByTestId('ai-provider-source-OFF').check()
  const written = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes('/ai/providers/CHAT_TUTOR'),
  )
  await save(page).click()
  expect((await written).status()).toBe(200)
  await save(peer).click()
  await card(peer).getByTestId('ai-provider-load-saved').click()
  await expect(card(peer).getByTestId('ai-provider-source-OFF')).toBeChecked()
  await expect(save(peer)).toBeDisabled()
  await card(peer).getByTestId('ai-provider-source-CUSTOM').check()
  await expect(card(peer).getByLabel(/^API key/)).toHaveValue('')
  await peer.close()
  await card(page).getByTestId('ai-provider-source-DEFAULT').check()
  await save(page).click()
  await expect(save(page)).toBeDisabled()
  await expect(card(page).getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
  await page.reload()
  await expect(card(page).getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
})

test('the external lesson link opens separately, and a failed watched marker can be retried without replaying the link', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  // Keep the browser local. Assert the real seed URL and the saved marker, not third-party playback.
  await context.route('https://www.youtube.com/**', (r) =>
    r.fulfill({ contentType: 'text/plain', body: 'External lesson test destination' }),
  )
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/1/lessons/3')
  const video = page.locator('.lesson-video-row')
  const link = video.getByRole('link')
  const destination = await requiredAttribute(link, 'href')
  expect(destination).toMatch(/^https:\/\/www\.youtube\.com\/results\?search_query=/)
  const opened = page.waitForEvent('popup')
  await link.click()
  const external = await opened
  await expect(external).toHaveURL(destination)
  await expect(external.locator('body')).toContainText('External lesson test destination')
  await external.close()
  const marker = video.getByRole('button')
  await expect(marker).toBeEnabled()
  await page.route('**/api/v1/students/classes/lessons/3/video/watched*', (r) => r.abort('connectionreset'), {
    times: 1,
  })
  await marker.click()
  await page.locator('.data-notice button').click()
  await expect(marker).toBeDisabled()
  await page.reload()
  await expect(marker).toBeDisabled()
})

test('a stale practice editor inspects the newer saved activity and cannot overwrite it', async ({
  page,
  context,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONFLICT)
  const url = '/admin/content/practice'
  await signIn(page, E2E_ACCOUNTS.admin, url)
  const initial = 'Tracing a second draft'
  const edited = 'Newer tracing title'
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-type').selectOption('TRACING')
  await page.getByTestId('editor-title').fill(initial)
  const form = page.getByTestId('set-editor')
  await form.locator('select[id$="-level"]').selectOption('2')
  await form.locator('input[id$="-chars"]').fill('水')
  await form.locator('input[id$="-strokes"]').fill('4')
  await form.locator('input[id$="-tpinyin"]').fill('shuǐ')
  await form.locator('input[id$="-tmeaning"]').fill('water')
  await page.getByTestId('editor-save').click()
  await expect(form).toBeHidden()
  const peer = await context.newPage()
  await peer.goto(url)
  for (const tab of [page, peer]) {
    await tab.getByTestId('library-row').filter({ hasText: initial }).click()
    await tab.getByTestId('set-edit').click()
    await expect(tab.getByTestId('editor-title')).toHaveValue(initial)
  }
  await peer.getByTestId('editor-title').fill('Stale title')
  await page.getByTestId('editor-title').fill(edited)
  await page.getByTestId('editor-save').click()
  await expect(form).toBeHidden()
  await peer.getByTestId('editor-save').click()
  await peer.getByRole('button', { name: 'Discard my edits and view saved activity' }).click()
  await expect(peer.getByTestId('set-details')).toContainText(edited)
  await peer.close()
  await page.reload()
  await expect(page.getByTestId('library-row').filter({ hasText: edited })).toHaveCount(1)
  await expect(page.getByTestId('library-row').filter({ hasText: 'Stale title' })).toHaveCount(0)
})

test('pending visitor delivery can be checked again and copied without resending it', async ({ page }) => {
  const draft = 'We can review the request when you reply.'
  let deliveryStatus: SupportMessage['deliveryStatus'] = 'PENDING'
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/admin/support/')) writes.push(r.url())
  })
  // No mail leaves the test. Vary the delivery state while retaining the real ticket.
  await vary<SupportRequestDetail>(page, 'admin/support/*', ({ request, messages }) => {
    if (!request.subject.includes('resetting my password')) return {}
    const reply: SupportMessage = {
      id: 9999,
      fromSupport: true,
      body: draft,
      authorName: 'Support',
      attachment: null,
      createdAt: '2026-01-05T10:45:00Z',
      deliveryStatus,
    }
    return { messages: [...messages, reply] }
  })
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  await page.getByRole('button', { name: /#1041.*resetting my password/ }).click()
  const detail = page.getByTestId('admin-support-detail')
  const refresh = detail.getByRole('button', { name: 'Refresh delivery status' })
  await expect(refresh).toBeEnabled()
  deliveryStatus = 'UNCONFIRMED'
  await refresh.click()
  await expect(refresh).toBeHidden()
  await detail.getByRole('button', { name: 'Use this reply again' }).click()
  await expect(page.getByTestId('admin-support-reply')).toHaveValue(draft)
  await expect(page.getByTestId('admin-support-send')).toBeDisabled()
  expect(writes).toEqual([])
})

test('a rejected level check restarts and an unavailable question bank returns to the saved plan', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
  await signIn(page, E2E_ACCOUNTS.student, '/student/progress/plan/level-check')
  await page.route(
    '**/api/v1/students/plan/level-check',
    (r) =>
      r.fulfill({ status: 400, json: { success: false, message: 'Start the level check again.', fieldErrors: {} } }),
    { times: 1 },
  )
  const skip = page.getByTestId('skip')
  const restart = page.getByTestId('retake-restart')
  const apply = page.getByTestId('apply-placement')
  for (let n = 0; n < 20; n++) {
    await skip.click()
    await page.getByTestId('continue').click()
    await expect(skip.or(restart).or(apply)).toBeVisible()
    if (!(await skip.isVisible())) break
  }
  if (await apply.isVisible()) await apply.click()
  await expect(restart).toBeVisible()
  await page.route(
    '**/api/v1/students/level-check/next',
    (r) => r.fulfill({ json: { success: true, data: { done: true, result: null, next: null, runToken: null } } }),
    { times: 1 },
  )
  await restart.click()
  await page.getByTestId('check-unavailable').getByRole('link').click()
  await expect(page).toHaveURL('/student/progress/plan')
  await expect(page.getByTestId('plan-stats')).toBeVisible()
})
