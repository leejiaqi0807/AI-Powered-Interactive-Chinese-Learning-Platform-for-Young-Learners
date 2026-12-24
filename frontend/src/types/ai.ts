/** Types of the AI Helper (student) and the admin AI area. Shapes shared with other modules stay in types/api.ts. */
import type {
  AiFeatureKey,
  AiResponseReportReason,
  AiResponseReportStatus,
  AiResultStatus,
  AiUsageFeatureKey,
  UserRole,
} from './api'
import type { PlanReason } from './plan'

export const AI_QUESTION_LIMIT = 2000

export interface AiChatTurn {
  readonly chatMessageId: number
  readonly createdAt: string
  readonly question: string | null
  readonly answer: string | null
  /** The student has reported this answer. */
  readonly reported: boolean
}

export interface AiChatResponse {
  sessionId?: number | null
  /** The stored answer, named when the student reports it; null when SparkBot did not answer. */
  chatMessageId?: number | null
  aiResponse: string
  status: AiResultStatus
}

interface AiStoryVocabularyItemResponse {
  chineseWord: string
  pinyin?: string | null
  englishMeaning?: string | null
  bahasaMelayuMeaning?: string | null
}

export interface ChoiceQuestion {
  readonly question: string
  readonly options: readonly string[]
  readonly answer: string
  /** Quick quizzes include an explanation to show after grading. */
  readonly note?: string | null
}

/**
 * Chinese with its pinyin and its translation into the student's language: a sentence of a story, or a line (or, for
 * a word, the meaning) in a talk with Xiaomei.
 */
export interface AiStoryLine {
  chinese: string
  pinyin?: string | null
  translation?: string | null
}

export interface AiStoryGeneratorResponse {
  title: string | null
  titleTranslation?: string | null
  lines: AiStoryLine[]
  vocabularyList: AiStoryVocabularyItemResponse[]
  comprehensionQuestions: ChoiceQuestion[]
  status: AiResultStatus
  /** Why there is no story (a fixed server message), when status is not SUCCESS. */
  message?: string | null
}

export interface StudentAiResponseReportResponse {
  id: number
  featureKey: AiFeatureKey
  reasonCategory: AiResponseReportReason
  promptSnapshot?: string | null
  aiResponseSnapshot?: string | null
  status: AiResponseReportStatus
  createdAt: string
  reviewedAt?: string | null
  /** The admin's note to the student, once the report is resolved or dismissed. */
  reviewerNote?: string | null
}

export interface AdminAiResponseReportResponse extends StudentAiResponseReportResponse {
  studentName: string
  /** The learner deleted their account: what they wrote is gone, and nobody receives the note. */
  studentDeleted: boolean
  studentEmail: string
  /** The student's own note about the report. */
  description?: string | null
  /** Who decided, once the report is resolved or dismissed. */
  reviewerName?: string | null
}

/** The learner AI features the AI Helper status reports (true = usable now). */
type AiHelperFeature =
  | 'CHAT_TUTOR'
  | 'XIAOMEI_CONVERSATION'
  | 'QUIZ_GENERATOR'
  | 'STORY_GENERATOR'
  | 'HANDWRITING_CHECK'
  | 'PRONUNCIATION_CHECK'

/** The AI Helper toolbar: which AI features work now (each can be configured or turned off on its own) and today's request count. */
export interface AiHelperStatus {
  features: Record<AiHelperFeature, boolean>
  audioUploadMaxBytes: number
  imageUploadMaxBytes: number
  usedToday: number
  dailyLimit: number
  dailyQuotaResetsAt: string
  /** The admin's AI notice, shown with every AI answer. */
  aiNotice: string
}

export type XiaomeiScenario = 'MEET_XIAOMEI' | 'CAFE' | 'ASK_THE_WAY' | 'WEEKEND_PLANS' | 'PASAR_MALAM' | 'CAMPUS_TOUR'

export interface XiaomeiTurn {
  speaker: 'XIAOMEI' | 'STUDENT'
  text: string
}

export interface XiaomeiReply {
  status: AiResultStatus
  /** Why there is no reply (a fixed server message), when status is not SUCCESS. */
  message?: string | null
  reply?: AiStoryLine | null
  /** A more natural Mandarin version of the student's last line; null when it was fine. */
  naturalVersion?: string | null
  /** A short note explaining why `naturalVersion` sounds more natural; null when none is needed. */
  tip?: string | null
}

