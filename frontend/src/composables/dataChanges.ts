/**
 * Tells the open views, in this tab and in the browser's other ones, that data has changed, so that each reads again
 * what it shows. Only the kind of data is passed on.
 */
import { computed, onBeforeUnmount, onMounted, readonly, ref, watch } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { safeSetItem, storageKeys } from '@/utils/storage'

const version = ref(0)
const shared = {
  profile: ref(0),
  confirmation: ref(0),
  preferences: ref(0),
  progress: ref(0),
  answers: ref(0),
  study: ref(0),
  support: ref(0),
  ai: ref(0),
  checks: ref(0),
  memory: ref(0),
  reports: ref(0),
  notifications: ref(0),
}
const changes = {
  ...shared,
  day: ref(0),
  resume: ref(0),
}
type SharedChange = keyof typeof shared
type Change = keyof typeof changes
export const progressVersion = readonly(version)
/** Requests started before a day rollover cannot supply today's date. */
export const platformDayVersion = readonly(changes.day)
/** Shared study settings can outlive their views. Include changes received while no view was listening. */
export const studyVersion = computed(() => changes.study.value + changes.resume.value)

/**
 * Signals that something the shell shows changed without a change of page (a learner's XP or streak, an admin's queue
 * counts), so the views that show it, such as the dashboard layout, can load it again.
 */
export function notifyProgressChanged(): void {
  version.value += 1
  notifyOtherTabs('progress')
}

/** The sending page applies its own receipt. Only other tabs need to re-read it. */
export function notifyOtherTabs(change: SharedChange): void {
  safeSetItem(storageKeys.changeMarker, `${change}:${Date.now()}-${Math.random()}`)
}

/**
 * Ask other views to reload after a write or a lost reply. The sender handles its own result while current.
 * If it has already closed, the next page may have loaded before the request settled.
 */
export function notifyDataChanged(
  change: Exclude<SharedChange, 'notifications'>,
  session: number,
  { current, notificationsChanged }: { current: boolean; notificationsChanged?: boolean },
): void {
  if (session !== getAuthSessionVersion()) return
  if (change === 'progress') notifyProgressChanged()
  else notifyOtherTabs(change)
  if (!current) changes[change].value += 1
  if (notificationsChanged) {
    refreshNotifications()
    notifyOtherTabs('notifications')
  }
}

function isSharedChange(kind: string): kind is SharedChange {
  return Object.hasOwn(shared, kind)
}

// Receiving a change must never send it back. No answers, scores or account details cross tabs.
export function receiveDataChange(marker = ''): void {
  const [kind = ''] = marker.split(':', 1)
  const change = isSharedChange(kind) ? kind : 'progress'
  changes[change].value += 1
  if (change === 'progress') version.value += 1
}

// The day boundary is tracked separately by every tab. It must not be written back to storage.
export function refreshPlatformDay(): void {
  version.value += 1
  changes.day.value += 1
}

/**
 * The bell, clicked on the notifications page itself: there is no page to open, only the latest feed to read. Also after
 * something the user did that takes a notice away.
 */
export function refreshNotifications(): void {
  changes.notifications.value += 1
}

/** A long absence can hide updates from another device, even without a storage event. */
export function useDashboardResume(active: () => boolean): void {
  let hiddenAt: number | undefined
  function visibilityChanged() {
    if (document.hidden) {
      hiddenAt ??= Date.now()
      return
    }
    const since = hiddenAt
    hiddenAt = undefined
    if (since === undefined || Date.now() - since < 60_000 || !active()) return
    version.value += 1
    changes.resume.value += 1
  }
  onMounted(() => {
    visibilityChanged()
    document.addEventListener('visibilitychange', visibilityChanged)
  })
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', visibilityChanged))
}

/** A single re-read per view even when the tab wakes up on a new platform day. */
export function onDataChange(kinds: Change[], ...refresh: (() => void)[]): void {
  watch(
    kinds.map((kind) => changes[kind]),
    () => {
      for (const reload of refresh) reload()
    },
  )
}
