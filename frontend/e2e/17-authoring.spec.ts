import type { Page } from '@playwright/test'

import type { AdminPracticeSetDetail, PracticeResult } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { expect, newStudent, resultOf, signIn, signOut, submitRegistration, test } from './support'

/** The fields of each word, sentence or pair, in the order of the editor's inputs. */
const ITEMS = {
  TYPING: [['茶', 'chá', 'tea', '查 茶']],
  DRAG_DROP: [['我 喝 茶', 'wǒ hē chá', 'I drink tea', '水 奶']],
  MATCHING: [
    ['茶', 'chá', 'tea'],
    ['水', 'shuǐ', 'water'],
  ],
}

async function completeSet(page: Page, set: AdminPracticeSetDetail, first: boolean) {
  if (set.type === 'MATCHING') {
    for (const [word, meaning] of [
      ['茶', 'tea'],
      ['水', 'water'],
    ] as const) {
      await page
        .getByRole('list', { name: 'Words' })
        .getByRole('button', { name: new RegExp(word) })
        .click()
      await page.getByTestId('meaning-' + meaning).click()
    }
    await expect(page.getByTestId('check-bar')).toContainText('2 of 2 pairs right')
  } else {
    if (set.type === 'LISTENING') {
      for (const word of ['喝水', '喝茶', '喝牛奶', '喝果汁', '喝咖啡', '吃米饭'])
        await expect(page.getByRole('button', { name: new RegExp('^' + word) })).toBeVisible()
      await page.getByRole('button', { name: /^喝茶/ }).click()
    } else if (set.type === 'TYPING') {
      await page.getByTestId('typing-input').fill('zzzz')
      await expect(page.locator('.practice-typing-nomatch')).toContainText('zzzz')
      await expect(page.getByTestId('answer-sure')).toBeDisabled()
      await page.getByTestId('typing-input').fill('cha')
      await page.getByTestId('candidates').getByRole('button', { name: '茶', exact: true }).click()
    } else {
      const tiles = page.getByRole('group', { name: 'Word tiles' })
      for (const word of ['我', '喝', '茶']) await tiles.getByRole('button', { name: word, exact: true }).click()
    }
    await page.getByTestId('answer-sure').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
  }
  const saved = page.waitForResponse('**/practice/*/sets/' + set.id + '/complete?*')
  await page.getByTestId('continue').click()
  const result = await resultOf<PracticeResult>(saved)
  expect(result).toMatchObject({
    type: set.type,
    correctCount: set.items.length,
    allCorrect: true,
    xp: { xpEarned: first ? set.xpReward : 0 },
  })
  await expect(page.getByTestId('set-done')).toContainText(
    first ? '+' + (set.xpReward + result.xp.bonusXp) + ' XP' : 'You earned this set’s XP before.',
  )
}

for (const type of ['LISTENING', 'TYPING', 'DRAG_DROP', 'MATCHING'] as const) {
  test(
    type + ' from authoring to learner completion, one XP award and one learner in the library',
    async ({ page }) => {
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
        const add = item.getByRole('button', { name: 'Add answer' })
        for (let i = 2; i < 6; i++) await add.click()
        await expect(add).toBeDisabled()
        for (const [i, [word, pinyin]] of (
          [
            ['喝水', 'hē shuǐ'],
            ['喝茶', 'hē chá'],
            ['喝牛奶', 'hē niúnǎi'],
            ['喝果汁', 'hē guǒzhī'],
            ['喝咖啡', 'hē kāfēi'],
            ['吃米饭', 'chī mǐfàn'],
          ] as const
        ).entries()) {
          const inputs = optionRows.nth(i).getByRole('textbox')
          await inputs.first().fill(word)
          await inputs.last().fill(pinyin)
        }
        await optionRows.nth(1).getByRole('radio').check()
        await text.last().fill('茶 means tea.')
      } else {
        if (type === 'MATCHING') {
          await editor.getByRole('button', { name: 'Add pair' }).click()
          await editor.getByRole('button', { name: 'Add pair' }).click()
          await item.nth(1).locator('button[data-row-remove]').click()
          await expect(item).toHaveCount(2)
        }
        for (const [i, row] of ITEMS[type].entries()) {
          for (const [j, value] of row.entries()) await item.nth(i).getByRole('textbox').nth(j).fill(value)
        }
        if (type === 'TYPING') {
          const lookAlikes = item.first().getByRole('textbox').last()
          await save.click()
          await expect(editor.getByRole('alert')).toContainText('look-alike')
          // The field to correct is shown, whichever of up to 30 words it belongs to.
          await expect(lookAlikes).toBeFocused()
          await expect(lookAlikes).toHaveAttribute('aria-invalid', 'true')
          await lookAlikes.fill('查 差')
        }
      }
      const response = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().includes('/admin/practice-sets/'),
      )
      await save.click()
      const created = await resultOf<AdminPracticeSetDetail>(response)
      expect(created.status).toBe('DRAFT')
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
      const path = '/student/practice/' + type.toLowerCase().replace('_', '-') + '?set=' + created.id
      await page.goto(path)
      await page.getByRole('tab', { name: 'Create account' }).click()
      const learner = newStudent('Tea Learner', 'tea-' + type.toLowerCase())
      await submitRegistration(page, learner)
      await expect(page).toHaveURL(path)
      await expect(page.locator('.practice-stage h2').first()).toContainText(title)
      await expect(page.getByTestId('unavailable-set')).toHaveCount(0)
      await completeSet(page, created, true)
      await page.reload()
      await expect(page.getByTestId('set-' + created.id)).toContainText('Completed')
      await completeSet(page, created, false)
      await signOut(page, learner)
      await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/practice')
      await search.fill(title)
      await search.press('Enter')
      await row.click()
      await expect(page.getByTestId('set-details')).toContainText('1 learner')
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
