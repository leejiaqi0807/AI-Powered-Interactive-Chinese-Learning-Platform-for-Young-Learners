import { createRouter, createWebHistory, START_LOCATION } from 'vue-router'

import { pageScrollBehavior, pageScrollPaddingTop } from '@/utils/pageScroll'

import { routes } from './routes'

const SAFE_HASH_SELECTOR_PATTERN = /^#[A-Za-z][A-Za-z0-9_-]*$/

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    // A reload can restore coordinates measured after the policy's asynchronous content settled.
    // Prefer the requested section on the initial visit. Back and Forward still restore the reader's position.
    const anchor = SAFE_HASH_SELECTOR_PATTERN.test(to.hash) && document.getElementById(to.hash.slice(1))
    if (savedPosition && (from !== START_LOCATION || !anchor)) return savedPosition
    // Query-only changes update the current page's tab, filter or selection where the user is working.
    // The router passes one and the same location when the link to a section is clicked again: that scrolls back to it.
    if (to.path === from.path && to.hash === from.hash && (to !== from || !to.hash)) return false
    // Only a plain id that exists in the DOM is used as a selector (missing anchors fall through to top).
    if (anchor) {
      // The router scrolls by coordinates, so html's scroll-padding (which clears the sticky header) is applied here.
      return {
        el: to.hash,
        top: pageScrollPaddingTop(),
        behavior: from === START_LOCATION ? 'instant' : pageScrollBehavior(),
      }
    }
    return { top: 0 }
  },
})
