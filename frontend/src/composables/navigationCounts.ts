import type { InjectionKey, Ref } from 'vue'

import type { NotificationUnreadCountResponse } from '@/types/api'

/** The admin AI tabs show the shell's current report count after a successful load. */
export const aiReportCountKey: InjectionKey<Readonly<Ref<number | null>>> = Symbol('aiReportCount')

/** The bell and the notifications page use the same account-wide unread count. */
export const unreadNotificationsKey: InjectionKey<{
  readonly data: Ref<NotificationUnreadCountResponse | null>
  readonly error: Readonly<Ref<string | null>>
  readonly reload: () => Promise<void>
}> = Symbol('unreadNotifications')
