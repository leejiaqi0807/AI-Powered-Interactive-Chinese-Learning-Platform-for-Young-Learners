import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

import { pageScrollPaddingTop } from '@/utils/pageScroll'

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
/** Scroll events this soon after a pinned link (or after each other) are still the link's own scroll settling. */
const SCROLL_SETTLE_MS = 150

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable]'))
}

/** Keep the Help and policy sidebars in step with scrolling, local links and browser history. */
export function usePublicSectionNav(
  sections: () => readonly { id: string }[],
  rail: Readonly<Ref<HTMLElement | null>>,
  hash: () => string,
) {
  const activeId = ref<string | undefined>(sections()[0]?.id)
  // A linked short section may never reach the top. Keep it selected until scrolling resumes.
  let settleUntil: number | null = null
  let scrollFrame: number | null = null
  const listeners = new AbortController()

  function pinSection(id: string): void {
    if (scrollFrame !== null) {
      window.cancelAnimationFrame(scrollFrame)
      scrollFrame = null
    }
    activeId.value = id
    settleUntil = performance.now() + SCROLL_SETTLE_MS
  }

  function unpin(): void {
    settleUntil = null
  }

  function unpinOnKeydown(event: KeyboardEvent): void {
    if (!SCROLL_KEYS.has(event.key) || isEditableTarget(event.target)) return
    unpin()
  }

  function markSectionInView(): void {
    if (settleUntil !== null) return
    const entries = sections()
    const page = document.documentElement
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= page.scrollHeight - 1) {
      activeId.value = entries.at(-1)?.id
      return
    }
    // Use the same line as fragment navigation under the sticky header.
    const scrollPadding = pageScrollPaddingTop()
    let current = entries[0]?.id
    for (const { id } of entries) {
      const section = document.getElementById(id)
      if (!section) continue
      if (section.getBoundingClientRect().top > scrollPadding + 1) break
      current = id
    }
    activeId.value = current
  }

  function onScroll(): void {
    if (settleUntil !== null) {
      const now = performance.now()
      if (now < settleUntil) {
        settleUntil = now + SCROLL_SETTLE_MS
        return
      }
      unpin()
    }
    scheduleSectionCheck()
  }

  function scheduleSectionCheck(): void {
    if (scrollFrame !== null) return
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = null
      markSectionInView()
    })
  }

  function followHash(rawHash: string): void {
    const linked = rawHash.slice(1)
    if (sections().some(({ id }) => id === linked)) pinSection(linked)
    else sync()
  }

  function onBrowserHashChange(): void {
    followHash(window.location.hash)
  }

  function sync(): void {
    unpin()
    markSectionInView()
  }

  // Translations and loaded settings can move a section without changing its ID.
  watch(
    () => sections().map((entry) => entry.id),
    (ids) => {
      if (!activeId.value || !ids.includes(activeId.value)) unpin()
      markSectionInView()
    },
    { flush: 'post' },
  )

  watch(hash, followHash, { flush: 'post' })

  // A short desktop window can scroll the rail itself. Reveal the current link without moving the article.
  watch(
    activeId,
    (id) => {
      const sidebar = rail.value
      if (!sidebar || sidebar.scrollHeight <= sidebar.clientHeight) return
      if (id === sections()[0]?.id) {
        sidebar.scrollTop = 0
        return
      }
      const link = sidebar.querySelector('[aria-current="location"]')?.getBoundingClientRect()
      if (!link) return
      const box = sidebar.getBoundingClientRect()
      if (link.top < box.top) sidebar.scrollTop += link.top - box.top
      else if (link.bottom > box.bottom) sidebar.scrollTop += link.bottom - box.bottom
    },
    { flush: 'post' },
  )

  onMounted(() => {
    // No fragment (or an unknown one) falls through to the section in view.
    followHash(window.location.hash || hash())
    const { signal } = listeners
    window.addEventListener('hashchange', onBrowserHashChange, { signal })
    window.addEventListener('popstate', onBrowserHashChange, { signal })
    window.addEventListener('scroll', onScroll, { signal })
    window.addEventListener('resize', scheduleSectionCheck, { signal })
    window.addEventListener('scrollend', unpin, { signal })
    window.addEventListener('wheel', unpin, { signal, passive: true })
    window.addEventListener('keydown', unpinOnKeydown, { signal })
  })

  onBeforeUnmount(() => {
    listeners.abort()
    if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame)
  })

  return { activeId, pinSection }
}
