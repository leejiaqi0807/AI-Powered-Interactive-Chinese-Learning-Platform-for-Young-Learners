import { readonly, ref, watch, type Ref } from 'vue'

import { adminClassesApi } from '@/api/adminClasses'
import { AUTH_INVALIDATED_EVENT, getAuthSessionVersion } from '@/api/http'
import { adminLearningApi } from '@/api/learn'

interface ContentCounts {
  classes: number | null
  units: number | null
  practice: number | null
}

export type ContentCountKey = keyof ContentCounts

const EMPTY_COUNTS: ContentCounts = { classes: null, units: null, practice: null }
const CONTENT_COUNT_KEYS: readonly ContentCountKey[] = ['classes', 'units', 'practice']
const LOADERS: Record<ContentCountKey, () => Promise<number | undefined>> = {
  classes: async () => (await adminClassesApi.list({ page: 0, size: 1 })).totalItems,
  units: async () => (await adminLearningApi.path()).unitCount,
  practice: async () => (await adminLearningApi.practiceSets({ page: 0, size: 1 })).totalItems,
}

/** One shared copy, so the tabs keep their numbers from page to page and follow a change on any of them. */
const counts = ref<ContentCounts>({ ...EMPTY_COUNTS })
export const contentCounts = readonly(counts)
let countsSessionVersion = getAuthSessionVersion()
const pending = new Map<ContentCountKey, symbol>()

function resetCounts(sessionVersion: number): void {
  countsSessionVersion = sessionVersion
  counts.value = { ...EMPTY_COUNTS }
  pending.clear()
}

/** Clears cached counts from a previous login synchronously before a tab strip renders. */
export function ensureCurrentCountSession(): void {
  const sessionVersion = getAuthSessionVersion()
  if (sessionVersion !== countsSessionVersion) resetCounts(sessionVersion)
}

if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_INVALIDATED_EVENT, () => {
    resetCounts(getAuthSessionVersion())
  })
}

async function count(load: () => Promise<number | undefined>): Promise<number | null> {
  try {
    return (await load()) ?? null
  } catch {
    // The tab then shows no count; each page reports its own loading errors.
    return null
  }
}

export function syncContentCount(key: ContentCountKey, value: number): void {
  ensureCurrentCountSession()
  pending.delete(key)
  counts.value = { ...counts.value, [key]: value }
}

/** Keeps an admin Content tab's badge count synced with an unfiltered list or backfilled when filtered. */
export function useContentTabCount(
  key: 'classes' | 'practice',
  data: Ref<{ totalItems: number } | null>,
  filtered: Ref<boolean>,
): void {
  watch(
    data,
    (loaded) => {
      if (loaded && !filtered.value) syncContentCount(key, loaded.totalItems)
    },
    { immediate: true },
  )
  watch(filtered, (isFiltered) => {
    if (isFiltered && counts.value[key] === null && !pending.has(key)) {
      void reloadContentCounts({ only: key })
    }
  })
}

/** The counts on the admin Content tabs: classes and lessons, Learn path units, practice activities. */
export async function reloadContentCounts(
  options: { only?: ContentCountKey; skip?: ContentCountKey } = {},
): Promise<void> {
  ensureCurrentCountSession()
  const sessionVersion = countsSessionVersion
  const keys = options.only
    ? [options.only]
    : CONTENT_COUNT_KEYS.filter((key) => key !== options.skip && (key !== 'units' || counts.value.units === null))

  const tasks = keys.map((key) => {
    const request = Symbol(key)
    pending.set(key, request)
    return count(LOADERS[key]).then((value) => {
      if (pending.get(key) === request && sessionVersion === getAuthSessionVersion()) {
        pending.delete(key)
        counts.value = { ...counts.value, [key]: value }
      }
    })
  })
  await Promise.all(tasks)
}
