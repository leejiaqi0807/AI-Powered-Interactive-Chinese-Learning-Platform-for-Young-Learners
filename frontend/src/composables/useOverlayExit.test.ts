import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppOverlay from '@/components/common/AppOverlay.vue'

/** jsdom has no Web Animations: each test decides when a fade ends. */
const animations: { onfinish: (() => void) | null; oncancel: (() => void) | null }[] = []

function mountOverlay(props: Record<string, unknown> = {}, content = '<input id="unit-name" name="unit" />') {
  return mount(AppOverlay, {
    props: { title: 'Rename unit', testId: 'rename', ...props },
    slots: { default: content },
    attachTo: document.body,
  })
}

const copies = () => document.querySelectorAll<HTMLElement>('.overlay.is-leaving')

describe('useOverlayExit', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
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

  it.each(['close', 'unmount'])('keeps a non-interactive copy only for the fade after %s', async (action) => {
    const wrapper = mountOverlay()
    const field = document.querySelector<HTMLInputElement>('#unit-name')!
    field.value = 'Greetings'

    document.querySelector('.overlay-body')!.scrollTop = 90
    if (action === 'close') await wrapper.setProps({ open: false })
    else wrapper.unmount()

    expect(document.querySelectorAll('[data-testid="rename"], #unit-name, [role="dialog"]')).toHaveLength(0)
    const [copy] = copies()
    expect(copy?.getAttribute('aria-hidden')).toBe('true')
    expect(copy?.inert).toBe(true)
    expect(copy?.querySelector('.overlay-body')?.scrollTop).toBe(90)
    // What the learner typed stays in view while it fades, under no name a form or a radio group could pick up.
    expect(copy?.querySelector('input')?.value).toBe('Greetings')
    expect(copy?.querySelector('input')?.hasAttribute('name')).toBe(false)

    animations.forEach((animation) => animation.onfinish?.())
    expect(copies()).toHaveLength(0)
  })

  it.each([
    ['dialog', '<p />', 'translateY(4px) scale(0.985)'],
    ['drawer', '<p />', 'translateX(16px)'],
    // The navigation on small windows is the one drawer on the left.
    ['drawer', '<nav class="sidebar" />', 'translateX(-16px)'],
  ])('moves a %s with %s towards where it came from', (variant, content, transform) => {
    mountOverlay({ variant }, content).unmount()
    expect(Element.prototype.animate).toHaveBeenCalledWith({ transform }, expect.anything())
  })

  it('cleans up even when the fade is cancelled', () => {
    mountOverlay().unmount()
    expect(copies()).toHaveLength(1)
    animations.forEach((animation) => animation.oncancel?.())
    expect(copies()).toHaveLength(0)
  })

  it.each(['password', 'text'])('does not keep a password in the fading copy when displayed as %s', (type) => {
    const wrapper = mountOverlay({}, `<input type="${type}" autocomplete="current-password" value="initial" />`)
    document.querySelector<HTMLInputElement>('[autocomplete="current-password"]')!.value = 'edited'
    wrapper.unmount()
    const field = copies()[0]!.querySelector('input')!
    expect(field.value).toBe('')
    expect(field.hasAttribute('value')).toBe(false)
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
