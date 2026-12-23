import type { Translate } from '@/plugins/i18n'

/** The name the server gives an account once its owner has deleted it (AccountDeletionService). */
const DELETED_ACCOUNT = 'Deleted account'

/** The name of an account in the admin pages: a deleted account has none of its own, so it follows the language. */
export function accountName(t: Translate, name: string): string {
  return name === DELETED_ACCOUNT ? t('common.deletedAccount') : name
}
