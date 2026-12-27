import { isRecord } from './isRecord'
import { isRecordId } from './recordId'

export const storageKeys = {
  language: 'mandarin-spark.language',
  /** Written when a tab starts an access-token refresh, so the other tabs learn the refresh cookie may rotate. */
  refreshMarker: 'mandarin-spark.refresh-started',
  /** Changes with every sign-in: the shared refresh cookie is that sign-in's from then on. */
  signInMarker: 'mandarin-spark.signed-in',
  /** Names the kind of data a tab has changed (composables/dataChanges.ts). The others read it again from the API. */
  changeMarker: 'mandarin-spark.data-changed',
  /** Written on an explicit sign-in (the account id) or sign-out (null), so the other tabs follow (stores/auth.ts). */
  sessionOwner: 'mandarin-spark.session-owner',
  /** Marks the account whose e-mail change waits for the link: its address may stop signing in at any moment. */
  emailChange: 'mandarin-spark.email-change',
} as const

export function safeGetItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    // With blocked site data, `window.localStorage` itself throws.
    return null
  }
}

export function safeSetItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage may be blocked or full; callers treat persistence as best-effort.
  }
}

export function safeRemoveItem(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // As above: persistence is best-effort.
  }
}

/** An account id means signed in, null means explicitly signed out, and undefined means no readable announcement. */
export function sessionOwner(announcement = safeGetItem(storageKeys.sessionOwner)): number | null | undefined {
  if (!announcement) return undefined
  try {
    const data: unknown = JSON.parse(announcement)
    if (!isRecord(data)) return undefined
    const { userId } = data
    return isRecordId(userId) || userId === null ? userId : undefined
  } catch {
    return undefined
  }
}

/** Tells the browser's other tabs that this tab signed an account in (its id) or signed out (null). */
export function announceSessionOwner(userId: number | null): void {
  // The time makes every announcement a change, so the other tabs hear a second sign-in of the same account too.
  safeSetItem(storageKeys.sessionOwner, JSON.stringify({ userId, at: Date.now() }))
}

/** Another tab can receive its sign-in cookie before it announces the account that now owns it. */
export function watchSignIns(): () => boolean {
  const latest = safeGetItem(storageKeys.signInMarker)
  return () => safeGetItem(storageKeys.signInMarker) !== latest
}
