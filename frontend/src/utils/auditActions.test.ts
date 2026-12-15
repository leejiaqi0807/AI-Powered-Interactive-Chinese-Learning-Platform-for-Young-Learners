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

function knownActionLabel(action: string): string {
  expect(Object.hasOwn(auditActionMessages.en.action, action), action).toBe(true)
  return auditActionLabel(message, action)
}

describe('audit action labels', () => {
  it('names the account, support and AI actions with full keys of the bundle', () => {
    for (const action of [
      'ACCOUNT_CREATED',
      'ADMIN_INVITE_SENT',
      'ACCOUNT_DELETED',
      'EMAIL_CHANGED',
      'EMAIL_CONFIRMED',
      'SUPPORT_REPLY_SENT',
      'SUPPORT_REQUEST_REOPENED',
    ]) {
      expect(knownActionLabel(action), action).toEqual(expect.any(String))
    }
    expect(knownActionLabel('ADMIN_USER_DEACTIVATE')).toBe('Account deactivated')
    expect(knownActionLabel('ADMIN_INVITE_CANCELLED')).toBe('Admin invite cancelled')
    expect(knownActionLabel('ADMIN_PLATFORM_SETTINGS_UPDATED')).toBe('AI settings updated')
    expect(knownActionLabel('ADMIN_AI_PROVIDER_UPDATE')).toBe('AI provider settings changed')
    expect(knownActionLabel('ADMIN_AI_PROVIDER_APPLY_ALL')).toBe('AI provider settings copied to all text features')
    // A decision on a report names itself (A5.08).
    expect(knownActionLabel('AI_RESPONSE_REPORT_RESOLVED')).toBe('AI report resolved')
    expect(knownActionLabel('AI_RESPONSE_REPORT_DISMISSED')).toBe('AI report dismissed')
    expect(knownActionLabel('EMAIL_CHANGE_CANCELLED')).toBe('Email change cancelled')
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
    expect(knownActionLabel(action)).toBe(label)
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
      ADMIN_INVITE_RESTORED: 'Admin invite restored',
    }),
  )('names the learning content changes as the audit log rules call them (A5.08) (%s)', (action, label) => {
    expect(knownActionLabel(action)).toBe(label)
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
