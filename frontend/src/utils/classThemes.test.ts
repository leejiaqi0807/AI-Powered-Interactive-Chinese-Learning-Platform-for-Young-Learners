import { afterEach, describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'

import { classThemeLabel } from './classThemes'

describe('classThemeLabel', () => {
  afterEach(() => (i18n.global.locale.value = 'en'))

  it.each([
    ['en', ['Travel', 'Work and career', 'Study or exchange', 'Daily life', 'Personal interest']],
    ['ms', ['Melancong', 'Kerja dan kerjaya', 'Belajar atau pertukaran', 'Kehidupan harian', 'Minat peribadi']],
    ['zh-CN', ['旅行', '工作和事业', '学习或交换', '日常生活', '个人兴趣']],
  ] as const)('names the installed themes in %s', (locale, labels) => {
    i18n.global.locale.value = locale
    const stored = ['Travel', 'Work and career', 'Study or exchange', 'Daily life', 'Personal interest']
    expect(stored.map(classThemeLabel)).toEqual(labels)
  })

  it('keeps a theme the platform did not install as it was written', () => {
    i18n.global.locale.value = 'zh-CN'
    expect(classThemeLabel('Business banquets')).toBe('Business banquets')
  })
})
