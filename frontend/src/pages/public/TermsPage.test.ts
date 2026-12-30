import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-router', async () => (await import('@/test/helpers')).staticPageRouter)

import TermsPage from './TermsPage.vue'

describe('TermsPage', () => {
  it('has its five sections and says when the terms last changed', () => {
    const wrapper = mount(TermsPage)

    expect(wrapper.findAll('.public-rail-link').map((link) => link.text())).toEqual([
      '1.Accounts and roles',
      '2.Learning content and AI support',
      '3.Classes are free',
      '4.Safe use',
      '5.Support and changes',
    ])
    expect(wrapper.get('.page-title-copy h1 + p').text()).toBe(
      'Review draft · 30 December 2026 · P05-2026-12-30.1 · Not in force',
    )
  })

  it('asks for respect in messages to support and in AI chats, the places where learners write to someone', () => {
    const wrapper = mount(TermsPage)

    expect(wrapper.get('#terms-safety').text()).toContain('Be respectful in messages to support and in AI chats.')
  })
})
