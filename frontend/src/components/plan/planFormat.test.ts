import { describe, expect, it } from 'vitest'

import { useLocalMessages } from '@/composables/useLocalMessages'
import { i18n } from '@/plugins/i18n'
import { planPathBundle } from '@/plugins/planPathMessages'
import { withSetup } from '@/test/helpers'
import { planOptions } from '@/test/planFixtures'
import type { PlanPace, PlanPaceBand } from '@/types/plan'

import { levelSpan, paceDaily, planExpired, studyFormula, unitsWord } from './planFormat'

function planTranslator() {
  const { result } = withSetup(() => useLocalMessages({ plan: planPathBundle }))
  return result.t
}

function band(key: PlanPace): PlanPaceBand {
  return planOptions().paces.find((pace) => pace.key === key)!
}

describe('planExpired', () => {
  it('misses the goal date only with Learn lessons still to do', () => {
    const statuses = ['ON_TRACK', 'BEHIND', 'NO_LESSONS', 'CLASSES_LEFT', 'COMPLETE'] as const
    const expired = (pathFinished: boolean) =>
      statuses.filter((status) => planExpired({ status, pathFinished }, '2026-05-17', '2026-05-18'))
    expect(expired(false)).toEqual(['ON_TRACK', 'BEHIND', 'NO_LESSONS'])
    expect(expired(true)).toEqual([])
    expect(planExpired({ status: 'ON_TRACK', pathFinished: false }, '2026-05-18', '2026-05-18')).toBe(false)
  })
})

describe('studyFormula', () => {
  it('joins the date and the daily time into the hours of Chinese they make', () => {
    const t = planTranslator()
    // The setup's sentence: its date field already shows the date and the days to go (S1.18).
    expect(studyFormula(t, 61, band('HOURS_1_TO_2'), true)).toBe('1–2 hours a day adds up to 61–122 hours of Chinese.')
    expect(studyFormula(t, 61, band('UNDER_30_MIN'), true)).toBe(
      'Under 30 min a day adds up to under 30.5 hours of Chinese.',
    )
    expect(studyFormula(t, 61, band('MINUTES_30_TO_60'))).toBe('61 days × 30–60 min a day = 30.5–61 hours of Chinese')
    expect(studyFormula(t, 184, band('MINUTES_30_TO_60'))).toBe('184 days × 30–60 min a day = 92–184 hours of Chinese')
  })

  it('preserves the selected minutes for a one-day goal and half-hours over longer goals', () => {
    const t = planTranslator()
    expect(studyFormula(t, 1, band('MINUTES_30_TO_60'))).toBe('1 day × 30–60 min a day = 30–60 min of Chinese')
    expect(studyFormula(t, 1, band('UNDER_30_MIN'))).toBe('1 day × under 30 min a day = under 30 min of Chinese')
    expect(studyFormula(t, 3, band('MINUTES_30_TO_60'))).toBe('3 days × 30–60 min a day = 1.5–3 hours of Chinese')
  })

  it('writes the open bands as an upper or a lower bound', () => {
    const t = planTranslator()
    expect(studyFormula(t, 61, band('UNDER_30_MIN'))).toBe('61 days × under 30 min a day = under 30.5 hours of Chinese')
    expect(studyFormula(t, 61, band('HOURS_2_PLUS'))).toBe('61 days × 2+ hours a day = 122+ hours of Chinese')
  })

  it('reads in the interface language', () => {
    i18n.global.locale.value = 'zh-CN'
    const t = planTranslator()
    expect(studyFormula(t, 61, band('HOURS_1_TO_2'), true)).toBe('每天 1–2 小时，累计61–122 小时中文学习。')
    expect(studyFormula(t, 61, band('UNDER_30_MIN'), true)).toBe('每天 30 分钟以内，累计不到 30.5 小时中文学习。')
    expect(studyFormula(t, 61, band('HOURS_1_TO_2'))).toBe('61 天 × 每天 1–2 小时 = 61–122 小时中文学习')
  })
})

describe('plan labels', () => {
  it('names the daily time and a level span by its codes', () => {
    const t = planTranslator()
    expect(paceDaily(t, band('HOURS_1_TO_2'))).toBe('1–2 hours a day')
    expect(levelSpan(t, 'BEGINNER_1', 'BEGINNER_2')).toBe('HSK 1 → HSK 2')
    expect(levelSpan(t, 'BEGINNER_2', 'BEGINNER_2')).toBe('HSK 2')
  })

  it('joins units that follow each other into a range and keeps a gap between them', () => {
    const t = planTranslator()
    expect(unitsWord(t, [], 'en')).toBe('')
    expect(unitsWord(t, [2], 'en')).toBe('Unit 2')
    expect(unitsWord(t, [2, 3, 4], 'en')).toBe('Units 2–4')
    expect(unitsWord(t, [1, 3, 4], 'en')).toBe('Unit 1 and Units 3–4')
  })
})
