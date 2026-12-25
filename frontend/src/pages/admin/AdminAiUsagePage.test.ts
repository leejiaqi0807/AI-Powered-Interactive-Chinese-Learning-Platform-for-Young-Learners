import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminAiApi } from '@/api/ai'
import { i18n } from '@/plugins/i18n'
import { buttonNamed, deferred, pageOf } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { saveBlobDownload } from '@/utils/download'
import type { AdminAiUsageLogResponse, AdminAiUsageSummary } from '@/types/ai'

const api = vi.hoisted(() => ({
  usageSummary: vi.fn<typeof adminAiApi.usageSummary>(),
  usageLogs: vi.fn<typeof adminAiApi.usageLogs>(),
  exportUsageLogs: vi.fn<typeof adminAiApi.exportUsageLogs>(),
}))
const download = vi.hoisted(() => ({ saveBlobDownload: vi.fn<typeof saveBlobDownload>() }))

vi.mock('@/api/ai', () => ({ adminAiApi: api }))
vi.mock('@/utils/download', () => download)

import AdminAiUsagePage from './AdminAiUsagePage.vue'

const SUMMARY: AdminAiUsageSummary = {
  totalRequests: 1284,
  successful: 1236,
  unavailable: 31,
  failed: 17,
  byFeature: [
    { featureKey: 'CHAT_TUTOR', requests: 580 },
    { featureKey: 'QUIZ_DRAFT', requests: 76 },
    { featureKey: 'LEARNING_PLAN', requests: 42 },
  ],
}

function logRow(overrides: Partial<AdminAiUsageLogResponse> = {}): AdminAiUsageLogResponse {
  return {
    id: 1,
    userName: 'Amira Hassan',
    userRole: 'STUDENT',
    featureKey: 'CHAT_TUTOR',
    status: 'SUCCESS',
    errorSummary: null,
    createdAt: '2026-05-18T13:42:00',
    ...overrides,
  }
}

const ROWS = [
  logRow(),
  logRow({
    id: 2,
    userName: 'Olivia Tan',
    userRole: 'ADMIN',
    featureKey: 'QUIZ_DRAFT',
    status: 'FAILED',
    errorSummary: 'The provider timed out.',
  }),
  logRow({
    id: 3,
    userName: 'Daniel Tan',
    featureKey: 'STORY_GENERATOR',
    status: 'UNAVAILABLE',
    errorSummary: 'No AI provider is set up.',
  }),
]

const NO_FILTERS = { featureType: '', status: '', userRole: '' }

async function mountPage(options = {}) {
  const { wrapper } = await mountAtRoute(AdminAiUsagePage, '/admin/ai/usage', options)
  return wrapper
}

function cellsOf(row: { findAll: (selector: string) => { text: () => string }[] }): string[] {
  return row.findAll('td').map((cell) => cell.text())
}

