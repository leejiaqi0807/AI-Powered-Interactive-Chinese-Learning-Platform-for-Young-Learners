import { nextTick, type Ref } from 'vue'

import { focusStayedOrDropped } from './focus'

function ownFirst<T extends HTMLElement>(row: HTMLElement, selector: string): T | null {
  return Array.from(row.querySelectorAll<T>(selector)).find((el) => el.closest('[data-row-item]') === row) ?? null
}

const ROW_TEXT_INPUT_SELECTOR =
  'input:not(:disabled):not([type="radio"]):not([type="checkbox"]):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled)'

function firstRowInput(row: HTMLElement): HTMLElement | null {
  return (
    ownFirst<HTMLElement>(row, ROW_TEXT_INPUT_SELECTOR) ??
    ownFirst<HTMLInputElement>(row, 'input:not(:disabled):not([type="hidden"])')
  )
}

/** After an edit, stay in this list. Nested answer rows belong to their own container. */
export function focusAfterRowEdit(
  container: Ref<HTMLElement | null>,
  addButton: Ref<HTMLButtonElement | null>,
  removedIndex?: number,
): void {
  const active = document.activeElement
  if (removedIndex === undefined ? active !== addButton.value : !container.value?.contains(active)) return
  void nextTick(() => {
    if (!focusStayedOrDropped(active)) return
    const rows = container.value?.querySelectorAll<HTMLElement>(':scope > [data-row-item]')
    if (removedIndex === undefined) {
      // Adding at the limit hides or disables the Add button.
      if (addButton.value && !addButton.value.disabled && document.activeElement === addButton.value) return
      const last = rows?.[rows.length - 1]
      if (last) firstRowInput(last)?.focus()
      return
    }
    const row = rows?.[Math.min(removedIndex, rows.length - 1)]
    const target = row && (ownFirst(row, 'button[data-row-remove]:not(:disabled)') ?? firstRowInput(row))
    const focusTarget = target ?? addButton.value
    focusTarget?.focus()
  })
}
