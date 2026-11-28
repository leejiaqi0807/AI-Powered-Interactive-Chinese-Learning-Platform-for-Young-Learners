/** Matches TextUtils.normalizeAnswerText on the server. Pinyin tones and punctuation stay significant. */
export function normalizeAnswerText(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .normalize('NFKC')
    .replace(/\s+/gu, '')
    .toLowerCase()
}
