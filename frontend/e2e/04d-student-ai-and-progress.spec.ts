import type { AiChatTurn, AiHelperStatus, PracticeCheck, PracticeCheckResult } from '../src/types/ai'
import type { NotificationReadResult } from '../src/types/api'
import type { ProgressSkill, SkillProgress } from '../src/types/learn'
import { expireRecording, useLocalSpeech, useSyntheticRecording } from './localSpeech'
import { AMIRA, MY_CLASS, rankName, sidebarStatus, signInAmira } from './studentSupport'
import {
  API_BASE_URL,
  apiAuthHeaders,
  bestEffortApi,
  expect,
  numberIn,
  requiredAttribute,
  requireFixture,
  resultOf,
  sidebar,
  test,
  toast,
  vary,
} from './support'

const AI_OFF: AiHelperStatus['features'] = {
  CHAT_TUTOR: false,
  XIAOMEI_CONVERSATION: false,
  QUIZ_GENERATOR: false,
  STORY_GENERATOR: false,
  HANDWRITING_CHECK: false,
  PRONUNCIATION_CHECK: false,
}

// Pure API test: uses only the request fixture so no browser page is started.
test('the AI endpoints say the AI is unavailable instead of making up an answer', async ({ request }) => {
  const headers = await apiAuthHeaders(request, AMIRA)
  const call = (path: string, data: object) => resultOf(request.post(API_BASE_URL + path, { headers, data }))
  const unavailable = 'AI Helper is currently unavailable. Please try again later.'

  const { features } = await resultOf<AiHelperStatus>(request.get(`${API_BASE_URL}/ai/status`, { headers }))
  expect(features).toEqual(AI_OFF)
  // The chat answers as a server-sent event stream; its final `complete` event carries the outcome.
  const stream = await request.post(`${API_BASE_URL}/ai/chat/stream`, {
    headers,
    data: { message: 'How do you say hello in Mandarin?' },
  })
  expect(stream.status()).toBe(200)
  const events = await stream.text()
  expect(events).toContain('event:complete')
  expect(events).toContain('"status":"UNAVAILABLE"')
  expect(events).toContain(unavailable)
  expect(
    await call('/ai/conversation/reply', {
      scenario: 'MEET_XIAOMEI',
      turns: [{ speaker: 'XIAOMEI', text: '你好！我是小美。' }],
      languagePreference: 'en',
      message: '你好，我叫阿米拉。',
    }),
  ).toMatchObject({ status: 'UNAVAILABLE', message: unavailable, reply: null })
  expect(await call('/ai/quiz-generator', { topic: 'Numbers', numberOfQuestions: 3 })).toMatchObject({
    status: 'UNAVAILABLE',
    questions: [],
  })
  expect(await call('/ai/story-generator', { topic: 'My family' })).toMatchObject({
    status: 'UNAVAILABLE',
    lines: [],
    comprehensionQuestions: [],
  })
})

