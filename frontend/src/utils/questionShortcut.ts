import { onBeforeUnmount, onMounted, type Ref } from 'vue'

import type { AnswerCheck, QuestionView } from '@/types/learn'

/** The key belongs to an input method turning pinyin into characters (incl. Safari/WebKit's keyCode 229). */
export function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.key === 'Process' || event.keyCode === 229
}

export function isPlainKey(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    !isImeComposing(event) &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  )
}

/** Keyboard shortcuts shared by question players. Number keys select a zero-based option and Enter checks or advances. */
export function questionShortcut(event: KeyboardEvent): number | 'enter' | null {
  if (event.repeat || !isPlainKey(event)) return null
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

/** Only the mounted player handles shortcuts. Each player decides which actions consume the key. */
export function useQuestionShortcuts(handle: (shortcut: number | 'enter', event: KeyboardEvent) => void) {
  function onKeydown(event: KeyboardEvent): void {
    const shortcut = questionShortcut(event)
    if (shortcut !== null) handle(shortcut, event)
  }

  onMounted(() => document.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
}

/** Practice requires a confidence choice, so only players with submit can grade on Enter. */
export function useAnswerKeys(player: {
  question: Readonly<Ref<QuestionView | null>>
  answer: Ref<string | null>
  check: Readonly<Ref<AnswerCheck | null>>
  blocked: () => boolean
  ruledOut?: Readonly<Ref<readonly string[]>>
  submit?: (answer: string) => void
  next: () => void
}) {
  useQuestionShortcuts((key, event) => {
    if (player.blocked()) return
    const { question, answer, check, ruledOut, submit, next } = player
    if (key === 'enter') {
      if (check.value) next()
      else if (answer.value !== null && submit) submit(answer.value)
      else return
      event.preventDefault()
      return
    }
    if (check.value || question.value?.answerKind !== 'CHOICE') return
    const option = question.value.options[key]
    if (option && !ruledOut?.value.includes(option.text)) answer.value = option.text
  })
}
