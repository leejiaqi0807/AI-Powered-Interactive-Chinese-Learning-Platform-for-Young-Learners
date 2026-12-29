import { computed, readonly, ref, watch } from 'vue'

import { getAccessToken, getAuthSessionVersion } from '@/api/http'
import { hintApi } from '@/api/learn'
import { notifyOtherTabs, studyVersion } from '@/composables/dataChanges'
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
let requestedVersion: number | null = null

/** Clears the cached hint settings so the next reader fetches fresh rules (e.g. after a level-check retake). */
export function invalidateHintSettings(): void {
  // A level change can arrive during a mode save. Let the save finish before reloading the new rules.
  requestedVersion = null
  settings.value = null
  failed.value = false
  pending = null
}

function syncSession(session: number): void {
  if (session === loadedForSession) return
  activeSave.value = undefined
  invalidateHintSettings()
  loadedForSession = session
}

function fetchSettings(targetSession: number, allowRetry = true): Promise<void> {
  syncSession(targetSession)
  if (pending && requestedVersion === studyVersion.value) return pending
  requestedVersion = studyVersion.value
  failed.value = false
  // Without settings no hint is offered; the next player to mount asks again.
  const request = hintApi
    .settings()
    .catch(() => null)
    .then(async (loaded) => {
      if (pending !== request) return
      const current = getAuthSessionVersion()
      if (current === targetSession) {
        rememberSettings(loaded)
        return
      }
      // Drop any cached rules from the previous account. Retry only once for a new sign-in.
      syncSession(current)
      if (getAccessToken() === null) return
      if (allowRetry) await fetchSettings(current, false)
      else failed.value = true
    })
  pending = request
  return request
}

export function reloadHintSettings(): Promise<void> {
  return fetchSettings(getAuthSessionVersion())
}

function rememberSettings(loaded: HintSettings | null): void {
  if (requestedVersion === null) return
  // A save supersedes earlier reads even when we cannot confirm which mode is now active.
  pending = null
  failed.value = loaded === null
  settings.value = loaded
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
    const uncertain = isWriteOutcomeUnknown(reason)
    if (confirmed || uncertain) rememberSettings(confirmed)
    if (!uncertain) throw reason
    notifyOtherTabs('study')
    if (confirmed?.mode !== mode) throw reason
    return confirmed
  } finally {
    if (activeSave.value === request) {
      activeSave.value = undefined
      // A different tab may have saved a newer preference while the response was on its way.
      if (session === getAuthSessionVersion() && requestedVersion !== studyVersion.value) void reloadHintSettings()
    }
  }
}

/**
 * Each visit to Account or a new player checks the current preference and level rule. An administrator on
 * another device can change the rule without sending a local study event. Concurrent readers share the request
 * and an active mode save, and responses from a previous sign-in are dropped. A failed load leaves hints off
 * until the next read. A lesson can enable hints without replacing the current exercise.
 */
function watchSettings(enabled: () => boolean) {
  watch(
    () => (enabled() ? studyVersion.value : undefined),
    (version, previous) => {
      if (version === undefined) return
      const session = getAuthSessionVersion()
      syncSession(session)
      if (saving.value) return
      // A new player must not offer the last player's hint while it waits for current rules.
      if (previous === undefined) settings.value = null
      else if (!pending && settings.value && requestedVersion === version) return
      void fetchSettings(session)
    },
    { immediate: true },
  )
}

/** Players hide both offers and previously served hints when the exercise or the learner disallows them. */
export function usePlayerHintSettings(enabled: () => boolean = () => true) {
  watchSettings(enabled)
  return computed(() => (enabled() && readonlySettings.value?.mode !== 'OFF' ? readonlySettings.value : null))
}

/** Account needs the saved mode even when it is Off. */
export function useHintSettings() {
  watchSettings(() => true)
  return {
    settings: readonlySettings,
    failed: readonlyFailed,
    saving,
    saveMode,
    reload: reloadHintSettings,
  }
}
