import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import type { hintApi as learnHintApi } from '@/api/learn'
import { receiveDataChange } from '@/composables/dataChanges'
import { deferred, withSetup } from '@/test/helpers'
import { hintSettings } from '@/test/learnFixtures'
import type { HintSettings } from '@/types/learn'
import { storageKeys } from '@/utils/storage'

const session = vi.hoisted(() => ({ version: 1, token: 'token' as string | null }))
const hintApi = vi.hoisted(() => ({
  settings: vi.fn<typeof learnHintApi.settings>(),
  setMode: vi.fn<typeof learnHintApi.setMode>(),
}))

vi.mock('@/api/http', () => ({
  getAccessToken: () => session.token,
  getAuthSessionVersion: () => session.version,
}))
vi.mock('@/api/learn', () => ({ hintApi }))

import { invalidateHintSettings, useHintSettings, usePlayerHintSettings } from './useHintSettings'

describe('useHintSettings', () => {
  // Every test is a new sign-in, which is what makes the composable forget what it loaded.
  beforeEach(() => {
    session.version += 1
    session.token = 'token'
  })

  it('shares a single request and mode changes among concurrent readers', async () => {
    hintApi.settings.mockResolvedValueOnce(hintSettings())
    const first = withSetup(useHintSettings).result
    const second = withSetup(useHintSettings).result
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledTimes(1)
    expect(first.settings.value?.mode).toBe('AUTOMATIC')
    expect(second.settings.value?.mode).toBe('AUTOMATIC')

    hintApi.setMode.mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    await second.saveMode('OFF')
    expect(first.settings.value?.mode).toBe('OFF')
  })

  it('only checks settings while a player allows hints, including after a policy change', async () => {
    const enabled = ref(false)
    const fresh = deferred<HintSettings>()
    hintApi.settings
      .mockResolvedValueOnce(hintSettings())
      .mockReturnValueOnce(fresh.promise)
      .mockResolvedValue(hintSettings())
    const settings = withSetup(() => usePlayerHintSettings(() => enabled.value)).result
    receiveDataChange('study')
    await flushPromises()
    expect(hintApi.settings).not.toHaveBeenCalled()
    enabled.value = true
    await flushPromises()
    expect(settings.value?.mode).toBe('AUTOMATIC')

    enabled.value = false
    await flushPromises()
    expect(settings.value).toBeNull()
    receiveDataChange('study')
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledOnce()
    enabled.value = true
    await flushPromises()
    expect(settings.value).toBeNull()
    fresh.resolve(hintSettings({ mode: 'OFF' }))
    await flushPromises()
    expect(settings.value).toBeNull()
    receiveDataChange('study')
    await flushPromises()
    expect(settings.value?.mode).toBe('AUTOMATIC')
  })

  it('tells other tabs about a saved mode, and reads the settings again when one of them does', async () => {
    const marker = vi.spyOn(Storage.prototype, 'setItem')
    hintApi.settings.mockResolvedValueOnce(hintSettings())
    const { result: hints } = withSetup(useHintSettings)
    await flushPromises()
    hintApi.setMode.mockResolvedValueOnce(hintSettings({ mode: 'ON_REQUEST' }))
    await hints.saveMode('ON_REQUEST')
    expect(marker).toHaveBeenCalledExactlyOnceWith(storageKeys.changeMarker, expect.stringMatching(/^study:/))
    // The same when the answer to the save was lost and only reading it back confirms it.
    hintApi.setMode.mockRejectedValueOnce({ request: {} })
    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'AUTOMATIC' }))
    await hints.saveMode('AUTOMATIC')
    expect(marker).toHaveBeenCalledTimes(2)

    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    receiveDataChange('study')
    await flushPromises()
    expect(hints.settings.value?.mode).toBe('OFF')
  })

  it('checks for a new policy on the next visit even without a local change event', async () => {
    const fresh = deferred<HintSettings>()
    hintApi.settings.mockResolvedValueOnce(hintSettings()).mockReturnValueOnce(fresh.promise)
    const first = withSetup(useHintSettings)
    await flushPromises()
    expect(first.result.settings.value?.delaySeconds).toBe(15)
    first.wrapper.unmount()
    const { result: player } = withSetup(useHintSettings)
    expect(player.settings.value).toBeNull()
    fresh.resolve(hintSettings({ delaySeconds: 10, perSet: 1 }))
    await flushPromises()
    expect(player.settings.value).toMatchObject({ delaySeconds: 10, perSet: 1 })
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
  })

  it('remembers changes received between two visits without reading in the background', async () => {
    hintApi.settings.mockResolvedValueOnce(hintSettings()).mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    const first = withSetup(useHintSettings)
    await flushPromises()
    first.wrapper.unmount()
    receiveDataChange('study')
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledOnce()

    const { result: next } = withSetup(useHintSettings)
    expect(next.settings.value).toBeNull()
    await flushPromises()
    expect(next.settings.value?.mode).toBe('OFF')
  })

  it('does not start a new player on the old mode while an earlier reader refreshes', async () => {
    const refresh = deferred<HintSettings>()
    hintApi.settings.mockResolvedValueOnce(hintSettings()).mockReturnValueOnce(refresh.promise)
    withSetup(useHintSettings)
    await flushPromises()
    receiveDataChange('study')
    await flushPromises()

    const player = withSetup(useHintSettings).result
    expect(player.settings.value).toBeNull()
    refresh.resolve(hintSettings({ mode: 'OFF' }))
    await flushPromises()
    expect(player.settings.value?.mode).toBe('OFF')
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
  })

  it('shares one fresh read when another tab changes a setting during an earlier read', async () => {
    const earlier = deferred<HintSettings>()
    hintApi.settings.mockReturnValueOnce(earlier.promise).mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    const { result: hints } = withSetup(useHintSettings)
    withSetup(useHintSettings)
    receiveDataChange('study')
    await flushPromises()
    earlier.resolve(hintSettings())
    await flushPromises()
    expect(hints.settings.value?.mode).toBe('OFF')
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
  })

  it('keeps an active save locked while a late placement invalidates the level rules', async () => {
    const saving = deferred<HintSettings>()
    hintApi.setMode.mockReturnValueOnce(saving.promise)
    hintApi.settings
      .mockResolvedValueOnce(hintSettings())
      .mockResolvedValueOnce(hintSettings({ mode: 'OFF', tier: 'HSK2' }))
    const hints = withSetup(useHintSettings).result
    await flushPromises()
    const done = hints.saveMode('OFF')
    invalidateHintSettings()
    receiveDataChange('study')
    await flushPromises()
    expect(hints.saving.value).toBe(true)
    expect(hints.settings.value).toBeNull()
    expect(await hints.saveMode('ON_REQUEST')).toBeNull()
    expect(hintApi.settings).toHaveBeenCalledOnce()
    saving.resolve(hintSettings({ mode: 'OFF' }))
    await expect(done).resolves.toMatchObject({ mode: 'OFF' })
    await flushPromises()
    expect(hints.saving.value).toBe(false)
    expect(hints.settings.value).toMatchObject({ mode: 'OFF', tier: 'HSK2' })
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
  })

  it('reads a change from another tab after the local write finishes', async () => {
    const saving = deferred<HintSettings>()
    hintApi.setMode.mockReturnValueOnce(saving.promise)
    hintApi.settings.mockResolvedValueOnce(hintSettings()).mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    const { result: hints } = withSetup(useHintSettings)
    await flushPromises()
    const done = hints.saveMode('ON_REQUEST')
    receiveDataChange('study')
    await flushPromises()
    saving.resolve(hintSettings({ mode: 'ON_REQUEST' }))
    await done
    await flushPromises()
    expect(hints.settings.value?.mode).toBe('OFF')
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
  })

  it('stops offering stale hints if a changed setting cannot be loaded', async () => {
    hintApi.settings.mockResolvedValueOnce(hintSettings()).mockRejectedValueOnce(new Error('offline'))
    const { result: hints } = withSetup(useHintSettings)
    await flushPromises()
    receiveDataChange('study')
    await flushPromises()
    expect(hints.failed.value).toBe(true)
    expect(hints.settings.value).toBeNull()
  })

  it('drops stale hints even if a read started before an unconfirmed save responds last', async () => {
    const earlier = deferred<HintSettings>()
    hintApi.settings
      .mockResolvedValueOnce(hintSettings())
      .mockReturnValueOnce(earlier.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    const hints = withSetup(useHintSettings).result
    await flushPromises()
    const reload = hints.reload()
    hintApi.setMode.mockRejectedValueOnce({ request: {} })
    await expect(hints.saveMode('OFF')).rejects.toEqual({ request: {} })
    earlier.resolve(hintSettings())
    await reload
    expect(hints.settings.value).toBeNull()
    expect(hints.failed.value).toBe(true)

    const player = withSetup(useHintSettings).result
    expect(player.settings.value).toBeNull()
    await flushPromises()
    expect(player.settings.value?.mode).toBe('OFF')
  })

  it('keeps a saved setting when an earlier reload answers later', async () => {
    const earlier = deferred<HintSettings>()
    hintApi.settings.mockResolvedValueOnce(hintSettings()).mockReturnValueOnce(earlier.promise)
    const hints = withSetup(useHintSettings).result
    await flushPromises()
    const reload = hints.reload()
    hintApi.setMode.mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    await hints.saveMode('OFF')
    earlier.resolve(hintSettings({ mode: 'AUTOMATIC' }))
    await reload
    expect(hints.settings.value?.mode).toBe('OFF')
    expect(hints.failed.value).toBe(false)
  })

  it('loads again for another sign-in and drops an answer meant for the earlier one', async () => {
    const first = deferred<HintSettings>()
    hintApi.settings.mockReturnValueOnce(first.promise)
    withSetup(useHintSettings)

    session.version += 1
    hintApi.settings.mockResolvedValueOnce(hintSettings({ tier: 'HSK2', delaySeconds: 30 }))
    const next = withSetup(useHintSettings).result
    await flushPromises()
    expect(next.settings.value?.tier).toBe('HSK2')

    first.resolve(hintSettings({ tier: 'HSK1' }))
    await flushPromises()
    expect(next.settings.value?.tier).toBe('HSK2')
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
  })

  it('leaves hints off when the setting cannot be loaded, says so, and asks again next time', async () => {
    hintApi.settings.mockRejectedValueOnce(new Error('offline'))
    const failed = withSetup(useHintSettings).result
    expect(failed.failed.value).toBe(false)
    await flushPromises()
    expect(failed.settings.value).toBeNull()
    expect(failed.failed.value).toBe(true)

    const answer = deferred<HintSettings>()
    hintApi.settings.mockReturnValueOnce(answer.promise)
    const retried = withSetup(useHintSettings).result
    expect(retried.failed.value).toBe(false)
    answer.resolve(hintSettings())
    await flushPromises()
    expect(retried.settings.value?.mode).toBe('AUTOMATIC')
    expect(retried.failed.value).toBe(false)
  })

  it('forgets a failed load of an earlier sign-in', async () => {
    hintApi.settings.mockRejectedValueOnce(new Error('offline'))
    withSetup(useHintSettings)
    await flushPromises()

    session.version += 1
    hintApi.settings.mockReturnValueOnce(new Promise(() => {}))
    expect(withSetup(useHintSettings).result.failed.value).toBe(false)
  })

  it('waits for a new session’s settings before saving a change', async () => {
    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'AUTOMATIC' }))
    const hints = withSetup(useHintSettings).result
    await flushPromises()

    session.version += 1
    expect(await hints.saveMode('OFF')).toBeNull()
    expect(hintApi.setMode).not.toHaveBeenCalled()
    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'ON_REQUEST' }))
    await hints.reload()
    hintApi.setMode.mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    await hints.saveMode('OFF')
    expect(hintApi.setMode).toHaveBeenCalledExactlyOnceWith('OFF')
    expect(hints.settings.value?.mode).toBe('OFF')
  })

  it('recovers when the session changes during the initial read and supports reload()', async () => {
    const first = deferred<HintSettings>()
    hintApi.settings.mockReturnValueOnce(first.promise).mockResolvedValueOnce(hintSettings({ mode: 'ON_REQUEST' }))
    const hints = withSetup(useHintSettings).result

    session.version += 1
    first.resolve(hintSettings({ mode: 'AUTOMATIC' }))
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
    expect(hints.settings.value?.mode).toBe('ON_REQUEST')

    hintApi.settings.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    session.version += 1
    await hints.reload()
    expect(hints.failed.value).toBe(true)
    await hints.reload()
    expect(hints.failed.value).toBe(false)
    expect(hints.settings.value?.mode).toBe('OFF')
  })

  it('does not ask again when the session ends during the first read', async () => {
    const initial = deferred<HintSettings>()
    hintApi.settings.mockReturnValueOnce(initial.promise)
    const hints = withSetup(useHintSettings).result

    session.token = null
    session.version += 1
    initial.reject(new Error('401'))
    await flushPromises()

    expect(hintApi.settings).toHaveBeenCalledTimes(1)
    expect(hints.settings.value).toBeNull()
  })

  it('asks once more by itself after a change of session, then says that the load failed', async () => {
    const first = deferred<HintSettings>()
    const second = deferred<HintSettings>()
    hintApi.settings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const hints = withSetup(useHintSettings).result

    session.version += 1
    first.resolve(hintSettings({ mode: 'AUTOMATIC' }))
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledTimes(2)

    session.version += 1
    second.resolve(hintSettings({ mode: 'ON_REQUEST' }))
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
    expect(hints.failed.value).toBe(true)
  })
})
