import { readFile } from 'node:fs/promises'

import type { AdminClassPage, LessonEditor } from '../src/types/adminClasses'
import { QUIZ_QUESTION_TYPES, type QuizQuestionType } from '../src/types/api'
import { E2E_ACCOUNTS } from './accounts'
import {
  API_BASE_URL,
  apiAuthHeaders,
  expect,
  registerStudent,
  requireFixture,
  resultOf,
  signIn,
  signOut,
  test,
} from './support'

const examples: Record<QuizQuestionType, { prompt: string; answer: string }> = {
  MULTIPLE_CHOICE: { prompt: 'Select tea.', answer: '茶' },
  TRUE_FALSE: { prompt: '茶 means tea.', answer: 'True' },
  FILL_BLANK: { prompt: '喝__', answer: '茶' },
  MATCH_WORD_MEANING: { prompt: 'Find the meaning of 茶.', answer: 'tea' },
  MATCH_WORD_IMAGE: { prompt: 'Which drink is shown?', answer: '茶' },
  LISTEN_CHOOSE: { prompt: 'Which drink do you hear?', answer: '茶' },
  REARRANGE_SENTENCE: { prompt: 'Reorder 我 茶 喝.', answer: '我喝茶' },
  CHOOSE_PINYIN: { prompt: 'How is 茶 pronounced?', answer: 'chá' },
  CHOOSE_TONE: { prompt: 'Which tone is chá?', answer: 'second' },
  CHARACTER_MEANING: { prompt: 'Translate 茶.', answer: 'tea' },
}

