/**
 * Localiser for in-app notification titles and messages (stored in English by the backend).
 *
 * Kept separate from `serverMessages.ts` so Vite code-splits the notification rows and regex template matcher into the
 * Notifications page chunk instead of the main application bundle.
 */
import type { AppLanguage } from '@/types/api'

import { NOTIFICATION_MESSAGES } from './serverMessageRows/notifications'
import type { MessageRow } from './serverMessageRows/types'
import { collapseWhitespace, messageKey } from './serverMessages'

type TranslatedLocale = Exclude<AppLanguage, 'en'>
type MessageLocalizer = (message: string, locale: AppLanguage) => string

/** A placeholder of a template row: `{title}`. */
const PLACEHOLDER = /\{[A-Za-z][A-Za-z0-9]*\}/g

/** The placeholders of a row's text in order ("{name} joined {class}." has name, class); none in a fixed message. */
export function placeholderNames(text: string): string[] {
  return Array.from(text.matchAll(PLACEHOLDER), (match) => match[0].slice(1, -1))
}

/** Fixed text of a template as a pattern: any run of spaces matches any other (case is ignored by the `i` flag). */
function textPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
}

type Template = {
  pattern: RegExp
  /** The braced placeholder of each capture group, in the order of the English text. */
  names: string[]
  translations: Readonly<Record<TranslatedLocale, string>>
  /** Characters of fixed text: of two templates that fit one message, the one with more wins. */
  fixedLength: number
}

/**
 * The English text of a template row as an anchored pattern. A value is any text, as short as the rest of the message
 * allows, so it never takes in the fixed words after it. After fixed text at the end a full stop is optional, as for a
 * fixed message; after a value at the end it belongs to the value.
 */
function compileTemplate([en, ms, zh]: MessageRow): Template | null {
  const english = collapseWhitespace(en)
  const names: string[] = []
  let fixedLength = english.length
  let source = ''
  let end = 0
  for (const match of english.matchAll(PLACEHOLDER)) {
    names.push(match[0])
    fixedLength -= match[0].length
    source += textPattern(english.slice(end, match.index)) + '([\\s\\S]+?)'
    end = match.index + match[0].length
  }
  if (!names.length) return null
  const tail = english.slice(end)
  if (tail) source += textPattern(tail.replace(/\.$/, '')) + '\\.?'
  return {
    pattern: new RegExp(`^${source}$`, 'i'),
    names,
    translations: { ms, 'zh-CN': zh },
    fixedLength,
  }
}

/** Lazy fixed + template matcher; exported so matching rules can be unit-tested on custom rows. */
export function createNotificationMessageLocalizer(rows: readonly MessageRow[]): MessageLocalizer {
  let compiled: {
    fixed: Map<string, Readonly<Record<TranslatedLocale, string>>>
    templates: Template[]
  } | null = null

  function ensureCompiled() {
    if (compiled) return compiled
    const fixed = new Map<string, Readonly<Record<TranslatedLocale, string>>>()
    const templates: Template[] = []
    for (const row of rows) {
      const template = compileTemplate(row)
      if (template) templates.push(template)
      else fixed.set(messageKey(row[0]), { ms: row[1], 'zh-CN': row[2] })
    }
    // A stable sort: of two templates with as much fixed text, the earlier row wins.
    templates.sort((a, b) => b.fixedLength - a.fixedLength)
    compiled = { fixed, templates }
    return compiled
  }

  return (message, locale) => {
    if (locale === 'en') return message
    const { fixed, templates } = ensureCompiled()
    const row = fixed.get(messageKey(message))
    if (row) return row[locale]
    const trimmed = message.trim()
    for (const template of templates) {
      const match = template.pattern.exec(trimmed)
      if (!match || match.slice(1).some((value) => !value.trim())) continue
      const values = new Map(template.names.map((name, index) => [name, match[index + 1]]))
      return template.translations[locale].replace(PLACEHOLDER, (slot) => values.get(slot) ?? '')
    }
    return message
  }
}

const translate = createNotificationMessageLocalizer(NOTIFICATION_MESSAGES)

/** Older reminders store their original English copy. Update those two formats before choosing the display language. */
export const localizeNotificationMessage: MessageLocalizer = (message, locale) => {
  if (message === 'Mistakes to review') return translate('Revision reminder', locale)
  const current = message.replace(
    /^You have (\d+) mistakes saved\. Fixing them takes about (\d+) minutes\.$/,
    'You have $1 items to review. Allow about $2 minutes.',
  )
  return translate(current, locale)
}
