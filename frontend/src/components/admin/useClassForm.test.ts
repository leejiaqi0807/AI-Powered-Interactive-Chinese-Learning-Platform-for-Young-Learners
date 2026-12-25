import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { publicClassesApi } from '@/api/classes'
import type { adminLearningApi } from '@/api/learn'
import { withSetup } from '@/test/helpers'
import { adminPath, adminUnit } from '@/test/learnFixtures'

const api = vi.hoisted(() => ({
  topics: vi.fn<typeof publicClassesApi.topics>(),
  path: vi.fn<typeof adminLearningApi.path>(),
}))

vi.mock('@/api/classes', () => ({ publicClassesApi: { topics: api.topics } }))
vi.mock('@/api/learn', () => ({ adminLearningApi: { path: api.path } }))

import { useClassForm } from './useClassForm'

describe('useClassForm', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    api.topics.mockResolvedValue([{ id: 1, name: 'Daily life' }])
    api.path.mockResolvedValue(
      adminPath([adminUnit(1, 'Pinyin and tones'), adminUnit(3, 'First sentences', { hskLevel: 2, status: 'DRAFT' })]),
    )
  })

  it('loads the themes and the Learn path once, when a form first needs them', async () => {
    const { result } = withSetup(() => useClassForm(() => 'Title required'))
    expect(api.topics).not.toHaveBeenCalled()

    result.load()
    result.load()
    await flushPromises()

    expect(api.topics).toHaveBeenCalledOnce()
    expect(api.path).toHaveBeenCalledOnce()
    expect(result.themes.value).toEqual([{ id: 1, name: 'Daily life' }])
  })

  it('offers the units 1 to 12, named after the Learn path where it knows them', async () => {
    const { result } = withSetup(() => useClassForm(() => 'Title required'))
    expect(result.learnUnits.value.map((unit) => unit.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(result.learnUnits.value.every((unit) => unit.title === null)).toBe(true)

    result.load()
    await flushPromises()

    expect(result.learnUnits.value.slice(0, 4)).toEqual([
      { number: 1, title: 'Pinyin and tones', draft: false },
      { number: 2, title: null, draft: false },
      { number: 3, title: 'First sentences', draft: true },
      { number: 4, title: null, draft: false },
    ])
  })

  it('still offers the unit numbers when the Learn path cannot be loaded', async () => {
    api.path.mockRejectedValue(new Error('offline'))
    const { result } = withSetup(() => useClassForm(() => 'Title required'))

    result.load()
    await flushPromises()

    expect(result.learnUnits.value).toHaveLength(12)

    api.path.mockResolvedValue(adminPath([adminUnit(1, 'Pinyin')]))
    result.load()
    await flushPromises()
    expect(result.learnUnits.value[0]?.title).toBe('Pinyin')
    expect(api.path).toHaveBeenCalledTimes(2)
    expect(api.topics).toHaveBeenCalledOnce()
  })
})
