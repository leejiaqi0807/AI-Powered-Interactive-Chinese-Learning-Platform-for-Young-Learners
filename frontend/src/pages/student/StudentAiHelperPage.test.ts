import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { routerKey } from 'vue-router'

import type { aiHelperApi } from '@/api/ai'
import type { publicApi as publicSettingsApi } from '@/api/services'
import { i18n } from '@/plugins/i18n'
import { receiveDataChange, refreshPlatformDay, useDashboardResume } from '@/composables/dataChanges'
import { formatDateTime } from '@/utils/format'
import { aiStatus, deferred, pageOf, publicSettings, studentReport, withSetup } from '@/test/helpers'
import type { AiHelperStatus } from '@/types/ai'
import type { PublicPlatformSettingsResponse } from '@/types/api'

const api = vi.hoisted(() => ({
  status: vi.fn<typeof aiHelperApi.status>(),
  xiaomeiReply: vi.fn<typeof aiHelperApi.xiaomeiReply>(),
  reports: vi.fn<typeof aiHelperApi.reports>(),
  getReport: vi.fn<typeof aiHelperApi.getReport>(),
}))
const publicApi = vi.hoisted(() => ({ platformSettings: vi.fn<typeof publicSettingsApi.platformSettings>() }))
const router = vi.hoisted(() => ({
  route: { params: {} as Record<string, string>, query: {} as Record<string, string> },
  replace: vi.fn(),
}))

vi.mock('@/api/ai', () => ({ aiHelperApi: api }))
vi.mock('@/api/services', () => ({ publicApi }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  RouterLink: (await import('@/test/helpers')).routerLinkStub,
  useRoute: () => router.route,
  useRouter: () => router,
}))

import StudentAiHelperPage from './StudentAiHelperPage.vue'

/** PlatformSettingsService.DEFAULT_AI_DISCLAIMER_TEXT: the platform default, sent in English. */
const NOTICE = 'AI can make mistakes.'

const TAB_STUBS = {
  RouteTabs: {
    props: ['tabs', 'label'],
    template:
      '<div data-testid="tabs"><a v-for="item in tabs" :key="item.label" :href="JSON.stringify(item.to)">{{ item.label }}</a><slot /></div>',
  },
  IconGlyph: true,
  teleport: true,
  AiTalkTab: {
    name: 'AiTalkTab',
    props: ['blocked', 'aiNotice', 'tavusDeploymentId'],
    emits: ['toast', 'used', 'reported', 'chatting'],
    template: '<div data-testid="talk-tab" :data-deployment-id="tavusDeploymentId">{{ blocked }}|{{ aiNotice }}</div>',
  },
  AiAskTab: {
    name: 'AiAskTab',
    props: ['blocked', 'initialQuestion', 'aiNotice'],
    emits: ['reported', 'used'],
    template: '<div data-testid="ask-tab">{{ initialQuestion }}|{{ aiNotice }}<slot name="rail" /></div>',
  },
  AiGeneratorTab: true,
  AiVoiceTab: true,
}

type Features = AiHelperStatus['features']
/** SparkBot's and Xiaomei's text features all unavailable (the checks still work). */
const TEXT_OFF: Partial<Features> = {
  CHAT_TUTOR: false,
  XIAOMEI_CONVERSATION: false,
  QUIZ_GENERATOR: false,
  STORY_GENERATOR: false,
}
const CHECKS_OFF: Partial<Features> = { PRONUNCIATION_CHECK: false, HANDWRITING_CHECK: false }

/** The two sentences of the line that says what is away, as they read on the page. */
function blockedLine(wrapper: VueWrapper): string {
  return wrapper.get('[data-testid="ai-blocked"] > div').text().replace(/\s+/g, ' ')
}

async function mountPage(stubs?: Record<string, unknown>) {
  const wrapper = mount(StudentAiHelperPage, { global: { stubs: { ...TAB_STUBS, ...stubs } } })
  await flushPromises()
  return wrapper
}

