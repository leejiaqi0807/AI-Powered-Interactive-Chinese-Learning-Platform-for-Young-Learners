import type { AppLanguage } from '@/types/api'
import { documentLanguage } from '@/utils/locale'

/** British English: the day comes before the month (UI rules · Dates). */
const DISPLAY_LOCALES: Record<AppLanguage, string> = { en: 'en-GB', ms: 'ms-MY', 'zh-CN': 'zh-CN' }

const numberFormats = new Map<string, Intl.NumberFormat>()
const listFormats = new Map<string, Intl.ListFormat>()
const relativeTimeFormats = new Map<string, Intl.RelativeTimeFormat>()
const dateFormats = new Map<string, (date: Date) => string>()

function cached<T>(cache: Map<string, T>, key: string, create: () => T): T {
  const existing = cache.get(key)
  if (existing) return existing
  const built = create()
  cache.set(key, built)
  return built
}

function getNumberFormat(locale: AppLanguage | undefined, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const displayLocale = getDisplayLocale(locale)
  const key = `${displayLocale}:${JSON.stringify(options)}`
  return cached(numberFormats, key, () => new Intl.NumberFormat(displayLocale, options))
}

/**
 * The Intl locale of an interface language. Without one, the page's language (`<html lang>`, which the language switch sets
 * together with the vue-i18n locale). A `computed` that formats without calling `t` passes the i18n `locale.value`, so
 * it re-runs on a language switch.
 */
function getDisplayLocale(locale: AppLanguage = documentLanguage()): string {
  return DISPLAY_LOCALES[locale]
}

/** Decimal places of a percentage (whole numbers by default). */
interface PercentOptions {
  digits?: number
}

/** 0-100, rounded to `digits` decimals. */
export function clampPercent(value: number, options?: PercentOptions): number {
  return ratioPercent(value, 100, options)
}

/** `numerator` as a percentage of `denominator` (0-100); 0 when there is nothing to divide by. */
export function ratioPercent(numerator: number, denominator: number, { digits = 0 }: PercentOptions = {}): number {
  if (numerator <= 0 || denominator <= 0) return 0
  if (numerator >= denominator) return 100
  // Scaled before the division, so half-way values like 23/40 stay exactly 57.5.
  const factor = 10 ** digits
  return Math.round((numerator * 100 * factor) / denominator) / factor
}

/** Progress through `total` steps on step `index` (0-based); the current step counts once its answer is checked. */
export function stepProgress(index: number, total: number, checked: boolean): number {
  return ratioPercent(index + (checked ? 1 : 0), total)
}

/** "80%", or "33.3%" with `digits: 1` (Intl, so the sign follows the interface language). */
export function formatPercent(value: number, options: PercentOptions = {}, locale?: AppLanguage): string {
  const digits = options.digits ?? 0
  return getNumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(
    clampPercent(value, options) / 100,
  )
}

export function formatNumber(value: number, locale?: AppLanguage): string {
  return getNumberFormat(locale).format(value)
}

/** The visible badge label; accessible text can still give the exact count. */
export function formatBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count)
}

/** Joins items with the conjunction ("and"), or the disjunction ("or"), and punctuation of the interface language. */
export function formatList(
  items: readonly string[],
  locale: AppLanguage,
  type: 'conjunction' | 'disjunction' = 'conjunction',
): string {
  const displayLocale = getDisplayLocale(locale)
  const formatter = cached(
    listFormats,
    `${displayLocale}|${type}`,
    () => new Intl.ListFormat(displayLocale, { style: 'long', type }),
  )
  return formatter.format(items)
}

/** "3:42" for 222 seconds (whole seconds, rounded down like a running timer). */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.floor(totalSeconds)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** "512 B", "210 KB", "1.4 MB": a file size for a person, in the interface language. */
export function formatFileSize(bytes: number, locale?: AppLanguage, roundUp = false): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  // Promote values >= 1024 and those just below (e.g. 1023.999 KB) that would otherwise round up to "1,024 KB".
  while (unit < units.length - 1 && Math.round(value) >= 1024) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 || (value >= 10 && !roundUp) ? 0 : 1
  const rounding = roundUp ? ({ roundingMode: 'ceil' } as const) : undefined
  return `${getNumberFormat(locale, { maximumFractionDigits: digits, ...rounding }).format(value)} ${units[unit]}`
}