describe('AdminAiUsagePage', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    api.usageSummary.mockResolvedValue(SUMMARY)
    api.usageLogs.mockResolvedValue(pageOf(ROWS, 0, 25))
  })

  it('shows the all-time totals with what each one means', async () => {
    const wrapper = await mountPage()

    const figures = wrapper.findAll('.admin-figure').map((figure) => figure.text())
    expect(figures).toEqual([
      expect.stringMatching(/^Requests\s*1,284\s*All time$/),
      expect.stringMatching(/^Successful\s*1,236\s*96\.3%$/),
      expect.stringMatching(/^Unavailable\s*31\s*Not sent: AI was off or not set up$/),
      expect.stringMatching(/^Failed\s*17\s*Stopped by the learner, an error, a limit or a safety check$/),
    ])
    // Each number once: the request log and the feature list do not repeat the total.
    expect(wrapper.text().match(/1,284/g)).toHaveLength(1)
  })

  it('holds the place of the totals while they load, and reads them again after a failure', async () => {
    const totals = deferred<AdminAiUsageSummary>()
    api.usageSummary.mockReturnValueOnce(totals.promise)
    const wrapper = await mountPage()

    expect(wrapper.get('.admin-ai-totals').text()).toBe('Loading AI usage…')
    expect(wrapper.findAll('.admin-figure')).toHaveLength(4)
    expect(wrapper.get('.admin-ai-usage').classes()).toContain('has-summary')

    totals.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.find('.admin-figure').exists()).toBe(false)
    expect(wrapper.get('.admin-ai-usage').classes()).not.toContain('has-summary')
    const failure = wrapper.get('.state-panel.is-error')
    expect(failure.text()).toContain('AI usage could not be loaded.')
    await failure.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.admin-figure').text()).toContain('1,284')
  })

  it('names every provider-backed feature in the filter and shows the share of each', async () => {
    const wrapper = await mountPage()

    const shares = wrapper.findAll('.admin-shares li').map((row) => row.text())
    expect(shares).toEqual([
      expect.stringMatching(/^Ask SparkBot\s*580 · 45\.2%$/),
      expect.stringMatching(/^Quiz drafts\s*76 · 5\.9%$/),
      expect.stringMatching(/^Learning plans\s*42 · 3\.3%$/),
    ])
    const features = wrapper
      .findAll('select')[0]!
      .findAll('option')
      .map((option) => option.text())
    expect(features).toEqual([
      'All features',
      'Ask SparkBot',
      'Talk with Xiaomei',
      'Quick quiz',
      'Story',
      'Pronunciation & handwriting',
      'Quiz drafts',
      'Learning plans',
    ])
  })

  it('lists the newest requests with the user, their role as a Learner or Admin, the feature and the result', async () => {
    vi.setSystemTime(new Date(2026, 5, 1))
    const wrapper = await mountPage()

    expect(api.usageLogs).toHaveBeenCalledWith(NO_FILTERS, 0, 10)
    const rows = wrapper.findAll('.admin-ai-log tbody tr')
    expect(cellsOf(rows[0]!)).toEqual(['18 May, 1:42 PM', 'Amira Hassan', 'Learner', 'Ask SparkBot', 'Successful'])
    expect(cellsOf(rows[1]!)).toEqual(['18 May, 1:42 PM', 'Olivia Tan', 'Admin', 'Quiz drafts', 'Failed'])
    expect(cellsOf(rows[2]!).slice(2)).toEqual(['Learner', 'Story', 'Unavailable'])
    // What went wrong is also expandable via keyboard/screen-reader button beside the result pill.
    expect(rows[1]!.findAll('td')[4]!.attributes('title')).toBe('The provider timed out.')
    await wrapper.get('[data-testid="admin-ai-error-toggle-2"]').trigger('click')
    expect(wrapper.get('.admin-ai-log-detail').text()).toBe('The provider timed out.')
    // Another one opens beside it: were the first to close, the button would move away from under the pointer.
    await wrapper.get('[data-testid="admin-ai-error-toggle-3"]').trigger('click')
    expect(wrapper.findAll('.admin-ai-log-detail')).toHaveLength(2)
    await wrapper.get('[data-testid="admin-ai-error-toggle-2"]').trigger('click')
    expect(wrapper.findAll('.admin-ai-log-detail')).toHaveLength(1)
    expect(wrapper.text()).toContain('For prompts and replies, the usage log records only their length.')
  })

  it('offers the roles of today’s platform and sends the one chosen, from the first page', async () => {
    api.usageLogs.mockImplementation(async (_filters: unknown, page: number) => pageOf(ROWS, page, 25))
    const wrapper = await mountPage()
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    await flushPromises()
    expect(api.usageLogs).toHaveBeenLastCalledWith(NO_FILTERS, 1, 10)

    const role = wrapper.findAll('select')[2]!
    expect(role.findAll('option').map((option) => option.text())).toEqual(['All roles', 'Learner', 'Admin'])
    await role.setValue('ADMIN')
    await flushPromises()

    expect(api.usageLogs).toHaveBeenLastCalledWith({ ...NO_FILTERS, userRole: 'ADMIN' }, 0, 10)
    expect(wrapper.text()).not.toMatch(/teacher/i)
  })

  it('sends the feature and result filters', async () => {
    const wrapper = await mountPage()

    await wrapper.findAll('select')[0]!.setValue('LEARNING_PLAN')
    await wrapper.findAll('select')[1]!.setValue('FAILED')
    await flushPromises()

    expect(api.usageLogs).toHaveBeenLastCalledWith(
      { featureType: 'LEARNING_PLAN', status: 'FAILED', userRole: '' },
      0,
      10,
    )
  })

  it('pages the log as "Page 1 of 3" and hides the bar when one page holds every request', async () => {
    const wrapper = await mountPage()
    expect(wrapper.get('nav.pagination .pagination-info').text()).toBe('Page 1 of 3')

    api.usageLogs.mockResolvedValue(pageOf(ROWS))
    await wrapper.findAll('select')[1]!.setValue('SUCCESS')
    await flushPromises()
    expect(wrapper.find('nav.pagination').exists()).toBe(false)
  })

  it('distinguishes an unfiltered empty log from filtered empty results with Clear filters', async () => {
    api.usageLogs.mockResolvedValue(pageOf([]))
    const wrapper = await mountPage({ attachTo: document.body })

    expect(wrapper.get('.state-panel.is-empty h3').text()).toBe('No requests')
    expect(wrapper.text()).toContain('AI requests appear here once learners or admins use AI features.')
    expect(wrapper.find('[data-testid="admin-ai-usage-clear"]').exists()).toBe(false)

    await wrapper.findAll('select')[1]!.setValue('FAILED')
    await flushPromises()
    expect(wrapper.text()).toContain('No AI request matches these filters.')
    await wrapper.get('[data-testid="admin-ai-usage-clear"]').trigger('click')
    await flushPromises()
    expect(api.usageLogs).toHaveBeenLastCalledWith(NO_FILTERS, 0, 10)
    expect(document.activeElement).toBe(wrapper.findAll('select')[0]!.element)
    wrapper.unmount()
  })

  it('replaces old rows with a retry when loading a new filter fails', async () => {
    const wrapper = await mountPage()
    api.usageLogs.mockRejectedValueOnce({ response: { status: 503 } })

    await wrapper.findAll('select')[2]!.setValue('ADMIN')
    await flushPromises()

    expect(wrapper.find('.admin-ai-log').exists()).toBe(false)
    const retry = wrapper.get('.state-panel.is-error button')
    api.usageLogs.mockResolvedValueOnce(pageOf([ROWS[1]!]))
    await retry.trigger('click')
    await flushPromises()

    expect(api.usageLogs).toHaveBeenLastCalledWith({ ...NO_FILTERS, userRole: 'ADMIN' }, 0, 10)
    const rows = wrapper.findAll('.admin-ai-log tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('Olivia Tan')
  })

  it('announces the CSV cap only when it omits matching rows', async () => {
    api.usageLogs.mockResolvedValueOnce(pageOf(ROWS, 0, 10001)).mockResolvedValueOnce(pageOf(ROWS, 0, 10000))
    const wrapper = await mountPage()
    const button = buttonNamed(wrapper, 'Export CSV')
    expect(wrapper.get('#' + button.attributes('aria-describedby')).text()).toContain(
      'only the latest 10,000 matching records',
    )
    await wrapper.findAll('select')[1]!.setValue('SUCCESS')
    await flushPromises()
    expect(button.attributes('aria-describedby')).toBeUndefined()
    expect(wrapper.text()).not.toContain('only the latest')
  })

  it('exports the filtered log as CSV and says the export is in the audit log', async () => {
    const file = { blob: new Blob(['id\r\n']), fileName: 'ai-usage-log.csv' }
    api.exportUsageLogs.mockResolvedValue(file)
    const wrapper = await mountPage()
    await wrapper.findAll('select')[2]!.setValue('STUDENT')
    await flushPromises()

    const exportButton = buttonNamed(wrapper, 'Export CSV')
    await exportButton.trigger('click')
    await flushPromises()

    expect(api.exportUsageLogs).toHaveBeenCalledWith({ ...NO_FILTERS, userRole: 'STUDENT' })
    expect(download.saveBlobDownload).toHaveBeenCalledWith(file, 'ai-usage-log.csv')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('CSV downloaded. The export is recorded in the audit log.')

    api.exportUsageLogs.mockRejectedValue({ response: { status: 500, data: { message: 'Export failed' } } })
    await exportButton.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Export failed')
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
  })

  it('translates the CSV failure after a language change without requesting another download', async () => {
    api.exportUsageLogs.mockRejectedValue({ response: { status: 404 } })
    const wrapper = await mountPage()
    await buttonNamed(wrapper, 'Export CSV').trigger('click')
    await flushPromises()
    const notice = wrapper.get('.data-notice[role="alert"]')
    expect(notice.text()).toContain('The CSV could not be downloaded.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(notice.text()).toContain('CSV tidak dapat dimuat turun.')
    expect(api.exportUsageLogs).toHaveBeenCalledTimes(1)
  })

  it('names roles and features in the interface language', async () => {
    const wrapper = await mountPage()
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    const roles = wrapper
      .findAll('select')[2]!
      .findAll('option')
      .map((option) => option.text())
    expect(roles).toEqual(['全部角色', '学习者', '管理员'])
    expect(cellsOf(wrapper.findAll('.admin-ai-log tbody tr')[2]!).slice(2, 4)).toEqual(['学习者', '故事'])
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.findAll('select')[2]!.findAll('option')[1]!.text()).toBe('Pelajar')
  })
})
