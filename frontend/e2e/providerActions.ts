import type { Page } from '@playwright/test'

import { fixtureSql } from './localDatabase'
import { expect, saveAndWait, sidebar } from './support'

export async function generateStory(page: Page, topic: string) {
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
  const form = page.locator('.ai-maker-form')
  await form.locator('input').fill(topic)
  await form.locator('button[type=submit]').click()
  await expect(page.locator('.ai-story-line')).toHaveCount(4)
}

/** A failed copy may leave a subset of the six text providers changed on the shared local stack. */
export async function resetCopiedProviders(admin: Page, model: 'delegated-text' | 'reauthorized-editor') {
  const changed = fixtureSql(
    `SELECT feature FROM ai_feature_configs WHERE source='CUSTOM' AND model_name='${model}'`,
  ).trim()
  if (!changed) return
  await admin.goto('/admin/ai/providers')
  for (const feature of changed.split(/\r?\n/)) {
    const card = admin.getByTestId('ai-provider-' + feature)
    await card.getByTestId('ai-provider-source-DEFAULT').check()
    await saveAndWait(card.getByTestId('ai-provider-save'))
  }
}
