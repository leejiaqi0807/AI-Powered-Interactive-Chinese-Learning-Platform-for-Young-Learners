import type { SupportRequestCreated } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { CONNECTION_RESET, expect, loseNextReply, resultOf, signIn, signOut, test } from './support'

test('a published recording plays to the end and removing it from a draft leaves the live copy intact', async ({
  page,
}) => {
  const edit = '/admin/content/classes/1/lessons/1'
  const watch = '/student/classes/1/lessons/1'
  await signIn(page, E2E_ACCOUNTS.admin, edit)
  const file = page.locator('#lesson-video-file')
  await file.setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('wrong type') })
  await expect(page.locator('#lesson-video-error')).toBeVisible()
  // Simulate a browser reporting zero width for a valid recording. Upload requires explicit confirmation.
  await file.evaluate((field) => {
    const video = field.ownerDocument.defaultView.HTMLVideoElement.prototype
    const original = Object.getOwnPropertyDescriptor(video, 'videoWidth')!
    Object.defineProperty(video, 'videoWidth', {
      configurable: true,
      get() {
        Object.defineProperty(video, 'videoWidth', original)
        return 0
      },
    })
  })
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/video')) writes.push(r.url())
  })
  // 1.1 seconds of solid colour generated with FFmpeg. A real WebM keeps the media decoder in the test.
  await file.setInputFiles('e2e/fixtures/Playback.webm')
  const warning = page.locator('#lesson-video-picture')
  await expect(warning).toContainText('Playback.webm')
  expect(writes).toEqual([])
  await page.getByRole('button', { name: 'Upload this file anyway' }).click()
  await expect(warning).toBeHidden()
  expect(writes).toHaveLength(1)
  const fileRow = page.locator('.lesson-video-file')
  await expect(fileRow).toContainText('Playback')
  await page
    .locator('main a[href="' + edit + '/preview"]')
    .first()
    .click()
  await expect(page.getByRole('button', { name: 'Start quiz' })).toBeDisabled()
  const preview = page.waitForResponse((r) => /\/admin\/lessons\/1\/video\/\d+\/stream$/.test(r.url()))
  await page.getByTestId('video-play').click()
  expect((await preview).headers()['content-type']).toContain('video/webm')
  await expect.poll(() => page.locator('.lesson-video video').evaluate((el) => el.ended)).toBe(true)
  await page.getByTestId('video-close').click()
  await expect(page.getByTestId('video-play')).toBeVisible()
  expect(writes).toHaveLength(1)
  await page
    .locator('main a[href="' + edit + '"]')
    .last()
    .click()
  await expect(fileRow).toContainText('Playback')
  await page.getByTestId('open-publish').click()
  await page.getByTestId('publish-confirm').click()
  await expect(page.getByTestId('publish-dialog')).toBeHidden()
  await fileRow.getByRole('button').click()
  // An uploaded file cannot be put back, so removing it is asked first.
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(fileRow).toContainText('Playback')
  await fileRow.getByRole('button').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(fileRow).toHaveCount(0)
  await expect(page.getByTestId('open-publish')).toBeDisabled()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student, watch)
  await expect(page.locator('.lesson-video')).toContainText('Playback')
  const stream = page.waitForResponse((r) => r.url().includes('/stream'))
  const watched = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/video/watched'))
  await page.getByTestId('video-play').click()
  const response = await stream
  expect(response.ok()).toBe(true)
  expect(response.headers()['content-type']).toContain('video/webm')
  const video = page.locator('.lesson-video video')
  await expect(video).toBeVisible()
  expect((await watched).status()).toBe(200)
  await expect.poll(() => video.evaluate((el) => el.ended)).toBe(true)
  await page.locator('.lesson-video-seek').press('Home')
  await expect.poll(() => video.evaluate((el) => el.currentTime)).toBe(0)
  await video.click()
  await expect.poll(() => video.evaluate((el) => el.paused)).toBe(false)
  await page.getByTestId('video-toggle').click()
  await expect.poll(() => video.evaluate((el) => el.paused)).toBe(true)
  await page.getByTestId('video-close').click()
  await expect(page.getByTestId('video-play')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.student)
  await signIn(page, E2E_ACCOUNTS.admin, edit)
  await page.getByTestId('discard-changes').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(fileRow).toContainText('Playback')
})

test('a failed recording can be reported once after a lost receipt and answered through Support', async ({
  page,
  expectedConsoleErrors,
}) => {
  expectedConsoleErrors.push(CONNECTION_RESET)
  const lesson = '/student/classes/1/lessons/1'
  await signIn(page, E2E_ACCOUNTS.student, lesson + '?source=private-marker')
  await page.route('**/stream*', (route) => route.abort('connectionreset'), { times: 1 })
  await page.getByTestId('video-play').click()
  await expect(page.getByTestId('video-error')).toBeVisible()
  const dialog = page.getByTestId('report-problem')
  await page.getByTestId('video-report').click()
  await dialog.locator('select').selectOption('LEARNING')
  const body = page.getByTestId('report-problem-message')
  await body.fill('   ')
  await page.getByTestId('report-problem-send').click()
  await expect(dialog.getByRole('alert')).toContainText('Tell us what went wrong')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await page.getByTestId('video-report').click()
  await expect(dialog.locator('select')).toHaveValue('CLASSES')
  await expect(body).toHaveValue(/Playback/)
  let number = 0
  const endpoint = '/api/v1/users/me/support'
  await loseNextReply<SupportRequestCreated>(page, '**' + endpoint, (data) => {
    number = data.number
  })
  await page.getByTestId('report-problem-send').click()
  await expect(page.getByTestId('report-problem-error')).toContainText('Try sending it again')
  expect(number).toBeGreaterThan(0)
  const receipt = page.waitForResponse((r) => r.url().endsWith(endpoint) && r.request().method() === 'POST')
  await page.getByTestId('report-problem-send').click()
  expect((await resultOf<SupportRequestCreated>(receipt)).number).toBe(number)
  await expect(dialog).toBeHidden()
  await page.getByTestId('video-retry').click()
  await expect(page.locator('.lesson-video video')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.student)
  const notice = page.getByTestId('notification-item').filter({ hasText: '#' + number })
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/notifications')
  await notice.first().getByTestId('notification-open').click()
  const ticket = page.getByTestId('admin-support-detail')
  await expect(ticket).toContainText('Page: ' + lesson)
  await expect(ticket).not.toContainText('private-marker')
  const answer = 'The recording is available again. Please retry playback.'
  await ticket.getByTestId('admin-support-reply').fill(answer)
  await ticket.getByTestId('admin-support-send').click()
  await expect(ticket).toContainText('Delivered in Support')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student, '/student/notifications')
  await notice.first().getByTestId('notification-open').click()
  await expect(page.locator('.support-messages li')).toHaveCount(2)
  await expect(page.locator('.support-messages')).toContainText(answer)
})
