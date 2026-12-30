import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { studentClassesApi, videoBlob } from '@/api/classes'
import type { supportApi } from '@/api/ops'
import { onDataChange, receiveDataChange } from '@/composables/dataChanges'
import { setLocale } from '@/plugins/i18n'
import { stubSpeech } from '@/test/fakeSpeech'
import { apiStatusError, deferred, withSetup } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { mountAtRoute } from '@/test/routes'
import type { StudentLesson } from '@/types/classes'
import { storageKeys } from '@/utils/storage'

const api = vi.hoisted(() => ({
  lesson: vi.fn<typeof studentClassesApi.lesson>(),
  quizHistory: vi.fn<typeof studentClassesApi.quizHistory>(),
  markVideoWatched: vi.fn<typeof studentClassesApi.markVideoWatched>(),
  videoBlob: vi.fn<typeof videoBlob>(),
}))
const support = vi.hoisted(() => ({ create: vi.fn<typeof supportApi.create>() }))

vi.mock('@/api/classes', () => ({
  studentClassesApi: { lesson: api.lesson, markVideoWatched: api.markVideoWatched, quizHistory: api.quizHistory },
  videoBlob: api.videoBlob,
}))
vi.mock('@/api/ops', () => ({ supportApi: support }))

import StudentClassLessonPage from './StudentClassLessonPage.vue'

const flashcards = {
  type: 'FLASHCARDS',
  id: 6,
  title: 'Classmate Phrases',
  number: 1,
  done: true,
} satisfies StudentLesson['activities'][number]
const quiz = {
  id: 9,
  questionCount: 5,
  bestPercent: 80,
  attemptCount: 2,
  bestAttemptId: 3,
  inProgress: false,
} satisfies NonNullable<StudentLesson['quiz']>

const externalVideo = {
  id: 3,
  title: 'Old recording',
  externalUrl: 'https://example.test/old',
  streamPath: null,
  durationSeconds: null,
  watched: false,
}

function lesson(overrides: Partial<StudentLesson> = {}): StudentLesson {
  return {
    classId: 1,
    classTitle: 'Mandarin for Campus Life',
    title: 'Meeting Classmates',
    available: true,
    video: {
      id: 3,
      title: 'Meeting a classmate',
      externalUrl: null,
      streamPath: '/api/v1/students/classes/lessons/1/video/3/stream',
      durationSeconds: 375,
      watched: false,
    },
    keyPhrases: [{ chinese: '你叫什么名字？', pinyin: 'nǐ jiào shénme míngzi?', meaning: 'What’s your name?' }],
    activities: [flashcards, { type: 'MATCHING', id: 7, title: 'Match the Answers', number: 2, done: false }],
    quiz,
    stepsDone: 2,
    stepsTotal: 4,
    status: 'IN_PROGRESS',
    archived: false,
    ...overrides,
  }
}

function mountLesson() {
  return mountAtRoute(StudentClassLessonPage, '/student/classes/1/lessons/1')
}

async function requestVideoCompletion() {
  const { wrapper } = await mountLesson()
  await wrapper.get('.lesson-video-row button').trigger('click')
  await flushPromises()
  return wrapper
}

async function openVideoReport() {
  api.videoBlob.mockRejectedValue(new Error('offline'))
  const { wrapper } = await mountLesson()
  await wrapper.get('[data-testid="video-play"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-testid="video-report"]').trigger('click')
  return wrapper
}

