import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import { useLocalMessages } from './useLocalMessages'

function translationProbe(bundles: Parameters<typeof useLocalMessages>[0], keys: string[]) {
  return defineComponent({
    setup() {
      const { t } = useLocalMessages(bundles)
      return () => h('p', keys.map((key) => t(key)).join(' '))
    },
  })
}

describe('useLocalMessages', () => {
  it('merges split namespaces in order without changing earlier translations', () => {
    const first = { nested: { title: 'Title', save: 'Save' }, action: 'Old' }
    const next = { nested: { save: 'Apply' }, action: { done: 'Done' } }
    const i18n = createI18n({ legacy: false, locale: 'en' })
    const probe = translationProbe(
      {
        page: [
          { en: first, ms: first, 'zh-CN': first },
          { en: next, ms: next, 'zh-CN': next },
        ],
      },
      ['page.nested.title', 'page.nested.save', 'page.action.done'],
    )
    const wrapper = mount(probe, { global: { plugins: [i18n] } })
    expect(wrapper.text()).toBe('Title Apply Done')
    expect(first).toEqual({ nested: { title: 'Title', save: 'Save' }, action: 'Old' })
  })

  it('resolves local and global keys and warns only about a key that is missing everywhere', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const i18n = createI18n({
      legacy: false,
      locale: 'ms',
      fallbackLocale: 'en',
      messages: { en: { nav: { help: 'Help' } }, ms: { nav: { help: 'Bantuan' } } },
    })
    const probe = translationProbe({ page: { en: { hi: 'Hi' }, ms: { hi: 'Hai' }, 'zh-CN': { hi: '你好' } } }, [
      'page.hi',
      'nav.help',
      'nowhere.key',
    ])
    const wrapper = mount(probe, { global: { plugins: [i18n] } })

    expect(wrapper.text()).toBe('Hai Bantuan nowhere.key')
    const warnings = warn.mock.calls.map((call) => String(call[0]))
    expect(warnings.filter((text) => text.includes("'nav.help'"))).toEqual([])
    expect(warnings.some((text) => text.includes("'nowhere.key'"))).toBe(true)
  })
})
