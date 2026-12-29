import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import type { studentClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import type { hintApi } from '@/api/learn'
import ClassMatching from '@/components/classes/ClassMatching.vue'
import ClassTracing from '@/components/classes/ClassTracing.vue'
import { onDataChange, receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { routes } from '@/router/routes'
import { stubSpeech } from '@/test/fakeSpeech'
import { apiStatusError, buttonNamed, deferred, withSetup } from '@/test/helpers'
import { hintSettings } from '@/test/learnFixtures'
import { mountAtRoute } from '@/test/routes'
import type { ActivityOutcome, ActivityPlay } from '@/types/classes'

const api = vi.hoisted(() => ({
  activity: vi.fn<typeof studentClassesApi.activity>(),
  completeActivity: vi.fn<typeof studentClassesApi.completeActivity>(),
}))
const queueClassNoticeOnPlainClick = vi.hoisted(() => vi.fn())

vi.mock('@/api/classes', () => ({
  studentClassesApi: api,
}))
vi.mock('@/api/learn', () => ({
  hintApi: { settings: vi.fn<typeof hintApi.settings>(async () => hintSettings({ mode: 'OFF' })) },
  xpApi: { rewards: vi.fn() },
}))
vi.mock('@/composables/useClassNotice', () => ({ queueClassNoticeOnPlainClick }))

import StudentClassActivityPage from './StudentClassActivityPage.vue'

const play: ActivityPlay = {
  revision: 'cards-v1',
  classId: 1,
  lessonId: 1,
  type: 'FLASHCARDS',
  id: 6,
  title: 'Classmate Phrases',
  hintsAllowed: true,
  number: 1,
  activityCount: 3,
  lessonTitle: 'Meeting Classmates',
  next: { type: 'TRACING', id: 6 },
  cards: [
    { chinese: '你好', pinyin: 'nǐ hǎo', meaning: 'Hello' },
    { chinese: '再见', pinyin: 'zàijiàn', meaning: 'Goodbye' },
  ],
  characters: [],
  words: [],
  meanings: [],
}

const matchingPlay: ActivityPlay = {
  ...play,
  type: 'MATCHING',
  id: 9,
  title: 'Match Phrases',
  number: 2,
  next: null,
  cards: [],
  words: [{ id: 1, chinese: '你好', pinyin: 'nǐ hǎo' }],
  meanings: ['Hello'],
}

const outcome: ActivityOutcome = { done: true, pairs: [], lessonCompletedNow: false }
const PATH = '/student/classes/1/lessons/1/activities/flashcards/6'
const MATCHING_PATH = '/student/classes/1/lessons/1/activities/matching/9'

function mountActivity(path = PATH) {
  return mountAtRoute(StudentClassActivityPage, path)
}

/** Next through the cards: Next on the last one finishes the set. */
async function reviewEveryCard(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="flashcard-next"]').trigger('click')
  await wrapper.get('[data-testid="activity-finish"]').trigger('click')
  await flushPromises()
}

describe('StudentClassActivityPage', () => {
  beforeEach(() => {
    api.activity.mockResolvedValue(play)
    api.completeActivity.mockResolvedValue(outcome)
  })

  it('hides flashcard audio when the last Mandarin voice is removed', async () => {
    const speech = stubSpeech([{ lang: 'cmn' }])
    const { wrapper } = await mountActivity()
    const bar = wrapper.get('.class-player-row')
    await bar.get('button').trigger('click')
    expect(speech.utterance().text).toBe('你好')
    speech.setVoices([{ lang: 'yue' }])
    await flushPromises()
    expect(bar.find('button').exists()).toBe(false)
  })

  it('turns each card face up again and ignores a double click that would finish the last card', async () => {
    const { wrapper } = await mountActivity()
    const card = () => wrapper.get('.class-flashcard')
    await card().trigger('click')
    expect(card().text()).toContain('Hello')
    const next = wrapper.get('[data-testid="flashcard-next"]').element
    next.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
    await flushPromises()
    expect(wrapper.get('[data-testid="activity-finish"]').element).toBe(next)
    next.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }))
    await flushPromises()
    expect(api.completeActivity).not.toHaveBeenCalled()
    expect(card().attributes('aria-pressed')).toBe('false')
    await card().trigger('click')
    expect(card().text()).toContain('Goodbye')
    await buttonNamed(wrapper, 'Previous').trigger('click')
    expect(card().attributes('aria-pressed')).toBe('false')
    expect(card().text()).toContain('你好')
    expect(card().text()).not.toContain('Hello')
  })

  it('goes through the cards, then shows the done band with Practise again and Next activity', async () => {
    const completion = deferred<ActivityOutcome>()
    api.completeActivity.mockReturnValueOnce(completion.promise)
    const { wrapper } = await mountActivity()
    expect(wrapper.get('h1').text()).toBe('Classmate Phrases')
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Meeting Classmates')
    expect(wrapper.text()).toContain('Card 1 of 2')
    expect(buttonNamed(wrapper, 'Previous').attributes('aria-disabled')).toBe('true')

    await reviewEveryCard(wrapper)
    expect(wrapper.text()).toContain('Card 2 of 2')
    expect(buttonNamed(wrapper, 'Previous').element.disabled).toBe(true)
    completion.resolve(outcome)
    await flushPromises()

    expect(api.completeActivity).toHaveBeenCalledWith('FLASHCARDS', 6, 'cards-v1', expect.any(String))
    const band = wrapper.get('[data-testid="activity-done"]')
    expect(band.text()).toContain('Completed')
    expect(band.text()).toContain('All 2 cards reviewed.')
    expect(wrapper.find('[data-testid="activity-finish"]').exists()).toBe(false)
    const next = wrapper.get('.focus-footer .btn-primary')
    expect(next.text()).toBe('Next activity')
    expect(next.attributes('href')).toBe('/student/classes/1/lessons/1/activities/tracing/6')

    await buttonNamed(wrapper, 'Practise again').trigger('click')
    expect(wrapper.find('[data-testid="activity-done"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Card 1 of 2')
  })

  it('names the traced characters in the house list style', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    api.activity.mockResolvedValue({
      ...play,
      type: 'TRACING',
      cards: [],
      characters: ['你', '好', '吗'].map((character) => ({ character, pinyin: '', meaning: '' })),
    })
    const { wrapper } = await mountActivity('/student/classes/1/lessons/1/activities/tracing/6')

    wrapper.findComponent(ClassTracing).vm.$emit('finish')
    await flushPromises()

    expect(wrapper.get('[data-testid="activity-done"]').text()).toContain('You traced 你, 好 and 吗.')
  })

  it('keeps the current card through a mismatched refresh, then restarts on a newly published revision', async () => {
    const { wrapper } = await mountActivity()
    await wrapper.get('[data-testid="flashcard-next"]').trigger('click')
    api.activity.mockResolvedValueOnce(matchingPlay)
    receiveDataChange('study')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.get('.class-flashcard-word').text()).toBe('再见')
    api.activity.mockResolvedValueOnce({ ...play, revision: 'cards-v2', cards: play.cards.slice(0, 1) })
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('.class-flashcard-word').text()).toBe('你好')
    expect(wrapper.text()).toContain('This activity changed.')
    expect(api.completeActivity).not.toHaveBeenCalled()
  })

  it('uses the actual lesson and class on a link with mismatched parents', async () => {
    const { wrapper, router } = await mountActivity(
      '/student/classes/9/lessons/8/activities/flashcards/6?from=saved#activity',
    )
    expect(router.currentRoute.value.fullPath).toBe(`${PATH}?from=saved#activity`)
    expect(api.activity).toHaveBeenCalledExactlyOnceWith(play.type, play.id)
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/classes/1/lessons/1')
  })

  it('keeps the current card when the dashboard corrects the parent ids of a saved link', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push(PATH)
    const wrapper = mount({ template: '<RouterView />' }, { global: { plugins: [createPinia(), router] } })
    await flushPromises()
    await wrapper.get('[data-testid="flashcard-next"]').trigger('click')

    await router.push('/student/classes/9/lessons/8/activities/flashcards/6?from=saved')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(`${PATH}?from=saved`)
    expect(wrapper.text()).toContain('Card 2 of 2')
    expect(api.activity).toHaveBeenCalledExactlyOnceWith(play.type, play.id)
  })

  it('does not mark cards reviewed for a different login', async () => {
    const { wrapper } = await mountActivity()
    setAccessToken('other-session')
    onTestFinished(() => setAccessToken(null))
    await reviewEveryCard(wrapper)
    expect(api.completeActivity).not.toHaveBeenCalled()
  })

  it('never takes the progress bar back when practising again', async () => {
    const { wrapper } = await mountActivity()
    const bar = () => Number(wrapper.get('.focus-topbar [role="progressbar"]').attributes('aria-valuenow'))
    const before = bar()

    await reviewEveryCard(wrapper)
    const done = bar()
    expect(done).toBeGreaterThan(before)
    await buttonNamed(wrapper, 'Practise again').trigger('click')
    expect(bar()).toBe(done)
  })

  it('finishes the lesson from an earlier activity done last, instead of leading to one that is done', async () => {
    api.completeActivity.mockResolvedValue({ ...outcome, lessonCompletedNow: true })
    const { wrapper } = await mountActivity()
    await reviewEveryCard(wrapper)
    const finish = wrapper.get('.focus-footer .btn-primary')
    expect(finish.text()).toBe('Finish lesson')
    expect(finish.attributes('href')).toBe('/student/classes/1/lessons/1')
    await finish.trigger('click')
    expect(queueClassNoticeOnPlainClick).toHaveBeenCalledOnce()
  })

  it('ends the last activity with Finish lesson, which confirms a completed lesson on the lesson page', async () => {
    api.activity.mockResolvedValue({ ...play, next: null })
    api.completeActivity.mockResolvedValue({ ...outcome, lessonCompletedNow: true })
    const { wrapper } = await mountActivity()

    await reviewEveryCard(wrapper)
    const finish = wrapper.get('[data-testid="finish-lesson"]')
    expect(finish.attributes('href')).toBe('/student/classes/1/lessons/1')
    await finish.trigger('click')

    expect(queueClassNoticeOnPlainClick).toHaveBeenCalledWith(expect.any(MouseEvent), {
      message: 'Lesson completed.',
      targetRoute: 'student-class-lesson',
    })
  })

  it('leaves without asking: each finished activity is already saved', async () => {
    const { wrapper, router } = await mountActivity()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
  })

  it.each(['confirmed', 'lost'])(
    'lets the page opened by Back read the lesson again when the save finishes after leaving (%s response)',
    async (response) => {
      const completion = deferred<ActivityOutcome>()
      api.completeActivity.mockReturnValueOnce(completion.promise)
      const { wrapper } = await mountActivity()
      const reread = vi.fn()
      withSetup(() => onDataChange(['study'], reread))
      await reviewEveryCard(wrapper)
      wrapper.unmount()

      if (response === 'confirmed') completion.resolve(outcome)
      else completion.reject(new Error('Response lost'))
      await flushPromises()
      expect(reread).toHaveBeenCalledOnce()

      const again = await mountActivity()
      await reviewEveryCard(again.wrapper)
      expect(again.wrapper.find('[data-testid="activity-done"]').exists()).toBe(true)
      expect(reread).toHaveBeenCalledOnce()
    },
  )

  it('says so when the progress cannot be saved', async () => {
    api.completeActivity.mockRejectedValue({ response: { status: 422 } })
    const { wrapper } = await mountActivity()

    await reviewEveryCard(wrapper)

    expect(wrapper.text()).toContain('Your progress could not be saved.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.text()).toContain('Kemajuan anda tidak dapat disimpan.')
    expect(api.completeActivity).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="activity-done"]').exists()).toBe(false)
  })

  it('retries the same run after a lost acknowledgement without confusing an earlier completion with it', async () => {
    api.activity.mockResolvedValue({ ...play, next: null })
    api.completeActivity
      .mockRejectedValueOnce(new Error('Lost response'))
      .mockResolvedValueOnce({ ...outcome, lessonCompletedNow: true })
    const { wrapper } = await mountActivity()
    await reviewEveryCard(wrapper)
    expect(wrapper.text()).toContain('We couldn’t confirm whether your progress was saved.')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.completeActivity.mock.calls[1]).toEqual(api.completeActivity.mock.calls[0])
    expect(wrapper.get('[data-testid="finish-lesson"]').text()).toBe('Finish lesson')
    await buttonNamed(wrapper, 'Practise again').trigger('click')
    await reviewEveryCard(wrapper)
    expect(api.completeActivity.mock.calls[2]?.[3]).not.toBe(api.completeActivity.mock.calls[0]?.[3])
  })

  it.each([
    [409, 'This lesson is no longer available. Your progress is kept.', 'Open class', '/student/classes/1'],
    [
      409,
      'This class is archived. You can still open its lessons and your results.',
      'Open lesson',
      '/student/classes/1/lessons/1',
    ],
    [404, 'Activity was not found.', 'Open lesson', '/student/classes/1/lessons/1'],
  ])('leads out of an activity that was withdrawn meanwhile (%i: %s)', async (status, message, label, href) => {
    const refused = apiStatusError(status, message)
    function expectWayOut(wrapper: VueWrapper) {
      expect(wrapper.get('h1').text()).toBe('Classes')
      const panel = wrapper.get('.state-panel')
      expect(panel.text()).toContain(message.slice(0, message.indexOf('.')))
      expect(panel.find('button').exists()).toBe(false)
      expect(panel.get('a').text()).toBe(label)
      expect(panel.get('a').attributes('href')).toBe(href)
    }
    api.completeActivity.mockRejectedValueOnce(refused)
    const { wrapper } = await mountActivity()
    await reviewEveryCard(wrapper)
    expect(wrapper.find('[data-testid="activity-finish"]').exists()).toBe(false)
    expectWayOut(wrapper)

    // Opened again from its address, it says the same there.
    api.activity.mockRejectedValue(refused)
    const again = await mountActivity()
    expectWayOut(again.wrapper)
    expect(again.router.currentRoute.value.fullPath).toBe(PATH)
  })

  it('reloads the new cards after publication without marking the old exercise done', async () => {
    api.completeActivity.mockRejectedValueOnce(apiStatusError(409, 'This activity changed. Reload it to start again.'))
    const { wrapper } = await mountActivity()
    await reviewEveryCard(wrapper)
    expect(wrapper.find('[data-testid="activity-done"]').exists()).toBe(false)
    api.activity.mockResolvedValue({ ...play, revision: 'cards-v2' })
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    await reviewEveryCard(wrapper)
    expect(api.completeActivity).toHaveBeenLastCalledWith('FLASHCARDS', 6, 'cards-v2', expect.any(String))
  })

  it('ends the last activity with Open lesson, and no notice, while the lesson is still in progress', async () => {
    api.activity.mockResolvedValue({ ...play, next: null })
    const { wrapper } = await mountActivity()

    await reviewEveryCard(wrapper)
    const open = wrapper.get('[data-testid="finish-lesson"]')
    expect(open.text()).toBe('Open lesson')
    await open.trigger('click')
    expect(queueClassNoticeOnPlainClick).not.toHaveBeenCalled()
  })

  it('goes back from Finish lesson to Open lesson, and no notice, once the activity is practised again', async () => {
    api.activity.mockResolvedValue({ ...play, next: null })
    api.completeActivity.mockResolvedValueOnce({ ...outcome, lessonCompletedNow: true })
    const { wrapper } = await mountActivity()
    await reviewEveryCard(wrapper)
    expect(wrapper.get('[data-testid="finish-lesson"]').text()).toBe('Finish lesson')

    await buttonNamed(wrapper, 'Practise again').trigger('click')
    await reviewEveryCard(wrapper)
    const open = wrapper.get('[data-testid="finish-lesson"]')
    expect(open.text()).toBe('Open lesson')
    await open.trigger('click')
    expect(queueClassNoticeOnPlainClick).not.toHaveBeenCalled()
  })

  it('resets state and discards an in-flight completion when navigating in-place to another activity', async () => {
    const firstSave = deferred<ActivityOutcome>()
    api.completeActivity.mockReturnValueOnce(firstSave.promise)
    const { wrapper, router } = await mountActivity()

    await reviewEveryCard(wrapper)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]').element.disabled).toBe(true)

    api.activity.mockResolvedValue(matchingPlay)
    await router.push(MATCHING_PATH)
    await flushPromises()

    firstSave.resolve(outcome)
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Match Phrases')
    expect(wrapper.find('[data-testid="activity-done"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]').element.disabled).toBe(false)
  })

  it('cannot be left while the matching board is checked, shows a failed check, and ends when every pair is right', async () => {
    api.activity.mockResolvedValue(matchingPlay)
    const { wrapper } = await mountActivity(MATCHING_PATH)
    const close = wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]')
    const matching = wrapper.getComponent(ClassMatching)

    matching.vm.$emit('busy', true)
    await flushPromises()
    expect(close.element.disabled).toBe(true)
    matching.vm.$emit('busy', false)
    matching.vm.$emit('error', 'Could not check your match.')
    await flushPromises()
    expect(close.element.disabled).toBe(false)
    expect(wrapper.text()).toContain('Could not check your match.')
    matching.vm.$emit('outcome', { ...outcome, lessonCompletedNow: true })
    await flushPromises()
    expect(wrapper.get('[data-testid="activity-done"]').text()).toContain('1 pair is correct.')
    expect(wrapper.text()).not.toContain('Could not check your match.')
  })

  it('retries loading when the activity request fails', async () => {
    api.activity.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(play)
    const { wrapper } = await mountActivity()

    expect(wrapper.text()).toContain('This activity could not be loaded')
    expect(wrapper.text()).not.toContain('Loading')
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Classmate Phrases')
  })

  it('redirects to unauthorized with the activity deep link when the class has not been joined (409)', async () => {
    api.activity.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { message: 'Join this class to open its lessons.', data: { classId: 1, lessonId: 1 } },
      },
    })
    const { router } = await mountActivity('/student/classes/2/lessons/2/activities/flashcards/6')

    expect(router.currentRoute.value.name).toBe('unauthorized')
    expect(router.currentRoute.value.query.redirect).toBe(PATH)
  })
})
