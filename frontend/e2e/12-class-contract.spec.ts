import { readFile } from 'node:fs/promises'

import { E2E_ACCOUNTS } from './accounts'
import { API_BASE_URL, apiAuthHeaders, expect, resultOf, signIn, test } from './support'

test('an incomplete class stays private until four full lessons are published and a member can resume a cleared answer', async ({
  request,
  page,
}) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin'
  const post = (path: string, data?: object) => resultOf(request.post(base + path, { headers, data }))
  const put = (path: string, data: object) => resultOf(request.put(base + path, { headers, data }))
  const title = 'Mandarin in the morning'
  const course = await post('/classes', { title, description: 'Introductions and morning greetings', categoryId: 1 })
  const root = '/classes/' + course.id
  const video = { name: 'Playback.webm', mimeType: 'video/webm', buffer: await readFile('e2e/fixtures/Playback.webm') }
  const words = [
    ['你好', 'hello'],
    ['谢谢', 'thank you'],
    ['再见', 'goodbye'],
    ['早上好', 'good morning'],
    ['对不起', 'sorry'],
  ] as const
  const greeting = { chinese: '你好', pinyin: 'nǐ hǎo', meaning: 'hello' }
  const quizIds: number[] = []
  for (const unitTitle of ['Introductions', 'Daily conversations']) {
    const updated = await post(root + '/units', { title: unitTitle })
    const unit = updated.units.at(-1)
    for (const number of [1, 2]) {
      const lessonTitle = unitTitle + ' ' + number
      const draft = await post('/units/' + unit.id + '/lessons', { title: lessonTitle })
      const path = '/lessons/' + draft.lessonId
      await put(path + '/content', { title: lessonTitle, keyPhrases: [greeting] })
      await resultOf(
        request.post(base + path + '/video', {
          headers,
          multipart: { title: 'Playback', file: video, durationSeconds: 1 },
        }),
      )
      const cards = { type: 'FLASHCARDS', title: 'Greeting cards', cards: [] }
      const editor = await post(path + '/activities', cards)
      if (!quizIds.length) {
        const change = await put(path + '/activities/flashcards/' + editor.activities[0].id, {
          ...cards,
          title: 'Greeting practice',
        })
        expect(change.activities[0].title).toBe('Greeting practice')
      }
      await post(path + '/activities', {
        type: 'TRACING',
        title: 'Trace 你',
        characters: [{ character: '你', pinyin: 'nǐ', meaning: 'you' }],
      })
      await post(path + '/activities', {
        type: 'MATCHING',
        title: 'Match the phrases',
        pairs: [greeting, { chinese: '再见', pinyin: 'zàijiàn', meaning: 'goodbye' }],
      })
      const quiz = (await post(path + '/quizzes', { title: 'Greetings', hintsAllowed: false })).quiz
      const quizPath = path + '/quizzes/' + quiz.id
      if (!quizIds.length) {
        const settings = await put(quizPath, { hintsAllowed: true })
        expect(settings.quiz.hintsAllowed).toBe(true)
        const invalid = await request.post(base + path + '/publish', { headers })
        expect(invalid.status()).toBe(400)
      }
      for (const [word, meaning] of words) {
        const item = {
          questionText: 'Which word means ' + meaning + '?',
          questionType: 'MULTIPLE_CHOICE',
          points: 5,
          options: [
            { optionText: word, correctOption: true },
            { optionText: '晚上好', correctOption: false },
          ],
        }
        const saved = await post(quizPath + '/questions', item)
        if (!quizIds.length && word === '你好') {
          const first = path + '/questions/' + saved.quiz.questions[0].id
          const revised = await put(first, { ...item, explanation: 'A common greeting.' })
          expect(revised.quiz.questions[0].explanation).toBe('A common greeting.')
          const removed = await resultOf(request.delete(base + first, { headers }))
          expect(removed.quiz.questions).toHaveLength(0)
          await post(quizPath + '/questions', item)
        }
      }
      expect((await post(path + '/publish')).status).toBe('PUBLISHED')
      quizIds.push(quiz.id)
    }
    if (quizIds.length === 2) expect((await request.post(base + root + '/publish', { headers })).status()).toBe(400)
  }
  expect((await post(root + '/publish')).status).toBe('PUBLISHED')
  const member = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const classes = API_BASE_URL + '/students/classes'
  const studentPost = (path: string) => resultOf(request.post(classes + path, { headers: member }))
  await studentPost('/' + course.id + '/join?requestId=' + crypto.randomUUID())
  const quiz = '/quizzes/' + quizIds[0] + '/attempts'
  const session = await studentPost(quiz)
  const question = session.questions[0]
  const attempt = classes + '/quiz-attempts/' + session.attemptId
  const saved = await resultOf(
    request.put(attempt + '/answers', {
      headers: member,
      params: { expectedUpdatedAt: session.updatedAt },
      data: { questionId: question.id, optionId: question.options[0].id },
    }),
  )
  const target = attempt + '/answers/' + question.id
  const stale = await request.delete(target, { headers: member, params: { expectedUpdatedAt: session.updatedAt } })
  expect(stale.status()).toBe(409)
  await resultOf(request.delete(target, { headers: member, params: { expectedUpdatedAt: saved.updatedAt } }))
  const resumed = await studentPost(quiz)
  expect(resumed.attemptId).toBe(session.attemptId)
  expect(resumed.answers).toHaveLength(0)
  expect(
    (await request.delete(attempt, { headers: member, params: { expectedUpdatedAt: resumed.updatedAt } })).status(),
  ).toBe(200)
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/' + course.id)
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Daily conversations 2')
})

