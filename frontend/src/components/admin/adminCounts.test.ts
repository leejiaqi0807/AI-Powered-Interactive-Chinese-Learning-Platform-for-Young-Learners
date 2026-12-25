import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { adminClassesApi } from '@/api/adminClasses'
import { AUTH_INVALIDATED_EVENT, setAccessToken } from '@/api/http'
import { adminLearningApi } from '@/api/learn'
import RouteTabs from '@/components/common/RouteTabs.vue'
import { deferred } from '@/test/helpers'

import AdminContentTabs from './AdminContentTabs.vue'
import { contentCounts, reloadContentCounts, syncContentCount, type ContentCountKey } from './adminContentCounts'

vi.mock('@/api/adminClasses', () => ({ adminClassesApi: { list: vi.fn() } }))
vi.mock('@/api/learn', () => ({ adminLearningApi: { path: vi.fn(), practiceSets: vi.fn() } }))

// The tab bar reads only the totals, independently of the rows or units on screen.
const api = {
  classes: vi.mocked(adminClassesApi.list, { partial: true }),
  path: vi.mocked(adminLearningApi.path, { partial: true }),
  practice: vi.mocked(adminLearningApi.practiceSets, { partial: true }),
}

const RouteTabsStub = { name: 'RouteTabs', props: ['tabs', 'label'], template: '<div />' }

function mountTabs(props?: { skip?: ContentCountKey }) {
  return mount(AdminContentTabs, {
    props,
    global: { stubs: { RouteTabs: RouteTabsStub } },
  })
}

function renderedTabs(wrapper: VueWrapper) {
  return wrapper.getComponent(RouteTabs).props('tabs')
}

beforeEach(async () => {
  vi.resetAllMocks()
  setAccessToken(null)
  api.classes.mockResolvedValue({ totalItems: 6 })
  api.path.mockResolvedValue({ unitCount: 5 })
  api.practice.mockResolvedValue({ totalItems: 4 })
  await reloadContentCounts()
})

describe('shared admin content counts', () => {
  it('counts classes and lessons, Learn path units and practice activities', async () => {
    expect(api.classes).toHaveBeenLastCalledWith({ page: 0, size: 1 })
    expect(contentCounts.value).toEqual({ classes: 6, units: 5, practice: 4 })
  })

  it('keeps the latest refresh when overlapping reloads finish out of order', async () => {
    const first = deferred<{ totalItems: number }>()
    api.classes.mockReturnValueOnce(first.promise)
    const old = reloadContentCounts()
    api.classes.mockResolvedValueOnce({ totalItems: 1 })
    await reloadContentCounts()
    first.resolve({ totalItems: 6 })
    await old
    expect(contentCounts.value.classes).toBe(1)
  })

  it('hides only a failed current count and preserves the other current results', async () => {
    api.classes.mockRejectedValueOnce(new Error('Unavailable'))
    await reloadContentCounts()
    expect(contentCounts.value).toEqual({ classes: null, units: 5, practice: 4 })
  })

  it('loads all three counts on first mount in a fresh session and shows no review queue', async () => {
    setAccessToken('next-session')
    api.classes.mockResolvedValue({ totalItems: 9 })
    api.path.mockResolvedValue({ unitCount: 7 })
    api.practice.mockResolvedValue({ totalItems: 3 })
    vi.clearAllMocks()

    const wrapper = mountTabs()
    await flushPromises()

    expect(api.classes).toHaveBeenCalledTimes(1)
    expect(api.path).toHaveBeenCalledTimes(1)
    expect(api.practice).toHaveBeenCalledTimes(1)
    expect(renderedTabs(wrapper).map((tab) => [tab.label, tab.count])).toEqual([
      ['Classes', 9],
      ['Learning path', 7],
      ['Practice library', 3],
    ])
  })

  it('reuses the session unit count on subsequent tab mounts instead of re-fetching the full learning path', async () => {
    api.classes.mockResolvedValue({ totalItems: 8 })
    api.practice.mockResolvedValue({ totalItems: 2 })
    vi.clearAllMocks()

    mountTabs()
    await flushPromises()

    expect(api.classes).toHaveBeenCalledTimes(1)
    expect(api.path).not.toHaveBeenCalled()
    expect(api.practice).toHaveBeenCalledTimes(1)
    expect(contentCounts.value).toEqual({ classes: 8, units: 5, practice: 2 })
  })

  it('skips fetching the learning path when skip="units" is set and preserves synced unit counts', async () => {
    setAccessToken('fresh-session')
    const classesPending = deferred<{ totalItems: number }>()
    api.classes.mockReturnValueOnce(classesPending.promise)
    api.practice.mockResolvedValue({ totalItems: 4 })
    vi.clearAllMocks()

    mountTabs({ skip: 'units' })
    syncContentCount('units', 12)
    classesPending.resolve({ totalItems: 10 })
    await flushPromises()

    expect(api.path).not.toHaveBeenCalled()
    expect(contentCounts.value).toEqual({ classes: 10, units: 12, practice: 4 })
  })

  it.each([
    ['classes', 14],
    ['practice', 18],
  ] as const)('skips fetching %s when its own page supplies the count', async (key, total) => {
    setAccessToken(`${key}-session`)
    vi.clearAllMocks()

    mountTabs({ skip: key })
    syncContentCount(key, total)
    await flushPromises()

    expect(api[key]).not.toHaveBeenCalled()
    expect(contentCounts.value).toEqual({ classes: 6, units: 5, practice: 4, [key]: total })
  })

  it('keeps a count synced while a full reload (including units) is in flight', async () => {
    setAccessToken('in-flight-session')
    const pathPending = deferred<{ unitCount: number }>()
    api.path.mockReturnValueOnce(pathPending.promise)
    const reloading = reloadContentCounts()

    syncContentCount('units', 11)
    pathPending.resolve({ unitCount: 5 })
    await reloading

    expect(contentCounts.value.units).toBe(11)
  })

  it('clears cached counts and discards in-flight responses when AUTH_INVALIDATED_EVENT fires', async () => {
    const classesPending = deferred<{ totalItems: number }>()
    api.classes.mockReturnValueOnce(classesPending.promise)
    const pending = reloadContentCounts()

    expect(contentCounts.value).toEqual({ classes: 6, units: 5, practice: 4 })
    window.dispatchEvent(new Event(AUTH_INVALIDATED_EVENT))
    expect(contentCounts.value).toEqual({ classes: null, units: null, practice: null })

    classesPending.resolve({ totalItems: 99 })
    await pending
    expect(contentCounts.value).toEqual({ classes: null, units: null, practice: null })
  })

  it('clears previous-session counts synchronously on mount before the new session reload finishes', async () => {
    setAccessToken('session-b')
    const classesPending = deferred<{ totalItems: number }>()
    const pathPending = deferred<{ unitCount: number }>()
    const practicePending = deferred<{ totalItems: number }>()
    api.classes.mockReturnValueOnce(classesPending.promise)
    api.path.mockReturnValueOnce(pathPending.promise)
    api.practice.mockReturnValueOnce(practicePending.promise)

    const wrapper = mountTabs()

    expect(renderedTabs(wrapper).map((tab) => tab.count)).toEqual([null, null, null])

    classesPending.resolve({ totalItems: 2 })
    pathPending.resolve({ unitCount: 3 })
    practicePending.resolve({ totalItems: 4 })
    await flushPromises()
    expect(contentCounts.value).toEqual({ classes: 2, units: 3, practice: 4 })
  })
})
