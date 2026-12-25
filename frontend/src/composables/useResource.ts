import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { useRoute } from 'vue-router'

import { pauseDuringNavigation } from '@/composables/usePageNavigation'
import { appLocale } from '@/plugins/i18n'
import type { PageResponse } from '@/types/api'
import { apiErrorStatus, resolveApiError } from '@/utils/apiError'
import { pageFromQuery } from '@/utils/routeQuery'

export interface ResourceState<T> {
  readonly data: Ref<T | null>
  readonly error: Readonly<Ref<string | null>>
  readonly errorStatus: Readonly<Ref<number | null>>
  readonly errorReason: Readonly<Ref<unknown>>
  readonly loading: ComputedRef<boolean>
  /** Includes background refreshes that keep the current data on screen. */
  readonly pending: ComputedRef<boolean>
  readonly reload: () => Promise<void>
  /** Use when the previous result is no longer safe to display or act on. */
  readonly clearAndReload: () => Promise<void>
  readonly replace: (value: T | null) => void
}

export interface RequestFailure {
  reason: unknown
  fallback?: () => string
}

/** Keep a request failure and translate its message in the current interface language. */
export function useRequestFailure(describe: (reason: unknown, fallback?: string) => string = resolveApiError) {
  const failure = shallowRef<RequestFailure | null>(null)
  const error = computed(() => {
    void appLocale.value
    const current = failure.value
    return current ? describe(current.reason, current.fallback?.()) : null
  })
  const errorStatus = computed(() => (failure.value ? apiErrorStatus(failure.value.reason) : null))
  const errorReason = computed<unknown>(() => failure.value?.reason ?? null)
  return { failure, error, errorStatus, errorReason }
}

/**
 * Data a page reads from the API: `loading` until the first answer (a reload keeps showing the last data), the
 * translated `error` (and HTTP `errorStatus` / raw `errorReason`) of a failed request, and `reload`. Out-of-order
 * answers are dropped: only the latest request updates the state. With `immediate` false the first load waits for an
 * explicit `reload()`.
 */
export function useResource<T>(loader: () => Promise<T>, immediate = true): ResourceState<T> {
  const data = shallowRef<T | null>(null)
  const { failure, error, errorStatus, errorReason } = useRequestFailure()
  // One token per load. Null is idle, undefined means the component has left.
  const active = shallowRef<{ loading: boolean } | null | undefined>(immediate ? { loading: true } : null)
  const loading = computed(() => active.value?.loading ?? false)
  const pending = computed(() => !!active.value)

  async function reload(): Promise<void> {
    if (active.value === undefined) return
    const request = { loading: loading.value || data.value === null || failure.value !== null }
    active.value = request
    failure.value = null
    try {
      const result = await loader()
      if (active.value === request) data.value = result
    } catch (reason) {
      if (active.value === request) failure.value = { reason }
    } finally {
      if (active.value === request) active.value = null
    }
  }

  /** Commits authoritative data (or null to clear), dropping any older in-flight load. */
  function replace(value: T | null): void {
    if (active.value === undefined) return
    active.value = null
    data.value = value
    failure.value = null
  }

  function clearAndReload(): Promise<void> {
    replace(null)
    return reload()
  }

  if (immediate) onMounted(reload)
  onBeforeUnmount(() => {
    active.value = undefined
  })

  return { data, error, errorStatus, errorReason, loading, pending, reload, clearAndReload, replace }
}

/** Keep the current snapshot stable during an edit. Coalesce invalidations until the edit or its readback ends. */
export function useDeferredReload<T>(resource: ResourceState<T>, busy: Readonly<Ref<boolean>>) {
  const queued = shallowRef(false)
  // An explicit readback or a new record already requests the latest data.
  watch(
    resource.pending,
    (pending) => {
      if (pending) queued.value = false
    },
    { flush: 'sync' },
  )
  watch(
    busy,
    (editing) => {
      if (editing && resource.pending.value && resource.data.value !== null) {
        resource.replace(resource.data.value)
        queued.value = true
      }
    },
    { flush: 'sync' },
  )
  // A route change can end an edit and load a new record in the same tick. Let that read start first.
  watch(
    [busy, queued],
    ([editing, needed]) => {
      if (needed && !editing) void resource.reload()
    },
    { flush: 'post' },
  )
  return () => {
    if (busy.value) queued.value = true
    else void resource.reload()
  }
}

