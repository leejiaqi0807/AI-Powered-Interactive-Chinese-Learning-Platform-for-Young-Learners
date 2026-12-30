import type { Locator, Page } from '@playwright/test'

import type { AdminAiProviders, AdminAiResponseReportResponse, StudentAiResponseReportResponse } from '../src/types/ai'
import type { AdminUserDetail } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_PROVIDER_PORT, type E2eAccount } from './accounts'
import { activeSessions, fixtureSql, userId } from './localDatabase'
import { mailbox, startMailbox } from './localMailbox'
import { model, startProvider, stopProvider } from './localProvider'
import { confirmedStudent, inviteAdmin } from './mailAccounts'
import { generateStory, resetCopiedProviders } from './providerActions'
import {
  expect,
  failedWith,
  newStudent,
  resultOf,
  saveAndWait,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  test,
  waitForApi,
} from './support'

// Different admin identities on independent devices. SMTP and the model stay on loopback.
// Every change, including the invitation, access changes and recovery, comes from a visible control.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const modelName = 'reauthorized-editor'

test.afterEach(async ({ page, otherDevice }, info) => {
  if (info.status === 'passed') return
  // The original admin stays signed in until the editor has recovered access.
  const admin = new URL(page.url()).pathname.startsWith('/admin/') ? page : otherDevice.page
  await resetCopiedProviders(admin, modelName)
})

async function users(page: Page) {
  await sidebar(page)
    .getByRole('link', { name: /^Users/ })
    .click()
  await expect(page.getByTestId('admin-users-invite')).toBeEnabled()
}

async function invite(page: Page, peer: Page, delegate: E2eAccount) {
  await signIn(page, E2E_ACCOUNTS.admin)
  await users(page)
  return inviteAdmin(page, peer, delegate)
}

async function verifiedReader(page: Page, label: string) {
  const learner = await confirmedStudent(page, 'Valley Reader', label)
  await generateStory(page, 'Morning tea before class')
  return learner
}

async function revokeAndReturn(
  page: Page,
  peer: Page,
  delegate: E2eAccount,
  submit: Locator,
  path: string,
  verifyNoWrite: () => void,
) {
  const id = userId(delegate.email)
  const original = userId(E2E_ACCOUNTS.admin.email)
  const initial = new URL(peer.url())
  const destination = initial.pathname + initial.search
  expect(activeSessions(id)).toBe(1)
  await page.reload()
  await page.getByTestId('admin-users-search').fill(delegate.email)
  await page.getByRole('button', { name: 'Open ' + delegate.name, exact: true }).click()
  await expect(page.getByTestId('admin-users-detail')).toContainText(delegate.email)
  await page.getByTestId('admin-users-deactivate').click()
  await page.getByTestId('admin-users-reason').fill('Pause reviewer access')
  const disable = waitForApi(page, 'POST', '/admin/users/' + id + '/deactivate')
  await page.getByTestId('admin-users-status-dialog-confirm').click()
  expect(await resultOf<AdminUserDetail>(disable)).toMatchObject({ id, active: false, role: 'ADMIN' })
  await expect(page.getByTestId('admin-users-reactivate')).toBeVisible()
  expect(activeSessions(id)).toBe(0)
  await expect(submit).toBeEnabled()
  const rejected = waitForApi(peer, 'POST', path)
  const refresh = waitForApi(peer, 'POST', '/auth/refresh')
  await submit.click()
  expect((await rejected).status()).toBe(401)
  expect((await refresh).status()).toBe(401)
  await expect(peer.getByTestId('auth-notice')).toContainText('session ended')
  await expect(peer).toHaveURL((url) => url.searchParams.get('redirect') === destination)
  await expect(submit).toHaveCount(0)
  verifyNoWrite()

  const blocked = waitForApi(peer, 'POST', '/auth/login')
  await submitSignIn(peer, delegate)
  expect((await blocked).status()).toBe(403)
  await expect(peer.getByTestId('auth-deactivated')).toBeVisible()
  await expect(peer.locator('#login-password')).toHaveValue('')
  const restore = waitForApi(page, 'POST', '/admin/users/' + id + '/reactivate')
  await page.getByTestId('admin-users-reactivate').click()
  expect(await resultOf<AdminUserDetail>(restore)).toMatchObject({ id, active: true, role: 'ADMIN' })
  await expect(page.getByTestId('admin-users-deactivate')).toBeVisible()
  expect(activeSessions(id)).toBe(0)
  await peer.reload()
  await expect(peer.getByTestId('login-submit')).toBeVisible()
  verifyNoWrite()
  await submitSignIn(peer, delegate)
  await expect(peer).toHaveURL((url) => url.pathname === initial.pathname)
  await expect(peer.getByRole('banner').getByRole('link', { name: 'Account: ' + delegate.name })).toBeVisible()
  expect(activeSessions(id)).toBe(1)
  verifyNoWrite()
  expect(
    fixtureSql(
      "SELECT actor_user_id,action_type FROM audit_logs WHERE target_type='User' AND target_id=" +
        id +
        " AND action_type IN ('ADMIN_USER_DEACTIVATE','ADMIN_USER_REACTIVATE') ORDER BY id",
    )
      .trim()
      .split(/\r?\n/),
  ).toEqual([original + '\tADMIN_USER_DEACTIVATE', original + '\tADMIN_USER_REACTIVATE'])
}

