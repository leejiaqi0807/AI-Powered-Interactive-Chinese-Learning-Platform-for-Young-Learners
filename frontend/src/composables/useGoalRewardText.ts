import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import type { DailyGoalChange } from '@/types/learn'
import { BADGES } from '@/utils/learnBadges'

/**
 * Adds to a "saved" message what a lower daily goal earned at once, when today's XP already meets it: "Daily goal set
 * to 10 XP. You reached today’s goal: +5 XP. New badge: XP Starter".
 */
export function useGoalRewardText() {
  const { t, locale } = useLocalMessages({ badges: learnBadgeMessages }, 'isolated')
  return (saved: string, { bonusXp, newBadges = [] }: Partial<DailyGoalChange> = {}): string =>
    [
      saved,
      bonusXp ? t('badges.goalBonus', { xp: bonusXp }) : '',
      ...newBadges.map((badge) => t('badges.newBadge', { badge: t(BADGES[badge].nameKey) })),
    ]
      .filter(Boolean)
      .join(locale.value === 'zh-CN' ? '' : ' ')
}
