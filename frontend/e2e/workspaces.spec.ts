import type { Page } from '@playwright/test'

import type { AiResponseReportReason } from '../src/types/api'
import type { SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS, type E2eAccount } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  newStudent,
  postponeSetup,
  registerStudent,
  resetNextRequest,
  resultOf,
  signIn,
  signOut,
  submitRegistration,
  test,
} from './support'
import { adminPages, learnerPages } from './workspacePaths'

const protectedLearnerPages = ['/student/setup', ...learnerPages]
const redirects = new Map([
  ['/student', '/student/home'],
  ['/student/practice', '/student/practice/flashcards'],
  ['/student/practice/mistakes', '/student/practice/revision'],
  ['/student/ai', '/student/ai/talk'],
  ['/admin', '/admin/dashboard'],
])

for (const [role, targets] of [
  ['guest', [...protectedLearnerPages, ...adminPages, ...redirects.keys()]],
  ['student', [...adminPages, '/admin']],
  ['admin', [...protectedLearnerPages, ...Array.from(redirects.keys()).filter((p) => p.startsWith('/student'))]],
] as const) {
  test(`each protected desktop address refuses the ${role} outside their workspace and keeps the destination`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    if (role !== 'guest') await signIn(page, E2E_ACCOUNTS[role])
    const unexpected: string[] = []
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (
        (role !== 'admin' && path.startsWith('/api/v1/admin/')) ||
        (role !== 'student' && path.startsWith('/api/v1/students/'))
      )
        unexpected.push(path)
    })
    for (const path of targets) {
      await test.step(path, async () => {
        await page.goto(path)
        await expect(page).toHaveURL(
          (url) =>
            url.pathname === (role === 'guest' ? '/auth' : '/unauthorized') &&
            url.searchParams.get('redirect') === (redirects.get(path) ?? path),
        )
        if (role === 'guest') await expect(page.getByTestId('login-submit')).toBeVisible()
        else await expect(page.getByRole('button', { name: 'Use another account' })).toBeVisible()
        await expect(page.getByTestId('topbar-account')).toHaveCount(0)
        expect(unexpected).toEqual([])
      })
    }
  })
}

// Dual-role users exist in the data model but there is no public role-grant endpoint. This fixture is
// limited to a newly registered disposable user and the loopback Playwright database.
async function asDualRole(page: Page, learner: E2eAccount, run: (id: number) => Promise<void>) {
  await signOut(page, learner)
  const id = userId(learner.email)
  fixtureSql(`INSERT INTO user_roles (user_id, role_id) SELECT ${id}, id FROM roles WHERE name='ADMIN'`)
  try {
    await run(id)
    await signOut(page, learner)
  } finally {
    fixtureSql(`DELETE ur FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=${id} AND r.name='ADMIN'`)
  }
}

test('an account with both roles can reach either workspace from Account without signing out', async ({ page }) => {
  const account = await registerStudent(page, 'Workspace Learner', 'workspaces')
  await page.goto('/student/account')
  const link = page.getByTestId('account-switch-workspace')
  await expect(page.getByTestId('account-delete')).toBeVisible()
  await expect(link).toHaveCount(0)
  await asDualRole(page, account, async () => {
    await signIn(page, account)
    await expect(page).toHaveURL(/\/admin\/dashboard$/)
    for (const [from, to, label] of [
      ['admin', '/student/home', 'Learner'],
      ['student', '/admin/dashboard', 'Admin'],
    ] as const) {
      await page.getByTestId('topbar-account').click()
      await expect(page).toHaveURL((url) => url.pathname === '/' + from + '/account')
      await expect(page.getByTestId('account-pref-daily-summary')).toBeVisible()
      await expect(page.getByTestId('account-hints')).toBeVisible()
      await expect(page.getByTestId('account-delete')).toHaveCount(0)
      await expect(link).toHaveAttribute('href', to)
      await link.click()
      if (from === 'admin') {
        // First visit to learner Home still honours onboarding for an account with both roles.
        await expect(page).toHaveURL(/\/student\/setup$/)
        await postponeSetup(page)
      }
      await expect(page).toHaveURL((url) => url.pathname === to)
      await expect(page.getByTestId('sidebar-role')).toHaveText(label)
      await page.reload()
      await expect(page.getByTestId('sidebar-role')).toHaveText(label)
    }
  })
})

test('a missing lesson download after joining can be reopened without enrolling twice', async ({
  page,
  expectedConsoleErrors,
}) => {
  await registerStudent(page, 'Lesson Recovery', 'lesson-recovery')
  const lesson = '/student/classes/1/lessons/1'
  expectedConsoleErrors.push(CONFLICT)
  const check = page.waitForResponse('**/students/classes/lessons/1')
  await page.goto('/unauthorized?redirect=' + encodeURIComponent(lesson))
  expect((await check).status()).toBe(409)
  let joins = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/students/classes/1/join')) joins++
  })
  expectedConsoleErrors.push(CONNECTION_RESET)
  const lessonDownload = '**/assets/StudentClassLessonPage-*.js'
  await page.route(lessonDownload, (route) => route.abort('connectionreset'))
  await page.getByTestId('system-join').click()
  const reopen = page.getByTestId('system-open-lesson')
  await expect(reopen).toBeVisible()
  await expect(page).not.toHaveURL(lesson)
  await page.unroute(lessonDownload)
  await reopen.click()
  await expect(page).toHaveURL(lesson)
  await expect(page.getByTestId('quiz-start')).toBeVisible()
  expect(joins).toBe(1)
})