/** The size of a file over the limit, never the limit itself: "10.5 MB", not "10 MB", when the limit is 10 MB. */
export function formatOversize(bytes: number, limit: number, locale?: AppLanguage): string {
  const size = formatFileSize(bytes, locale)
  return size === formatFileSize(limit, locale) ? formatFileSize(bytes, locale, true) : size
}

// Dates and times

const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?=$|T)/i

/** The multi-argument Date constructor would treat years 00–99 as 1900–1999. */
function localDay(year: number, month: number, day: number): Date {
  const date = new Date(0)
  date.setHours(0, 0, 0, 0)
  date.setFullYear(year, month, day)
  return date
}

/**
 * The Date of an API value, or null when it is missing or invalid. A calendar date (a backend LocalDate such as the
 * last learning day, `yyyy-MM-dd`) is local midnight: `new Date('yyyy-MM-dd')` means UTC midnight and would show the
 * previous day in time zones west of UTC.
 */
export function parseDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value

  const prefix = ISO_DATE_PREFIX.exec(value)
  if (prefix) {
    const month = Number(prefix[2]) - 1
    const day = Number(prefix[3])
    const local = localDay(Number(prefix[1]), month, day)
    // Check before applying an offset, which may legitimately change the displayed day.
    if (local.getMonth() !== month || local.getDate() !== day) return null
    if (prefix[0] === value) return local
  }

  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

type DateValue = string | Date | null | undefined

/** What a date can show here. A time is always the hour with its minutes, after a day. */
type DateParts = Pick<Intl.DateTimeFormatOptions, 'weekday' | 'day' | 'month' | 'year' | 'hour' | 'minute'>

const LONG_DATE: DateParts = { month: 'short', day: 'numeric', year: 'numeric' }
const SHORT_DATE: DateParts = { month: 'short', day: 'numeric' }
const TIME: DateParts = { hour: 'numeric', minute: '2-digit' }
const WEEKDAY_DATE: DateParts = { weekday: 'short', ...SHORT_DATE }
const WEEKDAY_LONG_DATE: DateParts = { weekday: 'short', ...LONG_DATE }
const DATE_TIME: DateParts = { ...SHORT_DATE, ...TIME }
const FULL_DATE_TIME: DateParts = { ...LONG_DATE, ...TIME }

const ENGLISH_DATE_PARTS = ['weekday', 'day', 'month', 'year'] as const

/**
 * The house style of English dates (UI rules · Dates): "Mon 18 May 2026", "18 May, 3:30 PM". Intl has no English
 * locale that writes exactly this (en-GB puts a comma after the weekday and uses a 24-hour clock, en-MY a lower-case
 * "pm"), so the parts are assembled here: day before month, no comma inside the date, a 12-hour clock with AM / PM.
 */
function formatEnglishDate(date: Date, formatter: Intl.DateTimeFormat, hasTime: boolean): string {
  const parts = formatter.formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value
  const datePart = ENGLISH_DATE_PARTS.map(part).filter(Boolean).join(' ')
  return hasTime ? `${datePart}, ${part('hour')}:${part('minute')} ${part('dayPeriod')?.toUpperCase()}` : datePart
}

/** Creates a formatter for several dates that share the same shape and interface language. */
export function createDateFormatter(options: DateParts, locale?: AppLanguage): (date: Date) => string {
  const displayLocale = getDisplayLocale(locale)
  const key = `${displayLocale}:${JSON.stringify(options)}`
  return cached(dateFormats, key, () => {
    if (displayLocale !== DISPLAY_LOCALES.en) {
      const formatter = new Intl.DateTimeFormat(displayLocale, options)
      return (date) => formatter.format(date)
    }
    const formatter = new Intl.DateTimeFormat(displayLocale, { ...options, hour12: true })
    return (date) => formatEnglishDate(date, formatter, options.hour !== undefined)
  })
}

/** Short and accessible column labels for the app's Monday-first calendars. January 1, 2024 was a Monday. */
export function calendarWeekdays(locale: AppLanguage): { short: string; long: string }[] {
  const shortDay = createDateFormatter({ weekday: 'narrow' }, locale)
  const longDay = createDateFormatter({ weekday: 'long' }, locale)
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(2024, 0, 1 + index)
    return { short: shortDay(date), long: longDay(date) }
  })
}