test('revoking admin access with a provider confirmation open prevents a copy until the editor signs in and confirms again', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(140_000)
  const peer = otherDevice.page
  otherDevice.expectedConsoleErrors.push(failedWith(403))
  const delegate = newStudent('Valley Editor', 'session-editor')
  const editor = await invite(page, peer, delegate)
  await sidebar(peer).getByRole('link', { name: /^AI\b/ }).click()
  await peer.getByRole('navigation', { name: 'AI sections' }).getByRole('link', { name: 'Providers' }).click()
  const card = (feature: string) => peer.getByTestId('ai-provider-' + feature)
  const source = card('CHAT_TUTOR')
  const target = card('STORY_GENERATOR')
  await source.getByTestId('ai-provider-source-CUSTOM').check()
  await source.getByLabel(/^Provider/).selectOption('deepseek')
  await source.getByLabel(/^API base URL/).fill('http://127.0.0.1:' + E2E_PROVIDER_PORT + '/deepseek')
  await source.getByLabel(/^Model/).fill(modelName)
  await source.getByLabel(/^API key/).fill('local-session-test-only')
  await saveAndWait(source.getByTestId('ai-provider-save'))
  await expect(source.getByLabel(/^API key/)).toHaveValue('')
  const snapshot = () =>
    fixtureSql('SELECT feature,updated_by_user_id,version,updated_at FROM ai_feature_configs ORDER BY feature')
  const copies = () =>
    fixtureSql(
      "SELECT actor_user_id FROM audit_logs WHERE action_type='ADMIN_AI_PROVIDER_APPLY_ALL' AND actor_user_id=" +
        editor,
    ).trim()
  const before = snapshot()
  const endpoint = '/admin/ai/providers/apply-to-all'
  const confirm = peer.getByTestId('confirm-dialog-confirm')
  await source.getByTestId('ai-provider-apply-all').click()
  await expect(confirm).toBeVisible()
  await revokeAndReturn(page, peer, delegate, confirm, endpoint, () => {
    expect(snapshot()).toBe(before)
    expect(copies()).toBe('')
  })
  await expect(source.getByLabel(/^Model/)).toHaveValue(modelName)
  await expect(source.getByLabel(/^API key/)).toHaveValue('')
  await expect(target.getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
  await expect(confirm).toHaveCount(0)
  await source.getByTestId('ai-provider-apply-all').click()
  const accepted = waitForApi(peer, 'POST', endpoint)
  await confirm.click()
  const receipt = await resultOf<AdminAiProviders>(accepted)
  expect(receipt.copiedFeatureCount).toBe(5)
  await expect(peer.getByTestId('toast')).toContainText('Settings copied')
  expect(copies()).toBe(String(editor))
  const recipients = receipt.features.filter((item) => item.kind === 'TEXT')
  expect(recipients).toHaveLength(6)
  for (const item of recipients)
    expect(item).toMatchObject({ source: 'CUSTOM', provider: 'deepseek', modelName, updatedBy: delegate.name })
  await peer.reload()
  await expect(target.getByLabel(/^Model/)).toHaveValue(modelName)
  await signOut(page, E2E_ACCOUNTS.admin)
  const learner = await verifiedReader(page, 'reauthorized-model')
  expect(model.requests.at(-1)).toContain(modelName)
  expect(
    fixtureSql(
      "SELECT provider_name,model_name,status FROM ai_usage_logs WHERE feature_key='STORY_GENERATOR' AND user_id=" +
        userId(learner.email),
    ).trim(),
  ).toBe('deepseek\t' + modelName + '\tSUCCESS')
  for (const item of recipients) {
    const form = card(item.feature)
    await form.getByTestId('ai-provider-source-DEFAULT').check()
    await saveAndWait(form.getByTestId('ai-provider-save'))
  }
  await peer.reload()
  for (const item of recipients)
    await expect(card(item.feature).getByTestId('ai-provider-source-DEFAULT')).toBeChecked()
})

