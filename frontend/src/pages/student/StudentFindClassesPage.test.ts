import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { publicClassesApi, studentClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import { receiveDataChange } from '@/composables/dataChanges'
import { classCard, deferred, pageOf } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { PageResponse } from '@/types/api'
import type { ClassCard } from '@/types/classes'

const api = vi.hoisted(() => ({
  catalogue: vi.fn<typeof studentClassesApi.catalogue>(),
  catalogueMembership: vi.fn<typeof studentClassesApi.catalogueMembership>(),
  topics: vi.fn<typeof publicClassesApi.topics>(),
}))

vi.mock('@/api/classes', () => ({
  studentClassesApi: { catalogue: api.catalogue, catalogueMembership: api.catalogueMembership },
  publicClassesApi: { topics: api.topics },
}))

import StudentFindClassesPage from './StudentFindClassesPage.vue'

const catalogue = [
  classCard(1, 'Everyday Conversations', 'Daily life', 3),
  classCard(2, 'Shopping and Prices', 'Travel', 4),
  classCard(5, 'Travel Mandarin', 'Travel', 3),
]

async function mountPage() {
  return (await mountAtRoute(StudentFindClassesPage, '/student/classes/find')).wrapper
}

describe('StudentFindClassesPage', () => {
  beforeEach(() => {
    api.catalogue.mockResolvedValue(pageOf([]))
    api.topics.mockResolvedValue([])
    api.catalogueMembership.mockResolvedValue({ joinedCount: 0, plannedClassIds: [] })
  })

  it('lists the classes on the shared card, with theme chips and the plan’s classes tagged', async () => {
    api.catalogue.mockResolvedValue(pageOf(catalogue))
    api.topics.mockResolvedValue([
      { id: 1, name: 'Travel' },
      { id: 2, name: 'Daily life' },
    ])
    api.catalogueMembership.mockResolvedValue({ joinedCount: 2, plannedClassIds: [2, 5] })
    const wrapper = await mountPage()

    // The Find classes tab already counts the classes, so All has no count of its own.
    expect(wrapper.findAll('.filter-chip').map((chip) => chip.text().replace(/\s+/g, ' '))).toEqual([
      'All',
      'Travel · 2',
      'Daily life · 1',
    ])
    const cards = wrapper.findAll('.class-catalogue-card')
    expect(cards.map((item) => item.get('.class-avatar').text())).toEqual(['EC', 'SP', 'TM'])
    expect(cards[0]!.text()).toContain('5 lessons · Beginner · best after Unit 3')
    expect(cards[0]!.find('[data-testid="in-your-plan"]').exists()).toBe(false)
    expect(cards[1]!.get('[data-testid="in-your-plan"]').text()).toBe('In your plan')
    expect(cards[2]!.get('[data-testid="in-your-plan"]').text()).toBe('In your plan')
    expect(cards[1]!.get('.btn').text()).toBe('View class')
    expect(cards[1]!.findAll('a')).toHaveLength(1)
    expect(cards[1]!.get('a').attributes('href')).toBe('/student/classes/2')
    expect(cards[1]!.get('a').attributes('aria-label')).toBe('View class Shopping and Prices')
    expect(wrapper.findAll('.route-tab-count').map((badge) => badge.text())).toEqual(['2', '3'])
  })

  it('says the learner joined every class only when they joined some', async () => {
    api.catalogueMembership.mockResolvedValue({ joinedCount: 2, plannedClassIds: [] })
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('You have joined every class')
    expect(wrapper.get('.state-panel a.btn-primary').attributes('href')).toBe('/student/classes')
    const tab = wrapper.findAll('.route-tab').find((link) => link.text().includes('My classes'))!
    expect(tab.get('.route-tab-count').text()).toBe('2')
    expect(api.catalogueMembership).toHaveBeenCalledTimes(1)
    await wrapper.get('.state-panel a.btn-primary').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe('/student/classes')
  })

  it('still says that every class was joined while a failed membership refresh is retried', async () => {
    api.catalogueMembership
      .mockResolvedValueOnce({ joinedCount: 2, plannedClassIds: [] })
      .mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()
    receiveDataChange('study')
    await flushPromises()
    expect(wrapper.text()).toContain('You have joined every class')

    const updated = deferred<{ joinedCount: number; plannedClassIds: number[] }>()
    api.catalogueMembership.mockReturnValueOnce(updated.promise)
    await wrapper.get('.data-notice button').trigger('click')
    expect(wrapper.text()).toContain('You have joined every class')
    updated.resolve({ joinedCount: 3, plannedClassIds: [] })
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.get('.route-tab-count').text()).toBe('3')
  })

  it('stops fetching personal catalogue pages when the account changes', async () => {
    const pending = deferred<PageResponse<ClassCard>>()
    api.catalogue.mockReturnValueOnce(pending.promise)
    const wrapper = await mountPage()
    setAccessToken('other-session')
    pending.resolve(pageOf(catalogue, 0, 101, 100))
    await flushPromises()
    expect(api.catalogue).toHaveBeenCalledOnce()
    expect(wrapper.find('.class-catalogue-card').exists()).toBe(false)
  })

  it('rechecks membership before declaring the empty catalogue complete', async () => {
    api.catalogueMembership
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ joinedCount: 2, plannedClassIds: [] })
    const wrapper = await mountPage()
    expect(wrapper.text()).not.toContain('No classes yet')
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('You have joined every class')
    expect(api.catalogueMembership).toHaveBeenCalledTimes(2)
  })

  it('can return to My classes even when membership is offline and no cards are available', async () => {
    api.catalogueMembership.mockRejectedValue(new Error('offline'))
    const wrapper = await mountPage()
    expect(wrapper.text()).not.toContain('No classes yet')
    await wrapper.get('.state-panel a.btn-primary').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.fullPath).toBe('/student/classes')
  })

  it('says there are no classes yet when the catalogue is empty and nothing was joined', async () => {
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('No classes yet')
    expect(wrapper.text()).not.toContain('You have joined every class')
  })

  it('shows localized loading copy while membership is still loading for an empty catalogue', async () => {
    const pendingMembership = deferred<{ joinedCount: number; plannedClassIds: number[] }>()
    api.catalogueMembership.mockReturnValue(pendingMembership.promise)
    const wrapper = await mountPage()

    expect(wrapper.get('.state-panel').text()).toContain('Loading your content')
    expect(wrapper.text()).not.toContain('common.loading')
    expect(wrapper.text()).not.toContain('No classes yet')

    pendingMembership.resolve({ joinedCount: 0, plannedClassIds: [] })
    await flushPromises()
    expect(wrapper.text()).toContain('No classes yet')
  })

  it('keeps the catalogue available if personal badges cannot load', async () => {
    api.catalogue.mockResolvedValue(pageOf(catalogue))
    api.catalogueMembership.mockRejectedValue(new Error('temporarily unavailable'))
    const wrapper = await mountPage()
    expect(wrapper.findAll('.class-catalogue-card')).toHaveLength(3)
    expect(wrapper.find('[data-testid="in-your-plan"]').exists()).toBe(false)
    expect(wrapper.findAll('.route-tab-count').map((badge) => badge.text())).toEqual(['3'])

    api.catalogueMembership.mockResolvedValue({ joinedCount: 1, plannedClassIds: [2] })
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid="in-your-plan"]')).toHaveLength(1)
    expect(api.catalogue).toHaveBeenCalledOnce()
  })

  it('keeps the selected theme and cards while a failed catalogue refresh is retried', async () => {
    api.catalogue.mockResolvedValue(pageOf(catalogue))
    const wrapper = await mountPage()
    await wrapper.findAll('.filter-chip').at(-1)!.trigger('click')
    await flushPromises()
    api.catalogue.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange('study')
    await flushPromises()
    expect(wrapper.findAll('.class-catalogue-card')).toHaveLength(2)
    const updated = deferred<PageResponse<ClassCard>>()
    api.catalogue.mockReturnValueOnce(updated.promise)
    await wrapper.get('[role="alert"] button').trigger('click')
    expect(wrapper.findAll('.class-catalogue-card')).toHaveLength(2)
    updated.resolve(pageOf(catalogue.slice(0, 2)))
    await flushPromises()
    expect(wrapper.get('.class-catalogue-card-title').text()).toBe('Shopping and Prices')
    expect(wrapper.findAll('.class-catalogue-card')).toHaveLength(1)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })
})
