import { truncateText } from './truncateText'

/**
 * Mirrors `PersonalDataRedactor.java` for AI conversations and report attachments.
 */
const EMAIL_PLACEHOLDER = '[EMAIL]'
const PHONE_PLACEHOLDER = '[PHONE]'
const ID_NUMBER_PLACEHOLDER = '[ID_NUMBER]'

// Keep adjoining Chinese prose. A Han run ending at @ can itself be a mailbox.
const MAILBOX_CHAR = "(?:(?!\\p{Script=Han})[\\p{L}\\p{M}\\p{Nd}.．＋＿－!#$%&'*+/=?^_`{|}~-])"
const DOMAIN_CHAR = '[\\p{L}\\p{M}\\p{Nd}－-]'
const QUOTED_MAILBOX = /"(?:[^"\\\r\n]|\\[^\r\n]){1,64}"/.source
const DOTTED_DOMAIN =
  `${DOMAIN_CHAR}+(?:[.．]${DOMAIN_CHAR}+){0,63}[.．]` +
  '(?:[xX][nN]--[a-zA-Z0-9-]+|[\\p{Script=Latin}\\p{M}]{2,}|[\\p{L}\\p{M}]{2,})'
const ADDRESS_LITERAL = '\\[(?:[0-9]{1,3}(?:\\.[0-9]{1,3}){3}|[iI][pP][vV]6:[0-9a-fA-F:.]{2,45})\\]'
// A local mail domain is one label. Keep adjoining Chinese prose and avoid matching the start of a dotted domain.
const LOCAL_DOMAIN = `(?:[\\p{Script=Latin}\\p{M}\\p{Nd}－-]{1,63}(?=\\p{Script=Han})|${DOMAIN_CHAR}{1,63}(?!${DOMAIN_CHAR}|[.．]${DOMAIN_CHAR}))`
const EMAIL_PATTERN = new RegExp(
  `(?:${QUOTED_MAILBOX}|(?<!${MAILBOX_CHAR})${MAILBOX_CHAR}+|(?<!\\p{Script=Han})\\p{Script=Han}+)[@＠]` +
    `(?:${ADDRESS_LITERAL}|${DOTTED_DOMAIN}|${LOCAL_DOMAIN})`,
  'gu',
)
// Match Unicode decimal digits (\p{Nd}) to mirror Java's Pattern.UNICODE_CHARACTER_CLASS \d (including full-width IME digits).
const DIGIT = '\\p{Nd}'
// Keep number groups on the same line, including spaces around a pasted dash.
const SEP = /(?:[\p{Zs}\t]*\p{Pd}[\p{Zs}\t]*|[\p{Zs}\t]+)/u.source
const NRIC_PATTERN = new RegExp(
  `(?<![${DIGIT}+＋\\p{Pd}])(?:${DIGIT}{6}${SEP}${DIGIT}{2}${SEP}${DIGIT}{4}|${DIGIT}{12})(?![${DIGIT}\\p{Pd}])`,
  'gu',
)
const PHONE_PATTERN = new RegExp(
  `(?<![A-Za-z${DIGIT}+＋])(?:` +
    `[+＋]${DIGIT}{1,3}${SEP}?(?:(?:[(（]${DIGIT}{1,4}[)）]|${DIGIT}{1,4})(?:${SEP}?${DIGIT}{3,4}){2}|${DIGIT}{4}${SEP}?${DIGIT}{4})` +
    `|(?:[(（]${DIGIT}{2,4}[)）]|${DIGIT}{2,4})(?:${SEP}?${DIGIT}{3,4}){2}` +
    `)(?![A-Za-z${DIGIT}])`,
  'gu',
)

/** Replaces recognizable email addresses, NRIC-like ID numbers, and phone numbers with placeholders. */
export function redactPersonalData(text: string): string {
  if (!text) return text
  // Match the plain text used by the server, including addresses and numbers pasted from formatted documents.
  let clean = text.replace(/(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cs}]/gu, '')
  if (clean.includes('@') || clean.includes('＠')) clean = clean.replace(EMAIL_PATTERN, EMAIL_PLACEHOLDER)
  if (!/\p{Nd}/u.test(clean)) return clean
  return clean.replace(NRIC_PATTERN, ID_NUMBER_PLACEHOLDER).replace(PHONE_PATTERN, PHONE_PLACEHOLDER)
}

/** Recognize complete identifiers before applying the transport limit. */
export function redactAndTruncate(text: string, limit: number): string {
  return truncateText(redactPersonalData(text), limit)
}
