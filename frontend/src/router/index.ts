import { createRouter, createWebHistory } from 'vue-router'

import { routes } from './routes'

const SAFE_HASH_SELECTOR_PATTERN = /^#[A-Za-z][A-Za-z0-9_-]*$/

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    // Query-only changes update the current page's tab, filter or selection where the user is working.
    // The router passes one and the same location when the link to a section is clicked again: that scrolls back to it.
    if (to.path === from.path && to.hash === from.hash && (to !== from || !to.hash)) return false
    // Only a plain id that exists in the DOM is used as a selector (missing anchors fall through to top).
    if (SAFE_HASH_SELECTOR_PATTERN.test(to.hash) && document.getElementById(to.hash.slice(1))) {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      // The router scrolls by coordinates, so html's scroll-padding (which clears the sticky header) is applied here.
      const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
      return { el: to.hash, top, behavior: reduceMotion ? 'auto' : 'smooth' }
    }
    return { top: 0 }
  },
})
