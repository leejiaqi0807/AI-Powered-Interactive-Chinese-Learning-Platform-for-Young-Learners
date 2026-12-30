import type { Locator } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { expect, requiredAttribute, saveAndWait, signIn, test } from './support'

test('learner preferences persist, daily XP is shared with Practice and unit guidebooks open from Learn', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/account')
  const goal = page.getByTestId('account-goal-10')
  await goal.click()
  await saveAndWait(page.getByTestId('account-save'))
  const hints = page.getByTestId('account-hints')
  const original = await hints.locator('[aria-pressed=true]').innerText()
  const alternative = hints.locator('[aria-pressed=false]').first()
  const next = await alternative.innerText()
  await alternative.click()
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click()
  await expect(hints.locator('[aria-pressed=true]')).toHaveText(original)
  await hints.getByRole('button', { name: next, exact: true }).click()
  await expect(hints.locator('[aria-pressed=true]')).toHaveText(next)
  await page.reload()
  await expect(goal).toHaveAttribute('aria-pressed', 'true')
  await expect(hints.locator('[aria-pressed=true]')).toHaveText(next)
  // Windows high contrast replaces the page's own colours. The chosen option must still stand out by its fill.
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  const colours = (option: Locator) =>
    option.evaluate(async (node) => {
      for (const animation of node.getAnimations()) await animation.finished
      const { color, backgroundColor } = node.ownerDocument.defaultView!.getComputedStyle(node)
      return { color, backgroundColor }
    })
  const selected = await colours(goal)
  expect(selected.backgroundColor).not.toBe((await colours(page.getByTestId('account-goal-20'))).backgroundColor)
  const language = page.locator('.pill-switch button[aria-pressed=true]')
  await language.hover()
  expect(await colours(language)).toEqual(selected)
  await page.emulateMedia({ forcedColors: 'none', reducedMotion: null })
  await page.goto('/student/practice/revision')
  await expect(page.getByTestId('daily-goal')).toContainText(/\/\s*10 XP/)
  await page.goto('/student/learn')
  await page.locator('button[data-testid^=guidebook-]').first().click()
  const guide = page.getByTestId('guidebook')
  await expect(guide.locator('.learn-guide-phrases li, .learn-guide-tips li').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guide).toBeHidden()
})

test('an updated study pace and a preferred class survive refetching the plan', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/progress/plan')
  const update = page.getByTestId('update-goal')
  await update.click()
  // The basic travel plan has a single optional class. Carry over two goals outside the core units
  // to get two alternatives, the only case in which changing their order makes sense.
  const drawer = page.getByTestId('update-goal-drawer')
  for (const item of ['WORK', 'TALK_ABOUT_WORK', 'JUST_FOR_ME', 'ENJOY_MEDIA', 'TRAVEL']) {
    await drawer.locator(`[data-value="${item}"]`).click()
  }
  const pace = page.getByTestId('pace-choices')
  const option = pace.locator('[aria-pressed=false]').first()
  const choice = await option.innerText()
  await option.click()
  await page.getByTestId('rebuild').click()
  await expect(drawer).toBeHidden()
  await page.reload()
  await update.click()
  await expect(pace.locator('[aria-pressed=true]')).toHaveText(choice)
  await drawer.getByRole('button', { name: 'Cancel', exact: true }).click()
  const choices = page.locator('button[data-testid^=pick-class-]')
  await expect(choices).toHaveCount(2)
  const pick = choices.first()
  const id = await requiredAttribute(pick, 'data-testid')
  const selected = page.getByTestId(id)
  for (const pressed of ['true', 'false']) {
    const saved = page.waitForResponse((response) => response.url().includes('/plan/class-pick'))
    await selected.click()
    expect((await saved).status()).toBe(200)
    await page.reload()
    await expect(selected).toHaveAttribute('aria-pressed', pressed)
  }
})

test('administrator preferences, public AI notice and hint rules are saved independently', async ({ page }) => {
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/account')
  const summary = page.getByTestId('account-pref-daily-summary')
  const before = await summary.isChecked()
  await summary.click()
  await expect(summary).toBeEnabled()
  await page.reload()
  await expect(summary).toBeChecked({ checked: !before })
  await page.goto('/admin/ai/settings')
  const notice = page.getByLabel(/^AI notice text/)
  const text = 'Check translations and pronunciation with a teacher.'
  await notice.fill(text)
  await saveAndWait(page.locator('.admin-ai-save'))
  const select = page.locator('tr[data-testid^=hint-rule-] select').nth(1)
  const limit = (await select.inputValue()) === '3' ? '4' : '3'
  await select.selectOption(limit)
  await saveAndWait(page.getByTestId('save-hint-rules'))
  await page.reload()
  await expect(select).toHaveValue(limit)
  await expect(notice).toHaveValue(text)
  await page.locator('a[href*="ADMIN_PLATFORM_SETTINGS_UPDATED"]').click()
  await expect(page.getByTestId('admin-audit-row').first()).toBeVisible()
})
