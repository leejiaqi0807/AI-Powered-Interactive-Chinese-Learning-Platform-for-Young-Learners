import type { Page } from '@playwright/test'

import type { AdminAiProviders, AiProviderFeature } from '../src/types/ai'
import { E2E_ACCOUNTS, E2E_PROVIDER_PORT } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { model, startProvider, stopProvider } from './localProvider'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  loseNextReply,
  postponeSetup,
  registerStudent,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  test,
} from './support'

test.beforeAll(startProvider)
test.afterAll(stopProvider)

const source = 'CHAT_TUTOR'
const key = 'local-copy-test-only'
const copyPath = /\/admin\/ai\/providers\/apply-to-all\?/
const card = (page: Page, feature: AiProviderFeature) => page.getByTestId('ai-provider-' + feature)

async function openProviders(page: Page) {
  await signIn(page, E2E_ACCOUNTS.admin)
  await sidebar(page).getByRole('link', { name: /^AI\b/ }).click()
  await page.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' }).click()
  await expect(card(page, source)).toBeVisible()
  await expect(page.getByTestId('ai-master-switch-off')).toHaveCount(0)
}

async function save(page: Page, feature: AiProviderFeature) {
  const reply = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().includes('/ai/providers/' + feature + '?'),
  )
  await saveAndWait(card(page, feature).getByTestId('ai-provider-save'))
  const settings = await resultOf<AdminAiProviders>(reply)
  expect(JSON.stringify(settings)).not.toContain(key)
  return settings
}

async function custom(page: Page, feature: AiProviderFeature, provider: string, name: string) {
  const form = card(page, feature)
  await form.getByTestId('ai-provider-source-CUSTOM').check()
  await form.getByLabel(/^Provider/).selectOption(provider)
  await form.getByLabel(/^API base URL/).fill('http://127.0.0.1:' + E2E_PROVIDER_PORT + '/' + provider)
  await form.getByLabel(/^Model/).fill(name)
  await form.getByLabel(/^API key/).fill(key)
  await expect(form.getByTestId('ai-provider-apply-all')).toBeDisabled()
  await save(page, feature)
  await expect(form.getByLabel(/^API key/)).toHaveValue('')
  await expect(form.getByTestId('ai-provider-key-hint')).toContainText('…only')
}

const snapshot = () =>
  fixtureSql(
    'SELECT feature,source,provider,model_name,version,updated_at FROM ai_feature_configs ORDER BY feature',
  ).trim()

const copies = () =>
  Number(fixtureSql("SELECT COUNT(*) FROM audit_logs WHERE action_type='ADMIN_AI_PROVIDER_APPLY_ALL'"))

