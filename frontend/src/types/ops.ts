/**
 * Types of the ops module's API (public site forms, accounts, support requests, admin users, dashboard, analytics and
 * audit log). Dates are ISO strings as the backend sends them.
 */
import type { AiResponseReportReason, AiResultStatus, AppLanguage, ContentStatus, PageResponse, UserRole } from './api'

/**
 * An account's address: the one a reset, confirmation or invite link belongs to while the link can still be used, or
 * the one an account was just created with (sign-up, an accepted admin invite).
 */
export interface LinkTokenResponse {
  email: string
}

// Account

/**
 * The e-mail notifications a user can switch off: an admin's daily summary of AI reports and support requests waiting
 * (`reviewQueues`). Learners have none to switch, so it is null for them.
 */
export interface NotificationPreferences {
  reviewQueues: boolean | null
}

export interface AccountSettingsResponse {
  fullName: string
  email: string
  pendingEmail: string | null
  pendingChangeId: number | null
  notifications: NotificationPreferences
  emailDeliveryAvailable: boolean
}

export interface EmailChangeResponse {
  pendingEmail: string
  pendingChangeId: number
}

// Support requests

export const SUPPORT_STATUSES = ['OPEN', 'ANSWERED', 'SOLVED'] as const
export type SupportStatus = (typeof SUPPORT_STATUSES)[number]
export type SupportTopic = 'ACCOUNT' | 'CLASSES' | 'LEARNING' | 'AI_HELPER' | 'SAFETY' | 'OTHER'
/** A signed-in learner or a visitor of the Help page. */
type SupportRequesterRole = 'STUDENT' | 'VISITOR'

export interface SupportRequestSummary {
  id: number
  number: number
  topic: SupportTopic
  subject: string
  status: SupportStatus
  requesterName: string | null
  requesterEmail: string
  requesterRole: SupportRequesterRole
  createdAt: string
  updatedAt: string
  /** While open: since when the requester has waited for an answer, which orders the queue. */
  waitingSince: string | null
  closesAt: string | null
  solvedAt: string | null
  closedBy: 'REQUESTER' | 'SUPPORT' | 'AUTO' | null
}

export interface SupportMessage {
  id: number
  fromSupport: boolean
  /** Staff reply delivery, including inbox-only replies. Null for a requester's message. */
  deliveryStatus: 'PENDING' | 'ACCEPTED' | 'UNCONFIRMED' | 'IN_APP' | null
  authorName: string | null
  body: string
  createdAt: string
  attachment: { fileName: string; fileSize: number } | null
}

export interface SupportRequestDetail {
  request: SupportRequestSummary
  requesterUserId: number | null
  /** An active learner reads replies in Support; a visitor or a deactivated learner only by email. */
  readsInbox: boolean
  messages: SupportMessage[]
}

export interface SupportQueueResponse {
  counts: Record<SupportStatus, number>
  requests: PageResponse<SupportRequestSummary>
}

/** "Contact support" of a signed-in learner (S11.03, X2.21). */
export interface NewSupportRequest {
  topic: SupportTopic
  subject: string
  message: string
  screenshot?: File | null
}

export type LearnerTicket = Pick<
  SupportRequestSummary,
  'number' | 'subject' | 'topic' | 'status' | 'createdAt' | 'closesAt' | 'updatedAt'
>

export interface LearnerConversation {
  request: LearnerTicket
  messages: (Pick<SupportMessage, 'id' | 'body' | 'fromSupport' | 'createdAt'> & { hasScreenshot: boolean })[]
}

export interface SupportRequestCreated {
  number: number
  email: string
}

export interface VisitorSupportMessage {
  email: string
  topic: SupportTopic
  message: string
  /** The page's interface language: the e-mails that bring support's replies use it. */
  language: AppLanguage
}

// Admin users

export interface AdminUserListItem {
  id: number
  fullName: string
  email: string
  role: UserRole
  active: boolean
  joinedAt: string
}

export type AuditCategory = 'ACCOUNT' | 'CONTENT' | 'AI' | 'SUPPORT' | 'SYSTEM'

export interface AuditEntry {
  id: number
  actionType: string
  category: AuditCategory
  actorUserId: number | null
  actorName: string | null
  actorEmail: string | null
  targetLabel: string | null
  /** The address of the account the entry is about: names are not unique. */
  targetEmail: string | null
  /** The account the entry is about. */
  targetUserId: number | null
  reason: string | null
  description: string | null
  createdAt: string
}

export interface AdminUserDetail extends AdminUserListItem {
  updatedAt: string
  /** True once the learner permanently deleted their account; deleted accounts cannot be reactivated or deactivated. */
  deleted: boolean
  deactivation: { actorName: string | null; reason: string | null; at: string } | null
  self: boolean
  /** The account's own recent events ("Account created", "Account deactivated" …), newest first. */
  recentAudit: AuditEntry[]
}

export interface AdminUserQuery {
  keyword?: string
  role?: UserRole
  active?: boolean
  page?: number
  size?: number
}

export interface AdminInvite {
  id: number
  email: string
  sentAt: string
  /** The link works until then. */
  expiresAt: string
}

export interface AdminInviteStatus {
  state: 'PENDING' | 'CANCELLED' | 'EXPIRED' | 'REGISTERED'
  sentAt: string
}

// Admin dashboard, analytics and audit log

interface AdminQueue<T> {
  count: number
  items: T[]
}

/** A draft class on the dashboard's Class drafts card (A1.01), newest first; archived lessons are not counted. */
interface ClassDraftItem {
  id: number
  title: string
  lessonCount: number
  /** The last change to the class or any of its lessons ("edited 18 May"). */
  updatedAt: string
}

export interface AdminDashboardResponse {
  classDrafts: AdminQueue<ClassDraftItem>
  aiReports: AdminQueue<{
    id: number
    reason: AiResponseReportReason
    studentName: string
    reportedAt: string
  }>
  support: AdminQueue<SupportRequestSummary>
}

export interface AdminAnalyticsResponse {
  days: 7 | 30
  from: string
  to: string
  numbers: {
    users: { total: number; students: number; admins: number }
    publishedContent: number
    aiRequests: number
  }
  newRegistrations: number
  registrations: { date: string; count: number }[]
  learning: {
    activeStudents: number
    totalStudents: number
    lessonsCompleted: number
    quizAverage: number | null
    needsSupport: number
  }
  contentByStatus: Record<ContentStatus, number>
  aiRequestsByStatus: Record<AiResultStatus, number>
}

export interface AuditQuery {
  keyword?: string
  matchedActions?: string
  /** AI features whose name matches, for the provider changes that are stored under the feature's key. */
  matchedFeatures?: string
  /** The keyword matches the translated name of a deleted account. */
  matchesDeletedAccounts?: boolean
  actionType?: string
  actor?: string
  /** Inclusive yyyy-MM-dd days. */
  from?: string
  to?: string
  /** Only the entries by or about this account. */
  userId?: number
  page?: number
  size?: number
}
