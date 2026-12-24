import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { expect, registerStudent, signIn, signOut, test } from './support'

/** How much of the writing pad is painted, in percent. Its guides alone are about one. */
function paintedPad(page: Page): Promise<number> {
  return page.locator('canvas.tracing-pad-canvas').evaluate((pad) => {
    const { data } = pad.getContext('2d').getImageData(0, 0, pad.width, pad.height)
    let points = 0
    for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]) points++
    return (100 * points) / (pad.width * pad.height)
  })
}

test('a tracing set brings the faint character only with a hint when the administrator chose that', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const title = 'Writing fire alone'
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-type').selectOption('TRACING')
  await page.getByTestId('editor-title').fill(title)
  const form = page.getByTestId('set-editor')
  await form.locator('input[id$="-chars"]').fill('火')
  await form.locator('input[id$="-strokes"]').fill('4')
  await form.getByLabel('Faint character on the pad').selectOption('After a hint')
  await page.getByTestId('editor-save').click()
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await row.getByRole('button').click()
  await expect(page.getByTestId('set-details')).toContainText('After a hint')
  await page.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await page.keyboard.press('Escape')
  await signOut(page, E2E_ACCOUNTS.admin)

  await registerStudent(page, 'Own Strokes', 'own-strokes')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/account')
  const onRequest = page.getByTestId('hint-mode-on-request')
  await onRequest.click()
  await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/student/practice/tracing')
  await page
    .getByRole('navigation', { name: 'Practice sets' })
    .getByRole('link', { name: new RegExp('^' + title) })
    .click()
  await expect(page.getByTestId('hint-show')).toBeVisible()
  expect(await paintedPad(page)).toBeLessThan(3)
  await page.getByTestId('hint-show').click()
  await expect.poll(() => paintedPad(page)).toBeGreaterThan(8)
})

test('a draft excluded by the library filters can be reviewed and published without dropping the filters', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
  const title = 'Writing the character for water'
  await page.locator('#library-status').selectOption('PUBLISHED')
  await page.locator('#library-type').selectOption('TRACING')
  await page.getByTestId('new-activity').click()
  await page.getByTestId('editor-type').selectOption('TRACING')
  await page.getByTestId('editor-title').fill(title)
  const form = page.getByTestId('set-editor')
  await form.locator('select[id$="-level"]').selectOption('2')
  await form.locator('input[id$="-chars"]').fill('水')
  await form.locator('input[id$="-strokes"]').fill('4')
  await form.locator('input[id$="-tpinyin"]').fill('shuǐ')
  await form.locator('input[id$="-tmeaning"]').fill('water')
  const save = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/admin/practice-sets/tracing'),
  )
  await page.getByTestId('editor-save').click()
  expect((await save).status()).toBe(200)
  await expect(form).toBeHidden()
  const row = page.getByTestId('library-row').filter({ hasText: title })
  await expect(row).toHaveCount(0)
  const details = page.getByTestId('set-details')
  await expect(details).toContainText(title, { timeout: 3500 })
  await expect(details).toContainText('Draft')
  await page.getByTestId('set-publish').click()
  await expect(row).toContainText('Published')
  await expect(page.locator('#library-status')).toHaveValue('PUBLISHED')
  await expect(page.locator('#library-type')).toHaveValue('TRACING')
  await page.reload()
  await row.getByRole('button').click()
  await page.getByTestId('set-edit').click()
  await expect(form.locator('input[id$="-tpinyin"]')).toHaveValue('shuǐ')
  await expect(form.locator('input[id$="-strokes"]')).toHaveValue('4')
  await expect(form.locator('input[id$="-tmeaning"]')).toHaveValue('water')
})
