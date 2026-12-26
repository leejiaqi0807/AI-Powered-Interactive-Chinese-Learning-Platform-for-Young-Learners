import { computed, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'

import { pauseDuringNavigation } from '@/composables/usePageNavigation'
import { useRecordById } from '@/composables/useResource'
import { parseRecordId } from '@/utils/recordId'

/**
 * The record a list-detail admin page shows beside its list, named in the address (`?<param>=<id>`): `selectedId`,
 * its `detail` (see `useRecordById`), and `select`, which names another one (null: none) and keeps the rest of the
 * query. `listQuery` is the page's own address state (its filters, tab and page): every selection writes it too, so a
 * selection made while a filter change is still on its way into the address (which the selection's navigation would
 * cancel) cannot put the old filters back.
 */
export function useSelectedRecord<T>(
  param: string,
  load: (id: number) => Promise<T>,
  listQuery: () => LocationQueryRaw,
  firstId: () => number | undefined,
) {
  const route = useRoute()
  const router = useRouter()
  const pageName = route.name
  const selectedId = computed(() => (route.name === pageName ? parseRecordId(route.query[param]) : null))
  const detail = useRecordById(selectedId, load)

  function select(id: number | null) {
    if (route.name !== pageName) return Promise.resolve()
    return router
      .replace({
        query: { ...route.query, ...listQuery(), [param]: id === null ? undefined : String(id) },
      })
      .catch(() => undefined)
  }

  // A cancelled selection reactivates the page. Only a change to the list or selected id warrants another try.
  const selectFirst = watch(
    [firstId, selectedId],
    ([first, id]) => {
      if (id === null && first !== undefined) void select(first)
    },
    { immediate: true },
  )
  pauseDuringNavigation(selectFirst)

  return { selectedId, detail, select }
}

/** In a narrow window the record stands below its list: focusing it there scrolls it into view when it is off screen. */
export function focusRecordPanel(panel: HTMLElement | null): void {
  if (!panel) return
  const { top } = panel.getBoundingClientRect()
  panel.focus({ preventScroll: top >= 0 && top < window.innerHeight })
}
