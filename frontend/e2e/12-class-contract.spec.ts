import type { AdminClassPage, LessonEditor } from '../src/types/adminClasses'
import type { AdminAiProviders } from '../src/types/ai'
import type { QuizSession } from '../src/types/classes'
import { E2E_ACCOUNTS } from './accounts'
import { API_BASE_URL, apiAuthHeaders, expect, playbackVideo, requireFixture, resultOf, signIn, test } from './support'

test('an incomplete class stays private until four full lessons are published and a member can resume a cleared answer', async ({
  request,
  page,
}) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin'
  const post = <T>(path: string, data?: object) => resultOf<T>(request.post(base + path, { headers, data }))
  const put = (path: string, data: object) => resultOf<LessonEditor>(request.put(base + path, { headers, data }))
  const title = 'Mandarin in the morning'
  const course = await post<AdminClassPage>('/classes', {
    title,
    description: 'Introductions and morning greetings',
    categoryId: 1,
  })
  const root = '/classes/' + course.id
  const video = await playbackVideo()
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
    const updated = await post<AdminClassPage>(root + '/units', { title: unitTitle })
    const unit = requireFixture(updated.units.at(-1), unitTitle)
    for (const number of [1, 2]) {
      const lessonTitle = unitTitle + ' ' + number
      const draft = await post<LessonEditor>('/units/' + unit.id + '/lessons', { title: lessonTitle })
      const path = '/lessons/' + draft.lessonId
      await put(path + '/content', { title: lessonTitle, keyPhrases: [greeting] })
      await resultOf(
        request.post(base + path + '/video', {
          headers,
          multipart: { title: 'Playback', file: video, durationSeconds: 1 },
        }),
      )
      const cards = { type: 'FLASHCARDS', title: 'Greeting cards', cards: [] }
      const editor = await post<LessonEditor>(path + '/activities', cards)
      if (!quizIds.length) {
        const flashcards = requireFixture(editor.activities[0], 'new flashcards')
        const change = await put(path + '/activities/flashcards/' + flashcards.id, {
          ...cards,
          title: 'Greeting practice',
        })
        expect(change.activities[0]?.title).toBe('Greeting practice')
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
      const created = await post<LessonEditor>(path + '/quizzes', { hintsAllowed: false })
      const quiz = requireFixture(created.quiz, 'new quiz')
      const quizPath = path + '/quizzes/' + quiz.id
      if (!quizIds.length) {
        const settings = await put(quizPath, { hintsAllowed: true })
        expect(settings.quiz?.hintsAllowed).toBe(true)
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
        const saved = await post<LessonEditor>(quizPath + '/questions', item)
        if (!quizIds.length && word === '你好') {
          const first = path + '/questions/' + requireFixture(saved.quiz?.questions[0], 'first question').id
          const revised = await put(first, { ...item, explanation: 'A common greeting.' })
          expect(revised.quiz?.questions[0]?.explanation).toBe('A common greeting.')
          const removed = await resultOf<LessonEditor>(request.delete(base + first, { headers }))
          expect(removed.quiz?.questions).toHaveLength(0)
          await post(quizPath + '/questions', item)
        }
      }
      expect((await post<LessonEditor>(path + '/publish')).status).toBe('PUBLISHED')
      quizIds.push(quiz.id)
    }
    if (quizIds.length === 2) expect((await request.post(base + root + '/publish', { headers })).status()).toBe(400)
  }
  expect((await post<AdminClassPage>(root + '/publish')).status).toBe('PUBLISHED')
  const member = await apiAuthHeaders(request, E2E_ACCOUNTS.student)
  const classes = API_BASE_URL + '/students/classes'
  await resultOf(
    request.post(`${classes}/${course.id}/join`, { headers: member, params: { requestId: crypto.randomUUID() } }),
  )
  const quiz = `${classes}/quizzes/${requireFixture(quizIds[0], 'first published quiz')}/attempts`
  const startOrResume = () => resultOf<QuizSession>(request.post(quiz, { headers: member }))
  const session = await startOrResume()
  const question = requireFixture(session.questions[0], 'first question')
  const option = requireFixture(question.options[0], 'first answer option')
  const attempt = classes + '/quiz-attempts/' + session.attemptId
  const saved = await resultOf<{ updatedAt: string }>(
    request.put(attempt + '/answers', {
      headers: member,
      params: { expectedUpdatedAt: session.updatedAt },
      data: { questionId: question.id, optionId: option.id },
    }),
  )
  const target = attempt + '/answers/' + question.id
  const stale = await request.delete(target, { headers: member, params: { expectedUpdatedAt: session.updatedAt } })
  expect(stale.status()).toBe(409)
  await resultOf(request.delete(target, { headers: member, params: { expectedUpdatedAt: saved.updatedAt } }))
  const resumed = await startOrResume()
  expect(resumed.attemptId).toBe(session.attemptId)
  expect(resumed.answers).toHaveLength(0)
  expect(
    (await request.delete(attempt, { headers: member, params: { expectedUpdatedAt: resumed.updatedAt } })).status(),
  ).toBe(200)
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/' + course.id)
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Daily conversations 2')
})

