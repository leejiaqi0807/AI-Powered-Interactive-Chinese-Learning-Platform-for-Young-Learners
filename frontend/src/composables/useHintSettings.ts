import { computed, readonly, ref } from 'vue'

import { getAccessToken, getAuthSessionVersion } from '@/api/http'
import { hintApi } from '@/api/learn'
import { notifyOtherTabs, onDataChange } from '@/composables/useProgressRefresh'
import type { HintMode, HintSettings } from '@/types/learn'
import { isWriteOutcomeUnknown } from '@/utils/apiError'

const settings = ref<HintSettings | null>(null)
const failed = ref(false)
const readonlySettings = readonly(settings)
const readonlyFailed = readonly(failed)
const activeSave = ref<symbol>()
const saving = computed(() => activeSave.value !== undefined)
let pending: Promise<void> | null = null
let loadedForSession: number | null = null

/** Clears the cached hint settings so the next reader fetches fresh rules (e.g. after a level-check retake). */
export function invalidateHintSettings(): void {
  activeSave.value = undefined
  settings.value = null
  failed.value = false
  pending = null
}

function syncSession(session: number): void {
  if (session === loadedForSession) return
  invalidateHintSettings()
  loadedForSession = session
}

function fetchSettings(targetSession: number, allowRetry = true): Promise<void> {
  if (pending) return pending
  loadedForSession = targetSession
  failed.value = false
  // Without settings no hint is offered; the next player to mount asks again.
  const request = hintApi
    .settings()
    .catch(() => null)
    .then(async (loaded) => {
      if (pending !== request) return
      pending = null
      const current = getAuthSessionVersion()
      if (current === targetSession) {
        if (loaded !== null) settings.value = loaded
        else failed.value = true
      } else if (settings.value === null && getAccessToken() !== null) {
        // The active session changed during the read. Fetch its rules once.
        if (allowRetry) await fetchSettings(current, false)
        else failed.value = true
      }
    })
  pending = request
  return request
}

export function reloadHintSettings(): Promise<void> {
  const current = getAuthSessionVersion()
  syncSession(current)
  return fetchSettings(current)
}

function rememberSettings(changed: HintSettings): void {
  // A saved setting supersedes an earlier GET even if its response is still in flight.
  pending = null
  failed.value = false
  settings.value = changed
}

// Account can unmount and reopen during a write. Keep both the lock and reconciliation with the shared settings.
async function saveMode(mode: HintMode): Promise<HintSettings | null> {
  const session = getAuthSessionVersion()
  if (session !== loadedForSession || saving.value || !settings.value) return null
  const request = Symbol()
  activeSave.value = request
  const current = () => activeSave.value === request && session === getAuthSessionVersion()
  try {
    const saved = await hintApi.setMode(mode)
    if (!current()) return null
    rememberSettings(saved)
    notifyOtherTabs('study')
    return saved
  } catch (reason) {
    if (!current()) return null
    const confirmed = await hintApi.settings().catch(() => null)
    if (!current()) return null
    if (confirmed) rememberSettings(confirmed)
    if (confirmed?.mode !== mode || !isWriteOutcomeUnknown(reason)) throw reason
    notifyOtherTabs('study')
    return confirmed
  } finally {
    if (activeSave.value === request) activeSave.value = undefined
  }
}

/**
 * The student's hint setting with the rule of their level, loaded once per sign-in and shared by every Practice
 * player; the Account page writes a changed setting back with `saveMode`. Another sign-in (a different student on
 * this browser) loads its own, and an answer for an earlier sign-in is dropped. A mode saved, or a level changed, in
 * another tab or on another device is read again here. A failed load leaves hints off for this page (Practice works
 * without them), sets `failed` for a page that says so, and tries again on the next use.
 */
export function useHintSettings() {
  const session = getAuthSessionVersion()
  syncSession(session)
  if (!settings.value) void fetchSettings(session)
  onDataChange(['study', 'resume'], () => void reloadHintSettings())

  return {
    settings: readonlySettings,
    failed: readonlyFailed,
    saving,
    saveMode,
    reload: reloadHintSettings,
  }
}
