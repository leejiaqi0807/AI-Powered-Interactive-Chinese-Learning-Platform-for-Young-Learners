// Keep tabs and line breaks in messages, as AiInputSanitizer does on the server.
const INVISIBLE_CONTROLS = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cs}]/gu

export function stripInvisibleControls(text: string): string {
  return text.replace(INVISIBLE_CONTROLS, '')
}

/** Validate, compare and submit the same visible text. The server also filters reserved chat tokens. */
export function formText(text: string): string {
  return stripInvisibleControls(text).trim()
}
