/**
 * Full i18n keys (bundle `opsLabelMessages`, namespace `opsLabels`) for support topics and queue statuses.
 */
import type { SupportStatus, SupportTopic } from '@/types/ops'

export const SUPPORT_TOPIC_KEYS: Readonly<Record<SupportTopic, string>> = {
  ACCOUNT: 'opsLabels.topicAccount',
  CLASSES: 'opsLabels.topicClasses',
  LEARNING: 'opsLabels.topicLearning',
  AI_HELPER: 'opsLabels.topicAiHelper',
  SAFETY: 'opsLabels.topicSafety',
  OTHER: 'opsLabels.topicOther',
}

/** The topics a message can be sent about, in display order (the order of `SUPPORT_TOPIC_KEYS`). */
export const SUPPORT_TOPICS = Object.keys(SUPPORT_TOPIC_KEYS) as readonly SupportTopic[]

/** Support's view of a status (the admin queue tabs). */
export const QUEUE_STATUS_KEYS: Readonly<Record<SupportStatus, string>> = {
  OPEN: 'opsLabels.queueOpen',
  ANSWERED: 'opsLabels.queueAnswered',
  SOLVED: 'opsLabels.queueSolved',
}
