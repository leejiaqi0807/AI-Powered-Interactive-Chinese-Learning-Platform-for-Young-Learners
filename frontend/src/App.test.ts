import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useAuthStore } from '@/stores/auth'
import { accountOf, deferred } from '@/test/helpers'
import { clearDiagnostics, installDiagnostics } from '@/utils/diagnostics'

import App from './App.vue'

async function openWorkspace() {
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  auth.currentUser = accountOf('Mei')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/workspace',
        meta: { roles: ['STUDENT'] },
        component: { template: '<textarea /><RouterLink to="/progress">Progress</RouterLink>' },
      },
      { path: '/progress', name: 'progress', component: () => Promise.reject(new Error('chunk is gone')) },
      { path: '/auth', name: 'auth', component: { template: '<p>Public page</p>' } },
    ],
  })
  await router.push('/workspace')
  const wrapper = mount(App, { attachTo: document.body, global: { plugins: [pinia, router] } })
  await wrapper.get('textarea').setValue('Private draft')
  return { auth, router, wrapper }
}

describe('App links', () => {
  const toast = () => document.querySelector('[data-testid="toast"]')

  it('records a component fault without consuming it or retaining the component and its error', async () => {
    installDiagnostics()
    clearDiagnostics()
    onTestFinished(clearDiagnostics)
    const problem = new Error('component details')
    const handler = vi.fn()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/broken',
          component: {
            template: '<button @click="fail">Private component state</button>',
            methods: {
              fail() {
                throw problem
              },
            },
          },
        },
      ],
    })
    await router.push('/broken')
    const wrapper = mount(App, { global: { plugins: [createPinia(), router], config: { errorHandler: handler } } })
    await wrapper.get('button').trigger('click')
    expect(handler.mock.calls[0]?.[0]).toBe(problem)
    expect(window.mandarinSparkDiagnostics?.()).toEqual([
      { source: 'browser', result: 'component', at: expect.any(Number) },
    ])
  })

  it('records a failed lazy navigation without retaining the location or underlying exception', async () => {
    installDiagnostics()
    clearDiagnostics()
    onTestFinished(clearDiagnostics)
    const { router } = await openWorkspace()
    await expect(router.push('/progress?private=unrelated')).rejects.toThrow('chunk is gone')
    expect(window.mandarinSparkDiagnostics?.()).toEqual([
      { source: 'browser', result: 'navigation', at: expect.any(Number) },
    ])
  })

  it('says so when the page of a clicked link cannot be loaded, and only then', async () => {
    const { router, wrapper } = await openWorkspace()
    const open = vi.fn()
    vi.stubGlobal('location', { origin: window.location.origin, assign: open })

    // A page change of the app itself, or of a button, reports its own failure.
    await router.push('/progress').catch(() => undefined)
    await nextTick()
    expect(toast()).toBeNull()

    const link = wrapper.get<HTMLAnchorElement>('a').element
    link.click()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/workspace')
    expect(toast()?.textContent).toContain('We couldn’t open that page. Please try again.')
    toast()!.querySelector('button')!.click()
    expect(open).toHaveBeenCalledExactlyOnceWith(link.href)
  })

  it('removes a link retry after a different page opens', async () => {
    const { router, wrapper } = await openWorkspace()
    await wrapper.get('a').trigger('click')
    await flushPromises()
    expect(toast()).not.toBeNull()
    await router.push('/auth')
    await flushPromises()
    expect(toast()).toBeNull()
  })

  it('does not offer a late link retry on a different page', async () => {
    const { router, wrapper } = await openWorkspace()
    const page = deferred<never>()
    router.addRoute({ path: '/progress', name: 'progress', component: () => page.promise })
    await wrapper.get('a').trigger('click')
    await flushPromises()
    await router.push('/auth')
    page.reject(new Error('chunk is gone'))
    await flushPromises()
    expect(wrapper.get('p').text()).toBe('Public page')
    expect(toast()).toBeNull()
  })

  it('offers a reload for a failed first page, then clears the fallback on successful navigation', async () => {
    const failedImport = new Error('chunk is gone')
    const warn = vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: () => Promise.reject(failedImport) },
        { path: '/help', component: { template: '<p>Help</p>' } },
      ],
    })
    const wrapper = mount(App, { global: { plugins: [createPinia(), router] } })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('We couldn’t open that page.')
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    await wrapper.get('button').trigger('click')
    expect(reload).toHaveBeenCalledOnce()
    await router.push('/help')
    await flushPromises()
    expect(wrapper.text()).toBe('Help')
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '%s',
      expect.stringContaining('Unexpected error when starting the router'),
      failedImport,
    )
  })
})

