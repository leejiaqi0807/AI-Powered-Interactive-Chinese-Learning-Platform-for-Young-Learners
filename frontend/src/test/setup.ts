import { config, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, vi } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { FakeMediaRecorder } from '@/test/fakeMediaRecorder'
import { FakeRecognition } from '@/test/fakeSpeech'
import { stopSpeaking } from '@/utils/speech'

// jsdom has no layout, so its window.scrollTo only reports "Not implemented" (the router's scrollBehavior calls it on
// every navigation). A no-op keeps test output clean; a test can still vi.spyOn(window, 'scrollTo') to assert a scroll.
window.scrollTo = () => undefined
Element.prototype.scrollIntoView = () => undefined
// Without a box no element counts as visible, and an open dialog would find none of its controls to focus.
const box = new DOMRect(0, 0, 100, 20)
Element.prototype.getClientRects = () => Object.assign([box], { item: (index: number) => (index === 0 ? box : null) })
// Nothing changes its size here, the fonts are ready, and no media query matches until a test stubs one that does.
// Only reduced motion is asked for, because jsdom cannot animate.
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.matchMedia = (media) =>
  Object.assign(new EventTarget(), {
    media,
    matches: media.includes('reduced-motion'),
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
  })
Object.defineProperty(document, 'fonts', { value: { ready: Promise.resolve() } })

// Every mounted component gets the app's i18n plugin (as in main.ts).
config.global.plugins = [i18n]
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  stopSpeaking()
  FakeMediaRecorder.instances = []
  FakeRecognition.last = null
})

// Each test starts with empty browser storage and English (document and i18n).
beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.documentElement.lang = 'en'
  i18n.global.locale.value = 'en'
})
