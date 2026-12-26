import { notifyDataChanged } from '@/composables/dataChanges'
import type { AiReportAttachment, AiStoryGeneratorResponse, PracticeCheck, PracticeCheckType } from '@/types/ai'
import type { AppLanguage } from '@/types/api'
import { formatDateTime } from '@/utils/format'
import { pageScrollBehavior, pageScrollPaddingTop } from '@/utils/pageScroll'

/** Why the AI Helper cannot send a request right now, as the page shows it. */
export type AiBlockedReason = 'unavailable' | 'limit' | null

/** Refresh the open AI page or the view that replaced it while a reply was on its way. */
export function notifyAiUsed(session: number, current: boolean, emit: (event: 'used') => void): void {
  notifyDataChanged('ai', session, { current })
  if (current) emit('used')
}

export function practiceCheckKindKey(kind: PracticeCheckType): 'aiHelper.recording' | 'aiHelper.handwriting' {
  return kind === 'RECORDING' ? 'aiHelper.recording' : 'aiHelper.handwriting'
}

export function formatPracticeCheckMeta(
  check: PracticeCheck,
  t: (key: string, values: { time: string }) => string,
  fileName?: string | null,
): string {
  const checkedOn = t('aiHelper.checkedOn', { time: formatDateTime(check.checkedAt) })
  return [check.lessonTitle, fileName, checkedOn].filter(Boolean).join(' · ')
}

/** What a report is about and how the dialog words it; the student adds the reason and a note. */
export interface AiReportTarget {
  payload: AiReportAttachment
  titleKey: string
  attachedKey: string
}

/** The key words of a story with their meaning in the interface language; Chinese readers get the English one. */
export function storyWords({ vocabularyList }: AiStoryGeneratorResponse, language: AppLanguage) {
  return vocabularyList.map(({ chineseWord, pinyin, englishMeaning, bahasaMelayuMeaning }) => ({
    chinese: chineseWord,
    pinyin,
    meaning: language === 'ms' ? bahasaMelayuMeaning : englishMeaning,
  }))
}

/**
 * Brings a new result (a score, a quiz, a story, the conversation summary) into view when it starts above the screen
 * or low on it. A result already in view is left where it is.
 */
export function revealResult(element: Element | null | undefined): void {
  if (!element || !element.isConnected) return
  const top = element.getBoundingClientRect().top
  if (top >= pageScrollPaddingTop() && top <= window.innerHeight * 0.6) return
  element.scrollIntoView({ block: 'start', behavior: pageScrollBehavior() })
}
