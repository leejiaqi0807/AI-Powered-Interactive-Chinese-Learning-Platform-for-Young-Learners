export const storageKeys = {
  language: 'mandarin-spark.language',
  /** Written when a tab starts an access-token refresh, so the other tabs learn the refresh cookie may rotate. */
  refreshMarker: 'mandarin-spark.refresh-started',
  /** A change signal only. Other tabs read their own counts from the API. */
  progressMarker: 'mandarin-spark.progress-changed',
  /** Written on an explicit sign-in (the account id) or sign-out (null), so the other tabs follow (stores/auth.ts). */
  sessionOwner: 'mandarin-spark.session-owner',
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

/** An account id means signed in, null means explicitly signed out, and undefined means no readable announcement. */
export function sessionOwner(announcement = safeGetItem(storageKeys.sessionOwner)): number | null | undefined {
  if (!announcement) return undefined
  try {
    const userId: unknown = JSON.parse(announcement)?.userId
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