export interface XiaomeiSummary {
  status: AiResultStatus
  message?: string | null
  goodbye?: AiStoryLine | null
  feedback?: string | null
  newExpressions: AiStoryLine[]
  wordsUsed: AiStoryLine[]
  /** What Xiaomei will remember; also listed when SparkBot could not write the rest (the plan's goal is no AI text). */
  memory?: XiaomeiMemoryNote[]
}

/**
 * One note Xiaomei remembers about the learner, used only in their own chats ("Xiaomei will remember"). The goal of the
 * learner's plan has `planReason`, and `text` is the plan's goal title (null for a plan built from rules, which the plan
 * pages name by the reason); any other note is a short fact from a chat, in `text`.
 */
export interface XiaomeiMemoryNote {
  id: number
  text: string | null
  planReason: PlanReason | null
}

export type PracticeCheckType = 'RECORDING' | 'HANDWRITING'

export type MandarinTone = 1 | 2 | 3 | 4

export function isMandarinTone(tone: unknown): tone is MandarinTone {
  return tone === 1 || tone === 2 || tone === 3 || tone === 4
}

export interface ToneComparison {
  text: string
  expectedTone: MandarinTone
  detectedTone: MandarinTone
}

export type PronunciationIssue =
  | (ToneComparison & { kind: 'TONE_MISMATCH' })
  | { text: string; kind: 'OMITTED' | 'MISPRONOUNCED'; expectedTone: null; detectedTone: null }

interface PronunciationFeedback {
  accuracy: number | null
  fluency: number | null
  completeness: number | null
  issues: PronunciationIssue[]
  toneComparisons: ToneComparison[]
}

/** A pronunciation or handwriting practice score; only the student sees it. */
export interface PracticeCheck {
  id: number
  type: PracticeCheckType
  targetText: string
  lessonTitle?: string | null
  score: number
  /** A recording's pronunciation assessment; null for handwriting. */
  pronunciation?: PronunciationFeedback | null
  headline: string
  feedback?: string | null
  tips: string[]
  checkedAt: string
  /** The student has reported this score. */
  reported: boolean
}

export interface PracticeCheckResult {
  status: AiResultStatus
  message?: string | null
  check?: PracticeCheck | null
}

export interface PracticeCheckLesson {
  id: number
  title: string
  phrases: { chinese: string }[]
}

/** UTF-16 length limit for each prompt and response snapshot submitted with an AI report. */
export const AI_REPORT_SNAPSHOT_LIMIT = 4000

/** Stored answers are resolved from their owner’s record. All other reports need the displayed answer. */
export type AiReportAttachment =
  | { featureKey: 'CHAT_TUTOR'; chatMessageId: number }
  | { featureKey: 'PRACTICE_CHECK'; practiceCheckId: number }
  | { featureKey: 'LEARNING_PLAN'; learningPlanId: number; promptSnapshot: string; aiResponseSnapshot: string }
  | {
      featureKey: Exclude<AiFeatureKey, 'QUIZ_DRAFT' | 'CHAT_TUTOR' | 'PRACTICE_CHECK' | 'LEARNING_PLAN'>
      promptSnapshot?: string
      aiResponseSnapshot: string
    }

export type AiReportPayload = AiReportAttachment & {
  reasonCategory: AiResponseReportReason
  description?: string | null
}

export interface AdminAiUsageLogResponse {
  id: number
  userName: string
  /** The account's role when it made the request. */
  userRole: UserRole
  featureKey: AiFeatureKey
  status: AiResultStatus
  errorSummary?: string | null
  createdAt: string
}

export interface AdminAiUsageSummary {
  totalRequests: number
  successful: number
  unavailable: number
  failed: number
  byFeature: { featureKey: AiFeatureKey; requests: number }[]
}

export interface AdminAiSettings {
  readonly revision: string
  aiNoticeText: string
  sensitiveWordFilter: boolean
  aiSafetyCheck: boolean
  requestsPerMinute: number
  requestsPerDay: number
  lastChangedAt?: string | null
  lastChangedBy?: string | null
}

export type AdminAiSettingsUpdate = Pick<AdminAiSettings, 'aiNoticeText' | 'sensitiveWordFilter' | 'aiSafetyCheck'>

/** The admin request-log filters; an empty value means "all". */
export interface AdminAiUsageFilters {
  featureType?: AiUsageFeatureKey | ''
  status?: AiResultStatus | ''
  userRole?: UserRole | ''
}

