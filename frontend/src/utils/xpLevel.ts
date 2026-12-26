import type { Translate } from '@/plugins/i18n'
import type { XpLevelTitleKey } from '@/plugins/xpLevelMessages'

export function dailyGoalChoices(t: Translate, prefix = 'daily-goal') {
  return [10, 20, 30].map((xp) => ({
    value: xp,
    label: t('common.dailyGoalOption', { xp }),
    testId: `${prefix}-${xp}`,
  }))
}

/** XP ranks (Progress, sidebar): every 100 XP is one rank; the titles grow with the rank ("Rank 3 · Regular"). */
const XP_PER_LEVEL = 100

const LEVEL_TITLE_KEYS = [
  'xpLevel.starter',
  'xpLevel.explorer',
  'xpLevel.regular',
  'xpLevel.committed',
  'xpLevel.champion',
] as const satisfies readonly XpLevelTitleKey[]

interface XpLevel {
  /** 1-based level number. */
  readonly level: number
  /** Full i18n key of the level title (global `xpLevel` messages, plugins/xpLevelMessages.ts). */
  readonly titleKey: XpLevelTitleKey
  /** XP earned inside the current level, 0–99. */
  readonly xpIntoLevel: number
}

/** `level` is 1-based; every level above the last title keeps that title. */
export function xpLevelTitleKey(level: number): XpLevelTitleKey {
  return LEVEL_TITLE_KEYS[Math.min(level, LEVEL_TITLE_KEYS.length) - 1]!
}

export function xpLevelFor(totalXp: number): XpLevel {
  const level = Math.floor(totalXp / XP_PER_LEVEL) + 1
  return { level, titleKey: xpLevelTitleKey(level), xpIntoLevel: totalXp % XP_PER_LEVEL }
}
