import { setTimeout as wait } from 'node:timers/promises'
import type { Page } from '@playwright/test'

import type { AiHelperStatus } from '../src/types/ai'
import type { LessonResult } from '../src/types/learn'
import type { AdminAnalyticsResponse, SupportRequestCreated, SupportRequestDetail } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, studentId, userId } from './localDatabase'
import { inbox, mailbox, nextLink, nextMail, startMailbox } from './localMailbox'
import { model, startProvider, stopProvider } from './localProvider'
import { confirmedStudent } from './mailAccounts'
import { skipUntil } from './studentSupport'
import {
  downloadCsvRows,
  expect,
  failedWith,
  resultOf,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  test,
  waitForApi,
} from './support'

// A separate demo with the normal 10/minute and 100/platform-day limits. Time passes at its usual rate.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const admin = E2E_ACCOUNTS.admin

test('the password recovery contact link opens a visitor ticket and support helps the learner return with the original reset email', async ({
  page,
  otherDevice,
}) => {
  const staff = otherDevice.page
  const account = await confirmedStudent(page, 'Returning Reader', 'returning-reader')
  const owner = userId(account.email)
  await signOut(page, account)
  await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click()
  await page.locator('#login-email').fill(account.email)
  await page.getByRole('link', { name: 'Forgot password?' }).click()
  await page.locator('#forgot-email').fill(account.email)
  await page.getByTestId('forgot-submit').click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
  const reset = await nextLink(account.email, 'reset-password')
  const active = () =>
    Number(fixtureSql('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id=' + owner + ' AND used_at IS NULL'))
  expect(active()).toBe(1)
  await page.getByTestId('forgot-contact').getByRole('link').click()
  await expect(page).toHaveURL('/help#contact')
  const question = 'Can I still use my password email if I leave this page?'
  await page.locator('#help-email').fill(account.email)
  await page.locator('#help-topic').selectOption('ACCOUNT')
  await page.locator('#help-message').fill(question)
  const submitted = waitForApi(page, 'POST', '/public/support')
  await page.getByTestId('help-send').click()
  const ticket = await resultOf<SupportRequestCreated>(submitted)
  await expect(page.getByTestId('help-sent')).toContainText('#' + ticket.number)
  const state = () =>
    fixtureSql(
      'SELECT requester_role,requester_user_id,request_topic,request_status,closed_by FROM support_requests WHERE request_number=' +
        ticket.number,
    ).trim()
  expect(state()).toBe('VISITOR\tNULL\tACCOUNT\tOPEN\tNULL')
  await signIn(staff, admin)
  await staff.getByTestId('topbar-notifications').click()
  const item = staff.getByTestId('notification-item').filter({ hasText: '#' + ticket.number })
  await expect(item).toContainText('New support request')
  await item.getByTestId('notification-open').click()
  const detail = staff.getByTestId('admin-support-detail')
  await expect(detail).toContainText(question)
  await expect(detail).toContainText(account.email)
  const id = Number(new URL(staff.url()).searchParams.get('request'))
  expect(id).toBeGreaterThan(0)
  const answer = 'Use the link in your latest password email and then sign in with your new password.'
  await detail.getByTestId('admin-support-reply').fill(answer)
  const replying = waitForApi(staff, 'POST', '/admin/support/' + id + '/replies')
  await staff.getByTestId('admin-support-send').click()
  const sent = await resultOf<SupportRequestDetail>(replying)
  expect(sent).toMatchObject({
    readsInbox: false,
    requesterUserId: null,
    request: { number: ticket.number, status: 'ANSWERED' },
  })
  expect(sent.messages.at(-1)).toMatchObject({ deliveryStatus: 'ACCEPTED', body: answer })
  const letter = await nextMail(account.email)
  expect(letter).toContain(answer)
  expect(letter).toContain('For more help with request #' + ticket.number)
  expect(letter).not.toContain('/reset-password?')
  expect(active()).toBe(1)
  await page.goto(reset)
  await expect(page.getByTestId('link-email')).toContainText(account.email)
  const recovered = { ...account, password: 'Returned-Reader-2026' }
  await page.locator('#reset-password').fill(recovered.password)
  await page.locator('#reset-confirm').fill(recovered.password)
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/\/auth\?reset=done/)
  await submitSignIn(page, recovered)
  await expect(page.getByTestId('home-next')).toBeVisible()
  expect(active()).toBe(0)
  await sidebar(page).getByRole('link', { name: 'Support' }).click()
  await expect(page.getByTestId('ticket-send')).toBeVisible()
  await expect(page.getByTestId('ticket-title')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText(question)
  await staff.getByTestId('admin-support-solve').click()
  await expect(detail).toContainText('Marked as solved by support')
  expect(state()).toBe('VISITOR\tNULL\tACCOUNT\tSOLVED\tSUPPORT')
  expect(
    fixtureSql(
      "SELECT COUNT(*) FROM notifications WHERE notification_type='SUPPORT_REQUEST' AND user_id=" + owner,
    ).trim(),
  ).toBe('0')
  await page.reload()
  await expect(page.getByTestId('ticket-send')).toBeVisible()
  await expect(page.locator('main')).not.toContainText(answer)
  expect(inbox).toHaveLength(0)
  await signOut(page, recovered)
  await signOut(staff, admin)
})

