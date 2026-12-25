/** The page's sticky header can change height as the layout changes. */
export function pageScrollPaddingTop(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
}

export function reducedMotionQuery(): MediaQueryList | undefined {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')
}

export function pageScrollBehavior(): ScrollBehavior {
  return reducedMotionQuery()?.matches ? 'auto' : 'smooth'
}
