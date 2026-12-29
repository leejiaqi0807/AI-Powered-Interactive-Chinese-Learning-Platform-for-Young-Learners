import { computed, ref } from 'vue'

import { publicClassesApi, studentClassesApi } from '@/api/classes'
import { useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { ClassCard } from '@/types/classes'

export type CatalogueAudience = 'public' | 'student'

const PAGE_SIZE = 12
/** The catalogue is small, so it is loaded whole: the theme chips count it and filter it without a round trip. */
const CATALOGUE_PAGE_SIZE = 100
const MAX_PARALLEL_PAGES = 4

/**
 * A class catalogue page (public Classes, Find classes): the whole catalogue, the themes in it with their counts (in
 * the order the API lists them), the selected theme (null is All) and the page of matching cards.
 */
export function useClassCatalogue(audience: CatalogueAudience) {
  const loader = audience === 'public' ? publicClassesApi.search : studentClassesApi.catalogue
  const topics = useResource(publicClassesApi.topics, false)
  const { guardRequest, isUnmounted } = useStaleGuard()
  let latestLoad = 0
  const resource = useResource(async () => {
    // The public catalogue stays mounted when another tab signs in. Only Find classes is account-specific.
    const isStale = audience === 'public' ? isUnmounted : guardRequest()
    const load = ++latestLoad
    // Topic order is optional. Never block browsing or refetch it during a retry in flight.
    if (!topics.data.value && !topics.loading.value) void topics.reload()
    // Publishing, archiving or joining between offset reads can shift a live class out of both pages.
    // Restart once on a changed count or overlap. Continued churn uses the normal retry affordance.
    for (let attempt = 0; attempt < 2; attempt++) {
      const first = await loader({ page: 0, size: CATALOGUE_PAGE_SIZE })
      if (isStale() || load !== latestLoad) return []
      if (first.totalPages <= 1) return first.items
      const cards = new Map(first.items.map((card) => [card.id, card]))
      for (let start = 1; start < first.totalPages; start += MAX_PARALLEL_PAGES) {
        const length = Math.min(MAX_PARALLEL_PAGES, first.totalPages - start)
        const batch = await Promise.all(
          Array.from({ length }, (_, offset) => loader({ page: start + offset, size: CATALOGUE_PAGE_SIZE })),
        )
        if (isStale() || load !== latestLoad) return []
        if (batch.some((part) => part.totalItems !== first.totalItems)) break
        for (const part of batch) {
          for (const card of part.items) cards.set(card.id, card)
        }
      }
      if (cards.size === first.totalItems) return [...cards.values()]
    }
    throw new Error('Class catalogue changed during pagination')
  })
  const theme = ref<string | null>(null)
  const page = ref(0)

  const allCards = computed(() => resource.data.value ?? [])

  const byTheme = computed(() => {
    const groups = new Map<string, ClassCard[]>()
    for (const topic of topics.data.value ?? []) groups.set(topic.name, [])
    for (const card of allCards.value) {
      if (!card.topicName) continue
      const group = groups.get(card.topicName)
      if (group) group.push(card)
      else groups.set(card.topicName, [card])
    }
    return groups
  })
  const themes = computed(() =>
    [...byTheme.value].flatMap(([name, cards]) => (cards.length ? [{ name, count: cards.length }] : [])),
  )
  const matching = computed(() => (theme.value === null ? allCards.value : (byTheme.value.get(theme.value) ?? [])))
  const totalItems = computed(() => matching.value.length)
  const totalPages = computed(() => Math.ceil(totalItems.value / PAGE_SIZE))
  const items = computed(() => matching.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE))

  function selectTheme(next: string | null): void {
    theme.value = next
    page.value = 0
  }

  return { resource, allCards, themes, theme, selectTheme, page, items, totalItems, totalPages }
}
