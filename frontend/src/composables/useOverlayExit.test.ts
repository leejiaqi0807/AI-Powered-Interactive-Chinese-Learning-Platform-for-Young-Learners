import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import AppOverlay from '@/components/common/AppOverlay.vue'
import { i18n } from '@/plugins/i18n'

/** jsdom has no Web Animations: each test decides when a fade ends. */
const animations: { onfinish: (() => void) | null; oncancel: (() => void) | null }[] = []

function mountOverlay(props: Record<string, unknown> = {}) {
  return mount(AppOverlay, {
    props: { title: 'Rename unit', testId: 'rename', ...props },
    slots: { default: '<input id="unit-name" name="unit" />' },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
}

const copies = () => document.querySelectorAll<HTMLElement>('.overlay.is-leaving')

describe('useOverlayExit', () => {
  beforeEach(() => {
    animations.length = 0
    Element.prototype.animate = vi.fn(() => {
      const animation = { onfinish: null, oncancel: null }
      animations.push(animation)
      return animation as unknown as Animation
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'animate')
    copies().forEach((copy) => copy.remove())
  })

  it.each([
    ['its open prop turns false', (wrapper: ReturnType<typeof mountOverlay>) => wrapper.setProps({ open: false })],
    ['its v-if removes it', (wrapper: ReturnType<typeof mountOverlay>) => wrapper.unmount()],
  ])('fades a lifeless copy out when %s, then removes it', async (_case, close) => {
    const wrapper = mountOverlay()
    const field = document.querySelector<HTMLInputElement>('#unit-name')!
    field.value = 'Greetings'

    await close(wrapper)
    await nextTick()

    expect(document.querySelectorAll('[data-testid="rename"], #unit-name, [role="dialog"]')).toHaveLength(0)
    const [copy] = copies()
    expect(copy?.getAttribute('aria-hidden')).toBe('true')
    expect(copy?.inert).toBe(true)
    // What the learner typed stays in view while it fades, under no name a form or a radio group could pick up.
    expect(copy?.querySelector('input')?.value).toBe('Greetings')
    expect(copy?.querySelector('input')?.hasAttribute('name')).toBe(false)

    animations.forEach((animation) => animation.onfinish?.())
    expect(copies()).toHaveLength(0)
  })

  it('leaves no copy for an overlay that was already closed', () => {
    mountOverlay({ open: false }).unmount()
    expect(copies()).toHaveLength(0)
  })

  it('closes at once when the reader prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    mountOverlay().unmount()
    expect(copies()).toHaveLength(0)
    expect(Element.prototype.animate).not.toHaveBeenCalled()
  })
})
