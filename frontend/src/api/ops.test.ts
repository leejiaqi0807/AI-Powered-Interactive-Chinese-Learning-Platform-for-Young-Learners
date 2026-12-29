import { describe, expect, it } from 'vitest'

import {
  axiosResponse,
  capturedForm,
  expectRequests,
  installAxiosCapture,
  restoreAxiosAdapterAfterEach,
} from '@/test/axiosCapture'

import { accountOpsApi, adminOverviewApi, adminSupportApi, adminUsersApi, supportApi } from './ops'

restoreAxiosAdapterAfterEach()

describe('ops API', () => {
  it('maps the account and support endpoints', async () => {
    await expectRequests([
      [() => accountOpsApi.settings(), 'GET /users/me/account'],
      [() => accountOpsApi.session(), 'GET /users/me/session'],
      [() => accountOpsApi.resendEmailConfirmation(), 'POST /users/me/email-confirmation'],
      [
        () => accountOpsApi.updateProfile({ displayName: 'A', expectedDisplayName: 'B', preferredLanguage: 'en' }),
        'PUT /users/me/profile',
      ],
      [() => accountOpsApi.updatePreferences({ reviewQueues: false }), 'PUT /users/me/notification-preferences'],
      [
        () => accountOpsApi.requestEmailChange({ newEmail: 'n@b.co', currentPassword: 'p' }, null),
        'POST /users/me/email-change',
      ],
      [
        () => accountOpsApi.changePassword({ currentPassword: 'p', newPassword: 'n', confirmPassword: 'n' }),
        'POST /users/me/password',
      ],
      [() => accountOpsApi.deleteAccount('a@b.co'), 'POST /users/me/delete'],
      [() => supportApi.create({ topic: 'CLASSES', subject: 'S', message: 'M' }), 'POST /users/me/support'],
      [() => supportApi.list(2), 'GET /users/me/support'],
      [() => supportApi.get(1042), 'GET /users/me/support/1042'],
    ])
  })

  it('identifies an email change by the displayed request id without putting the address in the URL', async () => {
    const calls = installAxiosCapture()
    await accountOpsApi.requestEmailChange({ newEmail: 'n@b.co', currentPassword: 'p' }, 13)
    await accountOpsApi.resendEmailChange(14)
    await accountOpsApi.cancelEmailChange(15)
    expect(calls).toMatchObject([
      { method: 'POST', url: '/users/me/email-change', params: { expectedChangeId: 13 } },
      { method: 'POST', url: '/users/me/email-change/resend', params: { expectedChangeId: 14 } },
      { method: 'DELETE', url: '/users/me/email-change', params: { expectedChangeId: 15 } },
    ])
  })

  it('maps the admin users, support, dashboard, analytics and audit endpoints', async () => {
    await expectRequests([
      [() => adminUsersApi.list({ keyword: 'li', role: 'STUDENT', active: true, page: 1 }), 'GET /admin/users'],
      [() => adminUsersApi.get(2), 'GET /admin/users/2'],
      [() => adminUsersApi.deactivate(2, 'Reason', 'v1'), 'POST /admin/users/2/deactivate'],
      [() => adminUsersApi.reactivate(2, 'v2'), 'POST /admin/users/2/reactivate'],
      [() => adminUsersApi.invites(), 'GET /admin/admin-invites'],
      [() => adminUsersApi.inviteStatus(4), 'GET /admin/admin-invites/4'],
      [() => adminUsersApi.invite('new@b.co', 'operation-key'), 'POST /admin/admin-invites'],
      [() => adminSupportApi.queue('OPEN', 0, 20), 'GET /admin/support'],
      [() => adminSupportApi.get(9), 'GET /admin/support/9'],
      [() => adminSupportApi.reply(9, 'R'), 'POST /admin/support/9/replies'],
      [() => adminSupportApi.publishReply(9, 12), 'POST /admin/support/9/replies/12/publish'],
      [() => adminSupportApi.solve(9, 7, 'v1'), 'POST /admin/support/9/solve'],
      [() => adminSupportApi.reopen(9, 'v2'), 'POST /admin/support/9/reopen'],
      [() => adminOverviewApi.dashboard(), 'GET /admin/dashboard'],
      [() => adminOverviewApi.analytics(30), 'GET /admin/analytics'],
      [() => adminOverviewApi.auditLog({ actor: 'olivia', page: 0 }), 'GET /admin/audit-logs'],
      [() => adminOverviewApi.auditEntry(4), 'GET /admin/audit-logs/4'],
      [() => adminOverviewApi.auditActions(), 'GET /admin/audit-logs/actions'],
    ])
  })

  it('preserves the displayed invite timestamp including its offset and microseconds', async () => {
    const calls = installAxiosCapture()
    const expectedSentAt = '2026-09-20T14:10:07.123456+08:00'
    await adminUsersApi.invite('mei@example.com', 'resend', expectedSentAt)
    await adminUsersApi.cancelInvite(4, expectedSentAt)
    await adminUsersApi.restoreInvite(4, expectedSentAt)
    expect(calls).toMatchObject([
      { method: 'POST', url: '/admin/admin-invites', params: { operationId: 'resend', expectedSentAt } },
      { method: 'DELETE', url: '/admin/admin-invites/4', params: { expectedSentAt } },
      { method: 'POST', url: '/admin/admin-invites/4/restore', params: { expectedSentAt } },
    ])
  })

  it('binds follow-ups and closure to the last visible message and the original operation', async () => {
    const calls = installAxiosCapture()
    const screenshot = new File(['png'], 'screen.png', { type: 'image/png' })
    await supportApi.followUp(1042, { body: 'More detail', screenshot }, 17, 'follow-up', 'version1')
    await supportApi.solve(1042, 19, 'close', 'version2')
    await adminSupportApi.reply(99, 'Answer', 'reply', 19, 'version3')
    expect(calls).toMatchObject([
      {
        method: 'POST',
        url: '/users/me/support/1042/replies',
        params: { lastMessageId: 17, operationId: 'follow-up', expectedUpdatedAt: 'version1' },
      },
      {
        method: 'POST',
        url: '/users/me/support/1042/solve',
        params: { lastMessageId: 19, operationId: 'close', expectedUpdatedAt: 'version2' },
      },
      {
        method: 'POST',
        url: '/admin/support/99/replies',
        params: { operationId: 'reply', lastMessageId: 19, expectedUpdatedAt: 'version3' },
      },
    ])
    const form = capturedForm(calls, 0)
    expect(form.get('body')).toBe('More detail')
    expect(form.get('screenshot')).toBe(screenshot)
  })

  it('sends a learner’s report of a problem as a multipart form', async () => {
    const calls = installAxiosCapture()
    const screenshot = new File(['png'], 'screen.png', { type: 'image/png' })

    await supportApi.create({ topic: 'CLASSES', subject: 'Video', message: 'It stops', screenshot })

    const support = capturedForm(calls, 0)
    expect(support.get('topic')).toBe('CLASSES')
    expect(support.get('subject')).toBe('Video')
    expect(support.get('message')).toBe('It stops')
    expect(support.get('screenshot')).toBe(screenshot)

    await supportApi.create({ topic: 'ACCOUNT', subject: 'Login', message: 'Cannot sign in' })
    const withoutScreenshot = capturedForm(calls, 1)
    expect(withoutScreenshot.has('screenshot')).toBe(false)
  })

  it('sends the page and the filters of a list as query parameters', async () => {
    const calls = installAxiosCapture()
    await supportApi.list(2)
    await adminUsersApi.list({ keyword: 'li', role: 'STUDENT', active: true, page: 1, size: 15 })
    await adminSupportApi.queue('OPEN', 2, 10, '')
    await adminSupportApi.queue('SOLVED', 0, 10, 'login')
    await adminOverviewApi.analytics(30)
    await adminOverviewApi.auditLog({ actor: 'olivia', page: 1 })

    expect(calls.map((call) => call.params)).toEqual([
      { page: 2, size: 8 },
      { keyword: 'li', role: 'STUDENT', active: true, page: 1, size: 15 },
      { status: 'OPEN', page: 2, size: 10 },
      { status: 'SOLVED', page: 0, size: 10, q: 'login' },
      { days: 30 },
      { actor: 'olivia', page: 1 },
    ])
  })

  it('downloads the audit log, an attachment and a learner’s own screenshot as files', async () => {
    const calls = installAxiosCapture((config) => ({
      ...axiosResponse(config, 200, new Blob(['ok'])),
      headers: { 'content-disposition': 'attachment; filename="audit.csv"' },
    }))

    const exported = await adminOverviewApi.exportAuditLog({ actor: 'olivia' })
    await adminSupportApi.attachment(9)
    await supportApi.screenshot(1042, 16)
    expect(exported.fileName).toBe('audit.csv')
    expect(calls).toMatchObject([
      { method: 'GET', url: '/admin/audit-logs/export', params: { actor: 'olivia' }, responseType: 'blob' },
      { method: 'GET', url: '/admin/support/attachments/9', params: undefined, responseType: 'blob' },
      { method: 'GET', url: '/users/me/support/1042/attachments/16', responseType: 'blob' },
    ])
  })
})
