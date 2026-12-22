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
// Optional inventory of SFCs actually mounted by each suite, including nested components.
if (import.meta.env.VITE_AUDIT_COMPONENTS === '1') {
  const mounted = new Set<string>()
  config.global.mixins = [
    {
      mounted() {
        const file = (this.$.type as { __file?: string }).__file?.replaceAll('\\', '/').split('/src/').pop()
        if (file?.endsWith('.vue') && !mounted.has(file)) {
          mounted.add(file)
          // eslint-disable-next-line no-console -- Requested test inventory, separate from application warnings.
          console.info('COMPONENT_AUDIT ' + file)
        }
      },
    },
  ]
}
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
