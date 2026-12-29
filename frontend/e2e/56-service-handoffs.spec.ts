import type { Page } from '@playwright/test'

import type { AdminAiResponseReportResponse, StudentAiResponseReportResponse } from '../src/types/ai'
import type { LearnerConversation, SupportRequestCreated, SupportRequestDetail, SupportTopic } from '../src/types/ops'
import { E2E_ACCOUNTS, E2E_FRONTEND_URL } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import {
  inbox,
  localLink,
  mailbox,
  nextMail,
  pauseNextDelivery,
  startMailbox,
  whileMailboxOffline,
} from './localMailbox'
import { startProvider, stopProvider } from './localProvider'
import { confirmedStudent } from './mailAccounts'
import { generateStory } from './providerActions'
import {
  CONFLICT,
  CONNECTION_RESET,
  expect,
  failedWith,
  loseNextReply,
  newStudent,
  resetNextRequest,
  resultOf,
  saveLanguage,
  sidebar,
  signIn,
  signOut,
  submitSignIn,
  switchLanguage,
  test,
  waitForApi,
} from './support'

// Run service EN, service BM and service ZH on separate disposable demo stacks. A visitor's 10-message
// IP budget includes retries. Every change starts at a page control. SQL observes the resulting state.
test.beforeAll(startMailbox)
test.beforeAll(startProvider)
test.afterAll(stopProvider)
test.afterAll(() => mailbox.close())

const locales = [
  {
    tag: 'EN',
    label: 'EN',
    code: 'en',
    support: 'Support',
    notice: 'Support replied',
    visitor: 'For more help with request #',
    student: 'Sign in to MandarinSpark to read or follow up on request #',
    about: 'About request #',
    suffix: ': ',
    question: 'Could you explain the next step?',
    reply: 'Here is the next step.',
    follow: 'I need one more example.',
    final: 'The new example is ready.',
    closed: 'This request is closed.',
  },
  {
    tag: 'BM',
    label: 'BM',
    code: 'ms',
    support: 'Sokongan',
    notice: 'Sokongan telah membalas',
    visitor: 'Untuk pertanyaan lanjut tentang permintaan #',
    student: 'Log masuk ke MandarinSpark untuk membaca atau membuat susulan bagi permintaan #',
    about: 'Mengenai permintaan #',
    suffix: ': ',
    question: 'Boleh terangkan langkah seterusnya?',
    reply: 'Ini langkah seterusnya.',
    follow: 'Saya perlukan satu lagi contoh.',
    final: 'Contoh baharu sudah tersedia.',
    closed: 'Permintaan ini telah ditutup.',
  },
  {
    tag: 'ZH',
    label: '中文',
    code: 'zh-CN',
    support: '支持',
    notice: '支持团队已回复',
    visitor: '如需跟进请求 #',
    student: '请登录 MandarinSpark 查看或跟进请求 #',
    about: '关于请求 #',
    suffix: '： ',
    question: '能解释一下下一步吗？',
    reply: '请查看下一步说明。',
    follow: '请再举一个例子。',
    final: '新例子已准备好。',
    closed: '该请求已关闭。',
  },
] as const
type Locale = (typeof locales)[number]
const topics: SupportTopic[] = ['ACCOUNT', 'AI_HELPER', 'CLASSES', 'LEARNING', 'OTHER', 'SAFETY']
const publicPath = '/public/support'
const mine = '/users/me/support'
const queue = '/admin/support'

async function openNotice(tab: Page, number: number, label: string) {
  await tab.getByTestId('topbar-notifications').click()
  const item = tab
    .getByTestId('notification-item')
    .filter({ hasText: '#' + number })
    .filter({ hasText: label })
  await expect(item).toHaveCount(1)
  await item.getByTestId('notification-open').click()
}

function persisted(number: number) {
  return fixtureSql(
    'SELECT request_status,closed_by,(SELECT COUNT(*) FROM support_messages WHERE request_id=r.id),' +
      '(SELECT GROUP_CONCAT(delivery_status ORDER BY id) FROM support_messages WHERE request_id=r.id) ' +
      'FROM support_requests r WHERE request_number=' +
      number,
  ).trim()
}

