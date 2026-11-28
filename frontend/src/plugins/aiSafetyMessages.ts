import type { AiResponseReportReason, AiResponseReportStatus } from '@/types/api'

/** Shared wording for the AI disclaimer and the learner report form. */
export const aiSafetyMessages = {
  en: {
    disclaimer: 'AI can make mistakes.',
    responsibleAi: 'Responsible AI guidance ›',
    report: 'Report',
    reported: 'Reported',
    reportOpen: 'Open',
    reportResolved: 'Resolved',
    reportDismissed: 'Dismissed',
    reportLead: 'An admin replies in AI Helper › Ask SparkBot › My reports.',
    reportReason: 'Reason',
    reportNote: 'Note (optional)',
    reportNotePlaceholder: 'What looked wrong?',
    sendReport: 'Send report',
    reportError: 'We couldn’t confirm your report. Send it again to check.',
    reportSent: 'Report sent. An admin replies in AI Helper › Ask SparkBot › My reports.',
    reasonIncorrect: 'Incorrect content',
    reasonUnclear: 'Unclear explanation',
    reasonInappropriate: 'Unsafe or inappropriate',
    reasonScore: 'Score seems wrong',
    reasonMismatch: 'Doesn’t match what I wrote',
    reasonOther: 'Other',
  },
  ms: {
    disclaimer: 'AI boleh membuat kesilapan.',
    responsibleAi: 'Panduan AI Bertanggungjawab ›',
    report: 'Laporkan',
    reported: 'Telah dilaporkan',
    reportOpen: 'Terbuka',
    reportResolved: 'Diselesaikan',
    reportDismissed: 'Ditolak',
    reportLead: 'Pentadbir membalas dalam Pembantu AI › Tanya SparkBot › Laporan saya.',
    reportReason: 'Sebab',
    reportNote: 'Nota (pilihan)',
    reportNotePlaceholder: 'Apa yang kelihatan salah?',
    sendReport: 'Hantar laporan',
    reportError: 'Kami belum dapat mengesahkan laporan anda. Hantar semula untuk menyemak.',
    reportSent: 'Laporan dihantar. Pentadbir membalas dalam Pembantu AI › Tanya SparkBot › Laporan saya.',
    reasonIncorrect: 'Kandungan tidak tepat',
    reasonUnclear: 'Penerangan tidak jelas',
    reasonInappropriate: 'Tidak selamat atau tidak sesuai',
    reasonScore: 'Markah kelihatan salah',
    reasonMismatch: 'Tidak sepadan dengan apa yang saya tulis',
    reasonOther: 'Lain-lain',
  },
  'zh-CN': {
    disclaimer: 'AI 可能会出错。',
    responsibleAi: '负责任 AI 指南 ›',
    report: '举报',
    reported: '已举报',
    reportOpen: '待处理',
    reportResolved: '已解决',
    reportDismissed: '已驳回',
    reportLead: '管理员会在“AI 助手 › 问 SparkBot › 我的举报”中回复。',
    reportReason: '原因',
    reportNote: '备注（选填）',
    reportNotePlaceholder: '哪里有问题？',
    sendReport: '发送举报',
    reportError: '暂时无法确认是否已收到举报。请再次提交以确认。',
    reportSent: '举报已发送。管理员会在“AI 助手 › 问 SparkBot › 我的举报”中回复。',
    reasonIncorrect: '内容不正确',
    reasonUnclear: '解释不清楚',
    reasonInappropriate: '不安全或不恰当',
    reasonScore: '分数似乎不对',
    reasonMismatch: '与我写的内容不符',
    reasonOther: '其他',
  },
} as const

/**
 * The platform's earlier default notice. Settings an admin saved without changing the notice still hold it, so it is
 * the platform default too: it names a teacher, and the platform has none.
 */
const RETIRED_DEFAULT_NOTICE = 'AI responses may contain errors and do not replace your teacher.'

/**
 * Normalizes a stored notice for admin editing: blank values or the retired default wording map to the current
 * English platform default so admins editing upgraded databases do not re-save retired copy.
 */
export function normalizeEditableAiNotice(serverText: string | null | undefined): string {
  const text = serverText?.trim()
  if (!text || text === RETIRED_DEFAULT_NOTICE) return aiSafetyMessages.en.disclaimer
  return text
}

/**
 * The AI notice as a reader sees it (the rule of the Responsible AI page): an admin's own wording as written; the
 * platform default, which the server stores and sends in English (PlatformSettingsService.DEFAULT_AI_DISCLAIMER_TEXT,
 * the same words as `aiSafety.disclaimer` in `en`, or the retired default), or no text at all, as
 * `aiSafety.disclaimer` in the reader's language. `translate` is the page's `t`, with this bundle registered as
 * `aiSafety`.
 */
export function shownAiNotice(serverText: string | null | undefined, translate: (key: string) => string): string {
  const text = normalizeEditableAiNotice(serverText)
  return text === aiSafetyMessages.en.disclaimer ? translate('aiSafety.disclaimer') : text
}

/** Full i18n key (bundle registered as `aiSafety`) for every report reason the backend accepts. */
const AI_REPORT_REASON_KEYS = {
  INCORRECT_CONTENT: 'aiSafety.reasonIncorrect',
  UNCLEAR_EXPLANATION: 'aiSafety.reasonUnclear',
  INAPPROPRIATE_CONTENT: 'aiSafety.reasonInappropriate',
  SCORE_SEEMS_WRONG: 'aiSafety.reasonScore',
  DOES_NOT_MATCH_INPUT: 'aiSafety.reasonMismatch',
  OTHER: 'aiSafety.reasonOther',
} as const satisfies Record<AiResponseReportReason, `aiSafety.${keyof (typeof aiSafetyMessages)['en']}`>

export function reportReasonKey(
  reason: AiResponseReportReason,
): (typeof AI_REPORT_REASON_KEYS)[AiResponseReportReason] {
  return AI_REPORT_REASON_KEYS[reason] ?? AI_REPORT_REASON_KEYS.OTHER
}

/** Full i18n key (bundle registered as `aiSafety`) for every report review status. */
export const AI_REPORT_STATUS_KEYS = {
  PENDING_REVIEW: 'aiSafety.reportOpen',
  RESOLVED: 'aiSafety.reportResolved',
  DISMISSED: 'aiSafety.reportDismissed',
} as const satisfies Record<AiResponseReportStatus, `aiSafety.${keyof (typeof aiSafetyMessages)['en']}`>
