import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

import type { AiHelperStatus, PracticeCheckResult } from '../src/types/ai'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { useLocalSpeech, useSyntheticRecording } from './localSpeech'
import { expect, failedWith, registerStudent, requireFixture, resultOf, signIn, test, vary } from './support'

const limit = 10 * 1024 * 1024
const target = '山好'
const checks = '/api/v1/ai/practice-checks'

// Mono 16-bit, 16 kHz, non-musical calibration noise. A standards-compliant JUNK chunk
// can bring the same recording right up to the size limit without adding any sound.
function wave(seconds: number, audible = true, fileSize?: number) {
  const bytes = seconds * 32000
  const buffer = Buffer.alloc(fileSize ?? 44 + bytes)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(16000, 24)
  buffer.writeUInt32LE(32000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  const chunk = buffer.length - bytes - 8
  if (chunk > 36) {
    buffer.write('JUNK', 36)
    buffer.writeUInt32LE(chunk - 44, 40)
  }
  buffer.write('data', chunk)
  buffer.writeUInt32LE(bytes, chunk + 4)
  if (audible) for (let i = chunk + 8; i < buffer.length; i += 2) buffer.writeInt16LE(((i * 1297) % 2048) - 1024, i)
  return buffer
}

async function submit(page: Page, timeout = 30_000) {
  const sent = page.waitForResponse(
    (response) => new URL(response.url()).pathname === checks && response.request().method() === 'POST',
    { timeout },
  )
  await page.locator('.ai-check-form button[type=submit]').click()
  return resultOf<PracticeCheckResult>(sent)
}

async function verifiedScore(page: Page, result: PracticeCheckResult) {
  expect(result.status).toBe('SUCCESS')
  const saved = requireFixture(result.check, 'saved recording')
  expect(saved).toMatchObject({
    type: 'RECORDING',
    score: 79,
    targetText: target,
    pronunciation: { accuracy: 84, fluency: 80, completeness: 75 },
  })
  const score = page.getByTestId('ai-check-result')
  for (const field of ['79', '84', '80', '75', 'Accuracy', 'Fluency', 'Completeness'])
    await expect(score).toContainText(field)
  const fromDatabase = fixtureSql(
    `SELECT target_text,score,check_type,pronunciation IS NOT NULL FROM ai_practice_checks WHERE id=${saved.id} AND deleted_at IS NULL`,
  )
  expect(fromDatabase.trim()).toBe(target + '\t79\tRECORDING\t1')
  return saved
}

test('browser microphone, WAV and MP3 use real decoding, retain lesson scores and restore only within the undo window', async ({
  page,
  expectedConsoleErrors,
}, info) => {
  test.setTimeout(165_000)
  const spoken = await useLocalSpeech(page)
  await useSyntheticRecording(page)
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/1/lessons/1')
  await expect(page.locator('.key-phrase-chinese').first()).toBeVisible()
  await page.goto('/student/ai/voice')
  const form = page.locator('.ai-check-form')
  const input = form.locator('input[type=file]')
  await form.locator('select').selectOption('1')
  await form.locator('input.cjk-text').fill(target)
  await page.getByTestId('ai-record').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('ai-recorder-status')).toContainText(/0:0[1-9]/)
  await page.getByTestId('ai-record-stop').click()
  await expect(form.locator('.ai-recording')).toBeVisible()
  const first = await verifiedScore(page, await submit(page))
  expect(first.lessonTitle).toContain('Meeting Classmates')
  expect(first.pronunciation?.toneComparisons).toEqual([
    { text: '山', expectedTone: 1, detectedTone: 4 },
    { text: '好', expectedTone: 3, detectedTone: 3 },
  ])
  const result = page.getByTestId('ai-check-result')
  await expect(result).toContainText('Aim for tone 1. This sounded like tone 4.')
  await result.getByRole('button', { name: 'Listen', exact: true }).click()
  await expect.poll(() => spoken.at(-1)).toBe(target)
  await result.getByRole('button', { name: 'Stop', exact: true }).click()
  await result.getByRole('button', { name: 'Try again' }).click()
  const source = info.outputPath('calibration.wav')
  const mp3 = info.outputPath('calibration.mp3')
  writeFileSync(source, wave(1))
  execFileSync(process.env.AI_FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', source, mp3])
  const ids = [first.id]
  for (const file of [
    { name: 'exact.wav', mimeType: 'audio/wav', buffer: wave(60, true, limit) },
    { name: 'short.mp3', mimeType: 'audio/mpeg', buffer: readFileSync(mp3) },
  ]) {
    const linkLesson = file.name === 'exact.wav'
    const lesson = form.locator('select')
    await lesson.selectOption('1')
    if (!linkLesson) await lesson.selectOption({ index: 0 })
    await form.locator('input.cjk-text').fill(target)
    await input.setInputFiles(file)
    const saved = await verifiedScore(page, await submit(page))
    expect(saved.lessonTitle).toBe(linkLesson ? 'Meeting Classmates' : null)
    expect(fixtureSql(`SELECT lesson_id FROM ai_practice_checks WHERE id=${saved.id}`).trim()).toBe(
      linkLesson ? '1' : 'NULL',
    )
    ids.push(saved.id)
    await result.getByRole('button', { name: 'Try again' }).click()
  }
  expect(new Set(ids).size).toBe(3)
  await page.reload()
  const items = page.locator('.ai-check-item').filter({ hasText: target })
  await expect(items).toHaveCount(3)
  const detail = page.locator('[role=dialog]').filter({ has: page.locator('.ai-check-detail') })
  await items.first().getByRole('button').click()
  await expect(detail).toContainText('Aim for tone 1.')
  await expect(detail).not.toContainText('Meeting Classmates')
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await items.last().getByRole('button').click()
  await expect(detail).toContainText('Meeting Classmates')
  await expect(detail).toContainText('Aim for tone 1.')
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  await expect(items).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(items).toHaveCount(3)
  expect(
    fixtureSql(`SELECT COUNT(*) FROM ai_practice_checks WHERE id IN (${ids.join(',')}) AND deleted_at IS NULL`).trim(),
  ).toBe('3')
  await items.last().getByRole('button').click()
  await detail.locator('.overlay-footer .btn-danger-soft').click()
  await expect(items).toHaveCount(2)
  // Fast-forward only the deleted fixture. The real server must reject even a still-visible Undo action.
  fixtureSql(
    `UPDATE ai_practice_checks SET deleted_at=NOW()-INTERVAL 11 MINUTE WHERE id=${first.id} AND deleted_at IS NOT NULL`,
  )
  expectedConsoleErrors.push(failedWith(404))
  const expired = page.waitForResponse('**/ai/practice-checks/' + first.id + '/restore')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await expired).status()).toBe(404)
  await expect(page.getByTestId('toast')).toContainText('Practice check was not found.')
  await page.reload()
  await expect(items).toHaveCount(2)
  expect(fixtureSql(`SELECT COUNT(*) FROM ai_practice_checks WHERE id=${first.id}`).trim()).toBe('0')
})

