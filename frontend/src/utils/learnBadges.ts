import type { IconName } from '@/components/common/IconGlyph.vue'
import type { BadgeKey } from '@/types/learn'

/** How each badge looks and reads: its icon, its name and its earning rule (full keys of the `badges` bundle). */
interface BadgeMeta {
  readonly icon: IconName
  readonly nameKey: string
  readonly ruleKey: string
}

export const BADGES: Readonly<Record<BadgeKey, BadgeMeta>> = {
  FIRST_STEPS: { icon: 'flag', nameKey: 'badges.badgeFirstSteps', ruleKey: 'badges.ruleFirstSteps' },
  STREAK_EXPLORER: { icon: 'streak', nameKey: 'badges.badgeStreakExplorer', ruleKey: 'badges.ruleStreakExplorer' },
  XP_STARTER: { icon: 'flash', nameKey: 'badges.badgeXpStarter', ruleKey: 'badges.ruleXpStarter' },
  QUIZ_STAR: { icon: 'star', nameKey: 'badges.badgeQuizStar', ruleKey: 'badges.ruleQuizStar' },
  LESSON_FINISHER: { icon: 'checklist', nameKey: 'badges.badgeLessonFinisher', ruleKey: 'badges.ruleLessonFinisher' },
  TEN_DAY_STREAK: { icon: 'calendarCheck', nameKey: 'badges.badgeTenDayStreak', ruleKey: 'badges.ruleTenDayStreak' },
  UNIT_CHAMPION: { icon: 'crown', nameKey: 'badges.badgeUnitChampion', ruleKey: 'badges.ruleUnitChampion' },
  XP_300: { icon: 'trophy', nameKey: 'badges.badgeXp300', ruleKey: 'badges.ruleXp300' },
}
