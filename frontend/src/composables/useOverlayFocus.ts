import { nextTick, onBeforeUnmount, onMounted, readonly, ref, watch, type Ref } from 'vue'

import { isImeComposing } from '@/utils/questionShortcut'

const FOCUSABLE_SELECTOR =
  'a[href],button,input,select,textarea,audio[controls],video[controls],details>summary:first-of-type,[contenteditable]:not([contenteditable="false"]),[tabindex]'

const SCROLL_LOCK_CLASS = 'has-overlay-open'

/** Open overlays, innermost last: only the innermost one answers Escape and Tab. */
const openOverlays: OverlayEntry[] = []
const overlayOpenState = ref(false)
/** True whenever at least one modal overlay is open, so teleported siblings (e.g. toasts) become inert. */
export const hasOpenOverlay = readonly(overlayOpenState)
let lockedApp: HTMLElement | null = null

interface OverlayFocusOptions {
  /** True while the overlay is open. */
  readonly active: Ref<boolean>
  readonly container: Ref<HTMLElement | null>
  readonly onClose: () => void
}

interface OverlayEntry extends OverlayFocusOptions {
  returnTarget: HTMLElement | null
}

/** The app and any underlying teleported dialog leave the tab order and accessibility tree together. */
function updateModalLayers(): void {
  const top = openOverlays.at(-1)
  overlayOpenState.value = Boolean(top)
  for (const overlay of openOverlays) overlay.container.value?.toggleAttribute('inert', overlay !== top)
  document.documentElement.classList.toggle(SCROLL_LOCK_CLASS, Boolean(top))
  if (!top) {
    document.removeEventListener('keydown', handleKeydown)
    lockedApp?.removeAttribute('inert')
    lockedApp = null
    return
  }
  const app = document.getElementById('app')
  if (app && !app.contains(top.container.value)) {
    if (!app.hasAttribute('inert')) {
      app.setAttribute('inert', '')
      lockedApp = app
    }
  } else if (lockedApp) {
    // A nested non-teleported overlay sits inside #app; release inert on #app so it stays interactive.
    lockedApp.removeAttribute('inert')
    lockedApp = null
  }
}

function isHiddenByStyle(node: HTMLElement): boolean {
  if (node.closest('[hidden]')) return true
  if (getComputedStyle(node).visibility === 'hidden') return true
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    if (getComputedStyle(current).display === 'none') return true
  }
  return false
}

function focusables(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  // A missing layout box already covers display:none on any ancestor.
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.matches(':disabled') &&
      !node.closest('[inert], [hidden]') &&
      node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility === 'visible',
  )
  // Only the selected radio in each named group is a Tab stop. Names are scoped to the owning form.
  const selected = new Map<HTMLFormElement | null, Set<string>>()
  for (const node of nodes) {
    if (!(node instanceof HTMLInputElement) || node.type !== 'radio' || !node.checked || !node.name) continue
    const names = selected.get(node.form) ?? new Set<string>()
    names.add(node.name)
    selected.set(node.form, names)
  }
  if (!selected.size) return nodes
  return nodes.filter(
    (node) =>
      !(
        node instanceof HTMLInputElement &&
        node.type === 'radio' &&
        !node.checked &&
        selected.get(node.form)?.has(node.name)
      ),
  )
}

function handleKeydown(event: KeyboardEvent): void {
  const top = openOverlays.at(-1)
  if (!top || event.defaultPrevented) return
  if (event.key === 'Escape') {
    if (isImeComposing(event)) return
    event.preventDefault()
    top.onClose()
    return
  }
  if (event.key !== 'Tab') return

  const container = top.container.value
  const items = focusables(container)
  const first = items[0]
  const last = items.at(-1)
  const active = document.activeElement
  const boundary = event.shiftKey ? first : last
  if (active instanceof HTMLElement && items.includes(active) && active !== boundary) return

  event.preventDefault()
  const target = (event.shiftKey ? last : first) ?? container
  target?.focus()
}

/**
 * Keyboard and focus behaviour of the modal dialogs and drawers (AppOverlay): Escape closes, focus moves into the
 * overlay on open (to its `[data-autofocus]` element, else the first focusable one), Tab stays inside it, the page
 * behind does not scroll, and focus returns to the element that opened it on close. Overlays opened on top of each
 * other close one at a time.
 */
export function useOverlayFocus(config: OverlayFocusOptions): void {
  const options: OverlayEntry = { ...config, returnTarget: null }
  let openVersion = 0

  async function open(): Promise<void> {
    if (openOverlays.includes(options)) return
    const version = ++openVersion
    options.returnTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null
    openOverlays.push(options)
    if (openOverlays.length === 1) document.addEventListener('keydown', handleKeydown)
    await nextTick()
    if (version !== openVersion || openOverlays.at(-1) !== options) return
    updateModalLayers()
    const items = focusables(options.container.value)
    const autofocus = items.find((node) => node.hasAttribute('data-autofocus'))
    ;(autofocus ?? items[0] ?? options.container.value)?.focus()
  }

  function release(): void {
    openVersion += 1
    options.container.value?.removeAttribute('inert')
    const index = openOverlays.indexOf(options)
    if (index === -1) return
    const { returnTarget } = options
    options.returnTarget = null
    openOverlays.splice(index, 1)
    updateModalLayers()
    const above = openOverlays[index]
    if (above) {
      // When a drawer closes first, its confirmation still needs a way back to the opener.
      above.returnTarget = returnTarget
    } else {
      const parent = openOverlays.at(-1)?.container.value
      const canReturn =
        returnTarget !== null &&
        returnTarget.isConnected &&
        !returnTarget.closest('[inert], :disabled') &&
        !isHiddenByStyle(returnTarget) &&
        returnTarget !== document.body
      const target =
        canReturn && (!parent || parent.contains(returnTarget))
          ? returnTarget
          : (parent ?? document.getElementById('main-content'))
      target?.focus({ preventScroll: true })
    }
  }

  watch(options.active, (isActive) => (isActive ? void open() : release()))
  // An overlay shown with v-if is already open when it mounts.
  onMounted(() => {
    if (options.active.value) void open()
  })
  onBeforeUnmount(release)
}