test('invalid, silent and overlong recordings leave the learner without a score until a valid retry', async ({
  page,
}) => {
  test.setTimeout(140_000)
  await page.addInitScript(() =>
    Object.defineProperty(globalThis, 'MediaRecorder', { value: undefined, configurable: true }),
  )
  const learner = await registerStudent(page, 'Recording Review', 'voice-retry')
  const count = () =>
    fixtureSql(
      `SELECT COUNT(*) FROM ai_practice_checks c JOIN users u ON u.id=c.student_user_id WHERE u.email='${learner.email}'`,
    ).trim()
  await page.goto('/student/ai/voice')
  const form = page.locator('.ai-check-form')
  const field = form.locator('input.cjk-text')
  const input = form.locator('input[type=file]')
  await expect(page.getByTestId('ai-record')).toHaveCount(0)
  await expect(form).toContainText('Choose an audio file instead.')
  await field.fill(target)
  let attempts = 0
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === checks) attempts++
  })
  for (const file of [
    { name: 'empty.wav', buffer: Buffer.alloc(0), mimeType: 'audio/wav' },
    { name: 'text.txt', buffer: Buffer.from('text'), mimeType: 'text/plain' },
    { name: 'over.wav', buffer: Buffer.alloc(limit + 1), mimeType: 'audio/wav' },
  ]) {
    await input.setInputFiles(file)
    await expect(form.locator('.field-error[role=alert]').first()).toBeVisible()
    await expect(form.locator('button[type=submit]')).toBeDisabled()
    await form.locator('.file-field-row > button').click()
    await expect(input).toHaveValue('')
  }
  expect(attempts).toBe(0)
  for (const [name, buffer] of [
    ['silent.wav', wave(1, false)],
    ['long.wav', wave(301)],
  ] as const) {
    await input.setInputFiles({ name, mimeType: 'audio/wav', buffer })
    const response = await submit(page)
    expect(response.status).toBe('FAILED')
    expect(response.check).toBeNull()
    await expect(form.locator('.callout[role=alert]')).toBeVisible()
    await expect(page.getByTestId('ai-check-result')).toHaveCount(0)
    expect(count()).toBe('0')
  }
  await input.setInputFiles({ name: 'valid.wav', buffer: wave(1), mimeType: 'audio/wav' })
  await verifiedScore(page, await submit(page))
  expect(attempts).toBe(3)
  expect(count()).toBe('1')
})

