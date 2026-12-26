import { AxiosError } from 'axios'
import { describe, expect, it } from 'vitest'

import {
  axiosHttpError,
  axiosResponse,
  capturedForm,
  expectRequests,
  installAxiosCapture,
  restoreAxiosAdapterAfterEach,
} from '@/test/axiosCapture'

import { adminClassesApi, adminQuizDraftApi, lessonEditorApi } from './adminClasses'

restoreAxiosAdapterAfterEach()

const UPDATED_AT = '2026-10-02T08:00:00.423110+08:00'
const LESSON = { lessonId: 11, updatedAt: UPDATED_AT }
const DETAILS = { title: 'Hawker Food Mandarin', description: null, categoryId: 3, bestAfterUnit: 3 }
const QUESTION = { questionType: 'MULTIPLE_CHOICE' as const, questionText: 'What does 茶 mean?', points: 2 }

function loseWriteResponse(saved: object | null) {
  return installAxiosCapture((config) => {
    if (config.method !== 'get') throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config, {})
    if (!saved) throw axiosHttpError(config, 404, { success: false, message: 'Class was not found.' })
    return axiosResponse(config, 200, { success: true, data: saved })
  })
}

describe('admin class authoring API', () => {
  it('checks the class version as well as the details when saving before publication', async () => {
    const calls = installAxiosCapture()
    await adminClassesApi.saveDetails(7, DETAILS, 'revision', UPDATED_AT)
    expect(calls[0]?.params).toEqual({ expectedRevision: 'revision', expectedUpdatedAt: UPDATED_AT })
  })

  it.each([
    ['publish', 'PUBLISHED', true],
    ['publish', 'DRAFT', false],
    ['archive', 'ARCHIVED', true],
    ['archive', 'PUBLISHED', false],
    ['restore', 'DRAFT', true],
    ['restore', 'PUBLISHED', true],
    ['restore', 'ARCHIVED', false],
    ['restore', 'UNKNOWN', false],
  ] as const)('checks a lost %s response against the stored status %s', async (action, status, applied) => {
    const saved = { status }
    const calls = loseWriteResponse(saved)
    const change = adminClassesApi[action](7, UPDATED_AT)
    if (applied) await expect(change).resolves.toBe(saved)
    else await expect(change).rejects.toThrow('Network Error')
    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET'])
  })

  it('confirms a move only if the lesson is in the requested position', async () => {
    const saved = { units: [{ id: 70, lessons: [{ id: 12 }, { id: 11 }] }] }
    const calls = loseWriteResponse(saved)
    await expect(adminClassesApi.moveLessonEarlier(7, 12, { unitId: 70, index: 0 }, UPDATED_AT)).resolves.toBe(saved)
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: '/admin/lessons/12/move-earlier',
      params: { expectedUpdatedAt: UPDATED_AT },
    })
    await expect(adminClassesApi.moveLessonEarlier(7, 11, { unitId: 70, index: 0 }, UPDATED_AT)).rejects.toThrow(
      'Network Error',
    )
  })

  it('does not confirm a move in unit 70 when another editor moved the lesson to unit 71', async () => {
    loseWriteResponse({
      units: [
        { id: 70, lessons: [{ id: 11 }] },
        { id: 71, lessons: [{ id: 12 }] },
      ],
    })
    await expect(adminClassesApi.moveLessonEarlier(7, 12, { unitId: 70, index: 0 }, UPDATED_AT)).rejects.toThrow(
      'Network Error',
    )
  })

  it('confirms deletion only when the class is gone', async () => {
    loseWriteResponse({ status: 'DRAFT' })
    await expect(adminClassesApi.remove(7, UPDATED_AT)).rejects.toThrow('Network Error')
    loseWriteResponse(null)
    await expect(adminClassesApi.remove(7, UPDATED_AT)).resolves.toBeUndefined()
  })

  it('maps the classes list, the class page, its units and lessons', async () => {
    await expectRequests([
      [() => adminClassesApi.list({ keyword: 'tea', type: 'LESSON', status: 'DRAFT', page: 1 }), 'GET /admin/classes'],
      [() => adminClassesApi.create(DETAILS), 'POST /admin/classes'],
      [() => adminClassesApi.classPage(7), 'GET /admin/classes/7'],
      [() => adminClassesApi.saveDetails(7, DETAILS, 'class-revision'), 'PUT /admin/classes/7'],
      [() => adminClassesApi.publish(7, UPDATED_AT), 'POST /admin/classes/7/publish'],
      [() => adminClassesApi.archive(7, UPDATED_AT), 'POST /admin/classes/7/archive'],
      [() => adminClassesApi.restore(7, UPDATED_AT), 'POST /admin/classes/7/restore'],
      [() => adminClassesApi.remove(7, UPDATED_AT), 'DELETE /admin/classes/7'],
      [() => adminClassesApi.addUnit(7, 'Unit 1: At the Hawker Stall'), 'POST /admin/classes/7/units'],
      [() => adminClassesApi.renameUnit(70, 'Unit 1: Ordering', UPDATED_AT), 'PUT /admin/units/70'],
      [() => adminClassesApi.addLesson(70, 'At the Hawker Stall'), 'POST /admin/units/70/lessons'],
    ])
  })

  it('binds a copied lesson to the original operation when its receipt is retried', async () => {
    const calls = installAxiosCapture()
    await lessonEditorApi.copy(11, 'copy-1')
    expect(calls).toMatchObject([{ method: 'POST', url: '/admin/lessons/11/copy', params: { operationId: 'copy-1' } }])
  })

  it('maps the lesson editor, its publishing and the AI quiz draft', async () => {
    await expectRequests([
      [() => lessonEditorApi.get(11), 'GET /admin/lessons/11'],
      [
        () => lessonEditorApi.saveContent(LESSON, { title: 'T', unitId: 70, keyPhrases: [] }),
        'PUT /admin/lessons/11/content',
      ],
      [
        () =>
          lessonEditorApi.saveVideo(LESSON, {
            title: 'Campus tour',
            file: new File(['v'], 'tour.mp4', { type: 'video/mp4' }),
            durationSeconds: 95,
          }),
        'POST /admin/lessons/11/video',
      ],
      [() => lessonEditorApi.removeVideo(LESSON), 'DELETE /admin/lessons/11/video'],
      [
        () =>
          lessonEditorApi.addActivity(LESSON, {
            type: 'TRACING',
            title: 'Trace',
            characters: [{ character: '好', pinyin: 'hǎo', meaning: null }],
          }),
        'POST /admin/lessons/11/activities',
      ],
      [
        () =>
          lessonEditorApi.updateActivity(LESSON, 5, {
            type: 'MATCHING',
            title: 'Match',
            pairs: [
              { chinese: '好', pinyin: 'hǎo', meaning: 'good' },
              { chinese: '茶', pinyin: 'chá', meaning: 'tea' },
            ],
          }),
        'PUT /admin/lessons/11/activities/matching/5',
      ],
      [() => lessonEditorApi.addQuiz(LESSON, { title: 'T', hintsAllowed: false }), 'POST /admin/lessons/11/quizzes'],
      [() => lessonEditorApi.updateQuiz(LESSON, 3, { hintsAllowed: true }), 'PUT /admin/lessons/11/quizzes/3'],
      [() => lessonEditorApi.addQuestion(LESSON, 3, QUESTION), 'POST /admin/lessons/11/quizzes/3/questions'],
      [() => lessonEditorApi.updateQuestion(LESSON, 30, QUESTION), 'PUT /admin/lessons/11/questions/30'],
      [() => lessonEditorApi.deleteQuestion(LESSON, 30), 'DELETE /admin/lessons/11/questions/30'],
      [() => lessonEditorApi.keepQuestion(LESSON, 30), 'POST /admin/lessons/11/questions/30/keep'],
      [() => lessonEditorApi.publish(LESSON), 'POST /admin/lessons/11/publish'],
      [() => lessonEditorApi.archive(LESSON), 'POST /admin/lessons/11/archive'],
      [() => lessonEditorApi.restore(LESSON), 'POST /admin/lessons/11/restore'],
      [() => lessonEditorApi.discardChanges(LESSON), 'DELETE /admin/lessons/11/revision'],
      [() => adminQuizDraftApi.availability(), 'GET /admin/ai/quiz-draft/availability'],
      [
        () =>
          adminQuizDraftApi.draft({
            lessonId: 11,
            topic: 'places on campus',
            level: 'HSK 1',
            numberOfQuestions: 1,
            languagePreference: 'en',
          }),
        'POST /admin/ai/quiz-draft',
      ],
    ])
  })

  it('sends the list filters as query parameters, and a question’s Undo place and AI draft mark in its body', async () => {
    const calls = installAxiosCapture()

    await adminClassesApi.list({ keyword: 'tea', type: 'CLASS', status: 'PUBLISHED', page: 2, size: 10 })
    await lessonEditorApi.addQuestion(LESSON, 3, { ...QUESTION, position: 5, aiDraft: true }, 'undo-operation')

    expect(calls[0]?.params).toEqual({ keyword: 'tea', type: 'CLASS', status: 'PUBLISHED', page: 2, size: 10 })
    expect(calls[1]?.data).toEqual({ ...QUESTION, position: 5, aiDraft: true })
    expect(calls[1]?.params).toEqual({ operationId: 'undo-operation', expectedUpdatedAt: UPDATED_AT })
  })

  it('uploads a video as a form that can be cancelled and has 30 minutes, without a length it does not know', async () => {
    const calls = installAxiosCapture()
    const { signal } = new AbortController()
    const video = {
      title: 'Campus tour',
      file: new File(['v'], 'tour.mp4', { type: 'video/mp4' }),
      durationSeconds: 95,
    }

    await lessonEditorApi.saveVideo(LESSON, video, signal)
    await lessonEditorApi.saveVideo(LESSON, { ...video, durationSeconds: null })

    expect(calls[0]?.params).toEqual({ expectedUpdatedAt: UPDATED_AT })
    expect(calls[0]?.timeout).toBe(1_800_000)
    expect(calls[0]?.signal).toBe(signal)
    const form = capturedForm(calls, 0)
    expect(form.get('title')).toBe('Campus tour')
    expect(form.get('file')).toBe(video.file)
    expect(form.get('durationSeconds')).toBe('95')
    expect(capturedForm(calls, 1).has('durationSeconds')).toBe(false)
  })

  it('uses the same receipt for a video upload and its conditional readback', async () => {
    const calls = installAxiosCapture()
    const operationId = '084f9d48-b678-4b42-8d59-86d8f5ea18c1'
    const file = new File(['v'], 'tour.mp4', { type: 'video/mp4' })
    await lessonEditorApi.saveVideo(LESSON, { title: 'Tour', file, durationSeconds: 1 }, undefined, operationId)
    await lessonEditorApi.get(LESSON.lessonId, operationId)
    expect(calls[0]?.params).toEqual({ expectedUpdatedAt: UPDATED_AT, operationId })
    expect(calls[1]?.params).toEqual({ operationId })
  })

  it('gives an AI quiz draft 45 seconds', async () => {
    const calls = installAxiosCapture()
    await adminQuizDraftApi.draft({
      lessonId: 11,
      topic: 'tea',
      level: 'HSK 1',
      numberOfQuestions: 2,
      languagePreference: 'en',
    })
    expect(calls[0]).toMatchObject({ url: '/admin/ai/quiz-draft', timeout: 45_000 })
  })
})
