import { describe, expect, it } from 'vitest'

import {
  axiosHttpError,
  axiosResponse,
  expectRequests,
  installAxiosCapture,
  restoreAxiosAdapterAfterEach,
} from '@/test/axiosCapture'
import type { LevelCheckQuestionPayload, PracticeSetPayload } from '@/types/learn'

import { setAccessToken } from './http'
import { adminLearningApi, hintApi, learnApi, levelCheckApi, mistakesApi, practiceApi, xpApi } from './learn'

restoreAxiosAdapterAfterEach()

const RUN = { runStartedAt: '2026-11-15T09:00:00', runSignature: 'signed-run' }
const UPDATED_AT = '2026-11-15T09:00:00.123456+08:00'

const QUESTION: LevelCheckQuestionPayload = {
  prompt: 'What does 你好 mean?',
  hanzi: '你好',
  pinyin: 'nǐ hǎo',
  audioText: null,
  skill: 'VOCABULARY',
  difficulty: 'EASY',
  level: 'BEGINNER_1',
  status: 'DRAFT',
  options: [
    { text: 'Hello', correct: true, explanation: null },
    { text: 'Goodbye', correct: false, explanation: null },
  ],
}

const SET: PracticeSetPayload = {
  title: 'Greetings',
  stage: null,
  hskLevel: 1,
  items: [],
  strokeCount: null,
  characterStrokes: [],
}

