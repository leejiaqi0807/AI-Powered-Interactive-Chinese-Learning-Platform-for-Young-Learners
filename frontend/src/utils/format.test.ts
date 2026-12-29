import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  calendarWeeks,
  clampPercent,
  daysBetween,
  formatClock,
  formatDate,
  formatDateTime,
  formatFileSize,
  formatFullDateTime,
  formatList,
  formatNumber,
  formatOversize,
  formatPercent,
  formatPlanDate,
  formatRelativeTime,
  formatShortDate,
  formatWeekdayDate,
  formatWeekdayLongDate,
  isoDay,
  parseDate,
  ratioPercent,
  shiftDay,
  stepProgress,
} from './format'

describe('format numeric helpers', () => {
  it('clamps percentages before display or progress-bar usage', () => {
    expect(clampPercent(105.4)).toBe(100)
    expect(clampPercent(-8)).toBe(0)
    expect(clampPercent(33.333, { digits: 1 })).toBe(33.3)
    expect(formatPercent(79.6)).toBe('80%')
  })

  it('formats a percentage with the decimals asked for, without trailing zeros', () => {
    expect(formatPercent(100 / 3, { digits: 1 })).toBe('33.3%')
    expect(formatPercent(50, { digits: 1 })).toBe('50%')
    expect(formatPercent(0.04, { digits: 1 })).toBe('0%')
    expect(formatPercent(120, { digits: 1 })).toBe('100%')
  })

  it('computes safe ratio percentages', () => {
    expect(ratioPercent(3, 4)).toBe(75)
    expect(ratioPercent(5, 4)).toBe(100)
    expect(ratioPercent(-1, 4)).toBe(0)
    expect(ratioPercent(4, 0)).toBe(0)
    expect(ratioPercent(1, 3)).toBe(33)
    expect(ratioPercent(1, 3, { digits: 1 })).toBe(33.3)
    expect(ratioPercent(2, 3, { digits: 2 })).toBe(66.67)
  })

  it('counts the current step once its answer is checked', () => {
    expect(stepProgress(0, 4, false)).toBe(0)
    expect(stepProgress(0, 4, true)).toBe(25)
    expect(stepProgress(3, 4, true)).toBe(100)
    expect(stepProgress(1, 3, false)).toBe(33)
    expect(stepProgress(0, 0, true)).toBe(0)
  })

  it('rounds ties up for progress and analytics shares', () => {
    expect(ratioPercent(23, 40)).toBe(58)
    expect(ratioPercent(23, 80, { digits: 1 })).toBe(28.8)
    expect(ratioPercent(41, 160, { digits: 2 })).toBe(25.63)
  })
})

describe('formatList', () => {
  it.each([
    ['en', 'a video, key phrases, all 3 activities and a 5-question quiz'],
    ['ms', 'a video, key phrases, all 3 activities dan a 5-question quiz'],
    ['zh-CN', 'a video、key phrases、all 3 activities和a 5-question quiz'],
  ] as const)('joins what is missing the way %s writes a list', (locale, list) => {
    expect(formatList(['a video', 'key phrases', 'all 3 activities', 'a 5-question quiz'], locale)).toBe(list)
  })

  it('writes one item as it is', () => {
    expect(formatList(['a video'], 'en')).toBe('a video')
  })
})

describe('formatClock', () => {
  it('shows minutes and two-digit seconds, rounding down like a running timer', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(7)).toBe('0:07')
    expect(formatClock(75)).toBe('1:15')
    expect(formatClock(222.9)).toBe('3:42')
    expect(formatClock(3725)).toBe('62:05')
  })
})

describe('formatOversize', () => {
  it('never reads as the limit that the file is over', () => {
    const max = 10 * 1024 * 1024
    expect(formatOversize(11_000_000, max)).toBe('10.5 MB')
    expect(formatOversize(max + 1, max)).toBe('10.1 MB')
    expect(formatOversize(14.2 * 1024 * 1024, max)).toBe('14 MB')
    expect(formatOversize(5 * 1024 * 1024 + 1, 5 * 1024 * 1024)).toBe('5.1 MB')
  })
})

