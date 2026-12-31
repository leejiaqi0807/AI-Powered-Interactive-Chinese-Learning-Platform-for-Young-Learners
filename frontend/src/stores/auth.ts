import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

import {
  bearer,
  getAccessToken,
  getAuthSessionVersion,
  invalidateAuthSession,
  refreshAccessToken,
  requireCurrentSession,
  setAccessToken,
  withSessionCookie,
} from '@/api/http'
import { accountOpsApi } from '@/api/ops'
import { authApi } from '@/api/services'
import { onDataChange } from '@/composables/dataChanges'
import { applyPreferredLanguage } from '@/plugins/i18n'
import type { AppLanguage, CurrentUserResponse, UserRole } from '@/types/api'
import { apiErrorStatus } from '@/utils/apiError'
import {
  announceSessionOwner,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
  sessionOwner,
  storageKeys,
  watchSignIns,
} from '@/utils/storage'

interface LanguageQueue {
  next: AppLanguage | null
  saving: Promise<void> | null
}

interface SignInAnnouncement {
  userId: number
}

/**
 * Marks an account's address as about to change, without writing the address itself to the browser. Once the change is
 * confirmed the account has another address, so the mark no longer matches it.
 */
function emailChangeMark({ id, email }: CurrentUserResponse): string {
  const checksum = [...email].reduce((sum, letter) => (Math.imul(sum, 31) + letter.codePointAt(0)!) | 0, 0)
  return `${id}:${checksum}`
}

