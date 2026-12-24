import { onBeforeUnmount, onMounted, readonly, ref, watch } from 'vue'

import { safeSetItem, storageKeys } from '@/utils/storage'

const version = ref(0)
const changes = {
  progress: ref(0),
  answers: ref(0),
  study: ref(0),
  ai: ref(0),
  notifications: ref(0),
  day: ref(0),
  resume: ref(0),
}
type Change = keyof typeof changes
export const progressVersion = readonly(version)

/**
 * Signals that something the shell shows changed without a change of page (a learner's XP or streak, an admin's queue
 * counts), so the views that show it, such as the dashboard layout, can load it again.
 */
export function notifyProgressChanged(): void {
  version.value += 1
  notifyOtherTabs('progress')
}

/** The sending page applies its own receipt. Only other tabs need to re-read it. */
export function notifyOtherTabs(change: Exclude<Change, 'day' | 'resume'>): void {
  safeSetItem(storageKeys.progressMarker, `${change}:${Date.now()}-${Math.random()}`)
}

// Receiving a change must never send it back. No answers, scores or account details cross tabs.
export function receiveProgressChange(marker = ''): void {
  const kind = marker.split(':', 1)[0]
  const change = kind === 'study' || kind === 'answers' || kind === 'ai' || kind === 'notifications' ? kind : 'progress'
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
    if (since === undefined || Date.now() - since < 60000 || !active()) return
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
