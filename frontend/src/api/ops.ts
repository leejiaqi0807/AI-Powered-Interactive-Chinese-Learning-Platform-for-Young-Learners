/**
 * API of the ops module: the Account page, support requests, and the admin users, support queue, dashboard, analytics
 * and audit log.
 */
import { sessionCookieWrite } from './http'
import { apiDelete, apiDownload, apiGet, apiPost, apiPut, withUpdatedAt } from './request'
import type {
  AccountSettingsResponse,
  AdminAnalyticsResponse,
  AdminDashboardResponse,
  AdminInvite,
  AdminInviteStatus,
  AdminUserDetail,
  AdminUserListItem,
  AdminUserQuery,
  AuditEntry,
  AuditQuery,
  EmailChangeResponse,
  LearnerConversation,
  LearnerTicket,
  NewSupportRequest,
  NotificationPreferences,
  SupportQueueResponse,
  SupportRequestCreated,
  SupportRequestDetail,
  SupportStatus,
} from '@/types/ops'
import type { AppLanguage, AuthResponse, CurrentUserResponse, PageResponse } from '@/types/api'
import type { EmailConfirmation } from '@/types/plan'
import type { PasswordChangeForm } from '@/utils/password'

/** The Account page and signed-in account lifecycle endpoints (every signed-in role). */
export const accountOpsApi = {
  settings() {
    return apiGet<AccountSettingsResponse>('/users/me/account')
  },
  /**
   * This browser's session (Account › This device): `signedInAt`, the local date-time it signed in, or null when the
   * account was deleted meanwhile.
   */
  session() {
    return apiGet<{ signedInAt: string | null }>('/users/me/session')
  },
  /** "Send the link again" for sign-up e-mail confirmation (once a minute). */
  resendEmailConfirmation() {
    return apiPost<EmailConfirmation>('/users/me/email-confirmation')
  },
  /** Only the submitted fields change, including when another device edits the same profile. */
  updateProfile(
    payload:
      | { displayName: string; expectedDisplayName: string; preferredLanguage?: AppLanguage }
      | { preferredLanguage: AppLanguage },
  ) {
    return apiPut<CurrentUserResponse>('/users/me/profile', payload)
  },
  updatePreferences(payload: Partial<NotificationPreferences>) {
    return apiPut<NotificationPreferences>('/users/me/notification-preferences', payload)
  },
  requestEmailChange(payload: { newEmail: string; currentPassword: string }, expectedChangeId: number | null) {
    return apiPost<EmailChangeResponse>('/users/me/email-change', payload, { params: { expectedChangeId } })
  },
  /** "Resend link": a new link to the address that waits for confirmation; the link sent before stops working. */
  resendEmailChange(expectedChangeId: number) {
    return apiPost<EmailChangeResponse>('/users/me/email-change/resend', undefined, { params: { expectedChangeId } })
  },
  /** "Cancel change": the waiting e-mail change ends and its link stops working. */
  cancelEmailChange(expectedChangeId: number) {
    return apiDelete<null>('/users/me/email-change', { params: { expectedChangeId } })
  },
  /** Returns a fresh access token; the server revokes every other session and sets a new refresh cookie (FRAUTH08). */
  changePassword(payload: PasswordChangeForm) {
    return apiPost<AuthResponse>('/users/me/password', payload, sessionCookieWrite())
  },
  deleteAccount(confirmEmail: string) {
    return apiPost<null>('/users/me/delete', { confirmEmail }, sessionCookieWrite())
  },
}

/** Private requests made in the learner workspace, including those sent from a lesson. */
export const supportApi = {
  list(page: number) {
    return apiGet<PageResponse<LearnerTicket>>('/users/me/support', { params: { page, size: 8 } })
  },
  get(number: number) {
    return apiGet<LearnerConversation>(`/users/me/support/${number}`)
  },
  screenshot(number: number, messageId: number) {
    return apiDownload(`/users/me/support/${number}/attachments/${messageId}`)
  },
  solve(number: number, lastMessageId: number, operationId: string, expectedUpdatedAt: string) {
    return apiPost<LearnerConversation>(`/users/me/support/${number}/solve`, undefined, {
      params: { lastMessageId, operationId, expectedUpdatedAt },
    })
  },
  followUp(
    number: number,
    reply: { body: string; screenshot: File | null },
    lastMessageId: number,
    operationId: string,
    expectedUpdatedAt: string,
  ) {
    const form = new FormData()
    form.append('body', reply.body)
    if (reply.screenshot) form.append('screenshot', reply.screenshot)
    return apiPost<LearnerConversation>(`/users/me/support/${number}/replies`, form, {
      params: { lastMessageId, operationId, expectedUpdatedAt },
    })
  },
  create(request: NewSupportRequest, operationId?: string) {
    const form = new FormData()
    form.append('topic', request.topic)
    form.append('subject', request.subject)
    form.append('message', request.message)
    if (operationId) form.append('operationId', operationId)
    if (request.screenshot) form.append('screenshot', request.screenshot)
    return apiPost<SupportRequestCreated>('/users/me/support', form)
  },
}

