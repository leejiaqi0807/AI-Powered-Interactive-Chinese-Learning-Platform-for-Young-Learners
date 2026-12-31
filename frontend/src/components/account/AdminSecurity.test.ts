import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { requestVerification, securityText, verification } from '@/api/adminSecurity'
import { i18n } from '@/plugins/i18n'
import { apiStatusError } from '@/test/helpers'
import AdminRecovery from './AdminRecovery.vue'
import AdminSecurity from './AdminSecurity.vue'
import AdminStepUp from './AdminStepUp.vue'

const { get, post, clear, replace } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  clear: vi.fn(),
  replace: vi.fn(),
}))
vi.mock('@/api/request', () => ({ apiGet: get, apiPost: post }))
vi.mock('vue-router', () => ({ useRouter: () => ({ replace }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ clearSessionInAllTabs: clear }) }))
const globalOptions = {
  stubs: {
    AppOverlay: { props: ['open'], template: '<section v-if="open"><slot/><slot name="footer"/></section>' },
    ConfirmDialog: { emits: ['confirm'], template: '<button class="confirm" @click="$emit(\'confirm\')"/>' },
  },
}
function ticket() {
  return { enrollmentToken: crypto.randomUUID(), manualKey: crypto.randomUUID(), recoveryCodes: [crypto.randomUUID()] }
}
beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  vi.useRealTimers()
  verification.value?.(false)
  i18n.global.locale.value = 'en'
})

describe('administrator security controls', () => {
  it.each(['en', 'ms', 'zh-CN'] as const)('requires offline custody and clears secrets in %s', async (language) => {
    i18n.global.locale.value = language
    const result = ticket()
    const ui = mount(AdminRecovery, { global: globalOptions })
    await ui.get('button').trigger('click')
    expect(ui.findAll('option')).toHaveLength(4)
    post.mockResolvedValueOnce(result).mockResolvedValueOnce(null)
    await ui.get('form').trigger('submit')
    await flushPromises()
    expect(ui.find('.private-kit').exists()).toBe(true)
    await ui.get('form').trigger('submit')
    expect(post).toHaveBeenCalledTimes(1)
    await ui.get('[type="checkbox"]').setValue(true)
    expect(ui.text().includes(result.manualKey)).toBe(false)
    await ui.get('form').trigger('submit')
    await flushPromises()
    expect(Object.keys(post.mock.calls[1]![1]).sort()).toEqual(['action', 'enrollmentToken', 'otp', 'recoveryCode'])
    expect(ui.get('[role="status"]').text()).toBe(securityText.value.done)
    await ui.get('.btn-secondary').trigger('click')
    expect(ui.emitted('changed')).toHaveLength(1)
    ui.unmount()
  })
  it('clears the visible kit when the pending verification expires', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ui = mount(AdminRecovery, { global: globalOptions, props: { enrolled: true } })
    await ui.get('button').trigger('click')
    expect(ui.get('select').element.value).toBe('REPLACE')
    post.mockResolvedValueOnce(ticket())
    await ui.get('form').trigger('submit')
    await nextTick()
    expect(ui.find('.private-kit').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(600000)
    expect(ui.find('.private-kit').exists()).toBe(false)
    ui.unmount()
  })
  it('clears identifying inputs on mode changes and rate limiting', async () => {
    const ui = mount(AdminRecovery, { global: globalOptions })
    await ui.get('button').trigger('click')
    await ui.get('[type="password"]').setValue(crypto.randomUUID())
    await ui.get('select').setValue('RESCUE')
    expect(ui.findAll<HTMLInputElement>('input').every((x) => !x.element.value)).toBe(true)
    await ui.get('select').setValue('PASSWORD')
    expect(ui.findAll('[type="password"]')).toHaveLength(4)
    post.mockRejectedValueOnce(apiStatusError(429, ''))
    await ui.get('form').trigger('submit')
    await flushPromises()
    expect(ui.get('[role="alert"]').text()).toBe(securityText.value.limited)
    ui.unmount()
  })
  it('permits only one pending action and requires a successful server response', async () => {
    const result = requestVerification()
    expect(await requestVerification()).toBe(false)
    const ui = mount(AdminStepUp, { global: globalOptions })
    post.mockRejectedValueOnce(apiStatusError(403, '')).mockResolvedValueOnce(null)
    await ui.get('form').trigger('submit')
    await flushPromises()
    expect(ui.get('[role="alert"]').text()).toBe(securityText.value.error)
    expect(verification.value).not.toBeNull()
    await ui.get('form').trigger('submit')
    expect(await result).toBe(true)
    ui.unmount()
  })
  it('identifies one remaining administrator and prompts before revoking a peer', async () => {
    const now = new Date().toISOString()
    const current = { started: now, seen: now, ref: 'current', current: true, label: 'Edge' }
    const data = {
      enrolled: true,
      configured: true,
      readyAdmins: 1,
      remaining: 2,
      expires: now,
      sessions: [current, { ...current, current: false, ref: 'other' }],
    }
    get.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, sessions: [current] })
    const ui = mount(AdminSecurity, { global: globalOptions })
    await flushPromises()
    expect(ui.text()).toContain(securityText.value.alone)
    expect(ui.text()).toContain(securityText.value.renew)
    expect(ui.findAll('.session button')).toHaveLength(1)
    expect(ui.get('.session button').attributes('aria-label')).toContain('Revoke session · Edge')
    expect(ui.get('.session button').text()).not.toMatch(/Sign out/)
    await ui.get('.session button').trigger('click')
    expect(post).not.toHaveBeenCalled()
    await ui.get('.confirm').trigger('click')
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/admin/security/revoke', { ref: 'other' })
    expect(ui.findAll('.session')).toHaveLength(1)
    ui.getComponent(AdminRecovery).vm.$emit('changed')
    expect(clear).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith({ name: 'auth' })
    ui.unmount()
  })
})
