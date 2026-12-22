import { E2E_ACCOUNTS } from './accounts'
import { expect, signIn, test } from './support'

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
