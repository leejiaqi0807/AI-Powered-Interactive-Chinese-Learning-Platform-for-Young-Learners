import { describe, expect, it } from 'vitest'

import { accountTone, adminReportTone, adminSupportTone, aiFeatureLabel, contentStatusTone } from './adminDisplay'

describe('aiFeatureLabel', () => {
  it('names a feature through the page translator', () => {
    const translate = (key: string) => `[${key}]`

    expect(aiFeatureLabel(translate, 'CHAT_TUTOR')).toBe('[opsLabels.aiFeatures.CHAT_TUTOR]')
    expect(aiFeatureLabel(translate, 'QUIZ_DRAFT')).toBe('[opsLabels.aiFeatures.QUIZ_DRAFT]')
  })
})

describe('admin status tones', () => {
  it('marks work that waits for an admin strong, a positive end success, and what is inactive or not live outline', () => {
    expect(adminSupportTone('OPEN')).toBe('strong')
    expect(adminSupportTone('ANSWERED')).toBe('info')
    expect(adminSupportTone('SOLVED')).toBe('success')

    expect(adminReportTone('PENDING_REVIEW')).toBe('strong')
    expect(adminReportTone('RESOLVED')).toBe('success')
    expect(adminReportTone('DISMISSED')).toBe('neutral')

    expect(accountTone(true)).toBe('success')
    expect(accountTone(false)).toBe('outline')
    expect(contentStatusTone('PUBLISHED')).toBe('success')
    expect(contentStatusTone('DRAFT')).toBe('outline')
    expect(contentStatusTone('ARCHIVED')).toBe('outline')
  })
})
