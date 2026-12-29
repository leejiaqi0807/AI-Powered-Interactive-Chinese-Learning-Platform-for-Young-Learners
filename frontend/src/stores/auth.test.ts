import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { accountOpsApi } from '@/api/ops'
import type { authApi } from '@/api/services'
import type { CurrentUserResponse } from '@/types/api'
import {
  AUTH_INVALIDATED_EVENT,
  getAccessToken,
  getAuthSessionVersion,
  setAccessToken,
  type refreshAccessToken,
} from '@/api/http'
import { i18n, setLocale } from '@/plugins/i18n'
import { accountOf, deferred } from '@/test/helpers'
import { storageKeys } from '@/utils/storage'

const studentUser = accountOf('Student User')

const mocks = vi.hoisted(() => ({
  setAccessToken: vi.fn(),
  refresh: vi.fn<typeof refreshAccessToken>(),
  me: vi.fn<typeof authApi.me>(),
  logout: vi.fn<typeof authApi.logout>(),
  login: vi.fn<typeof authApi.login>(),
  updateProfile: vi.fn<typeof accountOpsApi.updateProfile>(),
}))

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/http')>()
  return {
    ...actual,
    setAccessToken: (token: string | null) => {
      mocks.setAccessToken(token)
      actual.setAccessToken(token)
    },
    // The cross-tab refresh itself is covered in api/http.test.ts; it resolves to the new token or null.
    refreshAccessToken: mocks.refresh,
  }
})

vi.mock('@/api/services', () => ({
  authApi: {
    me: mocks.me,
    logout: mocks.logout,
    login: mocks.login,
  },
}))

vi.mock('@/api/ops', () => ({ accountOpsApi: { updateProfile: mocks.updateProfile } }))

import { useAuthStore } from './auth'

function signedIn(overrides?: Partial<CurrentUserResponse>) {
  const auth = useAuthStore()
  auth.currentUser = { ...studentUser, ...overrides }
  return auth
}

beforeEach(() => {
  setActivePinia(createPinia())
  setAccessToken(null)
  mocks.setAccessToken.mockClear()
})

describe('auth store token storage', () => {
  beforeEach(() => {
    mocks.refresh.mockResolvedValue(null)
  })

  it('forgets the in-memory access token when the session is cleared', () => {
    const auth = signedIn()
    setAccessToken('signed-in-token')
    auth.clearSession()

    expect(mocks.setAccessToken).toHaveBeenLastCalledWith(null)
  })

  it('stays signed out when the refresh cookie does not restore a session', async () => {
    const auth = useAuthStore()
    await auth.bootstrap()

    expect(mocks.refresh).toHaveBeenCalledTimes(1)
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(mocks.me).not.toHaveBeenCalled()
  })

  it('clears the refreshed access token when the server refuses current-user hydration', async () => {
    mocks.refresh.mockResolvedValue('rotated-access-token')
    mocks.me.mockRejectedValue({ response: { status: 403 } })

    const auth = useAuthStore()
    await auth.bootstrap()

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(mocks.setAccessToken).toHaveBeenLastCalledWith(null)
  })

  it.each(['refresh', 'me'] as const)('can retry when %s is temporarily unavailable', async (endpoint) => {
    const failure = { response: { status: 429 } }
    mocks.refresh.mockResolvedValue('rotated-access-token')
    mocks.me.mockResolvedValue(studentUser)
    mocks[endpoint].mockRejectedValueOnce(failure)
    const auth = useAuthStore()

    await expect(auth.bootstrap()).rejects.toBe(failure)
    expect(auth.currentUser).toBeNull()
    await auth.bootstrap()
    expect(auth.currentUser).toEqual(studentUser)
  })

  it('hydrates the current user after a successful cookie refresh', async () => {
    mocks.refresh.mockResolvedValue('rotated-access-token')
    mocks.me.mockResolvedValue(studentUser)

    const auth = useAuthStore()
    await auth.bootstrap()

    expect(auth.isAuthenticated).toBe(true)
    expect(auth.currentUser).toEqual(studentUser)
    expect(auth.activeRole).toBe('STUDENT')
    // The refreshed token stays in http.ts memory: the store never clears it on the success path.
    expect(mocks.setAccessToken).not.toHaveBeenCalledWith(null)
  })

  it('presents the refresh cookie once when two navigations bootstrap at the same time', async () => {
    mocks.refresh.mockResolvedValue('rotated-access-token')
    mocks.me.mockResolvedValue(studentUser)

    const auth = useAuthStore()
    await Promise.all([auth.bootstrap(), auth.bootstrap()])

    // The second navigation reuses the first restore: one refresh and one /auth/me request.
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
    expect(mocks.me).toHaveBeenCalledTimes(1)
    expect(auth.currentUser).toEqual(studentUser)
  })

  it('clears the session even when backend logout fails', async () => {
    mocks.logout.mockRejectedValue(new Error('logout endpoint unavailable'))

    const auth = signedIn()

    await auth.logout()

    expect(mocks.logout).toHaveBeenCalledOnce()
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(mocks.setAccessToken).toHaveBeenLastCalledWith(null)
  })
})

describe('auth store account management (FRAUTH07, FRAUTH08)', () => {
  it('replaces the in-memory access token after a password change', () => {
    const auth = signedIn()

    auth.replaceAccessToken('new-access-token', getAuthSessionVersion())

    expect(auth.isAuthenticated).toBe(true)
    expect(mocks.setAccessToken).toHaveBeenLastCalledWith('new-access-token')
    expect(auth.currentUser).toEqual(studentUser)
  })

  it('ignores a token replacement without a signed-in session', () => {
    const auth = useAuthStore()
    auth.replaceAccessToken('new-access-token', getAuthSessionVersion())
    expect(auth.isAuthenticated).toBe(false)
    expect(mocks.setAccessToken).not.toHaveBeenCalled()
  })

  it('applies a name edit without switching the interface language', () => {
    const auth = signedIn()

    auth.applySavedName({ ...studentUser, fullName: 'Aina Rahman', preferredLanguage: 'ms' }, getAuthSessionVersion())

    expect(auth.currentUser?.fullName).toBe('Aina Rahman')
    expect(document.documentElement.lang).toBe('en')
  })
})