test('revoking a reviewer with a draft open leaves the report pending and only a new signed-in decision reaches the learner', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(140_000)
  const peer = otherDevice.page
  otherDevice.expectedConsoleErrors.push(failedWith(403))
  const delegate = newStudent('Valley Reviewer', 'session-reviewer')
  const reviewer = await invite(page, peer, delegate)
  await signOut(page, E2E_ACCOUNTS.admin)
  const learner = await verifiedReader(page, 'session-report')
  const owner = userId(learner.email)
  await page.locator('button.ai-result-report').click()
  const dialog = page.getByTestId('ai-report-dialog')
  const question = 'Please clarify the character for tea.'
  await dialog.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await dialog.getByRole('textbox').fill(question)
  const sent = waitForApi(page, 'POST', '/ai/reports')
  await page.getByTestId('ai-report-send').click()
  const report = await resultOf<StudentAiResponseReportResponse>(sent)
  expect(report.status).toBe('PENDING_REVIEW')
  await expect(dialog).toBeHidden()
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin)
  await users(page)
  await peer.getByTestId('topbar-notifications').click()
  await peer.getByTestId('notification-item').filter({ hasText: learner.name }).getByTestId('notification-open').click()
  const detail = peer.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(question)
  const stale = 'I have not checked the translation yet.'
  const note = detail.getByRole('textbox')
  await note.fill(stale)
  const review = '/admin/ai/reports/' + report.id + '/review'
  const resolve = detail.getByRole('button', { name: 'Resolve', exact: true })
  const persisted = () =>
    fixtureSql(
      'SELECT student_user_id,status,reviewer_user_id,reviewer_note FROM ai_response_reports WHERE id=' + report.id,
    ).trim()
  const decisions = () =>
    fixtureSql(
      "SELECT actor_user_id,action_type FROM audit_logs WHERE target_type='AI_RESPONSE_REPORT' AND target_id=" +
        report.id +
        " AND action_type IN ('AI_RESPONSE_REPORT_RESOLVED','AI_RESPONSE_REPORT_DISMISSED')",
    ).trim()
  const notices = () =>
    fixtureSql(
      "SELECT COUNT(*) FROM notifications WHERE notification_type='AI_REPORT_REVIEW' AND user_id=" +
        owner +
        " AND target_type='AI_RESPONSE_REPORT' AND target_id=" +
        report.id,
    ).trim()
  await revokeAndReturn(page, peer, delegate, resolve, review, () => {
    expect(persisted()).toBe(owner + '\tPENDING_REVIEW\tNULL\tNULL')
    expect(decisions()).toBe('')
    expect(notices()).toBe('0')
  })
  await expect(detail).toContainText(question)
  await expect(note).toHaveValue('')
  const final = '茶 means tea in this story.'
  await note.fill(final)
  const accepted = waitForApi(peer, 'POST', review)
  await resolve.click()
  expect(await resultOf<AdminAiResponseReportResponse>(accepted)).toMatchObject({
    id: report.id,
    status: 'RESOLVED',
    reviewerNote: final,
  })
  await expect(detail).toContainText(final)
  await expect(detail).not.toContainText(stale)
  expect(persisted()).toBe([owner, 'RESOLVED', reviewer, final].join('\t'))
  expect(decisions()).toBe(reviewer + '\tAI_RESPONSE_REPORT_RESOLVED')
  expect(notices()).toBe('1')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner)
  await page.getByTestId('topbar-notifications').click()
  const replies = page.getByTestId('notification-item').filter({ hasText: 'An admin replied to your AI report' })
  await expect(replies).toHaveCount(1)
  await replies.getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/ai/ask?report=' + report.id)
  await page.reload()
  await expect(page.getByTestId('ai-my-reports')).toContainText(final)
  await expect(page.getByTestId('ai-my-reports')).not.toContainText(stale)
})
