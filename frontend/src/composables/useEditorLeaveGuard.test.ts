import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { canUnload, deferred, withSetup } from '@/test/helpers'

import { useEditorLeaveGuard } from './useEditorLeaveGuard'

const Page = { template: '<div />' }

async function editorRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/editor', name: 'editor', component: Page },
      { path: '/home', component: Page },
    ],
  })
  await router.push('/editor')
  return router
}

async function leaveDuringSave() {
  const router = await editorRouter()
  const { result } = withSetup(() => useEditorLeaveGuard((route) => route.name === 'editor', ref(true)), [router])
  const save = deferred<boolean>()
  const saving = result.trackSave(save.promise)
  const settled = Promise.all([router.push('/home'), saving])
  await flushPromises()
  return { router, result, save, settled }
}

describe('useEditorLeaveGuard', () => {
  it('asks once, also when the page chosen has to open as a fresh document', async () => {
    const router = await editorRouter()
    // The document is replaced: the navigation inside it never ends.
    let replaced = false
    router.beforeEach((to) => (to.path === '/home' && replaced ? new Promise(() => {}) : true))
    const { result } = withSetup(() => useEditorLeaveGuard((route) => route.name === 'editor', ref(true)), [router])

    await router.push('/home')
    expect(router.currentRoute.value.path).toBe('/editor')
    expect(result.leaveDialog.value.open).toBe(true)
    expect(canUnload()).toBe(false)
    replaced = true
    void result.leaveDialog.value.onConfirm()
    await flushPromises()
    expect(canUnload()).toBe(true)
  })

  it('does not reopen a cancelled destination after the editor has switched tabs during a save', async () => {
    const { router, result, save, settled } = await leaveDuringSave()
    expect(result.leaveDialog.value.open).toBe(false)

    // A different part of the editor still has edits when the first save succeeds.
    await router.push('/editor?tab=details')
    save.resolve(true)
    await settled
    expect(router.currentRoute.value.fullPath).toBe('/editor?tab=details')
    expect(result.leaveDialog.value.open).toBe(false)
    expect(canUnload()).toBe(false)

    await router.push('/home')
    expect(result.leavingTo.value).toBe('/home')
  })

  it('does not replace a newer local confirmation while an earlier navigation waits', async () => {
    const { router, result, save, settled } = await leaveDuringSave()

    const closeDrawer = vi.fn()
    result.askToLeave(closeDrawer)
    save.resolve(true)
    await settled
    expect(result.leavingTo.value).toBe(closeDrawer)
    await result.leaveDialog.value.onConfirm()
    expect(closeDrawer).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/editor')
  })
})
