import type { Directive } from 'vue'

/**
 * `v-hold-height="loading"`: a card that reads its content again keeps the height it had until the answer is in, so
 * choosing a filter or another row does not make the page shrink and grow around the pointer.
 */
export const vHoldHeight: Directive<HTMLElement, boolean> = {
  // This runs before the children change, so the content that is about to go can still be measured.
  beforeUpdate(element, { value, oldValue }) {
    if (value && !oldValue) element.style.minHeight = `${element.offsetHeight}px`
  },
  updated(element, { value }) {
    if (!value) element.style.minHeight = ''
  },
}
