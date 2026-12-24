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

describe('App double clicks', () => {
  it('counts a double click once when the first click has put another control in its place', async () => {
    const { wrapper } = await openWorkspace()
    const pressed: string[] = []
    const host = document.createElement('div')
    document.body.append(host)
    const button = (name: string) => {
      const element = document.createElement('button')
      element.addEventListener('click', () => pressed.push(name))
      return element
    }
    const click = (element: Element, detail: number) => {
      if (detail) element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      return element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
    }
    const [next, submit] = [button('next'), button('submit')]
    host.append(next)
    click(next, 1)
    next.replaceWith(submit)
    expect(click(submit, 2)).toBe(false)
    expect(pressed).toEqual(['next'])

    // A new press counts, and so does pressing the same button quickly, or with the keyboard.
    click(submit, 1)
    click(submit, 2)
    click(submit, 0)
    expect(pressed).toEqual(['next', 'submit', 'submit', 'submit'])

    // An impatient press on a button that is still disabled brings no click, but the next one is on the same button.
    click(next, 1)
    submit.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(click(submit, 2)).toBe(true)
    expect(pressed.splice(4)).toEqual(['next', 'submit'])

    // Nor does it press what lies behind, such as the row under a drawer that closed; a double click on text is no press.
    click(submit, 1)
    expect(click(host, 2)).toBe(false)
    click(host, 1)
    expect(click(host, 2)).toBe(true)
    // The next row moves up to the Remove button of the one before.
    submit.setAttribute('data-row-remove', '')
    click(submit, 1)
    expect(click(submit, 2)).toBe(false)
    expect(click(submit, 3)).toBe(true)

    // A label presses its own box: that is one control.
    host.innerHTML = '<label>Hints <input type="checkbox" /></label>'
    const box = host.querySelector('input')!
    click(host.querySelector('label')!, 1)
    expect(box.checked).toBe(true)
    click(box, 2)
    expect(box.checked).toBe(false)

    host.remove()
    wrapper.unmount()
  })
})

describe('App held keys', () => {
  it('presses a control once while Enter is held down, and leaves writing alone', async () => {
    const { wrapper } = await openWorkspace()
    const host = document.createElement('div')
    host.innerHTML = '<button><span>Check</span></button><a href="/help">Help</a><textarea></textarea>'
    document.body.append(host)
    // False when the browser is kept from pressing the control or typing the character.
    const press = (selector: string, key: string, repeat: boolean) =>
      host
        .querySelector(selector)!
        .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, repeat }))
    expect(press('button', 'Enter', false)).toBe(true)
    expect(press('button', 'Enter', true)).toBe(false)
    expect(press('button span', 'Enter', true)).toBe(false)
    expect(press('a', 'Enter', true)).toBe(false)
    expect(press('button', 'Tab', true)).toBe(true)
    expect(press('textarea', 'Enter', true)).toBe(true)

    wrapper.unmount()
    expect(press('button', 'Enter', true)).toBe(true)
    host.remove()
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
