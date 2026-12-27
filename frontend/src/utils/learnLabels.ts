import type { ContentStatus } from '@/types/api'
import type { Difficulty, LevelCheckLevel, LevelCheckSkill, PracticeType } from '@/types/learn'

/** Full message keys (of the `adminLearning` bundle) for the Learn module's admin labels. */

export const SKILL_KEYS: Readonly<Record<LevelCheckSkill, string>> = {
  VOCABULARY: 'adminLearning.skillVocabulary',
  LISTENING: 'adminLearning.skillListening',
  CHARACTERS: 'adminLearning.skillCharacters',
  NUMBERS: 'adminLearning.skillNumbers',
  PINYIN: 'adminLearning.skillPinyin',
  GRAMMAR: 'adminLearning.skillGrammar',
  SENTENCES: 'adminLearning.skillSentences',
  IDIOMS: 'adminLearning.skillIdioms',
}

/** HSK numbers used in the admin question list and level selector. */
export const LEVEL_HSK: Readonly<Record<LevelCheckLevel, number>> = {
  BEGINNER_1: 1,
  BEGINNER_2: 2,
  ELEMENTARY: 3,
  INTERMEDIATE: 4,
}

export const DIFFICULTY_KEYS: Readonly<Record<Difficulty, string>> = {
  EASY: 'adminLearning.easy',
  MEDIUM: 'adminLearning.medium',
  HARD: 'adminLearning.hard',
}

/** The status of a unit, a level check question or a practice set. */
export const STATUS_KEYS: Readonly<Record<ContentStatus, string>> = {
  PUBLISHED: 'adminLearning.published',
  DRAFT: 'adminLearning.draft',
  ARCHIVED: 'adminLearning.archived',
}

/** The editor and preview name the same items. Tracing has one field for the whole word. */
export const PRACTICE_ITEM_KEYS = {
  FLASHCARDS: { label: 'adminLearning.itemsCards', add: 'adminLearning.addCard' },
  LISTENING: { label: 'adminLearning.itemsQuestions', add: 'adminLearning.addQuestion' },
  TRACING: { label: 'adminLearning.strokes', add: null },
  DRAG_DROP: { label: 'adminLearning.itemsSentences', add: 'adminLearning.addSentence' },
  MATCHING: { label: 'adminLearning.itemsPairs', add: 'adminLearning.addPair' },
  TYPING: { label: 'adminLearning.itemsWords', add: 'adminLearning.addWord' },
} as const satisfies Record<PracticeType, { label: string; add: string | null }>