/** A Monday-first month grid for the month containing `monthDate`. Cells outside the month are empty. */
export function calendarWeeks<T>(monthDate: Date, cell: (date: Date, day: number) => T): (T | null)[][] {
  const year = monthDate.getFullYear()
  const month = monthDate.getMonth()
  const firstOfMonth = localDay(year, month, 1)
  const days = localDay(year, month + 1, 0).getDate()
  const leading = (firstOfMonth.getDay() + 6) % 7
  return Array.from({ length: Math.ceil((leading + days) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = week * 7 + weekday - leading + 1
      return day >= 1 && day <= days ? cell(localDay(year, month, day), day) : null
    }),
  )
}

/**
 * A date in the interface language ("18 May 2026" by default), or "--" when there is none. The presets below cover
 * the shapes the pages repeat; `locale` is the i18n locale of a `computed` that must follow a language switch.
 */
export function formatDate(value: DateValue, options: DateParts = LONG_DATE, locale?: AppLanguage): string {
  const date = parseDate(value)
  if (!date) return '--'

  return createDateFormatter(options, locale)(date)
}

/** From this many days on, a date without its year could be taken for the same day of another year. */
const NAME_YEAR_FROM_DAYS = 300

function isFar(date: Date): boolean {
  return Math.abs(date.getTime() - Date.now()) >= NAME_YEAR_FROM_DAYS * DAY_MS
}

/** "18 May", or "18 May 2024" when it is far away. */
export function formatShortDate(value: string | Date, locale?: AppLanguage): string {
  const date = parseDate(value)
  return formatDate(date, date && isFar(date) ? LONG_DATE : SHORT_DATE, locale)
}

/** "Mon 18 May" */
export function formatWeekdayDate(value: string | Date, locale?: AppLanguage): string {
  return formatDate(value, WEEKDAY_DATE, locale)
}

/** "Mon 18 May 2026" */
export function formatWeekdayLongDate(value: string | Date, locale?: AppLanguage): string {
  return formatDate(value, WEEKDAY_LONG_DATE, locale)
}

/** A date of a plan as seen on `today`: "Mon 18 May", or "Mon 18 May 2028" when it is far away. */
export function formatPlanDate(value: string, today: string, locale: AppLanguage): string {
  const far = Math.abs(daysBetween(today, value)) >= NAME_YEAR_FROM_DAYS
  return far ? formatWeekdayLongDate(value, locale) : formatWeekdayDate(value, locale)
}

/** "18 May, 3:05 PM", or "18 May 2024, 3:05 PM" when it is far away. */
export function formatDateTime(value: string | Date, locale?: AppLanguage): string {
  const date = parseDate(value)
  return date && isFar(date) ? formatFullDateTime(date, locale) : formatDate(date, DATE_TIME, locale)
}

/** "18 May 2026, 3:05 PM" */
export function formatFullDateTime(value: string | Date, locale?: AppLanguage): string {
  return formatDate(value, FULL_DATE_TIME, locale)
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * "10 min ago", "2 hr ago", "yesterday" in the interface language (Intl.RelativeTimeFormat), or "--" for a text that is
 * no time; after a week the caller usually shows the date instead.
 */
export function formatRelativeTime(value: string | Date): string {
  const date = parseDate(value)
  if (!date) return '--'
  const now = new Date()
  const elapsed = date.getTime() - now.getTime()
  const displayLocale = getDisplayLocale()
  const format = cached(
    relativeTimeFormats,
    displayLocale,
    () => new Intl.RelativeTimeFormat(displayLocale, { numeric: 'auto', style: 'short' }),
  )
  const minutes = Math.trunc(elapsed / MINUTE_MS)
  if (!minutes) return format.format(0, 'second')
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute')
  const hours = Math.trunc(elapsed / HOUR_MS)
  if (Math.abs(hours) < 24) return format.format(hours, 'hour')
  // “Yesterday” refers to the calendar day, even after a long evening or a clock change.
  const days = daysBetween(isoDay(now), isoDay(date))
  return days ? format.format(days, 'day') : format.format(hours, 'hour')
}

/** The local calendar date as yyyy-MM-dd. */
export function isoDay(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** The calendar day `days` after (or before) a yyyy-MM-dd day. */
export function shiftDay(day: string, days: number): string {
  const date = parseDate(day)
  if (!date) return day
  date.setDate(date.getDate() + days)
  return isoDay(date)
}

/** Whole days from one yyyy-MM-dd day to another; negative when `to` comes first. */
export function daysBetween(from: string, to: string): number {
  const start = parseDate(from)
  const end = parseDate(to)
  if (!start || !end) return 0
  // Rounded: a daylight-saving change makes one day 23 or 25 hours long.
  return Math.round((end.getTime() - start.getTime()) / DAY_MS)
}
