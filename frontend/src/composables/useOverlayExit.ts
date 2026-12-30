import { onBeforeUnmount, watch, type Ref } from 'vue'

import { reducedMotionQuery } from '@/utils/pageScroll'

const EXIT_MS = 140
const EXIT_EASING = 'cubic-bezier(0.4, 0, 1, 1)'
const FIELD_SELECTOR = 'input:not([type="file"]), textarea, select'
const PASSWORD_SELECTOR =
  'input[type="password"], input[autocomplete~="current-password"], input[autocomplete~="new-password"]'
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

/**
 * Fades a dialog or drawer out as it closes. Most overlays are shown with `v-if`, so the component is gone at once and a
 * leave transition of its own never runs: a lifeless copy of what was on screen fades instead. The page behind is usable
 * immediately, the copy takes no clicks, focus or screen-reader attention, and nothing waits for it.
 */
export function useOverlayExit(shown: Ref<boolean>, overlay: Ref<HTMLElement | null>): void {
  function leave(): void {
    const element = overlay.value
    if (!element?.isConnected || reducedMotionQuery().matches) return

    const copy = element.cloneNode(true) as HTMLElement
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      for (const name of ['id', 'name', 'data-testid', 'role', 'aria-modal']) node.removeAttribute(name)
    }
    copy.setAttribute('aria-hidden', 'true')
    copy.inert = true
    copy.classList.add('is-leaving')
    // Scrub passwords before attaching the copy, even when the user has revealed the text.
    const fields = element.querySelectorAll<Field>(FIELD_SELECTOR)
    copy.querySelectorAll<Field>(FIELD_SELECTOR).forEach((field, index) => {
      if (field.matches(PASSWORD_SELECTOR)) {
        field.removeAttribute('value')
        field.value = ''
      } else {
        field.value = fields[index]!.value
      }
    })
    document.body.append(copy)
    const body = copy.querySelector('.overlay-body')
    if (body) body.scrollTop = element.querySelector('.overlay-body')?.scrollTop ?? 0

    const timing = { duration: EXIT_MS, easing: EXIT_EASING, fill: 'forwards' } as const
    const slide = element.classList.contains('overlay--drawer')
      ? `translateX(${element.querySelector('.sidebar') ? '-' : ''}16px)`
      : 'translateY(4px) scale(0.985)'
    copy.querySelector('.overlay-panel')?.animate({ transform: slide }, timing)
    const fade = copy.animate({ opacity: 0 }, timing)
    fade.onfinish = fade.oncancel = () => copy.remove()
  }

  // Before the DOM is patched, while the overlay is still in the page.
  watch(shown, (isShown) => {
    if (!isShown) leave()
  })
  onBeforeUnmount(() => {
    if (shown.value) leave()
  })
}