test('signing out hides private data and keeps a working sign-in link while the public page is stalled', async ({
  page,
}) => {
  await registerStudent(page, 'Private Workspace', 'workspace-exit')
  await page.goto('/student/account')
  await expect(page.locator('#account-name')).toHaveValue('Private Workspace')
  // Hold the lazy route download until the user leaves the page.
  const download = Promise.withResolvers<void>()
  await page.route(
    '**/assets/LandingPage-*.js',
    async (route) => {
      await download.promise
      await route.continue()
    },
    { times: 1 },
  )
  try {
    await page.getByRole('button', { name: 'Sign out' }).click()
    const fallback = page.locator('.route-fallback a[href="/auth"]')
    await expect(fallback).toBeVisible()
    await expect(page.locator('#account-name')).toHaveCount(0)
    await fallback.click()
    await expect(page.getByTestId('login-submit')).toBeVisible()
  } finally {
    download.resolve()
  }
  await page.goto('/student/account')
  await expect(page).toHaveURL(/\/auth\?redirect=/)
})

test('registration requires the age and policy confirmation both on the form and on the server', async ({
  page,
  expectedConsoleErrors,
}) => {
  const learner = newStudent('Registration Test', 'consent')
  const stored = () =>
    fixtureSql(`SELECT COUNT(u.id),COUNT(p.id) FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id
      WHERE u.email='${learner.email}'`).trim()

  await page.goto('/')
  await page.locator('.landing-hero-copy a[href*="register"]').click()
  const submit = page.getByTestId('register-submit')
  await submit.click()
  await expect(page.getByTestId('register-summary')).toBeFocused()
  await expect(submit).toBeDisabled()
  await page.locator('#register-full-name').fill(learner.name)
  await page.locator('#register-email').fill('learner@')
  await expect(page.locator('#register-email-error')).toBeVisible()
  const registration = page.locator('#auth-tab-register')
  const login = page.locator('#auth-tab-signin')
  await registration.press('ArrowLeft')
  await expect(login).toBeFocused()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await login.press('End')
  await expect(registration).toBeFocused()
  await expect(page.locator('#register-full-name')).toHaveValue(learner.name)
  await expect(page.locator('#register-email')).toHaveValue('learner@')
  await page.locator('#register-email').fill(learner.email)
  await page.locator('#register-password').fill(learner.password)
  await page.locator('#register-confirm-password').fill('Does not match')
  await expect(page.locator('#register-confirm-error')).toBeVisible()
  await page.locator('#register-confirm-password').fill(learner.password)
  await expect(page.locator('#register-consent-error')).toBeVisible()
  await expect(submit).toBeDisabled()
  expect(stored()).toBe('0\t0')
  await page.getByTestId('register-consent').check()

  // Send the form without consent, then with false. Each refusal must leave the address free for a corrected one.
  const endpoint = '**/api/v1/auth/register/student'
  expectedConsoleErrors.push(failedWith(400))
  for (const consent of [undefined, false]) {
    await page.route(
      endpoint,
      (route) =>
        route.continue({
          postData: JSON.stringify({ ...route.request().postDataJSON(), consent }),
        }),
      { times: 1 },
    )
    const rejected = page.waitForResponse(endpoint)
    await submit.click()
    expect((await rejected).status()).toBe(400)
    await expect(page.getByTestId('register-error')).toBeVisible()
    await expect(page.locator('#register-email')).toHaveValue(learner.email)
    expect(stored()).toBe('0\t0')
  }
  const created = page.waitForResponse(endpoint)
  await submit.click()
  expect((await created).request().postDataJSON().consent).toBe(true)
  await expect(page).toHaveURL('/student/setup')
  await postponeSetup(page)
  expect(stored()).toBe('1\t1')
  await signOut(page, learner)
  await signIn(page, learner)
  await expect(page).toHaveURL('/student/home')
  await expect(page.getByTestId('home-next')).toBeVisible()
  expect(stored()).toBe('1\t1')
})