test('a matching board replay returns the original per-item result', async ({ request }) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const boardUrl = API_BASE_URL + '/students/practice/matching/sets/1'
  const board = await resultOf(request.get(boardUrl, { headers }))
  const answers = board.items.map((item: { key: string }, index: number) => ({
    itemKey: item.key,
    answer: board.matchingChoices[index],
  }))
  const params = { operationId: crypto.randomUUID(), expectedRevision: board.revision }
  const check = () => resultOf(request.post(boardUrl + '/check-pairs', { headers, params, data: { answers } }))
  const result = await check()
  expect(Object.keys(result.correctByItem).sort()).toEqual(
    answers.map((row: { itemKey: string }) => row.itemKey).sort(),
  )
  expect(await check()).toEqual(result)
})

test('an admin can apply the same saved text setting while the server switch prevents external calls', async ({
  request,
}) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const url = API_BASE_URL + '/admin/ai/providers'
  const settings = await resultOf(request.get(url, { headers }))
  expect(settings.masterSwitchOn).toBe(false)
  type Feature = { feature: string; kind: string; revision: number; source: string }
  const source = (settings.features as Feature[]).find((row) => row.feature === 'CHAT_TUTOR')!
  const changed = await resultOf(
    request.put(url + '/' + source.feature, {
      headers,
      params: { expectedRevision: source.revision },
      data: { source: 'CUSTOM', provider: 'deepseek', modelName: 'deepseek-chat', apiKey: 'local-test-only' },
    }),
  )
  const targets: Record<string, number> = {}
  let revision = 0
  for (const row of changed.features as Feature[]) {
    if (row.feature === source.feature) revision = row.revision
    else if (['TEXT', 'IMAGE'].includes(row.kind)) targets[row.feature] = row.revision
  }
  const result = await resultOf(
    request.post(url + '/apply-to-all', {
      headers,
      params: { from: source.feature, expectedRevision: revision },
      data: targets,
    }),
  )
  const applied = (result.features as Feature[]).filter((row) => row.kind === 'TEXT' && row.source === 'CUSTOM')
  expect(applied.length).toBeGreaterThan(1)
  expect(JSON.stringify(result)).not.toContain('local-test-only')
  expect(result.masterSwitchOn).toBe(false)
})
