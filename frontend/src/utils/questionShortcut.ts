/** The key belongs to an input method turning pinyin into characters (incl. Safari/WebKit's keyCode 229). */
export function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.key === 'Process' || event.keyCode === 229
}

/** Keyboard shortcuts shared by question players. Number keys select a zero-based option and Enter checks or advances. */
export function questionShortcut(event: KeyboardEvent): number | 'enter' | null {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null
  }
  const shortcut: number | 'enter' | null =
    event.key === 'Enter' ? 'enter' : /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : null
  if (shortcut === null) return null
  const target = event.target instanceof Element ? event.target : null
  const doc = target?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
  if (doc?.querySelector('[aria-modal="true"], dialog[open]')) return null
  if (
    target?.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog, [role="dialog"], [role="alertdialog"], [role="listbox"], [role="combobox"], [role="menu"]',
    )
  ) {
    return null
  }
  if (shortcut === 'enter') {
    const control = target?.closest(
      'button, a, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="switch"]',
    )
    return control && !control.matches('.option-row[aria-pressed="true"], .option-row[aria-checked="true"]')
      ? null
      : 'enter'
  }
  return shortcut
}