/** Every AI feature an admin configures on its own (Admin › AI › Providers; the server's `AiFeature`), in its order. */
export const AI_PROVIDER_FEATURES = [
  'CHAT_TUTOR',
  'XIAOMEI_CONVERSATION',
  'QUIZ_GENERATOR',
  'STORY_GENERATOR',
  'LEARNING_PLAN',
  'QUIZ_DRAFT',
  'HANDWRITING_CHECK',
  'PRONUNCIATION_CHECK',
  'LIVE_VIDEO',
] as const

export type AiProviderFeature = (typeof AI_PROVIDER_FEATURES)[number]

/** What a feature needs: a text model, a model that reads photos, the speech service or the live video service. */
export type AiFeatureKind = 'TEXT' | 'IMAGE' | 'SPEECH' | 'VIDEO'

/** DEFAULT: the server configuration; CUSTOM: the values saved on the Providers page; OFF: the feature is unavailable. */
export type AiProviderSource = 'DEFAULT' | 'CUSTOM' | 'OFF'

// Brand spellings shared by provider settings and public disclosures in all three languages.
export const AI_PROVIDER_BRANDS = new Map([
  ['openai', 'OpenAI'],
  ['anthropic', 'Anthropic'],
  ['deepseek', 'DeepSeek'],
  ['tavus', 'Tavus'],
])

export const AI_TEXT_PROVIDERS = ['openai', 'anthropic', 'deepseek', 'openai-compatible'] as const

/** The text providers that can also read a handwriting photo. */
export const AI_PHOTO_PROVIDERS = ['openai', 'anthropic'] as const

export const AI_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** Why a feature does not work now (null when it does). */
export type AiProviderProblem =
  | 'MASTER_SWITCH_OFF'
  | 'OFF'
  | 'NOT_CONFIGURED'
  | 'MISSING_KEY'
  | 'MISSING_MODEL'
  | 'INVALID_URL'
  | 'KEY_UNREADABLE'
  | 'NO_IMAGE_SUPPORT'
  | 'MISSING_CREDENTIALS'

interface AdminAiFeatureStatus {
  available: boolean
  /** The provider and model requests really go to, when the feature has one. */
  provider: string | null
  model: string | null
  problem: AiProviderProblem | null
}

interface AiProviderFields {
  source: AiProviderSource
  provider: string | null
  apiBaseUrl: string | null
  modelName: string | null
  effort: string | null
  secretId: string | null
  appId: string | null
  deploymentId: string | null
}

/**
 * One feature's saved settings. Secrets are never sent: only whether one is saved and its last 4 characters (`…a1b2`).
 * Fields of another kind are null.
 */
export interface AdminAiFeatureConfig extends AiProviderFields {
  feature: AiProviderFeature
  kind: AiFeatureKind
  /** 0 for a feature that was never saved; sent back as `expectedRevision`. */
  revision: number
  apiKeySet: boolean
  apiKeyHint: string | null
  secretKeySet: boolean
  secretKeyHint: string | null
  /** A secret is saved, but the server can no longer decrypt it, whatever the source is now. */
  secretUnreadable: boolean
  status: AdminAiFeatureStatus
  updatedAt: string | null
  updatedBy: string | null
}

/** `GET /admin/ai/providers`: the master switch, what the server configuration offers, and every feature. */
export interface AdminAiProviders {
  /** `AI_ENABLE_REAL_PROVIDER`: when off, no feature can reach a provider whatever is saved. */
  masterSwitchOn: boolean
  serverDefaults: {
    text: { configured: boolean; provider: string | null; model: string | null; imageCapable: boolean }
    speech: { configured: boolean }
    video: { configured: boolean }
  }
  features: AdminAiFeatureConfig[]
}

/**
 * `PUT /admin/ai/providers/{feature}`: fields of another kind are null; a null `apiKey` / `secretKey` keeps the saved
 * secret, a new one replaces it.
 */
export interface AdminAiFeatureUpdate extends AiProviderFields {
  apiKey: string | null
  secretKey: string | null
}

/**
 * "Test connection": whether a tiny prompt got an answer. `message` is one fixed English sentence (translated by the
 * server-message catalogue); `detail` is the provider's technical summary ("Provider answered with HTTP 401."), only
 * when the provider gave no usable answer, shown as sent.
 */
export interface AdminAiProviderTestResult {
  ok: boolean
  message: string
  detail: string | null
}
