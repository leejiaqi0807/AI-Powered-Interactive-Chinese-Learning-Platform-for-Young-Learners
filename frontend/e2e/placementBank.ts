import type { Page } from '@playwright/test'

import type { PageResponse } from '../src/types/api'
import type { LevelCheckQuestionRow } from '../src/types/learn'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { expect, requiredAttribute, resultOf, sidebar, signIn } from './support'

export async function managePath(admin: Page) {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await sidebar(admin).locator('a[href="/admin/content"]').click()
  await admin.locator('a[href="/admin/content/learning-path"]').click()
  await expect(admin.getByTestId('question-row').first()).toBeVisible()
}

/** Use the real editor for all writes. Only restore questions this session withdrew, skipping unrelated drafts. */
export function placementBank(admin: Page) {
  const list = '**/admin/learning-path/level-check-questions?*'
  const rows = admin.getByTestId('question-row')
  const row = (id: string) => admin.locator(`tr[data-question-id="${id}"]`)
  const withdrawn = new Set<string>()
  const published = () =>
    fixtureSql("SELECT id FROM level_check_questions WHERE publish_status='PUBLISHED' ORDER BY id").trim()

  async function filter(status: 'PUBLISHED' | 'DRAFT') {
    const loaded = admin.waitForResponse(list)
    await admin.getByTestId('question-status').selectOption(status)
    return resultOf<PageResponse<LevelCheckQuestionRow>>(loaded)
  }

  async function withdraw(id: string) {
    await row(id).getByRole('button', { name: /^Open/ }).click()
    const drawer = admin.getByTestId('question-drawer')
    await drawer.locator('select[id$="-status"]').selectOption('DRAFT')
    const loaded = admin.waitForResponse(list)
    await admin.getByTestId('question-save').click()
    await expect(drawer).toBeHidden()
    withdrawn.add(id)
    const updated = await resultOf<PageResponse<LevelCheckQuestionRow>>(loaded)
    await expect(row(id)).toHaveCount(0)
    return updated.totalItems
  }

  async function withdrawAll() {
    await expect(rows.first()).toBeVisible()
    const { totalItems } = await filter('PUBLISHED')
    expect(totalItems).toBe(published().split(/\s+/).filter(Boolean).length)
    for (let n = totalItems; n > 0; n--) {
      await expect(rows.first()).toContainText('Published')
      const id = await requiredAttribute(rows.first(), 'data-question-id')
      expect(await withdraw(id)).toBe(n - 1)
    }
    expect(published()).toBe('')
  }

  async function restore(only?: string) {
    if (only) expect(withdrawn.has(only)).toBe(true)
    if (!withdrawn.size) return
    await filter('DRAFT')
    while (withdrawn.size) {
      await expect(rows.first()).toContainText('Draft')
      const visible = await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-question-id')))
      const id = visible.find((key) => key && (only ? key === only : withdrawn.has(key)))
      const refresh = admin.waitForResponse(list)
      if (id) {
        await row(id).getByTestId('publish-question').click()
        await resultOf(refresh)
        await expect(row(id)).toHaveCount(0)
        withdrawn.delete(id)
        if (only) return
      } else {
        const next = admin.locator('.pagination').getByRole('button', { name: 'Next' })
        await expect(next).not.toHaveAttribute('aria-disabled', 'true')
        await next.click()
        await resultOf(refresh)
        await expect(row(visible[0]!)).toHaveCount(0)
      }
    }
  }

  return { published, filter, withdraw, withdrawAll, restore }
}

export async function withoutPlacementQuestions(admin: Page, run: () => Promise<void>) {
  const bank = placementBank(admin)
  const before = bank.published()
  try {
    await bank.withdrawAll()
    await run()
  } finally {
    await bank.restore()
  }
  expect(bank.published()).toBe(before)
}