test('an expired reply window preserves the refused draft, then a staff reopen gives the learner a new window', async ({
  page,
  expectedConsoleErrors,
}) => {
  const account = await registerStudent(page, 'Deadline Learner', 'support-deadline')
  const subject = 'Saving a lesson for later'
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Can I return to the same lesson?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  const number = new URL(page.url()).searchParams.get('request')
  if (!number || !/^\d+$/.test(number)) throw new Error('No support number')
  const row = ' FROM support_requests WHERE request_number=' + number
  const status = () => fixtureSql('SELECT request_status' + row).trim()
  expect(status()).toEqual('OPEN')
  await signOut(page, account)
  const admin = E2E_ACCOUNTS.admin
  await signIn(page, admin, '/admin/notifications')
  const notices = page.getByTestId('notification-item').filter({ hasText: '#' + number })
  await notices.first().getByTestId('notification-open').click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(subject)
  await detail.getByTestId('admin-support-reply').fill('Choose the lesson from My classes.')
  await detail.getByTestId('admin-support-send').click()
  await expect(detail).toContainText('Delivered in Support')
  expect(fixtureSql('SELECT TIMESTAMPDIFF(SECOND,last_support_reply_at,closes_at)' + row).trim()).toEqual('604800')
  await signOut(page, admin)
  const path = '/student/support?request=' + number
  await signIn(page, account, path)
  const thread = page.locator('.support-messages li')
  await expect(thread).toHaveCount(2)
  const draft = 'What if I change computers?'
  await page.locator('#ticket-body').fill(draft)
  // Advance only this reply deadline, preserving the version still open in the browser.
  const expire = () =>
    fixtureSql(
      `UPDATE support_requests SET last_support_reply_at=last_support_reply_at - INTERVAL 8 DAY,
        closes_at=closes_at - INTERVAL 8 DAY WHERE request_status='ANSWERED' AND request_number=${number};
        SELECT closes_at${row}`,
    ).trim()
  const deadline = expire()
  expect(deadline).toMatch(/^\d{4}-\d\d-\d\d /)
  expectedConsoleErrors.push(failedWith(409))
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/support/' + number + '/replies'))
  await page.getByTestId('ticket-send').click()
  expect((await refused).status()).toBe(409)
  await expect(page.locator('#ticket-draft')).toHaveValue(draft)
  await expect(page.locator('#ticket-draft')).toHaveAttribute('readonly', '')
  await expect(thread).toHaveCount(2)
  await expect(page.getByTestId('ticket-send')).toBeHidden()
  await page.getByTestId('topbar-account').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/')
  await signIn(page, admin, '/admin/support')
  await page.getByTestId('admin-support-tab-solved').click()
  await page
    .getByTestId('admin-support-item')
    .filter({ hasText: '#' + number })
    .click()
  await expect(detail).toContainText(subject)
  expect(fixtureSql('SELECT request_status, closed_by, solved_at' + row).trim()).toEqual('SOLVED\tAUTO\t' + deadline)
  const refreshed = page.waitForResponse('**/admin/support?*')
  await detail.getByTestId('admin-support-reopen').click()
  await expect(detail.getByTestId('admin-support-solve')).toBeVisible()
  expect((await refreshed).status()).toBe(200)
  expect(status()).toEqual('ANSWERED')
  expect(fixtureSql('SELECT closes_at > last_support_reply_at + INTERVAL 7 DAY' + row).trim()).toEqual('1')

  // A successful solve response can report an automatic closure instead of the admin's decision.
  const reply = detail.getByTestId('admin-support-reply')
  const unsent = 'You can continue the lesson on another computer.'
  await reply.fill(unsent)
  const secondDeadline = expire()
  const solved = page.waitForResponse('**/admin/support/*/solve?*')
  await detail.getByTestId('admin-support-solve').click()
  expect((await resultOf<SupportRequestDetail>(solved)).request).toMatchObject({ status: 'SOLVED', closedBy: 'AUTO' })
  expect(fixtureSql('SELECT solved_at' + row).trim()).toBe(secondDeadline)
  await expect(detail).toContainText('Closed by itself on')
  await expect(page.getByTestId('toast').getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(detail.locator('#admin-support-draft')).toHaveValue(unsent)
  await expect(detail.locator('#admin-support-draft')).toHaveAttribute('readonly', '')
  await detail.getByTestId('admin-support-reopen').click()
  await expect(reply).toHaveValue(unsent)
  await reply.clear()
  await signOut(page, admin)
  await signIn(page, account, path)
  await expect(page.locator('#ticket-body')).toHaveValue('')
  await page.locator('#ticket-body').fill(draft)
  await page.getByTestId('ticket-send').click()
  await expect(thread).toHaveCount(3)
  await page.reload()
  await expect(thread.last()).toContainText(draft)
  expect(status()).toEqual('OPEN')
  await signOut(page, account)
  await signIn(page, admin, '/admin/notifications')
  await notices.first().getByTestId('notification-open').click()
  await expect(detail).toContainText(draft)
  await detail.getByTestId('admin-support-solve').click()
  await expect(detail.getByTestId('admin-support-reopen')).toBeVisible()
  expect(fixtureSql('SELECT request_status, closed_by' + row).trim()).toEqual('SOLVED\tSUPPORT')
})

test('stale lesson and activity bookmarks follow their real parents without losing the destination', async ({
  page,
}) => {
  const lesson = '/classes/1/lessons/1'
  const suffix = '?from=bookmark#saved'
  await signIn(page, E2E_ACCOUNTS.admin)
  await page.goto('/admin/content/classes/2/lessons/1/quiz?created=1&from=bookmark#saved')
  await expect(page).toHaveURL('/admin/content' + lesson + '/quiz' + suffix)
  await expect(page.getByTestId('quiz-question')).toHaveCount(5)
  await page.reload()
  await expect(page).toHaveURL('/admin/content' + lesson + '/quiz' + suffix)
  await page.locator('a[href="/admin/content/classes/1"]').click()
  await expect(page).toHaveURL('/admin/content/classes/1')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, E2E_ACCOUNTS.student)
  await page.goto('/student/classes/2/lessons/1' + suffix)
  await expect(page).toHaveURL('/student' + lesson + suffix)
  const cards = '/activities/flashcards/7'
  await expect(page.locator('a[href$="' + cards + '"]').first()).toBeVisible()
  await page.goto('/student/classes/2/lessons/2' + cards + suffix)
  await expect(page).toHaveURL('/student' + lesson + cards + suffix)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Classmate Phrases' })).toBeVisible()
  for (let card = 1; card <= 5; card++) {
    await expect(page.getByText('Card ' + card + ' of 5')).toBeVisible()
    await page.getByRole('button', { name: /Show meaning$/ }).click()
    await page.getByRole('button', { name: 'Next', exact: true }).click()
  }
  await expect(page.getByRole('status').filter({ hasText: 'Completed' })).toContainText('All 5 cards reviewed.')
  await page.getByRole('button', { name: 'Leave the activity' }).click()
  await expect(page).toHaveURL('/student' + lesson)
  await expect(page.getByRole('link', { name: 'Classmate Phrases Flashcards · Done' })).toBeVisible()
})