/** The admin Users section: users and admin invites. */
export const adminUsersApi = {
  list(query: AdminUserQuery) {
    return apiGet<PageResponse<AdminUserListItem>>('/admin/users', { params: query })
  },
  get(id: number) {
    return apiGet<AdminUserDetail>(`/admin/users/${id}`)
  },
  deactivate(id: number, reason: string, expectedUpdatedAt: string) {
    return apiPost<AdminUserDetail>(`/admin/users/${id}/deactivate`, { reason }, withUpdatedAt(expectedUpdatedAt))
  },
  /** Runs at once: reactivating needs no reason. */
  reactivate(id: number, expectedUpdatedAt: string) {
    return apiPost<AdminUserDetail>(`/admin/users/${id}/reactivate`, undefined, withUpdatedAt(expectedUpdatedAt))
  },
  invites() {
    return apiGet<AdminInvite[]>('/admin/admin-invites')
  },
  inviteStatus(id: number) {
    return apiGet<AdminInviteStatus>(`/admin/admin-invites/${id}`)
  },
  /** Resending or renewing an expired invite must only replace the link in the displayed row. */
  invite(email: string, operationId: string, expectedSentAt?: string, renewExpired?: boolean) {
    return apiPost<AdminInvite>(
      '/admin/admin-invites',
      { email },
      { params: { operationId, expectedSentAt, renewExpired } },
    )
  },
  /** Withdraws a pending invite: its e-mail link stops working until the cancel is undone. */
  cancelInvite(id: number, expectedSentAt: string) {
    return apiDelete<null>(`/admin/admin-invites/${id}`, { params: { expectedSentAt } })
  },
  /** The Undo of a cancel: the invite is pending again and the link already sent works again. */
  restoreInvite(id: number, expectedSentAt: string) {
    return apiPost<AdminInvite>(`/admin/admin-invites/${id}/restore`, undefined, { params: { expectedSentAt } })
  },
}

/** The admin Support queue. */
export const adminSupportApi = {
  /** `search` finds requests in every tab by number, name, address or subject; the counts follow it. */
  queue(status: SupportStatus, page: number, size: number, search?: string) {
    return apiGet<SupportQueueResponse>('/admin/support', { params: { status, page, size, q: search || undefined } })
  },
  get(id: number) {
    return apiGet<SupportRequestDetail>(`/admin/support/${id}`)
  },
  reply(id: number, body: string, operationId?: string, lastMessageId?: number, expectedUpdatedAt?: string) {
    return apiPost<SupportRequestDetail>(
      `/admin/support/${id}/replies`,
      { body },
      { params: { operationId, lastMessageId, expectedUpdatedAt } },
    )
  },
  /** Puts a reply whose email was not confirmed in the learner's Support inbox; repeating it changes nothing. */
  publishReply(id: number, messageId: number) {
    return apiPost<SupportRequestDetail>(`/admin/support/${id}/replies/${messageId}/publish`)
  },
  solve(id: number, lastMessageId: number | undefined, expectedUpdatedAt: string) {
    return apiPost<SupportRequestDetail>(`/admin/support/${id}/solve`, undefined, {
      params: { lastMessageId, expectedUpdatedAt },
    })
  },
  /** The Undo of Mark as solved: back to Answered after a reply, otherwise Open. */
  reopen(id: number, expectedUpdatedAt: string) {
    return apiPost<SupportRequestDetail>(`/admin/support/${id}/reopen`, undefined, withUpdatedAt(expectedUpdatedAt))
  },
  attachment(messageId: number) {
    return apiDownload(`/admin/support/attachments/${messageId}`)
  },
}

/** The admin dashboard, analytics and audit log. */
export const adminOverviewApi = {
  dashboard() {
    return apiGet<AdminDashboardResponse>('/admin/dashboard')
  },
  analytics(days: AdminAnalyticsResponse['days']) {
    return apiGet<AdminAnalyticsResponse>('/admin/analytics', { params: { days } })
  },
  auditLog(query: AuditQuery) {
    return apiGet<PageResponse<AuditEntry>>('/admin/audit-logs', { params: query })
  },
  auditEntry(id: number) {
    return apiGet<AuditEntry>(`/admin/audit-logs/${id}`)
  },
  auditActions() {
    return apiGet<string[]>('/admin/audit-logs/actions')
  },
  exportAuditLog(query: Omit<AuditQuery, 'page' | 'size'>) {
    return apiDownload('/admin/audit-logs/export', { params: query })
  },
}
