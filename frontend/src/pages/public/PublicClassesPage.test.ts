import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { publicClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import { buttonNamed, classCard, deferred, pageOf } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { ClassCard } from '@/types/classes'

const api = vi.hoisted(() => ({
  search: vi.fn<typeof publicClassesApi.search>(),
  topics: vi.fn<typeof publicClassesApi.topics>(),
}))
vi.mock('@/api/classes', () => ({ publicClassesApi: api }))

import PublicClassesPage from './PublicClassesPage.vue'

const SEE_ALL = '[data-testid="catalogue-see-all"]'

async function mountPage(path = '/classes'): Promise<VueWrapper> {
  return (await mountAtRoute(PublicClassesPage, path, { attachTo: document.body })).wrapper
}

function chip(wrapper: VueWrapper, label: string) {
  return wrapper.findAll('.filter-chip').find((button) => button.text().startsWith(label))!
}

function cardTitles(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.class-catalogue-card-title').map((title) => title.text())
}

beforeEach(() => {
  api.search.mockResolvedValue(
    pageOf(
      [
        classCard(1, 'Shopping and Prices', 'Travel', 4),
        classCard(2, 'Everyday Conversations', 'Daily life', 3),
        classCard(3, 'Travel Mandarin', 'Travel', 3),
      ],
      0,
      3,
      100,
    ),
  )
  api.topics.mockResolvedValue([
    { id: 1, name: 'Travel' },
    { id: 2, name: 'Daily life' },
  ])
})

describe('PublicClassesPage', () => {
  it('keeps the public catalogue and selected theme when another tab signs in during loading', async () => {
    const first = deferred<ReturnType<typeof pageOf<ClassCard>>>()
    const trip = classCard(1, 'Travel Mandarin', 'Travel')
    api.search.mockReturnValueOnce(first.promise).mockResolvedValueOnce(pageOf([trip], 1, 101, 100))
    const wrapper = await mountPage('/classes?theme=Travel')
    setAccessToken('student-session')
    // A consistent 100 + 1 response keeps this test about the session change during pagination.
    const greetings = Array.from({ length: 100 }, (_, i) => classCard(i + 2, 'Greetings ' + i, 'Daily life'))
    first.resolve(pageOf(greetings, 0, 101, 100))
    await flushPromises()
    expect(api.search).toHaveBeenCalledTimes(2)
    expect(chip(wrapper, 'Daily life').text()).toBe('Daily life\u00a0· 100')
    expect(cardTitles(wrapper)).toEqual([trip.title])
    expect(wrapper.vm.$route.query.theme).toBe('Travel')
  })

  it('lists every class on the shared card: initials, theme, title, lessons and where it fits in Learn', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('h1').text()).toBe('Explore classes')
    expect(wrapper.findAll('.filter-chip').map((button) => button.text().replace(/\s+/g, ' '))).toEqual([
      'All · 3',
      'Travel · 2',
      'Daily life · 1',
    ])
    const first = wrapper.get('.class-catalogue-card')
    expect(first.get('.class-avatar').text()).toBe('SP')
    expect(first.get('.tag').text()).toBe('Travel')
    expect(first.get('.class-catalogue-card-meta').text()).toBe('5 lessons · Beginner · best after Unit 4')
    expect(first.get('a').attributes('href')).toBe('/classes/1')
  })

  it('offers "See all classes" under the results only while a theme is selected', async () => {
    const wrapper = await mountPage()
    expect(cardTitles(wrapper)).toEqual(['Shopping and Prices', 'Everyday Conversations', 'Travel Mandarin'])
    expect(wrapper.find(SEE_ALL).exists()).toBe(false)

    await chip(wrapper, 'Daily life').trigger('click')

    expect(cardTitles(wrapper)).toEqual(['Everyday Conversations'])
    const seeAll = wrapper.get(SEE_ALL)
    expect(seeAll.text()).toBe('See all classes')
    expect(seeAll.classes()).toContain('btn-secondary')
    // The chips carry the counts; the row under the results does not repeat them.
    const row = wrapper.get('.class-catalogue-more')
    expect(row.get('p').text()).toBe('Looking for something else?')
    expect(row.text()).not.toMatch(/\d/)
  })

  it('clears the filter and moves the focus to the All chip', async () => {
    const wrapper = await mountPage()
    await chip(wrapper, 'Travel').trigger('click')
    expect(cardTitles(wrapper)).toEqual(['Shopping and Prices', 'Travel Mandarin'])

    await wrapper.get(SEE_ALL).trigger('click')
    await flushPromises()

    expect(cardTitles(wrapper)).toHaveLength(3)
    expect(wrapper.find(SEE_ALL).exists()).toBe(false)
    const all = chip(wrapper, 'All')
    expect(all.attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(all.element)
  })

  it('shows placeholder cards while loading', async () => {
    api.search.mockReturnValueOnce(deferred<never>().promise)
    const wrapper = await mountPage()
    expect(wrapper.findAll('.class-catalogue-card.is-skeleton')).toHaveLength(4)
  })

  it('says why the catalogue is empty', async () => {
    api.search.mockResolvedValueOnce(pageOf([], 0, 0, 100))
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('No classes yet')
    expect(wrapper.text()).toContain('New classes appear here once the MandarinSpark team publishes them.')
  })

  it('retries the original filter and keeps pagination in both the address and class links', async () => {
    const cards = Array.from({ length: 13 }, (_, index) => classCard(index + 1, `Trip ${index + 1}`, 'Travel'))
    api.search.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(pageOf(cards, 0, cards.length, 100))
    const wrapper = await mountPage('/classes?theme=Travel&ref=home#list')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(cardTitles(wrapper)).toHaveLength(12)

    await buttonNamed(wrapper, 'Next').trigger('click')
    await flushPromises()
    expect(cardTitles(wrapper)).toEqual(['Trip 13'])
    expect(wrapper.vm.$route.query).toEqual({ theme: 'Travel', page: '2', ref: 'home' })
    expect(wrapper.vm.$route.hash).toBe('#list')
    expect(wrapper.get('.class-catalogue-card a').attributes('href')).toBe('/classes/13?theme=Travel&page=2')

    await chip(wrapper, 'All').trigger('click')
    await flushPromises()
    expect(cardTitles(wrapper)[0]).toBe('Trip 1')
    expect(wrapper.vm.$route.fullPath).toBe('/classes?ref=home#list')
    expect(api.search).toHaveBeenCalledTimes(2)
  })

  it('restores a saved theme and corrects pages or themes missing from the current catalogue', async () => {
    const wrapper = await mountPage('/classes?theme=Travel&page=99')
    expect(cardTitles(wrapper)).toEqual(['Shopping and Prices', 'Travel Mandarin'])
    expect(wrapper.vm.$route.fullPath).toBe('/classes?theme=Travel')
    await wrapper.vm.$router.push('/classes?theme=Retired&page=99&ref=home')
    await flushPromises()
    expect(cardTitles(wrapper)).toHaveLength(3)
    expect(wrapper.vm.$route.fullPath).toBe('/classes?ref=home')
  })

  it('lets the visitor leave a stale catalogue link while the classes are loading', async () => {
    const catalogue = deferred<ReturnType<typeof pageOf<ClassCard>>>()
    const destination = deferred<boolean>()
    api.search.mockReturnValueOnce(catalogue.promise)
    const { router } = await mountAtRoute(PublicClassesPage, '/classes?theme=Retired')
    router.beforeResolve((to) => (to.path === '/help' ? destination.promise : true))

    const leaving = router.push('/help')
    await flushPromises()
    catalogue.resolve(pageOf([classCard(1, 'Shopping', 'Travel')]))
    await flushPromises()
    destination.resolve(true)
    await leaving

    expect(router.currentRoute.value.path).toBe('/help')
  })
})