test('classmates using the same computer keep score and support bookmarks separate', async ({
  page,
  expectedConsoleErrors,
}) => {
  const owner = E2E_ACCOUNTS.student
  const subject = 'My question about the greeting'
  await signIn(page, owner, '/student/classes')
  await page.getByRole('link', { name: 'Open class: Mandarin for Campus Life' }).click()
  await page.getByRole('link', { name: 'Meeting Classmates In progress', exact: true }).click()
  await page.getByRole('link', { name: 'See best result' }).click()
  const score = page.getByTestId('quiz-result')
  await expect(score).toContainText('80%')
  const resultLink = page.url()
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('What should I review before meeting a classmate?')
  await page.locator('#ticket-file').setInputFiles({
    name: 'greeting.png',
    mimeType: 'image/png',
    buffer: await page.locator('#ticket-body').screenshot(),
  })
  await page.getByTestId('ticket-send').click()
  const title = page.getByTestId('ticket-title')
  await expect(title).toContainText(subject)
  await expect(page.getByTestId('ticket-screenshot')).toBeVisible()
  const ticketLink = page.url()
  await signOut(page, owner)

  // The next learner has access to this class, but the bookmarked result and ticket are personal.
  const classmate = await registerStudent(page, 'New Classmate', 'classmate')
  await postponeSetup(page)
  await page.goto('/student/classes/find')
  await page.getByRole('link', { name: 'View class Mandarin for Campus Life' }).click()
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  expectedConsoleErrors.push(failedWith(404))
  const missingScore = page.waitForResponse(/\/students\/classes\/quiz-attempts\/\d+$/)
  await page.goto(resultLink)
  expect((await missingScore).status()).toBe(404)
  await expect(score).toHaveCount(0)
  await expect(page.locator('.quiz-review-item')).toHaveCount(0)
  await page.locator('.state-panel a[href="/student/classes"]').click()
  await page.getByRole('link', { name: 'Open class: Mandarin for Campus Life' }).click()
  await page.getByRole('link', { name: 'Meeting Classmates Not started', exact: true }).click()
  await expect(page.getByTestId('quiz-start')).toBeVisible()
  await expect(page.getByRole('link', { name: 'See best result' })).toHaveCount(0)
  const missingTicket = page.waitForResponse(/\/users\/me\/support\/\d+$/)
  await page.goto(ticketLink)
  expect((await missingTicket).status()).toBe(404)
  await expect(page.locator('.support-panel .state-panel')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(subject)
  await expect(page.getByTestId('ticket-screenshot')).toHaveCount(0)
  await expect(page.getByTestId('ticket-send')).toBeHidden()
  await expect(page.getByTestId('ticket-send')).toBeDisabled()
  await expect(page.locator('#ticket-body')).toBeHidden()
  await page.getByTestId('new-ticket').click()
  await page.locator('#ticket-subject').fill('Finding my own lessons')
  await page.locator('#ticket-body').fill('How do I keep track of my next lesson?')
  await page.getByTestId('ticket-send').click()
  await expect(title).toContainText('Finding my own lessons')
  expect(page.url()).not.toBe(ticketLink)
  await page.reload()
  await expect(title).toContainText('Finding my own lessons')
  await expect(page.getByRole('main')).not.toContainText(subject)
  await signOut(page, classmate)

  await signIn(page, owner)
  await page.goto(ticketLink)
  await expect(title).toContainText(subject)
  await expect(page.getByTestId('ticket-screenshot')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('Finding my own lessons')
  await page.goto(resultLink)
  await expect(score).toContainText('80%')
  await expect(page.locator('.quiz-review-item')).toHaveCount(1)
})

test('a dual-role requester keeps the learner reply but no finished admin task in the shared inbox', async ({
  page,
  otherDevice,
}) => {
  const learner = await registerStudent(page, 'Support Workspaces', 'support-workspaces')
  await postponeSetup(page)
  await asDualRole(page, learner, async (id) => {
    await signIn(page, learner, '/student/support')
    const subject = 'Which keyboard can I use?'
    await page.locator('#ticket-subject').fill(subject)
    await page.locator('#ticket-body').fill('I want to practise typing Chinese.')
    await page.getByTestId('ticket-send').click()
    await expect(page.getByTestId('ticket-title')).toContainText(subject)
    const number = new URL(page.url()).searchParams.get('request')
    expect(number).toMatch(/^\d+$/)
    await page.goto('/admin/notifications')
    const notices = page.getByTestId('notification-item').filter({ hasText: '#' + number })
    await expect(notices).toHaveCount(1)
    await expect(notices).toContainText(subject)

    const agent = otherDevice.page
    await signIn(agent, E2E_ACCOUNTS.admin, '/admin/notifications')
    await agent.getByTestId('notification-item').filter({ hasText: subject }).getByTestId('notification-open').click()
    const detail = agent.getByTestId('admin-support-detail')
    await expect(detail).toContainText(subject)
    const reply = 'You can use the pinyin keyboard.'
    await detail.getByTestId('admin-support-reply').fill(reply)
    await detail.getByTestId('admin-support-send').click()
    await expect(detail).toContainText('Delivered in Support')
    await page.reload()
    await expect(notices.filter({ hasText: 'Support replied' })).toBeVisible()
    expect(await notices.allInnerTexts()).toHaveLength(1)
    await notices.getByTestId('notification-open').click()
    await expect(page).toHaveURL('/student/support?request=' + number)
    await expect(page.locator('.support-messages')).toContainText(reply)
    await page.getByTestId('ticket-close').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
    await page.goto('/student/notifications')
    await expect(notices).toHaveCount(1)
    await expect(notices.getByTestId('notification-mark-read')).toHaveCount(0)
    expect(
      fixtureSql(`SELECT target_path, notification_status FROM notifications
      WHERE user_id=${id} AND target_type='SupportRequest'`).trim(),
    ).toBe('/student/support?request=' + number + '\tREAD')
  })
})

async function sendHintReport(page: Page, note: string, reason?: AiResponseReportReason) {
  const mode = page.getByTestId('hint-mode-on-request')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/student/learn/lessons/1')
  await page.getByTestId('hint-show').click()
  await expect(page.getByTestId('hint-card')).toBeVisible()
  await page.getByTestId('hint-report').click()
  if (reason) await page.getByTestId('hint-report-dialog').getByRole('combobox').selectOption(reason)
  await page.getByTestId('hint-report-dialog').getByRole('textbox').fill(note)
  await page.getByTestId('hint-report-send').click()
  await expect(page.getByTestId('hint-report')).toBeDisabled()
}

test('a dual-role reporter keeps the review decision after the task leaves the admin queue', async ({
  page,
  otherDevice,
}) => {
  const learner = await registerStudent(page, 'Report Workspaces', 'report-workspaces')
  await postponeSetup(page)
  await asDualRole(page, learner, async (id) => {
    await signIn(page, learner, '/student/account')
    const note = 'Please add a tone example to this hint.'
    await sendHintReport(page, note)
    await page.goto('/student/notifications')
    const notices = page.getByTestId('notification-item')
    await expect(notices.filter({ hasText: 'AI report needs review' })).toBeVisible()
    const agent = otherDevice.page
    await signIn(agent, E2E_ACCOUNTS.admin, '/admin/notifications')
    await agent
      .getByTestId('notification-item')
      .filter({ hasText: learner.name })
      .filter({ hasText: 'AI report needs review' })
      .getByTestId('notification-open')
      .click()
    const detail = agent.getByTestId('admin-ai-report-detail')
    await expect(detail).toContainText(note)
    const reply = 'Thank you for pointing out the missing example.'
    await detail.getByRole('textbox').fill(reply)
    await detail.getByRole('button', { name: 'Resolve', exact: true }).click()
    await expect(detail).toContainText(reply)
    await page.reload()
    const decision = notices.filter({ hasText: /admin replied/i })
    await expect(decision).toBeVisible()
    expect(await notices.filter({ hasText: 'AI report needs review' }).count()).toBe(0)
    await decision.getByTestId('notification-open').click()
    await expect(page.getByTestId('ai-my-reports')).toContainText(reply)
    await page.reload()
    await expect(page.getByTestId('ai-my-reports')).toContainText(reply)
    expect(
      fixtureSql(`SELECT notification_type, notification_status FROM notifications
      WHERE user_id=${id} AND target_type='AI_RESPONSE_REPORT'`).trim(),
    ).toBe('AI_REPORT_REVIEW\tREAD')
  })
})

test('undo reading an admin task cannot put a withdrawn ticket back into unread work', async ({
  page,
  otherDevice,
}) => {
  const learner = otherDevice.page
  await registerStudent(learner, 'Question Author', 'withdraw-task')
  await postponeSetup(learner)
  await learner.goto('/student/support')
  const subject = 'Where is the class catalogue?'
  await learner.locator('#ticket-subject').fill(subject)
  await learner.locator('#ticket-body').fill('I would like to browse new classes.')
  await learner.getByTestId('ticket-send').click()
  await expect(learner.getByTestId('ticket-title')).toContainText(subject)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/notifications')
  const task = page.getByTestId('notification-item').filter({ hasText: subject })
  await task.getByTestId('notification-mark-read').click()
  const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo' })
  await undo.hover()
  await learner.getByTestId('ticket-close').click()
  await learner.getByTestId('confirm-dialog-confirm').click()
  await expect(learner.locator('.support-panel').last()).toContainText('This request is closed.')
  const response = page.waitForResponse('**/notifications/unread')
  await undo.click()
  expect(await resultOf(response)).toEqual([])
  await page.reload()
  await expect(task).toBeVisible()
  await expect(task.getByTestId('notification-mark-read')).toHaveCount(0)
  await task.getByTestId('notification-open').click()
  await expect(page.getByTestId('admin-support-detail')).toContainText(subject)
  await expect(page.getByTestId('admin-support-reopen')).toBeVisible()
})

test('undo all restores an open ticket but excludes the AI report reviewed on a second device', async ({
  page,
  otherDevice,
}) => {
  const learner = await registerStudent(page, 'Two Open Tasks', 'two-tasks')
  await postponeSetup(page)
  await page.goto('/student/support')
  const subject = 'Opening a lesson guide'
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Which guide goes with my lesson?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  await page.goto('/student/account')
  const note = 'Is the example in this tip appropriate for beginners?'
  await sendHintReport(page, note, 'INAPPROPRIATE_CONTENT')
  await page.getByTestId('focus-close').click()
  const leave = page.getByTestId('confirm-dialog-confirm')
  await expect(leave.or(page.getByTestId('topbar-account'))).toBeVisible()
  if (await leave.isVisible()) await leave.click()
  await expect(page).toHaveURL(/\/student\/learn(?:\?|$)/)
  await signOut(page, learner)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai')
  const detail = page.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(note)
  await expect(detail).toContainText('Unsafe or inappropriate')
  const decision = 'This example is suitable for a first lesson.'
  await detail.getByRole('textbox').fill(decision)

  const inbox = otherDevice.page
  await signIn(inbox, E2E_ACCOUNTS.admin, '/admin/notifications')
  const notices = inbox.getByTestId('notification-item')
  const report = notices.filter({ hasText: learner.name }).filter({ hasText: 'AI report needs review' })
  const ticket = notices.filter({ hasText: subject })
  for (const row of [ticket, report]) await expect(row.getByTestId('notification-mark-read')).toBeVisible()
  const marked = inbox.waitForResponse('**/notifications/read-all')
  await inbox.getByTestId('notifications-mark-all').click()
  const ids = await resultOf<number[]>(marked)
  const undo = inbox.getByTestId('toast').getByRole('button', { name: 'Undo' })
  await undo.hover()
  for (const row of [ticket, report]) await expect(row.getByTestId('notification-mark-read')).toHaveCount(0)
  await detail.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(detail).toContainText(decision)
  const response = inbox.waitForResponse('**/notifications/unread')
  await undo.click()
  expect(await resultOf<number[]>(response)).toHaveLength(ids.length - 1)
  await expect(ticket.getByTestId('notification-mark-read')).toBeVisible()
  await expect(report.getByTestId('notification-mark-read')).toHaveCount(0)
  await inbox.reload()
  await expect(report).toBeVisible()
  await expect(report.getByTestId('notification-mark-read')).toHaveCount(0)
  await ticket.getByTestId('notification-open').click()
  const support = inbox.getByTestId('admin-support-detail')
  await expect(support).toContainText(subject)
  const answer = 'Use the guide for your current unit.'
  await support.getByTestId('admin-support-reply').fill(answer)
  await support.getByTestId('admin-support-send').click()
  await expect(support).toContainText('Delivered in Support')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, learner, '/student/notifications')
  const received = page.getByTestId('notification-item')
  await received
    .filter({ hasText: /admin replied/i })
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ai-my-reports')).toContainText(decision)
  await expect(page.getByTestId('ai-my-reports')).toContainText('Unsafe or inappropriate')
  await page.goto('/student/notifications')
  await received.filter({ hasText: 'Support replied' }).getByTestId('notification-open').click()
  await expect(page.locator('.support-messages')).toContainText(answer)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
})

for (const fromVideo of [false, true]) {
  test(
    'every support topic reaches staff and closes in its own thread from ' + (fromVideo ? 'lesson video' : 'Support'),
    async ({ page, otherDevice, expectedConsoleErrors }) => {
      test.setTimeout(165_000)
      const learner = await registerStudent(page, 'Help Topics', fromVideo ? 'player-topics' : 'ticket-topics')
      const uid = userId(learner.email)
      await postponeSetup(page)
      const lesson = '/student/classes/1/lessons/1'
      const agent = otherDevice.page
      if (fromVideo) {
        await page.goto('/student/classes/1')
        await page.getByTestId('join-class').click()
        await expect(page).toHaveURL('/student/classes')
        await page.locator('.student-classes-actions .btn-primary').click()
        await expect(page).toHaveURL(lesson)
        await expect(page.locator('.lesson-video-row a')).toBeVisible()
        await signIn(agent, E2E_ACCOUNTS.admin, '/admin/content/classes/1/lessons/1')
        await agent.locator('#lesson-video-file').setInputFiles('e2e/fixtures/Playback.webm')
        await expect(agent.locator('.lesson-video-file')).toContainText('Playback')
        await agent.getByTestId('open-publish').click()
        await agent.getByTestId('publish-confirm').click()
        await expect(agent.getByTestId('publish-dialog')).toBeHidden()
        await page.reload()
        await expect(page.locator('.lesson-video')).toContainText('Playback')
        expectedConsoleErrors.push(CONNECTION_RESET)
      } else await page.goto('/student/support')
      const threads = []
      const topics = [
        ['CLASSES', 'Classes'],
        ['LEARNING', 'Learn & Practice'],
        ['AI_HELPER', 'AI Helper'],
        ['SAFETY', 'Safety concern'],
        ['OTHER', 'Something else'],
        ['ACCOUNT', 'Account & sign-in'],
      ] as const
      for (const [topic, label] of topics) {
        const message = 'Please check the lesson access for ' + label + '.'
        const subject = 'Help with ' + label
        if (fromVideo) {
          if (threads.length) await page.reload()
          await resetNextRequest(page, '**/stream*')
          await page.getByTestId('video-play').click()
          await expect(page.getByTestId('video-error')).toBeVisible()
          await page.getByTestId('video-report').click()
          await page.getByTestId('report-problem').getByRole('combobox').selectOption(topic)
          await page.getByTestId('report-problem-message').fill(message)
        } else {
          if (threads.length) await page.getByTestId('new-ticket').click()
          await page.locator('#ticket-topic').selectOption(topic)
          await page.locator('#ticket-subject').fill(subject)
          await page.locator('#ticket-body').fill(message)
        }
        const sent = page.waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().endsWith('/users/me/support'),
        )
        await page.getByTestId(fromVideo ? 'report-problem-send' : 'ticket-send').click()
        const { number } = await resultOf<{ number: number }>(sent)
        expect(number).toBeGreaterThan(0)
        threads.push({ number, topic, label, message, reply: 'Checked your request about ' + label + '.' })
        if (fromVideo) await expect(page.getByTestId('report-problem')).toBeHidden()
        else await expect(page.getByTestId('ticket-title')).toContainText(subject)
      }
      if (fromVideo) {
        const watched = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/video/watched'))
        await page.getByTestId('video-retry').click()
        await expect(page.locator('.lesson-video video')).toBeVisible()
        expect((await watched).status()).toBe(200)
        await expect.poll(() => page.locator('.lesson-video video').evaluate((el) => el.ended)).toBe(true)
        await agent.goto('/admin/notifications')
      } else await signIn(agent, E2E_ACCOUNTS.admin, '/admin/notifications')
      const ticket = (client: Page, number: number) =>
        client.getByTestId('notification-item').filter({ hasText: new RegExp('#' + number + '(?![0-9])') })
      const detail = agent.getByTestId('admin-support-detail')
      for (const { number, label, message, reply } of threads) {
        await ticket(agent, number).getByTestId('notification-open').click()
        await expect(detail.locator('header')).toContainText(label)
        await expect(detail).toContainText(message)
        if (fromVideo) await expect(detail).toContainText('Page: ' + lesson)
        await detail.getByTestId('admin-support-reply').fill(reply)
        await detail.getByTestId('admin-support-send').click()
        await expect(detail).toContainText('Delivered in Support')
        await expect(detail).toContainText(reply)
        await agent.goto('/admin/notifications')
        await expect(ticket(agent, number).getByTestId('notification-mark-read')).toHaveCount(0)
      }
      for (const { number, topic, message, reply } of threads) {
        await page.goto('/student/notifications')
        await ticket(page, number).getByTestId('notification-open').click()
        await expect(page).toHaveURL('/student/support?request=' + number)
        const messages = page.locator('.support-messages li')
        await expect(messages).toHaveCount(2)
        await expect(messages.first()).toContainText(message)
        await expect(messages.last()).toContainText(reply)
        await page.getByTestId('ticket-close').click()
        await page.getByTestId('confirm-dialog-confirm').click()
        await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
        expect(
          fixtureSql(
            'SELECT request_topic,request_status,closed_by FROM support_requests WHERE requester_user_id=' +
              uid +
              ' AND request_number=' +
              number,
          ).trim(),
        ).toBe(topic + '\tSOLVED\tREQUESTER')
      }
      await page.reload()
      await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
      expect(Number(fixtureSql('SELECT COUNT(*) FROM support_requests WHERE requester_user_id=' + uid))).toBe(
        topics.length,
      )
    },
  )
}