describe('the language chosen with the switch is kept on the account (its sign-in and e-mails use it)', () => {
  const signedInWithLanguage = () => signedIn({ preferredLanguage: 'en' })

  it('saves the language alone, so a name changed elsewhere is never written back', async () => {
    mocks.updateProfile.mockResolvedValue({ ...studentUser, fullName: 'Name from the server', preferredLanguage: 'ms' })
    const auth = signedInWithLanguage()

    await auth.savePreferredLanguage('ms')

    expect(mocks.updateProfile).toHaveBeenCalledExactlyOnceWith({ preferredLanguage: 'ms' })
    expect(auth.currentUser).toEqual({ ...studentUser, preferredLanguage: 'ms' })
  })

  it('sends one save at a time and keeps the last choice', async () => {
    const first = deferred<CurrentUserResponse>()
    mocks.updateProfile
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ...studentUser, preferredLanguage: 'en' })
    const auth = signedInWithLanguage()

    const saving = auth.savePreferredLanguage('ms')
    void auth.savePreferredLanguage('zh-CN')
    void auth.savePreferredLanguage('en')
    expect(mocks.updateProfile).toHaveBeenCalledTimes(1)
    first.resolve({ ...studentUser, preferredLanguage: 'ms' })
    await saving
    await flushPromises()

    // "ms" was stored meanwhile, so the last choice goes out after it; the one in between is skipped.
    expect(mocks.updateProfile.mock.calls).toEqual([[{ preferredLanguage: 'ms' }], [{ preferredLanguage: 'en' }]])
    expect(auth.currentUser?.preferredLanguage).toBe('en')
  })

  it('sends nothing when signed out', async () => {
    await useAuthStore().savePreferredLanguage('ms')
    expect(mocks.updateProfile).not.toHaveBeenCalled()
  })

  it('honours an explicit selection even if another tab changed the stored language', async () => {
    let serverLanguage = 'ms'
    mocks.updateProfile.mockImplementation(async ({ preferredLanguage }) => {
      if (preferredLanguage) serverLanguage = preferredLanguage
      return { ...studentUser, preferredLanguage: serverLanguage }
    })
    const auth = signedInWithLanguage()

    await auth.savePreferredLanguage('en')

    expect(serverLanguage).toBe('en')
    expect(auth.currentUser?.preferredLanguage).toBe('en')
  })

  it('saves the final selection after the previous save committed but its response was lost', async () => {
    let serverLanguage = 'en'
    mocks.updateProfile.mockImplementation(async ({ preferredLanguage }) => {
      if (preferredLanguage) serverLanguage = preferredLanguage
      if (preferredLanguage === 'ms') throw new Error('Connection lost after commit')
      return { ...studentUser, preferredLanguage: serverLanguage }
    })
    const auth = signedInWithLanguage()

    await auth.savePreferredLanguage('ms')
    expect(serverLanguage).toBe('ms')
    expect(auth.unconfirmedLanguage).toBe('ms')
    await auth.savePreferredLanguage('en')

    expect(serverLanguage).toBe('en')
    expect(auth.unconfirmedLanguage).toBeNull()
  })

  it('saves the new account’s choice without waiting for a previous session', async () => {
    const first = deferred<CurrentUserResponse>()
    const otherUser = { ...studentUser, id: 2, email: 'other@example.com', preferredLanguage: 'en' }
    mocks.login.mockResolvedValueOnce({ token: 'other-token' })
    mocks.me.mockResolvedValueOnce(otherUser)
    mocks.updateProfile
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ...otherUser, preferredLanguage: 'zh-CN' })
    const auth = signedInWithLanguage()

    const oldChoice = auth.savePreferredLanguage('ms')
    await auth.login(otherUser.email, 'password', false)
    const newChoice = auth.savePreferredLanguage('zh-CN')
    await flushPromises()
    expect(auth.currentUser?.preferredLanguage).toBe('zh-CN')
    first.resolve({ ...studentUser, preferredLanguage: 'ms' })
    await Promise.all([oldChoice, newChoice])

    expect(mocks.updateProfile.mock.calls).toEqual([[{ preferredLanguage: 'ms' }], [{ preferredLanguage: 'zh-CN' }]])
    expect(auth.currentUser).toEqual({ ...otherUser, preferredLanguage: 'zh-CN' })
  })

  it('leaves the account as it was when the save fails, and the next switch tries again', async () => {
    mocks.updateProfile.mockRejectedValueOnce(new Error('offline'))
    const auth = signedInWithLanguage()

    await auth.savePreferredLanguage('zh-CN')
    expect(auth.currentUser?.preferredLanguage).toBe('en')

    mocks.updateProfile.mockResolvedValueOnce({ ...studentUser, preferredLanguage: 'zh-CN' })
    await auth.savePreferredLanguage('zh-CN')
    expect(mocks.updateProfile).toHaveBeenCalledTimes(2)
    expect(auth.currentUser?.preferredLanguage).toBe('zh-CN')
  })

  it.each([
    ['saved', true],
    ['not saved', false],
  ])('still reports a choice that was %s while a password change rotated the token', async (_outcome, succeeds) => {
    const save = deferred<CurrentUserResponse>()
    mocks.updateProfile.mockReturnValueOnce(save.promise)
    const auth = signedInWithLanguage()

    const saving = auth.savePreferredLanguage('ms')
    expect(auth.replaceAccessToken('new-access-token', getAuthSessionVersion())).toBe(true)
    if (succeeds) save.resolve({ ...studentUser, preferredLanguage: 'ms' })
    else save.reject(new Error('The old token was revoked'))
    await saving

    expect(auth.currentUser?.preferredLanguage).toBe(succeeds ? 'ms' : 'en')
    expect(auth.unconfirmedLanguage).toBe(succeeds ? null : 'ms')
  })

  it('ignores a save answered after the account signed out', async () => {
    const save = deferred<CurrentUserResponse>()
    mocks.updateProfile.mockReturnValueOnce(save.promise)
    const auth = signedInWithLanguage()

    const saving = auth.savePreferredLanguage('ms')
    auth.clearSession()
    save.resolve({ ...studentUser, preferredLanguage: 'ms' })
    await saving

    expect(auth.currentUser).toBeNull()
    expect(mocks.updateProfile).toHaveBeenCalledTimes(1)
  })
})

