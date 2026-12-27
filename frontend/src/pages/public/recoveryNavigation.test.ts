import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'

import { publicSettings } from '@/test/helpers'
import { publicTestPages } from '@/test/routes'

import AuthPage from './AuthPage.vue'
import ForgotPasswordPage from './ForgotPasswordPage.vue'

vi.mock('@/api/services', () => ({
  publicApi: { platformSettings: async () => publicSettings({ emailDeliveryAvailable: true }) },
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({}) }))

async function startSignIn() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        children: publicTestPages(({ name }) => {
          if (name === 'auth') return AuthPage
          if (name === 'forgot-password') return ForgotPasswordPage
          return { template: '<p>Other page</p>' }
        }),
      },
    ],
  })
  await router.push('/auth')
  const wrapper = mount(RouterView, { global: { plugins: [router], stubs: { LanguageSwitcher: true } } })
  await wrapper.get('#login-email').setValue(' Mei@Example.com ')
  const address = () => wrapper.get<HTMLInputElement>('#forgot-email').element.value
  return { router, wrapper, address }
}

describe('Password recovery navigation', () => {
  it('passes the address once without putting it in the URL or browser storage', async () => {
    const { router, wrapper, address } = await startSignIn()
    const persist = vi.spyOn(Storage.prototype, 'setItem')
    await wrapper.get('a.auth-text-link').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/forgot-password')
    expect(address()).toBe('mei@example.com')
    expect(persist).not.toHaveBeenCalled()
    await router.push('/')
    await router.push('/forgot-password')
    await flushPromises()
    expect(address()).toBe('')
  })

  it('brings the visitor back to sign in with the address and the page they were going to', async () => {
    const { router, wrapper } = await startSignIn()
    await router.push('/auth?redirect=/student/classes/12&reason=expired')
    await wrapper.get('a.auth-text-link').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/forgot-password?redirect=/student/classes/12')
    await wrapper.get('#forgot-email').setValue('Lin@Example.com')
    await wrapper.get('a.auth-text-link').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/auth?redirect=/student/classes/12')
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('lin@example.com')
  })

  it('leaves no email behind when recovery navigation is cancelled', async () => {
    const { router, wrapper, address } = await startSignIn()
    const removeGuard = router.beforeEach(() => false)
    await wrapper.get('a.auth-text-link').trigger('click')
    await flushPromises()
    removeGuard()
    expect(router.currentRoute.value.name).toBe('auth')
    await router.push('/')
    await router.push('/forgot-password')
    await flushPromises()
    expect(address()).toBe('')
  })

  it('leaves no recovery address for the next visitor if the return page only showed registration', async () => {
    const { router, wrapper } = await startSignIn()
    await router.push('/forgot-password')
    await flushPromises()
    await wrapper.get('#forgot-email').setValue('lin@example.com')
    await router.push('/auth?tab=register')
    await flushPromises()
    expect(wrapper.find('#register-email').exists()).toBe(true)

    await router.push('/')
    await router.push('/auth')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#login-email').element.value).toBe('')
  })
})