test('changing a live class theme and suggested unit follows the visitor through enrolment', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(130_000)
  const visitor = otherDevice.page
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content/classes/1/details')
  const title = await page.getByTestId('class-title').inputValue()
  const category = page.locator('select[id$="-theme"]')
  const unit = page.locator('select[id$="-best-after"]')
  const description = page.locator('textarea')
  const about = await description.inputValue()
  const original = [await category.inputValue(), await unit.inputValue()] as const
  const save = page.getByTestId('save-details')
  const card = visitor.locator('.class-catalogue-card').filter({ hasText: title })
  const facts = visitor.getByTestId('pub-class-facts')
  const choices = await category.locator('option').count()
  const units = await unit.locator('option').count()
  expect(choices).toBe(6)
  expect(units).toBeGreaterThan(1)
  async function saveDetails(expected: readonly string[]) {
    const saved = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/admin/classes/1'),
    )
    await save.click()
    expect((await saved).status()).toBe(200)
    await expect(save).toBeDisabled()
    expect(fixtureSql('SELECT category_id,best_after_unit FROM course_packages WHERE id=1').trim()).toBe(
      expected.join('\t'),
    )
  }
  // Check each choice first, then remove all optional metadata before registering.
  for (let index = units - 1; index >= 0; index--) {
    const themeIndex = index === 0 ? 0 : 1 + ((index - 1) % (choices - 1))
    await category.selectOption({ index: themeIndex })
    await unit.selectOption({ index })
    if (!index) await description.clear()
    const theme = await category.locator('option:checked').innerText()
    const suggested = await unit.inputValue()
    const draft = (await unit.locator('option:checked').innerText()).includes('draft, not shown to learners')
    await saveDetails(index ? [await category.inputValue(), suggested] : ['NULL', 'NULL'])
    await visitor.goto('/classes')
    await expect(card).toBeVisible()
    const tag = card.locator('.class-catalogue-card-tags')
    if (index) {
      await expect(tag).toHaveText(theme)
      const filters = visitor.getByRole('group', { name: 'Filter classes by theme' })
      const filter = filters.getByRole('button').filter({ hasText: theme })
      await filter.click()
      await expect(filter).toHaveAttribute('aria-pressed', 'true')
      if (draft) await expect(card).not.toContainText('best after Unit')
      else await expect(card).toContainText('best after Unit ' + suggested)
    } else {
      await expect(tag).toHaveCount(0)
      await expect(card.getByTestId('class-card-description')).toHaveCount(0)
      await expect(card).not.toContainText('best after Unit')
    }
    await card.getByRole('link').click()
    await expect(facts).toBeVisible()
    if (index) {
      await expect(facts).toContainText(theme)
      if (draft) await expect(facts).not.toContainText('best after Unit')
      else await expect(facts).toContainText('best after Unit ' + suggested + ' of Learn')
    } else {
      await expect(facts).not.toContainText('best after Unit')
      await expect(visitor.locator('.pub-class-about')).toHaveCount(0)
    }
  }
  await visitor.getByTestId('pub-class-register').click()
  await submitRegistration(visitor, newStudent('Class Visitor', 'live-class'))
  await expect(visitor).toHaveURL('/student/classes/1')
  await expect(visitor.locator('h1')).toHaveText(title)
  await expect(visitor.locator('.student-class-join-about')).toHaveCount(0)
  await expect(visitor.getByTestId('class-preview-facts')).not.toContainText('best after Unit')
  await category.selectOption(original[0])
  await unit.selectOption(original[1])
  await description.fill(about)
  await saveDetails(original)
  await visitor.reload()
  await expect(visitor.locator('.student-class-join-about')).toHaveText(about)
  await expect(visitor.getByTestId('class-preview-facts')).toContainText('best after Unit ' + original[1] + ' of Learn')
  // Hiding a Learn unit must hide the recommendation without erasing the association.
  await page.goto('/admin/content/learning-path')
  await page.getByTestId('open-unit-' + original[1]).click()
  await page.getByTestId('unit-unpublish').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('unit-publish')).toBeVisible()
  await visitor.reload()
  await expect(visitor.getByTestId('join-class')).toBeVisible()
  await expect(visitor.getByTestId('class-preview-facts')).not.toContainText('best after Unit')
  expect(fixtureSql('SELECT best_after_unit FROM course_packages WHERE id=1').trim()).toBe(original[1])
  await page.getByTestId('unit-publish').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('unit-unpublish')).toBeVisible()
  await visitor.reload()
  await expect(visitor.getByTestId('class-preview-facts')).toContainText('best after Unit ' + original[1] + ' of Learn')
  await visitor.getByTestId('join-class').click()
  await expect(visitor).toHaveURL('/student/classes')
  await expect(visitor.getByTestId('my-class-next')).toContainText('Meeting Classmates')
  await visitor.locator('.student-classes-actions .btn-primary').click()
  await expect(visitor).toHaveURL('/student/classes/1/lessons/1')
  await expect(visitor.locator('h1')).toHaveText('Meeting Classmates')
})

