import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

import { usePublicSectionNav } from './usePublicSectionNav'

describe('usePublicSectionNav', () => {
  const originalHref = window.location.href
  const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY')
  const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
  const originalScrollHeight = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollHeight')

  function restoreDescriptor(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
    if (descriptor) Object.defineProperty(target, key, descriptor)
    else delete (target as Record<string, unknown>)[key]
  }

  beforeEach(() => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    restoreDescriptor(window, 'scrollY', originalScrollY)
    restoreDescriptor(window, 'innerHeight', originalInnerHeight)
    restoreDescriptor(document.documentElement, 'scrollHeight', originalScrollHeight)
    window.history.replaceState(null, '', originalHref)
  })

  function mountNav(initialSections = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]) {
    const sections = ref(initialSections)
    const hash = ref('')
    let api!: ReturnType<typeof usePublicSectionNav>

    const Host = defineComponent({
      setup() {
        const rail = ref<HTMLElement | null>(null)
        api = usePublicSectionNav(
          () => sections.value,
          rail,
          () => hash.value,
        )
        return () =>
          h('div', [
            h(
              'nav',
              { ref: rail },
              sections.value.map((s) =>
                h('a', {
                  href: `#${s.id}`,
                  'aria-current': api.activeId.value === s.id ? 'location' : undefined,
                }),
              ),
            ),
            ...sections.value.map((s) => h('section', { id: s.id })),
          ])
      },
    })

    const wrapper = mount(Host, { attachTo: document.body })
    return { wrapper, sections, hash, api }
  }

  function setSectionTops(tops: Record<string, number>) {
    for (const [id, top] of Object.entries(tops)) {
      vi.spyOn(document.getElementById(id)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 100, 200))
    }
  }

  /** The page scrolls, and its next frame marks the section in view. */
  function scrollPage() {
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersToNextFrame()
  }

  it('tracks sections via scroll-spy with scrollPaddingTop and rAF throttling', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ scrollPaddingTop: '64px' } as CSSStyleDeclaration)
    const { wrapper, api } = mountNav()
    setSectionTops({ a: -120, b: 50, c: 400 })

    // Multiple scroll events coalesce into a single rAF callback.
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('scroll'))
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersToNextFrame()
    expect(api.activeId.value).toBe('b')

    // Pending rAF is cancelled on unmount.
    window.dispatchEvent(new Event('scroll'))
    expect(vi.getTimerCount()).toBe(1)
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rechecks the reading position when translated content reflows under the same section IDs', async () => {
    const { api, sections } = mountNav()
    setSectionTops({ a: -120, b: 0, c: 400 })
    sections.value = [...sections.value]
    await nextTick()
    expect(api.activeId.value).toBe('b')
    api.pinSection('c')
    sections.value = [...sections.value]
    await nextTick()
    expect(api.activeId.value).toBe('c')
  })

  it('tracks reflow without a scroll event and preserves a pinned link during resize', () => {
    const { api } = mountNav()
    setSectionTops({ a: -120, b: 0, c: 400 })
    window.dispatchEvent(new Event('resize'))
    vi.advanceTimersByTime(20)
    expect(api.activeId.value).toBe('b')

    api.pinSection('c')
    vi.advanceTimersByTime(200)
    window.dispatchEvent(new Event('resize'))
    vi.advanceTimersByTime(20)
    expect(api.activeId.value).toBe('c')
  })

  it('keeps a pinned section through settle window and unpins on wheel or non-editable scroll keys', () => {
    const { api } = mountNav()
    setSectionTops({ a: 0, b: 300, c: 600 })

    api.pinSection('c')
    expect(api.activeId.value).toBe('c')

    // Scrolling during settle keeps the pin alive.
    scrollPage()
    expect(api.activeId.value).toBe('c')

    // Keydown inside an input does NOT unpin.
    const input = document.createElement('input')
    document.body.appendChild(input)
    onTestFinished(() => input.remove())
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    scrollPage()
    expect(api.activeId.value).toBe('c')

    // Pressing ArrowDown outside editable elements unpins and lets scroll update activeId.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    scrollPage()
    expect(api.activeId.value).toBe('a')

    // Pin again, settle finishes after scrollend, next scroll unpins.
    api.pinSection('c')
    window.dispatchEvent(new Event('scrollend'))
    scrollPage()
    expect(api.activeId.value).toBe('a')

    // Pin again, wheel unpins immediately.
    api.pinSection('b')
    window.dispatchEvent(new Event('wheel'))
    scrollPage()
    expect(api.activeId.value).toBe('a')

    // Pin again; after the 150ms settling interval elapses without scrollend, the next scroll unpins.
    api.pinSection('c')
    vi.advanceTimersByTime(100)
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(100)
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(150)
    expect(api.activeId.value).toBe('c')
    scrollPage()
    expect(api.activeId.value).toBe('a')
  })

  it('follows the route hash and the browser’s own hashchange, and lets go of an unknown hash', async () => {
    const { hash, api } = mountNav([{ id: 'a' }, { id: 'b' }])
    setSectionTops({ a: 0, b: 300 })
    scrollPage()
    expect(api.activeId.value).toBe('a')

    hash.value = '#b'
    await nextTick()
    expect(api.activeId.value).toBe('b')

    // Native hashchange follows window.location.hash even before a reactive route hash updates.
    window.history.replaceState(null, '', '/#a')
    window.dispatchEvent(new Event('hashchange'))
    expect(api.activeId.value).toBe('a')

    // Pin a non-visible section (#b while 'a' is visible), then switch to an unknown hash:
    // it must unpin, fall back to the visible section ('a'), and allow subsequent scrolls to track freely.
    window.history.replaceState(null, '', '/#b')
    window.dispatchEvent(new Event('hashchange'))
    expect(api.activeId.value).toBe('b')

    hash.value = '#missing'
    await nextTick()
    expect(api.activeId.value).toBe('a')

    setSectionTops({ a: -300, b: 0 })
    scrollPage()
    expect(api.activeId.value).toBe('b')
  })

  it('marks nothing while there are no sections, then the one in view instead of the one in the address', async () => {
    const { sections, api } = mountNav([{ id: 'a' }, { id: 'b' }])
    window.history.replaceState(null, '', '/#b')
    sections.value = []
    await nextTick()
    expect(api.activeId.value).toBeUndefined()

    const tops: Record<string, number> = { a: 0, b: 300 }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, tops[this.id] ?? 0, 100, 200)
    })
    sections.value = [{ id: 'a' }, { id: 'b' }]
    await nextTick()
    expect(api.activeId.value).toBe('a')
  })

  it('selects the trailing section at document bottom and auto-scrolls a short rail to reveal the active link', async () => {
    const { wrapper, api } = mountNav()
    const nav = wrapper.get('nav').element
    Object.defineProperty(nav, 'scrollHeight', { value: 300, configurable: true })
    Object.defineProperty(nav, 'clientHeight', { value: 100, configurable: true })
    nav.scrollTop = 40

    const linkTops: Record<string, number> = { '#a': 0, '#b': -20, '#c': 130 }
    vi.spyOn(nav, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
    for (const anchor of Array.from(nav.querySelectorAll('a'))) {
      const href = anchor.getAttribute('href') ?? ''
      vi.spyOn(anchor, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, linkTops[href] ?? 0, 200, 30))
    }

    // Bottom-of-document fallback selects the last section even when its top is still below scrollPaddingTop.
    setSectionTops({ a: -400, b: -100, c: 260 })
    Object.defineProperty(window, 'scrollY', { value: 500, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 1100, configurable: true })

    scrollPage()
    await nextTick()
    expect(api.activeId.value).toBe('c')
    expect(nav.scrollTop).toBe(100)

    // Moving to an active link above the rail box scrolls up; returning to the first section resets scrollTop to 0.
    api.pinSection('b')
    await nextTick()
    expect(nav.scrollTop).toBe(80)

    api.pinSection('a')
    await nextTick()
    expect(nav.scrollTop).toBe(0)
  })
})
