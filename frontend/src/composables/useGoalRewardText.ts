import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { xpLevelMessages } from '@/plugins/xpLevelMessages'
import type { DailyGoalChange } from '@/types/learn'
import { BADGES } from '@/utils/learnBadges'
import { xpLevelTitleKey } from '@/utils/xpLevel'

/**
 * Adds to a "saved" message what a lower daily goal earned at once, when today's XP already meets it: "Daily goal set
 * to 10 XP. You reached today’s goal: +5 XP. New badge: XP Starter".
 */
export function useGoalRewardText() {
  const { t, locale } = useLocalMessages({ badges: learnBadgeMessages, xpLevel: xpLevelMessages }, 'isolated')
  return (saved: string, { bonusXp, newBadges = [], rankUp }: Partial<DailyGoalChange> = {}): string =>
    [
      saved,
      bonusXp ? t('badges.goalBonus', { xp: bonusXp }) : '',
      rankUp ? t('badges.newRank', { rank: rankUp.rank, title: t(xpLevelTitleKey(rankUp.rank)) }) : '',
      ...newBadges.map((badge) => t('badges.newBadge', { badge: t(BADGES[badge].nameKey) })),
    ]
      .filter(Boolean)
      .join(locale.value === 'zh-CN' ? '' : ' ')
}
