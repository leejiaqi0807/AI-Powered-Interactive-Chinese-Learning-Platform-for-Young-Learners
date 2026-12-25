import { isRecord } from './isRecord'

export const storageKeys = {
  language: 'mandarin-spark.language',
  /** Written when a tab starts an access-token refresh, so the other tabs learn the refresh cookie may rotate. */
  refreshMarker: 'mandarin-spark.refresh-started',
  /** Changes with every sign-in: the shared refresh cookie is that sign-in's from then on. */
  signInMarker: 'mandarin-spark.signed-in',
  /** A change signal only. Other tabs read their own counts from the API. */
  progressMarker: 'mandarin-spark.progress-changed',
  /** Written on an explicit sign-in (the account id) or sign-out (null), so the other tabs follow (stores/auth.ts). */
  sessionOwner: 'mandarin-spark.session-owner',
  /** The account id while its e-mail change waits for the link: its address may stop signing in at any moment. */
  emailChange: 'mandarin-spark.email-change',
} as const

/** The browser's storage, or null where reading it throws (e.g. blocked site data). */
function browserStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function safeGetItem(key: string, storage = browserStorage()): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function safeSetItem(key: string, value: string, storage = browserStorage()): void {
  try {
    storage?.setItem(key, value)
  } catch {
    // Storage may be blocked or full; callers treat persistence as best-effort.
  }
}

export function safeRemoveItem(key: string): void {
  try {
    browserStorage()?.removeItem(key)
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
    return (typeof userId === 'number' && Number.isSafeInteger(userId) && userId > 0) || userId === null
      ? userId
      : undefined
  } catch {
    return undefined
  }
}

/** Tells the browser's other tabs that this tab signed an account in (its id) or signed out (null). */
export function announceSessionOwner(userId: number | null): void {
  // The time makes every announcement a change, so the other tabs hear a second sign-in of the same account too.
  safeSetItem(storageKeys.sessionOwner, JSON.stringify({ userId, at: Date.now() }))
}
