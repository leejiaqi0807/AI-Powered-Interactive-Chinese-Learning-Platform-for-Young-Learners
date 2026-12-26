/** An unmodified primary-button click: the only one a link follows in this tab. Others open a new tab or window. */
export function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/** The press marked text to copy, so it is no click on the row or card around that text. */
export function hasMarkedText(): boolean {
  return Boolean(window.getSelection()?.toString())
}