describe('StudentClassLessonPage', () => {
  const createObjectURL = vi.fn(() => 'blob:current-video')
  const revokeObjectURL = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    support.create.mockResolvedValue({ number: 13, email: 'learner@example.test' })
    api.lesson.mockResolvedValue(lesson())
    api.markVideoWatched.mockResolvedValue(undefined)
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = createObjectURL
        static override revokeObjectURL = revokeObjectURL
      },
    )
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  })

  it('loads submitted attempts on demand and keeps the best result available when history fails', async () => {
    api.lesson.mockResolvedValue(lesson({ archived: true }))
    api.quizHistory.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      items: [{ attemptId: 4, percent: 60, submittedAt: '2026-05-18T10:04:00Z' }],
      page: 0,
      size: 5,
      totalItems: 2,
      totalPages: 1,
    })
    const { wrapper } = await mountLesson()
    expect(api.quizHistory).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="quiz-history"]').trigger('click')
    await flushPromises()
    expect(api.quizHistory).toHaveBeenCalledWith(9, 0)
    expect(wrapper.get('[data-testid="quiz-best"]').attributes('href')).toBe('/student/quiz/9/attempts/3')
    await wrapper.get('.student-lesson-quiz .data-notice button').trigger('click')
    await flushPromises()
    const previous = wrapper.get('[data-testid="quiz-history-list"] a')
    expect(previous.attributes('href')).toBe('/student/quiz/9/attempts/4')
    expect(previous.text()).toContain('60%')
  })

  it('updates the list and the count when a new quiz attempt is submitted in another tab', async () => {
    let count = 2
    api.quizHistory.mockImplementation(async () => ({
      items: [{ attemptId: count, percent: 60, submittedAt: '2026-05-18T10:04:00Z' }],
      page: 0,
      size: 5,
      totalItems: count,
      totalPages: 1,
    }))
    const { wrapper } = await mountLesson()
    const toggle = wrapper.get('[data-testid="quiz-history"]')
    await toggle.trigger('click')
    await flushPromises()
    async function submitElsewhere(attemptCount: number) {
      count = attemptCount
      api.lesson.mockResolvedValueOnce(lesson({ quiz: { ...quiz, attemptCount } }))
      receiveDataChange('study:quiz')
      await flushPromises()
    }
    await submitElsewhere(3)
    expect(toggle.text()).toContain('All attempts (3)')
    expect(wrapper.get('[data-testid="quiz-history-list"]').text()).toContain('Attempt 3')

    // While the list is closed only its count follows.
    await toggle.trigger('click')
    await submitElsewhere(4)
    expect(toggle.text()).toContain('All attempts (4)')
    expect(api.quizHistory).toHaveBeenCalledTimes(2)
  })

  it('defers progress refresh until the video report closes, keeping the draft intact', async () => {
    const wrapper = await openVideoReport()
    const message = () => wrapper.get<HTMLTextAreaElement>('[data-testid="report-problem-message"]')
    await message().setValue('It stops after 10 seconds.')
    api.lesson.mockResolvedValueOnce(lesson({ video: null, status: 'COMPLETED' }))
    receiveDataChange('study:first')
    await flushPromises()
    receiveDataChange('study:second')
    await flushPromises()
    expect(api.lesson).toHaveBeenCalledOnce()
    expect(message().element.value).toBe('It stops after 10 seconds.')
    await wrapper.get('[data-testid="report-problem"] .overlay-header button').trigger('click')
    await flushPromises()
    expect(api.lesson).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Completed')
  })

  it('keeps a successful watch when an earlier refresh resolves during the write', async () => {
    const stale = deferred<StudentLesson>()
    const saving = deferred<void>()
    const original = lesson({ video: externalVideo })
    api.lesson
      .mockResolvedValueOnce(original)
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue(lesson({ video: { ...externalVideo, watched: true }, status: 'COMPLETED' }))
    api.markVideoWatched.mockReturnValueOnce(saving.promise)
    const { wrapper } = await mountLesson()
    receiveDataChange('study:first')
    await flushPromises()
    await wrapper.get('.lesson-video-row button').trigger('click')
    stale.resolve({ ...original })
    await flushPromises()
    saving.resolve()
    await flushPromises()
    expect(wrapper.get('.lesson-video-row button').text()).toBe('Watched')
    expect(wrapper.text()).toContain('Completed')
    expect(api.lesson).toHaveBeenCalledTimes(3)
  })

  it('offers a retry for a failed refresh without closing the video player', async () => {
    api.videoBlob.mockResolvedValue(new Blob(['video']))
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    const video = wrapper.get('video').element
    api.lesson.mockRejectedValueOnce(new Error('offline'))
    receiveDataChange('study:activity')
    await flushPromises()
    await wrapper.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(wrapper.get('video').element).toBe(video)
    expect(api.lesson).toHaveBeenCalledTimes(3)
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('still says that the lesson is unavailable while a failed refresh is retried', async () => {
    const withdrawn = lesson({ available: false })
    api.lesson.mockResolvedValueOnce(withdrawn).mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountLesson()
    receiveDataChange('study:activity')
    await flushPromises()
    const refreshed = deferred<StudentLesson>()
    api.lesson.mockReturnValueOnce(refreshed.promise)
    await wrapper.get('.data-notice button').trigger('click')
    expect(wrapper.get('.state-panel h2').text()).toBe('This lesson is no longer available')
    refreshed.resolve(withdrawn)
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('keeps attempt numbers stable across pages of a withdrawn lesson without offering a retake', async () => {
    api.lesson.mockResolvedValue(lesson({ available: false, quiz: { ...quiz, attemptCount: 6 } }))
    api.quizHistory.mockImplementation(async (_quiz: number, page: number) => ({
      items: Array.from({ length: page ? 1 : 5 }, (_, i) => ({
        attemptId: 6 - page * 5 - i,
        percent: 80,
        submittedAt: '2026-05-18T10:04:00Z',
      })),
      page,
      size: 5,
      totalItems: 6,
      totalPages: 2,
    }))
    const { wrapper, router } = await mountLesson()
    expect(wrapper.find('[data-testid="quiz-start"]').exists()).toBe(false)
    await wrapper.get('[data-testid="quiz-history"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="quiz-history-list"] a').text()).toContain('Attempt 6')
    await wrapper.get('.student-lesson-quiz .pagination-pages button:last-child').trigger('click')
    await flushPromises()
    const oldest = wrapper.get('[data-testid="quiz-history-list"] a')
    expect(oldest.text()).toContain('Attempt 1')
    expect(oldest.attributes('href')).toBe('/student/quiz/9/attempts/1')
    await wrapper.get('.state-panel a.btn-primary').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/classes/1')
  })

  it('shows the state, the next step, the content, the activities and the quiz with its best result', async () => {
    const { wrapper } = await mountLesson()

    expect(wrapper.get('h1').text()).toBe('Meeting Classmates')
    expect(wrapper.get('.class-avatar').text()).toBe('MC')
    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('In progress · 2 of 4 steps')
    expect(wrapper.get('[data-testid="lesson-next"]').text()).toBe('Continue: Match the Answers')
    expect(wrapper.get('[data-testid="lesson-next"]').classes()).toContain('btn-wrap')
    expect(wrapper.get('.lesson-video-row').text()).toContain('Meeting a classmate')
    expect(wrapper.get('.lesson-video-row').text()).toContain('6:15')
    expect(wrapper.text()).toContain('你叫什么名字？')
    expect(wrapper.text()).toContain('5 questions')
    expect(wrapper.text()).toContain('80%')
    expect(wrapper.get('[data-testid="quiz-start"]').text()).toBe('Retake quiz')
    // The best attempt, not the latest one.
    expect(wrapper.get('[data-testid="quiz-best"]').text()).toBe('See best result')
    expect(wrapper.get('[data-testid="quiz-best"]').attributes('href')).toBe('/student/quiz/9/attempts/3')
  })

  it('offers key phrase audio when a Mandarin voice becomes available', async () => {
    const speech = stubSpeech([{ lang: 'zh-HK' }])
    const { wrapper } = await mountLesson()
    const phrases = wrapper.get('.key-phrase-rows')
    expect(phrases.find('button').exists()).toBe(false)
    speech.setVoices([{ lang: 'zh-TW' }])
    await flushPromises()
    await phrases.get('button').trigger('click')
    expect(speech.utterance().text).toBe('你叫什么名字？')
  })

  it('makes each activity row one link: a chevron when done, Start when not', async () => {
    const { wrapper } = await mountLesson()

    const rows = wrapper.findAll('.student-lesson-activity-row')
    expect(rows.map((row) => row.findAll('a, button').length)).toEqual([1, 1])
    expect(rows.map((row) => row.get('a').attributes('href'))).toEqual([
      '/student/classes/1/lessons/1/activities/flashcards/6',
      '/student/classes/1/lessons/1/activities/matching/7',
    ])
    expect(rows.map((row) => row.get('a').attributes('title'))).toEqual([
      'Practise again: Classmate Phrases',
      'Start Match the Answers',
    ])
    expect(itemAt(rows, 0).find('.class-row-chevron').exists()).toBe(true)
    expect(itemAt(rows, 1).get('.btn').text()).toBe('Start')
    expect(rows.map((row) => row.get('.row-list-meta').text().replace(/\s+/g, ' '))).toEqual([
      'Flashcards · Done',
      'Matching',
    ])
  })

  it('restores the actual class on a saved lesson link without reading the lesson twice', async () => {
    const { wrapper, router } = await mountAtRoute(
      StudentClassLessonPage,
      '/student/classes/8/lessons/1?from=saved#quiz',
    )
    expect(router.currentRoute.value.fullPath).toBe('/student/classes/1/lessons/1?from=saved#quiz')
    expect(wrapper.get('[data-testid="lesson-next"]').attributes('href')).toBe(
      '/student/classes/1/lessons/1/activities/matching/7',
    )
    expect(api.lesson).toHaveBeenCalledTimes(1)
  })

  it('offers the class as the next step once the lesson is completed', async () => {
    api.lesson.mockResolvedValue(
      lesson({
        status: 'COMPLETED',
        stepsDone: 4,
        activities: [flashcards],
      }),
    )
    const { wrapper } = await mountLesson()

    expect(wrapper.text()).toContain('Completed · 4 of 4 steps')
    expect(wrapper.get('[data-testid="lesson-next"]').text()).toBe('Open class')
    expect(wrapper.get('[data-testid="lesson-next"]').attributes('href')).toBe('/student/classes/1')
  })

  it('sends a learner who finished the activities to the quiz', async () => {
    api.lesson.mockResolvedValue(
      lesson({
        activities: [flashcards],
        quiz: { ...quiz, attemptCount: 0, bestPercent: null, bestAttemptId: null },
      }),
    )
    const { wrapper } = await mountLesson()

    expect(wrapper.get('[data-testid="lesson-next"]').text()).toBe('Continue: Lesson quiz')
    expect(wrapper.get('[data-testid="quiz-start"]').text()).toBe('Start quiz')
    expect(wrapper.find('[data-testid="quiz-best"]').exists()).toBe(false)
  })

  it('says Start instead of Continue on the header CTA when the lesson has not started yet', async () => {
    api.lesson.mockResolvedValue(
      lesson({
        status: 'NOT_STARTED',
        stepsDone: 0,
        activities: [{ ...flashcards, done: false }],
      }),
    )
    const { wrapper } = await mountLesson()

    expect(wrapper.get('[data-testid="lesson-next"]').text()).toBe('Start: Classmate Phrases')
  })

  it('plays the video under its own bar, pauses it, and closes it', async () => {
    api.videoBlob.mockResolvedValue(new Blob(['video']))
    const { wrapper } = await mountLesson()

    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    const video = wrapper.get('video')
    expect(video.attributes('src')).toBe('blob:current-video')
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()

    await video.trigger('play')
    expect(wrapper.get('[data-testid="video-toggle"]').text()).toBe('Pause')
    await video.trigger('pause')
    expect(wrapper.get('[data-testid="video-toggle"]').text()).toBe('Play')
    expect(wrapper.text()).toContain('6:15')

    await video.trigger('ended')
    expect(api.markVideoWatched).toHaveBeenCalledWith(1, 3)

    await wrapper.get('[data-testid="video-close"]').trigger('click')
    expect(wrapper.find('video').exists()).toBe(false)
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:current-video')
    expect(wrapper.find('[data-testid="video-play"]').exists()).toBe(true)
  })

  it('uses the recording’s measured duration and seeks without reporting a completion', async () => {
    api.videoBlob.mockResolvedValue(new Blob(['video']))
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    const video = wrapper.get<HTMLVideoElement>('video')
    const seek = wrapper.get<HTMLInputElement>('.lesson-video-seek')
    expect(seek.element.max).toBe('375')
    vi.spyOn(video.element, 'duration', 'get').mockReturnValue(181.6)
    await video.trigger('loadedmetadata')
    expect(seek.element.max).toBe('182')

    video.element.currentTime = 43.5
    await video.trigger('timeupdate')
    expect(seek.attributes('aria-valuetext')).toBe('0:43 / 3:02')
    await seek.setValue('95')
    expect(video.element.currentTime).toBe(95)
    expect(seek.attributes('aria-valuetext')).toBe('1:35 / 3:02')
    expect(api.markVideoWatched).not.toHaveBeenCalled()
  })

  it('ignores queued media events from a recording after closing and reopening it', async () => {
    api.videoBlob.mockResolvedValue(new Blob(['video']))
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    const oldVideo = wrapper.get('video')
    await wrapper.get('[data-testid="video-close"]').trigger('click')
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    await oldVideo.trigger('play')
    await oldVideo.trigger('ended')
    await oldVideo.trigger('error')
    expect(api.markVideoWatched).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="video-toggle"]').text()).toBe('Play')
    expect(revokeObjectURL).toHaveBeenCalledOnce()
    await wrapper.get('video').trigger('ended')
    expect(api.markVideoWatched).toHaveBeenCalledExactlyOnceWith(1, 3)
  })

  it('destroys the embedded player when a refresh removes its link after archival', async () => {
    const video = { ...externalVideo, externalUrl: 'https://www.youtube.com/watch?v=N443C6HwE7g' }
    api.lesson
      .mockResolvedValueOnce(lesson({ video }))
      .mockResolvedValue(lesson({ video: { ...video, externalUrl: null }, archived: true }))
    const destroy = vi.fn()
    class Player {
      destroy = destroy
    }
    vi.stubGlobal('YT', { Player })
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    receiveDataChange('study:archived')
    await flushPromises()
    expect(destroy).toHaveBeenCalledOnce()
    expect(wrapper.get('.lesson-video-row').text()).toContain(video.title)
    expect(wrapper.find('.lesson-video button').exists()).toBe(false)
  })

  it('plays an embedded lesson in place, resumes on retry and saves only the end of the assigned video', async () => {
    const url = 'https://www.youtube.com/watch?v=N443C6HwE7g'
    const video = { ...externalVideo, externalUrl: url, durationSeconds: 144 }
    api.lesson.mockResolvedValue(lesson({ video }))
    const target = { getVideoUrl: () => url, playVideo: vi.fn(), destroy: vi.fn(), getCurrentTime: () => 37.8 }
    let events!: {
      onReady(event: { target: typeof target }): void
      onError(event: { target: typeof target }): void
      onStateChange(event: { target: typeof target; data: number }): void
    }
    const starts: number[] = []
    class Player {
      constructor(_: HTMLElement, options: { events: typeof events; playerVars: { start: number } }) {
        events = options.events
        starts.push(options.playerVars.start)
      }
      destroy = target.destroy
    }
    vi.stubGlobal('YT', { Player })
    const { wrapper } = await mountLesson()
    expect(wrapper.find('.lesson-video a').exists()).toBe(false)
    expect(starts).toEqual([])
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    events.onReady({ target })
    expect(api.videoBlob).not.toHaveBeenCalled()
    events.onError({ target })
    await flushPromises()
    expect(wrapper.get('[data-testid="video-error"]').text()).toContain('0:37')
    expect(api.markVideoWatched).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="video-retry"]').trigger('click')
    await flushPromises()
    expect(starts).toEqual([0, 35])
    events.onReady({ target })
    events.onStateChange({ target, data: 0 })
    await flushPromises()
    expect(api.markVideoWatched).toHaveBeenCalledWith(1, video.id)
    await wrapper.get('[data-testid="video-close"]').trigger('click')
    expect(target.destroy).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.lesson-video-row').text()).toContain('Watched')
  })

  it.each([
    ['https://www.youtube.com/results?search_query=mandarin', 'Find videos', false],
    ['https://example.test/mandarin-video', 'Open video', true],
  ] as const)(
    'saves viewing progress only after the learner confirms watching an external resource at %s',
    async (externalUrl, action, showDuration) => {
      api.lesson.mockResolvedValue(
        lesson({
          status: 'NOT_STARTED',
          stepsDone: 0,
          video: { ...externalVideo, externalUrl, durationSeconds: 120 },
        }),
      )
      const { wrapper } = await mountLesson()
      const row = wrapper.get('.lesson-video-row')
      const link = row.get('a')
      expect(link.text()).toContain(action)
      expect(link.attributes('href')).toBe(externalUrl)
      expect(row.text().includes('2:00')).toBe(showDuration)
      await link.trigger('click')
      expect(api.markVideoWatched).not.toHaveBeenCalled()
      const confirm = row.get('button')
      expect(confirm.text()).toBe('Mark as watched')
      await confirm.trigger('click')
      await flushPromises()
      expect(api.markVideoWatched).toHaveBeenCalledExactlyOnceWith(1, 3)
      expect(row.get('button').text()).toBe('Watched')
      expect(row.get('button').element.disabled).toBe(true)
      expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('In progress · 0 of 4 steps')
    },
  )

  it.each(['confirmed', 'lost'])(
    'refreshes a reopened lesson when the previous visit finishes marking its video (%s response)',
    async (response) => {
      const saving = deferred<void>()
      api.lesson.mockResolvedValue(lesson({ video: externalVideo }))
      api.markVideoWatched.mockReturnValueOnce(saving.promise)
      const first = await requestVideoCompletion()
      first.unmount()
      const { wrapper } = await mountLesson()
      expect(wrapper.get('.lesson-video-row button').text()).toBe('Mark as watched')

      api.lesson.mockResolvedValue(lesson({ video: { ...externalVideo, watched: true } }))
      if (response === 'confirmed') saving.resolve()
      else saving.reject(new Error('Response lost'))
      await flushPromises()
      expect(wrapper.get('.lesson-video-row button').text()).toBe('Watched')
      expect(api.markVideoWatched).toHaveBeenCalledOnce()
    },
  )

  it('reads back a saved watch after the server response is lost', async () => {
    const before = lesson({ video: externalVideo, status: 'NOT_STARTED', stepsDone: 0 })
    api.lesson.mockResolvedValueOnce(before).mockResolvedValueOnce({
      ...before,
      status: 'IN_PROGRESS',
      video: { ...externalVideo, watched: true },
    })
    api.markVideoWatched.mockRejectedValueOnce(new Error('lost response'))
    const wrapper = await requestVideoCompletion()

    expect(api.markVideoWatched).toHaveBeenCalledExactlyOnceWith(1, 3)
    expect(api.lesson.mock.calls).toEqual([[1], [1]])
    expect(wrapper.get('.lesson-video-row button').text()).toBe('Watched')
    expect(wrapper.get<HTMLButtonElement>('.lesson-video-row button').element.disabled).toBe(true)
    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('In progress · 0 of 4 steps')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('offers only a lesson reload while a changed video cannot be fetched', async () => {
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockRejectedValueOnce(new Error('temporarily offline'))
      .mockResolvedValueOnce(lesson({ video: { ...externalVideo, id: 8, title: 'Replacement video' } }))
    api.markVideoWatched.mockRejectedValueOnce({ response: { status: 409 } })
    const wrapper = await requestVideoCompletion()

    expect(wrapper.find('.lesson-video-row').exists()).toBe(false)
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.lesson-video-row').text()).toContain('Replacement video')
    expect(wrapper.get<HTMLButtonElement>('.lesson-video-row button').element.disabled).toBe(false)
    expect(api.markVideoWatched).toHaveBeenCalledExactlyOnceWith(1, 3)
    expect(api.lesson.mock.calls).toEqual([[1], [1], [1]])
  })

  it('ignores a late watch confirmation after navigation to another lesson', async () => {
    const previous = deferred<StudentLesson>()
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce(lesson({ title: 'Second lesson', video: { ...externalVideo, id: 8 } }))
    api.markVideoWatched.mockRejectedValueOnce(new Error('lost response'))
    const { wrapper, router } = await mountLesson()
    await wrapper.get('.lesson-video-row button').trigger('click')
    await flushPromises()
    await router.push('/student/classes/1/lessons/2')
    await flushPromises()
    previous.resolve(lesson({ video: { ...externalVideo, watched: true } }))
    await flushPromises()
    expect(api.lesson.mock.calls).toEqual([[1], [1], [2]])
    expect(wrapper.get('h1').text()).toBe('Second lesson')
    expect(wrapper.get<HTMLButtonElement>('.lesson-video-row button').element.disabled).toBe(false)
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('drops a late failed confirmation even after revisiting the same lesson', async () => {
    const previous = deferred<StudentLesson>()
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce(lesson({ title: 'Second lesson' }))
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
    api.markVideoWatched.mockRejectedValueOnce(new Error('lost response'))
    const { wrapper, router } = await mountLesson()
    await wrapper.get('.lesson-video-row button').trigger('click')
    await flushPromises()
    await router.push('/student/classes/1/lessons/2')
    await flushPromises()
    await router.push('/student/classes/1/lessons/1')
    await flushPromises()
    previous.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    await wrapper.get('.lesson-video-row button').trigger('click')
    expect(api.markVideoWatched).toHaveBeenCalledTimes(2)
  })

  it('refreshes a replaced video without marking the replacement as watched', async () => {
    const replacement = { ...externalVideo, id: 8, title: 'New recording', externalUrl: 'https://example.test/new' }
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockResolvedValueOnce(lesson({ video: replacement }))
    api.markVideoWatched.mockRejectedValueOnce({ response: { status: 409 } })
    const wrapper = await requestVideoCompletion()
    expect(api.markVideoWatched).toHaveBeenCalledExactlyOnceWith(1, 3)
    expect(wrapper.get('.lesson-video-row').text()).toContain('New recording')
    expect(wrapper.get('.lesson-video-row button').text()).toBe('Mark as watched')
    expect(wrapper.text()).toContain('The lesson changed. Check the current video before continuing.')
  })

  it.each([
    apiStatusError(409, 'This lesson is no longer available. Your progress is kept.'),
    new Error('lost response'),
  ])('says only that the lesson is unavailable when it was archived before its video was marked', async (reason) => {
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockResolvedValueOnce(lesson({ available: false, video: null }))
    api.markVideoWatched.mockRejectedValueOnce(reason)
    const wrapper = await requestVideoCompletion()
    expect(wrapper.get('.state-panel h2').text()).toBe('This lesson is no longer available')
    expect(wrapper.get('.state-panel').text()).toContain('It was archived. Your progress is kept.')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('says that the class was archived when its video can no longer be marked', async () => {
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockResolvedValueOnce(lesson({ video: externalVideo, archived: true }))
    const message = 'This class is archived. You can still open its lessons and your results.'
    api.markVideoWatched.mockRejectedValueOnce(apiStatusError(409, message))
    const wrapper = await requestVideoCompletion()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(message)
    expect(wrapper.text()).not.toContain('The lesson changed.')
  })

  it('says when the video did not load, retries it, and the file itself failing is the same state', async () => {
    const retried = deferred<Blob>()
    api.videoBlob.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retried.promise)
    const { wrapper } = await mountLesson()

    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="video-error"]').text()).toBe('Video didn’t load')
    expect(wrapper.text()).toContain('Still not loading?')

    await wrapper.get('[data-testid="video-retry"]').trigger('click')
    await flushPromises()
    expect(api.videoBlob).toHaveBeenCalledTimes(2)
    // It plays once it is all here, so the line says how far that is.
    expect(wrapper.get('.lesson-video-message').text()).toBe('Loading the video…')
    const [, , onProgress] = itemAt(api.videoBlob.mock.calls, 1)
    onProgress?.(35)
    await flushPromises()
    expect(wrapper.get('.lesson-video-message').text()).toMatch(/^Loading the video…\s*35%$/)
    retried.resolve(new Blob(['video']))
    await flushPromises()
    expect(wrapper.find('[data-testid="video-error"]').exists()).toBe(false)

    await wrapper.get('video').trigger('error')
    expect(wrapper.find('[data-testid="video-error"]').exists()).toBe(true)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:current-video')
  })

  it('says only that the lesson is unavailable when it was withdrawn with its video', async () => {
    api.videoBlob.mockRejectedValueOnce({ response: { status: 404 } })
    const { wrapper } = await mountLesson()
    api.lesson.mockResolvedValue(lesson({ available: false, video: null }))
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    expect(api.lesson).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.state-panel h2').text()).toBe('This lesson is no longer available')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it.each([404, 409])('shows the lesson as it is now when its video was replaced (%i)', async (status) => {
    const replaced = lesson({
      video: { ...lesson().video!, id: 77, title: 'New recording', streamPath: '/api/v1/students/new/stream' },
    })
    api.videoBlob.mockRejectedValueOnce({ response: { status } })
    const { wrapper } = await mountLesson()
    api.lesson.mockResolvedValue(replaced)
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="video-error"]').exists()).toBe(false)
    expect(wrapper.get('.lesson-video-row').text()).toContain('New recording')
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('The lesson changed.')
  })

  it('keeps the video error when the lesson still has the same recording', async () => {
    api.videoBlob.mockRejectedValueOnce({ response: { status: 404 } })
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    expect(api.lesson).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="video-error"]').text()).toBe('Video didn’t load')
    expect(wrapper.text()).not.toContain('The lesson changed.')
  })

  it('says that an uploaded recording was watched, also once the class is archived', async () => {
    const video = { ...lesson().video!, watched: true }
    api.lesson.mockResolvedValueOnce(lesson({ video }))
    const open = await mountLesson()
    expect(open.wrapper.get('.lesson-video-row').text()).toContain('· Watched')
    api.lesson.mockResolvedValueOnce(lesson({ archived: true, video: { ...video, streamPath: null } }))
    const archived = await mountLesson()
    expect(archived.wrapper.get('.lesson-video-row').text()).toContain('· Watched')
  })

  it('retries a failed video progress save and starts the lesson only once', async () => {
    api.lesson.mockResolvedValue(lesson({ status: 'NOT_STARTED', stepsDone: 0 }))
    api.videoBlob.mockResolvedValue(new Blob(['video']))
    api.markVideoWatched.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    await wrapper.get('video').trigger('ended')
    await flushPromises()
    const error = wrapper.get('.data-notice')
    expect(error.text()).toContain('Could not confirm your video viewing progress.')
    await error.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('In progress · 0 of 4 steps')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    await wrapper.get('video').trigger('ended')
    expect(api.markVideoWatched).toHaveBeenCalledTimes(2)
  })

  it('offers Play when autoplay is blocked and Retry when manual playback fails', async () => {
    api.videoBlob.mockResolvedValue(new Blob(['video']))
    vi.mocked(HTMLMediaElement.prototype.play)
      .mockRejectedValueOnce(new DOMException('Click to play', 'NotAllowedError'))
      .mockRejectedValueOnce(new DOMException('Unsupported recording', 'NotSupportedError'))
    const { wrapper } = await mountLesson()

    await wrapper.get('[data-testid="video-play"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="video-toggle"]').text()).toBe('Play')
    await wrapper.get('[data-testid="video-toggle"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="video-error"]').text()).toBe('Video didn’t load')
    await wrapper.get('[data-testid="video-retry"]').trigger('click')
    await flushPromises()
    expect(api.videoBlob).toHaveBeenCalledTimes(2)
    expect(wrapper.find('video').exists()).toBe(true)
  })

  it('requires a visible message before sending the video diagnostics', async () => {
    const wrapper = await openVideoReport()
    await wrapper.get('[data-testid="report-problem-message"]').setValue('\u200b\u2060')
    await wrapper.get('[data-testid="report-problem"] form').trigger('submit')
    expect(support.create).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Tell us what went wrong.')
  })

  it('reports a video that does not load to the team, the topic and message filled in', async () => {
    const wrapper = await openVideoReport()
    const dialog = wrapper.get('[data-testid="report-problem"]')
    expect(dialog.get('h2').text()).toBe('Contact support')
    expect(dialog.get<HTMLSelectElement>('select').element.value).toBe('CLASSES')
    const message = dialog.get<HTMLTextAreaElement>('[data-testid="report-problem-message"]')
    expect(message.element.value).toBe('The video “Meeting a classmate” in the Meeting Classmates lesson doesn’t load.')

    await message.setValue('It stops after 10 seconds.')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    const sent = itemAt(support.create.mock.calls, 0)[0]
    expect(sent).toMatchObject({ topic: 'CLASSES', subject: 'Lesson video won’t play' })
    expect(sent.message).toMatch(
      /^It stops after 10 seconds\.\n\nLesson: Meeting Classmates · Mandarin for Campus Life\n/,
    )
    expect(sent.message).toContain('Browser: ')
    expect(wrapper.find('[data-testid="report-problem"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Message sent. Track it in Support.')
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^support:/)
  })

  it.each([true, false])(
    'refreshes Support after a late video report that may have succeeded (%s)',
    async (unknown) => {
      const pending = deferred<never>()
      support.create.mockReturnValueOnce(pending.promise)
      const wrapper = await openVideoReport()
      await wrapper.get('[data-testid="report-problem"] form').trigger('submit')
      wrapper.unmount()

      const inbox = vi.fn()
      withSetup(() => onDataChange(['support'], inbox))
      pending.reject(unknown ? new Error('Lost receipt') : { response: { status: 422 } })
      await flushPromises()
      expect(inbox).toHaveBeenCalledTimes(unknown ? 1 : 0)
    },
  )

  it('attaches the lesson path without query parameters or fragments to a video ticket', async () => {
    const previous = window.location.href
    onTestFinished(() => history.replaceState(null, '', previous))
    history.replaceState(null, '', '/student/classes/1/lessons/1?from=private-link#private-section')
    const wrapper = await openVideoReport()
    await wrapper.get('[data-testid="report-problem"] form').trigger('submit')
    await flushPromises()
    const sent = itemAt(support.create.mock.calls, 0)[0].message
    expect(sent).toContain('Page: /student/classes/1/lessons/1\n')
    expect(sent).not.toContain('private')
  })

  it('keeps the longest allowed multi-line description and its diagnostics within the support ticket limit', async () => {
    const wrapper = await openVideoReport()
    const dialog = wrapper.get('[data-testid="report-problem"]')
    const field = dialog.get<HTMLTextAreaElement>('textarea')
    const firstLine = 'Line 1\nLine 2\n'
    const description = firstLine + '声'.repeat(field.element.maxLength - firstLine.length)
    await field.setValue(description)
    await dialog.get('form').trigger('submit')

    const sent = itemAt(support.create.mock.calls, 0)[0].message
    expect(sent.length).toBe(4000)
    expect(sent.split('\n')).toEqual([
      ...description.split('\n'),
      '',
      'Lesson: Meeting Classmates · Mandarin for Campus Life',
      `Page: ${window.location.pathname}`,
      `Browser: ${navigator.userAgent}`,
    ])
  })

  it('keeps the message and says why when sending the report fails, and needs a message to send', async () => {
    support.create.mockRejectedValueOnce({ request: {} })
    const wrapper = await openVideoReport()

    const message = wrapper.get<HTMLTextAreaElement>('[data-testid="report-problem-message"]')
    await message.setValue('  ')
    await message.trigger('blur')
    expect(wrapper.text()).toContain('Tell us what went wrong.')
    expect(wrapper.get('[data-testid="report-problem-send"]').attributes('disabled')).toBeDefined()

    await message.setValue('Still broken.')
    await wrapper.get('[data-testid="report-problem"] form').trigger('submit')
    await flushPromises()
    expect(message.element.value).toBe('Still broken.')
    expect(wrapper.get('[data-testid="report-problem-error"]').text()).toContain(
      'We couldn’t confirm your message was received.',
    )
    setLocale('zh-CN')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="report-problem-error"]').text()).toContain('暂时无法确认支持团队是否已收到消息。')
    await wrapper.get('[data-testid="report-problem"] form').trigger('submit')
    await flushPromises()
    expect(support.create).toHaveBeenCalledTimes(2)
    expect(support.create.mock.calls[1]).toEqual(support.create.mock.calls[0])
    expect(wrapper.find('[data-testid="report-problem"]').exists()).toBe(false)
  })

  it('shows a lesson of an archived class read-only: phrases and best score, nothing to play or retake', async () => {
    api.lesson.mockResolvedValue(
      lesson({
        status: 'COMPLETED',
        stepsDone: 4,
        archived: true,
        video: {
          id: 3,
          title: 'Saying hello',
          externalUrl: null,
          streamPath: null,
          durationSeconds: 280,
          watched: true,
        },
        activities: [{ type: 'FLASHCARDS', id: 6, title: 'Greeting Phrases', number: 1, done: true }],
      }),
    )
    const { wrapper } = await mountLesson()

    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('Completed · archived class')
    expect(wrapper.get('[data-testid="lesson-next"]').text()).toBe('Back to class')
    expect(wrapper.get('.lesson-video-row').text()).toContain('Saying hello')
    expect(wrapper.get('.lesson-video-row').text()).toContain('4:40')
    expect(wrapper.find('.lesson-video-row .btn').exists()).toBe(false)
    expect(wrapper.find('.student-lesson-activities-card a').exists()).toBe(false)
    expect(wrapper.get('[data-testid="quiz-start"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="quiz-best"]').attributes('href')).toBe('/student/quiz/9/attempts/3')
    expect(wrapper.text()).toContain('你叫什么名字？')
  })

  it('sends a learner who has not joined the class to the refused page, which offers the class', async () => {
    api.lesson.mockRejectedValue({
      response: {
        status: 409,
        data: { message: 'Join this class to open its lessons.', data: { classId: 1, lessonId: 1 } },
      },
    })
    const { router } = await mountLesson()

    expect(router.currentRoute.value.name).toBe('unauthorized')
    expect(router.currentRoute.value.query.redirect).toBe('/student/classes/1/lessons/1')
  })

  it('offers Find classes instead of guessing enrolment from an unverified parent', async () => {
    api.lesson.mockRejectedValue(apiStatusError(409, 'Join this class to open its lessons.'))
    const { wrapper, router } = await mountLesson()
    expect(router.currentRoute.value.name).toBe('student-class-lesson')
    expect(wrapper.get('a[href="/student/classes/find"]').text()).toBe('Find classes')
  })

  it('removes the current lesson when another tab leaves the class, even if redirection fails', async () => {
    const { wrapper, router } = await mountLesson()
    router.beforeEach(() => false)
    api.lesson.mockRejectedValueOnce({ response: { status: 409 } })
    receiveDataChange('study:left')
    await flushPromises()
    expect(wrapper.find('[data-testid="quiz-start"]').exists()).toBe(false)
    expect(wrapper.find('.state-panel').exists()).toBe(true)
  })

  it('clears the failed watch action when another tab already marked the video', async () => {
    api.lesson
      .mockResolvedValueOnce(lesson({ video: externalVideo }))
      .mockResolvedValueOnce(lesson({ video: { ...externalVideo, watched: true } }))
    api.markVideoWatched.mockRejectedValueOnce({ response: { status: 400 } })
    const wrapper = await requestVideoCompletion()
    expect(wrapper.find('.data-notice').exists()).toBe(true)
    receiveDataChange('study:watched')
    await flushPromises()
    expect(wrapper.get('.lesson-video-row button').text()).toBe('Watched')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it('stays on the new page if the previous lesson is refused after leaving', async () => {
    const pending = deferred<StudentLesson>()
    api.lesson.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountLesson()
    wrapper.unmount()
    await router.push('/student/classes')
    pending.reject({ response: { status: 409, data: {} } })
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('student-classes')
  })

  it('stops the last lesson’s video download when another lesson opens', async () => {
    const oldVideo = deferred<Blob>()
    api.videoBlob.mockReturnValueOnce(oldVideo.promise)
    const { wrapper, router } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    const oldSignal = api.videoBlob.mock.lastCall?.[1]

    await router.push('/student/classes/1/lessons/2')
    await flushPromises()
    expect(api.lesson).toHaveBeenLastCalledWith(2)
    expect(oldSignal?.aborted).toBe(true)

    oldVideo.resolve(new Blob(['old']))
    await flushPromises()
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(wrapper.find('video').exists()).toBe(false)
  })

  it('does not allocate a video URL when its request finishes after leaving', async () => {
    const video = deferred<Blob>()
    api.videoBlob.mockReturnValueOnce(video.promise)
    const { wrapper } = await mountLesson()
    await wrapper.get('[data-testid="video-play"]').trigger('click')
    wrapper.unmount()

    video.resolve(new Blob(['late']))
    await flushPromises()
    expect(createObjectURL).not.toHaveBeenCalled()
  })
})