test('a shared report bookmark stays private after changing learners and leads back to each learner’s own reports', async ({
  page,
  expectedConsoleErrors,
}) => {
  const owner = E2E_ACCOUNTS.student
  await signIn(page, owner, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: 'An admin replied to your AI report' })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(page).toHaveURL(/\/student\/ai\/ask\?report=\d+$/)
  const bookmark = page.url()
  const endpoint = '**/api/v1/ai/reports/' + new URL(bookmark).searchParams.get('report')
  const reports = page.getByTestId('ai-my-reports')
  const reply = 'Thanks — the answer was too short. SparkBot now explains both.'
  await expect(reports.locator('.ai-report-item')).toContainText(reply)
  await signOut(page, owner)

  const next = await registerStudent(page, 'Report Reader', 'private-report')
  await postponeSetup(page)
  expectedConsoleErrors.push(failedWith(404))
  const refused = page.waitForResponse(endpoint)
  await page.goto(bookmark)
  expect((await refused).status()).toBe(404)
  await expect(reports.getByRole('alert')).toContainText('Your reports could not be loaded.')
  await expect(reports.locator('.ai-report-item')).toHaveCount(0)
  await expect(page.getByRole('main')).not.toContainText(reply)
  const retry = page.waitForResponse(endpoint)
  await reports.getByRole('button', { name: 'Try again' }).click()
  expect((await retry).status()).toBe(404)
  await expect(reports.getByRole('alert')).toBeVisible()
  await reports.getByRole('link', { name: 'All reports' }).click()
  await expect(page).toHaveURL('/student/ai/ask')
  await expect(reports).toContainText('No reports yet')
  await page.reload()
  await expect(reports).toContainText('No reports yet')
  await signOut(page, next)

  await signIn(page, owner)
  const restored = page.waitForResponse(endpoint)
  await page.goto(bookmark)
  expect((await restored).status()).toBe(200)
  await expect(reports.locator('.ai-report-item')).toContainText(reply)
  await reports.getByRole('link', { name: 'All reports' }).click()
  await expect(reports).toContainText('How do I introduce myself in Mandarin?')
})