test('the lesson editor saves all ten question formats, enforces five per quiz and restores a deletion in position', async ({
  page,
  request,
}) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin'
  const create = (path: string, data: object) => resultOf<LessonEditor>(request.post(base + path, { headers, data }))
  // Everyday Conversations has two units and four published lessons. Fill both remaining slots.
  const course = await resultOf<AdminClassPage>(request.get(base + '/classes/3', { headers }))
  const questionsPerQuiz = 5
  expect(course.units).toHaveLength(2)
  expect(QUIZ_QUESTION_TYPES).toHaveLength(course.units.length * questionsPerQuiz)
  const lessons: { lessonId: number; types: QuizQuestionType[] }[] = []
  const recording = await readFile('e2e/fixtures/Playback.webm')
  const rows = page.getByTestId('quiz-question')
  const editor = page.getByRole('dialog')
  const save = page.getByTestId('question-save')
  const options = page.getByTestId('answer-row')
  const custom = (index: number) => options.nth(index).getByRole('textbox').first()
  for (const [index, unit] of course.units.entries()) {
    const offset = index * questionsPerQuiz
    const types = QUIZ_QUESTION_TYPES.slice(offset, offset + questionsPerQuiz)
    const title = 'Morning ' + (offset + 1)
    const { lessonId } = await create('/units/' + unit.id + '/lessons', { title })
    lessons.push({ lessonId, types })
    const path = '/admin/content/classes/' + course.id + '/lessons/' + lessonId
    if (index === 0) {
      await signIn(page, E2E_ACCOUNTS.admin, path + '/preview')
      await page
        .locator('main .panel a[href="' + path + '"]')
        .first()
        .click()
      await expect(page).toHaveURL(path)
    }
    const resource = '/lessons/' + lessonId
    const word = { chinese: '茶', pinyin: 'chá', meaning: 'tea' }
    await resultOf(
      request.put(base + resource + '/content', {
        headers,
        data: { title, keyPhrases: [word] },
      }),
    )
    await resultOf(
      request.post(base + resource + '/video', {
        headers,
        multipart: {
          title: 'Tea',
          file: { name: 'Playback.webm', mimeType: 'video/webm', buffer: recording },
          durationSeconds: 1,
        },
      }),
    )
    await create(resource + '/activities', { type: 'FLASHCARDS', title: 'Tea cards', cards: [] })
    await create(resource + '/activities', {
      type: 'TRACING',
      title: 'Trace tea',
      characters: [{ character: '茶', pinyin: 'chá', meaning: 'tea' }],
    })
    await create(resource + '/activities', {
      type: 'MATCHING',
      title: 'Match drinks',
      pairs: [word, { chinese: '水', pinyin: 'shuǐ', meaning: 'water' }],
    })
    await page.goto(path + '/quiz')
    await page.getByTestId('add-first-question').click()
    await expect(save).toBeDisabled()
    await editor.getByRole('button', { name: 'Cancel' }).click()
    await expect(rows).toHaveCount(0)
    for (const [position, type] of types.entries()) {
      const { prompt, answer } = examples[type]
      await page.getByTestId(position === 0 ? 'add-first-question' : 'add-question').click()
      await editor.locator('select').selectOption(type)
      await editor.locator('textarea[id$="-text"]').fill(prompt)
      await editor.locator('textarea[id$="-explanation"]').fill('Review ' + type)
      if (type === 'REARRANGE_SENTENCE' || type === 'FILL_BLANK') {
        await editor.locator('input[id$="-answer"]').fill(answer)
      } else if (type !== 'TRUE_FALSE') {
        if (type === 'MULTIPLE_CHOICE') {
          const addAnswer = editor.getByRole('button', { name: 'Add answer' })
          await addAnswer.click()
          await expect(options).toHaveCount(5)
          await expect(addAnswer).toBeFocused()
          await addAnswer.press('Enter')
          await expect(options).toHaveCount(6)
          await expect(custom(5)).toBeFocused()
          await options.last().getByRole('button').click()
          await expect(options).toHaveCount(5)
          await options.last().getByRole('button').click()
          await expect(options).toHaveCount(4)
          await custom(0).fill('茶')
          await custom(1).fill('茶')
          await expect(save).toBeDisabled()
          await expect(editor.getByRole('alert')).toBeVisible()
        }
        await custom(0).fill('coffee')
        await custom(1).fill(answer)
        await options.nth(1).getByRole('radio').check()
        await options.first().getByRole('textbox').last().fill('Try again.')
        if (type === 'MATCH_WORD_IMAGE' || type === 'LISTEN_CHOOSE') {
          await expect(save).toBeDisabled()
          await editor
            .locator('[type=url]')
            .fill('https://example.test/tea.' + (type === 'MATCH_WORD_IMAGE' ? 'png' : 'mp3'))
        }
      }
      await save.click()
      await expect(rows).toHaveCount(position + 1)
      await expect(rows.last()).toContainText(prompt)
    }
    await expect(page.getByTestId('add-question')).toBeDisabled()
    const original = await rows.locator('.row-list-title').allTextContents()
    await rows.nth(2).getByRole('button').first().click()
    await expect(rows).toHaveCount(4)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(rows.locator('.row-list-title')).toHaveText(original)
    await page.reload()
    await expect(rows.locator('.row-list-title')).toHaveText(original)
    await rows.first().locator('[data-question-edit]').click()
    await expect(options.nth(1).getByRole('radio')).toBeChecked()
    await editor.locator('textarea[id$="-explanation"]').fill('Revised explanation')
    await save.click()
    await expect(rows.first()).toContainText('Revised explanation')
    const saved = await resultOf<LessonEditor>(request.get(base + resource, { headers }))
    const quiz = requireFixture(saved.quiz, 'saved quiz')
    const questions = quiz.questions.map((question) => ({
      type: question.type,
      answer: question.options.find((option) => option.correct)?.text ?? question.correctAnswerText,
    }))
    expect(questions).toEqual(types.map((type) => ({ type, answer: examples[type].answer })))
    await page.getByTestId('open-publish').click()
    await page.getByTestId('publish-confirm').click()
    await page.getByTestId('open-class').click()
    await expect(page).toHaveURL('/admin/content/classes/' + course.id)
  }
  await signOut(page, E2E_ACCOUNTS.admin)
  await registerStudent(page, 'Question Learner', 'question-types')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/classes/3')
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  // Synthetic external media, never contact a third-party service.
  await page.route('https://example.test/tea.png', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><text x="10" y="65" font-size="54">茶</text></svg>',
    }),
  )
  await page.route('https://example.test/tea.mp3', (route) =>
    route.fulfill({ status: 200, contentType: 'audio/mpeg', body: '' }),
  )
  for (const { lessonId, types } of lessons) {
    await page.goto('/student/classes/3/lessons/' + lessonId)
    await page.getByTestId('quiz-start').click()
    for (const [pos, type] of types.entries()) {
      const { answer } = examples[type]
      await expect(page.getByTestId('quiz-position')).toContainText('Question ' + (pos + 1))
      if (type === 'MATCH_WORD_IMAGE')
        await expect.poll(() => page.locator('img.class-quiz-image').evaluate((img) => img.naturalWidth)).toBe(96)
      if (type === 'LISTEN_CHOOSE') {
        await page.getByRole('button', { name: 'Play audio' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
      }
      if (type === 'FILL_BLANK' || type === 'REARRANGE_SENTENCE') await page.locator('input[id^=answer-]').fill(answer)
      else await page.getByRole('radio', { name: answer, exact: true }).click()
      if (pos !== types.length - 1) await page.getByTestId('quiz-next').click()
    }
    await page.getByTestId('quiz-submit').click()
    await expect(page.getByRole('heading', { name: 'You scored 5 out of 5 (100%)' })).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('quiz-result')).toContainText('100%')
  }
})
