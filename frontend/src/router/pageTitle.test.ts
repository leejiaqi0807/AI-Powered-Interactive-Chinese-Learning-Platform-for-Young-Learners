import { describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { pageTitleMessages } from '@/plugins/pageTitleMessages'

import { applyDocumentTitle } from './pageTitle'
import { router } from './index'

describe('localised browser tab titles (FRLANG02)', () => {
  it('has a title for every named route in every language', () => {
    const routeNames = router
      .getRoutes()
      .map((record) => record.name)
      .filter((name): name is string => typeof name === 'string')
    expect(routeNames.length).toBeGreaterThan(30)

    // Key parity and non-empty text in every locale are checked for every bundle in messageBundles.test.ts.
    expect(Object.keys(pageTitleMessages.en).sort()).toEqual([...routeNames].sort())
    for (const name of routeNames)
      expect(pageTitleMessages.en[name as keyof typeof pageTitleMessages.en], name).toBeTruthy()
  })

  it('writes the route title in the current i18n language with the brand name', () => {
    const titleIn = (locale: 'en' | 'ms' | 'zh-CN', name: string | undefined) => {
      i18n.global.locale.value = locale
      applyDocumentTitle({ name })
      return document.title
    }
    expect(titleIn('en', 'admin-users')).toBe('Users | MandarinSpark')
    expect(titleIn('ms', 'admin-users')).toBe('Pengguna | MandarinSpark')
    expect(titleIn('zh-CN', 'admin-users')).toBe('用户 | MandarinSpark')
    expect(titleIn('zh-CN', 'student-classes')).toBe('我的课堂 | MandarinSpark')
    expect(titleIn('zh-CN', 'landing')).toBe('MandarinSpark')
  })

  it.each([
    ['en', 'Revision', 'Practice'],
    ['ms', 'Ulang kaji', 'Latihan'],
    ['zh-CN', '复习', '练习'],
  ] as const)('names both the Revision list and its player in %s', (language, revision, practice) => {
    i18n.global.locale.value = language
    applyDocumentTitle({ name: 'student-practice', params: { type: 'revision' } })
    expect(document.title).toBe(`${revision} | MandarinSpark`)
    applyDocumentTitle({ name: 'student-practice-review' })
    expect(document.title).toBe(`${revision} | MandarinSpark`)
    applyDocumentTitle({ name: 'student-practice', params: { type: 'matching' } })
    expect(document.title).toBe(`${practice} | MandarinSpark`)
  })

  it('names the selected account tab in the active language', () => {
    const registration = { name: 'auth', query: { tab: 'register' } }
    i18n.global.locale.value = 'en'
    applyDocumentTitle(registration)
    expect(document.title).toBe('Create account | MandarinSpark')
    i18n.global.locale.value = 'zh-CN'
    applyDocumentTitle(registration)
    expect(document.title).toBe('创建账号 | MandarinSpark')
    applyDocumentTitle({ name: 'auth' })
    expect(document.title).toBe('登录 | MandarinSpark')
  })

  it('falls back to the brand name for a route without a title', () => {
    i18n.global.locale.value = 'ms'
    applyDocumentTitle({ name: 'unknown-route' })
    expect(document.title).toBe('MandarinSpark')
    applyDocumentTitle({ name: 'constructor' })
    expect(document.title).toBe('MandarinSpark')
    applyDocumentTitle({ name: undefined })
    expect(document.title).toBe('MandarinSpark')
  })
})
