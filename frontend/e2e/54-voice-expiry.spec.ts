import { setTimeout as wait } from 'node:timers/promises'

import type { PracticeCheckResult } from '../src/types/ai'
import { fixtureSql, userId } from './localDatabase'
import { useSyntheticRecording } from './localSpeech'
import { expect, failedWith, postponeSetup, registerStudent, requireFixture, resultOf, sidebar, test } from './support'

// VOICE uses the local assessment socket with real browser recording, server decoding and score storage.
// Only the input signal and provider are synthetic. The desktop, server and DB clocks run normally.
test('a recording cannot be restored after ten real minutes and a new attempt has its own score', async ({
  page,
  expectedConsoleErrors,
}) => {
  test.setTimeout(780_000)
  await useSyntheticRecording(page)
  const learner = await registerStudent(page, 'Tone Listener', 'voice-window')
  const owner = userId(learner.email)
  await postponeSetup(page)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await page
    .getByRole('navigation', { name: 'AI Helper sections' })
    .getByRole('link', { name: 'Pronunciation & handwriting' })
    .click()
  const target = '山好'
  const form = page.locator('.ai-check-form')
  const score = page.getByTestId('ai-check-result')
  const history = page.locator('.ai-check-item')
  const detail = page.locator('[role=dialog]').filter({ has: page.locator('.ai-check-detail') })
  const rows = () =>
    fixtureSql(
      'SELECT id,check_type,score,deleted_at IS NOT NULL FROM ai_practice_checks WHERE student_user_id=' + owner,
    ).trim()
  const usage = () =>
    fixtureSql(
      "SELECT COUNT(*),SUM(status='SUCCESS' AND provider_name='tencent-soe' AND feature_key='PRACTICE_CHECK') FROM ai_usage_logs WHERE user_id=" +
        owner,
    ).trim()
  async function record() {
    await form.locator('input.cjk-text').fill(target)
    await page.getByTestId('ai-record').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('ai-recorder-status')).toContainText(/0:0[1-9]/)
    await page.getByTestId('ai-record-stop').click()
    await expect(form.locator('.ai-recording')).toBeVisible()
    const sent = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/ai/practice-checks',
    )
    await form.locator('button[type=submit]').click()
    const result = await resultOf<PracticeCheckResult>(sent)
    expect(result.status).toBe('SUCCESS')
    const saved = requireFixture(result.check, 'recording score')
    expect(saved).toMatchObject({
      type: 'RECORDING',
      targetText: target,
      score: 79,
      pronunciation: { accuracy: 84, fluency: 80, completeness: 75 },
    })
    await expect(score).toContainText('Aim for tone 1. This sounded like tone 4.')
    await score.getByRole('button', { name: 'Try again' }).click()
    await expect(history).toHaveCount(1)
    await expect(history).toContainText(target)
    expect(rows()).toBe(saved.id + '\tRECORDING\t79\t0')
    return saved.id
  }
  const first = await record()
  expect(usage()).toBe('1\t1')
  await history.getByRole('button').click()
  await expect(detail).toContainText('Aim for tone 1.')
  const path = '**/ai/practice-checks/' + first
  const removed = page.waitForResponse(path)
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  expect((await removed).status()).toBe(200)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.hover()
  const start = Date.now()
  expect(rows()).toBe(first + '\tRECORDING\t79\t1')
  await expect(history).toHaveCount(0)

  await test.step('Keep Undo visible on hover for more than ten real minutes without shifting any timestamps', async () => {
    await wait(12_000)
    await expect(undo).toBeVisible()
    await wait(590_000)
    expect(Date.now() - start).toBeGreaterThanOrEqual(600_000)
    expectedConsoleErrors.push(failedWith(404))
    const expired = page.waitForResponse(path + '/restore')
    await undo.click()
    expect((await expired).status()).toBe(404)
    await expect(page.getByTestId('toast')).toContainText('Practice check was not found.')
    expect(rows()).toBe('')
    expect(usage()).toBe('1\t1')
  })
  await page.reload()
  await expect(form).toBeVisible()
  await expect(history).toHaveCount(0)
  const second = await record()
  expect(second).not.toBe(first)
  await page.reload()
  await expect(history).toHaveCount(1)
  await history.getByRole('button').click()
  await expect(detail.locator('.ai-subscores dd')).toHaveText(['84 / 100', '80 / 100', '75 / 100'])
  await expect(detail).toContainText('Aim for tone 1.')
  expect(rows()).toBe(second + '\tRECORDING\t79\t0')
  expect(usage()).toBe('2\t2')
})