test('copying a provider respects concurrent edits, switched-off features and photo support through learner use', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(150_000)
  const peer = otherDevice.page
  const copy = card(page, source).getByTestId('ai-provider-apply-all')
  const confirm = page.getByTestId('confirm-dialog-confirm')
  const toast = page.getByTestId('toast')
  const before = copies()
  await openProviders(page)
  await custom(page, source, 'openai', 'local-original')
  await card(page, 'LEARNING_PLAN').getByTestId('ai-provider-source-OFF').check()
  await save(page, 'LEARNING_PLAN')
  await openProviders(peer)
  expectedConsoleErrors.push(CONFLICT, CONNECTION_RESET)

  async function confirmCopy(expectedCount = 0, editor = page) {
    const reply = editor.waitForResponse(copyPath)
    await editor.getByTestId('confirm-dialog-confirm').click()
    const settings = await resultOf<AdminAiProviders>(reply)
    expect(settings.copiedFeatureCount).toBe(expectedCount)
    expect(JSON.stringify(settings)).not.toContain(key)
    await expect(editor.getByTestId('confirm-dialog')).toHaveCount(0)
    return settings
  }

  async function stale(feature: AiProviderFeature, name: string) {
    const current = snapshot()
    const response = page.waitForResponse(copyPath)
    await confirm.click()
    expect((await response).status()).toBe(409)
    await expect(toast).toContainText('Provider settings changed, so nothing was copied.')
    await expect(card(page, feature).getByLabel(/^Model/)).toHaveValue(name)
    expect(snapshot()).toBe(current)
    expect(copies()).toBe(before)
  }

  await test.step('Reject an unseen change to the source and then a different change to one recipient', async () => {
    await copy.click()
    await page.getByTestId('confirm-dialog-cancel').click()
    expect(copies()).toBe(before)
    await copy.click()
    await card(peer, source)
      .getByLabel(/^Model/)
      .fill('local-photos')
    await save(peer, source)
    await stale(source, 'local-photos')
    await copy.click()
    await custom(peer, 'STORY_GENERATOR', 'openai-compatible', 'local-independent')
    await stale('STORY_GENERATOR', 'local-independent')
  })

  await test.step('Copy a photo-capable provider, keep Off and non-text services, and confirm an unchanged retry', async () => {
    await copy.click()
    await card(peer, source).getByTestId('ai-provider-apply-all').click()
    const settings = await confirmCopy(5)
    await expect(toast).toContainText('Settings copied')
    expect(copies()).toBe(before + 1)
    expect(settings.features).toHaveLength(9)
    for (const feature of settings.features) {
      if (feature.feature === 'LEARNING_PLAN') expect(feature.source).toBe('OFF')
      else if (feature.kind === 'SPEECH' || feature.kind === 'VIDEO') expect(feature.source).toBe('DEFAULT')
      else expect(feature).toMatchObject({ source: 'CUSTOM', provider: 'openai', modelName: 'local-photos' })
    }
    expect(
      Number(
        fixtureSql(
          "SELECT COUNT(*) FROM ai_feature_configs WHERE source='CUSTOM' AND model_name='local-photos'" +
            " AND secret_ciphertext IS NOT NULL AND secret_ciphertext NOT LIKE '%local-copy-test-only%'",
        ),
      ),
    ).toBe(6)
    const saved = snapshot()
    // The other administrator opened an identical copy before the first one committed.
    await confirmCopy(0, peer)
    await expect(peer.getByTestId('toast')).toContainText('Nothing was copied')
    expect(snapshot()).toBe(saved)
    expect(copies()).toBe(before + 1)
    await page.reload()
    await copy.click()
    await confirmCopy()
    await expect(toast).toContainText('Nothing was copied')
    expect(snapshot()).toBe(saved)
    expect(copies()).toBe(before + 1)
  })

  await test.step('Recover a lost text-only copy receipt while preserving the working photo route', async () => {
    await custom(page, source, 'deepseek', 'local-text')
    await copy.click()
    await loseNextReply(page, copyPath)
    await confirm.click()
    await expect(page.getByTestId('confirm-dialog').getByRole('alert')).toContainText('couldn’t confirm the copy')
    const saved = snapshot()
    expect(copies()).toBe(before + 2)
    await confirmCopy()
    await expect(toast).toContainText('The saved settings are confirmed')
    expect(snapshot()).toBe(saved)
    expect(copies()).toBe(before + 2)
    await page.reload()
    await expect(card(page, 'STORY_GENERATOR').getByLabel(/^Model/)).toHaveValue('local-text')
    await expect(card(page, 'HANDWRITING_CHECK').getByLabel(/^Model/)).toHaveValue('local-photos')
    await expect(card(page, 'LEARNING_PLAN').getByTestId('ai-provider-source-OFF')).toBeChecked()
  })

  await test.step('If a peer turns off the only changed recipient, the copy writes nothing and says so', async () => {
    await peer.reload()
    await copy.click()
    await card(peer, 'XIAOMEI_CONVERSATION').getByTestId('ai-provider-source-OFF').check()
    await save(peer, 'XIAOMEI_CONVERSATION')
    const current = snapshot()
    await confirmCopy()
    expect(snapshot()).toBe(current)
    expect(copies()).toBe(before + 2)
    await expect(card(page, 'XIAOMEI_CONVERSATION').getByTestId('ai-provider-source-OFF')).toBeChecked()
    await expect(toast).toContainText('Nothing was copied')
  })

  await test.step('A photo-only edit cannot make a text-only copy appear successful', async () => {
    await page.reload()
    await copy.click()
    await card(peer, 'HANDWRITING_CHECK')
      .getByLabel(/^Model/)
      .fill('local-photos-revised')
    await save(peer, 'HANDWRITING_CHECK')
    const current = snapshot()
    await confirmCopy()
    expect(snapshot()).toBe(current)
    expect(copies()).toBe(before + 2)
    await expect(card(page, 'HANDWRITING_CHECK').getByLabel(/^Model/)).toHaveValue('local-photos-revised')
    await expect(toast).toContainText('Nothing was copied')
  })

  await test.step('A new learner uses the two saved routes and the admin checks the resulting audit events', async () => {
    await signOut(peer, E2E_ACCOUNTS.admin)
    const learner = await registerStudent(peer, 'Provider Handoff', 'handoff')
    await postponeSetup(peer)
    const id = userId(learner.email)
    await sidebar(peer).getByRole('link', { name: 'AI Helper' }).click()
    const sections = peer.getByRole('navigation', { name: 'AI Helper sections' })
    await sections.getByRole('link', { name: 'Story' }).click()
    const story = peer.locator('.ai-maker-form')
    await story.locator('input').fill('Morning tea')
    await story.locator('button[type=submit]').click()
    await expect(peer.locator('.ai-story-line')).toHaveCount(4)
    expect(model.requests.at(-1)).toContain('local-text')
    await sections.getByRole('link', { name: 'Pronunciation & handwriting' }).click()
    const form = peer.locator('.ai-check-form')
    await form.getByRole('button', { name: 'Handwriting' }).click()
    const field = form.locator('input.cjk-text')
    await field.fill('好')
    await form
      .locator('input[type=file]')
      .setInputFiles({ name: 'character.png', mimeType: 'image/png', buffer: await field.screenshot() })
    await form.locator('button[type=submit]').click()
    await expect(peer.getByTestId('ai-check-result')).toContainText('88')
    expect(model.requests.at(-1)).toContain('local-photos-revised')
    expect(
      fixtureSql(
        'SELECT feature_key,provider_name,model_name,status FROM ai_usage_logs WHERE user_id=' + id + ' ORDER BY id',
      )
        .trim()
        .split(/\r?\n/),
    ).toEqual([
      'STORY_GENERATOR\tdeepseek\tlocal-text\tSUCCESS',
      'PRACTICE_CHECK\topenai\tlocal-photos-revised\tSUCCESS',
    ])
    expect(fixtureSql('SELECT day_count FROM ai_usage_quota_counters WHERE user_id=' + id).trim()).toBe('2')
    await peer.reload()
    await expect(peer.locator('.ai-check-item')).toHaveCount(1)
    await page.getByTestId('ai-providers-audit-link').click()
    await page.getByTestId('admin-audit-action').selectOption('ADMIN_AI_PROVIDER_APPLY_ALL')
    const entries = page.getByTestId('admin-audit-row')
    await expect(entries).toHaveCount(before + 2)
    await entries.first().click()
    const detail = page.getByTestId('admin-audit-drawer')
    await expect(detail).toContainText('deepseek')
    await expect(detail).toContainText('STORY_GENERATOR')
    await expect(detail).not.toContainText('HANDWRITING_CHECK')
    await expect(detail).not.toContainText(key)
  })

  expect(copies()).toBe(before + 2)
})

// Other suites on this stack rely on the server defaults, even when an assertion above fails.
test.afterEach(async ({ page }, info) => {
  const before = copies()
  if (info.status === 'passed') {
    await page.keyboard.press('Escape')
    await sidebar(page).getByRole('link', { name: /^AI\b/ }).click()
    await page.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' }).click()
  } else {
    await page.goto('/admin/ai/providers')
  }
  const changed = [
    source,
    'XIAOMEI_CONVERSATION',
    'QUIZ_GENERATOR',
    'STORY_GENERATOR',
    'LEARNING_PLAN',
    'QUIZ_DRAFT',
    'HANDWRITING_CHECK',
  ] as const
  for (const feature of changed) {
    const useDefault = card(page, feature).getByTestId('ai-provider-source-DEFAULT')
    if (await useDefault.isChecked()) continue
    await useDefault.check()
    await save(page, feature)
  }
  await page.reload()
  for (const feature of changed)
    await expect(card(page, feature).getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
  expect(fixtureSql("SELECT COUNT(*) FROM ai_feature_configs WHERE source<>'DEFAULT'").trim()).toBe('0')
  expect(copies()).toBe(before)
})
