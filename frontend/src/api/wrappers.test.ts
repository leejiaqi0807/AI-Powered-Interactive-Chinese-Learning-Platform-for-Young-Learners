import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { afterEach, describe, expect, it } from 'vitest'

import { apiDownload } from './request'
import { authApi, notificationsApi, publicApi, shellApi, systemApi } from './services'
import { http, setAccessToken } from './http'
import {
  axiosHttpError,
  axiosResponse,
  expectRequests,
  installAxiosCapture,
  restoreAxiosAdapterAfterEach,
  sentRequests,
} from '@/test/axiosCapture'
import { deferred } from '@/test/helpers'

const PASSWORD = 'Password123!'

restoreAxiosAdapterAfterEach()
afterEach(() => setAccessToken(null))

function downloadResponse(config: InternalAxiosRequestConfig, blob: Blob) {
  return {
    ...axiosResponse(config, 200, blob),
    headers: {
      'content-disposition': "attachment; filename*=UTF-8''support%20attachment.pdf",
      'content-type': 'application/pdf',
    },
  }
}

describe('REST API envelope handling', () => {
  it.each([null, { unexpected: true }, { success: true }, { success: 'true', data: {} }])(
    'rejects a 2xx answer that is not an API envelope (%j)',
    async (body) => {
      http.defaults.adapter = async (config) => axiosResponse(config, 200, body)

      await expect(systemApi.health()).rejects.toMatchObject({
        name: 'ApiEnvelopeError',
        response: { data: { message: 'The server returned an unexpected response format.' } },
      })
    },
  )

  it('passes HTTP error responses through with their status', async () => {
    http.defaults.adapter = (async (config) => {
      throw axiosHttpError(config, 400, { success: false, message: 'Nope' })
    }) satisfies AxiosAdapter

    await expect(systemApi.health()).rejects.toMatchObject({ response: { status: 400 } })
  })

  it.each([
    ['Unavailable', 'Unavailable'],
    ['  Service\n unavailable  ', 'Service unavailable'],
    ['Network Error', 'We could not complete that request. Please try again.'],
  ])('honours a failure envelope even when a gateway answers with HTTP 200 (%s)', async (message, expected) => {
    http.defaults.adapter = async (config) => axiosResponse(config, 200, { success: false, message })
    await expect(systemApi.health()).rejects.toMatchObject({ response: { data: { message: expected } } })
  })
})

