import { describe, expect, it, vi } from 'vitest'

import { axiosResponse, expectRequests, installAxiosCapture, restoreAxiosAdapterAfterEach } from '@/test/axiosCapture'

import { publicClassesApi, studentClassesApi, videoBlob } from './classes'

restoreAxiosAdapterAfterEach()

describe('class API wrappers', () => {
  it('maps the catalogue and the learner class endpoints', async () => {
    await expectRequests([
      [() => publicClassesApi.search({ page: 0, size: 12 }), 'GET /public/classes'],
      [() => publicClassesApi.detail(7), 'GET /public/classes/7'],
      [() => publicClassesApi.topics(), 'GET /public/categories'],
      [() => studentClassesApi.myClasses(), 'GET /students/classes'],
      [() => studentClassesApi.catalogue({ page: 0, size: 12 }), 'GET /students/classes/catalogue'],
      [() => studentClassesApi.catalogueMembership(), 'GET /students/classes/catalogue/membership'],
      [() => studentClassesApi.classPage(7), 'GET /students/classes/7'],
      [() => studentClassesApi.join(7), 'POST /students/classes/7/join'],
      [() => studentClassesApi.leave(7), 'POST /students/classes/7/leave'],
      [() => studentClassesApi.lesson(11), 'GET /students/classes/lessons/11'],
      [() => studentClassesApi.markVideoWatched(11, 3), 'POST /students/classes/lessons/11/video/watched'],
      [() => studentClassesApi.activity('FLASHCARDS', 3), 'GET /students/classes/activities/flashcards/3'],
      [() => studentClassesApi.completeActivity('TRACING', 4), 'POST /students/classes/activities/tracing/4/complete'],
      [() => studentClassesApi.checkMatching(5, []), 'POST /students/classes/activities/matching/5/check'],
      [() => studentClassesApi.matchingHint(5, 2), 'POST /students/classes/activities/matching/5/hint'],
      [() => studentClassesApi.startQuiz(9), 'POST /students/classes/quizzes/9/attempts'],
      [
        () => studentClassesApi.saveAnswer(40, { questionId: 1, optionId: 2 }),
        'PUT /students/classes/quiz-attempts/40/answers',
      ],
      [() => studentClassesApi.clearAnswer(40, 1), 'DELETE /students/classes/quiz-attempts/40/answers/1'],
      [() => studentClassesApi.hint(40, 1), 'POST /students/classes/quiz-attempts/40/hint'],
      [() => studentClassesApi.discardAttempt(40), 'DELETE /students/classes/quiz-attempts/40'],
      [() => studentClassesApi.submitQuiz(40), 'POST /students/classes/quiz-attempts/40/submit'],
      [() => studentClassesApi.quizResult(40), 'GET /students/classes/quiz-attempts/40'],
    ])

    const calls = installAxiosCapture()
    await publicClassesApi.search({ page: 1, size: 12 })
    await studentClassesApi.checkMatching(5, [{ wordId: 1, meaning: 'tea' }])
    await studentClassesApi.matchingHint(5, 2)
    await studentClassesApi.saveAnswer(40, { questionId: 1, optionId: 2 })
    await studentClassesApi.hint(40, 1)
    await studentClassesApi.markVideoWatched(11, 3)

    expect(calls[0]?.params).toEqual({ page: 1, size: 12 })
    expect(calls[1]?.data).toEqual({ pairs: [{ wordId: 1, meaning: 'tea' }] })
    expect(calls[2]?.data).toEqual({ wordId: 2 })
    expect(calls[3]?.data).toEqual({ questionId: 1, optionId: 2 })
    expect(calls[4]?.data).toEqual({ questionId: 1 })
    expect(calls[5]?.params).toEqual({ videoId: 3 })
  })

  it('downloads an uploaded lesson video blob, stripping /api/v1 and forwarding timeout and abort signal', async () => {
    const controller = new AbortController()
    const payload = new Blob(['mp4-bytes'], { type: 'video/mp4' })
    const onProgress = vi.fn()
    const calls = installAxiosCapture((config) => {
      config.onDownloadProgress?.({ loaded: 3, bytes: 3, lengthComputable: false })
      config.onDownloadProgress?.({ loaded: 5, total: 12, progress: 5 / 12, bytes: 2, lengthComputable: true })
      return axiosResponse(config, 200, payload)
    })

    const blob = await videoBlob('/api/v1/students/classes/lessons/11/video', controller.signal, onProgress)

    expect(blob).toBe(payload)
    expect(onProgress.mock.calls).toEqual([[null], [42]])
    expect(calls).toHaveLength(1)
    expect(calls).toMatchObject([
      {
        url: '/students/classes/lessons/11/video',
        responseType: 'blob',
        timeout: 600_000,
        signal: controller.signal,
      },
    ])
  })
})
