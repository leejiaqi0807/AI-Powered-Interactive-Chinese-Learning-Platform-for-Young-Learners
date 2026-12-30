import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { inbox, mailbox, nextLink, startMailbox } from './localMailbox'
import { startProvider, stopProvider } from './localProvider'
import {
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  numberIn,
  resetNextRequest,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  test,
} from './support'

test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

// One original invitation. Even when the first cancel cannot reach the service, the
// pending-status read, deliberate cancel, Undo and acceptance all concern that same link.
test('a restored invitation leads to an editor reviewing AI questions and withdrawing the private workshop with a second admin', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(240000)
  const reviewer = newStudent('Workshop Editor', 'invite-reviewer')
  const staff = E2E_ACCOUNTS.admin
  const peer = otherDevice.page
  const name = 'Workshop in review'
  const pending = () =>
    fixtureSql(
      "SELECT cancelled_at IS NOT NULL,accepted_at IS NOT NULL FROM admin_invites WHERE email='" + reviewer.email + "'",
    ).trim()
  await signIn(page, staff, '/admin/users')
  await page.getByTestId('admin-users-invite').click()
  await page.getByTestId('admin-users-invite-email').fill(reviewer.email)
  await page.getByTestId('admin-users-send-invite').click()
  const link = await nextLink(reviewer.email, 'reset-password')
  const row = page.locator('.admin-users-invite').filter({ hasText: reviewer.email })
  const cancel = row.getByTestId('admin-users-cancel-invite')
  await expect(cancel).toBeEnabled()
  expect(pending()).toBe('0\t0')
  expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(page, /\/admin\/admin-invites\/\d+\?expectedSentAt=/)
  const checked = page.waitForResponse(
    (r) => /\/admin\/admin-invites\/\d+$/.test(r.url()) && r.request().method() === 'GET',
  )
  await cancel.click()
  const actual = await checked
  expect(actual.status()).toBe(200)
  expect((await actual.json()).data.state).toBe('PENDING')
  await expect(page.getByTestId('admin-users-invite-error')).toBeVisible()
  expect(pending()).toBe('0\t0')
  const response = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && r.url().includes('/admin/admin-invites/'),
  )
  await cancel.click()
  expect((await response).status()).toBe(200)
  await expect(row).toHaveCount(0)
  expect(pending()).toBe('1\t0')
  const restored = page.waitForResponse(/\/admin\/admin-invites\/\d+\/restore/)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await restored).status()).toBe(200)
  await expect(cancel).toBeEnabled()
  expect(pending()).toBe('0\t0')
  await page.reload()
  await expect(cancel).toBeEnabled()
  expect(inbox.filter((m) => m.to === reviewer.email)).toHaveLength(0)
  await peer.goto(link)
  await expect(peer.getByTestId('link-email')).toContainText(reviewer.email)
  await peer.locator('#invite-full-name').fill(reviewer.name)
  await peer.locator('#reset-password').fill(reviewer.password)
  await peer.locator('#reset-confirm').fill(reviewer.password)
  await peer.locator('form button[type=submit]').click()
  await expect(peer).toHaveURL(/\/auth\?invite=done/)
  expect(pending()).toBe('0\t1')
  await submitSignIn(peer, reviewer)
  await expect(peer).toHaveURL('/admin/dashboard')
  await page.reload()
  await page.getByTestId('admin-users-search').fill(reviewer.email)
  await page.getByTestId('admin-users-search').press('Enter')
  await expect(page.getByTestId('admin-users-row').filter({ hasText: reviewer.email })).toContainText('Admin')
  await expect(row).toHaveCount(0)

  const actor = userId(reviewer.email)
  const usage = () =>
    fixtureSql(
      "SELECT COUNT(*) FROM ai_usage_logs WHERE feature_key='QUIZ_DRAFT' AND user_role='ADMIN' AND status='SUCCESS' AND user_id=" +
        actor,
    ).trim()
  expect(usage()).toBe('0')
  await sidebar(peer).getByRole('link', { name: 'Content' }).click()
  await peer.getByTestId('admin-classes-new').click()
  const form = peer.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(name)
  await form.locator('textarea').fill('Read and review the names of tea and other drinks.')
  await form.getByTestId('new-class-create').click()
  await expect(peer.locator('h1')).toHaveText(name)
  const course = await numberIn(peer.url(), /\/classes\/(\d+)/)
  const unit = peer.getByTestId('unit-dialog')
  await peer.getByTestId('add-first-unit').click()
  await unit.getByRole('textbox').fill('Tea room')
  await unit.getByTestId('unit-dialog-confirm').click()
  await peer.getByRole('button', { name: 'Add lesson to Tea room' }).click()
  await unit.getByRole('textbox').fill('Tea tasting')
  await unit.getByTestId('unit-dialog-confirm').click()
  await expect(peer.locator('#lesson-title')).toHaveValue('Tea tasting')
  const lesson = await numberIn(peer.url(), /\/lessons\/(\d+)/)
  const steps = peer.getByRole('link', { name: /^Activities/ })
  await steps.click()
  await peer.getByTestId('add-activity-1').click()
  const drawer = peer.getByTestId('activity-drawer')
  await drawer.getByTestId('activity-title').fill('First tasting')
  const card = drawer.locator('[data-row-item]').first()
  for (const [column, value] of ['茶', 'chá', 'tea'].entries()) await card.locator('input').nth(column).fill(value)
  const save = drawer.getByRole('button', { name: 'Save activity' })
  await save.click()
  await expect(drawer).toBeHidden()
  const activity = peer.getByTestId('activity-slot').first()
  await expect(activity).toContainText('First tasting')
  await activity.getByRole('button').click()
  const finalTitle = 'Remember tea'
  await drawer.getByTestId('activity-title').fill(finalTitle)
  const edit = peer.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/activities/'))
  await save.click()
  expect((await edit).status()).toBe(200)
  await expect(drawer).toBeHidden()
  await expect(activity).toContainText(finalTitle)
  const storedCard = () => fixtureSql('SELECT title FROM flashcards WHERE lesson_id=' + lesson).trim()
  expect(storedCard()).toBe(finalTitle)
  await peer.getByRole('link', { name: /^Quiz/ }).click()
  await peer.getByTestId('quiz-draft-topic').fill('Review tea orders')
  const created = peer.waitForResponse('**/admin/ai/quiz-draft')
  await peer.getByTestId('quiz-draft-generate').click()
  // The new reviewer has no optional grants, unlike the seeded administrator.
  const permission = peer.getByRole('alertdialog', { name: 'AI text' })
  await expect(permission).toBeVisible()
  expect(usage()).toBe('0')
  const granted = peer.waitForResponse('**/users/me/privacy/TEXT')
  await permission.getByRole('button', { name: 'Allow', exact: true }).click()
  expect((await granted).status()).toBe(200)
  expect(fixtureSql("SELECT allowed FROM privacy_choices WHERE purpose='TEXT' AND user_id=" + actor).trim()).toBe('1')
  expect((await created).status()).toBe(200)
  const tags = peer.getByTestId('ai-draft-tag')
  await expect(tags).toHaveCount(5)
  const unreviewed = () =>
    fixtureSql(
      'SELECT COUNT(*),SUM(i.ai_draft) FROM quiz_questions i JOIN quizzes q ON i.quiz_id=q.id WHERE q.lesson_id=' +
        lesson,
    ).trim()
  expect(unreviewed()).toBe('5\t5')
  const rows = peer.getByTestId('quiz-question')
  for (const [i, answer] of ['茶', '水', '菜', '茶', '水'].entries()) {
    await expect(rows.nth(i).locator('.tag.is-strong')).toContainText(answer)
    const kept = peer.waitForResponse(/\/questions\/\d+\/keep/)
    await rows.nth(i).getByTestId('keep-question').click()
    expect((await kept).status()).toBe(200)
    await expect(tags).toHaveCount(4 - i)
    expect(unreviewed()).toBe('5\t' + (4 - i))
  }
  expect(usage()).toBe('1')
  await expect(peer.getByTestId('open-publish')).toBeDisabled()
  await peer.reload()
  await expect(rows).toHaveCount(5)
  await expect(tags).toHaveCount(0)
  await steps.click()
  await expect(activity).toContainText(finalTitle)
  await signOut(peer, reviewer)
  otherDevice.expectedConsoleErrors.push(failedWith(400))
  await peer.goto(link)
  await expect(peer.getByTestId('link-invalid')).toBeVisible()
  await peer.goto('/classes')
  await expect(peer.locator('.class-catalogue-results')).toBeVisible()
  await expect(peer.getByRole('link', { name: 'View class ' + name, exact: true })).toHaveCount(0)
  await sidebar(page).getByRole('link', { name: 'Content' }).click()
  const search = page.locator('#admin-classes-search')
  await search.fill(name)
  await search.press('Enter')
  await page.getByRole('link', { name: 'Open ' + name, exact: true }).click()
  await expect(page.getByTestId('class-lesson')).toContainText('Tea tasting')
  await page.getByTestId('delete-class').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page).toHaveURL(/\/admin\/content(?:\?|$)/)
  expect(
    fixtureSql(
      'SELECT (SELECT COUNT(*) FROM course_packages WHERE id=' +
        course +
        '),(SELECT COUNT(*) FROM lessons WHERE id=' +
        lesson +
        '),(SELECT COUNT(*) FROM quizzes WHERE lesson_id=' +
        lesson +
        ')',
    ).trim(),
  ).toBe('0\t0\t0')
  expect(storedCard()).toBe('')
  expect(usage()).toBe('1')
  await signIn(peer, reviewer, '/admin/content')
  await peer.locator('#admin-classes-search').fill(name)
  await peer.locator('#admin-classes-search').press('Enter')
  await expect(peer.getByTestId('admin-classes-clear')).toBeVisible()
  await expect(peer.getByTestId('admin-classes-row')).toHaveCount(0)

  // The workshop no longer exists, but both admins can still verify who removed it.
  await sidebar(page).getByRole('link', { name: 'Audit log' }).click()
  const deleted = page
    .getByTestId('admin-audit-row')
    .filter({ hasText: name })
    .filter({ hasText: 'Draft class deleted' })
  await expect(deleted).toContainText(staff.email)
  await deleted.getByRole('button').click()
  const auditDrawer = page.getByTestId('admin-audit-drawer')
  await expect(auditDrawer).toContainText(name)
  const what = await auditDrawer.locator('.admin-audit-what').innerText()
  const bookmark = new URL(page.url())
  const logId = Number(bookmark.searchParams.get('entry'))
  expect(logId).toBeGreaterThan(0)
  const deletion = () =>
    fixtureSql(
      "SELECT id,actor_user_id,target_label FROM audit_logs WHERE target_type='CoursePackage' AND action_type='ADMIN_CLASS_DELETE' AND target_id=" +
        course,
    ).trim()
  const stored = [logId, userId(staff.email), name].join('\t')
  expect(deletion()).toBe(stored)
  // Open the shared bookmark while filtering the log by a different author.
  bookmark.searchParams.set('actor', reviewer.email)
  const detail = peer.waitForResponse('**/admin/audit-logs/' + logId)
  await peer.goto(bookmark.href)
  expect((await detail).status()).toBe(200)
  const copy = peer.getByTestId('admin-audit-drawer')
  await expect(copy.locator('.admin-audit-what')).toHaveText(what)
  await expect(copy).toContainText(staff.email)
  await expect(copy).toContainText(name)
  await expect(copy.getByTestId('admin-audit-open-target')).toHaveCount(0)
  await copy.getByRole('button', { name: 'Close' }).click()
  await expect(peer.locator('#admin-audit-actor')).toHaveValue(reviewer.email)
  const creationRow = peer.getByTestId('admin-audit-row').filter({ hasText: name }).filter({ hasText: 'Class created' })
  await expect(creationRow).toContainText(reviewer.email)
  await expect(peer.getByTestId('admin-audit-row').filter({ hasText: 'Draft class deleted' })).toHaveCount(0)
  expect(deletion()).toBe(stored)
})