describe('auth operation ownership', () => {
  beforeEach(() => {
    mocks.login.mockResolvedValue({ token: 'login-token' })
    mocks.me.mockResolvedValue(studentUser)
    mocks.logout.mockResolvedValue(undefined)
    mocks.refresh.mockResolvedValue('restored-token')
  })

  function announcedUserId(): number | null | undefined {
    return JSON.parse(window.localStorage.getItem(storageKeys.sessionOwner) ?? 'null')?.userId
  }

  /** Stores what a tab announces when this account signs in there, or signs out (null). */
  function announce(userId: number | null, at = 1): string {
    const announcement = JSON.stringify({ userId, at })
    window.localStorage.setItem(storageKeys.sessionOwner, announcement)
    return announcement
  }

  async function withAuthInvalidated<T>(listener: EventListener, run: () => T | Promise<T>): Promise<T> {
    window.addEventListener(AUTH_INVALIDATED_EVENT, listener)
    try {
      return await run()
    } finally {
      window.removeEventListener(AUTH_INVALIDATED_EVENT, listener)
    }
  }

  it('does not restore a session after sign-out while refresh is pending', async () => {
    const refresh = deferred<string>()
    mocks.refresh.mockReturnValueOnce(refresh.promise)
    const auth = useAuthStore()
    const restore = auth.bootstrap()
    auth.clearSession()
    refresh.resolve('old-token')
    await restore
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(mocks.me).not.toHaveBeenCalled()
    await auth.bootstrap()
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])('ignores old bootstrap hydration after explicit sign-in (success=%s)', async (succeeds) => {
    const hydration = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(hydration.promise)
    const auth = useAuthStore()
    const restore = auth.bootstrap()
    await flushPromises()
    const current = { ...studentUser, id: 2, fullName: 'New account' }
    mocks.me.mockResolvedValueOnce(current)
    await auth.login('new@example.com', 'password', false)
    if (succeeds) hydration.resolve(studentUser)
    else hydration.reject(new Error('old hydration failed'))
    await restore
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.currentUser).toEqual(current)
  })

  it('ignores a login response after the session is cleared', async () => {
    const signIn = deferred<{ token: string }>()
    mocks.login.mockReturnValueOnce(signIn.promise)
    const auth = useAuthStore()
    const result = expect(auth.login('old@example.com', 'password', false)).rejects.toMatchObject({
      code: 'ERR_CANCELED',
    })
    auth.clearSession()
    signIn.resolve({ token: 'old-token' })
    await result
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(auth.loading).toBe(false)
    expect(mocks.me).not.toHaveBeenCalled()
  })

  it.each([true, false])('keeps a new login while old login hydration settles (success=%s)', async (succeeds) => {
    const hydration = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(hydration.promise)
    const auth = useAuthStore()
    const oldLogin = auth.login('old@example.com', 'password', false)
    const oldResult = expect(oldLogin).rejects.toBeDefined()
    await flushPromises()
    const current = { ...studentUser, id: 2, preferredLanguage: 'zh-CN' as const }
    mocks.me.mockResolvedValueOnce(current)
    await auth.login('new@example.com', 'password', false)
    if (succeeds) hydration.resolve({ ...studentUser, preferredLanguage: 'ms' })
    else hydration.reject(new Error('old hydration failed'))
    await oldResult
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.currentUser).toEqual(current)
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(auth.loading).toBe(false)
  })

  it('does not clear a new login when an earlier logout completes', async () => {
    const signOut = deferred<void>()
    mocks.logout.mockReturnValueOnce(signOut.promise)
    const auth = signedIn()
    const logout = auth.logout()
    await auth.login('new@example.com', 'password', false)
    signOut.resolve()
    await expect(logout).resolves.toBe(false)
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.currentUser).toEqual(studentUser)
  })

  it('tells the other tabs which account signed in here, and that it signed out', async () => {
    const auth = useAuthStore()

    await auth.login(studentUser.email, 'password', false)
    expect(announcedUserId()).toBe(studentUser.id)

    await auth.logout()
    expect(announcedUserId()).toBeNull()
  })

  it('remembers the account of a session that ended by itself, for the sign-in page, until someone signs in', async () => {
    const auth = signedIn()

    // An expired session (main.ts clears it when the refresh fails).
    auth.clearSession()
    expect(auth.endedSessionEmail).toBe(studentUser.email)
    // Clearing an already empty session keeps the address.
    auth.clearSession()
    expect(auth.endedSessionEmail).toBe(studentUser.email)

    await auth.login('other@example.com', 'password', false)
    expect(auth.endedSessionEmail).toBeNull()
  })

  it('does not offer the address of a session that ended while its email change was waiting for confirmation', () => {
    const auth = signedIn()
    auth.setEmailChangePending(true)
    auth.clearSession()
    expect(auth.endedSessionEmail).toBeNull()

    // Another tab, or this one after a reload, reads the same mark until the change is settled.
    setActivePinia(createPinia())
    const other = signedIn()
    other.clearSession()
    expect(other.endedSessionEmail).toBeNull()
    // Confirmed, the account has its new address, which the next sign-in may start with.
    const confirmed = signedIn({ email: 'new@example.com' })
    confirmed.clearSession()
    expect(confirmed.endedSessionEmail).toBe('new@example.com')
    expect(JSON.stringify({ ...localStorage })).not.toContain(studentUser.email)
    const settled = signedIn()
    settled.setEmailChangePending(false)
    settled.clearSession()
    expect(settled.endedSessionEmail).toBe(studentUser.email)
  })

  it('forgets the account on a sign-out, so a shared computer does not show it to the next person', async () => {
    const auth = signedIn()

    await auth.logout()

    expect(auth.endedSessionEmail).toBeNull()
  })

  it('tells the other tabs when the server has ended the session itself (account deleted, password reset)', () => {
    const auth = signedIn()

    auth.clearSessionInAllTabs()

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(auth.endedSessionEmail).toBeNull()
    expect(mocks.setAccessToken).toHaveBeenLastCalledWith(null)
    expect(mocks.logout).not.toHaveBeenCalled()
    expect(announcedUserId()).toBeNull()
  })

  it('keeps another account’s announcement when a previous account reset finishes late', () => {
    const auth = signedIn()
    announce(2)

    auth.clearSessionInAllTabs()

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.endedSessionEmail).toBeNull()
    expect(announcedUserId()).toBe(2)
  })

  it('ignores a delayed sign-out event superseded by a new sign-in', async () => {
    const auth = signedIn()
    setAccessToken('new-session')
    announce(studentUser.id, 2)
    const invalidated = vi.fn()
    await withAuthInvalidated(invalidated, () => auth.followOtherTabSession(JSON.stringify({ userId: null, at: 1 })))
    expect(invalidated).not.toHaveBeenCalled()
    expect(getAccessToken()).toBe('new-session')
  })

  it('knows whether the refresh cookie still opens a session', async () => {
    const auth = signedIn()

    mocks.refresh.mockResolvedValueOnce('rotated-access-token')
    expect(await auth.hasLiveSession()).toBe(true)
    expect(mocks.refresh).toHaveBeenLastCalledWith(undefined, { fresh: true })
    mocks.refresh.mockResolvedValueOnce(null)
    expect(await auth.hasLiveSession()).toBe(false)
    expect(mocks.refresh).toHaveBeenLastCalledWith(undefined, { fresh: true })
  })

  it.each([
    ['another account signed in', { userId: 2, at: 1 }, true],
    ['the account signed out', { userId: null, at: 1 }, true],
    ['the same account signed in again', { userId: studentUser.id, at: 1 }, false],
  ])('ends this tab’s session when, in another tab, %s: %s', async (_case, announcement, ends) => {
    // Otherwise this tab's next refresh would run on the other tab's cookie while it still shows this account.
    const invalidated = vi.fn()
    await withAuthInvalidated(invalidated, () => {
      const auth = signedIn()
      setAccessToken('student-token')

      auth.followOtherTabSession(JSON.stringify(announcement))

      expect(invalidated).toHaveBeenCalledTimes(ends ? 1 : 0)
      expect(getAccessToken()).toBe(ends ? null : 'student-token')
    })
  })

  it.each([
    ['another account signed in', { userId: 2, at: 1 }, studentUser.email],
    ['the account signed out', { userId: null, at: 1 }, null],
  ])('when, in another tab, %s, leaves this address for the sign-in page: %s', async (_case, announcement, address) => {
    const auth = signedIn()
    // main.ts ends the session when the invalidation event arrives.
    await withAuthInvalidated(
      () => auth.clearSession(),
      () => {
        auth.followOtherTabSession(JSON.stringify(announcement))

        expect(auth.isAuthenticated).toBe(false)
        expect(auth.endedSessionEmail).toBe(address)
      },
    )
  })

  it('ends no session for an announcement heard while signed out, mid sign-in, or that cannot be read', async () => {
    const invalidated = vi.fn()
    await withAuthInvalidated(invalidated, async () => {
      const auth = useAuthStore()
      auth.followOtherTabSession(JSON.stringify({ userId: 2, at: 1 }))
      const hydration = deferred<CurrentUserResponse>()
      mocks.me.mockReturnValueOnce(hydration.promise)
      const login = auth.login(studentUser.email, 'password', false)
      await flushPromises()
      expect(auth.loading).toBe(true)
      expect(auth.isAuthenticated).toBe(false)
      auth.followOtherTabSession(JSON.stringify({ userId: 2, at: 1 }))
      hydration.resolve(studentUser)
      await login
      auth.followOtherTabSession('not json')
      auth.followOtherTabSession(JSON.stringify({ userId: '2' }))
      auth.followOtherTabSession(null)

      expect(invalidated).not.toHaveBeenCalled()
    })
  })

  describe('with a sign-in in another tab while this one shows no account', () => {
    /** Another tab signs an account in, or signs out (null), and this one hears of it. */
    function hear(userId: number | null, at?: number): void {
      useAuthStore().followOtherTabSession(announce(userId, at))
    }

    /** A tab opened before that sign-in: its own check found no session. */
    async function visitorTab() {
      mocks.refresh.mockResolvedValueOnce(null)
      const auth = useAuthStore()
      await auth.bootstrap()
      mocks.refresh.mockClear()
      return auth
    }

    it('takes the session over with the next page, but not with one that decides for itself', async () => {
      const auth = await visitorTab()
      hear(studentUser.id)

      await auth.bootstrap(false)
      expect(mocks.refresh).not.toHaveBeenCalled()
      expect(auth.signedInElsewhere).toBe(studentUser.id)

      await Promise.all([auth.bootstrap(), auth.bootstrap()])
      expect(mocks.refresh).toHaveBeenCalledOnce()
      expect(auth.currentUser).toEqual(studentUser)
      expect(auth.signedInElsewhere).toBeNull()
    })

    it('shows the interface in the language of the account it takes over', async () => {
      const auth = await visitorTab()
      hear(studentUser.id)
      mocks.me.mockResolvedValueOnce({ ...studentUser, preferredLanguage: 'ms' })
      await auth.bootstrap()
      expect(i18n.global.locale.value).toBe('ms')
    })

    it('invalidates visitor actions only when the new account has been confirmed', async () => {
      const auth = await visitorTab()
      const visitorVersion = getAuthSessionVersion()
      const hydration = deferred<CurrentUserResponse>()
      mocks.me.mockReturnValueOnce(hydration.promise)
      hear(studentUser.id)
      const restoring = auth.bootstrap()
      await flushPromises()
      expect(getAuthSessionVersion()).toBe(visitorVersion)
      hydration.resolve(studentUser)
      await restoring

      // A pending reset or invite must not sign this account out when its receipt arrives.
      const signedInVersion = getAuthSessionVersion()
      expect(signedInVersion).not.toBe(visitorVersion)
      await auth.bootstrap()
      expect(getAuthSessionVersion()).toBe(signedInVersion)
    })

    it('stays signed out when that sign-in has ended again, and asks the server about it once at most', async () => {
      const auth = await visitorTab()
      hear(studentUser.id)
      hear(null, 2)
      // A late event: the sign-out above has replaced it.
      auth.followOtherTabSession(JSON.stringify({ userId: studentUser.id, at: 1 }))
      await auth.bootstrap()
      expect(mocks.refresh).not.toHaveBeenCalled()

      hear(studentUser.id, 3)
      mocks.refresh.mockResolvedValueOnce(null)
      await auth.bootstrap()
      await auth.bootstrap()
      expect(mocks.refresh).toHaveBeenCalledOnce()
      expect(auth.isAuthenticated).toBe(false)
    })

    it('drops a session that another tab signs out of while it is being restored', async () => {
      const auth = await visitorTab()
      const hydration = deferred<CurrentUserResponse>()
      mocks.me.mockReturnValueOnce(hydration.promise)
      hear(studentUser.id)
      const restoring = auth.bootstrap()
      await flushPromises()

      hear(null, 2)
      hydration.resolve(studentUser)
      await restoring

      expect(auth.isAuthenticated).toBe(false)
      expect(getAccessToken()).toBeNull()
    })

    it('tries again with the next page when the connection was lost', async () => {
      const auth = await visitorTab()
      hear(studentUser.id)
      mocks.refresh.mockRejectedValueOnce(new Error('offline'))

      await expect(auth.bootstrap()).rejects.toThrow('offline')
      await auth.bootstrap()

      expect(auth.currentUser).toEqual(studentUser)
    })

    it.each(['refresh', 'me'] as const)('keeps the sign-in language through a failed %s', async (step) => {
      const auth = await visitorTab()
      hear(studentUser.id)
      mocks[step].mockRejectedValueOnce(new Error('offline'))
      await expect(auth.bootstrap()).rejects.toThrow('offline')
      expect(auth.isAuthenticated).toBe(false)
      expect(i18n.global.locale.value).toBe('en')

      mocks.me.mockResolvedValueOnce({ ...studentUser, preferredLanguage: 'ms' })
      await auth.bootstrap()
      expect(auth.currentUser?.id).toBe(studentUser.id)
      expect(auth.signedInElsewhere).toBeNull()
      expect(i18n.global.locale.value).toBe('ms')
    })

    it('keeps a newer sign-in for the same user if the earlier refresh is rejected', async () => {
      const auth = await visitorTab()
      hear(studentUser.id)
      const expired = deferred<null>()
      mocks.refresh.mockReturnValueOnce(expired.promise)
      const restoring = auth.bootstrap()
      hear(studentUser.id, 2)
      expired.resolve(null)
      await restoring

      expect(auth.isAuthenticated).toBe(false)
      await auth.bootstrap()
      expect(auth.currentUser).toEqual(studentUser)
    })

    it('shares one new refresh for the latest announcement after a failed session check', async () => {
      const auth = await visitorTab()
      const earlier = deferred<null>()
      mocks.refresh.mockReturnValueOnce(earlier.promise)
      hear(studentUser.id)
      const first = expect(auth.bootstrap()).rejects.toThrow('offline')
      hear(2, 2)
      const overtaken = auth.bootstrap()
      hear(studentUser.id, 3)
      const latest = Promise.all([auth.bootstrap(), auth.bootstrap()])
      earlier.reject(new Error('offline'))
      await Promise.all([first, overtaken, latest])
      expect(mocks.refresh).toHaveBeenCalledTimes(2)
      expect(mocks.me).toHaveBeenCalledOnce()
      expect(auth.currentUser).toEqual(studentUser)
    })

    it('does not follow a queued sign-in after the other tab signs out', async () => {
      const auth = await visitorTab()
      const earlier = deferred<null>()
      mocks.refresh.mockReturnValueOnce(earlier.promise)
      hear(studentUser.id)
      const first = auth.bootstrap()
      hear(2, 2)
      const second = auth.bootstrap()
      hear(null, 3)
      earlier.resolve(null)
      await Promise.all([first, second])
      expect(mocks.refresh).toHaveBeenCalledOnce()
      expect(auth.currentUser).toBeNull()
    })

    it.each([
      ['refused', false],
      ['accepted', true],
    ])('leaves its own sign-in alone, and counts the other one only when this one is %s', async (_case, accepted) => {
      const auth = await visitorTab()
      const answer = deferred<{ token: string }>()
      mocks.login.mockReturnValueOnce(answer.promise)
      const signingIn = auth.login('lin@example.com', 'password', false).catch(() => undefined)
      await flushPromises()

      hear(studentUser.id)
      await auth.bootstrap()
      expect(mocks.refresh).not.toHaveBeenCalled()

      const lin = { ...studentUser, id: 2, email: 'lin@example.com' }
      if (accepted) {
        mocks.me.mockResolvedValueOnce(lin)
        answer.resolve({ token: 'own-token' })
      } else {
        answer.reject(new Error('wrong password'))
      }
      await signingIn
      await auth.bootstrap()

      expect(auth.currentUser).toEqual(accepted ? lin : studentUser)
      expect(mocks.refresh).toHaveBeenCalledTimes(accepted ? 0 : 1)
    })
  })

  it('rejects profile and password responses belonging to an earlier session', async () => {
    const auth = signedIn()
    const oldVersion = getAuthSessionVersion()
    auth.clearSession()
    await auth.login(studentUser.email, 'password', false)
    mocks.setAccessToken.mockClear()
    auth.applySavedName({ ...studentUser, fullName: 'Old name', preferredLanguage: 'ms' }, oldVersion)
    auth.replaceAccessToken('old-password-token', oldVersion)
    expect(auth.currentUser?.fullName).toBe(studentUser.fullName)
    expect(document.documentElement.lang).toBe('en')
    expect(mocks.setAccessToken).not.toHaveBeenCalled()
  })

  it('ignores profile updates while signed out or for another user id', () => {
    const auth = useAuthStore()
    auth.applySavedName({ ...studentUser, fullName: 'Ghost' }, getAuthSessionVersion())
    expect(auth.currentUser).toBeNull()

    auth.currentUser = studentUser
    auth.applySavedName({ ...studentUser, id: 999, fullName: 'Other' }, getAuthSessionVersion())
    expect(auth.currentUser?.fullName).toBe(studentUser.fullName)
  })

  it('completes logout cleanly after a concurrent 401 expiry', async () => {
    const expiryLogout = deferred<void>()
    mocks.logout.mockReturnValueOnce(expiryLogout.promise)
    announce(studentUser.id)
    const auth = signedIn()
    const pending = auth.logout()
    auth.clearSession()
    expect(auth.endedSessionEmail).toBe(studentUser.email)
    expiryLogout.resolve()
    await expect(pending).resolves.toBe(true)
    expect(auth.endedSessionEmail).toBeNull()
    expect(announcedUserId()).toBeNull()
  })

  describe('with another tab signing in at the same time', () => {
    /** The browser's Web Locks: one holder at a time, in the order of the requests. */
    beforeEach(() => {
      let last: Promise<unknown> = Promise.resolve()
      const request = (_name: string, task: () => Promise<unknown>) => {
        const run = last.then(task)
        last = run.catch(() => undefined)
        return run
      }
      Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
      onTestFinished(() => {
        Reflect.deleteProperty(navigator, 'locks')
      })
    })

    const otherTab = () => {
      setActivePinia(createPinia())
      return useAuthStore()
    }

    it('sends the sign-in after the sign-out has been answered, so its cookie stays', async () => {
      const signOut = deferred<void>()
      mocks.logout.mockReturnValueOnce(signOut.promise)
      mocks.me.mockResolvedValueOnce({ ...studentUser, id: 2 })
      announce(1)
      const leaving = signedIn().logout()
      const arriving = otherTab().login('other@example.com', 'secret', false)
      await flushPromises()
      expect(mocks.login).not.toHaveBeenCalled()

      signOut.resolve()
      await Promise.all([leaving, arriving])
      expect(mocks.login).toHaveBeenCalledOnce()
      expect(announcedUserId()).toBe(2)
    })

    it('protects the new cookie when the old tab signs out during profile loading', async () => {
      announce(studentUser.id)
      const previous = signedIn()
      const profile = deferred<CurrentUserResponse>()
      mocks.me.mockReturnValueOnce(profile.promise)
      const arriving = otherTab().login('other@example.com', 'secret', false)
      await flushPromises()
      expect(mocks.me).toHaveBeenCalledOnce()

      const leaving = previous.logout()
      await flushPromises()
      profile.resolve({ ...studentUser, id: 2 })
      await Promise.all([arriving, leaving])

      expect(mocks.logout).not.toHaveBeenCalled()
      expect(announcedUserId()).toBe(2)
      expect(previous.isAuthenticated).toBe(false)
    })

    it('leaves a different account alone before its storage event reaches this tab', async () => {
      const auth = signedIn()
      announce(2)

      await expect(auth.logout()).resolves.toBe(true)

      expect(auth.isAuthenticated).toBe(false)
      expect(mocks.logout).not.toHaveBeenCalled()
      expect(announcedUserId()).toBe(2)
    })

    it('does not refresh another account’s cookie after an expired sign-out request', async () => {
      const response = deferred<void>()
      mocks.logout.mockReturnValueOnce(response.promise)
      const leaving = signedIn().logout()
      await flushPromises()
      expect(mocks.logout).toHaveBeenCalledOnce()
      announce(2)
      response.reject({ response: { status: 401 } })

      await expect(leaving).resolves.toBe(true)

      expect(mocks.refresh).not.toHaveBeenCalled()
      expect(mocks.logout).toHaveBeenCalledOnce()
      expect(announcedUserId()).toBe(2)
    })

    it('does not send a sign-out that would clear the cookie of a newer sign-in', async () => {
      announce(1)
      const auth = signedIn()
      const signIn = deferred<void>()
      void navigator.locks.request('the sign-in of the other tab', () => signIn.promise)
      const leaving = auth.logout()
      window.localStorage.setItem(storageKeys.signInMarker, 'other tab')
      signIn.resolve()

      await expect(leaving).resolves.toBe(true)
      expect(mocks.logout).not.toHaveBeenCalled()
      expect(auth.isAuthenticated).toBe(false)
      // The other tab announces its own session.
      expect(announcedUserId()).toBe(1)
    })

    it.each([
      ['before its profile fails', false],
      ['while its clean-up waits', true],
    ])('a sign-in that fails leaves the session another tab opened %s alone', async (_, waiting) => {
      announce(1)
      const profile = deferred<CurrentUserResponse>()
      mocks.me.mockReturnValueOnce(profile.promise)
      const auth = useAuthStore()
      const refused = expect(auth.login('student@example.com', 'secret', false)).rejects.toThrow('Profile unavailable')
      await flushPromises()

      const otherSignIn = deferred<void>()
      void navigator.locks.request('the sign-in of the other tab', () => otherSignIn.promise)
      const otherTabSignsIn = () => window.localStorage.setItem(storageKeys.signInMarker, 'other tab')
      if (!waiting) otherTabSignsIn()
      profile.reject(new Error('Profile unavailable'))
      await flushPromises()
      if (waiting) otherTabSignsIn()
      otherSignIn.resolve()

      await refused
      expect(mocks.logout).not.toHaveBeenCalled()
      // Only a clean-up that began before the other tab signed in has announced the sign-out.
      expect(announcedUserId()).toBe(waiting ? null : 1)
    })
  })

  it('preserves another tab’s new login when its announcement ends this session during logout', async () => {
    const switchLogout = deferred<void>()
    mocks.logout.mockReturnValueOnce(switchLogout.promise)
    const auth = signedIn()
    const pending = auth.logout()
    announce(2)
    auth.clearSession()
    switchLogout.resolve()
    await expect(pending).resolves.toBe(true)
    expect(auth.endedSessionEmail).toBeNull()
    expect(announcedUserId()).toBe(2)
  })

  it.each([
    ['signed out', null],
    ['switched to another user', 2],
  ] as const)('aborts restoreSession when another tab %s during /auth/me hydration', async (_label, otherOwner) => {
    const hydration = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(hydration.promise)
    const auth = useAuthStore()
    auth.endedSessionEmail = studentUser.email

    const restoring = auth.restoreSession()
    await flushPromises()
    announce(otherOwner)
    hydration.resolve(studentUser)
    await restoring

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(mocks.setAccessToken).toHaveBeenLastCalledWith(null)
    expect(auth.endedSessionEmail).toBe(otherOwner === null ? null : studentUser.email)
  })

  it('starts a fresh restoreSession if clearSession invalidated an in-flight restore', async () => {
    const staleRefresh = deferred<string | null>()
    const freshRefresh = deferred<string | null>()
    mocks.refresh.mockReturnValueOnce(staleRefresh.promise).mockReturnValueOnce(freshRefresh.promise)
    const auth = useAuthStore()

    const first = auth.restoreSession()
    auth.clearSession()
    const second = auth.restoreSession()

    staleRefresh.resolve(null)
    freshRefresh.resolve('fresh-token')
    await Promise.all([first, second])

    expect(mocks.refresh).toHaveBeenCalledTimes(2)
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.currentUser).toEqual(studentUser)
  })

  it('deduplicates concurrent restoreSession and bootstrap calls', async () => {
    const refresh = deferred<string>()
    mocks.refresh.mockReturnValueOnce(refresh.promise)
    const auth = useAuthStore()

    const direct = auth.restoreSession()
    const viaBootstrap = auth.bootstrap()
    refresh.resolve('shared-token')
    await Promise.all([direct, viaBootstrap])

    expect(mocks.refresh).toHaveBeenCalledTimes(1)
    expect(mocks.me).toHaveBeenCalledTimes(1)
    expect(auth.isAuthenticated).toBe(true)
  })

  it('clears loading and token when login fails at login or hydration', async () => {
    const auth = useAuthStore()
    mocks.login.mockRejectedValueOnce(new Error('bad password'))
    await expect(auth.login(studentUser.email, 'wrong', false)).rejects.toThrow('bad password')
    expect(auth.loading).toBe(false)
    expect(auth.isAuthenticated).toBe(false)
    expect(getAccessToken()).toBeNull()

    mocks.me.mockRejectedValueOnce(new Error('me unavailable'))
    await expect(auth.login(studentUser.email, 'correct', false)).rejects.toThrow('me unavailable')
    expect(auth.loading).toBe(false)
    expect(auth.isAuthenticated).toBe(false)
    expect(getAccessToken()).toBeNull()
    expect(mocks.logout).toHaveBeenCalledOnce()
  })

  it('remembers a failed sign-in locally when server cleanup is unavailable', async () => {
    const auth = useAuthStore()
    const cleanup = deferred<void>()
    mocks.me.mockRejectedValueOnce(new Error('profile unavailable'))
    mocks.logout.mockReturnValueOnce(cleanup.promise)

    const signingIn = auth.login(studentUser.email, 'correct', true)
    await flushPromises()
    const ownerDuringCleanup = announcedUserId()
    cleanup.reject(new Error('connection unavailable'))
    await expect(signingIn).rejects.toThrow('profile unavailable')

    expect(ownerDuringCleanup).toBeNull()
    expect(announcedUserId()).toBeNull()
    expect(auth.isAuthenticated).toBe(false)
    expect(getAccessToken()).toBeNull()
  })

  it.each([null, 2])('discards a late profile after another tab announces owner %s', async (userId) => {
    const auth = useAuthStore()
    const profile = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(profile.promise)
    const signingIn = auth.login(studentUser.email, 'correct', true)
    await flushPromises()
    const announcement = announce(userId)
    profile.resolve(studentUser)

    await expect(signingIn).rejects.toThrow('session changed')
    expect(auth.currentUser).toBeNull()
    expect(auth.loading).toBe(false)
    expect(getAccessToken()).toBeNull()
    expect(window.localStorage.getItem(storageKeys.sessionOwner)).toBe(announcement)
    expect(mocks.logout).not.toHaveBeenCalled()
  })

  it('leaves the shared cookie alone while a newer sign-in is still loading its profile', async () => {
    const auth = useAuthStore()
    const profile = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(profile.promise)
    const first = auth.login(studentUser.email, 'correct', true)
    await flushPromises()

    // The other tab has received its cookie but has not yet announced a verified account.
    window.localStorage.setItem(storageKeys.signInMarker, 'newer login')
    profile.resolve(studentUser)
    await expect(first).rejects.toThrow('session changed')
    expect(announcedUserId()).toBeUndefined()
    expect(mocks.logout).not.toHaveBeenCalled()
    expect(auth.currentUser).toBeNull()
    expect(getAccessToken()).toBeNull()
    expect(auth.loading).toBe(false)
  })

  it('allows an explicit sign-in after a previous sign-out and alongside the same account', async () => {
    const auth = useAuthStore()
    announce(null)
    await auth.login(studentUser.email, 'correct', true)
    expect(auth.currentUser).toEqual(studentUser)

    const profile = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(profile.promise)
    const signingIn = auth.login(studentUser.email, 'correct', true)
    await flushPromises()
    window.localStorage.setItem(storageKeys.signInMarker, 'same account, newer login')
    announce(studentUser.id, 2)
    profile.resolve(studentUser)
    await signingIn
    expect(auth.currentUser).toEqual(studentUser)
  })

  it('preserves a newer sign-in announcement when an earlier sign-in fails to load its profile', async () => {
    const auth = useAuthStore()
    const profile = deferred<CurrentUserResponse>()
    mocks.me.mockReturnValueOnce(profile.promise)
    announce(studentUser.id)

    const signingIn = auth.login(studentUser.email, 'correct', true)
    await flushPromises()
    const newer = announce(studentUser.id, 2)
    profile.reject(new Error('profile unavailable'))
    await expect(signingIn).rejects.toThrow('profile unavailable')

    expect(window.localStorage.getItem(storageKeys.sessionOwner)).toBe(newer)
    expect(mocks.logout).not.toHaveBeenCalled()
    expect(getAccessToken()).toBeNull()
  })

  it('refreshes once and retries backend logout when the access token expired before sign-out', async () => {
    const unauthorized = { isAxiosError: true, response: { status: 401 } }
    mocks.logout.mockRejectedValueOnce(unauthorized).mockResolvedValueOnce(undefined)
    mocks.refresh.mockResolvedValueOnce('fresh-logout-token')
    const auth = signedIn()
    setAccessToken('expired-token')

    await expect(auth.logout()).resolves.toBe(true)

    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(mocks.logout).toHaveBeenCalledTimes(2)
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(getAccessToken()).toBeNull()
  })

  it('does not let an older profile update revert a concurrent language switch', async () => {
    const auth = signedIn({ preferredLanguage: 'en' })
    const version = getAuthSessionVersion()

    const languageRequest = deferred<CurrentUserResponse>()
    mocks.updateProfile.mockReturnValueOnce(languageRequest.promise)

    setLocale('zh-CN')
    const savingLanguage = auth.savePreferredLanguage('zh-CN')
    // The name response carries a snapshot from before the language change.
    auth.applySavedName({ ...studentUser, fullName: 'Aina Updated', preferredLanguage: 'en' }, version)
    expect(auth.currentUser?.fullName).toBe('Aina Updated')
    expect(document.documentElement.lang).toBe('zh-CN')

    languageRequest.resolve({ ...studentUser, preferredLanguage: 'zh-CN' })
    await savingLanguage
    await flushPromises()

    expect(auth.currentUser?.fullName).toBe('Aina Updated')
    expect(auth.currentUser?.preferredLanguage).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(mocks.updateProfile).toHaveBeenCalledExactlyOnceWith({ preferredLanguage: 'zh-CN' })
  })

  it('clears endedSessionEmail on cross-tab sign-out even when this tab is already signed out', () => {
    const auth = useAuthStore()
    auth.endedSessionEmail = studentUser.email

    auth.followOtherTabSession(JSON.stringify({ userId: null, at: Date.now() }))

    expect(auth.endedSessionEmail).toBeNull()
  })

  it('still signs out and revokes a rotated token when replaceAccessToken fires mid-logout', async () => {
    const firstLogout = deferred<void>()
    mocks.logout.mockReturnValueOnce(firstLogout.promise).mockResolvedValueOnce(undefined)
    const auth = signedIn()
    const version = getAuthSessionVersion()

    const pendingLogout = auth.logout()
    // Password-change response rotates the in-memory token while logout is still awaiting the server.
    auth.replaceAccessToken('rotated-after-password-change', version)
    expect(getAccessToken()).toBe('rotated-after-password-change')

    firstLogout.resolve()
    await expect(pendingLogout).resolves.toBe(true)

    expect(mocks.logout).toHaveBeenCalledTimes(2)
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.currentUser).toBeNull()
    expect(getAccessToken()).toBeNull()
  })

  it('preserves another tab’s new login when it arrives during a rotated-token logout retry', async () => {
    const firstLogout = deferred<void>()
    const retryLogout = deferred<void>()
    mocks.logout.mockReturnValueOnce(firstLogout.promise).mockReturnValueOnce(retryLogout.promise)
    announce(studentUser.id)
    const auth = signedIn()
    await withAuthInvalidated(
      () => auth.clearSession(),
      async () => {
        const version = getAuthSessionVersion()
        const pendingLogout = auth.logout()
        auth.replaceAccessToken('rotated-after-password-change', version)
        firstLogout.resolve()
        await flushPromises()

        auth.followOtherTabSession(announce(2, 2))
        retryLogout.resolve()

        await expect(pendingLogout).resolves.toBe(true)
        expect(announcedUserId()).toBe(2)
        expect(auth.endedSessionEmail).toBeNull()
      },
    )
  })

  it('preserves another tab’s new login when written to storage before the storage event syncs', async () => {
    const singleLogout = deferred<void>()
    mocks.logout.mockReturnValueOnce(singleLogout.promise)
    const auth = signedIn()
    const pending = auth.logout()
    announce(2)
    singleLogout.resolve()
    await expect(pending).resolves.toBe(true)
    expect(announcedUserId()).toBe(2)
    expect(auth.isAuthenticated).toBe(false)
  })
})