test('a five-minute recording streams to the local speech provider and returns its aggregate score', async ({
  page,
}) => {
  test.setTimeout(420_000)
  await registerStudent(page, 'Long Recording', 'voice-stream')
  await page.goto('/student/ai/voice')
  const form = page.locator('.ai-check-form')
  await form.locator('input.cjk-text').fill(target)
  await form
    .locator('input[type=file]')
    .setInputFiles({ name: 'maximum.wav', buffer: wave(300), mimeType: 'audio/wav' })
  const saved = await verifiedScore(page, await submit(page, 390_000))
  expect(saved.pronunciation).toMatchObject({ issues: [], toneComparisons: [] })
  const result = page.getByTestId('ai-check-result')
  await expect(result.locator('.ai-tone-diagram, .ai-tips')).toHaveCount(0)
  await page.reload()
  const item = page.locator('.ai-check-item').filter({ hasText: target })
  await expect(item).toContainText(String(saved.score))
  await item.getByRole('button').click()
  const detail = page.locator('[role=dialog]').filter({ has: page.locator('.ai-check-detail') })
  await expect(detail.locator('.kv-list dd').last()).toContainText(String(saved.score))
  await expect(detail.locator('.ai-subscores dd')).toHaveText(['84 / 100', '80 / 100', '75 / 100'])
  await expect(detail.locator('.ai-tone-diagram, .ai-tips')).toHaveCount(0)
})

test('a desktop recording above the advertised upload limit can be removed and replaced after reloading', async ({
  page,
}) => {
  await useSyntheticRecording(page)
  const user = await registerStudent(page, 'Recorder Limits', 'voice-limit')
  const countChecks = () =>
    fixtureSql(
      `SELECT COUNT(*) FROM ai_practice_checks a JOIN users u ON a.student_user_id=u.id WHERE u.email='${user.email}'`,
    ).trim()
  let writes = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === checks) writes++
  })
  // Vary only the advertised byte cap for this view. The real 10 MiB boundary has its own file cases.
  await vary<AiHelperStatus>(page, 'ai/status', { audioUploadMaxBytes: 1024 }, { times: 1 })
  await page.goto('/student/ai/voice')
  const form = page.locator('.ai-check-form')
  await form.locator('input.cjk-text').fill(target)
  await page.getByTestId('ai-record').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('ai-recorder-status')).toContainText(/0:0[1-9]/)
  await page.getByTestId('ai-record-stop').click()
  const alert = form.locator('.field-error[role=alert]')
  await expect(alert).toContainText('Use a file up to')
  await expect(form.locator('button[type=submit]')).toBeDisabled()
  await form.locator('.ai-recording').getByRole('button', { name: 'Remove' }).click()
  await expect(alert).toHaveCount(0)
  await expect(form.locator('.ai-recording')).toHaveCount(0)
  expect(writes).toBe(0)
  expect(countChecks()).toBe('0')
  await page.reload()
  await form.locator('input.cjk-text').fill(target)
  await form.locator('input[type=file]').setInputFiles({ name: 'new.wav', mimeType: 'audio/wav', buffer: wave(1) })
  const saved = await verifiedScore(page, await submit(page))
  expect(writes).toBe(1)
  expect(countChecks()).toBe('1')
  await page.reload()
  await expect(page.locator('.ai-check-item').filter({ hasText: target })).toContainText(String(saved.score))
})
