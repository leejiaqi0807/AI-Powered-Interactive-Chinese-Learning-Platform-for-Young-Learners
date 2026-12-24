import { AxiosError } from 'axios'
import { describe, expect, it } from 'vitest'

import { http } from '@/api/http'
import {
  axiosHttpError,
  axiosResponse,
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

describe('admin class authoring API', () => {
  it('checks the class version as well as the details when saving before publication', async () => {
    const calls = installAxiosCapture()
    await adminClassesApi.saveDetails(7, DETAILS, 'revision', UPDATED_AT)
    expect(calls[0]?.params).toEqual({ expectedRevision: 'revision', expectedUpdatedAt: UPDATED_AT })
  })

  it('reads a class again when the answer to a change is lost, and takes what was saved', async () => {
    let saved: { status: string; units: { lessons: { id: number }[] }[] } | null = null
    http.defaults.adapter = async (config) => {
      if (config.method !== 'get') throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config, {})
      if (!saved) throw axiosHttpError(config, 404, { success: false, message: 'Class was not found.' })
      return axiosResponse(config, 200, { success: true, message: 'OK', data: saved })
    }
    const lost = { message: 'Network Error' }
    const lessons = [{ id: 12 }, { id: 11 }]

    saved = { status: 'PUBLISHED', units: [{ lessons }] }
    await expect(adminClassesApi.publish(7, UPDATED_AT)).resolves.toBe(saved)
    await expect(adminClassesApi.restore(7, UPDATED_AT)).resolves.toBe(saved)
    await expect(adminClassesApi.moveLessonEarlier(7, 12, 0, UPDATED_AT)).resolves.toBe(saved)
    // What was not saved stays an error.
    await expect(adminClassesApi.archive(7, UPDATED_AT)).rejects.toMatchObject(lost)
    await expect(adminClassesApi.moveLessonEarlier(7, 11, 0, UPDATED_AT)).rejects.toMatchObject(lost)
    await expect(adminClassesApi.remove(7, UPDATED_AT)).rejects.toMatchObject(lost)
    saved = null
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
    const videoFile = new File(['v'], 'tour.mp4', { type: 'video/mp4' })

    await adminClassesApi.list({ keyword: 'tea', type: 'CLASS', status: 'PUBLISHED', page: 2, size: 10 })
    await lessonEditorApi.addQuestion(LESSON, 3, { ...QUESTION, position: 5, aiDraft: true }, 'undo-operation')
    await lessonEditorApi.saveVideo(LESSON, { title: 'Campus tour', file: videoFile, durationSeconds: 95 })

    expect(calls[0]?.params).toEqual({ keyword: 'tea', type: 'CLASS', status: 'PUBLISHED', page: 2, size: 10 })
    expect(calls[1]?.data).toEqual({ ...QUESTION, position: 5, aiDraft: true })
    expect(calls[1]?.params).toEqual({ operationId: 'undo-operation', expectedUpdatedAt: UPDATED_AT })
    expect(calls[2]?.params).toEqual({ expectedUpdatedAt: UPDATED_AT })
    const form = calls[2]?.data as FormData
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('title')).toBe('Campus tour')
    expect(form.get('file')).toBe(videoFile)
    expect(form.get('durationSeconds')).toBe('95')
  })

  it('forwards the 30-minute timeout, AbortSignal and omitted null duration on saveVideo, and 45s timeout on quiz drafts', async () => {
    const controller = new AbortController()
    const calls = installAxiosCapture()

    await lessonEditorApi.saveVideo(
      LESSON,
      { title: 'Short clip', file: new File(['v'], 'clip.mp4', { type: 'video/mp4' }), durationSeconds: null },
      controller.signal,
    )
    await adminQuizDraftApi.draft({
      lessonId: 11,
      topic: 'tea',
      level: 'HSK 1',
      numberOfQuestions: 2,
      languagePreference: 'en',
    })

    expect(calls[0]?.timeout).toBe(1_800_000)
    expect(calls[0]?.signal).toBe(controller.signal)
    expect((calls[0]?.data as FormData).has('durationSeconds')).toBe(false)
    expect(calls[1]?.url).toBe('/admin/ai/quiz-draft')
    expect(calls[1]?.timeout).toBe(45_000)
  })
})
