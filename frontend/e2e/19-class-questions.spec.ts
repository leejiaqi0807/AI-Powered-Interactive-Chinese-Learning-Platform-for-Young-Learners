import { readFile } from 'node:fs/promises'

import { QUIZ_QUESTION_TYPES } from '../src/types/api'
import { E2E_ACCOUNTS } from './accounts'
import { API_BASE_URL, apiAuthHeaders, expect, registerStudent, resultOf, signIn, signOut, test } from './support'

test('the lesson editor saves all ten question formats, enforces five per quiz and restores a deletion in position', async ({
  page,
  request,
}) => {
  const headers = await apiAuthHeaders(request, E2E_ACCOUNTS.admin)
  const base = API_BASE_URL + '/admin'
  const create = (path: string, data: object) => resultOf(request.post(base + path, { headers, data }))
  // Everyday Conversations has two units and four published lessons. Fill both remaining slots.
  const course = await resultOf(request.get(base + '/classes/3', { headers }))
  const lessons: number[] = []
  const recording = await readFile('e2e/fixtures/Playback.webm')
  const rows = page.getByTestId('quiz-question')
  const editor = page.getByRole('dialog')
  const save = page.getByTestId('question-save')
  const options = page.getByTestId('answer-row')
  const custom = (index: number) => options.nth(index).getByRole('textbox').first()
  const prompts = [
    'Select tea.',
    '茶 means tea.',
    '喝__',
    'Find the meaning of 茶.',
    'Which drink is shown?',
    'Which drink do you hear?',
    'Reorder 我 茶 喝.',
    'How is 茶 pronounced?',
    'Which tone is chá?',
    'Translate 茶.',
  ]
  const answers = ['茶', 'True', '茶', 'tea', '茶', '茶', '我喝茶', 'chá', 'second', 'tea']
  for (let offset = 0; offset < 10; offset += 5) {
    const unit = course.units[offset / 5]
    const { lessonId } = await create('/units/' + unit.id + '/lessons', { title: 'Morning ' + (offset + 1) })
    lessons.push(lessonId)
    const path = '/admin/content/classes/' + course.id + '/lessons/' + lessonId
    if (!offset) {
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
        data: { title: 'Morning ' + (offset + 1), keyPhrases: [word] },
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
    for (let i = offset; i < offset + 5; i++) {
      const type = QUIZ_QUESTION_TYPES[i]!
      await page.getByTestId(i === offset ? 'add-first-question' : 'add-question').click()
      await editor.locator('select').selectOption(type)
      await editor.locator('textarea[id$="-text"]').fill(prompts[i]!)
      await editor.locator('textarea[id$="-explanation"]').fill('Review ' + type)
      if (type === 'REARRANGE_SENTENCE' || type === 'FILL_BLANK') {
        await editor.locator('input[id$="-answer"]').fill(answers[i]!)
      } else if (type !== 'TRUE_FALSE') {
        if (!i) {
          await editor.getByRole('button', { name: 'Add answer' }).click()
          await expect(options).toHaveCount(5)
          await options.last().getByRole('button').click()
          await expect(options).toHaveCount(4)
          await custom(0).fill('茶')
          await custom(1).fill('茶')
          await expect(save).toBeDisabled()
          await expect(editor.getByRole('alert')).toBeVisible()
        }
        await custom(0).fill('coffee')
        await custom(1).fill(answers[i]!)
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
      await expect(rows).toHaveCount(i - offset + 1)
      await expect(rows.last()).toContainText(prompts[i]!)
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
    const { quiz } = await resultOf(request.get(base + '/lessons/' + lessonId, { headers }))
    expect(quiz.questions).toHaveLength(5)
    for (let i = 0; i < 5; i++) {
      const q = quiz.questions[i]
      expect(q.type).toBe(QUIZ_QUESTION_TYPES[offset + i])
      expect(q.options.find((o: { correct: boolean }) => o.correct)?.text ?? q.correctAnswerText).toBe(
        answers[offset + i],
      )
    }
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
  for (const [index, lesson] of lessons.entries()) {
    await page.goto('/student/classes/3/lessons/' + lesson)
    await page.getByTestId('quiz-start').click()
    for (let pos = 0; pos < 5; pos++) {
      const i = index * 5 + pos
      await expect(page.getByTestId('quiz-position')).toContainText('Question ' + (pos + 1))
      if (i === 4)
        await expect.poll(() => page.locator('img.class-quiz-image').evaluate((img) => img.naturalWidth)).toBe(96)
      if (i === 5) {
        await page.getByRole('button', { name: 'Play audio' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
      }
      if (i === 2 || i === 6) await page.locator('input[id^=answer-]').fill(answers[i]!)
      else await page.getByRole('radio', { name: answers[i]!, exact: true }).click()
      if (pos !== 4) await page.getByTestId('quiz-next').click()
    }
    await page.getByTestId('quiz-submit').click()
    await expect(page.getByRole('heading', { name: 'You scored 5 out of 5 (100%)' })).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('quiz-result')).toContainText('100%')
  }
})
