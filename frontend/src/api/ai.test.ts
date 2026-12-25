import { describe, expect, it } from 'vitest'

import { adminAiApi, aiHelperApi } from './ai'
import { axiosResponse, capturedForm, installAxiosCapture, restoreAxiosAdapterAfterEach } from '@/test/axiosCapture'

restoreAxiosAdapterAfterEach()

const turns = [{ speaker: 'XIAOMEI' as const, text: '你好！我是小美。' }]

describe('AI Helper wrappers', () => {
  it('pages through saved answers and names the newest reviewed answer when clearing', async () => {
    const calls = installAxiosCapture()
    await aiHelperApi.chatHistory(1)
    await aiHelperApi.clearChats(72)
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/ai/chat/history', params: { page: 1, size: 5 } })
    expect(calls[1]).toMatchObject({ method: 'DELETE', url: '/ai/chat/history', params: { latestAnswerId: 72 } })
  })

  it('sends the conversation, quiz, story, report and check-list requests to the /ai endpoints', async () => {
    const calls = installAxiosCapture()

    await aiHelperApi.status()
    await aiHelperApi.xiaomeiReply({ scenario: 'CAFE', turns, message: '我要一杯奶茶', languagePreference: 'en' })
    await aiHelperApi.xiaomeiSummary({ scenario: 'CAFE', turns, languagePreference: 'zh-CN' })
    await aiHelperApi.xiaomeiLiveCall()
    await aiHelperApi.quiz({ topic: 'Food', numberOfQuestions: 3, languagePreference: 'en' })
    await aiHelperApi.story({ topic: 'Family', languagePreference: 'en' })
    await aiHelperApi.practiceChecks(0, 5)
    await aiHelperApi.practiceCheckLessons()
    await aiHelperApi.deletePracticeCheck(7)
    await aiHelperApi.reports(1)
    await aiHelperApi.report(
      { featureKey: 'CHAT_TUTOR', chatMessageId: 5, reasonCategory: 'UNCLEAR_EXPLANATION' },
      'report-1',
    )
    await aiHelperApi.getReport(4)
    await aiHelperApi.restorePracticeCheck(7)
    await aiHelperApi.xiaomeiMemory()
    await aiHelperApi.forgetXiaomeiNote(3)
    await aiHelperApi.restoreXiaomeiNote(3)

    expect(calls.map(({ method, url, data, params }) => ({ method, url, data, params }))).toEqual([
      { method: 'GET', url: '/ai/status' },
      {
        method: 'POST',
        url: '/ai/conversation/reply',
        data: { scenario: 'CAFE', turns, message: '我要一杯奶茶', languagePreference: 'en' },
      },
      {
        method: 'POST',
        url: '/ai/conversation/summary',
        data: { scenario: 'CAFE', turns, languagePreference: 'zh-CN' },
      },
      { method: 'POST', url: '/ai/conversation/live-call', data: undefined, params: undefined },
      {
        method: 'POST',
        url: '/ai/quiz-generator',
        data: { topic: 'Food', numberOfQuestions: 3, languagePreference: 'en' },
      },
      { method: 'POST', url: '/ai/story-generator', data: { topic: 'Family', languagePreference: 'en' } },
      { method: 'GET', url: '/ai/practice-checks', params: { page: 0, size: 5 } },
      { method: 'GET', url: '/ai/practice-checks/lessons' },
      { method: 'DELETE', url: '/ai/practice-checks/7' },
      { method: 'GET', url: '/ai/reports', params: { page: 1, size: 20 } },
      {
        method: 'POST',
        url: '/ai/reports',
        data: { featureKey: 'CHAT_TUTOR', chatMessageId: 5, reasonCategory: 'UNCLEAR_EXPLANATION' },
        params: { operationId: 'report-1' },
      },
      { method: 'GET', url: '/ai/reports/4' },
      { method: 'POST', url: '/ai/practice-checks/7/restore' },
      { method: 'GET', url: '/ai/conversation/memory' },
      { method: 'DELETE', url: '/ai/conversation/memory/3' },
      { method: 'POST', url: '/ai/conversation/memory/3/restore' },
    ])
  })

  it('fits both report snapshots into the server fields without splitting a Han character', async () => {
    const calls = installAxiosCapture()
    const prompt = '问'.repeat(3999)
    const reply = '𠀀'.repeat(2000)
    await aiHelperApi.report(
      {
        featureKey: 'STORY_GENERATOR',
        reasonCategory: 'UNCLEAR_EXPLANATION',
        promptSnapshot: prompt + '𠀀',
        aiResponseSnapshot: reply + '答',
      },
      'report-2',
    )
    expect(calls[0]?.params).toEqual({ operationId: 'report-2' })
    expect(calls[0]?.data).toMatchObject({ promptSnapshot: prompt, aiResponseSnapshot: reply })
  })

  it('redacts contact details before the snapshot limit cuts through them', async () => {
    const calls = installAxiosCapture()
    const prefix = '文'.repeat(3992) + ' '
    await aiHelperApi.report(
      {
        featureKey: 'STORY_GENERATOR',
        reasonCategory: 'UNCLEAR_EXPLANATION',
        promptSnapshot: prefix + 'learner@example.com',
        aiResponseSnapshot: prefix + '012-345 6789',
      },
      'report-3',
    )
    expect(calls[0]?.data).toMatchObject({
      promptSnapshot: prefix + '[EMAIL]',
      aiResponseSnapshot: prefix + '[PHONE]',
    })
  })

  it('uploads a practice check as multipart form data', async () => {
    const calls = installAxiosCapture()
    const recording = new File(['voice'], 'xie-xie.webm', { type: 'audio/webm' })

    await aiHelperApi.checkPractice({
      type: 'RECORDING',
      file: recording,
      operationId: 'check-1',
      targetText: '  谢谢  ',
      lessonId: 12,
      languagePreference: 'en',
    })
    await aiHelperApi.checkPractice({
      type: 'HANDWRITING',
      file: new File(['img'], 'hao.png', { type: 'image/png' }),
      targetText: '好',
      lessonId: null,
      languagePreference: 'zh-CN',
    })

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'POST /ai/practice-checks',
      'POST /ai/practice-checks',
    ])
    const recordingForm = capturedForm(calls, 0)
    expect(recordingForm.get('type')).toBe('RECORDING')
    expect(recordingForm.get('targetText')).toBe('谢谢')
    expect(recordingForm.get('operationId')).toBe('check-1')
    expect(recordingForm.get('lessonId')).toBe('12')
    expect(recordingForm.get('file')).toBe(recording)
    const photoForm = capturedForm(calls, 1)
    expect(photoForm.get('type')).toBe('HANDWRITING')
    expect(photoForm.has('lessonId')).toBe(false)
    expect(photoForm.get('languagePreference')).toBe('zh-CN')
  })

  it('applies endpoint-specific timeouts to AI generation and practice check uploads', async () => {
    const calls = installAxiosCapture()

    await aiHelperApi.xiaomeiReply({ scenario: 'CAFE', turns, message: '你好', languagePreference: 'en' })
    await aiHelperApi.xiaomeiSummary({ scenario: 'CAFE', turns, languagePreference: 'en' })
    await aiHelperApi.quiz({ topic: 'Food', numberOfQuestions: 3, languagePreference: 'en' })
    await aiHelperApi.story({ topic: 'Family', languagePreference: 'en' })
    await aiHelperApi.checkPractice({
      type: 'RECORDING',
      file: new File(['voice'], 'a.webm', { type: 'audio/webm' }),
      targetText: '你好',
      languagePreference: 'en',
    })
    await aiHelperApi.checkPractice({
      type: 'HANDWRITING',
      file: new File(['img'], 'a.png', { type: 'image/png' }),
      targetText: '好',
      languagePreference: 'en',
    })

    expect(calls.map(({ url, timeout }) => ({ url, timeout }))).toEqual([
      { url: '/ai/conversation/reply', timeout: 45_000 },
      { url: '/ai/conversation/summary', timeout: 45_000 },
      { url: '/ai/quiz-generator', timeout: 45_000 },
      { url: '/ai/story-generator', timeout: 45_000 },
      { url: '/ai/practice-checks', timeout: 370_000 },
      { url: '/ai/practice-checks', timeout: 90_000 },
    ])
  })
})

