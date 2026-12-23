import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useAuthStore } from '@/stores/auth'
import { deferred } from '@/test/helpers'

import App from './App.vue'

async function openWorkspace() {
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  auth.currentUser = { id: 1, fullName: 'Mei', email: 'mei@example.org', roles: ['STUDENT'] }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/workspace', meta: { roles: ['STUDENT'] }, component: { template: '<textarea />' } },
      { path: '/auth', name: 'auth', component: { template: '<p>Public page</p>' } },
    ],
  })
  await router.push('/workspace')
  const wrapper = mount(App, { global: { plugins: [pinia, router] } })
  await wrapper.get('textarea').setValue('Private draft')
  return { auth, router, wrapper }
}

describe('App links', () => {
  it('says so when the page of a clicked link cannot be loaded, and only then', async () => {
    const { router, wrapper } = await openWorkspace()
    const open = vi.fn()
    vi.stubGlobal('location', { origin: window.location.origin, assign: open })
    router.addRoute({ path: '/progress', component: () => Promise.reject(new Error('chunk is gone')) })
    const toast = () => document.querySelector('[data-testid="toast"]')

    // A page change of the app itself, or of a button, reports its own failure.
    await router.push('/progress').catch(() => undefined)
    await nextTick()
    expect(toast()).toBeNull()

    const link = document.createElement('a')
    link.href = '/progress'
    link.addEventListener('click', (event) => {
      event.preventDefault()
      void router.push('/progress').catch(() => undefined)
    })
    document.body.append(link)
    link.click()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/workspace')
    expect(toast()?.textContent).toContain('We couldn’t open that page. Please try again.')
    toast()!.querySelector('button')!.click()
    expect(open).toHaveBeenCalledExactlyOnceWith(link.href)

    link.remove()
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
})

describe('App session boundaries', () => {
  it('removes private content immediately even if navigation to sign-in stalls and then fails', async () => {
    const { auth, router, wrapper } = await openWorkspace()
    const pending = deferred<boolean>()
    router.beforeEach(() => pending.promise)
    auth.clearSession()
    const redirect = router.replace('/auth')
    await nextTick()
    expect(wrapper.find('textarea').exists()).toBe(false)
    pending.resolve(false)
    await redirect
    expect(wrapper.get('a').attributes('href')).toBe('/auth')
  })

  it('isolates drafts between accounts without resetting public pages on sign-in', async () => {
    const { auth, router, wrapper } = await openWorkspace()
    auth.currentUser = { id: 2, fullName: 'Lin', email: 'lin@example.org', roles: ['STUDENT'] }
    await nextTick()
    expect(wrapper.get('textarea').element.value).toBe('')
    await router.push('/auth')
    const page = wrapper.get('p').element
    auth.clearSession()
    await nextTick()
    expect(wrapper.get('p').element).toBe(page)
  })
})
