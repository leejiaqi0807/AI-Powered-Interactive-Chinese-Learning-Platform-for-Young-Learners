import { truncateText } from './truncateText'

/**
 * Mirrors `PersonalDataRedactor.java` for AI conversations and report attachments.
 */
const EMAIL_PLACEHOLDER = '[EMAIL]'
const PHONE_PLACEHOLDER = '[PHONE]'
const ID_NUMBER_PLACEHOLDER = '[ID_NUMBER]'

// Keep Chinese prose before a Latin mailbox, but include Han names followed by digits, punctuation or @.
const MAILBOX_CHAR = "[\\p{L}\\p{M}\\p{Nd}.．＋＿－!#$%&'*+/=?^_`{|}~-]"
const NON_HAN = `(?:(?!\\p{Script=Han})${MAILBOX_CHAR})`
const MAILBOX =
  `(?<!${NON_HAN})${NON_HAN}+(?:\\p{Script=Han}${MAILBOX_CHAR}{0,63})?` +
  `|(?<!\\p{Script=Han})\\p{Script=Han}+(?!\\p{L})${MAILBOX_CHAR}{0,64}`
const DOMAIN_CHAR = '[\\p{L}\\p{M}\\p{Nd}－-]'
const QUOTED_MAILBOX = /"(?:[^"\\\r\n]|\\[^\r\n]){1,64}"/.source
const DOTTED_DOMAIN =
  `${DOMAIN_CHAR}+(?:[.．]${DOMAIN_CHAR}+){0,63}[.．]` +
  '(?:[xX][nN]--[a-zA-Z0-9-]+|[\\p{Script=Latin}\\p{M}]{2,}|[\\p{L}\\p{M}]{2,})'
const ADDRESS_LITERAL = '\\[(?:[0-9]{1,3}(?:\\.[0-9]{1,3}){3}|[iI][pP][vV]6:[0-9a-fA-F:.]{2,45})\\]'
// A local mail domain is one label. Keep adjoining Chinese prose and avoid matching the start of a dotted domain.
const LOCAL_DOMAIN = `(?:[\\p{Script=Latin}\\p{M}\\p{Nd}－-]{1,63}(?=\\p{Script=Han})|${DOMAIN_CHAR}{1,63}(?!${DOMAIN_CHAR}|[.．]${DOMAIN_CHAR}))`
const EMAIL_PATTERN = new RegExp(
  `(?:${QUOTED_MAILBOX}|${MAILBOX})[@＠]` + `(?:${ADDRESS_LITERAL}|${DOTTED_DOMAIN}|${LOCAL_DOMAIN})`,
  'gu',
)
// Match Unicode decimal digits (\p{Nd}) to mirror Java's Pattern.UNICODE_CHARACTER_CLASS \d (including full-width IME
// digits).
const DIGIT = '\\p{Nd}'
// Keep number groups on the same line, including spaces around a pasted dash.
const SEP = /(?:[\p{Zs}\t]*\p{Pd}[\p{Zs}\t]*|[\p{Zs}\t]+|[.．])/u.source
const NRIC_PATTERN = new RegExp(
  `(?<![${DIGIT}+＋\\p{Pd}])(?:${DIGIT}{6}${SEP}${DIGIT}{2}${SEP}${DIGIT}{4}|${DIGIT}{12})(?![${DIGIT}\\p{Pd}])`,
  'gu',
)
// A dotted final group needs four digits to distinguish a phone number from part of an IPv4 address.
const PHONE_GROUPS = `${SEP}?${DIGIT}{3,4}${SEP}?(?:${DIGIT}{4}|(?<![.．])${DIGIT}{3})`
const INTERNATIONAL =
  `[+＋]${DIGIT}{1,3}${SEP}?(?:[(（][0０][)）]${SEP}?)?` +
  `(?:(?:[(（]${DIGIT}{1,4}[)）]|${DIGIT}{1,4})${PHONE_GROUPS}|${DIGIT}{4}${SEP}?${DIGIT}{4})`
// Learners practise counting: 100000000, or at least three round numbers or years ("100 200 300", "2024 2025 2026").
// Four other digits after the list are the end of a phone number ("60 10 300 4567"). A number matches COUNTED in one way
// only and the list is bounded; matched in a lookahead, it is taken whole or not at all, as Java's possessive one is.
const COUNTED =
  `(?:(?![0０])${DIGIT}(?:[0０]+|(?![0０])${DIGIT}[0０]{2,})` +
  `|(?:[1１][9９]|[2２][0０])(?![0０]{2})${DIGIT}{2})(?!${DIGIT})`
const NUMBERS =
  `(?![0０])${DIGIT}{1,3}[0０]{6,}(?!${DIGIT})` +
  `|(?=(${COUNTED}(?:[\\p{Zs}\\t]+${COUNTED}){2,60}))\\2(?!${SEP}(?!${COUNTED})${DIGIT}{4}(?!${DIGIT}))`
/** Group 1 is a number or a list of them, which stays as it is. */
const PHONE_PATTERN = new RegExp(
  `(?<![A-Za-z${DIGIT}+＋])(?:(${NUMBERS})|(?:` +
    INTERNATIONAL +
    `|(?:[(（]${DIGIT}{2,4}[)）]|${DIGIT}{2,4})${PHONE_GROUPS}` +
    `|[689６８９]${DIGIT}{3}${SEP}${DIGIT}{4}` +
    `)(?:[xX]${DIGIT}{1,6})?(?![A-Za-z${DIGIT}]))`,
  'gu',
)

// As in AiInputSanitizer, keep the line breaks and tabs in plain text.
const INVISIBLE_CONTROLS = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cs}]/gu

/** Compare and submit the visible input. The server still filters reserved tokens. */
export function aiInputText(text: string): string {
  return text.replace(INVISIBLE_CONTROLS, '').trim()
}

/** Replaces recognizable email addresses, NRIC-like ID numbers, and phone numbers with placeholders. */
export function redactPersonalData(text: string): string {
  if (!text) return text
  // Match the plain text used by the server, including addresses and numbers pasted from formatted documents.
  let clean = text.replace(INVISIBLE_CONTROLS, '')
  if (clean.includes('@') || clean.includes('＠')) clean = clean.replace(EMAIL_PATTERN, EMAIL_PLACEHOLDER)
  if (!/\p{Nd}/u.test(clean)) return clean
  return clean
    .replace(NRIC_PATTERN, ID_NUMBER_PLACEHOLDER)
    .replace(PHONE_PATTERN, (match, counted?: string) => (counted === undefined ? PHONE_PLACEHOLDER : match))
}

/** Recognize complete identifiers before applying the transport limit. */
export function redactAndTruncate(text: string, limit: number): string {
  return truncateText(redactPersonalData(text), limit)
}