describe('admin AI wrappers', () => {
  it('maps reports, review decisions, usage, settings and hint policy to /admin/ai', async () => {
    const levels = [{ tier: 'HSK1' as const, delaySeconds: 15, perSet: 2 }]
    const calls = installAxiosCapture((config) =>
      axiosResponse(config, 200, {
        success: true,
        data: config.url === '/admin/ai/hints' ? { levels, revision: 'rules-version' } : {},
      }),
    )

    await adminAiApi.reports({ page: 1, size: 8 })
    await adminAiApi.report(3)
    await adminAiApi.reviewReport(3, 'DISMISSED', 'The answer was correct.')
    await adminAiApi.usageSummary()
    await adminAiApi.usageLogs({ featureType: 'CHAT_TUTOR', status: '', userRole: 'STUDENT' }, 2, 10)
    await adminAiApi.settings()
    await adminAiApi.updateSettings(
      {
        aiNoticeText: 'AI can make mistakes.',
        sensitiveWordFilter: true,
        aiSafetyCheck: false,
      },
      'settings-version',
    )
    const loadedLevels = await adminAiApi.hintPolicy()
    const savedLevels = await adminAiApi.saveHintPolicy(levels, loadedLevels.revision)

    expect(loadedLevels).toEqual({ levels, revision: 'rules-version' })
    expect(savedLevels).toEqual(loadedLevels)

    expect(calls).toMatchObject([
      { method: 'GET', url: '/admin/ai/reports', params: { page: 1, size: 8 }, data: undefined },
      { method: 'GET', url: '/admin/ai/reports/3', params: undefined, data: undefined },
      {
        method: 'POST',
        url: '/admin/ai/reports/3/review',
        params: undefined,
        data: { status: 'DISMISSED', reviewerNote: 'The answer was correct.' },
      },
      { method: 'GET', url: '/admin/ai/usage/summary', params: undefined, data: undefined },
      {
        method: 'GET',
        url: '/admin/ai/usage-logs',
        params: { featureType: 'CHAT_TUTOR', userRole: 'STUDENT', page: 2, size: 10 },
        data: undefined,
      },
      { method: 'GET', url: '/admin/ai/settings', params: undefined, data: undefined },
      {
        method: 'PUT',
        url: '/admin/ai/settings',
        params: { expectedRevision: 'settings-version' },
        data: { aiNoticeText: 'AI can make mistakes.', sensitiveWordFilter: true, aiSafetyCheck: false },
      },
      { method: 'GET', url: '/admin/ai/hints', params: undefined, data: undefined },
      { method: 'PUT', url: '/admin/ai/hints', params: { expectedRevision: 'rules-version' }, data: { levels } },
    ])
    expect(calls[4]?.params).toEqual({ featureType: 'CHAT_TUTOR', userRole: 'STUDENT', page: 2, size: 10 })
  })

  it('maps the AI provider settings to /admin/ai/providers with the revision, the source feature and a longer test wait', async () => {
    const calls = installAxiosCapture()
    const update = {
      source: 'CUSTOM' as const,
      provider: 'anthropic',
      apiBaseUrl: null,
      modelName: null,
      effort: 'low',
      apiKey: 'sk-test',
      secretId: null,
      secretKey: null,
      appId: null,
      deploymentId: null,
    }

    await adminAiApi.providers()
    await adminAiApi.saveProvider('CHAT_TUTOR', update, 3)
    await adminAiApi.applyProviderToAll('CHAT_TUTOR', 4, { HANDWRITING_CHECK: 5, QUIZ_GENERATOR: 0 })
    await adminAiApi.testProvider('HANDWRITING_CHECK')

    expect(calls).toMatchObject([
      { method: 'GET', url: '/admin/ai/providers', params: undefined },
      { method: 'PUT', url: '/admin/ai/providers/CHAT_TUTOR', params: { expectedRevision: 3 }, data: update },
      {
        method: 'POST',
        url: '/admin/ai/providers/apply-to-all',
        params: { from: 'CHAT_TUTOR', expectedRevision: 4 },
        data: { HANDWRITING_CHECK: 5, QUIZ_GENERATOR: 0 },
      },
      { method: 'POST', url: '/admin/ai/providers/HANDWRITING_CHECK/test', timeout: 45_000 },
    ])
  })

  it('downloads the filtered usage log as a CSV file', async () => {
    const calls = installAxiosCapture((config) => ({
      ...axiosResponse(config, 200, new Blob(['Time,User'], { type: 'text/csv' })),
      headers: { 'content-disposition': 'attachment; filename="ai-usage-log-2026-10-28.csv"' },
    }))

    const file = await adminAiApi.exportUsageLogs({ featureType: '', status: 'FAILED', userRole: '' })

    expect(file.fileName).toBe('ai-usage-log-2026-10-28.csv')
    expect(calls).toMatchObject([
      { url: '/admin/ai/usage-logs/export', params: { status: 'FAILED' }, responseType: 'blob' },
    ])
    expect(calls[0]?.params).toEqual({ status: 'FAILED' })
  })
})
