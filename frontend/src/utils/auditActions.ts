/**
 * How the admin audit log shows an entry: the action's name (full keys of `auditActionMessages`, namespace
 * `auditActions`), one for every action the backend writes, and its category label. The log keeps what others
 * can notice (A5.08): publish, unpublish, archive, restore and delete, new classes and practice activities, edits of
 * published content, accounts, AI settings and report decisions; edits of drafts are not logged.
 */
import { auditActionMessages } from '@/plugins/auditActionMessages'
import type { Translate } from '@/plugins/i18n'
import type { AppLanguage } from '@/types/api'
import type { AuditCategory, AuditEntry } from '@/types/ops'
import { accountName } from '@/utils/accountName'

/**
 * The name of an audit action. `t` is the page's translate function, whose scope mounts `auditActionMessages` under
 * `auditActions`.
 */
export function auditActionLabel(t: Translate, actionType: string): string {
  return Object.hasOwn(auditActionMessages.en.action, actionType) ? t(`auditActions.action.${actionType}`) : actionType
}

/** Who did it; null for the system. */
export function auditActorName(t: Translate, entry: AuditEntry): string | null {
  return entry.actorName === null ? entry.actorEmail : accountName(t, entry.actorName)
}

/** What an entry is about, in words. The target of an AI provider change is stored as the feature's key. */
export function auditTargetLabel(t: Translate, entry: AuditEntry): string | null {
  const label = entry.targetLabel
  if (!label) return label
  return entry.actionType.startsWith('ADMIN_AI_PROVIDER') && Object.hasOwn(auditActionMessages.en.aiFeature, label)
    ? t(`auditActions.aiFeature.${label}`)
    : accountName(t, label)
}

/** The stored codes whose name in the reader's language contains `text`: the search then finds what the log shows. */
export function matchingAuditCodes(
  t: Translate,
  kind: 'action' | 'aiFeature',
  text: string,
  locale: AppLanguage,
): string | undefined {
  const wanted = text.trim().toLocaleLowerCase(locale)
  if (!wanted) return undefined
  const codes = Object.keys(auditActionMessages.en[kind]).filter((code) =>
    t(`auditActions.${kind}.${code}`).toLocaleLowerCase(locale).includes(wanted),
  )
  return codes.join(',') || undefined
}

/** The name of an audit category, with the same `t`. */
export function auditCategoryLabel(t: Translate, category: AuditCategory): string {
  return t(`auditActions.category.${category}`)
}
