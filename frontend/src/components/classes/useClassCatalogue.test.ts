import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { publicClassesApi } from '@/api/classes'
import { classCard, deferred, pageOf, withSetup } from '@/test/helpers'
import type { PageResponse } from '@/types/api'
import type { CatalogueQuery, ClassCard } from '@/types/classes'

import { useClassCatalogue } from './useClassCatalogue'

vi.mock('@/api/classes', () => ({ publicClassesApi: { search: vi.fn(), topics: vi.fn() } }))

function mountCatalogue(loader: typeof publicClassesApi.search) {
  vi.mocked(publicClassesApi.search).mockImplementation(loader)
  return withSetup(() => useClassCatalogue('public'))
}

function card(id: number, topicName = 'Daily life'): ClassCard {
  return classCard(id, `Class ${id}`, topicName)
}

beforeEach(() => {
  vi.mocked(publicClassesApi.topics).mockResolvedValue([
    { id: 1, name: 'Daily life' },
    { id: 2, name: 'Travel' },
  ])
})

describe('useClassCatalogue', () => {
  it('loads every server page so counts, filters and the final display page include classes after 100', async () => {
    const cards = [...Array.from({ length: 100 }, (_, index) => card(index + 1)), card(101, 'Travel')]
    const loader = vi.fn(async ({ page, size }: CatalogueQuery) =>
      pageOf(cards.slice(page * size, (page + 1) * size), page, cards.length, size),
    )
    const { result } = mountCatalogue(loader)
    await flushPromises()

    expect(loader.mock.calls).toEqual([[{ page: 0, size: 100 }], [{ page: 1, size: 100 }]])
    expect(result.totalItems.value).toBe(101)
    expect(result.totalPages.value).toBe(9)
    expect(result.themes.value).toEqual([
      { name: 'Daily life', count: 100 },
      { name: 'Travel', count: 1 },
    ])
    result.page.value = 8
    expect(result.items.value.map(({ id }) => id)).toEqual([97, 98, 99, 100, 101])
    result.selectTheme('Travel')
    expect(result.page.value).toBe(0)
    expect(result.items.value).toEqual([cards[100]])
  })

  it('uses one request for an empty or small catalogue', async () => {
    const loader = vi
      .fn<typeof publicClassesApi.search>()
      .mockResolvedValueOnce(pageOf([]))
      .mockResolvedValueOnce(pageOf([card(1)]))
    const { result } = mountCatalogue(loader)
    await flushPromises()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(result.items.value).toEqual([])

    await result.resource.reload()
    expect(loader).toHaveBeenCalledTimes(2)
    expect(result.items.value).toEqual([card(1)])
  })

  it('limits requests and stops fetching pages once the catalogue closes', async () => {
    const nextPage = deferred<PageResponse<ClassCard>>()
    const loader = vi.fn(async ({ page }: CatalogueQuery) =>
      page ? nextPage.promise : pageOf([card(1)], 0, 1200, 100),
    )
    const { wrapper } = mountCatalogue(loader)
    await flushPromises()
    expect(loader).toHaveBeenCalledTimes(5)
    wrapper.unmount()
    nextPage.resolve(pageOf([card(2)], 1, 1200, 100))
    await flushPromises()
    expect(loader).toHaveBeenCalledTimes(5)
  })

  it('keeps server order across batches even when later requests finish first', async () => {
    const delayed = deferred<PageResponse<ClassCard>>()
    const batch = (page: number) =>
      pageOf(
        Array.from({ length: 100 }, (_, offset) => card(page * 100 + offset + 1)),
        page,
        600,
        100,
      )
    const loader = vi.fn(async ({ page }: CatalogueQuery) => (page === 1 ? delayed.promise : batch(page)))
    const { result } = mountCatalogue(loader)
    await flushPromises()
    expect(result.allCards.value).toEqual([])
    delayed.resolve(batch(1))
    await flushPromises()
    expect(result.allCards.value.map(({ id }) => id)).toEqual(Array.from({ length: 600 }, (_, i) => i + 1))
  })

  it('keeps filtering available while a shared topic request is pending across a catalogue retry', async () => {
    const order = deferred<{ id: number; name: string }[]>()
    vi.mocked(publicClassesApi.topics).mockReturnValueOnce(order.promise)
    const loader = vi
      .fn<typeof publicClassesApi.search>()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(pageOf([card(1, 'New'), card(2, 'Travel'), { ...card(3), topicName: null }]))
    const { result } = mountCatalogue(loader)
    await flushPromises()
    await result.resource.reload()
    expect(publicClassesApi.topics).toHaveBeenCalledOnce()
    expect(result.totalItems.value).toBe(3)
    result.selectTheme('New')
    expect(result.items.value).toEqual([card(1, 'New')])
    order.resolve([
      { id: 1, name: 'Unused' },
      { id: 2, name: 'Travel' },
    ])
    await flushPromises()
    expect(result.themes.value.map(({ name }) => name)).toEqual(['Travel', 'New'])
    expect(result.items.value).toEqual([card(1, 'New')])
  })

  it('counts a class once when publication shifts it across a page boundary during loading', async () => {
    const first = Array.from({ length: 100 }, (_, index) => card(101 - index))
    const loader = vi
      .fn<typeof publicClassesApi.search>()
      .mockResolvedValueOnce(pageOf(first, 0, 101, 100))
      .mockResolvedValueOnce(pageOf([card(2), card(1, 'Travel')], 1, 102, 100))
      .mockResolvedValueOnce(pageOf([card(102), ...first.slice(0, 99)], 0, 102, 100))
      .mockResolvedValueOnce(pageOf([card(2), card(1, 'Travel')], 1, 102, 100))
    const { result } = mountCatalogue(loader)
    await flushPromises()

    expect(result.totalItems.value).toBe(102)
    expect(result.themes.value).toContainEqual({ name: 'Daily life', count: 101 })
    result.page.value = 8
    expect(result.items.value.map(({ id }) => id)).toEqual([6, 5, 4, 3, 2, 1])
    expect(result.allCards.value.filter(({ id }) => id === 2)).toHaveLength(1)
  })

  it('keeps the final live class when an earlier class is archived between requests', async () => {
    const cards = Array.from({ length: 101 }, (_, index) => card(101 - index))
    const loader = vi
      .fn<typeof publicClassesApi.search>()
      .mockResolvedValueOnce(pageOf(cards.slice(0, 100), 0, 101, 100))
      .mockResolvedValueOnce(pageOf([], 1, 100, 100))
      .mockResolvedValueOnce(pageOf(cards.slice(1), 0, 100, 100))
    const { result } = mountCatalogue(loader)
    await flushPromises()
    expect(result.allCards.value.map((c) => c.id)).toEqual(cards.slice(1).map((c) => c.id))
    expect(loader.mock.calls.map(([q]) => q.page)).toEqual([0, 1, 0])
  })

  it('stops after one restart if classes still overlap and lets the visitor retry', async () => {
    const cards = Array.from({ length: 101 }, (_, index) => card(index + 1))
    const loader = vi.fn(async ({ page }: CatalogueQuery) =>
      pageOf(page ? [card(100)] : cards.slice(0, 100), page, 101, 100),
    )
    const { result } = mountCatalogue(loader)
    await flushPromises()
    expect(loader).toHaveBeenCalledTimes(4)
    expect(result.resource.error.value).toBeTruthy()
    expect(result.allCards.value).toEqual([])
    loader.mockImplementation(async ({ page }) => pageOf(cards.slice(page * 100, page * 100 + 100), page, 101, 100))
    await result.resource.reload()
    expect(result.resource.error.value).toBeNull()
    expect(result.allCards.value).toEqual(cards)
  })

  it('reports a later page failure without presenting an incomplete catalogue, and can retry', async () => {
    const firstPage = pageOf(
      Array.from({ length: 100 }, (_, index) => card(index + 1)),
      0,
      101,
      100,
    )
    const loader = vi
      .fn<typeof publicClassesApi.search>()
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce({ response: { status: 500, data: {} } })
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(pageOf([card(101)], 1, 101, 100))
    const { result } = mountCatalogue(loader)
    await flushPromises()

    expect(result.resource.error.value).toBeTruthy()
    expect(result.allCards.value).toEqual([])
    expect(result.resource.loading.value).toBe(false)
    await result.resource.reload()
    expect(result.resource.error.value).toBeNull()
    expect(result.allCards.value).toHaveLength(101)
  })
})
