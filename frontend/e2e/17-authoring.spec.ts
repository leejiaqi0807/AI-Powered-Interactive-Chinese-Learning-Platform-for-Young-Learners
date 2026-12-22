import { E2E_ACCOUNTS } from './accounts'
import { expect, signIn, signOut, test } from './support'

for (const type of ['LISTENING', 'TYPING', 'DRAG_DROP', 'MATCHING'] as const) {
  test(
    type + ' can be authored, reopened, published and opened from a learner link',
    async ({ page, expectedConsoleErrors }) => {
      await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
      const title = 'Tea at breakfast ' + type
      await page.locator('#library-type').selectOption(type)
      await page.getByTestId('new-activity').click()
      await page.getByTestId('editor-type').selectOption(type)
      await page.getByTestId('editor-title').fill(title)
      const editor = page.getByTestId('set-editor')
      const item = page.getByTestId('editor-item')
      const save = page.getByTestId('editor-save')
      const optionRows = item.locator('.admin-learning-option[data-row-item]')
      if (type === 'LISTENING') {
        const text = item.getByRole('textbox')
        await text.first().fill('What do you hear?')
        await text.nth(1).fill('喝茶')
        await item.getByRole('button', { name: 'Add answer' }).click()
        for (const [i, [word, pinyin]] of (
          [
            ['喝水', 'hē shuǐ'],
            ['喝茶', 'hē chá'],
            ['喝牛奶', 'hē niúnǎi'],
          ] as const
        ).entries()) {
          const inputs = optionRows.nth(i).getByRole('textbox')
          await inputs.first().fill(word)
          await inputs.last().fill(pinyin)
        }
        await optionRows.nth(1).getByRole('radio').check()
        await text.last().fill('茶 means tea.')
      } else {
        const first = item.nth(0).getByRole('textbox')
        if (type === 'MATCHING') {
          await editor.getByRole('button', { name: 'Add pair' }).click()
          await editor.getByRole('button', { name: 'Add pair' }).click()
          await item.nth(1).locator('button[data-row-remove]').click()
          await expect(item).toHaveCount(2)
        }
        const words =
          type === 'DRAG_DROP'
            ? [['我 喝 茶', 'wǒ hē chá', 'I drink tea', '水 奶']]
            : type === 'MATCHING'
              ? [
                  ['茶', 'chá', 'tea'],
                  ['水', 'shuǐ', 'water'],
                ]
              : [['茶', 'chá', 'tea', '查 茶']]
        for (const [i, row] of words.entries()) {
          for (const [j, value] of row.entries()) await item.nth(i).getByRole('textbox').nth(j).fill(value)
        }
        if (type === 'TYPING') {
          expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 400\b/)
          await save.click()
          await expect(editor.getByRole('alert')).toContainText('look-alike')
          await first.last().fill('查 差')
        }
      }
      const response = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().includes('/admin/practice-sets/'),
      )
      await save.click()
      const created = await (await response).json()
      expect(created.success).toBe(true)
      expect(created.data.status).toBe('DRAFT')
      await expect(page.getByTestId('set-details')).toContainText(title)
      await page.keyboard.press('Escape')
      await page.reload()
      const search = page.getByTestId('library-search')
      await search.fill(title)
      await search.press('Enter')
      const row = page.getByTestId('library-row').filter({ hasText: title })
      await row.getByRole('button').click()
      await page.getByTestId('set-edit').click()
      if (type === 'LISTENING') {
        await expect(optionRows.nth(1).getByRole('radio')).toBeChecked()
        await expect(optionRows.nth(1).getByRole('textbox').last()).toHaveValue('hē chá')
        await expect(item.getByRole('textbox').last()).toHaveValue('茶 means tea.')
      } else if (type === 'MATCHING') {
        await expect(item.nth(1).getByRole('textbox').last()).toHaveValue('water')
      } else {
        await expect(item.getByRole('textbox').last()).toHaveValue(type === 'TYPING' ? '查 差' : '水 奶')
      }
      await save.click()
      await page.getByTestId('set-publish').click()
      await expect(row).toContainText('Published')
      await signOut(page, E2E_ACCOUNTS.admin)
      const path = '/student/practice/' + type.toLowerCase().replace('_', '-') + '?set=' + created.data.id
      await signIn(page, E2E_ACCOUNTS.student, path)
      await expect(page.locator('.practice-stage h2').first()).toContainText(title)
      await expect(page.getByTestId('unavailable-set')).toHaveCount(0)
    },
  )
}

test('listening placement requires spoken text and preserves its distractor explanations', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/learning-path')
  await page.getByTestId('new-question').first().click()
  const drawer = page.getByTestId('question-drawer')
  await page.getByTestId('question-prompt').fill('Which greeting did you hear?')
  await drawer.locator('input[id$="-hanzi"]').fill('早')
  await drawer.locator('input[id$="-pinyin"]').fill('zǎo')
  await drawer.locator('select[id$="-skill"]').selectOption('LISTENING')
  await drawer.locator('select[id$="-level"]').selectOption('INTERMEDIATE')
  await drawer.locator('select[id$="-difficulty"]').selectOption('HARD')
  await drawer.locator('select[id$="-status"]').selectOption('PUBLISHED')
  await drawer.getByRole('button', { name: 'Add answer' }).click()
  for (const [i, label] of ['早上好', '下午好', '晚上好', '你好'].entries())
    await page.getByTestId('answer-' + i).fill(label)
  await drawer.getByRole('radio').first().check()
  const explanation = drawer.locator('.admin-learning-answer[data-row-item]').nth(1).getByRole('textbox').last()
  await explanation.fill('This would be in the afternoon.')
  await page.getByTestId('question-save').click()
  const audio = drawer.locator('input[id$="-audio"]')
  await expect(audio).toBeFocused()
  await audio.fill('早上好')
  await page.getByTestId('question-save').click()
  await page.getByTestId('open-saved-question').click()
  await expect(audio).toHaveValue('早上好')
  await expect(explanation).toHaveValue('This would be in the afternoon.')
  await expect(drawer.locator('select[id$="-status"]')).toHaveValue('PUBLISHED')
})