test('a new learner earns Rank 2 through real lessons and follows the same rank notification after signing in again', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const account = await confirmedStudent(page, 'Climbing Reader', 'climbing-reader')
  const owner = userId(account.email)
  const profile = studentId(account.email)
  const xp = () => Number(fixtureSql('SELECT total_points FROM student_profiles WHERE id=' + profile))
  const rankNotice = () =>
    fixtureSql(
      "SELECT id,notification_status,read_at IS NOT NULL FROM notifications WHERE notification_type='RANK_REACHED' AND user_id=" +
        owner,
    ).trim()
  expect(xp()).toBe(0)
  expect(rankNotice()).toBe('')
  let total = 0
  let lessons = 0
  while (total < 100) {
    expect(lessons).toBeLessThan(11)
    await page.getByTestId('home-next').getByRole('link').first().click()
    await expect(page).toHaveURL(/\/student\/learn\/lessons\/\d+$/)
    const say = page.getByTestId('say-done')
    // Skip is a scored learner action. The lesson still grants its first completion award.
    await skipUntil(page, say)
    const done = page.waitForResponse('**/students/learn/lessons/*/complete?*')
    await say.click()
    const result = await resultOf<LessonResult>(done)
    expect(result.passed).toBe(true)
    expect(result.xp.xpEarned).toBeGreaterThan(0)
    total += result.xp.xpEarned + result.xp.bonusXp
    lessons++
    expect(xp()).toBe(total)
    expect(Boolean(result.xp.rankUp)).toBe(total >= 100)
    await page.getByTestId('lesson-continue').click()
    if (total >= 100) {
      await expect(page.getByTestId('rank-up')).toContainText('Rank 2')
      await page.getByTestId('rank-up-keep-going').click()
    } else expect(rankNotice()).toBe('')
    await expect(page).toHaveURL('/student/learn')
    if (total < 100) await sidebar(page).getByRole('link', { name: 'Home' }).click()
  }
  expect(Number(fixtureSql('SELECT COUNT(*) FROM learn_lesson_completions WHERE student_id=' + profile))).toBe(lessons)
  const original = rankNotice()
  expect(original).toMatch(/^\d+\tUNREAD\t0$/)
  const saved = original.split('\t')[0] + '\tREAD\t1'
  const open = async () => {
    await page.getByTestId('topbar-notifications').click()
    const row = page.getByTestId('notification-item').filter({ hasText: 'Rank 2' })
    await expect(row).toHaveCount(1)
    await row.getByTestId('notification-open').click()
    await expect(page).toHaveURL('/student/progress')
    const rank = page.getByRole('region', { name: 'Your rank' })
    await expect(rank).toContainText('Rank 2')
    await expect(rank).toContainText('Explorer')
    await expect(page.getByRole('progressbar', { name: 'Progress to the next rank' })).toHaveAttribute(
      'aria-valuenow',
      String(total % 100),
    )
    expect(rankNotice()).toBe(saved)
    expect(xp()).toBe(total)
  }
  await open()
  await signOut(page, account)
  await signIn(page, account)
  await open()
  await signOut(page, account)
})