describe('shared REST API wrappers', () => {
  it('map auth, public, notification, shell and system calls to their endpoints', async () => {
    await expectRequests([
      [
        () => authApi.login({ email: 'student@example.com', password: PASSWORD, keepSignedIn: false }),
        'POST /auth/login',
      ],
      [
        () =>
          authApi.registerStudent({
            fullName: 'Test User',
            email: 'student@example.com',
            password: PASSWORD,
            confirmPassword: PASSWORD,
            preferredLanguage: 'en',
            consent: true,
            policyVersion: 'P05-2026-12-30.1',
          }),
        'POST /auth/register/student',
      ],
      [() => authApi.me(), 'GET /auth/me'],
      [() => authApi.logout(), 'POST /auth/logout'],
      [() => authApi.forgotPassword('student@example.com'), 'POST /auth/forgot-password'],
      [
        () => authApi.resetPassword({ token: 't', password: PASSWORD, confirmPassword: PASSWORD }),
        'POST /auth/reset-password',
      ],
      [() => authApi.checkResetLink('t'), 'POST /auth/reset-password/check'],
      [() => authApi.confirmEmail('t'), 'POST /auth/confirm-email'],
      [() => authApi.confirmSignupEmail('t'), 'POST /auth/confirm-signup-email'],
      [() => authApi.checkAdminInvite('t'), 'POST /auth/admin-invite/check'],
      [
        () =>
          authApi.acceptAdminInvite({
            token: 't',
            fullName: 'A',
            password: 'p',
            confirmPassword: 'p',
            preferredLanguage: 'zh-CN',
          }),
        'POST /auth/admin-invite/accept',
      ],
      [() => publicApi.platformSettings(), 'GET /public/platform-settings'],
      [
        () => publicApi.sendHelpMessage({ email: 'a@b.co', topic: 'ACCOUNT', message: 'Hi', language: 'ms' }),
        'POST /public/support',
      ],
      [() => notificationsApi.page({ status: 'READ', page: 1, size: 20 }), 'GET /notifications'],
      [() => notificationsApi.unreadCount(), 'GET /notifications/unread-count'],
      [() => notificationsApi.markAsRead(7), 'PATCH /notifications/7/read'],
      [() => notificationsApi.markAllRead(), 'PATCH /notifications/read-all'],
      [() => notificationsApi.markUnread([3, 4]), 'PATCH /notifications/unread'],
      [() => shellApi.navCounts(), 'GET /users/me/nav-counts'],
      [() => systemApi.health(), 'GET /health'],
    ])
  })

  it('downloads a protected file as a Blob with the file name from Content-Disposition', async () => {
    const blob = new Blob(['%PDF'], { type: 'application/pdf' })
    http.defaults.adapter = (async (config) => downloadResponse(config, blob)) satisfies AxiosAdapter

    await expect(apiDownload('/downloads/sample')).resolves.toMatchObject({ blob, fileName: 'support attachment.pdf' })
  })

  it.each([200, 204])('rejects an empty export returned with HTTP %s', async (status) => {
    const empty = new Blob([], { type: 'text/csv' })
    http.defaults.adapter = async (config) => axiosResponse(config, status, empty)

    await expect(apiDownload('/admin/audit-logs/export')).rejects.toMatchObject({
      name: 'ApiEnvelopeError',
      response: { data: { message: 'The server returned an unexpected response format.' } },
    })
  })

  it('reads the JSON error body of a failed blob download so the server message can be shown', async () => {
    http.defaults.adapter = (async (config) => {
      const body = new Blob([JSON.stringify({ success: false, message: 'Attachment not found.' })], {
        type: 'application/json',
      })
      throw axiosHttpError(config, 404, body)
    }) satisfies AxiosAdapter

    await expect(apiDownload('/downloads/sample')).rejects.toMatchObject({
      response: { status: 404, data: { success: false, message: 'Attachment not found.' } },
    })
  })

  it('discards an attachment that arrives after its account signed out', async () => {
    const started = deferred<void>()
    const release = deferred<void>()
    http.defaults.adapter = async (config) => {
      started.resolve()
      await release.promise
      return downloadResponse(config, new Blob(['private attachment']))
    }
    setAccessToken('attachment-owner')
    const download = apiDownload('/downloads/sample')
    await started.promise
    setAccessToken(null)
    release.resolve()
    await expect(download).rejects.toMatchObject({ code: 'ERR_CANCELED' })
  })

  it('sends notification query parameters and mark-unread payload accurately', async () => {
    const calls = installAxiosCapture()

    await notificationsApi.page({ status: 'READ', page: 2, size: 15 })
    await notificationsApi.markUnread([3, 4])

    expect(sentRequests(calls)).toEqual([
      { method: 'GET', url: '/notifications', params: { status: 'READ', page: 2, size: 15 } },
      { method: 'PATCH', url: '/notifications/unread', data: { ids: [3, 4] } },
    ])
  })

  it.each([
    ['attachment; filename="report-2026.csv"', 'report-2026.csv'],
    ['attachment; filename=plain.txt', 'plain.txt'],
    ['attachment; filename = "audit log.csv"', 'audit log.csv'],
    ["attachment; filename=export.csv; filename* = UTF-8'zh'%E5%AE%A1%E8%AE%A1.csv", '审计.csv'],
    ["attachment; filename=export.csv; filename*=UTF-8''%E0%A4%A", 'export.csv'],
    ['attachment; note="old; filename=draft.csv"; filename="final.csv"', 'final.csv'],
    ['attachment; oldfilename=draft.csv; filename=final.csv', 'final.csv'],
    ["attachment; filename*=UTF-8''%E0%A4%A", '%E0%A4%A'],
    [undefined, null],
  ])('parses Content-Disposition header (%s) as %s', async (header, expected) => {
    const blob = new Blob(['data'])
    http.defaults.adapter = (async (config) => ({
      ...axiosResponse(config, 200, blob),
      headers: header ? { 'content-disposition': header } : {},
    })) satisfies AxiosAdapter

    await expect(apiDownload('/exports/sample')).resolves.toEqual({ blob, fileName: expected })
  })

  it.each([
    [
      'HTTP 200 XHTML fallback page',
      'application/xhtml+xml',
      '<html><body>Loading</body></html>',
      'The server returned an unexpected response format.',
    ],
    [
      'HTTP 200 HTML fallback page',
      'text/html; charset=utf-8',
      '<!doctype html><html><body>SPA</body></html>',
      'The server returned an unexpected response format.',
    ],
    [
      'HTTP 200 JSON failure envelope',
      'application/json',
      JSON.stringify({ success: false, message: 'Export is temporarily unavailable.' }),
      'Export is temporarily unavailable.',
    ],
    [
      'HTTP 200 truncated JSON response',
      'application/json',
      '{"success":',
      'The server returned an unexpected response format.',
    ],
    [
      'HTTP 200 unexpected JSON payload',
      'application/json; charset=utf-8',
      JSON.stringify({ unexpected: true }),
      'The server returned an unexpected response format.',
    ],
  ])('rejects a %s instead of downloading corrupt content', async (_label, contentType, bodyText, expectedMessage) => {
    const blob = new Blob([bodyText], { type: contentType })
    http.defaults.adapter = (async (config) => ({
      ...axiosResponse(config, 200, blob),
      headers: { 'content-type': contentType },
    })) satisfies AxiosAdapter

    await expect(apiDownload('/exports/sample')).rejects.toMatchObject({
      name: 'ApiEnvelopeError',
      response: { data: { message: expectedMessage } },
    })
  })
})