/**
 * The record a key/id names, emptied and loaded again whenever the key changes. A null key clears the record before the next render and
 * invalidates any in-flight request for the previous key so stale responses or errors never land.
 */
export function useRecordById<T, K = number>(id: Readonly<Ref<K | null>>, load: (id: K) => Promise<T>) {
  const record = useResource(() => (id.value === null ? Promise.resolve(null) : load(id.value)), false)

  watch(
    id,
    (nextId) => {
      if (nextId === null) {
        record.replace(null)
        return
      }
      void record.clearAndReload()
    },
    { immediate: true },
  )

  return record
}

/**
 * A filter edit opens the first page and updates the address. Restoring filters from an address
 * keeps its page and selection. A change only to the page keeps the current results while loading.
 */
export function usePageFilters<T>(
  filters: Readonly<Ref<unknown>>[],
  page: Ref<number>,
  resource: Pick<ResourceState<T>, 'data' | 'reload'>,
  { keys, restore, onEdit }: { keys: string[]; restore: () => void; onEdit: () => void },
) {
  const route = useRoute()
  const pageName = route.name
  let committed = filters.map((filter) => filter.value)
  let linkedPage: number | null = null
  watch(filters, (values) => {
    committed = values
    page.value = linkedPage ?? 0
    resource.data.value = null
    if (linkedPage === null) onEdit()
    linkedPage = null
    void resource.reload()
  })

  // An option loaded from the server may finish resolving just one linked filter after the user edits the others.
  function restoreFilters(apply: () => void, nextPage = page.value): void {
    if (route.name !== pageName) return
    apply()
    // Compare against the watcher's last committed values so a same-tick change reversed by restore still updates page.
    if (filters.some((filter, index) => !Object.is(filter.value, committed[index]))) {
      linkedPage = nextPage
      void nextTick(() => {
        if (linkedPage === nextPage) linkedPage = null
      })
    } else if (nextPage !== page.value) {
      page.value = nextPage
      void resource.reload()
    }
  }

  // Ignore unrelated query changes (such as selecting a row or opening a drawer).
  watch(
    [...keys, 'page'].map((key) => () => route.query[key]),
    () => restoreFilters(restore, pageFromQuery(route.query.page)),
  )
  return restoreFilters
}

interface ServerPage<T> {
  readonly items: ComputedRef<T[]>
  readonly displayedPage: ComputedRef<number>
  readonly totalItems: ComputedRef<number>
  readonly totalPages: ComputedRef<number>
  readonly goToPage: (next: number) => void
}

interface ServerPageOptions {
  /**
   * A later page that comes back without rows (its last row was answered, moved or removed, or an address points past
   * the end) steps back to the last page that has some and loads it, instead of saying there is nothing.
   */
  readonly stepBackFromEmpty?: boolean
  /** Keeps a paginated address in sync with both navigation and a step back from an empty page. */
  readonly onPageChange?: () => void
}

/**
 * The rows and totals of a server-paged resource, and `goToPage`, which keeps the 0-based `page` within
 * the known pages and reloads. A page that sits inside a larger answer (`{ requests: page, counts }`) comes in as a
 * computed `data`.
 */
export function useServerPage<T>(
  resource: { readonly data: Readonly<Ref<PageResponse<T> | null>>; readonly reload: () => unknown },
  page: Ref<number>,
  { stepBackFromEmpty = false, onPageChange }: ServerPageOptions = {},
): ServerPage<T> {
  const current = resource.data
  const items = computed(() => current.value?.items ?? [])
  const displayedPage = computed(() => current.value?.page ?? page.value)
  const totalItems = computed(() => current.value?.totalItems ?? 0)
  const totalPages = computed(() => Math.max(1, current.value?.totalPages ?? 1))

  function goToPage(next: number): void {
    page.value = Math.min(Math.max(0, next), totalPages.value - 1)
    onPageChange?.()
    void resource.reload()
  }

  if (stepBackFromEmpty) {
    const stepBack = watch(current, (loaded) => {
      if (!loaded || loaded.items.length || page.value === 0) return
      goToPage(page.value - 1)
    })
    if (onPageChange) pauseDuringNavigation(stepBack)
  }

  return { items, displayedPage, totalItems, totalPages, goToPage }
}