test.describe('Notifications, AI Helper, and Progress', () => {
  test('a stale browser reconciles the notification counts and cannot undo another session’s read', async ({
    page,
    otherDevice,
    request,
  }) => {
    await signInAmira(page, '/student/notifications')
    // Separate browsers do not receive each other's storage events.
    const second = otherDevice.page
    let changedId: number | undefined
    try {
      await signInAmira(second, '/student/notifications')
      const unreadFilter = second.getByTestId('notifications-filter-unread')
      await unreadFilter.click()
      const firstButton = page.getByTestId('notification-mark-read').first()
      const label = await requiredAttribute(firstButton, 'aria-label')
      const staleButton = second.getByRole('button', { name: label, exact: true }).first()
      await expect(staleButton).toBeVisible()
      const all = await numberIn(second.getByTestId('notifications-filter-all').textContent(), /(\d+)/)
      const read = await numberIn(second.getByTestId('notifications-filter-read').textContent(), /(\d+)/)

      const firstWrite = page.waitForResponse((res) => /\/notifications\/\d+\/read$/.test(res.url()))
      await firstButton.click()
      const firstResult = await resultOf<NotificationReadResult>(firstWrite)
      changedId = firstResult.id
      expect(firstResult.changed).toBe(true)
      await expect(page.getByTestId('toast').getByRole('button', { name: 'Undo' })).toBeVisible()

      const secondWrite = second.waitForResponse((res) => res.url().endsWith(`/notifications/${changedId}/read`))
      await staleButton.click()
      expect(await resultOf(secondWrite)).toMatchObject({ id: changedId, changed: false })
      await expect(second.getByTestId('notifications-filter-read')).toHaveText(`Read · ${read + 1}`)
      await expect(second.getByTestId('notifications-filter-all')).toHaveText(`All · ${all}`)
      await expect(unreadFilter).toHaveText(`Unread · ${all - read - 1}`)
      await expect(unreadFilter).toBeFocused()
      await expect(second.getByRole('button', { name: 'Undo' })).toHaveCount(0)
    } finally {
      if (changedId !== undefined) {
        await bestEffortApi(request, AMIRA, (headers) =>
          request.patch(`${API_BASE_URL}/notifications/unread`, { headers, data: { ids: [changedId] } }),
        )
      }
    }
  })

  test('Mark all as read happens at once, and Undo makes them unread again', async ({ page, request }) => {
    await signInAmira(page)
    const bell = page.getByRole('banner').getByRole('link', { name: /^Notifications/ })
    await expect(bell).toHaveAccessibleName(/^Notifications - \d+ unread$/)
    const unread = await numberIn(bell.getAttribute('aria-label'), /(\d+) unread/)
    await bell.click()

    await expect(page).toHaveURL(/\/student\/notifications$/)
    const filters = page.getByRole('group', { name: 'Show notifications' })
    const unreadChip = filters.getByRole('button', { name: /^Unread · \d+$/ })
    await expect(unreadChip).toHaveText(`Unread · ${unread}`)
    const unreadRows = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Mark as read: / }) })
    await expect(unreadRows).toHaveCount(unread)

    // No confirm step: it is done at once, and the toast can take it back.
    const second = await page.context().newPage()
    await second.goto('/student/notifications')
    const otherUnread = second.getByTestId('notifications-filter-unread')
    await otherUnread.click()
    await expect(otherUnread).toHaveText(`Unread · ${unread}`)
    await page.clock.install()
    let markedIds: number[] = []
    try {
      const readAll = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/notifications/read-all') && response.request().method() === 'PATCH',
      )
      await page.getByRole('button', { name: 'Mark all as read' }).click()
      markedIds = await resultOf<number[]>(readAll)
      expect(markedIds).toHaveLength(unread)
      expect(new Set(markedIds).size).toBe(unread)
      const marked = toast(page, 'All notifications marked as read.')
      await expect(marked).toBeVisible()
      const undo = marked.getByRole('button', { name: 'Undo' })
      await undo.hover()
      await expect(unreadChip).toHaveText('Unread · 0')
      await expect(unreadRows).toHaveCount(0)
      await expect(otherUnread).toHaveText('Unread · 0')
      const opened = second.context().waitForEvent('page')
      await second
        .getByTestId('notifications-filter-empty')
        .getByRole('link')
        .click({ modifiers: ['ControlOrMeta'] })
      const start = await opened
      await expect(start).toHaveURL('/student/home')
      await start.close()
      await expect(second.getByTestId('notification-mark-read')).toHaveCount(0)
      await expect(bell).toHaveAccessibleName('Notifications')
      await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0)

      await undo.focus()
      await page.mouse.move(0, 0)
      await page.clock.fastForward(4500)
      await expect(undo).toBeFocused()
      await undo.press('Enter')
      await expect(unreadChip).toHaveText(`Unread · ${unread}`)
      await expect(unreadRows).toHaveCount(unread)
      await expect(bell).toHaveAccessibleName(`Notifications - ${unread} unread`)
      await expect(otherUnread).toHaveText(`Unread · ${unread}`)
      await expect(second.getByTestId('notification-mark-read')).toHaveCount(unread)
      markedIds = []
    } finally {
      await second.close()
      if (markedIds.length > 0) {
        await bestEffortApi(request, AMIRA, (headers) =>
          request.patch(`${API_BASE_URL}/notifications/unread`, { headers, data: { ids: markedIds } }),
        )
      }
    }
  })

  test('the Quick quiz hint and score agree when punctuation changes the answer', async ({ page }) => {
    // A fixed provider answer makes the punctuation contrast deterministic in the offline demo.
    await vary<AiHelperStatus>(page, 'ai/status', {
      features: { ...AI_OFF, QUIZ_GENERATOR: true },
    })
    await page.route('**/api/v1/ai/quiz-generator', async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({ topic: 'Punctuation', numberOfQuestions: 1 })
      await route.fulfill({
        json: {
          success: true,
          message: 'OK',
          data: {
            status: 'SUCCESS',
            title: 'Punctuation',
            questions: [
              {
                questionText: 'Which sentence is a question?',
                questionType: 'MULTIPLE_CHOICE',
                options: ['真的。', '真的？', '谢谢。'],
                correctAnswer: '真的？',
              },
            ],
          },
        },
      })
    })
    await signInAmira(page, '/student/ai/quiz')
    const quiz = page.getByRole('region', { name: 'Quick quiz' })
    await quiz.getByLabel('Topic', { exact: true }).fill('Punctuation')
    await quiz.getByRole('combobox').selectOption('1')
    const account = await page.context().newPage()
    await account.goto('/student/account')
    const selected = account.locator('[data-testid^="hint-mode-"][aria-pressed="true"]')
    const previous = await requiredAttribute(selected, 'data-testid')
    const onRequest = account.getByTestId('hint-mode-on-request')
    try {
      await onRequest.click()
      await expect(onRequest).toHaveAttribute('aria-pressed', 'true')
      await quiz.getByRole('button', { name: 'Make quiz' }).click()
      await quiz.getByTestId('ai-quiz-hint-show').click()
      const wrong = quiz.getByRole('radio', { name: /真的。/u })
      await expect(wrong).toBeDisabled()
      await expect(quiz.getByRole('radio', { name: '谢谢。' })).toBeEnabled()
      await account.getByTestId('hint-mode-off').click()
      await expect(quiz.getByTestId('ai-quiz-hint')).toBeHidden()
      await expect(wrong).toBeEnabled()
      await onRequest.click()
      await expect(quiz.getByTestId('ai-quiz-hint')).toBeVisible()
      await expect(wrong).toBeDisabled()
    } finally {
      const restore = account.getByTestId(previous)
      await restore.click()
      await expect(restore).toHaveAttribute('aria-pressed', 'true')
      await account.close()
    }
    await quiz.getByText('真的？', { exact: true }).click()
    await quiz.getByRole('button', { name: 'Check answers' }).click()
    await expect(quiz.getByText('1 of 1 correct. Nice work!')).toBeVisible()

    // Only the quiz works here: another mode names itself as unavailable.
    await page.getByRole('navigation', { name: 'AI Helper sections' }).getByRole('link', { name: 'Story' }).click()
    const banner = page.getByTestId('ai-blocked')
    await expect(banner).toContainText('Story is unavailable right now.')
    await expect(banner).toContainText('Lessons, practice and lesson quizzes still work.')
  })

  test('every AI Helper tab says the AI helpers are unavailable and offers nothing to send', async ({ page }) => {
    await signInAmira(page)
    // With every AI feature away (the e2e backend keeps AI off), each tab's banner says so and what still
    // works, with the way to Practice, and promises no time to try again. A single mode that is away names itself
    // instead (see the Quick quiz test).
    const AWAY = 'SparkBot and Xiaomei can’t answer right now.'
    const CHECKS_AWAY = 'Pronunciation and handwriting checks are unavailable right now.'
    const TABS = [
      {
        tab: 'Talk with Xiaomei',
        path: 'talk',
        section: 'Talk with Xiaomei',
        action: 'Speak your reply in Chinese',
        away: AWAY,
      },
      { tab: 'Ask SparkBot', path: 'ask', section: 'Ask SparkBot', action: 'Send', away: AWAY },
      { tab: 'Quick quiz', path: 'quiz', section: 'Quick quiz', action: 'Make quiz', away: AWAY },
      { tab: 'Story', path: 'story', section: 'Story', action: 'Make story', away: AWAY },
      {
        tab: 'Pronunciation & handwriting',
        path: 'voice',
        section: 'Check your speaking or handwriting',
        action: 'Check pronunciation',
        away: CHECKS_AWAY,
      },
    ] as const

    await sidebar(page).getByRole('link', { name: 'AI Helper' }).click()
    await expect(page.getByRole('heading', { name: 'AI Helper', level: 1 })).toBeAttached()
    const tabs = page.getByRole('navigation', { name: 'AI Helper sections' })
    await expect(tabs.getByRole('link')).toHaveText(TABS.map(({ tab }) => tab))

    const banner = page.getByTestId('ai-blocked')
    await expect(banner).toContainText(AWAY)
    const bannerLayout = () =>
      banner.evaluate(async (element) => {
        await element.ownerDocument.fonts.ready
        const { top, height, bottom } = element.getBoundingClientRect()
        const panel = element.nextElementSibling
        if (!panel) throw new Error('Missing AI panel below the status banner')
        return { top, height, gapBelow: panel.getBoundingClientRect().top - bottom }
      })
    const initialLayout = await bannerLayout()

    for (const { tab, path, section, action, away } of TABS) {
      await tabs.getByRole('link', { name: tab }).click()
      await expect(page).toHaveURL(new RegExp(`/student/ai/${path}$`))
      await expect(banner).toContainText(away + ' Lessons, practice and lesson quizzes still work.')
      await expect(banner.getByRole('link', { name: 'Go to Practice' })).toBeVisible()
      const panel = page.getByRole('region', { name: section })
      await expect(panel).toBeVisible()
      const currentLayout = await bannerLayout()
      expect(Math.abs(currentLayout.top - initialLayout.top), `${tab} banner top`).toBeLessThanOrEqual(1)
      expect(Math.abs(currentLayout.height - initialLayout.height), `${tab} banner height`).toBeLessThanOrEqual(1)
      expect(Math.abs(currentLayout.gapBelow - initialLayout.gapBelow), `${tab} banner gap`).toBeLessThanOrEqual(1)
      await expect(panel.getByRole('button', { name: action, exact: true })).toBeDisabled()
    }
    await tabs.getByRole('link', { name: 'Ask SparkBot' }).click()
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeDisabled()
    await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveAttribute(
      'placeholder',
      'SparkBot is unavailable right now',
    )
  })

  test('saved answers work without a provider and cancelling the clear action keeps the answer open', async ({
    page,
  }) => {
    await signInAmira(page, '/student/ai/ask')
    const open = page.getByTestId('open-chat-history')
    await expect(page.getByTestId('ai-blocked')).toBeVisible()
    await open.click()
    const history = page.getByTestId('chat-history')
    await expect(history).toContainText('No saved answers yet')
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()

    // The demo provider never creates a turn. Exercise the saved state without sending a real prompt.
    await page.route(/\/api\/v1\/ai\/chat\/history\?/, async (route) => {
      const items: AiChatTurn[] = [
        {
          chatMessageId: 37,
          reported: false,
          question: 'How do I thank someone?',
          answer: '谢谢 (xièxie) means thank you.',
          createdAt: '2026-05-12T09:14:00Z',
        },
        {
          chatMessageId: 32,
          reported: false,
          question: 'When should I say 早上好?',
          answer: 'Say it in the morning.',
          createdAt: '2026-05-12T09:10:00Z',
        },
      ]
      await route.fulfill({ json: { success: true, data: { items, page: 0, size: 5, totalItems: 2, totalPages: 1 } } })
    })
    await open.click()
    await history.locator('summary').first().click()
    await expect(history.getByText('谢谢 (xièxie) means thank you.')).toBeVisible()
    await history.locator('details[open] button').click()
    await expect(page.getByTestId('ai-report-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(history).toBeVisible()
    await history.getByTestId('clear-chats').click()
    await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(history.getByText('谢谢 (xièxie) means thank you.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
  })

  test('pronunciation and handwriting handle successful and unreadable practice checks in the browser', async ({
    page,
    expectedConsoleErrors,
  }) => {
    const spoken = await useLocalSpeech(page)
    await useSyntheticRecording(page)
    await vary<AiHelperStatus>(page, 'ai/status', {
      features: { ...AI_OFF, HANDWRITING_CHECK: true, PRONUNCIATION_CHECK: true },
    })
    let photosSubmitted = 0
    const submissions: Array<{ type: string; targetText: string; languagePreference: string; fileName: string }> = []

    await page.route(/\/api\/v1\/ai\/practice-checks(?:$|\?)/, async (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      const bytes = request.postDataBuffer()
      if (!bytes) throw new Error('Missing practice check request body')
      const body = new Response(new Uint8Array(bytes), { headers: request.headers() })
      const form = await body.formData()
      const type = form.get('type')
      const targetText = form.get('targetText')
      const languagePreference = form.get('languagePreference')
      const file = form.get('file')
      if (
        typeof type !== 'string' ||
        typeof targetText !== 'string' ||
        typeof languagePreference !== 'string' ||
        !(file instanceof File)
      ) {
        throw new Error('Missing practice check fields or file')
      }
      submissions.push({ type, targetText, languagePreference, fileName: file.name })
      const isRecording = type === 'RECORDING'
      const check: PracticeCheck = {
        id: 999,
        reported: false,
        type: isRecording ? 'RECORDING' : 'HANDWRITING',
        lessonTitle: null,
        targetText,
        checkedAt: '2026-11-18T09:00:00',
        score: 84,
        headline: 'One small adjustment',
        feedback: null,
        tips: [],
        pronunciation: null,
        ...(isRecording
          ? {
              pronunciation: {
                accuracy: 83,
                fluency: 79,
                completeness: 100,
                issues: [{ text: '山', kind: 'TONE_MISMATCH', expectedTone: 1, detectedTone: 4 }],
                // Provider answers have one comparison per character: enough of them to need the strip's own scrolling.
                toneComparisons: Array.from({ length: 12 }, () => ({ text: '山', expectedTone: 1, detectedTone: 4 })),
              },
            }
          : { feedback: 'The 女 component is wide.', tips: ['Make 女 narrower to leave room for 子.'] }),
      }
      if (!isRecording) photosSubmitted++
      const data: PracticeCheckResult =
        !isRecording && photosSubmitted === 1
          ? {
              status: 'FAILED',
              message:
                'We could not read the handwriting clearly. Retake the photo in good light with the whole character in frame.',
              check: null,
            }
          : { status: 'SUCCESS', message: null, check }
      await route.fulfill({ json: { success: true, data } })
    })

    await signInAmira(page, '/student/ai/voice')
    const panel = page.getByRole('region', { name: 'Check your speaking or handwriting' })
    const modes = panel.getByRole('group', { name: 'Type' })
    await expect(modes.getByRole('button')).toHaveText(['Recording', 'Handwriting'])
    await panel.getByRole('textbox', { name: 'Target text' }).fill('山')
    const input = panel.locator('input[type="file"]')
    await page.getByTestId('ai-record').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('ai-recorder-status')).toContainText(/0:0[1-9]/)
    await page.getByTestId('ai-record-stop').click()
    const recording = page.locator('.ai-recording')
    await recording.getByRole('button').first().click()
    await expect(recording.getByRole('button').first()).toContainText('Pause')
    await recording.getByRole('button').first().click()
    await recording.getByRole('button').first().click()
    const preview = recording.locator('audio')
    await expect.poll(() => preview.evaluate((clip) => clip.ended)).toBe(true)
    await expect(recording.getByRole('button').first()).not.toContainText('Pause')
    await expireRecording(preview, expectedConsoleErrors)
    await expect(panel).toContainText('This recording could not be played.')
    await recording.getByRole('button').last().click()
    await expect(recording).toHaveCount(0)
    await expect(panel).not.toContainText('This recording could not be played.')
    await expect(panel.getByRole('button', { name: 'Check pronunciation' })).toBeDisabled()
    await input.setInputFiles({ name: 'voice.webm', mimeType: 'audio/webm', buffer: Buffer.from('audio fixture') })
    await panel.getByRole('button', { name: 'Check pronunciation' }).click()

    const result = page.getByTestId('ai-check-result')
    await expect(result).toContainText('Completeness')
    await result.getByRole('button', { name: 'Listen', exact: true }).click()
    await expect.poll(() => spoken.at(-1)).toBe('山')
    await result.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect(result).toContainText('Aim for tone 1. This sounded like tone 4.')
    const overflow = await page.locator('html').evaluate((root) => root.scrollWidth - root.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    await result.getByRole('button', { name: 'Try again' }).click()
    await modes.getByRole('button', { name: 'Handwriting' }).click()
    await panel.getByRole('textbox', { name: 'Target text' }).fill('好')

    const photo = {
      name: 'handwriting.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nm1sAAAAASUVORK5CYII=',
        'base64',
      ),
    }
    await input.setInputFiles(photo)
    await panel.getByRole('button', { name: 'Check with SparkBot' }).click()
    await expect(panel.getByRole('alert')).toContainText('Retake the photo in good light')
    await expect(result).toHaveCount(0)
    await input.setInputFiles(photo)
    await panel.getByRole('button', { name: 'Check with SparkBot' }).click()
    await expect(result).toContainText('The 女 component is wide.')
    await expect(result).toContainText('Make 女 narrower to leave room for 子.')
    expect(submissions).toEqual([
      { type: 'RECORDING', targetText: '山', languagePreference: 'en', fileName: 'voice.webm' },
      { type: 'HANDWRITING', targetText: '好', languagePreference: 'en', fileName: 'handwriting.png' },
      { type: 'HANDWRITING', targetText: '好', languagePreference: 'en', fileName: 'handwriting.png' },
    ])
  })

  test('Progress shows her rank, streak and badges', async ({ page }) => {
    await signInAmira(page)
    const xp = await numberIn(sidebarStatus(page).innerText(), /(\d+) XP/)
    await expect(sidebarStatus(page)).toContainText(rankName(xp))
    await sidebar(page).getByRole('link', { name: 'Progress' }).click()

    await expect(page).toHaveURL(/\/student\/progress$/)
    await expect(page.getByRole('heading', { name: 'Progress', level: 1 })).toBeAttached()
    const rank = page.getByRole('region', { name: 'Your rank' })
    await expect(rank).toContainText(rankName(xp))
    await expect(rank.getByRole('progressbar', { name: 'Progress to the next rank' })).toHaveAttribute(
      'aria-valuenow',
      String(xp % 100),
    )
    await expect(rank).toContainText(`${100 - (xp % 100)} XP to ${rankName(xp + 100)}`)

    const streak = page.getByRole('region', { name: /^\d+ day streak$/ })
    await expect(streak).toContainText(/Best: \d+ days/)
    await expect(streak.getByRole('table')).toBeVisible()
    const day = streak.getByRole('button', { name: /· \d+ XP$/ }).first()
    await day.click()
    const details = page.getByTestId('xp-day')
    await expect(details).toBeVisible()
    const amounts = await details.locator('dd').allTextContents()
    const total = amounts.reduce((sum, amount) => sum + parseInt(amount, 10), 0)
    expect(total).toBeGreaterThan(0)
    await expect(details.getByRole('heading')).toContainText(`· ${total} XP`)
    await page.keyboard.press('Escape')
    await expect(day).toBeFocused()

    const badges = page.getByRole('region', { name: 'Badges' })
    await expect(badges.getByRole('button')).toHaveCount(8)
    await expect(badges.getByRole('button', { name: /^First Steps .*Earned$/ })).toBeVisible()
    await expect(badges.getByRole('button', { name: /^XP Starter .*Earned$/ })).toBeVisible()
    expect(xp).toBeGreaterThanOrEqual(50)
    await expect(badges.getByRole('button', { name: /^300 XP / })).toHaveAccessibleName(
      xp >= 300 ? /Earned$/ : /Not earned yet$/,
    )
  })

  test('the Skills card shows her real numbers and points her to the weakest skill', async ({ page, request }) => {
    const headers = await apiAuthHeaders(request, AMIRA)
    const { skills, weakest } = await resultOf<SkillProgress>(
      request.get(`${API_BASE_URL}/students/progress/skills`, { headers }),
    )
    const SKILLS: Record<ProgressSkill, { label: string; tab: string }> = {
      VOCABULARY: { label: 'Vocabulary', tab: 'flashcards' },
      LISTENING: { label: 'Listening', tab: 'listening' },
      CHARACTERS: { label: 'Characters', tab: 'tracing' },
      SENTENCES: { label: 'Sentences', tab: 'drag-drop' },
    }
    expect(skills.map(({ skill }) => skill).sort()).toEqual(Object.keys(SKILLS).sort())

    await signInAmira(page, '/student/progress')
    const card = page.getByRole('region', { name: 'Skills' })
    await expect(card).toContainText('Percentage points gained in the last 7 days')
    for (const { skill, percent, weeklyChange } of skills) {
      const { label } = SKILLS[skill]
      const row = card.getByRole('listitem').filter({ hasText: label })
      await expect(row).toContainText(`${percent}%`)
      if (percent === 0) await expect(row).toContainText('None completed yet')
      else if (weeklyChange > 0) await expect(row.locator('.progress-skill-change')).toHaveText(`+${weeklyChange}`)
      await expect(row.getByRole('progressbar', { name: label })).toHaveAttribute('aria-valuenow', String(percent))
    }
    const { label, tab } = SKILLS[requireFixture(weakest, 'weakest skill')]
    await expect(card).toContainText(`Lowest completion rate: ${label}.`)
    await card.getByRole('link', { name: `Practise ${label.toLowerCase()}` }).click()
    await expect(page).toHaveURL(new RegExp(`/student/practice/${tab}$`))
  })

  test('My learning plan shows her goal, this week and the path to it', async ({ page }) => {
    await signInAmira(page, '/student/progress')
    const plan = page.getByRole('region', { name: 'My learning plan' })
    await expect(plan).toContainText('Travel to Shanghai')
    await expect(plan).toContainText(/by \w{3} \d{1,2} \w{3,4} \d{4} · week 2 of 10/)
    await expect(plan).toContainText('HSK 1 → HSK 2')
    await expect(plan.getByRole('progressbar', { name: 'Plan progress' })).toHaveAttribute('aria-valuenow', /^\d+$/)
    await plan.getByRole('link', { name: 'View my plan' }).click()

    await expect(page).toHaveURL(/\/student\/progress\/plan$/)
    await expect(page.getByRole('heading', { name: 'My learning plan', level: 1 })).toBeVisible()
    await expect(page.getByText(/^Travel to Shanghai · by .+ · week \d+ of \d+$/)).toBeVisible()
    const glance = page.getByRole('region', { name: 'Your plan at a glance' })
    await expect(glance.locator('.page-eyebrow')).toHaveText(['Mandarin level', 'Plan progress', 'This week', 'Pace'])
    await expect(glance).toContainText('HSK 1 → HSK 2')
    await expect(glance).toContainText('1–2 hours a day')
    const steps = page.getByRole('region', { name: 'Your path' }).getByRole('list', { name: 'The steps of your plan' })
    await expect(steps).toContainText('Learn · Unit 1 · Pinyin and tones · 拼音')
    await expect(steps).toContainText(new RegExp(`Class ·\\s*${MY_CLASS}`))
    await expect(steps).toContainText('Learn · Unit 2 · Characters and first words · 汉字')
    await expect(steps).toContainText('Your goal · Travel to Shanghai')
    const thisWeek = page.getByRole('region', { name: 'This week', exact: true })
    await expect(thisWeek.getByRole('list', { name: 'This week’s to-dos' }).getByRole('listitem')).not.toHaveCount(0)
  })
})
