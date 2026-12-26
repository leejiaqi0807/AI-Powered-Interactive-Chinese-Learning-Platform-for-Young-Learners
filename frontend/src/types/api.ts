/*
 * Frontend mirror of the backend REST API contracts that several areas share. Response types list only the fields the
 * frontend reads; the server may send more, which the client simply ignores.
 */
/** BCP-47 interface languages (FRLANG01). */
export const APP_LANGUAGES = ['en', 'ms', 'zh-CN'] as const
export type AppLanguage = (typeof APP_LANGUAGES)[number]
/** STUDENT is the learner role (the interface calls it "Learner"). */
export const USER_ROLES = ['STUDENT', 'ADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]
/**
 * Publishing states of platform content (FRCONT06, FRADM04): DRAFT -> PUBLISHED (an admin publishes; there is no
 * review step), DRAFT | PUBLISHED -> ARCHIVED; restoring returns an archived class or lesson to its prior state
 * (subject to class capacity for published lessons) and returns an archived practice set to DRAFT (`unarchive` is the
 * Undo of Archive that returns a practice set to its prior state).
 */
export const CONTENT_STATUSES = ['PUBLISHED', 'DRAFT', 'ARCHIVED'] as const
export type ContentStatus = (typeof CONTENT_STATUSES)[number]
/** Open until an admin resolves it (the answer was wrong and the admin acted) or dismisses it (it was fine). */
export type AiResponseReportStatus = 'PENDING_REVIEW' | 'RESOLVED' | 'DISMISSED'
export type AiResponseReportReason =
  | 'INCORRECT_CONTENT'
  | 'UNCLEAR_EXPLANATION'
  | 'INAPPROPRIATE_CONTENT'
  | 'SCORE_SEEMS_WRONG'
  /** An AI-written plan text that does not match what the learner wrote in the setup (X2.23). */
  | 'DOES_NOT_MATCH_INPUT'
  | 'OTHER'
/** Provider-backed AI feature keys that appear in the admin usage summary and request-log filter (excludes HINT). */
export const AI_USAGE_FEATURES = [
  'CHAT_TUTOR',
  'XIAOMEI_CONVERSATION',
  'QUIZ_GENERATOR',
  'STORY_GENERATOR',
  'PRACTICE_CHECK',
  'QUIZ_DRAFT',
  'LEARNING_PLAN',
] as const
export type AiUsageFeatureKey = (typeof AI_USAGE_FEATURES)[number]
/**
 * All AI feature keys, used by reports and usage labels (usage filters use AI_USAGE_FEATURES). Rule-based hints can be
 * reported without a provider request.
 */
export type AiFeatureKey = AiUsageFeatureKey | 'HINT'
/** Outcomes of a provider-backed AI request, including a provider that is disabled or unavailable. */
export const AI_RESULT_STATUSES = ['SUCCESS', 'FAILED', 'UNAVAILABLE'] as const
export type AiResultStatus = (typeof AI_RESULT_STATUSES)[number]
export type LessonProgressStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'
export type NotificationStatus = 'UNREAD' | 'READ'
/** Class quiz question types in the order they appear in the lesson editor. */
export const QUIZ_QUESTION_TYPES = [
  'MULTIPLE_CHOICE',
  'TRUE_FALSE',
  'FILL_BLANK',
  'MATCH_WORD_MEANING',
  'MATCH_WORD_IMAGE',
  'LISTEN_CHOOSE',
  'REARRANGE_SENTENCE',
  'CHOOSE_PINYIN',
  'CHOOSE_TONE',
  'CHARACTER_MEANING',
] as const
export type QuizQuestionType = (typeof QUIZ_QUESTION_TYPES)[number]

export interface ApiResponse<T> {
  success: boolean
  message: string
  data: T
}

export interface PageResponse<T> {
  items: T[]
  page: number
  totalItems: number
  totalPages: number
}

/** A class topic (`/public/categories`). */
export interface ClassTopic {
  id: number
  name: string
}

export interface AuthResponse {
  token: string
}

export interface CurrentUserResponse {
  id: number
  fullName: string
  email: string
  /** en | ms | zh-CN */
  preferredLanguage: string | null
  roles: UserRole[]
  studentProfile: {
    totalPoints: number
  } | null
}

export interface NotificationResponse {
  id: number
  title: string
  message: string
  type: string
  status: NotificationStatus
  targetPath: string | null
  createdAt: string
}

/** A second reader sees the same notification but has no change of their own to undo. */
export interface NotificationReadResult extends NotificationResponse {
  changed: boolean
}

export interface NotificationPageResponse extends PageResponse<NotificationResponse> {
  counts: { read: number; unread: number }
}

export interface NotificationUnreadCountResponse {
  unreadCount: number
}

/** `/health`: whether the server and the database work (`status`) and whether the AI provider is configured. */
export interface HealthStatusResponse {
  status: 'UP' | 'DOWN'
  ai: 'AVAILABLE' | 'UNAVAILABLE'
}

/** `platformDay` is the platform's calendar day (yyyy-MM-dd) and `nextDayInMillis` how long it still lasts. */
export interface RewardSummaryResponse {
  totalPoints: number
  currentStreak: number
  bestStreak: number
  platformDay: string
  nextDayInMillis: number
}

/** A question with options has `correctAnswer` among them; a typed one has none. */
export interface AiGeneratedQuizQuestionResponse {
  questionText: string
  questionType: QuizQuestionType
  options: string[]
  correctAnswer: string
  explanation: string | null
  pinyin: string | null
  translation: string | null
}

export interface AiQuizGeneratorResponse {
  title: string | null
  questions: AiGeneratedQuizQuestionResponse[]
  status: AiResultStatus
  /** Why there is no quiz (a fixed server message), when status is not SUCCESS. */
  message: string | null
}

export interface PublicPlatformSettingsResponse {
  emailDeliveryAvailable: boolean
  /** The largest screenshot the support form takes. */
  supportScreenshotMaxBytes: number
  aiDisclaimerText: string
  /**
   * The providers (openai, anthropic, deepseek, openai-compatible) that the AI text and photo features which work now
   * send requests to, sorted; empty while none can reach one.
   */
  aiProviders: string[]
  /** Xiaomei's text replies and summaries, independent of other AI features and live calls. */
  textConversationAvailable: boolean
  /** SparkBot writes the text of a learning plan, for which the goal is sent to a provider. */
  learningPlanAvailable: boolean
  /** The provider handwriting photos go to while the handwriting check works now; null while it does not. */
  handwritingProvider: string | null
  /** Whether pronunciation checks (the speech service) work now. */
  pronunciationAvailable: boolean
  /** The Tavus Embed deployment of the live call with Xiaomei; null while live video is off. */
  liveVideoDeploymentId: string | null
}

/** Each granted role contributes the counts for its sidebar (`GET /users/me/nav-counts`). */
export interface NavCounts {
  readonly mistakes?: number
  readonly aiReports?: number
  readonly supportOpen?: number
}
