import { computed, ref, shallowRef } from 'vue'
import { useRoute } from 'vue-router'

import { useContentTabCount, type ListedContentKey } from '@/components/admin/adminContentCounts'
import { useQuerySync } from '@/composables/usePageNavigation'
import { useDebouncedSearch } from '@/composables/useDebouncedSearch'
import { usePageFilters, useResource, useServerPage } from '@/composables/useResource'
import { CONTENT_STATUSES, type ContentStatus, type PageResponse } from '@/types/api'
import { firstQueryText, pageFromQuery, pageQuery, queryOption } from '@/utils/routeQuery'

interface AdminContentListQuery<TType extends string> {
  keyword?: string
  type?: TType
  status?: ContentStatus
  page: number
  size: number
}

interface AdminContentListOptions<TType extends string, TItem> {
  types: readonly TType[]
  tabKey: ListedContentKey
  load: (query: AdminContentListQuery<TType>) => Promise<PageResponse<TItem>>
}

/**
 * URL-synced (`q`, `type`, `status`, `page`) list state shared by admin Content tabs (`AdminClassesPage`,
 * `AdminPracticeLibraryPage`) so Back navigation, reloads, tab counts, and filter resets stay consistent.
 */
export function useAdminContentList<TType extends string, TItem>(options: AdminContentListOptions<TType, TItem>) {
  const route = useRoute()
  const syncQuery = useQuerySync()

  const {
    searchTerm,
    keyword,
    restore: restoreSearch,
    clear: clearSearch,
  } = useDebouncedSearch(firstQueryText(route.query.q))
  const type = shallowRef<TType | ''>(queryOption(route.query.type, options.types) ?? '')
  const status = ref<ContentStatus | ''>(queryOption(route.query.status, CONTENT_STATUSES) ?? '')
  const page = ref(pageFromQuery(route.query.page))

  const resource = useResource(() =>
    options.load({
      keyword: keyword.value || undefined,
      type: type.value || undefined,
      status: status.value || undefined,
      page: page.value,
      size: 10,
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

  const { items, displayedPage, totalPages, goToPage } = useServerPage(resource, page, {
    stepBackFromEmpty: true,
    onPageChange: writeAddress,
  })

  usePageFilters([keyword, type, status], page, resource, {
    keys: ['q', 'type', 'status'],
    onEdit: writeAddress,
    restore() {
      restoreSearch(firstQueryText(route.query.q))
      type.value = queryOption(route.query.type, options.types) ?? ''
      status.value = queryOption(route.query.status, CONTENT_STATUSES) ?? ''
    },
  })

  const filtered = computed(() => Boolean(keyword.value || type.value || status.value))
  /** Only the search box narrows the list: the empty state then offers "Clear search", not "Clear filters". */
  const searchOnly = computed(() => Boolean(keyword.value) && !type.value && !status.value)

  useContentTabCount(options.tabKey, resource.data, filtered)

  function clearFilters(): void {
    clearSearch()
    type.value = ''
    status.value = ''
  }

  return {
    resource,
    items,
    displayedPage,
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