describe('StudentAiHelperPage', () => {
  beforeEach(() => {
    router.replace.mockResolvedValue(undefined)
    router.route = { params: { tab: 'talk' }, query: {} }
    api.status.mockResolvedValue(aiStatus())
    api.reports.mockResolvedValue(pageOf([]))
    publicApi.platformSettings.mockResolvedValue(publicSettings({ aiProviders: ['openai'] }))
  })

  it('keeps one h1 for assistive technology and the practice note on the tab row, without a request count', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('h1').classes()).toContain('sr-only')
    expect(wrapper.get('[data-testid="tabs"] .route-tabs-note').text()).toBe('Practice only · no XP')
    expect(wrapper.findAll('[data-testid="tabs"] a').map((link) => link.text())).toEqual([
      'Talk with Xiaomei',
      'Ask SparkBot',
      'Quick quiz',
      'Story',
      'Pronunciation & handwriting',
    ])
    // The count is shown only once it stops the AI.
    expect(wrapper.find('[data-testid="ai-requests-today"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="talk-tab"]').text()).toBe(`|${NOTICE}`)
  })

  it('passes the Tavus deployment to Talk even when the text provider is unavailable', async () => {
    publicApi.platformSettings.mockResolvedValue(publicSettings({ liveVideoDeploymentId: 'demo-deployment' }))
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF }))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="talk-tab"]').attributes('data-deployment-id')).toBe('demo-deployment')
    expect(wrapper.get('[data-testid="ai-blocked"]').text()).toContain('Click the mic to talk with Xiaomei live.')
  })

  it.each(['ask', 'talk', 'quiz'])(
    'says on the %s tab that SparkBot and Xiaomei can’t answer and what still works, and points to Practice',
    async (tab) => {
      router.route = { params: { tab }, query: {} }
      api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
      const wrapper = await mountPage()

      const alert = wrapper.get('[data-testid="ai-blocked"]')
      // The AI is switched off or not set up: no fault to name, and no time after which it answers again.
      expect(blockedLine(wrapper)).toBe(
        'SparkBot and Xiaomei can’t answer right now. Lessons, practice and lesson quizzes still work.',
      )
      expect(alert.findAll('a')).toHaveLength(1)
      expect(alert.get('a').text()).toBe('Go to Practice')
      expect(alert.get('a').attributes('href')).toBe('/student/practice')
      expect(wrapper.get('[data-testid="tabs"] .route-tabs-note').text()).toBe('Practice only · no XP')
    },
  )

  it.each([
    ['ask', 'CHAT_TUTOR', 'Ask SparkBot'],
    ['talk', 'XIAOMEI_CONVERSATION', 'Talk with Xiaomei'],
    ['quiz', 'QUIZ_GENERATOR', 'Quick quiz'],
    ['story', 'STORY_GENERATOR', 'Story'],
  ] as const)('blocks only the %s tab when an admin turns its own feature (%s) off', async (tab, feature, label) => {
    api.status.mockResolvedValue(aiStatus({ features: { [feature]: false }, usedToday: 0 }))
    router.route = { params: { tab }, query: {} }
    const wrapper = await mountPage()
    // Only this mode is away: the line names it.
    const alert = wrapper.get('[data-testid="ai-blocked"]')
    expect(alert.get('strong').text()).toBe(`${label} is unavailable right now.`)
    expect(alert.text()).toContain('Lessons, practice and lesson quizzes still work.')
    expect(alert.text()).not.toContain('SparkBot and Xiaomei')
    expect(alert.get('a').text()).toBe('Go to Practice')

    for (const other of ['ask', 'talk', 'quiz', 'story'].filter((name) => name !== tab)) {
      router.route = { params: { tab: other }, query: {} }
      const otherPage = await mountPage()
      expect(otherPage.find('[data-testid="ai-blocked"]').exists(), other).toBe(false)
    }
  })

  it.each([
    [
      'ms',
      'Cerita tidak tersedia buat masa ini.',
      'SparkBot dan Xiaomei tidak dapat menjawab buat masa ini.',
      'Pelajaran, latihan dan kuiz pelajaran masih berfungsi.',
    ],
    ['zh-CN', '“故事”暂时无法使用。', 'SparkBot 和小美暂时无法回答。', '课时、练习和课时测验仍可正常使用。'],
  ] as const)('says what is unavailable in the learner’s language (%s)', async (locale, one, all, message) => {
    i18n.global.locale.value = locale
    router.route = { params: { tab: 'story' }, query: {} }
    api.status.mockResolvedValue(aiStatus({ features: { STORY_GENERATOR: false }, usedToday: 0 }))
    expect(blockedLine(await mountPage())).toBe(`${one} ${message}`)

    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    expect(blockedLine(await mountPage())).toBe(`${all} ${message}`)
  })

  it('rechecks a withdrawn live deployment after a long absence without polling it on every AI request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    withSetup(() => useDashboardResume(() => true))
    publicApi.platformSettings.mockResolvedValueOnce(publicSettings({ liveVideoDeploymentId: 'old' }))
    const wrapper = await mountPage()
    const deployment = () => wrapper.get('[data-testid="talk-tab"]').attributes('data-deployment-id')
    expect(deployment()).toBe('old')
    receiveDataChange('ai')
    await flushPromises()
    expect(publicApi.platformSettings).toHaveBeenCalledOnce()

    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(Date.now() + 61_000)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(deployment()).toBe('')
    expect(publicApi.platformSettings).toHaveBeenCalledTimes(2)
  })

  it('does not retry a failed settings request after leaving AI Helper', async () => {
    const first = deferred<never>()
    publicApi.platformSettings.mockReturnValueOnce(first.promise)
    const wrapper = await mountPage()
    wrapper.unmount()
    first.reject(new Error('offline'))
    await flushPromises()
    expect(publicApi.platformSettings).toHaveBeenCalledOnce()
  })

  it('only uses the latest availability check to decide whether Talk can offer a live call', async () => {
    router.route = reactive({ params: { tab: 'quiz' }, query: {} })
    const first = deferred<never>()
    const latest = deferred<PublicPlatformSettingsResponse>()
    publicApi.platformSettings.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise)
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF }))
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="ai-check-availability"]').trigger('click')
    router.route.params.tab = 'talk'
    first.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)
    expect(publicApi.platformSettings).toHaveBeenCalledTimes(2)
    latest.resolve(publicSettings({ liveVideoDeploymentId: 'latest' }))
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-blocked"]').text()).toContain('Click the mic to talk with Xiaomei live.')
  })

  it('asks the public settings again once when they fail, and keeps the live call', async () => {
    publicApi.platformSettings
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(publicSettings({ liveVideoDeploymentId: 'live-deployment' }))
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    const wrapper = await mountPage()

    expect(publicApi.platformSettings).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="talk-tab"]').attributes('data-deployment-id')).toBe('live-deployment')
    expect(wrapper.get('[data-testid="ai-blocked"]').text()).toContain('Click the mic to talk with Xiaomei live.')
  })

  it('brings the live call back with “Check availability” after the public settings failed twice', async () => {
    publicApi.platformSettings
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(publicSettings({ liveVideoDeploymentId: 'live-deployment' }))
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="talk-tab"]').attributes('data-deployment-id')).toBe('')
    expect(wrapper.get('[data-testid="ai-blocked"]').text()).toContain('SparkBot and Xiaomei can’t answer right now.')

    await wrapper.get('[data-testid="ai-check-availability"]').trigger('click')
    await flushPromises()
    expect(api.status).toHaveBeenCalledTimes(2)
    expect(publicApi.platformSettings).toHaveBeenCalledTimes(3)
    expect(wrapper.get('[data-testid="talk-tab"]').attributes('data-deployment-id')).toBe('live-deployment')
    expect(wrapper.get('[data-testid="ai-blocked"]').text()).toContain('Click the mic to talk with Xiaomei live.')
    // That check did help.
    expect(wrapper.find('[data-testid="ai-still-unavailable"]').exists()).toBe(false)
  })

  it('does not carry “Still unavailable.” over to another state', async () => {
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="ai-check-availability"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-still-unavailable"]').exists()).toBe(true)

    api.status.mockResolvedValue(aiStatus({ usedToday: 100 }))
    wrapper.findComponent({ name: 'AiTalkTab' }).vm.$emit('used')
    await flushPromises()
    expect(blockedLine(wrapper)).toContain('100 daily AI requests')
    expect(wrapper.find('[data-testid="ai-still-unavailable"]').exists()).toBe(false)
  })

  it('only announces an unchanged availability check on the tab that requested it', async () => {
    router.route = reactive({ params: { tab: 'quiz' }, query: {} })
    const checked = deferred<AiHelperStatus>()
    api.status.mockResolvedValueOnce(aiStatus({ features: TEXT_OFF })).mockReturnValueOnce(checked.promise)
    const wrapper = await mountPage()
    await wrapper.get('[data-testid="ai-check-availability"]').trigger('click')
    router.route.params.tab = 'talk'
    await flushPromises()
    checked.resolve(aiStatus({ features: TEXT_OFF }))
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-still-unavailable"]').exists()).toBe(false)
  })

  it('answers “Check availability” when nothing has changed', async () => {
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    const wrapper = await mountPage()
    const line = () => wrapper.get('[data-testid="ai-blocked"]').text()
    const check = wrapper.get('[data-testid="ai-check-availability"]')
    expect(line()).not.toContain('Still unavailable.')
    await check.trigger('click')
    await flushPromises()
    expect(line()).toContain('Still unavailable.')

    // It goes while a new check runs, so the same answer is news again.
    const pending = deferred<never>()
    api.status.mockReturnValueOnce(pending.promise)
    await check.trigger('click')
    await flushPromises()
    expect(line()).not.toContain('Still unavailable.')
    pending.reject(new Error('offline'))
    await flushPromises()
    expect(line()).not.toContain('Still unavailable.')
  })

  it('holds the Talk line until the public settings answered, so it does not change once the live call is known', async () => {
    const settings = deferred<PublicPlatformSettingsResponse>()
    publicApi.platformSettings.mockReturnValue(settings.promise)
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)

    settings.resolve(publicSettings({ liveVideoDeploymentId: 'live-deployment' }))
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-blocked"]').text()).toContain('Click the mic to talk with Xiaomei live.')
  })

  it('tells the Talk tab it is blocked when the AI is unavailable', async () => {
    api.status.mockResolvedValue(aiStatus({ features: TEXT_OFF, usedToday: 0 }))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="talk-tab"]').text()).toContain('unavailable')
  })

  it.each([
    [
      { features: CHECKS_OFF },
      'Pronunciation and handwriting checks are unavailable right now. Lessons, practice and lesson quizzes still work.',
    ],
    [{ usedToday: 100 }, 'You’ve used all 100 daily AI requests.'],
  ])(
    'tells the Pronunciation tab when both checks are unavailable or the shared limit is reached (%j)',
    async (overrides, title) => {
      router.route = { params: { tab: 'voice' }, query: {} }
      api.status.mockResolvedValue(aiStatus(overrides))
      const wrapper = await mountPage()

      expect(blockedLine(wrapper)).toContain(title)
      expect(wrapper.get('[data-testid="ai-blocked"] a').text()).toBe('Go to Practice')
    },
  )

  it('keeps pronunciation available while the AI text features are off', async () => {
    router.route = { params: { tab: 'voice' }, query: {} }
    api.status.mockResolvedValue(aiStatus({ features: { ...TEXT_OFF, HANDWRITING_CHECK: false } }))
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)
  })

  it('shows the exhausted daily quota and reset time in the learner’s time zone', async () => {
    const resetAt = '2026-05-25T16:00:00Z'
    api.status.mockResolvedValue(aiStatus({ usedToday: 60, dailyLimit: 60, dailyQuotaResetsAt: resetAt }))
    const wrapper = await mountPage()

    const alert = wrapper.get('[data-testid="ai-blocked"]')
    expect(alert.get('strong').text()).toBe('You’ve used all 60 daily AI requests.')
    expect(alert.get('time').attributes('datetime')).toBe(resetAt)
    expect(alert.get('time').text()).toBe(`Your quota resets at ${formatDateTime(resetAt, 'en')} (your local time).`)
    expect(alert.get('a').text()).toBe('Go to Practice')
    const count = wrapper.get('[data-testid="ai-requests-today"]')
    expect(count.text()).toBe('60 of 60 requests today')
    expect(count.classes()).toContain('is-strong')
    expect(wrapper.get('[data-testid="talk-tab"]').text()).toContain('limit')
  })

  it('re-enables AI on a new platform day without requiring navigation', async () => {
    api.status
      .mockResolvedValueOnce(aiStatus({ usedToday: 59, dailyLimit: 60 }))
      .mockResolvedValueOnce(aiStatus({ usedToday: 60, dailyLimit: 60 }))
      .mockResolvedValue(aiStatus({ usedToday: 0, dailyLimit: 60 }))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)
    receiveDataChange('ai:1')
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(true)
    refreshPlatformDay()
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-requests-today"]').exists()).toBe(false)
    expect(api.status).toHaveBeenCalledTimes(3)
  })

  it('keeps the configured live-call route available when a different tab reaches quota', async () => {
    publicApi.platformSettings.mockResolvedValue(
      publicSettings({ aiProviders: ['openai'], liveVideoDeploymentId: 'test-deployment' }),
    )
    router.route = { params: { tab: 'quiz' }, query: {} }
    api.status.mockResolvedValue(aiStatus({ usedToday: 100 }))
    const wrapper = await mountPage()
    const notice = wrapper.get('[data-testid="ai-blocked"]')
    expect(notice.text()).toContain('Live calls use a separate service.')
    expect(notice.get('[data-testid="quota-live-call"]').attributes('href')).toContain('talk')
  })

  it.each([{ features: TEXT_OFF }, { usedToday: 100 }])('rechecks a blocked tool in place (%j)', async (initial) => {
    api.status.mockResolvedValueOnce(aiStatus(initial))
    const restored = deferred<AiHelperStatus>()
    api.status.mockReturnValueOnce(restored.promise)
    const wrapper = await mountPage()
    const retry = wrapper.get<HTMLButtonElement>('[data-testid="ai-check-availability"]')

    await retry.trigger('click')
    expect(retry.element.disabled).toBe(true)
    expect(api.status).toHaveBeenCalledTimes(2)
    restored.resolve(aiStatus({ usedToday: 0 }))
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="talk-tab"]').text()).toBe(`|${NOTICE}`)
  })

  it('shows a tab’s confirmation in the page’s toast, with its Undo', async () => {
    const wrapper = await mountPage()
    const undo = vi.fn()

    wrapper.findComponent({ name: 'AiTalkTab' }).vm.$emit('toast', 'Xiaomei will forget this.', {
      label: 'Undo',
      run: undo,
    })
    await flushPromises()

    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.text()).toContain('Xiaomei will forget this.')
    await toast.get('button').trigger('click')
    expect(undo).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('still gives the tabs the default notice when the server sends no AI notice', async () => {
    api.status.mockResolvedValue(aiStatus({ aiNotice: '  ' }))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="talk-tab"]').text()).toBe(`|${NOTICE}`)
  })

  it.each([
    ['ms', 'AI boleh membuat kesilapan.'],
    ['zh-CN', 'AI 可能会出错。'],
  ] as const)('shows the platform default notice in the learner’s language (%s)', async (locale, translated) => {
    i18n.global.locale.value = locale
    api.status.mockResolvedValue(aiStatus({ aiNotice: NOTICE }))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="talk-tab"]').text()).toBe(`|${translated}`)
  })

  it('shows an admin’s own notice as written, whatever the interface language', async () => {
    i18n.global.locale.value = 'ms'
    api.status.mockResolvedValue(aiStatus({ aiNotice: 'Semak jawapan AI dengan pelajaran anda.' }))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="talk-tab"]').text()).toBe('|Semak jawapan AI dengan pelajaran anda.')
  })

  it('passes an Ask question from the link and the AI notice to the Ask tab', async () => {
    router.route = { params: { tab: 'ask' }, query: { q: '怎么说 thank you?' } }
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="ask-tab"]').text()).toContain(`怎么说 thank you?|${NOTICE}`)
  })

  it('uses Revision for old and new hint reports while preserving chat quotes', async () => {
    router.route = { params: { tab: 'ask' }, query: {} }
    api.reports.mockResolvedValue(
      pageOf([
        studentReport({ id: 3, featureKey: 'HINT', promptSnapshot: 'MISTAKE #12 · /student/practice/review' }),
        studentReport({ id: 2, featureKey: 'HINT', promptSnapshot: 'REVISION #14 · /student/practice/review' }),
        studentReport({ id: 1, promptSnapshot: 'MISTAKE #15 · /student/practice/review' }),
      ]),
    )
    const wrapper = await mountPage()
    const reports = wrapper.get('[data-testid="ai-my-reports"]')
    expect(reports.text()).toContain('Revision #12 · /student/practice/review')
    expect(reports.text()).toContain('Revision #14 · /student/practice/review')
    expect(reports.text()).toContain('MISTAKE #15 · /student/practice/review')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(reports.text()).toContain('Ulang kaji #12 · /student/practice/review')
  })

  it('shows My reports as the rail of Ask, with the admin’s note on an answered report', async () => {
    router.route = { params: { tab: 'ask' }, query: {} }
    api.reports.mockResolvedValue(
      pageOf([
        studentReport({
          id: 4,
          promptSnapshot: 'What is the difference between 再见 and 拜拜?',
          status: 'RESOLVED',
          createdAt: '2026-10-25T12:10:00Z',
          reviewedAt: '2026-10-28T01:00:00Z',
          reviewerNote: 'Thanks — SparkBot now explains both.',
        }),
        studentReport({
          id: 3,
          featureKey: 'QUIZ_DRAFT',
          aiResponseSnapshot: '好'.repeat(91),
          createdAt: '2025-05-01T12:00:00Z',
        }),
      ]),
    )
    const wrapper = await mountPage()

    const reports = wrapper.get('[data-testid="ai-my-reports"]')
    expect(reports.text()).toContain('2 reports')
    expect(reports.text()).toContain('Quiz drafts')
    expect(reports.text()).toContain('“What is the difference between 再见 and 拜拜?”')
    expect(reports.text()).toContain(`“${'好'.repeat(89)}…”`)
    expect(reports.text()).toContain('Thanks — SparkBot now explains both.')
  })

  it('reads My reports again on returning to Ask, and names a reported recording in the page language', async () => {
    router.route = reactive({ params: { tab: 'ask' }, query: {} })
    const report = studentReport({ featureKey: 'PRACTICE_CHECK', promptSnapshot: 'Recording · 谢谢' })
    api.reports.mockResolvedValue(pageOf([report]))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="ai-my-reports"]').text()).toContain('Waiting for an admin')
    api.reports.mockResolvedValue(pageOf([{ ...report, status: 'RESOLVED', reviewerNote: 'Rescored.' }]))
    router.route.params.tab = 'talk'
    await flushPromises()
    router.route.params.tab = 'ask'
    await flushPromises()
    expect(api.reports).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="ai-my-reports"]').text()).toContain('Rescored.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-my-reports"]').text()).toContain('录音 · 谢谢')
  })

  it('opens the specific reviewed answer and clears it when a different notification cannot be read', async () => {
    router.route = reactive({ params: { tab: 'ask' }, query: { report: '17' } })
    api.getReport
      .mockResolvedValueOnce(
        studentReport({ id: 17, status: 'RESOLVED', reviewerNote: 'This explanation has been updated.' }),
      )
      .mockRejectedValueOnce(new Error('Unavailable'))
    const wrapper = await mountPage()
    const rail = wrapper.get('[data-testid="ai-my-reports"]')
    expect(rail.text()).toContain('This explanation has been updated.')
    expect(api.getReport).toHaveBeenCalledWith(17)
    expect(api.reports).not.toHaveBeenCalled()
    router.route.query.report = '18'
    await flushPromises()
    expect(rail.text()).not.toContain('This explanation has been updated.')
    expect(rail.get('a').attributes('href')).toBe('/student/ai/ask')
    router.route.query = {}
    await flushPromises()
    expect(api.reports).toHaveBeenCalledWith(0)
  })

  it('does not fetch reports for hidden tabs or replace a new notification after a report elsewhere', async () => {
    router.route = reactive({ params: { tab: 'ask' }, query: { report: '17' } })
    api.getReport.mockImplementation(async (id) => studentReport({ id, promptSnapshot: `Question ${id}` }))
    const wrapper = await mountPage()
    router.route.params.tab = 'talk'
    router.route.query = {}
    await flushPromises()
    wrapper.findComponent({ name: 'AiTalkTab' }).vm.$emit('reported')
    await flushPromises()
    router.route.params.tab = 'ask'
    router.route.query = { report: '18' }
    await flushPromises()
    expect(api.reports).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
    expect(api.getReport.mock.calls).toEqual([[17], [18]])
    expect(wrapper.get('[data-testid="ai-my-reports"]').text()).toContain('Question 18')

    wrapper.findComponent({ name: 'AiAskTab' }).vm.$emit('reported')
    expect(router.replace).toHaveBeenCalledExactlyOnceWith({ query: { report: undefined } })
    router.route.query = {}
    await flushPromises()
    expect(api.reports).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('keeps an opened notification selected when a report from a hidden tab finishes', async () => {
    router.route = reactive({ params: { tab: 'talk' }, query: {} })
    api.getReport.mockResolvedValue(studentReport({ id: 17 }))
    const wrapper = await mountPage()
    const talk = wrapper.getComponent({ name: 'AiTalkTab' })
    router.route.params.tab = 'ask'
    router.route.query = { report: '17' }
    await flushPromises()
    talk.vm.$emit('reported')
    await flushPromises()
    expect(router.replace).not.toHaveBeenCalled()
    expect(api.getReport).toHaveBeenCalledExactlyOnceWith(17)
    expect(api.reports).not.toHaveBeenCalled()
  })

  it('reloads My reports when a different tab submits a report', async () => {
    router.route = { params: { tab: 'ask' }, query: {} }
    await mountPage()
    receiveDataChange('reports:1')
    await flushPromises()
    expect(api.reports.mock.calls).toEqual([[0], [0]])
    expect(api.status).toHaveBeenCalledOnce()
  })

  it('refreshes a cached list when the previous visit still has a pending request', async () => {
    router.route = reactive({ params: { tab: 'ask' }, query: {} })
    const oldList = deferred<never>()
    api.reports.mockReturnValueOnce(oldList.promise)
    const wrapper = await mountPage()
    router.route.params.tab = 'talk'
    await flushPromises()
    receiveDataChange('reports:2')
    await flushPromises()
    expect(api.reports).toHaveBeenCalledOnce()
    router.route.params.tab = 'ask'
    await flushPromises()
    oldList.reject(new Error('Old response'))
    await flushPromises()
    expect(api.reports.mock.calls).toEqual([[0], [0]])
    expect(wrapper.get('[data-testid="ai-my-reports"]').text()).toContain('No reports')
  })

  it('has no My reports on the other tabs', async () => {
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="ai-my-reports"]').exists()).toBe(false)
    expect(api.reports).not.toHaveBeenCalled()
  })

  it('counts all reports, retries an older page and returns to the newest after a report is sent', async () => {
    router.route = { params: { tab: 'ask' }, query: {} }
    const oldestReply = 'Here is the explanation for your first report.'
    const report = studentReport({ status: 'RESOLVED', reviewerNote: oldestReply })
    const recent = Array.from({ length: 20 }, (_, i) => ({ ...report, id: 21 - i, reviewerNote: 'Recent reply.' }))
    api.reports
      .mockResolvedValue(pageOf(recent, 0, 21, 20))
      .mockResolvedValueOnce(pageOf(recent, 0, 21, 20))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(pageOf([report], 1, 21, 20))
    const wrapper = await mountPage()
    const rail = wrapper.get('[data-testid="ai-my-reports"]')
    expect(rail.text()).toContain('21 reports')
    expect(rail.text()).not.toContain(oldestReply)

    await rail.get('button[aria-label="Next"]').trigger('click')
    await flushPromises()
    await rail.get('button').trigger('click')
    await flushPromises()
    expect(api.reports.mock.calls).toEqual([[0], [1], [1]])
    expect(rail.text()).toContain(oldestReply)
    expect(rail.text()).toContain('21 reports')

    wrapper.findComponent({ name: 'AiAskTab' }).vm.$emit('reported')
    await flushPromises()
    expect(api.reports).toHaveBeenLastCalledWith(0)
    expect(rail.text()).toContain('Recent reply.')
  })

  it('keeps separate topics for the quiz and story when switching between them', async () => {
    router.route = reactive({ params: { tab: 'quiz' }, query: {} })
    const wrapper = await mountPage({ AiGeneratorTab: false })

    const topic = () => wrapper.get<HTMLInputElement>('.ai-maker-form input')
    await topic().setValue('Food')
    router.route.params.tab = 'story'
    await flushPromises()
    expect(topic().element.value).toBe('')
    await topic().setValue('A rainy day')

    router.route.params.tab = 'quiz'
    await flushPromises()
    expect(topic().element.value).toBe('Food')
    router.route.params.tab = 'story'
    await flushPromises()
    expect(topic().element.value).toBe('A rainy day')
  })

  it('protects the first unsent reply, including text restored after a failed send, until cleared', async () => {
    api.xiaomeiReply.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage({ AiTalkTab: false })
    const draft = wrapper.get<HTMLInputElement>('.ai-talk-type input')
    const warns = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    await draft.setValue('  \u200b')
    expect(warns()).toBe(false)
    await draft.setValue('我在学中文')
    expect(warns()).toBe(true)
    await wrapper.get('.ai-talk-type').trigger('submit')
    await flushPromises()
    expect(api.xiaomeiReply).toHaveBeenCalledOnce()
    expect(draft.element.value).toBe('我在学中文')
    expect(warns()).toBe(true)
    await draft.setValue('')
    expect(warns()).toBe(false)
  })

  it('asks before leaving in the middle of a chat with Xiaomei, from any of its tabs', async () => {
    type Guard = (to: object, from: object) => Promise<false | undefined>
    let leave: Guard = async () => undefined
    const push = vi.fn(async () => undefined)
    const guarded = {
      beforeEach: (guard: Guard) => {
        leave = guard
        return () => undefined
      },
      resolve: (path: string) => ({ fullPath: path }),
      push,
    }
    router.route = reactive({ params: { tab: 'talk' }, query: {} })
    const wrapper = mount(StudentAiHelperPage, {
      global: { stubs: TAB_STUBS, provide: { [routerKey as symbol]: guarded } },
    })
    await flushPromises()
    const here = { name: 'student-ai', fullPath: '/student/ai/talk', meta: { roles: ['STUDENT'] } }
    const practice = { name: 'student-practice', fullPath: '/student/practice' }
    expect(await leave(practice, here)).toBeUndefined()

    wrapper.getComponent({ name: 'AiTalkTab' }).vm.$emit('chatting', true)
    expect(await leave({ name: 'student-ai', fullPath: '/student/ai/quiz' }, here)).toBeUndefined()
    router.route.params.tab = 'quiz'
    await flushPromises()
    expect(await leave(practice, here)).toBe(false)
    await flushPromises()
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave your chat with Xiaomei?')

    // The learner did not ask to leave when the service went away: the question says why it is asked.
    expect(await leave({ name: 'maintenance', fullPath: '/maintenance' }, here)).toBe(false)
    await flushPromises()
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Can’t reach MandarinSpark.')
    expect(await leave(practice, here)).toBe(false)
    await flushPromises()
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep talking')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(push).toHaveBeenCalledExactlyOnceWith('/student/practice')
  })

  it('confirms a report with a toast and refreshes My reports', async () => {
    router.route = { params: { tab: 'ask' }, query: {} }
    const wrapper = await mountPage()
    api.reports.mockClear()

    wrapper.findComponent({ name: 'AiAskTab' }).vm.$emit('reported')
    await flushPromises()

    expect(api.reports).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report sent. An admin replies in My reports.')
  })

  it('retries a failed status load, and reads the status again once a request was used', async () => {
    api.status.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(aiStatus())
    const wrapper = await mountPage()

    await wrapper.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(api.status).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.data-notice').exists()).toBe(false)

    wrapper.findComponent({ name: 'AiTalkTab' }).vm.$emit('used')
    await flushPromises()
    expect(api.status).toHaveBeenCalledTimes(3)
  })

  it('confirms a report from Talk with where its answer comes, and reads My reports once on returning to Ask', async () => {
    router.route = reactive({ params: { tab: 'ask' }, query: {} })
    const wrapper = await mountPage()

    // Visit Ask first so AiMyReports is mounted and cached inside KeepAlive before leaving for Talk.
    expect(api.reports).toHaveBeenCalledExactlyOnceWith(0)
    api.reports.mockClear()

    router.route.params.tab = 'talk'
    await flushPromises()
    wrapper.findComponent({ name: 'AiTalkTab' }).vm.$emit('reported')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'Report sent. An admin replies in AI Helper › Ask SparkBot › My reports.',
    )

    router.route.params.tab = 'ask'
    await flushPromises()
    expect(api.reports).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('still shows a status refresh error notice even when a previous blocked status is displayed', async () => {
    api.status.mockResolvedValueOnce(aiStatus({ features: TEXT_OFF })).mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(true)
    wrapper.findComponent({ name: 'AiTalkTab' }).vm.$emit('used')
    await flushPromises()

    expect(wrapper.find('[data-testid="ai-blocked"]').exists()).toBe(true)
    expect(wrapper.find('.data-notice').exists()).toBe(true)
  })
})

// These scenarios use an already authorised learner. privacy.test.ts exercises the actual choice gate.
vi.mock('@/api/privacy', async (load) => ({
  ...(await load<typeof import('@/api/privacy')>()),
  permit: vi.fn(async () => true),
}))