export const useAuthStore = defineStore('auth', () => {
  const currentUser = ref<CurrentUserResponse | null>(null)
  // A token alone is insufficient until /auth/me confirms the account.
  const isAuthenticated = computed(() => currentUser.value !== null)
  const loading = ref(false)
  /**
   * The address of the account whose session ended in this tab without a sign-out (it expired, or another tab signed
   * in): the sign-in page that follows starts with it. Kept in memory only; a sign-out forgets it.
   */
  const endedSessionEmail = ref<string | null>(null)
  /** The account of that session, also while its address is not offered (it waits for an e-mail change). */
  const endedAccountId = ref<number | null>(null)
  /**
   * The account another tab signed in while this tab shows none: the browser has a session this tab has not taken over
   * yet. The page on screen does so by itself (composables/useOtherTabSignIn.ts), or else the next page opened here.
   */
  const pendingSignIn = shallowRef<SignInAnnouncement | null>(null)
  const signedInElsewhere = computed(() => pendingSignIn.value?.userId ?? null)

  // Scoped to the Pinia store instance so separate apps never share in-flight promises.
  let bootstrapped = false
  let restoreInFlight: { announcement: SignInAnnouncement | null; promise: Promise<void> } | null = null
  let languageQueue: LanguageQueue = { next: null, saving: null }
  const unconfirmedLanguage = ref<AppLanguage | null>(null)
  // Increments only on actual session boundaries (clear/login/restore), never on in-place token rotation.
  let sessionGeneration = 0

  const roles = computed<readonly UserRole[]>(() => currentUser.value?.roles ?? [])
  const activeRole = computed<UserRole | null>(() => roles.value[0] ?? null)

  function clearSession(): void {
    sessionGeneration += 1
    if (currentUser.value) {
      const changing = safeGetItem(storageKeys.emailChange) === emailChangeMark(currentUser.value)
      endedSessionEmail.value = changing ? null : currentUser.value.email
      endedAccountId.value = currentUser.value.id
    }
    currentUser.value = null
    loading.value = false
    bootstrapped = true
    restoreInFlight = null
    // A pending save from this session must neither delay nor consume the next account's choices.
    languageQueue = { next: null, saving: null }
    unconfirmedLanguage.value = null
    setAccessToken(null)
  }

  /**
   * Ends the session here and in the browser's other tabs, which share the refresh cookie, when the server has already
   * ended the account's sessions itself (the account deleted, its password reset, its e-mail changed). Explicit
   * sign-out goes through `logout()` so an in-flight sign-out cannot clear a concurrent sign-in in another tab. Without
   * this announcement the other tabs would go on showing the account until their next refresh fails.
   */
  function clearSessionInAllTabs(): void {
    const userId = currentUser.value?.id ?? null
    clearSession()
    forgetSignedOutAccount(userId)
  }

  function forgetEndedSession(): void {
    endedSessionEmail.value = null
    endedAccountId.value = null
  }

  /** A delayed response can arrive after a different account claimed the shared browser session. */
  function forgetSignedOutAccount(userId: number | null): void {
    forgetEndedSession()
    const owner = sessionOwner()
    if (owner === undefined || owner === userId) {
      safeRemoveItem(storageKeys.emailChange)
      safeRemoveItem(storageKeys.changeMarker)
      announceSessionOwner(null)
    }
  }

  async function runRestore(followed: SignInAnnouncement | null): Promise<void> {
    // Keep the announcement through transport failures. A later sign-in can be for the very same account.
    const version = getAuthSessionVersion()
    const token = await refreshAccessToken()
    if (version !== getAuthSessionVersion()) return
    let user: CurrentUserResponse | null = null
    try {
      if (token) user = await authApi.me()
    } catch (reason) {
      if (version !== getAuthSessionVersion()) return
      const status = apiErrorStatus(reason)
      if (status !== 401 && status !== 403) {
        // A visitor has no confirmed account yet. Let the next refresh follow whichever account signs in.
        setAccessToken(null)
        throw reason
      }
    }
    if (version !== getAuthSessionVersion()) return
    const owner = sessionOwner()
    if (!user || (owner !== undefined && owner !== user.id)) {
      if (pendingSignIn.value === followed) pendingSignIn.value = null
      if (token) clearSession()
      else bootstrapped = true
      if (owner === null) forgetEndedSession()
      return
    }
    // A visitor adopting a cookie starts a new session. A late account recovery must not log it out.
    setAccessToken(token)
    currentUser.value = user
    pendingSignIn.value = null
    sessionGeneration += 1
    bootstrapped = true
    // As in the tab that signed in. A session that was there before keeps the language of this browser.
    if (followed) applyPreferredLanguage(user.preferredLanguage)
  }

  async function restoreSession(): Promise<void> {
    const announcement = pendingSignIn.value
    // An older profile read may still be finishing. Only follow the newest sign-in that remains unconfirmed.
    if (announcement && restoreInFlight && restoreInFlight.announcement !== announcement) {
      await restoreInFlight.promise.catch(() => undefined)
      if (pendingSignIn.value !== announcement || loading.value) return
    }
    // Concurrent navigations or maintenance retries share one refresh and one /auth/me hydration.
    if (!restoreInFlight) {
      const promise = runRestore(announcement).finally(() => {
        if (restoreInFlight?.promise === promise) restoreInFlight = null
      })
      restoreInFlight = { announcement, promise }
    }
    return restoreInFlight.promise
  }

  /** Restores the browser's session once per tab, and again when another tab has signed in since (`followOtherTab`). */
  async function bootstrap(followOtherTab = true): Promise<void> {
    // A failed follow must not turn a switch between sign-in forms into a fresh session check.
    const shouldRestore = pendingSignIn.value ? followOtherTab && !loading.value : !bootstrapped
    return shouldRestore ? restoreSession() : restoreInFlight?.promise
  }

  async function login(email: string, password: string, keepSignedIn: boolean, otp?: string): Promise<void> {
    clearSession()
    let version = getAuthSessionVersion()
    loading.value = true
    let issued: { superseded: () => boolean; previousAnnouncement: string | null } | undefined

    try {
      // The new cookie arrives before /me identifies its owner. Keep other tabs' cookie writes
      // queued until they can check the new account, even if they start during that interval.
      await withSessionCookie(async () => {
        requireCurrentSession(version)
        const { token } = await authApi.login({ email, password, keepSignedIn, ...(otp ? { otp } : {}) })
        requireCurrentSession(version)
        safeSetItem(storageKeys.signInMarker, `${Date.now()}-${Math.random()}`)
        issued = { superseded: watchSignIns(), previousAnnouncement: safeGetItem(storageKeys.sessionOwner) }
        setAccessToken(token)
        version = getAuthSessionVersion()

        const user = await authApi.me()
        requireCurrentSession(version)
        // Web Locks can be unavailable. A concurrent sign-in must confirm the same account.
        const announcement = safeGetItem(storageKeys.sessionOwner)
        const newOwner = announcement === issued.previousAnnouncement ? undefined : sessionOwner(announcement)
        if (newOwner !== user.id && (newOwner !== undefined || issued.superseded())) {
          throw new Error('The session changed in another tab.')
        }
        currentUser.value = user
        forgetEndedSession()
        pendingSignIn.value = null
        announceSessionOwner(user.id)

        // FRAUTH07: an explicit sign-in switches the interface to the account's preferred language.
        applyPreferredLanguage(user.preferredLanguage)
      })
    } catch (reason) {
      requireCurrentSession(version)
      // A failed profile load leaves this sign-in incomplete. Mark it signed out before attempting server cleanup
      // so a lost connection cannot restore it on reload. A newer sign-in in another tab owns the shared cookie.
      if (issued && !issued.superseded() && safeGetItem(storageKeys.sessionOwner) === issued.previousAnnouncement) {
        const { superseded } = issued
        announceSessionOwner(null)
        await withSessionCookie(async () => {
          if (version === getAuthSessionVersion() && !superseded()) await authApi.logout()
        }).catch(() => undefined)
        requireCurrentSession(version)
      }
      clearSession()
      throw reason
    } finally {
      if (version === getAuthSessionVersion()) loading.value = false
    }
  }

  /**
   * An e-mail change waits for its link, which can be opened on another device and ends every session: the sign-in page
   * must then not offer the old address, in any tab of this browser.
   */
  function setEmailChangePending(pending: boolean): void {
    if (!currentUser.value) return
    const mark = emailChangeMark(currentUser.value)
    if (pending) safeSetItem(storageKeys.emailChange, mark)
    else if (safeGetItem(storageKeys.emailChange) === mark) safeRemoveItem(storageKeys.emailChange)
  }

  // The storage event carries no personal data. Fetch only for the live session and discard older reads.
  let nameRevision = 0
  onDataChange(['profile', 'resume'], async () => {
    if (!currentUser.value) return
    const revision = ++nameRevision
    const version = getAuthSessionVersion()
    const user = await authApi.me().catch(() => null)
    if (user && revision === nameRevision) applySavedName(user, version)
  })

  /** A name save can arrive after a language switch or a new sign-in. */
  function applySavedName(user: CurrentUserResponse, expectedVersion: number): void {
    if (expectedVersion === getAuthSessionVersion() && currentUser.value?.id === user.id) {
      nameRevision++
      currentUser.value = { ...currentUser.value, fullName: user.fullName }
    }
  }

  /** Serialize language saves and coalesce pending choices to the last selection in the current session. */
  async function savePreferredLanguage(locale: AppLanguage): Promise<void> {
    if (!isAuthenticated.value) return
    const queue = languageQueue
    queue.next = locale
    queue.saving ??= saveQueuedChoices(queue)
    return queue.saving
  }

  async function saveQueuedChoices(queue: LanguageQueue): Promise<void> {
    try {
      while (queue === languageQueue && queue.next && currentUser.value) {
        const preferredLanguage = queue.next
        queue.next = null
        const id = currentUser.value.id
        const saved = await accountOpsApi.updateProfile({ preferredLanguage }).catch(() => null)
        // A password change meanwhile rotates the token of this same session: the answer still counts.
        if (queue !== languageQueue || currentUser.value?.id !== id) continue
        if (saved?.id === id && saved.preferredLanguage === preferredLanguage) {
          // Keep any name saved meanwhile on the Account page.
          unconfirmedLanguage.value = null
          currentUser.value = { ...currentUser.value, preferredLanguage }
        } else if (!queue.next) {
          unconfirmedLanguage.value = preferredLanguage
        }
      }
    } finally {
      queue.saving = null
    }
  }

  /**
   * After a password change the server revokes every other session and returns a fresh access token for this
   * tab (the refresh cookie is rotated by the response). Replace the in-memory token so requests keep working.
   */
  function replaceAccessToken(token: string, expectedVersion: number): boolean {
    if (!isAuthenticated.value || expectedVersion !== getAuthSessionVersion()) return false
    setAccessToken(token)
    return true
  }

  /**
   * Whether the refresh cookie still opens a session, after the server ended an account's sessions that may not be
   * this browser's (a confirmed e-mail change link can belong to another account than the one signed in).
   */
  async function hasLiveSession(): Promise<boolean> {
    return (await refreshAccessToken(undefined, { fresh: true })) !== null
  }

  async function requestServerLogout(generation: number, superseded: () => boolean): Promise<void> {
    const sentToken = getAccessToken()
    const send = () =>
      withSessionCookie(async () => {
        if (generation === sessionGeneration && !superseded()) await authApi.logout()
      })
    try {
      await send()
    } catch (error) {
      // An expired access token may still have a live refresh cookie. Retry once to revoke it.
      if (apiErrorStatus(error) !== 401 || generation !== sessionGeneration || superseded()) return
      const refreshed = await refreshAccessToken(sentToken ? bearer(sentToken) : null).catch(() => null)
      if (!refreshed || generation !== sessionGeneration) return
      await send().catch(() => undefined)
    }
  }

  async function logout(): Promise<boolean> {
    const version = getAuthSessionVersion()
    const generation = sessionGeneration
    const signingOutUserId = currentUser.value?.id ?? null
    // The cookie can already belong to another account while its storage event is still queued.
    // Also guard against a sign-in that starts while this sign-out waits for the cookie lock.
    const signedInSince = watchSignIns()
    const superseded = () => {
      const owner = sessionOwner()
      return (owner !== undefined && owner !== signingOutUserId) || signedInSince()
    }

    const hasSession = () => isAuthenticated.value || getAccessToken() !== null
    if (hasSession()) {
      await requestServerLogout(generation, superseded)
      // An in-place password change rotated the token without switching sessions: revoke the rotated session too.
      if (generation === sessionGeneration && version !== getAuthSessionVersion() && hasSession()) {
        await requestServerLogout(generation, superseded)
      }
    }

    if (generation === sessionGeneration) {
      clearSession()
    } else if (isAuthenticated.value || loading.value) {
      return false
    }
    // Whether the session ended here or expired concurrently (without a new sign-in starting), honour the explicit
    // sign-out by clearing the remembered email and notifying other tabs unless another tab signed in meanwhile.
    if (superseded()) forgetEndedSession()
    else forgetSignedOutAccount(signingOutUserId)
    return true
  }

  /**
   * Another tab of this browser signed in or out (`storage` event of `storageKeys.sessionOwner`, wired in main.ts).
   * The tabs share one refresh cookie, and sign-out ends the browser's shared session, so a tab that
   * still shows the previous account ends its session: otherwise its next refresh would act as whoever signed in
   * elsewhere while it shows (and writes for) this account. The same account signing in again changes nothing. A
   * sign-out there (or an account change, announced the same way) forgets the address here too, as a sign-out in this
   * tab does; another account signing in leaves it for the sign-in page. A tab that shows no account (any more) can take
   * over the session of a sign-in there: see `signedInElsewhere`.
   */
  function followOtherTabSession(announcement: string | null): void {
    const userId = sessionOwner(announcement)
    if (userId === undefined) return
    // Storage events are queued. Another sign-in may already have replaced this announcement.
    const latest = safeGetItem(storageKeys.sessionOwner)
    if (latest !== null && latest !== announcement) return
    if (currentUser.value && userId !== currentUser.value.id) {
      // The invalidation event ends the session synchronously (main.ts), which keeps the address of the account.
      invalidateAuthSession(getAuthSessionVersion())
    }
    if (userId === null) forgetEndedSession()
    pendingSignIn.value = currentUser.value || userId === null ? null : { userId }
  }

  return {
    isAuthenticated,
    currentUser,
    loading,
    endedSessionEmail,
    endedAccountId,
    pendingSignIn,
    signedInElsewhere,
    roles,
    activeRole,
    bootstrap,
    restoreSession,
    isRestoringSession: () => restoreInFlight !== null,
    login,
    applySavedName,
    setEmailChangePending,
    savePreferredLanguage,
    unconfirmedLanguage,
    replaceAccessToken,
    clearSession,
    clearSessionInAllTabs,
    hasLiveSession,
    logout,
    followOtherTabSession,
  }
})