test('an admin can apply the same saved text setting while the server switch prevents external calls', async ({
  page,
  request,
}) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const url = API_BASE_URL + '/admin/ai/providers'
  const settings = await resultOf<AdminAiProviders>(request.get(url, { headers }))
  expect(settings.masterSwitchOn).toBe(false)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/ai/providers')
  const chat = page.getByTestId('ai-provider-CHAT_TUTOR')
  await chat.getByTestId('ai-provider-source-CUSTOM').check()
  await chat.getByLabel(/^Provider/).selectOption('deepseek')
  await chat.getByLabel(/^Model/).fill('deepseek-chat')
  await chat.getByLabel(/^API key/).fill('local-test-only')
  await expect(chat.getByTestId('ai-provider-apply-all')).toBeDisabled()
  await chat.getByTestId('ai-provider-save').click()
  await expect(chat.getByTestId('ai-provider-key-hint')).toContainText('…only')
  async function apply() {
    await chat.getByTestId('ai-provider-apply-all').click()
    const response = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/ai/providers/apply-to-all'))
    await page.getByTestId('confirm-dialog-confirm').click()
    const updated = await resultOf<AdminAiProviders>(response)
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    return updated
  }
  const { copiedFeatureCount, ...result } = await apply()
  await expect(page.getByTestId('toast')).toContainText('Settings copied')
  const applied = result.features.filter((row) => row.kind === 'TEXT' && row.source === 'CUSTOM')
  expect(applied.length).toBeGreaterThan(1)
  expect(copiedFeatureCount).toBe(applied.length - 1)
  expect(JSON.stringify(result)).not.toContain('local-test-only')
  expect(result.masterSwitchOn).toBe(false)
  await page.reload()
  for (const row of settings.features) {
    const card = page.getByTestId('ai-provider-' + row.feature)
    if (row.kind === 'TEXT' && row.source !== 'OFF') {
      await expect(card.getByTestId('ai-provider-source-CUSTOM')).toBeChecked()
      await expect(card.getByLabel(/^Model/)).toHaveValue('deepseek-chat')
      await expect(card.getByLabel(/^API key/)).toHaveValue('')
      await expect(card.getByTestId('ai-provider-key-hint')).toContainText('…only')
    } else await expect(card.getByTestId('ai-provider-source-' + row.source)).toBeChecked()
  }
  const repeated = await apply()
  expect(repeated.copiedFeatureCount).toBe(0)
  expect(repeated.features.map((item) => item.revision)).toEqual(result.features.map((item) => item.revision))
  await expect(page.getByTestId('toast')).toContainText('Nothing was copied')
  const persisted = await resultOf<AdminAiProviders>(request.get(url, { headers }))
  expect(persisted).toEqual(result)
})