describe('formatFileSize', () => {
  it('picks B, KB, MB or GB, with one decimal below 10 of a unit', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(48_213)).toBe('47 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2 MB')
    expect(formatFileSize(1.44 * 1024 * 1024)).toBe('1.4 MB')
    expect(formatFileSize(14.2 * 1024 * 1024)).toBe('14 MB')
    expect(formatFileSize(3 * 1024 ** 3)).toBe('3 GB')
    expect(formatFileSize(5 * 1024 ** 4)).toBe('5,120 GB')
    expect(formatFileSize(1024 * 1024 - 1)).toBe('1 MB')
    expect(formatFileSize(1024 ** 3 - 1)).toBe('1 GB')
  })

  it('writes the number in the interface language', async () => {
    vi.resetModules()
    const RealNumberFormat = Intl.NumberFormat
    const numberFormatSpy = vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (
      locales?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions,
    ) {
      return new RealNumberFormat(locales, options)
    })
    const fresh = await import('./format')

    document.documentElement.lang = 'zh-CN'
    expect(fresh.formatFileSize(1536)).toBe('1.5 KB')
    expect(numberFormatSpy).toHaveBeenLastCalledWith('zh-CN', { maximumFractionDigits: 1 })

    document.documentElement.lang = 'ms'
    expect(fresh.formatFileSize(1.5 * 1024 * 1024)).toBe('1.5 MB')
    expect(numberFormatSpy).toHaveBeenLastCalledWith('ms-MY', { maximumFractionDigits: 1 })

    expect(fresh.formatFileSize(48_213, 'zh-CN')).toBe('47 KB')
    expect(numberFormatSpy).toHaveBeenLastCalledWith('zh-CN', { maximumFractionDigits: 0 })

    expect(fresh.formatNumber(1234, 'zh-CN')).toBe('1,234')
    expect(numberFormatSpy).toHaveBeenLastCalledWith('zh-CN', undefined)
  })
})

describe('parseDate', () => {
  it('reads a calendar date (yyyy-MM-dd) as local midnight of that day', () => {
    const date = parseDate('2026-05-18')!
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()]).toEqual([
      2026, 4, 18, 0, 0,
    ])
  })

  it('reads timestamps and Date objects, and rejects missing, invalid and impossible dates', () => {
    expect(parseDate('2026-05-20T12:00:00.000Z')?.toISOString()).toBe('2026-05-20T12:00:00.000Z')
    const now = new Date(2026, 0, 2)
    expect(parseDate(now)).toBe(now)
    expect(parseDate(new Date(Number.NaN))).toBeNull()
    expect(parseDate(null)).toBeNull()
    expect(parseDate('')).toBeNull()
    expect(parseDate('not-a-date')).toBeNull()
    expect(parseDate('2026-02-30')).toBeNull()
    expect(parseDate('2026-02-30T12:30:00+08:00')).toBeNull()
    expect(parseDate('2024-02-29T23:30:00-08:00')?.toISOString()).toBe('2024-03-01T07:30:00.000Z')
  })
})

describe('format date helpers', () => {
  const localNoonAsUtc = new Date(2026, 4, 20, 12).toISOString()

  it('returns placeholders for missing or invalid dates', () => {
    expect(formatDate(null)).toBe('--')
    expect(formatDate('')).toBe('--')
    expect(formatDate('not-a-date')).toBe('--')
    expect(formatDateTime('')).toBe('--')
  })

  it('names the year of a time so long ago that its day alone could be taken for a recent one', () => {
    vi.setSystemTime(new Date(2027, 4, 20, 12, 0))
    expect(formatDateTime(new Date(2026, 11, 24, 9, 30))).toBe('24 Dec, 9:30 AM')
    expect(formatDateTime(new Date(2026, 4, 21, 9, 30))).toBe('21 May 2026, 9:30 AM')
  })

  it('formats valid date strings with default and custom options', () => {
    vi.setSystemTime(new Date(2026, 4, 20, 12, 0))
    expect(formatDate(localNoonAsUtc)).toBe('20 May 2026')
    expect(formatDate(localNoonAsUtc, { month: 'long', year: 'numeric' })).toBe('May 2026')
    expect(formatDateTime(localNoonAsUtc)).toBe('20 May, 12:00 PM')
  })

  it('writes English dates in the house style: day before month, no comma inside the date, AM / PM', () => {
    const local = new Date(2026, 4, 18, 15, 5)
    vi.setSystemTime(local)
    expect(formatShortDate(local)).toBe('18 May')
    expect(formatShortDate(new Date(2025, 4, 18))).toBe('18 May 2025')
    expect(formatWeekdayDate(local)).toBe('Mon 18 May')
    expect(formatWeekdayLongDate(local)).toBe('Mon 18 May 2026')
    expect(formatDate(local)).toBe('18 May 2026')
    expect(formatDateTime(local)).toBe('18 May, 3:05 PM')
    expect(formatDateTime(new Date(2026, 4, 18, 9, 30))).toBe('18 May, 9:30 AM')
    expect(formatFullDateTime(local)).toBe('18 May 2026, 3:05 PM')
  })

  it('formats a calendar date (yyyy-MM-dd) as that day in every time zone and rejects impossible dates', () => {
    expect(formatDate('2026-05-18')).toBe('18 May 2026')
    expect(formatWeekdayDate('2026-05-18')).toBe('Mon 18 May')
    expect(formatDate('2026-02-30')).toBe('--')
  })

  it('names the year of a plan’s date only when the day alone could be another year’s', () => {
    expect(formatPlanDate('2026-07-18', '2026-05-18', 'en')).toBe('Sat 18 Jul')
    // The turn of the year is no reason: 2 January is next week.
    expect(formatPlanDate('2027-01-02', '2026-12-24', 'en')).toBe('Sat 2 Jan')
    expect(formatPlanDate('2028-12-22', '2026-12-24', 'en')).toBe('Fri 22 Dec 2028')
    expect(formatPlanDate('2025-05-18', '2026-05-20', 'en')).toBe('Sun 18 May 2025')
  })

  it('uses the active interface locale for dates and numbers', () => {
    document.documentElement.lang = 'zh-CN'
    expect(formatNumber(1234)).toBe('1,234')
    expect(formatDate(localNoonAsUtc)).toBe('2026年5月20日')

    document.documentElement.lang = 'ms'
    expect(formatDate(localNoonAsUtc)).toBe('20 Mei 2026')
  })

  it('uses the locale passed in over the page language', () => {
    document.documentElement.lang = 'en'
    vi.setSystemTime(new Date(2026, 4, 20))
    expect(formatShortDate('2026-05-18', 'zh-CN')).toBe('5月18日')
    expect(formatShortDate('2025-05-18', 'zh-CN')).toBe('2025年5月18日')
    expect(formatDate('2026-05-18', { weekday: 'long' }, 'ms')).toBe('Isnin')
  })
})

