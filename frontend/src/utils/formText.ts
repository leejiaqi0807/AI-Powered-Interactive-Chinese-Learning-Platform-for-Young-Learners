// Keep tabs and line breaks in messages, as AiInputSanitizer does on the server.
const INVISIBLE_CONTROLS = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cs}]/gu

export function stripInvisibleControls(text: string): string {
  return text.replace(INVISIBLE_CONTROLS, '')
}

/** A glyph selector can qualify a character, but cannot fill a required field by itself. */
export function hasVisibleText(text: string): boolean {
  return /[^\p{Z}\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u.test(text)
}

/** Validate, compare and submit the same visible text. The server also filters reserved chat tokens. */
export function formText(text: string): string {
  return hasVisibleText(text) ? stripInvisibleControls(text).trim() : ''
}

/** Match DtoNormalization.stripName. Keep glyph variants in names, but require something visible. */
export function normalizeDisplayName(text: string): string {
  const name = text
    .replace(/\p{Cf}/gu, '')
    .replaceAll('\t', ' ')
    .trim()
  return hasVisibleText(name) ? name : ''
}
