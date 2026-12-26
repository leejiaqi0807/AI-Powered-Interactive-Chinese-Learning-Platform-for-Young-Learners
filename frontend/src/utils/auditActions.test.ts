import { describe, expect, it } from 'vitest'

import { auditActionMessages } from '@/plugins/auditActionMessages'
import type { AuditCategory } from '@/types/ops'

import { auditActionLabel, auditCategoryLabel } from './auditActions'

function message(key: string): string {
  const [namespace, group, name] = key.split('.')
  expect(namespace).toBe('auditActions')
  const messages: Record<string, Record<string, string>> = auditActionMessages.en
  const value = group && name && messages[group]?.[name]
  if (!value) throw new Error(`Missing audit message for ${key}`)
  return value
}

describe('audit action labels', () => {
  it.each(
    Object.entries({
      ACCOUNT_CREATED: 'Account created',
      ACCOUNT_DELETED: 'Account deleted by its owner',
      EMAIL_CONFIRMED: 'Email address confirmed',
      EMAIL_CHANGED: 'Email address changed',
      EMAIL_CHANGE_CANCELLED: 'Email change cancelled',
      ADMIN_USER_DEACTIVATE: 'Account deactivated',
      ADMIN_INVITE_SENT: 'Admin invited',
      ADMIN_INVITE_CANCELLED: 'Admin invite cancelled',
      ADMIN_INVITE_RESTORED: 'Admin invite restored',
      SUPPORT_REPLY_SENT: 'Support reply sent',
      SUPPORT_REQUEST_REOPENED: 'Support request reopened',
      ADMIN_PLATFORM_SETTINGS_UPDATED: 'AI settings updated',
      ADMIN_AI_PROVIDER_UPDATE: 'AI provider settings changed',
      ADMIN_AI_PROVIDER_APPLY_ALL: 'AI provider settings copied to all text features',
      // A decision on a report names itself (A5.08).
      AI_RESPONSE_REPORT_RESOLVED: 'AI report resolved',
      AI_RESPONSE_REPORT_DISMISSED: 'AI report dismissed',
    }),
  )('names what happens to accounts, support requests and the AI (%s)', (action, label) => {
    expect(auditActionLabel(message, action)).toBe(label)
  })

  it.each(
    Object.entries({
      ADMIN_CLASS_CREATE: 'Class created',
      ADMIN_CLASS_EDIT: 'Class edited',
      ADMIN_CLASS_UNIT_ADD: 'Unit added',
      ADMIN_CLASS_UNIT_RENAME: 'Unit renamed',
      ADMIN_CLASS_PUBLISH: 'Class published',
      ADMIN_CLASS_ARCHIVE: 'Class archived',
      ADMIN_CLASS_RESTORE: 'Class restored',
      ADMIN_CLASS_DELETE: 'Draft class deleted',
      ADMIN_LESSON_PUBLISH: 'Lesson published',
      ADMIN_LESSON_EDIT: 'Lesson edited',
      ADMIN_LESSON_ARCHIVE: 'Lesson archived',
      ADMIN_LESSON_RESTORE: 'Lesson restored',
    }),
  )('names what admins do to classes and lessons (%s)', (action, label) => {
    expect(auditActionLabel(message, action)).toBe(label)
  })

  it.each(
    Object.entries({
      PRACTICE_SET_CREATE: 'Practice activity created',
      PRACTICE_SET_UPDATE: 'Practice activity edited',
      PRACTICE_SET_PUBLISH: 'Practice activity published',
      PRACTICE_SET_UNPUBLISH: 'Practice activity unpublished',
      PRACTICE_SET_ARCHIVE: 'Practice activity archived',
      PRACTICE_SET_RESTORE: 'Practice activity restored',
      LEVEL_CHECK_QUESTION_UPDATE: 'Level check question edited',
      LEVEL_CHECK_QUESTION_PUBLISH: 'Level check question published',
      LEVEL_CHECK_QUESTION_UNPUBLISH: 'Level check question unpublished',
    }),
  )('names the learning content changes as the audit log rules call them (A5.08) (%s)', (action, label) => {
    expect(auditActionLabel(message, action)).toBe(label)
  })

  it('has a label for every category', () => {
    const categories: AuditCategory[] = ['ACCOUNT', 'CONTENT', 'AI', 'SUPPORT', 'SYSTEM']
    expect(categories.map((category) => auditCategoryLabel(message, category))).toEqual([
      'Account',
      'Content',
      'AI',
      'Support',
      'System',
    ])
  })
})