test('one hundred provider failures exhaust the normal daily allowance across ten real minute windows', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(900_000)
  otherDevice.expectedConsoleErrors.push(failedWith(429))
  const peer = otherDevice.page
  const analytics = () => resultOf<AdminAnalyticsResponse>(peer.waitForResponse('**/api/v1/admin/analytics?days=7'))
  await signIn(peer, admin)
  const reading = analytics()
  await sidebar(peer).getByRole('link', { name: 'Analytics' }).click()
  const initial = await reading
  await signOut(peer, admin)
  const account = await confirmedStudent(page, 'Quota Reader', 'quota-reader')
  const owner = userId(account.email)
  const attempts = model.requests.length
  const usage = () =>
    fixtureSql(
      "SELECT COUNT(*),SUM(status='FAILED'),SUM(error_summary='The user reached their own AI request limit.') FROM ai_usage_logs WHERE user_id=" +
        owner,
    ).trim()
  const allowance = () =>
    fixtureSql('SELECT minute_count,day_count FROM ai_usage_quota_counters WHERE user_id=' + owner).trim()
  const tabs = (tab: Page) => tab.getByRole('navigation', { name: 'AI Helper sections' })
  const status = (tab: Page) => resultOf<AiHelperStatus>(tab.waitForResponse('**/api/v1/ai/status'))
  const initialStatus = status(page)
  await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
  const start = await initialStatus
  expect(start).toMatchObject({ usedToday: 0, dailyLimit: 100 })
  expect(allowance()).toBe('')
  const atLimit = async (tab: Page) => {
    const blocked = tab.getByTestId('ai-blocked')
    await expect(blocked).toContainText('You’ve used all 100 daily AI requests.')
    await expect(blocked.locator('time')).toHaveAttribute('datetime', start.dailyQuotaResetsAt)
    await expect(tab.getByTestId('ai-requests-today')).toContainText('100 of 100 requests today')
  }
  await tabs(page).getByRole('link', { name: 'Ask SparkBot' }).click()
  const input = page.locator('.ai-ask-bar textarea')
  const quiz = peer.locator('.ai-maker-form')
  const topic = quiz.locator('input')
  const submit = quiz.locator('button[type=submit]')
  // Ask uses an event stream, so test HTTP 429 through a non-streaming feature that shares its budget.
  await signIn(peer, account)
  await sidebar(peer).getByRole('link', { name: 'AI Helper' }).click()
  await tabs(peer).getByRole('link', { name: 'Quick quiz' }).click()
  await topic.fill('Morning tea')
  await input.fill(model.failedQuestion)
  for (let batch = 1; batch <= 10; batch++) {
    await test.step('Minute window ' + batch, async () => {
      if (batch > 1) await wait(61_000)
      for (let i = 1; i <= 10; i++) {
        const n = (batch - 1) * 10 + i
        if (n === 100) {
          // Another signed-in device has an enabled quiz while this account still has one call left.
          const loaded = status(peer)
          await peer.reload()
          expect(await loaded).toMatchObject({ usedToday: 99, dailyLimit: 100 })
          await topic.fill('The last cup of tea')
          await expect(submit).toBeEnabled()
        }
        await expect(input).toBeEnabled()
        await expect(input).toHaveValue(model.failedQuestion)
        const sent = waitForApi(page, 'POST', '/ai/chat/stream')
        const counted = status(page)
        await input.press('Enter')
        expect((await sent).status()).toBe(200)
        expect(await counted).toMatchObject({
          usedToday: n,
          dailyLimit: 100,
          dailyQuotaResetsAt: start.dailyQuotaResetsAt,
        })
        await expect(page.locator('.ai-answer.is-problem').last()).toBeVisible()
        await expect(input).toHaveValue(model.failedQuestion)
        expect(model.requests).toHaveLength(attempts + n)
      }
      const used = batch * 10
      expect(allowance()).toBe('10\t' + used)
      if (batch === 1) {
        // The stream handshake succeeds even when the event itself reports a quota error.
        const stream = waitForApi(page, 'POST', '/ai/chat/stream')
        const counted = status(page)
        await input.press('Enter')
        const response = await stream
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('text/event-stream')
        await expect(page.locator('.ai-ask-composer [role=alert]')).toContainText('You are doing that too often.')
        expect(await counted).toMatchObject({ usedToday: 10, dailyLimit: 100 })
        await expect(input).toHaveValue(model.failedQuestion)
        expect(allowance()).toBe('10\t10')
        expect(usage()).toBe('11\t11\t1')
        expect(model.requests).toHaveLength(attempts + 10)
      }
      if (batch < 10) {
        const stopped = waitForApi(peer, 'POST', '/ai/quiz-generator')
        const counted = status(peer)
        await submit.click()
        expect((await stopped).status()).toBe(429)
        expect(await counted).toMatchObject({ usedToday: used, dailyLimit: 100 })
        await expect(peer.locator('main .callout[role=alert]').first()).toContainText('You are doing that too often.')
        await expect(topic).toHaveValue('Morning tea')
        await expect(submit).toBeEnabled()
        await expect(input).toHaveValue(model.failedQuestion)
        await expect(input).toBeEnabled()
        expect(model.requests).toHaveLength(attempts + used)
        expect(allowance()).toBe('10\t' + used)
        const refused = batch + 1
        expect(usage()).toBe([used + refused, used + refused, refused].join('\t'))
      }
    })
  }
  await atLimit(page)
  await expect(input).toBeDisabled()
  expect(usage()).toBe('110\t110\t10')
  await test.step('A stale quiz is rejected by the daily limit even though the last minute is full too', async () => {
    await expect(submit).toBeEnabled()
    const refused = waitForApi(peer, 'POST', '/ai/quiz-generator')
    const updated = status(peer)
    await submit.click()
    const response = await refused
    expect(response.status()).toBe(429)
    expect(await response.json()).toMatchObject({ message: 'Daily AI request limit reached.' })
    expect(await updated).toMatchObject({ usedToday: 100, dailyLimit: 100 })
    await atLimit(peer)
    await expect(submit).toBeDisabled()
    await expect(topic).toHaveValue('The last cup of tea')
    await expect(peer.getByTestId('ai-quiz-result')).toHaveCount(0)
    expect(usage()).toBe('111\t111\t11')
    expect(allowance()).toBe('10\t100')
    expect(model.requests).toHaveLength(attempts + 100)
    await signOut(peer, account)
  })
  await test.step('A fresh sign-in keeps the limit and contains no chat history for rejected prompts', async () => {
    await signOut(page, account)
    await signIn(page, account)
    const current = status(page)
    await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
    expect(await current).toMatchObject({
      usedToday: 100,
      dailyLimit: 100,
      dailyQuotaResetsAt: start.dailyQuotaResetsAt,
    })
    await atLimit(page)
    await tabs(page).getByRole('link', { name: 'Ask SparkBot' }).click()
    await expect(input).toBeDisabled()
    await page.getByTestId('open-chat-history').click()
    await expect(page.getByTestId('chat-history')).toContainText('No saved answers yet')
    await page.keyboard.press('Escape')
    await tabs(page).getByRole('link', { name: 'Story' }).click()
    await atLimit(page)
    await expect(page.locator('.ai-maker-form button[type=submit]')).toBeDisabled()
    expect(model.requests).toHaveLength(attempts + 100)
    await signOut(page, account)
  })
  await test.step('Administrators can distinguish provider failures and quota denials without seeing the prompt', async () => {
    await signIn(peer, admin)
    const fresh = analytics()
    await sidebar(peer).getByRole('link', { name: 'Analytics' }).click()
    const summary = await fresh
    expect(summary.numbers.aiRequests).toBe(initial.numbers.aiRequests + 111)
    expect(summary.aiRequestsByStatus.FAILED).toBe(initial.aiRequestsByStatus.FAILED + 111)
    expect(summary.aiRequestsByStatus.SUCCESS).toBe(initial.aiRequestsByStatus.SUCCESS)
    await peer.getByRole('link', { name: 'Open AI usage' }).click()
    await peer.locator('select[id$="-feature"]').selectOption('CHAT_TUTOR')
    await peer.locator('select[id$="-result"]').selectOption('FAILED')
    await peer.locator('select[id$="-role"]').selectOption('STUDENT')
    await expect(peer.locator('.admin-ai-log tbody tr').first()).toContainText(account.name)
    const verifyRedacted = async (feature: 'CHAT_TUTOR' | 'QUIZ_GENERATOR', owned: number, limited: number) => {
      const exported = await downloadCsvRows(peer)
      expect(exported.shift()).toBe('Time,Role,Feature,Result')
      const query =
        " FROM ai_usage_logs WHERE user_role='STUDENT' AND status='FAILED' AND feature_key='" + feature + "'"
      expect(exported).toHaveLength(Number(fixtureSql('SELECT COUNT(*)' + query)))
      for (const row of exported) {
        expect(row.split(',').slice(1)).toEqual(['STUDENT', feature, 'FAILED'])
      }
      expect(exported.join(' ')).not.toContain(account.name)
      expect(exported.join(' ')).not.toContain(model.failedQuestion)
      expect(
        fixtureSql(
          "SELECT COUNT(*),SUM(error_summary='The user reached their own AI request limit.')" +
            query +
            ' AND user_id=' +
            owner,
        ).trim(),
      ).toBe(owned + '\t' + limited)
    }
    await verifyRedacted('CHAT_TUTOR', 101, 1)
    await peer.locator('select[id$="-feature"]').selectOption('QUIZ_GENERATOR')
    await expect(peer.locator('.admin-ai-log tbody tr').first()).toContainText(account.name)
    await verifyRedacted('QUIZ_GENERATOR', 10, 10)
    expect(usage()).toBe('111\t111\t11')
    expect(allowance()).toBe('10\t100')
    await signOut(peer, admin)
  })
})