describe('formatRelativeTime', () => {
  beforeEach(() => {
    vi.setSystemTime('2026-05-20T12:00:00.000Z')
  })

  it('says how long ago in the largest whole unit up to days', () => {
    expect(formatRelativeTime('2026-05-20T11:59:30.000Z')).toBe('now')
    expect(formatRelativeTime('2026-05-20T11:50:00.000Z')).toBe('10 min ago')
    expect(formatRelativeTime('2026-05-20T09:00:00.000Z')).toBe('3 hr ago')
    expect(formatRelativeTime('2026-05-19T12:00:00.000Z')).toBe('yesterday')
    expect(formatRelativeTime('2026-05-15T12:00:00.000Z')).toBe('5 days ago')
    expect(formatRelativeTime('2026-05-20T14:00:00.000Z')).toBe('in 2 hr')
  })

  it('does not call a message from earlier today yesterday or round a previous evening to two days ago', () => {
    vi.setSystemTime(new Date(2026, 4, 20, 23, 59))
    expect(formatRelativeTime(new Date(2026, 4, 20))).toBe('23 hr ago')
    expect(formatRelativeTime(new Date(2026, 4, 19, 9))).toBe('yesterday')
    expect(formatRelativeTime(new Date(2026, 4, 20, 23, 57, 20))).toBe('1 min ago')
  })

  it('returns a placeholder for a text that is no time', () => {
    expect(formatRelativeTime('soon')).toBe('--')
  })

  it('uses the interface language', () => {
    document.documentElement.lang = 'zh-CN'
    expect(formatRelativeTime('2026-05-19T12:00:00.000Z')).toBe('昨天')
  })
})

describe('calendar days', () => {
  it('writes the local calendar date of a time as yyyy-MM-dd', () => {
    expect(isoDay(new Date(2026, 4, 8, 23, 30))).toBe('2026-05-08')
  })

  it('counts the days between two calendar days', () => {
    expect(daysBetween('2026-05-18', '2026-07-18')).toBe(61)
    expect(daysBetween('2026-05-18', '2026-06-01')).toBe(14)
    expect(daysBetween('2026-05-18', '2026-11-18')).toBe(184)
    expect(daysBetween('2026-07-18', '2026-05-18')).toBe(-61)
  })

  it('keeps the year in the Monday-first calendar grid, even for years below 100', () => {
    const weeks = calendarWeeks(parseDate('0024-02-10')!, isoDay)
    const days = weeks.flat().filter(Boolean)
    expect(days).toHaveLength(29)
    expect(days[0]).toBe('0024-02-01')
    expect(days.at(-1)).toBe('0024-02-29')
  })

  it('moves a calendar day across months', () => {
    expect(shiftDay('2026-07-18', 7)).toBe('2026-07-25')
    expect(shiftDay('2026-05-31', 1)).toBe('2026-06-01')
    expect(shiftDay('0024-02-28', 1)).toBe('0024-02-29')
  })
})
