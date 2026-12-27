import { hasVisibleText } from './formText'
import { ANSWER_REPEATED_MESSAGE, ANSWER_TEXT_REQUIRED_MESSAGE } from './serverMessageRows/learn'

const invisibleControls = /[\p{Cc}\p{Cf}]/gu

/** Shared limits for the level check, listening practice and lesson quiz editors. */
export const MIN_ANSWERS = 2
export const MAX_ANSWERS = 6

/** Match DtoNormalization.stripAnswer without changing word boundaries, width or tone marks. */
export function quizAnswerText(value: string): string {
  return hasVisibleText(value) ? value.replace(invisibleControls, '').trim() : ''
}

/** Choice labels keep their case, width, spacing and tones, as in TextUtils.optionLabelKey. */
function optionLabelKey(value: string): string {
  return quizAnswerText(value).normalize('NFC')
}

/** A lesson may have spare rows. Keep original indices so the error points to the right input. */
export function optionLabelProblem(options: readonly { text: string }[], skipBlank = false) {
  const labels = options.map(({ text }) => (skipBlank && !text.trim() ? null : optionLabelKey(text)))
  return labelProblem(labels)
}

/** Keep numeric separators in 3.5, 8:30 and 1/2. A hyphen after a letter (room-5) is not a minus sign. */
const ignoredPunctuation = /(?!(?<=\p{Nd})[.:/]\p{Nd}|(?<!\p{L})-\p{Nd})\p{P}/gu

/** Match LearnAnswers.normalize when grading Learn and Practice answers. */
export function learnAnswerKey(value: string): string {
  const key = normalizeAnswerText(value).replace(ignoredPunctuation, '')
  return hasVisibleText(key) ? key : ''
}

/** Count the letters accepted by Pinyin.typed, including the textbook forms of a and g. */
export function pinyinLetterCount(value: string): number {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-zɑɡ]/g, '').length
}

export function practiceTiles(text: string | null): string[] {
  // eslint-disable-next-line no-control-regex -- Match TextUtils.splitSpaces, including Java's four extra separators.
  return (text ?? '').split(/[\s\u001c-\u001f\u0085]+/u).filter(hasVisibleText)
}

/** Keep the first spelling of each distinct choice, as PracticeCatalog.distinctTiles does. */
export function typingDistractors(text: string | null): Map<string, string> {
  const tiles = new Map<string, string>()
  for (const word of practiceTiles(text)) {
    const key = learnAnswerKey(word)
    if (key && !tiles.has(key)) tiles.set(key, word)
  }
  return tiles
}

export function practiceChoiceProblem(options: readonly { text: string }[]) {
  return labelProblem(options.map(({ text }) => learnAnswerKey(text)))
}

function labelProblem(labels: readonly (string | null)[]) {
  const empty = labels.indexOf('')
  if (empty !== -1) return { index: empty, message: ANSWER_TEXT_REQUIRED_MESSAGE }
  const repeated = labels.findIndex((label, index) => label !== null && labels.indexOf(label) < index)
  return repeated === -1 ? null : { index: repeated, message: ANSWER_REPEATED_MESSAGE }
}

/** Matches TextUtils.normalizeAnswerText on the server. Pinyin tones and punctuation stay significant. */
export function normalizeAnswerText(value: string): string {
  return quizAnswerText(value).normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
}