describe('Learn API', () => {
  it.each([
    { writeStatus: 504, stored: 30, confirmed: true },
    { writeStatus: 504, stored: 20, confirmed: false },
    { writeStatus: 504, stored: null, confirmed: false },
    { writeStatus: 400, stored: 30, confirmed: false },
  ])(
    'confirms a daily goal only from a matching read after an uncertain write ($writeStatus, $stored)',
    async ({ writeStatus, stored, confirmed }) => {
      const calls = installAxiosCapture((config) => {
        if (config.method === 'put') throw axiosHttpError(config, writeStatus, { message: 'Goal write failed.' })
        if (stored === null) throw axiosHttpError(config, 503, { message: 'Goal read failed.' })
        return axiosResponse(config, 200, { success: true, data: { dailyGoalXp: stored } })
      })
      const saving = xpApi.setDailyGoal(30)
      if (confirmed) await expect(saving).resolves.toEqual({ dailyGoalXp: 30 })
      else await expect(saving).rejects.toMatchObject({ response: { status: writeStatus } })
      expect(calls.map((call) => call.method)).toEqual(writeStatus === 400 ? ['PUT'] : ['PUT', 'GET'])
    },
  )

  it('does not look up a previous account’s uncertain write after sign-out', async () => {
    const calls = installAxiosCapture((config) => {
      setAccessToken(null)
      throw axiosHttpError(config, 504, { message: 'Goal write timed out.' })
    })
    await expect(xpApi.setDailyGoal(30)).rejects.toMatchObject({ response: { status: 504 } })
    expect(calls.map((call) => call.method)).toEqual(['PUT'])
  })

  it('maps the Learn path, Practice, hint, Mistakes, XP and level check endpoints', async () => {
    await expectRequests([
      [() => learnApi.path(), 'GET /students/learn/path'],
      [() => learnApi.guidebook(2), 'GET /students/learn/units/2/guidebook'],
      [() => learnApi.lesson(5), 'GET /students/learn/lessons/5'],
      [() => learnApi.checkLesson(5, { questionId: 1, answer: '你好' }), 'POST /students/learn/lessons/5/check'],
      [() => learnApi.completeLesson(5, []), 'POST /students/learn/lessons/5/complete'],
      [() => learnApi.hint(5, 1, RUN), 'POST /students/learn/lessons/5/hint'],
      [() => practiceApi.sets('DRAG_DROP'), 'GET /students/practice/drag-drop/sets'],
      [() => practiceApi.set('FLASHCARDS', 3), 'GET /students/practice/flashcards/sets/3'],
      [
        () => practiceApi.check('LISTENING', 3, { itemKey: 'q1', answer: 'A', confidence: 'SURE' }),
        'POST /students/practice/listening/sets/3/check',
      ],
      [() => practiceApi.complete('TRACING', 3, [], 12), 'POST /students/practice/tracing/sets/3/complete'],
      [() => practiceApi.hint('MATCHING', 3, 'w1', RUN), 'POST /students/practice/matching/sets/3/hint'],
      [() => practiceApi.candidates(3, 'w1', 'nihao'), 'POST /students/practice/typing/sets/3/candidates'],
      [() => hintApi.settings(), 'GET /students/hint-settings'],
      [() => hintApi.setMode('OFF'), 'PUT /students/hint-settings'],
      [() => mistakesApi.list(null, 20), 'GET /students/mistakes'],
      [() => mistakesApi.review(), 'GET /students/mistakes/review'],
      [() => mistakesApi.check({ questionId: 4, answer: null }), 'POST /students/mistakes/review/check'],
      [() => mistakesApi.complete([]), 'POST /students/mistakes/review/complete'],
      [() => mistakesApi.hint(4, null), 'POST /students/mistakes/review/hint'],
      [() => xpApi.rewards(), 'GET /students/rewards'],
      [() => xpApi.today(), 'GET /students/today'],
      [() => xpApi.dailyGoal(), 'GET /students/daily-goal'],
      [() => xpApi.setDailyGoal(20), 'PUT /students/daily-goal'],
      [() => xpApi.progress(), 'GET /students/progress/overview'],
      [() => xpApi.progressSkills(), 'GET /students/progress/skills'],
      [() => xpApi.progressAnswers(), 'GET /students/progress/answers'],
      [() => levelCheckApi.next(null, []), 'POST /students/level-check/next'],
    ])
  })

  it('asks for an item’s one hint with the run, or nulls without one', async () => {
    const calls = installAxiosCapture()

    await learnApi.hint(5, 11, RUN)
    await mistakesApi.hint(4, null)
    await mistakesApi.hint(5, RUN, 3)
    await practiceApi.hint('TYPING', 3, 'w1', RUN)

    expect(calls.map((call) => call.data)).toEqual([
      { questionId: 11, ...RUN },
      { questionId: 4, runStartedAt: null, runSignature: null },
      { questionId: 5, expectedWrongCount: 3, ...RUN },
      { itemKey: 'w1', ...RUN },
    ])
  })

  it('pins every interaction to the practice revision that the learner saw', async () => {
    const calls = installAxiosCapture()
    await practiceApi.check('LISTENING', 3, { itemKey: '0', answer: 'red' }, 'answer', 'set-v1')
    await practiceApi.checkPairs(
      2,
      [
        { itemKey: '3', answer: 'red' },
        { itemKey: '4', answer: 'blue' },
      ],
      'board',
      'set-v2',
    )
    await practiceApi.complete('TRACING', 3, [], 12, 'finish', 'set-v1')
    await practiceApi.hint('TYPING', 3, '0', { ...RUN, revision: 'set-v1' })
    await practiceApi.candidates(3, '0', 'nihao', 'set-v1')
    expect(calls[1]?.url).toBe('/students/practice/matching/sets/2/check-pairs')
    expect(calls[1]?.data).toEqual({
      answers: [
        { itemKey: '3', answer: 'red' },
        { itemKey: '4', answer: 'blue' },
      ],
    })
    expect(calls.map((call) => call.params)).toEqual([
      { operationId: 'answer', expectedRevision: 'set-v1' },
      { operationId: 'board', expectedRevision: 'set-v2' },
      { operationId: 'finish', expectedRevision: 'set-v1' },
      { expectedRevision: 'set-v1' },
      { expectedRevision: 'set-v1' },
    ])
  })

  it('names every Mistakes source and only a chosen Progress month in the query', async () => {
    const calls = installAxiosCapture()

    await mistakesApi.list(null, 20)
    await mistakesApi.list('PRACTICE', 5, 2)
    await mistakesApi.review('LEARN')
    await mistakesApi.review('PRACTICE', 51)
    await xpApi.progress()
    await xpApi.progress('2026-10')

    expect(calls.map((call) => call.params)).toEqual([
      { source: 'all', size: 20, page: 0 },
      { source: 'PRACTICE', size: 5, page: 2 },
      { source: 'LEARN' },
      { source: 'PRACTICE', mistakeId: 51 },
      {},
      { month: '2026-10' },
    ])
  })

  it('attaches creation and edit preconditions to their respective question requests', async () => {
    const calls = installAxiosCapture()
    await adminLearningApi.saveQuestion(null, QUESTION, { operationId: 'new-question' })
    await adminLearningApi.saveQuestion(7, QUESTION, { expectedRevision: 'opened-question' })
    expect(calls.map((call) => call.params)).toEqual([
      { operationId: 'new-question' },
      { expectedRevision: 'opened-question' },
    ])
  })

  it('maps the admin Learning path and Practice library, creating without an id and saving with one', async () => {
    await expectRequests([
      [() => adminLearningApi.path(), 'GET /admin/learning-path'],
      [() => adminLearningApi.unit(3), 'GET /admin/learning-path/units/3'],
      [() => adminLearningApi.setUnitPublished(3, true, UPDATED_AT), 'POST /admin/learning-path/units/3/publish'],
      [() => adminLearningApi.setUnitPublished(3, false, UPDATED_AT), 'POST /admin/learning-path/units/3/unpublish'],
      [() => adminLearningApi.questions(0, 20), 'GET /admin/learning-path/level-check-questions'],
      [() => adminLearningApi.question(7), 'GET /admin/learning-path/level-check-questions/7'],
      [() => adminLearningApi.saveQuestion(null, QUESTION), 'POST /admin/learning-path/level-check-questions'],
      [() => adminLearningApi.saveQuestion(7, QUESTION), 'PUT /admin/learning-path/level-check-questions/7'],
      [
        () => adminLearningApi.setQuestionPublished(7, true, UPDATED_AT),
        'POST /admin/learning-path/level-check-questions/7/publish',
      ],
      [
        () => adminLearningApi.setQuestionPublished(7, false, UPDATED_AT),
        'POST /admin/learning-path/level-check-questions/7/unpublish',
      ],
      [() => adminLearningApi.practiceSets({ page: 0, size: 10 }), 'GET /admin/practice-sets'],
      [() => adminLearningApi.practiceSet('DRAG_DROP', 4), 'GET /admin/practice-sets/drag-drop/4'],
      [() => adminLearningApi.savePracticeSet('DRAG_DROP', null, SET), 'POST /admin/practice-sets/drag-drop'],
      [() => adminLearningApi.savePracticeSet('DRAG_DROP', 4, SET), 'PUT /admin/practice-sets/drag-drop/4'],
      [
        () => adminLearningApi.changePracticeSet('TYPING', 4, 'archive', UPDATED_AT),
        'POST /admin/practice-sets/typing/4/archive',
      ],
    ])
  })

  it.each([
    ['publish', 'PUBLISHED', true],
    ['unpublish', 'DRAFT', true],
    ['archive', 'ARCHIVED', true],
    ['restore', 'DRAFT', true],
    ['unarchive', 'PUBLISHED', true],
    ['unarchive', 'DRAFT', true],
    ['publish', 'DRAFT', false],
    ['restore', 'PUBLISHED', false],
    ['unarchive', 'ARCHIVED', false],
  ] as const)('reads the saved set after a lost %s response (%s)', async (action, status, applied) => {
    const stored = { type: 'TYPING', id: 4, status }
    const calls = installAxiosCapture((config) => {
      if (config.method === 'post') throw axiosHttpError(config, 504, { message: 'Response timed out.' })
      return axiosResponse(config, 200, { success: true, data: stored })
    })
    const changing = adminLearningApi.changePracticeSet('TYPING', 4, action, UPDATED_AT)
    if (applied) await expect(changing).resolves.toEqual({ ...stored, fromReadback: true })
    else await expect(changing).rejects.toMatchObject({ response: { status: 504 } })
    expect(calls[0]?.params).toEqual({ expectedUpdatedAt: UPDATED_AT })
    expect(calls.map((call) => [call.method, call.url])).toEqual([
      ['POST', '/admin/practice-sets/typing/4/' + action],
      ['GET', '/admin/practice-sets/typing/4'],
    ])
  })

  it('reports a refused practice change without reading or writing it again', async () => {
    const calls = installAxiosCapture((config) => {
      throw axiosHttpError(config, 403, { message: 'Forbidden.' })
    })
    await expect(adminLearningApi.changePracticeSet('TYPING', 4, 'publish', UPDATED_AT)).rejects.toMatchObject({
      response: { status: 403 },
    })
    expect(calls.map((call) => call.method)).toEqual(['POST'])
  })

  it.each([
    ['unit', true, 'PUBLISHED', true],
    ['unit', false, 'DRAFT', true],
    ['unit', true, 'DRAFT', false],
    ['question', true, 'PUBLISHED', true],
    ['question', false, 'DRAFT', true],
    ['question', false, 'PUBLISHED', false],
  ] as const)(
    'verifies the stored %s after publication=%s loses its receipt (%s)',
    async (kind, publish, status, applied) => {
      const stored = kind === 'unit' ? { unit: { id: 7, status }, lessons: [] } : { id: 7, status }
      const calls = installAxiosCapture((config) => {
        if (config.method === 'post') throw axiosHttpError(config, 504, { message: 'No receipt.' })
        return axiosResponse(config, 200, { success: true, data: stored })
      })
      const changing =
        kind === 'unit'
          ? adminLearningApi.setUnitPublished(7, publish, UPDATED_AT)
          : adminLearningApi.setQuestionPublished(7, publish, UPDATED_AT)
      const expected = kind === 'unit' ? stored : { ...stored, fromReadback: true }
      if (applied) await expect(changing).resolves.toEqual(expected)
      else await expect(changing).rejects.toMatchObject({ response: { status: 504 } })
      expect(calls[0]?.params).toEqual({ expectedUpdatedAt: UPDATED_AT })
      const url = '/admin/learning-path/' + (kind === 'unit' ? 'units' : 'level-check-questions') + '/7'
      expect(calls.map((call) => [call.method, call.url])).toEqual([
        ['POST', url + (publish ? '/publish' : '/unpublish')],
        ['GET', url],
      ])
    },
  )

  it('filters the Practice library by the type slug and leaves out the empty filters', async () => {
    const calls = installAxiosCapture()

    await adminLearningApi.practiceSets({ q: '', type: 'DRAG_DROP', status: null, page: 1, size: 10 })
    await adminLearningApi.practiceSets({ q: 'food', type: null, status: 'PUBLISHED', page: 0, size: 10 })

    expect(calls.map((call) => call.params)).toEqual([
      { q: undefined, type: 'drag-drop', status: undefined, page: 1, size: 10 },
      { q: 'food', type: undefined, status: 'PUBLISHED', page: 0, size: 10 },
    ])
  })

  it('unwraps practice sets and typing candidates and forwards runToken only when present', async () => {
    const sets = [{ id: 1, title: 'Greetings', done: false, started: false }]
    const words = ['谢谢', '写写']
    const calls = installAxiosCapture((config) => {
      if (config.url === '/students/practice/drag-drop/sets') {
        return axiosResponse(config, 200, { success: true, data: { sets } })
      }
      if (config.url === '/students/practice/typing/sets/3/candidates') {
        return axiosResponse(config, 200, { success: true, data: { words } })
      }
      return axiosResponse(config, 200, { success: true, data: {} })
    })

    await expect(practiceApi.sets('DRAG_DROP')).resolves.toEqual(sets)
    await expect(practiceApi.candidates(3, 'w1', 'xiexie')).resolves.toEqual(words)
    await levelCheckApi.next('BEGINNER_1', [{ questionId: 1, optionId: 2 }], 'signed-token')
    await levelCheckApi.next(null, [], null)

    expect(calls[1]?.data).toEqual({ itemKey: 'w1', pinyin: 'xiexie' })
    expect(calls[2]?.data).toEqual({
      startLevel: 'BEGINNER_1',
      answers: [{ questionId: 1, optionId: 2 }],
      runToken: 'signed-token',
    })
    expect(calls[3]?.data).toEqual({ startLevel: null, answers: [] })
  })
})
