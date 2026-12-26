import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql } from './localDatabase'
import { CONNECTION_RESET, expect, failedWith, newStudent, registerStudent, signIn, signOut, test } from './support'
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
test('an account with both roles can reach either workspace from Account without signing out', async ({ page }) => {
  const account = await registerStudent(page, 'Workspace Learner', 'workspaces')
  const { email } = account
  await page.goto('/student/account')
  const link = page.getByTestId('account-switch-workspace')
  await expect(page.getByTestId('account-delete')).toBeVisible()
  await expect(link).toHaveCount(0)
  await signOut(page, account)
  if (!/^e2e\.workspaces\.\d+@example\.test$/.test(email)) throw new Error('Unexpected fixture address')
  try {
    fixtureSql(
      `INSERT INTO user_roles (user_id,role_id) SELECT u.id,r.id FROM users u CROSS JOIN roles r WHERE u.email='${email}' AND r.name='ADMIN';`,
    )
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
        await page.getByRole('button', { name: 'Set up later' }).click()
        await page.getByTestId('confirm-dialog-confirm').click()
      }
      await expect(page).toHaveURL((url) => url.pathname === to)
      await expect(page.getByTestId('sidebar-role')).toHaveText(label)
      await page.reload()
      await expect(page.getByTestId('sidebar-role')).toHaveText(label)
    }
    await signOut(page, account)
  } finally {
    fixtureSql(
      `DELETE ur FROM user_roles ur JOIN users u ON u.id=ur.user_id JOIN roles r ON r.id=ur.role_id WHERE u.email='${email}' AND r.name='ADMIN';`,
    )
  }
})

test('a missing lesson download after joining can be reopened without enrolling twice', async ({
  page,
  expectedConsoleErrors,
}) => {
  await registerStudent(page, 'Lesson Recovery', 'lesson-recovery')
  const lesson = '/student/classes/1/lessons/1'
  await page.goto('/unauthorized?redirect=' + encodeURIComponent(lesson))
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
  if (!/^e2e\.consent\.\d+@example\.test$/.test(learner.email)) throw new Error('Unexpected fixture address')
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

  // Older clients omitted this field. Each refusal must leave the address available for a corrected submission.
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
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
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
  // Move only this reply window into the past while the learner still has the original conversation open.
  const deadline = fixtureSql(
    'UPDATE support_requests SET last_support_reply_at=last_support_reply_at - INTERVAL 8 DAY, ' +
      "closes_at=closes_at - INTERVAL 8 DAY WHERE request_status='ANSWERED' AND request_number=" +
      number +
      '; SELECT closes_at' +
      row,
  ).trim()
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
  await detail.getByTestId('admin-support-reopen').click()
  await expect(detail.getByTestId('admin-support-solve')).toBeVisible()
  expect(status()).toEqual('ANSWERED')
  expect(fixtureSql('SELECT closes_at > last_support_reply_at + INTERVAL 7 DAY' + row).trim()).toEqual('1')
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
  await page.getByRole('button', { name: 'Set up later' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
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
