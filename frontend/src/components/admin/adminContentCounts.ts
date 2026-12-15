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
/** The tabs whose page is a paged, filterable list (`useAdminContentList`); units are listed whole on their page. */
export type ListedContentKey = Exclude<ContentCountKey, 'units'>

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
// Only the latest request per tab can update it. A page sync or session reset supersedes it.
const inFlight = new Map<ContentCountKey, Promise<number | undefined>>()

function resetCounts(sessionVersion: number): void {
  countsSessionVersion = sessionVersion
  inFlight.clear()
  counts.value = { ...EMPTY_COUNTS }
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

export function syncContentCount(key: ContentCountKey, value: number): void {
  ensureCurrentCountSession()
  inFlight.delete(key)
  counts.value[key] = value
}

/** Keeps an admin Content tab's badge count synced with an unfiltered list or backfilled when filtered. */
export function useContentTabCount(
  key: ListedContentKey,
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
    if (isFiltered && counts.value[key] === null && !inFlight.has(key)) {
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
  // The unit count comes with the whole Learn path and changes only on its page, which syncs it: once known in this
  // session it is not read again.
  const keys = options.only
    ? [options.only]
    : CONTENT_COUNT_KEYS.filter((key) => key !== options.skip && (key !== 'units' || counts.value.units === null))

  await Promise.all(
    keys.map(async (key) => {
      const request = LOADERS[key]()
      inFlight.set(key, request)
      // A failed count hides just this badge. Its page reports any loading error.
      const value = await request.catch(() => null)
      if (inFlight.get(key) !== request || sessionVersion !== getAuthSessionVersion()) return
      inFlight.delete(key)
      counts.value[key] = value ?? null
    }),
  )
}
