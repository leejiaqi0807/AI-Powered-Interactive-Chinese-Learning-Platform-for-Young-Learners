/**
 * How the admin audit log shows an entry: the action's name (full keys of `auditActionMessages`, namespace
 * `auditActions`), one for every action the backend writes, and its category label. The log keeps what others
 * can notice (A5.08): publish, unpublish, archive, restore and delete, new classes and practice activities, edits of
 * published content, accounts, AI settings and report decisions; edits of drafts are not logged.
 */
import { auditActionMessages } from '@/plugins/auditActionMessages'
import type { Translate } from '@/plugins/i18n'
import type { AuditCategory } from '@/types/ops'

/**
 * The name of an audit action. `t` is the page's translate function, whose scope mounts `auditActionMessages` under
 * `auditActions`.
 */
export function auditActionLabel(t: Translate, actionType: string): string {
  return Object.hasOwn(auditActionMessages.en.action, actionType) ? t(`auditActions.action.${actionType}`) : actionType
}

/** The name of an audit category, with the same `t`. */
export function auditCategoryLabel(t: Translate, category: AuditCategory): string {
  return t(`auditActions.category.${category}`)
}
