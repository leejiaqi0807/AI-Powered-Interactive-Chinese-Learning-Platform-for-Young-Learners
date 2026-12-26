import type { RouteLocationRaw } from 'vue-router'

import type { IconName } from '@/components/common/IconGlyph.vue'
import type { Translate } from '@/plugins/i18n'
import { PRACTICE_TYPES, type PracticeSetSummary, type PracticeType } from '@/types/learn'
import { queryOption } from '@/utils/routeQuery'

interface PracticeActivityMeta {
  readonly slug: string
  readonly icon: IconName
  readonly unitKey: string
}

/** The same slugs identify practice activities in the API and the router. */
export const PRACTICE_ACTIVITIES = {
  FLASHCARDS: { slug: 'flashcards', icon: 'copy', unitKey: 'practice.unitCards' },
  LISTENING: { slug: 'listening', icon: 'listening', unitKey: 'common.questionCount' },
  TRACING: { slug: 'tracing', icon: 'pen', unitKey: 'practice.unitStrokes' },
  DRAG_DROP: { slug: 'drag-drop', icon: 'puzzle', unitKey: 'practice.unitSentences' },
  MATCHING: { slug: 'matching', icon: 'link', unitKey: 'practice.unitPairs' },
  TYPING: { slug: 'typing', icon: 'language', unitKey: 'practice.unitWords' },
} as const satisfies Record<PracticeType, PracticeActivityMeta>

/** "+18 XP", or that it is earned. Only flashcards award XP for a first run with items still to learn. */
export function practiceXpLabel(t: Translate, type: PracticeType, set: PracticeSetSummary): string {
  const claimed = set.done || (type === 'FLASHCARDS' && set.started)
  return claimed ? t('practice.xpClaimed') : t('practice.xpTag', { xp: set.xpReward })
}

/** The Practice page opened on one set (`/student/practice/listening?set=12`). */
export function practiceSetRoute(type: PracticeType, setId: number): RouteLocationRaw {
  return { name: 'student-practice', params: { type: PRACTICE_ACTIVITIES[type].slug }, query: { set: String(setId) } }
}

/** The activity after this one (wrapping round), for "Try …" once a type offers no next set. */
export function nextPracticeType(type: PracticeType): PracticeType {
  const index = PRACTICE_TYPES.indexOf(type)
  return PRACTICE_TYPES[(index + 1) % PRACTICE_TYPES.length]!
}

export function revisionSource(value: unknown) {
  const source = typeof value === 'string' ? value.trim().toUpperCase() : value
  // Null means all. An invalid or repeated source must not start a different review.
  if (source == null || source === '' || source === 'ALL') return null
  return queryOption(source, ['LEARN', 'PRACTICE'] as const)
}

/** The server's limit of one Revision session (MistakeService): a longer list reaches the review over several rounds. */
export const REVISION_SESSION_SIZE = 20
/** XP for a Revision session that clears at least one item, once a day (RewardRules.MISTAKES_REVIEW_XP). */
const REVISION_XP = 10
/** About half a minute per item, as in the weekly Revision reminder (LearnerNotifications.mistakesToReviewDraft). */
const REVISION_ITEMS_PER_MINUTE = 2

/** Size and estimated duration of the next review, and the reward for the first item cleared that day. */
export function revisionSessionInfo(waiting: number): { count: number; minutes: number; xp: number } {
  const count = Math.min(waiting, REVISION_SESSION_SIZE)
  return { count, minutes: Math.ceil(count / REVISION_ITEMS_PER_MINUTE), xp: REVISION_XP }
}
