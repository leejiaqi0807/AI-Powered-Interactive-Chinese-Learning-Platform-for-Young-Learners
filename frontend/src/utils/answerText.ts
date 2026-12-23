const invisibleControls = /[\p{Cc}\p{Cf}]/gu

/** Shared limits for the level check and listening practice editors. */
export const MIN_ANSWERS = 2
export const MAX_ANSWERS = 6

/** Choice labels keep their case, width, spacing and tones, as in TextUtils.optionLabelKey. */
function optionLabelKey(value: string): string {
  return value.replace(invisibleControls, '').trim().normalize('NFC')
}

/** A lesson may have spare rows. Keep original indices so the error points to the right input. */
export function optionLabelProblem(options: readonly { text: string }[], skipBlank = false) {
  const labels = options.map(({ text }) => (skipBlank && !text.trim() ? null : optionLabelKey(text)))
  return labelProblem(labels)
}

/** As LearnAnswers.PUNCTUATION on the server: "3.5", "8:30" and "-5" keep the mark that tells them from "35", "830", "5". */
const punctuation = /(?!(?<=\p{Nd})[.:/]\p{Nd}|(?<!\p{L})-\p{Nd})\p{P}/gu

/** LearnAnswers.normalize also ignores punctuation in Learn and Practice. */
export function learnAnswerKey(value: string): string {
  return normalizeAnswerText(value).replace(punctuation, '')
}

export function practiceChoiceProblem(options: readonly { text: string }[]) {
  return labelProblem(options.map(({ text }) => learnAnswerKey(text)))
}

function labelProblem(labels: readonly (string | null)[]) {
  const empty = labels.indexOf('')
  if (empty !== -1) return { index: empty, message: 'Every answer needs text.' }
  const repeated = labels.findIndex((label, index) => label !== null && labels.indexOf(label) < index)
  return repeated === -1 ? null : { index: repeated, message: 'The answers of a question must all be different.' }
}

/** Matches TextUtils.normalizeAnswerText on the server. Pinyin tones and punctuation stay significant. */
export function normalizeAnswerText(value: string): string {
  return value.replace(invisibleControls, '').normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
}
