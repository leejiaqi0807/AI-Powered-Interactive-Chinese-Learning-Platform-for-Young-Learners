import { flushPromises } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { withSetup } from '@/test/helpers'

import { useEditorLeaveGuard } from './useEditorLeaveGuard'

const Page = { template: '<div />' }

describe('useEditorLeaveGuard', () => {
  it('asks once, also when the page chosen has to open as a fresh document', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/editor', name: 'editor', component: Page },
        { path: '/home', component: Page },
      ],
    })
    await router.push('/editor')
    // The document is replaced: the navigation inside it never ends.
    let replaced = false
    router.beforeEach((to) => (to.path === '/home' && replaced ? new Promise(() => {}) : true))
    const { result } = withSetup(() => useEditorLeaveGuard((route) => route.name === 'editor', ref(true)), [router])
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    await router.push('/home')
    expect(router.currentRoute.value.path).toBe('/editor')
    expect(result.leaveDialog.value.open).toBe(true)
    expect(unload()).toBe(true)
    replaced = true
    void result.leaveDialog.value.onConfirm()
    await flushPromises()
    expect(unload()).toBe(false)
  })
})
