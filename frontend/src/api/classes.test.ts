import { describe, expect, it, vi } from 'vitest'

import {
  axiosHttpError,
  axiosResponse,
  expectRequests,
  installAxiosCapture,
  restoreAxiosAdapterAfterEach,
} from '@/test/axiosCapture'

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
      [() => studentClassesApi.leave(7, 37), 'POST /students/classes/7/leave'],
      [() => studentClassesApi.lesson(11), 'GET /students/classes/lessons/11'],
      [() => studentClassesApi.markVideoWatched(11, 3), 'POST /students/classes/lessons/11/video/watched'],
      [() => studentClassesApi.activity('FLASHCARDS', 3), 'GET /students/classes/activities/flashcards/3'],
      [
        () => studentClassesApi.completeActivity('TRACING', 4, 'v1', 'run'),
        'POST /students/classes/activities/tracing/4/complete',
      ],
      [
        () => studentClassesApi.checkMatching(5, [], 'board', 'run'),
        'POST /students/classes/activities/matching/5/check',
      ],
      [() => studentClassesApi.matchingHint(5, 2, 'board'), 'POST /students/classes/activities/matching/5/hint'],
      [() => studentClassesApi.startQuiz(9), 'POST /students/classes/quizzes/9/attempts'],
      [() => studentClassesApi.attemptState(40), 'GET /students/classes/quiz-attempts/40/state'],
      [
        () => studentClassesApi.saveAnswer(40, { questionId: 1, optionId: 2 }, 'v1'),
        'PUT /students/classes/quiz-attempts/40/answers',
      ],
      [() => studentClassesApi.clearAnswer(40, 1, 'v2'), 'DELETE /students/classes/quiz-attempts/40/answers/1'],
      [() => studentClassesApi.hint(40, 1), 'POST /students/classes/quiz-attempts/40/hint'],
      [() => studentClassesApi.discardAttempt(40, 'v3'), 'DELETE /students/classes/quiz-attempts/40'],
      [
        () => studentClassesApi.submitQuiz(40, [{ questionId: 1, optionId: 2 }]),
        'POST /students/classes/quiz-attempts/40/submit',
      ],
      [() => studentClassesApi.quizResult(40), 'GET /students/classes/quiz-attempts/40'],
    ])
  })

  it('sends what the learner did in the body, and the version or request it belongs to as parameters', async () => {
    const calls = installAxiosCapture()
    await publicClassesApi.search({ page: 1, size: 12 })
    await studentClassesApi.join(7, 'my-join')
    await studentClassesApi.leave(7, 37)
    await studentClassesApi.markVideoWatched(11, 3)
    await studentClassesApi.completeActivity('TRACING', 4, 'pad', 'run')
    await studentClassesApi.checkMatching(5, [{ wordId: 1, meaning: 'tea' }], 'board', 'run')
    await studentClassesApi.matchingHint(5, 2, 'board')
    await studentClassesApi.saveAnswer(40, { questionId: 1, optionId: 2 }, 'v1')
    await studentClassesApi.clearAnswer(40, 1, 'v2')
    await studentClassesApi.hint(40, 1)
    await studentClassesApi.discardAttempt(40, 'v3')

    expect(calls.map(({ params, data }) => ({ params, data }))).toEqual([
      { params: { page: 1, size: 12 } },
      { params: { requestId: 'my-join' } },
      { params: { expectedEnrolmentId: 37 } },
      { params: { videoId: 3 } },
      { params: { expectedRevision: 'pad', operationId: 'run' } },
      { params: { expectedRevision: 'board', operationId: 'run' }, data: { pairs: [{ wordId: 1, meaning: 'tea' }] } },
      { params: { expectedRevision: 'board' }, data: { wordId: 2 } },
      { params: { expectedUpdatedAt: 'v1' }, data: { questionId: 1, optionId: 2 } },
      { params: { expectedUpdatedAt: 'v2' } },
      { data: { questionId: 1 } },
      { params: { expectedUpdatedAt: 'v3' } },
    ])
  })

  it('checks the submitted attempt once after a lost response without submitting twice', async () => {
    const calls = installAxiosCapture((config) => {
      if (config.method === 'post') throw new Error('offline')
      return axiosResponse(config, 200, { success: true, data: { attemptId: 40 } })
    })
    const expectedAnswers = [
      { questionId: 1, optionId: 2 },
      { questionId: 2, answerText: '你好' },
    ]
    await expect(studentClassesApi.submitQuiz(40, expectedAnswers)).resolves.toEqual({ attemptId: 40 })
    expect(calls).toMatchObject([
      { method: 'POST', url: '/students/classes/quiz-attempts/40/submit', data: { expectedAnswers } },
      { method: 'GET', url: '/students/classes/quiz-attempts/40' },
    ])
  })

  it('pages past attempts separately from starting a new attempt', async () => {
    const calls = installAxiosCapture()
    await studentClassesApi.quizHistory(9, 1)
    expect(calls).toMatchObject([
      { method: 'GET', url: '/students/classes/quizzes/9/attempts', params: { page: 1, size: 5 } },
    ])
  })

  it('does not treat a stale answer conflict as a lost submission', async () => {
    const calls = installAxiosCapture((config) => {
      throw axiosHttpError(config, 409, {})
    })
    await expect(studentClassesApi.submitQuiz(40, [{ questionId: 1, optionId: 2 }])).rejects.toMatchObject({
      response: { status: 409 },
    })
    expect(calls).toHaveLength(1)
  })

  it('downloads the video behind a stream path: 10 minutes for it, its progress in percent, and a signal to cancel', async () => {
    const controller = new AbortController()
    const payload = new Blob(['mp4-bytes'], { type: 'video/mp4' })
    const calls = installAxiosCapture((config) => {
      config.onDownloadProgress?.({ loaded: 71, total: 200, bytes: 71, lengthComputable: true })
      // Without a length there is nothing to compare with.
      config.onDownloadProgress?.({ loaded: 90, bytes: 19, lengthComputable: false })
      return axiosResponse(config, 200, payload)
    })

    const onProgress = vi.fn()
    const blob = await videoBlob('/api/v1/students/classes/lessons/11/video', controller.signal, onProgress)

    expect(blob).toBe(payload)
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(35)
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
