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