function audit(id: number) {
  return fixtureSql(
    "SELECT action_type FROM audit_logs WHERE target_type='SupportRequest' AND target_id=" + id + ' ORDER BY id',
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
}

function awaiting(number: number, email: string, topic: SupportTopic, role: 'VISITOR' | 'STUDENT', locale: Locale) {
  const row = fixtureSql(
    'SELECT request_topic,requester_role,requester_email,requester_language,requester_user_id FROM support_requests WHERE request_number=' +
      number,
  ).trim()
  expect(row).toBe(
    [topic, role, email, role === 'VISITOR' ? locale.code : 'NULL', role === 'STUDENT' ? userId(email) : 'NULL'].join(
      '\t',
    ),
  )
  expect(persisted(number)).toBe('OPEN\tNULL\t1\tNULL')
}

async function fromQueue(admin: Page, number: number, email: string, question: string) {
  await signIn(admin, E2E_ACCOUNTS.admin)
  await openNotice(admin, number, 'New support request')
  const detail = admin.getByTestId('admin-support-detail')
  await expect(detail).toContainText(email)
  await expect(detail).toContainText(question)
  const id = Number(new URL(admin.url()).searchParams.get('request'))
  expect(id).toBeGreaterThan(0)
  return id
}

async function failDelivery(
  admin: Page,
  id: number,
  number: number,
  address: string,
  answer: string,
  learner: boolean,
) {
  const detail = admin.getByTestId('admin-support-detail')
  await detail.getByTestId('admin-support-reply').fill(answer)
  // Break SMTP itself. Let the application commit its unconfirmed attempt and load it again.
  await whileMailboxOffline(async () => {
    const sent = waitForApi(admin, 'POST', queue + '/' + id + '/replies')
    await detail.getByTestId('admin-support-send').click()
    const outcome = await resultOf<SupportRequestDetail>(sent)
    expect(outcome.readsInbox).toBe(learner)
    expect(outcome.request).toMatchObject({ number, status: 'OPEN', closesAt: null, requesterEmail: address })
    expect(outcome.messages.at(-1)).toMatchObject({ body: answer, deliveryStatus: 'UNCONFIRMED' })
    await expect(detail).toContainText('Email delivery could not be confirmed.')
    expect(inbox.some((mail) => mail.to === address)).toBe(false)
  })
  expect(persisted(number)).toBe('OPEN\tNULL\t2\tUNCONFIRMED')
  expect(audit(id)).toEqual([])
  await admin.reload()
  await expect(detail).toContainText('Email delivery could not be confirmed.')
  await expect(detail.getByRole('button', { name: 'Use this reply again' })).toBeVisible()
  await expect(detail.getByRole('button', { name: 'Publish in Support' })).toHaveCount(learner ? 1 : 0)
}

async function deliver(admin: Page, id: number, number: number, email: string, text: string, reuse: boolean) {
  const detail = admin.getByTestId('admin-support-detail')
  const input = detail.getByTestId('admin-support-reply')
  if (reuse) await detail.getByRole('button', { name: 'Use this reply again' }).click()
  else await input.fill(text)
  await expect(input).toHaveValue(text)
  const saved = waitForApi(admin, 'POST', queue + '/' + id + '/replies')
  await detail.getByTestId('admin-support-send').click()
  const answer = await resultOf<SupportRequestDetail>(saved)
  expect(answer.request).toMatchObject({ number, status: 'ANSWERED', requesterEmail: email })
  expect(answer.messages.at(-1)).toMatchObject({ body: text, deliveryStatus: 'ACCEPTED' })
  await expect(detail).toContainText('Email accepted by the mail server.')
  await expect(detail.locator('header')).toContainText('Answered')
  const message = await nextMail(email)
  expect(message).toContain(text)
  expect(inbox.some((mail) => mail.to === email)).toBe(false)
  expect(
    fixtureSql(
      'SELECT TIMESTAMPDIFF(SECOND,last_support_reply_at,closes_at) FROM support_requests WHERE id=' + id,
    ).trim(),
  ).toBe('604800')
  return message
}

async function solve(admin: Page, id: number) {
  const saved = waitForApi(admin, 'POST', queue + '/' + id + '/solve')
  await admin.getByTestId('admin-support-solve').click()
  expect((await resultOf<SupportRequestDetail>(saved)).request).toMatchObject({
    id,
    status: 'SOLVED',
    closedBy: 'SUPPORT',
  })
  await expect(admin.getByTestId('admin-support-detail')).toContainText('Marked as solved by support')
}

async function lostStatus(admin: Page, id: number, action: 'solve' | 'reopen') {
  const path = queue + '/' + id
  await loseNextReply(admin, '**/api/v1' + path + '/' + action + '*')
  const read = waitForApi(admin, 'GET', path)
  await admin.getByTestId('admin-support-' + action).click()
  const current = await resultOf<SupportRequestDetail>(read)
  expect(current.request.status).toBe(action === 'solve' ? 'SOLVED' : 'ANSWERED')
  await expect(admin.getByTestId('admin-support-' + (action === 'solve' ? 'reopen' : 'solve'))).toBeEnabled()
  // A readback confirms state but cannot grant Undo on somebody else's behalf.
  await expect(admin.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
}

async function privateTicket(page: Page, topic: SupportTopic, question: string) {
  await page.locator('#ticket-topic').selectOption(topic)
  await page.locator('#ticket-subject').fill('Practice journal ' + topic)
  await page.locator('#ticket-body').fill(question)
  const submitted = waitForApi(page, 'POST', mine)
  await page.getByTestId('ticket-send').click()
  const { number } = await resultOf<SupportRequestCreated>(submitted)
  await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
  return number
}

async function closeMine(page: Page, number: number, locale: Locale, loseReply = false) {
  const path = mine + '/' + number
  await page.getByTestId('ticket-close').click()
  if (loseReply) await loseNextReply(page, '**/api/v1' + path + '/solve*')
  const updated = loseReply ? waitForApi(page, 'GET', path) : waitForApi(page, 'POST', path + '/solve')
  await page.getByTestId('confirm-dialog-confirm').click()
  expect((await resultOf<LearnerConversation>(updated)).request).toMatchObject({ number, status: 'SOLVED' })
  await expect(page.locator('.support-panel').last()).toContainText(locale.closed)
  await page.reload()
  await expect(page.locator('.support-panel').last()).toContainText(locale.closed)
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
}

async function learner(page: Page, locale: Locale, label: string) {
  const account = await confirmedStudent(page, 'Tone Reader', 'svc-' + label)
  if (locale.label !== 'EN') await saveLanguage(page, locale.label, locale.code)
  const menu = { EN: 'Main', BM: 'Utama', ZH: '主菜单' }
  await page
    .getByRole('navigation', { name: menu[locale.tag], exact: true })
    .getByRole('link', { name: locale.support, exact: true })
    .click()
  await expect(page.locator('#ticket-body')).toBeVisible()
  return account.email
}

async function submitPublic(page: Page, email: string) {
  const submitted = waitForApi(page, 'POST', publicPath)
  await page.getByTestId('help-send').click()
  const receipt = await resultOf<SupportRequestCreated>(submitted)
  expect(receipt.email).toBe(email)
  await expect(page.getByTestId('help-sent')).toContainText('#' + receipt.number)
  await expect(page.getByTestId('help-sent')).toContainText(email)
  return receipt.number
}

async function visitorMail(page: Page, message: string, number: number, locale: Locale) {
  expect(message).toContain(locale.visitor + number)
  const link = localLink(message, 'help')
  expect(link).toBe(E2E_FRONTEND_URL + '/help?request=' + number + '#contact')
  await page.goto(link)
  await expect(page.locator('#help-message')).toHaveValue(locale.about + number + locale.suffix)
}

async function studentMail(page: Page, message: string, number: number, locale: Locale) {
  expect(message).toContain(locale.student + number)
  const links = message.split(/\s+/).filter((word) => word.startsWith(E2E_FRONTEND_URL + '/'))
  expect(links).toEqual([E2E_FRONTEND_URL + '/student/support?request=' + number])
  await page.goto(links[0]!)
  await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
  await expect(page.locator('html')).toHaveAttribute('lang', locale.code)
}

async function followUp(page: Page, number: number, text: string) {
  await page.locator('#ticket-body').fill(text)
  const submitted = waitForApi(page, 'POST', mine + '/' + number + '/replies')
  await page.getByTestId('ticket-send').click()
  const saved = await resultOf<LearnerConversation>(submitted)
  expect(saved.request).toMatchObject({ number, status: 'OPEN', closesAt: null })
  expect(saved.messages.at(-1)).toMatchObject({ body: text, fromSupport: false })
  await expect(page.locator('.support-messages li').last()).toContainText(text)
  await expect(page.locator('#ticket-body')).toHaveValue('')
}

async function publish(admin: Page, id: number) {
  const saved = admin.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new RegExp('^/api/v1/admin/support/' + id + '/replies/[0-9]+/publish$').test(new URL(r.url()).pathname),
  )
  await admin.getByRole('button', { name: 'Publish in Support', exact: true }).click()
  return saved
}

for (const locale of locales) {
  for (const topic of topics) {
    test(
      'service ' + locale.tag + ' visitor ' + topic + ' recovers email delivery and follows the public link',
      async ({ page, otherDevice, expectedConsoleErrors }) => {
        const admin = otherDevice.page
        const email = newStudent('Visitor', 'public-' + topic.toLowerCase()).email
        const question = locale.question + ' ' + topic
        const alternate = locale.label === 'EN' ? 'BM' : 'EN'
        await page.goto('/help#contact')
        if (locale.label !== 'EN') await switchLanguage(page, locale.label)
        await expect(page.locator('html')).toHaveAttribute('lang', locale.code)
        if (topic === 'ACCOUNT') {
          await page.locator('#help-search').fill((locale.label === '中文' ? '字' : '！').repeat(74))
          const summary = page.getByTestId('help-search-results')
          await expect(summary).toContainText('…')
          await summary.getByRole('button').click()
          await expect(page.locator('#help-search')).toHaveValue('')
        }
        await page.locator('#help-email').fill(email)
        await page.locator('#help-topic').selectOption(topic)
        await page.locator('#help-message').fill(question)
        let first = 0
        if (topic === 'AI_HELPER') {
          expectedConsoleErrors.push(CONNECTION_RESET)
          await loseNextReply<SupportRequestCreated>(page, '**/api/v1/public/support', (data) => {
            first = data.number
          })
          await page.getByTestId('help-send').click()
          await expect(page.locator('#help-send-error')).toBeVisible()
          await switchLanguage(page, alternate)
          await expect(page.locator('#help-message')).toHaveValue(question)
        }
        const number = await submitPublic(page, email)
        if (topic === 'AI_HELPER') {
          expect(number).toBe(first)
          await switchLanguage(page, locale.label)
        }
        expect(fixtureSql("SELECT COUNT(*) FROM support_requests WHERE requester_email='" + email + "'").trim()).toBe(
          '1',
        )
        awaiting(number, email, topic, 'VISITOR', locale)
        const id = await fromQueue(admin, number, email, question)
        const answer = locale.reply + ' #' + number
        await failDelivery(admin, id, number, email, answer, false)
        await visitorMail(page, await deliver(admin, id, number, email, answer, true), number, locale)
        if (topic === 'ACCOUNT') {
          otherDevice.expectedConsoleErrors.push(CONNECTION_RESET)
          await lostStatus(admin, id, 'solve')
          await lostStatus(admin, id, 'reopen')
        } else if (topic === 'CLASSES') {
          otherDevice.expectedConsoleErrors.push(CONNECTION_RESET)
          await resetNextRequest(admin, '**/api/v1' + queue + '/' + id + '/solve*')
          const read = waitForApi(admin, 'GET', queue + '/' + id)
          await admin.getByTestId('admin-support-solve').click()
          expect((await resultOf<SupportRequestDetail>(read)).request.status).toBe('ANSWERED')
          await expect(admin.getByTestId('admin-support-solve')).toBeEnabled()
          expect(audit(id)).toEqual(['SUPPORT_REPLY_SENT'])
        }
        await solve(admin, id)
        expect(persisted(number)).toBe('SOLVED\tSUPPORT\t3\tUNCONFIRMED,ACCEPTED')
        expect(audit(id)).toEqual([
          'SUPPORT_REPLY_SENT',
          ...(topic === 'ACCOUNT' ? ['SUPPORT_REQUEST_SOLVED', 'SUPPORT_REQUEST_REOPENED'] : []),
          'SUPPORT_REQUEST_SOLVED',
        ])
        if (topic === 'SAFETY') {
          // The public email carries a reference, never a capability to view or modify an existing conversation.
          const body = locale.about + number + locale.suffix + locale.follow
          await page.locator('#help-message').fill(body)
          await switchLanguage(page, alternate)
          await expect(page.locator('#help-message')).toHaveValue(body)
          await switchLanguage(page, locale.label)
          await page.locator('#help-email').fill(email)
          await page.locator('#help-topic').selectOption(topic)
          const next = await submitPublic(page, email)
          expect(next).not.toBe(number)
          awaiting(next, email, topic, 'VISITOR', locale)
          await openNotice(admin, next, 'New support request')
          await expect(admin.getByTestId('admin-support-detail')).toContainText(body)
          const nextId = Number(new URL(admin.url()).searchParams.get('request'))
          await visitorMail(page, await deliver(admin, nextId, next, email, locale.final, false), next, locale)
          await solve(admin, nextId)
          expect(persisted(next)).toBe('SOLVED\tSUPPORT\t2\tACCEPTED')
          expect(persisted(number)).toBe('SOLVED\tSUPPORT\t3\tUNCONFIRMED,ACCEPTED')
        }
        await admin.reload()
        await expect(admin.getByTestId('admin-support-detail')).toContainText('Marked as solved by support')
      },
    )

    test(
      'service ' + locale.tag + ' student ' + topic + ' sees only delivered replies and closes the private thread',
      async ({ page, otherDevice, expectedConsoleErrors }) => {
        const admin = otherDevice.page
        const email = await learner(page, locale, topic.toLowerCase())
        const question = locale.question + ' ' + topic
        if (topic === 'OTHER') {
          await page.locator('#ticket-file').setInputFiles({
            name: 'journal.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('This is not a screenshot'),
          })
          await expect(page.locator('#ticket-file-error')).toBeVisible()
          await expect(page.locator('#ticket-file')).toHaveValue('')
        }
        const number = await privateTicket(page, topic, question)
        awaiting(number, email, topic, 'STUDENT', locale)
        const id = await fromQueue(admin, number, email, question)
        const answer = locale.reply + ' #' + number
        await failDelivery(admin, id, number, email, answer, true)
        await page.reload()
        const messages = page.locator('.support-messages li')
        await expect(messages).toHaveCount(1)
        await expect(messages).toContainText(question)
        await expect(page.getByTestId('ticket-screenshot')).toHaveCount(0)
        const inApp = ['ACCOUNT', 'CLASSES', 'OTHER'].includes(topic)
        if (inApp) {
          const visible = await resultOf<SupportRequestDetail>(await publish(admin, id))
          expect(visible.request).toMatchObject({ number, status: 'ANSWERED' })
          expect(visible.messages.at(-1)).toMatchObject({ body: answer, deliveryStatus: 'IN_APP' })
          expect(persisted(number)).toBe('ANSWERED\tNULL\t2\tIN_APP')
          expect(inbox.some((mail) => mail.to === email)).toBe(false)
          await openNotice(page, number, locale.notice)
          await expect(messages).toHaveCount(2)
          await expect(messages.last()).toContainText(answer)
          await followUp(page, number, locale.follow)
          await openNotice(admin, number, 'Support follow-up')
          await expect(admin.getByTestId('admin-support-detail')).toContainText(locale.follow)
        }
        const latest = inApp ? locale.final : answer
        await studentMail(page, await deliver(admin, id, number, email, latest, !inApp), number, locale)
        await expect(messages).toHaveCount(inApp ? 4 : 2)
        await expect(messages.last()).toContainText(latest)
        if (topic === 'SAFETY') {
          await page.getByTestId('ticket-close').click()
          await deliver(admin, id, number, email, locale.final, false)
          expectedConsoleErrors.push(CONFLICT)
          const outdated = waitForApi(page, 'POST', mine + '/' + number + '/solve')
          await page.getByTestId('confirm-dialog-confirm').click()
          expect((await outdated).status()).toBe(409)
          await expect(messages.last()).toContainText(locale.final)
          await expect(page.getByTestId('confirm-dialog-confirm')).toBeHidden()
          expect(persisted(number)).toBe('ANSWERED\tNULL\t4\tUNCONFIRMED,ACCEPTED,ACCEPTED')
        }
        if (topic === 'LEARNING') expectedConsoleErrors.push(CONNECTION_RESET)
        await closeMine(page, number, locale, topic === 'LEARNING')
        await expect(messages.last()).toContainText(topic === 'SAFETY' ? locale.final : latest)
        const history = inApp
          ? '4\tIN_APP,ACCEPTED'
          : topic === 'SAFETY'
            ? '4\tUNCONFIRMED,ACCEPTED,ACCEPTED'
            : '3\tUNCONFIRMED,ACCEPTED'
        expect(persisted(number)).toBe('SOLVED\tREQUESTER\t' + history)
        expect(audit(id)).toEqual([
          'SUPPORT_REPLY_SENT',
          ...(inApp || topic === 'SAFETY' ? ['SUPPORT_REPLY_SENT'] : []),
          'SUPPORT_REQUEST_SOLVED',
        ])
        await admin.getByTestId('admin-support-refresh').click()
        await expect(admin.getByTestId('admin-support-detail')).toContainText('Marked as solved by the requester')
        expect(
          fixtureSql(
            "SELECT COUNT(*) FROM notifications WHERE target_type='SupportRequest' AND notification_status='UNREAD' AND target_id=" +
              id,
          ).trim(),
        ).toBe('0')
      },
    )
  }
}

test('service EN deleting an account removes a queued screenshot before staff can open it or send their old draft', async ({
  page,
  otherDevice,
}) => {
  const admin = otherDevice.page
  const locale = locales[0]
  const email = await learner(page, locale, 'deleted')
  await page.locator('#ticket-file').setInputFiles({
    name: 'practice.png',
    mimeType: 'image/png',
    buffer: await page.locator('#ticket-body').screenshot(),
  })
  const number = await privateTicket(page, 'ACCOUNT', locale.question)
  const id = await fromQueue(admin, number, email, locale.question)
  const screenshot = admin.locator('.admin-support-attachment')
  await expect(screenshot).toBeVisible()
  const draft = 'Here is the answer to your private screenshot.'
  await admin.getByTestId('admin-support-reply').fill(draft)
  await page.getByRole('banner').getByRole('link', { name: 'Account: Tone Reader' }).click()
  await page.getByTestId('account-delete').click()
  await page.locator('#account-delete-confirm').fill(email)
  await page.getByTestId('account-delete-confirm').click()
  await expect(page.getByText('Your account was deleted.', { exact: true })).toBeVisible()
  expect(persisted(number)).toBe('')
  expect(fixtureSql('SELECT COUNT(*) FROM support_messages WHERE request_id=' + id).trim()).toBe('0')
  otherDevice.expectedConsoleErrors.push(failedWith(404))
  const download = admin.waitForResponse(/\/admin\/support\/attachments\/[0-9]+$/)
  await screenshot.click()
  expect((await download).status()).toBe(404)
  await expect(admin.getByText('That didn’t work', { exact: true })).toBeVisible()
  const rejected = waitForApi(admin, 'POST', queue + '/' + id + '/replies')
  await admin.getByTestId('admin-support-send').click()
  expect((await rejected).status()).toBe(404)
  await expect(admin).not.toHaveURL((url) => url.searchParams.get('request') === String(id))
  await expect(admin.getByTestId('admin-support-detail')).not.toContainText(email)
  await expect(admin.getByTestId('admin-support-reply')).not.toHaveValue(draft)
  await admin.reload()
  await expect(admin.getByTestId('admin-support-item').filter({ hasText: '#' + number })).toHaveCount(0)
  expect(audit(id)).toEqual([])
  expect(inbox.some((mail) => mail.to === email && mail.body.includes(draft))).toBe(false)
})

for (const reason of ['solved', 'newer message'] as const) {
  test('service BM a stale inbox publication is refused after ' + reason, async ({ page, otherDevice }) => {
    const admin = otherDevice.page
    const locale = locales[1]
    const email = await learner(page, locale, 'later-' + (reason === 'solved' ? 'closed' : 'open'))
    const number = await privateTicket(page, 'LEARNING', locale.question)
    const id = await fromQueue(admin, number, email, locale.question)
    await failDelivery(admin, id, number, email, locale.reply, true)
    await page.reload()
    await expect(page.locator('.support-messages li')).toHaveCount(1)
    if (reason === 'solved') {
      await closeMine(page, number, locale)
      otherDevice.expectedConsoleErrors.push(failedWith(400))
      expect((await publish(admin, id)).status()).toBe(400)
      await expect(admin.getByTestId('admin-support-detail')).toContainText('Marked as solved by the requester')
      expect(persisted(number)).toBe('SOLVED\tREQUESTER\t2\tUNCONFIRMED')
      expect(audit(id)).toEqual(['SUPPORT_REQUEST_SOLVED'])
      expect(inbox.some((mail) => mail.to === email)).toBe(false)
    } else {
      const place = () => fixtureSql('SELECT waiting_since FROM support_requests WHERE id=' + id).trim()
      const before = place()
      await followUp(page, number, locale.follow)
      expect(place()).toBe(before)
      otherDevice.expectedConsoleErrors.push(CONFLICT)
      expect((await publish(admin, id)).status()).toBe(409)
      await expect(admin.getByTestId('admin-support-detail')).toContainText(locale.follow)
      await expect(admin.getByRole('button', { name: 'Publish in Support' })).toHaveCount(0)
      expect(persisted(number)).toBe('OPEN\tNULL\t3\tUNCONFIRMED')
      expect(audit(id)).toEqual([])
      await studentMail(page, await deliver(admin, id, number, email, locale.final, false), number, locale)
      await expect(page.locator('.support-messages li').last()).toContainText(locale.final)
      await closeMine(page, number, locale)
      expect(persisted(number)).toBe('SOLVED\tREQUESTER\t4\tUNCONFIRMED,ACCEPTED')
      expect(audit(id)).toEqual(['SUPPORT_REPLY_SENT', 'SUPPORT_REQUEST_SOLVED'])
    }
    await expect(page.locator('.support-messages')).not.toContainText(locale.reply)
  })
}

test('service ZH a review stopped before sending and a lost decision receipt leave the learner one final answer', async ({
  page,
  otherDevice,
}) => {
  const admin = otherDevice.page
  const account = await confirmedStudent(page, 'Jade Reader', 'svc-review')
  const owner = userId(account.email)
  await generateStory(page, 'Morning tea before class')
  await page.locator('button.ai-result-report').click()
  const dialog = page.getByTestId('ai-report-dialog')
  const question = '这里的喝是什么意思？'
  await dialog.getByRole('combobox').selectOption('UNCLEAR_EXPLANATION')
  await dialog.getByRole('textbox').fill(question)
  const sent = waitForApi(page, 'POST', '/ai/reports')
  await page.getByTestId('ai-report-send').click()
  const { id } = await resultOf<StudentAiResponseReportResponse>(sent)
  await expect(dialog).toBeHidden()
  await saveLanguage(page, '中文', 'zh-CN')
  await signIn(admin, E2E_ACCOUNTS.admin)
  await admin.getByTestId('topbar-notifications').click()
  await admin
    .getByTestId('notification-item')
    .filter({ hasText: account.name })
    .getByTestId('notification-open')
    .click()
  const detail = admin.getByTestId('admin-ai-report-detail')
  await expect(detail).toContainText(question)
  const note = detail.getByRole('textbox')
  const answer = '这里的喝指喝茶。'
  await note.fill(answer)
  const resolve = detail.getByRole('button', { name: 'Resolve', exact: true })
  const path = '/admin/ai/reports/' + id
  const review = '**/api/v1' + path + '/review'
  const outcome = () =>
    fixtureSql('SELECT student_user_id,status,reviewer_note FROM ai_response_reports WHERE id=' + id).trim()
  const decisions = () =>
    fixtureSql(
      "SELECT actor_user_id FROM audit_logs WHERE action_type='AI_RESPONSE_REPORT_RESOLVED' AND target_type='AI_RESPONSE_REPORT' AND target_id=" +
        id,
    ).trim()
  const notices = () =>
    fixtureSql(
      "SELECT COUNT(*) FROM notifications WHERE notification_type='AI_REPORT_REVIEW' AND target_type='AI_RESPONSE_REPORT' AND target_id=" +
        id +
        ' AND user_id=' +
        owner,
    ).trim()
  otherDevice.expectedConsoleErrors.push(CONNECTION_RESET)
  await resetNextRequest(admin, review)
  const before = waitForApi(admin, 'GET', path)
  await resolve.click()
  expect((await resultOf<AdminAiResponseReportResponse>(before)).status).toBe('PENDING_REVIEW')
  await expect(resolve).toBeEnabled()
  await expect(note).toHaveValue(answer)
  expect(outcome()).toBe(owner + '\tPENDING_REVIEW\tNULL')
  expect(decisions()).toBe('')
  expect(notices()).toBe('0')
  await loseNextReply(admin, review)
  const after = waitForApi(admin, 'GET', path)
  await resolve.click()
  expect(await resultOf<AdminAiResponseReportResponse>(after)).toMatchObject({
    id,
    status: 'RESOLVED',
    reviewerNote: answer,
  })
  await expect(detail).toContainText(answer)
  await expect(resolve).toHaveCount(0)
  expect(outcome()).toBe(owner + '\tRESOLVED\t' + answer)
  expect(decisions()).toBe(String(userId(E2E_ACCOUNTS.admin.email)))
  expect(notices()).toBe('1')
  await page.getByTestId('topbar-notifications').click()
  const receipt = page.getByTestId('notification-item').filter({ hasText: '管理员回复了你的 AI 举报' })
  await expect(receipt).toHaveCount(1)
  await receipt.getByTestId('notification-open').click()
  await expect(page).toHaveURL('/student/ai/ask?report=' + id)
  await page.reload()
  await expect(page.getByTestId('ai-my-reports')).toContainText(answer)
})

test('service EN deactivating the learner blocks publication but lets support send the correct public follow-up link', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  const admin = otherDevice.page
  const locale = locales[0]
  const account = await confirmedStudent(page, 'Paused Reader', 'svc-paused')
  const { email } = account
  await sidebar(page).getByRole('link', { name: 'Support', exact: true }).click()
  const number = await privateTicket(page, 'ACCOUNT', locale.question)
  const id = await fromQueue(admin, number, email, locale.question)
  await failDelivery(admin, id, number, email, locale.reply, true)
  await signOut(page, account)
  const [users] = await Promise.all([
    admin.context().waitForEvent('page'),
    admin
      .getByTestId('admin-support-detail')
      .getByRole('link', { name: 'View user: ' + account.name })
      .click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect(users.getByTestId('admin-users-detail')).toContainText(email)
  const member = '/admin/users/' + userId(email)
  await users.getByTestId('admin-users-deactivate').click()
  await users.getByTestId('admin-users-reason').fill('Check account ownership before restoring access.')
  const pause = waitForApi(users, 'POST', member + '/deactivate')
  await users.getByTestId('admin-users-status-dialog-confirm').click()
  expect(await resultOf(pause)).toMatchObject({ active: false, role: 'STUDENT' })
  await expect(users.getByTestId('admin-users-reactivate')).toBeVisible()
  otherDevice.expectedConsoleErrors.push(CONFLICT)
  const refresh = waitForApi(admin, 'GET', queue + '/' + id)
  expect((await publish(admin, id)).status()).toBe(409)
  expect((await resultOf<SupportRequestDetail>(refresh)).readsInbox).toBe(false)
  await expect(admin.getByRole('button', { name: 'Publish in Support' })).toHaveCount(0)
  expect(persisted(number)).toBe('OPEN\tNULL\t2\tUNCONFIRMED')
  expect(audit(id)).toEqual([])
  await page.goto('/auth')
  expectedConsoleErrors.push(failedWith(403))
  const denied = waitForApi(page, 'POST', '/auth/login')
  await submitSignIn(page, account)
  expect((await denied).status()).toBe(403)
  await page.getByTestId('auth-deactivated-contact').click()
  await expect(page).toHaveURL('/help#contact')
  const message = await deliver(admin, id, number, email, locale.reply, true)
  expect(message).not.toContain('/student/support')
  await visitorMail(page, message, number, locale)
  await solve(admin, id)
  const follow = locale.about + number + locale.suffix + locale.follow
  await page.locator('#help-email').fill(email)
  await page.locator('#help-topic').selectOption('ACCOUNT')
  await page.locator('#help-message').fill(follow)
  const next = await submitPublic(page, email)
  expect(next).not.toBe(number)
  awaiting(next, email, 'ACCOUNT', 'VISITOR', locale)
  await openNotice(admin, next, 'New support request')
  await expect(admin.getByTestId('admin-support-detail')).toContainText(follow)
  const nextId = Number(new URL(admin.url()).searchParams.get('request'))
  const restored = waitForApi(users, 'POST', member + '/reactivate')
  await users.getByTestId('admin-users-reactivate').click()
  expect(await resultOf(restored)).toMatchObject({ active: true, role: 'STUDENT' })
  await expect(users.getByTestId('admin-users-deactivate')).toBeVisible()
  await users.close()
  const resolved = 'You can sign in again.'
  await visitorMail(page, await deliver(admin, nextId, next, email, resolved, false), next, locale)
  await solve(admin, nextId)
  await signIn(page, account)
  await sidebar(page).getByRole('link', { name: 'Support', exact: true }).click()
  const tickets = page.locator('.support-tickets a')
  await expect(tickets).toHaveCount(1)
  await tickets.click()
  await expect(page.getByTestId('ticket-title')).toContainText('#' + number)
  await expect(page.locator('.support-messages li')).toHaveCount(2)
  await expect(page.locator('.support-messages li').last()).toContainText(locale.reply)
  await expect(page.locator('.support-panel').last()).toContainText(locale.closed)
  expect(persisted(number)).toBe('SOLVED\tSUPPORT\t3\tUNCONFIRMED,ACCEPTED')
  expect(persisted(next)).toBe('SOLVED\tSUPPORT\t2\tACCEPTED')
  for (const request of [id, nextId]) expect(audit(request)).toEqual(['SUPPORT_REPLY_SENT', 'SUPPORT_REQUEST_SOLVED'])
})

for (const action of ['follow up', 'learner closes', 'staff closes'] as const) {
  test('service ZH while SMTP is waiting the next action is ' + action, async ({ page, otherDevice }) => {
    const admin = otherDevice.page
    const locale = locales[2]
    const email = await learner(page, locale, 'pending-' + action.replaceAll(' ', '-'))
    const owner = userId(email)
    const number = await privateTicket(page, 'LEARNING', locale.question)
    const id = await fromQueue(admin, number, email, locale.question)
    const notices = () =>
      fixtureSql(
        "SELECT title FROM notifications WHERE notification_status='UNREAD' AND target_type='SupportRequest' AND target_id=" +
          id +
          ' AND user_id=' +
          owner +
          ' ORDER BY id',
      ).trim()
    // Duplicate the actual request tab before the first tab starts sending. It can read the pending attempt.
    const watcher = await admin.context().newPage()
    await watcher.goto(admin.url())
    const detail = watcher.getByTestId('admin-support-detail')
    await expect(detail).toContainText(locale.question)
    await admin.getByTestId('admin-support-reply').fill(locale.reply)
    // Pause only the next SMTP connection. Resume it as soon as the other UI commits its action.
    // Do not alter the server's mail timeout or synthesize a mail response in Playwright.
    const paused = pauseNextDelivery()
    const sent = waitForApi(admin, 'POST', queue + '/' + id + '/replies')
    await admin.getByTestId('admin-support-send').click()
    const socket = await paused
    try {
      await watcher.getByTestId('admin-support-refresh').click()
      await expect(detail).toContainText('Waiting for email confirmation.')
      expect(persisted(number)).toBe('OPEN\tNULL\t2\tPENDING')
      expect(notices()).toBe('')
      if (action === 'staff closes') {
        await solve(watcher, id)
        expect(notices()).toBe('Support request closed')
      } else {
        const snapshot = waitForApi(page, 'GET', mine + '/' + number)
        await page.locator('.support-refresh').click()
        expect((await resultOf<LearnerConversation>(snapshot)).messages).toHaveLength(1)
        await expect(page.locator('.support-messages li')).toHaveCount(1)
        if (action === 'follow up') await followUp(page, number, locale.follow)
        else {
          await page.getByTestId('ticket-close').click()
          const closed = waitForApi(page, 'POST', mine + '/' + number + '/solve')
          await page.getByTestId('confirm-dialog-confirm').click()
          expect((await resultOf<LearnerConversation>(closed)).request.status).toBe('SOLVED')
          await expect(page.locator('.support-panel').last()).toContainText(locale.closed)
        }
      }
      expect(inbox.some((mail) => mail.to === email)).toBe(false)
      expect(persisted(number)).toMatch(/\tPENDING$/)
    } finally {
      socket.resume()
    }
    const result = await resultOf<SupportRequestDetail>(sent)
    expect(result.messages[1]).toMatchObject({ body: locale.reply, deliveryStatus: 'ACCEPTED' })
    await expect(admin.getByTestId('admin-support-detail')).toContainText('Email accepted by the mail server.')
    const mail = await nextMail(email)
    expect(mail).toContain(locale.reply)
    expect(inbox.some((item) => item.to === email)).toBe(false)
    if (action === 'follow up') {
      expect(result.request).toMatchObject({ status: 'OPEN', closesAt: null })
      expect(persisted(number)).toBe('OPEN\tNULL\t3\tACCEPTED')
      expect(notices()).toBe('')
      await studentMail(page, mail, number, locale)
      const messages = page.locator('.support-messages li')
      await expect(messages).toHaveCount(3)
      await expect(messages.nth(1)).toContainText(locale.reply)
      await expect(messages.last()).toContainText(locale.follow)
      await expect(admin.getByTestId('admin-support-detail')).toContainText(locale.follow)
      await studentMail(page, await deliver(admin, id, number, email, locale.final, false), number, locale)
      await expect(messages.last()).toContainText(locale.final)
      await closeMine(page, number, locale)
      expect(persisted(number)).toBe('SOLVED\tREQUESTER\t4\tACCEPTED,ACCEPTED')
      expect(audit(id)).toEqual(['SUPPORT_REPLY_SENT', 'SUPPORT_REPLY_SENT', 'SUPPORT_REQUEST_SOLVED'])
    } else {
      const closedBy = action === 'staff closes' ? 'SUPPORT' : 'REQUESTER'
      expect(result.request).toMatchObject({ status: 'SOLVED', closedBy, closesAt: null })
      expect(notices()).toBe('Support replied')
      await openNotice(page, number, locale.notice)
      await expect(page.locator('.support-messages li').last()).toContainText(locale.reply)
      await studentMail(page, mail, number, locale)
      await expect(page.locator('.support-panel').last()).toContainText(locale.closed)
      await expect(page.getByTestId('ticket-close')).toHaveCount(0)
      expect(persisted(number)).toBe('SOLVED\t' + closedBy + '\t2\tACCEPTED')
      expect(audit(id)).toEqual(['SUPPORT_REQUEST_SOLVED', 'SUPPORT_REPLY_SENT'])
    }
    await watcher.reload()
    await expect(watcher.getByTestId('admin-support-reopen')).toBeVisible()
    await watcher.close()
    expect(notices()).toBe('')
  })
}
