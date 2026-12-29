import { setTimeout as wait } from 'node:timers/promises'

import type { Page } from '@playwright/test'

import type { AiHelperStatus, PracticeCheckResult, XiaomeiSummary } from '../src/types/ai'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { model, startProvider, stopProvider } from './localProvider'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  postponeSetup,
  registerStudent,
  requireFixture,
  resetNextRequest,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

// The dedicated stack uses two requests per platform day. Nothing advances the clocks or edits a counter.
test.beforeAll(startProvider)
test.afterAll(stopProvider)

async function openHelper(page: Page) {
  await postponeSetup(page)
  const status = page.waitForResponse('**/api/v1/ai/status')
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  const initial = await resultOf<AiHelperStatus>(status)
  expect(initial).toMatchObject({ usedToday: 0, dailyLimit: 2 })
  return initial.dailyQuotaResetsAt
}

function usage(owner: number) {
  return fixtureSql('SELECT usage_day, day_count FROM ai_usage_quota_counters WHERE user_id=' + owner).trim()
}

test('daily limits reset on open screens, then Undo expires for a real conversation note and handwriting score', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(1_050_000)
  const peer = otherDevice.page
  const learner = await registerStudent(page, 'Midnight Speaker', 'boundary-talk')
  const speaker = userId(learner.email)
  const resetAt = await openHelper(page)
  const summary = page.getByTestId('ai-talk-summary')
  const retry = summary.getByRole('button', { name: 'Try again' })
  const blocked = page.getByTestId('ai-blocked')
  const peerBlocked = peer.getByTestId('ai-blocked')
  const tabs = peer.getByRole('navigation', { name: 'AI Helper sections' })

  await test.step('Use the final reply, then recover a failed memory read without charging a summary', async () => {
    const input = page.locator('.ai-talk-type input')
    const keyboard = page.getByTestId('ai-talk-type-instead')
    await expect(input.or(keyboard)).toBeVisible()
    if (await keyboard.isVisible()) await keyboard.click()
    for (const [question, reply] of [
      ['你好', '你喝什么？'],
      ['我喝茶', '好喝吗？'],
    ] as const) {
      await input.fill(question)
      await input.press('Enter')
      await expect(page.getByTestId('ai-talk-line')).toHaveText(reply)
    }
    await expect(blocked.locator('time')).toHaveAttribute('datetime', resetAt)
    await expect(page.getByTestId('ai-requests-today')).toContainText('2 of 2 requests today')
    expectedConsoleErrors.push(CONNECTION_RESET)
    await resetNextRequest(page, '**/ai/conversation/memory')
    await page.getByTestId('ai-talk-end').click()
    await expect(summary).toContainText('Summaries aren’t available right now.')
    await expect(summary.locator('.field-error')).toBeVisible()
    const memory = page.waitForResponse('**/ai/conversation/memory')
    await retry.click()
    expect(await resultOf(memory)).toEqual([])
    await expect(summary.locator('.field-error')).toHaveCount(0)
    await page.getByTestId('ai-check-availability').click()
    await expect(page.getByTestId('ai-still-unavailable')).toBeVisible()
    await expect(summary.locator('.ai-transcript')).toContainText('我喝茶')
    expect(model.requests).toHaveLength(2)
  })

  const tonight = usage(speaker).split('\t')[0]!
  expect(usage(speaker)).toBe(tonight + '\t2')
  const tomorrow = new Date(Date.parse(tonight) + 86_400_000).toISOString().slice(0, 10)
  await signIn(peer, E2E_ACCOUNTS.admin)
  await sidebar(peer).getByRole('link', { name: /^AI\b/ }).click()
  await peer.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' }).click()
  const video = peer.getByTestId('ai-provider-LIVE_VIDEO')
  await video.getByTestId('ai-provider-source-CUSTOM').check()
  await video.getByLabel(/^Tavus deployment ID/).fill('local-midnight')
  await saveAndWait(video.getByTestId('ai-provider-save'))
  await signOut(peer, E2E_ACCOUNTS.admin)
  const writer = await registerStudent(peer, 'Midnight Writer', 'boundary-quiz')
  const owner = userId(writer.email)
  expect(await openHelper(peer)).toBe(resetAt)
  const form = peer.locator('.ai-maker-form')
  const submit = form.locator('button[type=submit]')
  await test.step('Reach the same limit across quiz and story, then visit Talk without starting a live call', async () => {
    await tabs.getByRole('link', { name: 'Quick quiz' }).click()
    await form.locator('input').fill('Greetings')
    await form.locator('select').selectOption('1')
    await submit.click()
    const quiz = peer.getByTestId('ai-quiz-result')
    await quiz.getByText('你好', { exact: true }).click()
    await quiz.getByRole('button', { name: 'Check answers' }).click()
    await expect(quiz).toContainText('1 of 1 correct')
    expect(usage(owner)).toBe(tonight + '\t1')
    await tabs.getByRole('link', { name: 'Story' }).click()
    await form.locator('input').fill('Morning tea')
    await submit.click()
    await expect(peer.locator('.ai-story-line')).toHaveCount(4)
    await expect(peerBlocked).toContainText('You’ve used all 2 daily AI requests.')
    await expect(submit).toBeDisabled()
    await tabs.getByRole('link', { name: 'Ask SparkBot' }).click()
    await peer.getByTestId('quota-live-call').click()
    await expect(peer).toHaveURL('/student/ai/talk')
    await expect(peer.getByRole('button', { name: 'Start a live call with Xiaomei' })).toBeEnabled()
    await expect(peer.locator('.ai-talk-live, tavus-embed, iframe')).toHaveCount(0)
    await tabs.getByRole('link', { name: 'Quick quiz' }).click()
    await expect(submit).toBeDisabled()
    expect(usage(owner)).toBe(tonight + '\t2')
    expect(model.requests).toHaveLength(4)
    expect(Date.now()).toBeLessThan(Date.parse(resetAt))
  })

  await test.step('Observe the platform midnight, generate the waiting summary and continue the quiz', async () => {
    const reset = await page.waitForResponse(
      async (response) => {
        if (!response.url().endsWith('/ai/status')) return false
        return (await resultOf<AiHelperStatus>(response)).usedToday === 0
      },
      { timeout: 300_000 },
    )
    expect(Date.now()).toBeGreaterThanOrEqual(Date.parse(resetAt))
    const status = await resultOf<AiHelperStatus>(reset)
    expect(Date.parse(status.dailyQuotaResetsAt) - Date.parse(resetAt)).toBe(86_400_000)
    await expect(blocked).toHaveCount(0)
    await expect(peerBlocked).toHaveCount(0)
    await expect(submit).toBeEnabled()
    await expect(summary.locator('.ai-transcript')).toContainText('好喝吗？')
    const generated = page.waitForResponse('**/ai/conversation/summary')
    await retry.click()
    expect((await resultOf<XiaomeiSummary>(generated)).status).toBe('SUCCESS')
    await expect(summary).toContainText('You used a complete sentence about tea.')
    await expect(summary.getByTestId('ai-memory-note')).toContainText('I drink tea.')
    expect(usage(speaker)).toBe(tomorrow + '\t1')
    await form.locator('input').fill('Review tea tomorrow')
    await submit.click()
    await expect(peer.getByTestId('ai-quiz-result')).toContainText('Which word means tea?')
    expect(usage(owner)).toBe(tomorrow + '\t1')
    expect(model.requests).toHaveLength(6)
  })

  // Both windows have an action that stays visible while hovered. Wait in parallel for each real
  // ten-minute server window to expire. Keep the two unrelated items isolated by learner.
  const note = summary.getByTestId('ai-memory-note')
  const forgotten = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && /\/conversation\/memory\/\d+$/.test(r.url()),
  )
  await note.getByRole('button').click()
  expect(await resultOf(forgotten)).toEqual([])
  const undoNote = page.getByRole('button', { name: 'Undo', exact: true })
  await undoNote.hover()
  const memoryRows = () =>
    fixtureSql('SELECT forgotten_at IS NOT NULL FROM xiaomei_memory_notes WHERE student_user_id=' + speaker).trim()
  expect(memoryRows()).toBe('1')
  await tabs.getByRole('link', { name: 'Pronunciation & handwriting' }).click()
  const checks = peer.locator('.ai-check-form')
  await checks.getByRole('button', { name: 'Handwriting' }).click()
  const field = checks.locator('input.cjk-text')
  await field.fill('好')
  await checks
    .locator('input[type=file]')
    .setInputFiles({ name: 'character.png', mimeType: 'image/png', buffer: await field.screenshot() })
  const assessed = peer.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/ai/practice-checks'),
  )
  await checks.locator('button[type=submit]').click()
  const score = requireFixture((await resultOf<PracticeCheckResult>(assessed)).check, 'handwriting score')
  const result = peer.getByTestId('ai-check-result')
  await expect(result).toContainText('88')
  await result.getByRole('button', { name: 'Try again' }).click()
  const item = peer.locator('.ai-check-item')
  await item.getByRole('button').click()
  const detail = peer.locator('[role=dialog]').filter({ has: peer.locator('.ai-check-detail') })
  const deleted = peer.waitForResponse('**/ai/practice-checks/' + score.id)
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  expect((await deleted).status()).toBe(200)
  const undoScore = peer.getByRole('button', { name: 'Undo', exact: true })
  await undoScore.hover()
  const scoreRows = () =>
    fixtureSql(
      'SELECT deleted_at IS NOT NULL FROM ai_practice_checks WHERE student_user_id=' + owner + ' AND id=' + score.id,
    ).trim()
  expect(scoreRows()).toBe('1')
  await expect(item).toHaveCount(0)
  await expect(note).toHaveCount(0)
  await test.step('Hold both Undo toasts for ten real minutes, then verify each expired action and its cleanup', async () => {
    await wait(12_000)
    await expect(undoNote).toBeVisible()
    await expect(undoScore).toBeVisible()
    await wait(590_000)
    expectedConsoleErrors.push(failedWith(404))
    otherDevice.expectedConsoleErrors.push(failedWith(404))
    const expiredNote = page.waitForResponse(/\/conversation\/memory\/\d+\/restore/)
    await undoNote.click()
    expect((await expiredNote).status()).toBe(404)
    await expect(summary.getByRole('alert')).toContainText('Xiaomei no longer remembers this.')
    expect(memoryRows()).toBe('')
    const expiredCheck = peer.waitForResponse('**/ai/practice-checks/' + score.id + '/restore')
    await undoScore.click()
    expect((await expiredCheck).status()).toBe(404)
    await expect(peer.getByTestId('toast')).toContainText('Practice check was not found.')
    expect(scoreRows()).toBe('')
    await page.reload()
    await page.getByTestId('ai-talk-notes').click()
    await expect(page.getByTestId('ai-talk-memory')).not.toContainText('I drink tea.')
    await peer.reload()
    await expect(peer.locator('.ai-check-form')).toBeVisible()
    await expect(item).toHaveCount(0)
    expect(usage(speaker)).toBe(tomorrow + '\t1')
    expect(usage(owner)).toBe(tomorrow + '\t2')
    expect(model.requests).toHaveLength(7)
  })
})
