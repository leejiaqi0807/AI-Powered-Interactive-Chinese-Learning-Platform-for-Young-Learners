import { describe, expect, it } from 'vitest'

import { xpLevelFor, xpLevelTitleKey } from './xpLevel'

describe('xpLevelFor', () => {
  it('starts at level 1 and moves up every 100 XP', () => {
    expect(xpLevelFor(0)).toEqual({ level: 1, titleKey: 'xpLevel.starter', xpIntoLevel: 0 })
    expect(xpLevelFor(99)).toEqual({ level: 1, titleKey: 'xpLevel.starter', xpIntoLevel: 99 })
    expect(xpLevelFor(100)).toEqual({ level: 2, titleKey: 'xpLevel.explorer', xpIntoLevel: 0 })
    expect(xpLevelFor(250)).toEqual({ level: 3, titleKey: 'xpLevel.regular', xpIntoLevel: 50 })
  })

  it('clamps negative, fractional, and non-finite inputs safely', () => {
    expect(xpLevelFor(-50)).toEqual({ level: 1, titleKey: 'xpLevel.starter', xpIntoLevel: 0 })
    expect(xpLevelFor(199.9)).toEqual({ level: 2, titleKey: 'xpLevel.explorer', xpIntoLevel: 99 })
    expect(xpLevelFor(Number.NaN)).toEqual({ level: 1, titleKey: 'xpLevel.starter', xpIntoLevel: 0 })
    expect(xpLevelFor(Number.POSITIVE_INFINITY)).toEqual({ level: 1, titleKey: 'xpLevel.starter', xpIntoLevel: 0 })
    expect(xpLevelTitleKey(0)).toBe('xpLevel.starter')
    expect(xpLevelTitleKey(-3)).toBe('xpLevel.starter')
    expect(xpLevelTitleKey(Number.NaN)).toBe('xpLevel.starter')
  })

  it('keeps the top title for high levels', () => {
    expect(xpLevelTitleKey(12)).toBe('xpLevel.champion')
  })
})