describe('App double clicks', () => {
  /** Holds the controls of a test, beside the app: its guard listens on the window. */
  let host: HTMLElement
  let pressed: string[]

  beforeEach(async () => {
    await openWorkspace()
    pressed = []
    host = document.createElement('div')
    document.body.append(host)
    onTestFinished(() => host.remove())
  })

  function button(name: string): HTMLButtonElement {
    const element = document.createElement('button')
    element.addEventListener('click', () => pressed.push(name))
    return element
  }

  /** A press and its click, number `detail` in quick succession (0: with the keyboard). False when the app stops it. */
  function click(element: Element, detail: number): boolean {
    if (detail) element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    return element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
  }

  it('counts a double click once when the first click has put another control in its place', () => {
    const [next, submit] = [button('next'), button('submit')]
    host.append(next)
    click(next, 1)
    next.replaceWith(submit)
    expect(click(submit, 2)).toBe(false)
    expect(pressed).toEqual(['next'])
    // A new press counts.
    click(submit, 1)
    expect(pressed).toEqual(['next', 'submit'])

    // Nor does it press what lies behind, such as the row under a drawer that closed.
    expect(click(host, 2)).toBe(false)

    // The next row moves up to the Remove button of the one before.
    submit.setAttribute('data-row-remove', '')
    click(submit, 1)
    expect(click(submit, 2)).toBe(false)
    expect(click(submit, 3)).toBe(true)
  })

  it('counts quick presses on the same control, also with the keyboard or after one while it was disabled', () => {
    const [next, submit] = [button('next'), button('submit')]
    host.append(next, submit)
    click(submit, 1)
    click(submit, 2)
    click(submit, 0)
    expect(pressed).toEqual(['submit', 'submit', 'submit'])

    // An impatient press on a button that is still disabled brings no click, but the next one is on the same button.
    click(next, 1)
    submit.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(click(submit, 2)).toBe(true)

    // A double click on text is no press.
    click(host, 1)
    expect(click(host, 2)).toBe(true)

    // A label presses its own box: that is one control.
    host.innerHTML = '<label>Hints <input type="checkbox" /></label>'
    const box = host.querySelector('input')!
    click(host.querySelector('label')!, 1)
    expect(box.checked).toBe(true)
    click(box, 2)
    expect(box.checked).toBe(false)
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
    auth.unconfirmedLanguage = 'ms'
    await nextTick()
    expect(wrapper.get('[role="alert"]').text()).toContain('Select it again to confirm')
    const pending = deferred<boolean>()
    router.beforeEach(() => pending.promise)
    auth.clearSession()
    const redirect = router.replace('/auth')
    await nextTick()
    expect(wrapper.find('textarea').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    pending.resolve(false)
    await redirect
    expect(wrapper.get('a').attributes('href')).toBe('/auth')
  })

  it('isolates drafts between accounts without resetting public pages on sign-in', async () => {
    const { auth, router, wrapper } = await openWorkspace()
    auth.currentUser = accountOf('Lin', { id: 2 })
    await nextTick()
    expect(wrapper.get('textarea').element.value).toBe('')
    await router.push('/auth')
    const page = wrapper.get('p').element
    auth.clearSession()
    await nextTick()
    expect(wrapper.get('p').element).toBe(page)
  })
})
