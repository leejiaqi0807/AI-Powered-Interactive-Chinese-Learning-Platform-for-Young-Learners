import { computed, ref, shallowRef, useTemplateRef } from 'vue'
import { useRoute } from 'vue-router'

import { reloadContentCounts, useContentTabCount, type ListedContentKey } from '@/components/admin/adminContentCounts'
import type AdminSearchField from '@/components/admin/AdminSearchField.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useQuerySync } from '@/composables/usePageNavigation'
import { useDebouncedSearch } from '@/composables/useDebouncedSearch'
import { usePageFilters, useResource, useServerPage } from '@/composables/useResource'
import type { ContentStatus, PageResponse } from '@/types/api'
import { firstQueryText, pageFromQuery, pageQuery, queryOption } from '@/utils/routeQuery'

interface AdminContentListQuery<TType extends string, TStatus extends string> {
  keyword?: string
  type?: TType
  status?: TStatus
  page: number
  size: number
}

interface AdminContentListOptions<TType extends string, TItem, TStatus extends string> {
  /** Empty for a list without a Type filter. */
  types: readonly TType[]
  statuses: readonly TStatus[]
  /** The tab that counts these rows, if one does. */
  tabKey?: ListedContentKey
  size?: number
  load: (query: AdminContentListQuery<TType, TStatus>) => Promise<PageResponse<TItem>>
}

/**
 * URL-synced (`q`, `type`, `status`, `page`) list state shared by admin Content tabs (`AdminClassesPage`,
 * `AdminLearningPathPage`, `AdminPracticeLibraryPage`) so Back navigation, reloads, tab counts, and filter resets stay
 * consistent. The page marks its `AdminSearchField` with `ref="searchField"`.
 */
export function useAdminContentList<TType extends string, TItem, TStatus extends string = ContentStatus>(
  options: AdminContentListOptions<TType, TItem, TStatus>,
) {
  const route = useRoute()
  const syncQuery = useQuerySync()

  const { searchTerm, keyword, restore: restoreSearch, clear: clearSearch } = useDebouncedSearch('')
  const type = shallowRef<TType | ''>('')
  const status = shallowRef<TStatus | ''>('')
  const page = ref(pageFromQuery(route.query.page))

  /** Takes the filters from the address: when the page opens, and when the address changes under it. */
  function readFilters(): void {
    restoreSearch(firstQueryText(route.query.q))
    type.value = queryOption(route.query.type, options.types) ?? ''
    status.value = queryOption(route.query.status, options.statuses) ?? ''
  }
  readFilters()

  const resource = useResource(() =>
    options.load({
      keyword: keyword.value || undefined,
      type: type.value || undefined,
      status: status.value || undefined,
      page: page.value,
      size: options.size ?? 10,
    }),
  )

  /** Puts the list in the address; empty filters and the first page are left out. */
  function writeAddress(): void {
    syncQuery({
      query: {
        q: keyword.value || undefined,
        type: type.value || undefined,
        status: status.value || undefined,
        page: pageQuery(page.value),
      },
    })
  }

  const { items, displayedPage, totalItems, totalPages, goToPage } = useServerPage(resource, page, {
    onPageChange: writeAddress,
  })

  usePageFilters([keyword, type, status], page, resource, {
    keys: ['q', 'type', 'status'],
    onEdit: writeAddress,
    restore: readFilters,
  })

  const filtered = computed(() => Boolean(keyword.value || type.value || status.value))
  /** Only the search box narrows the list: the empty state then offers "Clear search", not "Clear filters". */
  const searchOnly = computed(() => Boolean(keyword.value) && !type.value && !status.value)

  if (options.tabKey) useContentTabCount(options.tabKey, resource.data, filtered)

  const isUnmounted = useIsUnmounted()

  /** Only a mounted, unfiltered list can update the tab total from its own response. */
  function reloadAfterCreation(): Promise<void> {
    if (options.tabKey && (filtered.value || isUnmounted())) void reloadContentCounts({ only: options.tabKey })
    return resource.reload()
  }

  const searchField = useTemplateRef<InstanceType<typeof AdminSearchField>>('searchField')
  /** The button goes with the empty state it stands in, so the focus goes back to the search field. */
  function clearFilters(): void {
    clearSearch()
    type.value = ''
    status.value = ''
    searchField.value?.focus()
  }

  return {
    resource,
    reloadAfterCreation,
    items,
    displayedPage,
    totalItems,
    totalPages,
    goToPage,
    searchTerm,
    keyword,
    type,
    status,
    filtered,
    searchOnly,
    clearFilters,
  }
}
