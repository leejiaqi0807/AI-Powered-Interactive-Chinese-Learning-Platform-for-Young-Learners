import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminAiApi } from '@/api/ai'
import { onDataChange, progressVersion, receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, canUnload, deferred, pageOf, withSetup } from '@/test/helpers'
import { mountAtRoute } from '@/test/routes'
import type { AdminAiResponseReportResponse } from '@/types/ai'
import type { PageResponse } from '@/types/api'

const api = vi.hoisted(() => ({
  reports: vi.fn<typeof adminAiApi.reports>(),
  report: vi.fn<typeof adminAiApi.report>(),
  reviewReport: vi.fn<typeof adminAiApi.reviewReport>(),
}))

vi.mock('@/api/ai', () => ({ adminAiApi: api }))

import AdminAiReportsPage from './AdminAiReportsPage.vue'

const OPEN_REPORT: AdminAiResponseReportResponse = {
  id: 7,
  studentName: 'Amira',
  studentEmail: 'amira@example.com',
  studentDeleted: false,
  featureKey: 'CHAT_TUTOR',
  reasonCategory: 'INCORRECT_CONTENT',
  description: 'The tone mark looks wrong.',
  promptSnapshot: 'How do I say thank you?',
  aiResponseSnapshot: '谢谢 (xiéxie)',
  status: 'PENDING_REVIEW',
  reviewerName: null,
  reviewerNote: null,
  reviewedAt: null,
  createdAt: '2026-10-26T12:00:00Z',
  updatedAt: '2026-10-26T12:00:00Z',
}

const BENS_REPORT: AdminAiResponseReportResponse = { ...OPEN_REPORT, id: 8, studentName: 'Ben' }

const RESOLVED_REPORT: AdminAiResponseReportResponse = {
  ...OPEN_REPORT,
  id: 5,
  reasonCategory: 'UNCLEAR_EXPLANATION',
  status: 'RESOLVED',
  reviewerName: 'Admin Lee',
  reviewerNote: 'Thanks, we fixed the explanation.',
  reviewedAt: '2026-10-27T09:00:00Z',
  updatedAt: '2026-10-27T09:00:00Z',
}

const ANONYMOUS_LEARNER = {
  studentDeleted: true,
  studentName: 'Deleted account',
  studentEmail: 'deleted-12@deleted.invalid',
  promptSnapshot: null,
  description: null,
}

const ANONYMISED_REPORT: AdminAiResponseReportResponse = {
  ...RESOLVED_REPORT,
  id: OPEN_REPORT.id,
  updatedAt: '2026-10-28T09:00:00Z',
  ...ANONYMOUS_LEARNER,
}

async function mountPage(path = '/admin/ai') {
  const { wrapper } = await mountAtRoute(AdminAiReportsPage, path)
  return wrapper
}

/** Dismiss, then Resolve. */
function decisionButtons(wrapper: VueWrapper) {
  return wrapper.findAll('.admin-ai-decision button')
}

async function resolveWith(wrapper: VueWrapper, note: string) {
  await wrapper.get('textarea').setValue(note)
  await decisionButtons(wrapper)[1]!.trigger('click')
  await flushPromises()
}

async function switchWhileResolvingReport() {
  const decision = deferred<AdminAiResponseReportResponse>()
  api.reviewReport.mockReturnValue(decision.promise)
  api.reports.mockResolvedValue(pageOf([OPEN_REPORT, BENS_REPORT]))
  const wrapper = await mountPage()
  await resolveWith(wrapper, 'Note for Amira.')
  await wrapper.get('[data-testid="admin-ai-report-8"]').trigger('click')
  return { wrapper, decision }
}

describe('AdminAiReportsPage', () => {
  beforeEach(() => {
    api.reports.mockResolvedValue(pageOf([OPEN_REPORT, RESOLVED_REPORT]))
    api.report.mockResolvedValue(RESOLVED_REPORT)
  })

  it('shows the first report with what the student asked, what the AI answered and their note', async () => {
    const wrapper = await mountPage()

    expect(api.reports).toHaveBeenCalledWith({ page: 0, size: 10 })
    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]')
    expect(detail.text()).toContain('Amira · amira@example.com')
    expect(detail.text()).toContain('How do I say thank you?')
    expect(detail.text()).toContain('谢谢 (xiéxie)')
    expect(detail.text()).toContain('The tone mark looks wrong.')
    // The note is marked required on its label; the hint says who reads it.
    expect(detail.get('.field-hint').text()).toBe('Amira sees it in My reports.')
  })

  it('localises legacy Revision hint references without rewriting a student’s note', async () => {
    const promptSnapshot = 'MISTAKE #42 · /student/practice/review'
    api.reports.mockResolvedValue(
      pageOf([{ ...OPEN_REPORT, featureKey: 'HINT', promptSnapshot, description: promptSnapshot }]),
    )
    const wrapper = await mountPage()
    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]')
    expect(detail.get('.admin-ai-said p').text()).toBe('Revision #42 · /student/practice/review')
    expect(detail.text()).toContain(promptSnapshot)
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(detail.get('.admin-ai-said p').text()).toBe('复习 #42 · /student/practice/review')
  })

  it('needs a note for the student before a decision, with an example of one (A5)', async () => {
    const wrapper = await mountPage()
    const error = () => wrapper.find('[data-testid="admin-ai-report-detail"] .field-error')
    const note = () => wrapper.get('[data-testid="admin-ai-report-detail"] textarea')
    // Untouched, the note shows no error and both decisions can be pressed.
    expect(error().exists()).toBe(false)
    expect(note().attributes('placeholder')).toBe('e.g. Thanks, we corrected the example.')
    expect(wrapper.get('.admin-ai-decision').text()).toContain(
      'Resolve: the answer was wrong and you acted on it. Dismiss: no change needed (the answer was fine or is already fixed).',
    )
    expect(decisionButtons(wrapper).map((button) => button.attributes('disabled'))).toEqual([undefined, undefined])

    await decisionButtons(wrapper)[1]!.trigger('click')

    expect(api.reviewReport).not.toHaveBeenCalled()
    expect(error().text()).toBe('Write a note to the learner before you resolve or dismiss.')
    expect(note().attributes('aria-invalid')).toBe('true')
    expect(note().attributes('aria-describedby')).toBe(`${error().attributes('id')} ${note().attributes('id')}-hint`)
    // Both decisions need the note, so both wait for it; the wording stays when the field is left again.
    expect(decisionButtons(wrapper).every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    await note().trigger('blur')
    expect(error().text()).toBe('Write a note to the learner before you resolve or dismiss.')

    await note().setValue('   ')
    expect(error().exists()).toBe(true)
    await note().setValue('It is xièxie.')
    expect(error().exists()).toBe(false)
    expect(note().attributes('aria-invalid')).toBeUndefined()
    expect(decisionButtons(wrapper).map((button) => button.attributes('disabled'))).toEqual([undefined, undefined])
  })

  it('checks the note when the field is left, before any decision is pressed', async () => {
    const wrapper = await mountPage()
    const error = () => wrapper.find('[data-testid="admin-ai-report-detail"] .field-error')

    await wrapper.get('[data-testid="admin-ai-report-detail"] textarea').trigger('blur')
    expect(error().text()).toBe('Write a note to the learner before you resolve or dismiss.')
    expect(decisionButtons(wrapper).every((button) => button.attributes('disabled') !== undefined)).toBe(true)

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(error().text()).toBe('请先给学习者写备注，再解决或驳回。')
    i18n.global.locale.value = 'en'
    await flushPromises()

    // Dismiss asks the same once the note was fixed and emptied again.
    await wrapper.get('[data-testid="admin-ai-report-detail"] textarea').setValue('Fine.')
    await wrapper.get('[data-testid="admin-ai-report-detail"] textarea').setValue('')
    expect(error().exists()).toBe(false)
    await decisionButtons(wrapper)[0]!.trigger('click')
    expect(error().text()).toBe('Write a note to the learner before you resolve or dismiss.')
    expect(api.reviewReport).not.toHaveBeenCalled()
  })

  it('restores each report draft after switching, and protects even a background draft on reload', async () => {
    api.reports.mockResolvedValue(pageOf([OPEN_REPORT, BENS_REPORT]))
    const wrapper = await mountPage()
    const input = () => wrapper.get<HTMLTextAreaElement>('textarea')
    await input().setValue('Note for Amira.')
    await wrapper.get('[data-testid="admin-ai-report-8"]').trigger('click')
    expect(input().element.value).toBe('')
    expect(canUnload()).toBe(false)
    await input().setValue('Note for Ben.')
    await wrapper.get('[data-testid="admin-ai-report-7"]').trigger('click')
    expect(input().element.value).toBe('Note for Amira.')
    await wrapper.get('[data-testid="admin-ai-report-8"]').trigger('click')
    expect(input().element.value).toBe('Note for Ben.')
  })

  it('does not carry a note error over to another report', async () => {
    api.reports.mockResolvedValue(pageOf([OPEN_REPORT, BENS_REPORT]))
    const wrapper = await mountPage()
    await decisionButtons(wrapper)[1]!.trigger('click')
    expect(wrapper.find('[data-testid="admin-ai-report-detail"] .field-error').exists()).toBe(true)

    await wrapper.get('[data-testid="admin-ai-report-8"]').trigger('click')

    expect(wrapper.find('[data-testid="admin-ai-report-detail"] .field-error').exists()).toBe(false)
    expect(decisionButtons(wrapper).map((button) => button.attributes('disabled'))).toEqual([undefined, undefined])
  })

  it('says that nobody receives the note once the learner deleted their account', async () => {
    const orphan = { ...OPEN_REPORT, ...ANONYMOUS_LEARNER }
    api.reports.mockResolvedValue(pageOf([orphan]))
    api.reviewReport.mockResolvedValue({ ...orphan, status: 'RESOLVED', reviewerNote: 'Corrected.' })
    const wrapper = await mountPage()
    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]')
    expect(detail.text()).not.toContain('deleted.invalid')
    expect(detail.text()).toContain('Removed with the account')
    expect(detail.text()).toContain('The learner deleted their account, so nobody receives this note.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.text()).toContain('已删除的账号')
    expect(wrapper.text()).not.toContain('Deleted account')
    i18n.global.locale.value = 'en'
    await flushPromises()

    await resolveWith(wrapper, 'Corrected.')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved.')
  })

  it('resolves a report with the note, reloads the list and refreshes the badges', async () => {
    const before = progressVersion.value
    api.reviewReport.mockResolvedValue({ ...OPEN_REPORT, status: 'RESOLVED' })
    const wrapper = await mountPage()

    await resolveWith(wrapper, '  You are right, it is xièxie.  ')

    expect(api.reviewReport).toHaveBeenCalledWith(7, 'RESOLVED', 'You are right, it is xièxie.', OPEN_REPORT.updatedAt)
    expect(api.reports).toHaveBeenCalledTimes(2)
    expect(progressVersion.value).toBe(before + 1)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved. Amira sees your note.')
  })

  it.each([
    ['opens the chosen page once the decision on its way is stored', true],
    ['stays with the note when the decision fails', false],
  ])('%s', async (_, stored) => {
    const answer = deferred<AdminAiResponseReportResponse>()
    api.reviewReport.mockReturnValueOnce(answer.promise)
    // The queue read after it is not waited for.
    api.reports.mockResolvedValueOnce(pageOf([OPEN_REPORT])).mockReturnValue(new Promise(() => {}))
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai')
    await resolveWith(wrapper, 'Corrected.')
    void router.push('/admin/users')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/ai')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)

    if (stored) answer.resolve({ ...OPEN_REPORT, status: 'RESOLVED', reviewerNote: 'Corrected.' })
    else answer.reject({ response: { status: 500 } })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(stored ? '/admin/users' : '/admin/ai')
    if (!stored) {
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Corrected.')
      expect(wrapper.find('.data-notice[role="alert"]').exists()).toBe(true)
    }
  })

  it.each([{ request: {}, code: 'ERR_NETWORK' }, { response: { status: 504 } }])(
    'confirms a decision after a lost response or gateway timeout by reading the saved status and note',
    async (failure) => {
      const reviewerNote = 'We checked this example.'
      api.reviewReport.mockRejectedValueOnce(failure)
      api.report.mockResolvedValueOnce({ ...OPEN_REPORT, status: 'RESOLVED', reviewerNote })
      const wrapper = await mountPage()
      await resolveWith(wrapper, reviewerNote)

      expect(api.reviewReport).toHaveBeenCalledTimes(1)
      expect(api.report).toHaveBeenCalledWith(OPEN_REPORT.id)
      expect(wrapper.find('.data-notice[role="alert"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain(reviewerNote)
      expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved. Amira sees your note.')
    },
  )

  it('keeps a confirmed decision visible and retryable without reopening the editor on a failed queue refresh', async () => {
    const saved = { ...RESOLVED_REPORT, id: OPEN_REPORT.id }
    api.reviewReport.mockResolvedValue(saved)
    const wrapper = await mountPage()
    api.reports.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(pageOf([saved, RESOLVED_REPORT]))
    await resolveWith(wrapper, saved.reviewerNote!)
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain(saved.reviewerNote)
    expect(wrapper.get('[data-testid="admin-ai-report-7"]').text()).toContain('Resolved')
    await wrapper.get('[data-testid="admin-ai-report-5"]').trigger('click')
    await wrapper.get('[data-testid="admin-ai-report-7"]').trigger('click')
    expect(decisionButtons(wrapper)).toHaveLength(0)
    await wrapper.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(api.reviewReport).toHaveBeenCalledOnce()
  })

  it('checks the visible note on submission and on a lost decision receipt', async () => {
    const wrapper = await mountPage()
    await resolveWith(wrapper, ' \u200b\u2060 ')
    expect(api.reviewReport).not.toHaveBeenCalled()
    expect(canUnload()).toBe(true)

    api.reviewReport.mockRejectedValueOnce({ request: {} })
    api.report.mockResolvedValueOnce({ ...OPEN_REPORT, status: 'RESOLVED', reviewerNote: 'Checked.\nThanks.' })
    await resolveWith(wrapper, ' Che\u200bcked.\nThanks. ')
    expect(api.reviewReport).toHaveBeenCalledExactlyOnceWith(7, 'RESOLVED', 'Checked.\nThanks.', OPEN_REPORT.updatedAt)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved. Amira sees your note.')
    expect(wrapper.find('textarea').exists()).toBe(false)
  })

  it('keeps a different saved note from confirming the submitted decision', async () => {
    api.reviewReport.mockRejectedValueOnce({ request: {}, code: 'ERR_NETWORK' })
    const saved: AdminAiResponseReportResponse = {
      ...OPEN_REPORT,
      status: 'RESOLVED',
      reviewerNote: 'A different explanation.',
    }
    api.report.mockResolvedValueOnce(saved)
    api.reports.mockResolvedValueOnce(pageOf([OPEN_REPORT])).mockResolvedValueOnce(pageOf([saved]))
    const wrapper = await mountPage()
    await resolveWith(wrapper, 'My explanation.')

    expect(api.reviewReport).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('We couldn’t confirm your decision.')
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain(saved.reviewerNote)
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('暂时无法确认处理结果。')
    expect(api.reviewReport).toHaveBeenCalledTimes(1)
  })

  it('decides with its buttons only: submitting the note form does nothing', async () => {
    const wrapper = await mountPage()
    await wrapper.get('textarea').setValue('My decision')
    const submit = new Event('submit', { bubbles: true, cancelable: true })
    wrapper.get('[data-testid="admin-ai-report-detail"] form').element.dispatchEvent(submit)

    expect(submit.defaultPrevented).toBe(true)
    expect(api.reviewReport).not.toHaveBeenCalled()
  })

  it('uses a confirmed off-page result once when another reviewer saved a different decision', async () => {
    api.reports.mockResolvedValue(pageOf([RESOLVED_REPORT]))
    api.report.mockResolvedValueOnce(OPEN_REPORT).mockResolvedValueOnce({
      ...OPEN_REPORT,
      status: 'DISMISSED',
      reviewerNote: 'Closed by another reviewer.',
    })
    api.reviewReport.mockRejectedValue({ request: {} })
    const wrapper = await mountPage('/admin/ai?report=7')
    await resolveWith(wrapper, 'My decision')
    expect(api.report.mock.calls).toEqual([[7], [7]])
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('We couldn’t confirm your decision.')
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain('Closed by another reviewer.')
    expect(wrapper.get<HTMLTextAreaElement>('textarea[readonly]').element.value).toBe('My decision')
  })

  it('still refreshes the badges when the admin leaves before the decision is saved', async () => {
    const before = progressVersion.value
    const review = deferred<AdminAiResponseReportResponse>()
    api.reviewReport.mockReturnValue(review.promise)
    const wrapper = await mountPage()
    await resolveWith(wrapper, 'Checked, thank you.')

    wrapper.unmount()
    const refresh = vi.fn()
    withSetup(() => onDataChange(['progress'], refresh))
    review.resolve({ ...OPEN_REPORT, status: 'RESOLVED' })
    await flushPromises()
    expect(progressVersion.value).toBe(before + 1)
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('keeps the version the admin started answering when a refresh replaces the learner note', async () => {
    const wrapper = await mountPage()
    const revised = { ...OPEN_REPORT, description: 'Check the second line.', updatedAt: '2026-10-26T12:00:00.000001Z' }
    const editor = wrapper.get<HTMLTextAreaElement>('textarea')
    await editor.setValue('Check the first line.')
    api.reports.mockResolvedValue(pageOf([revised]))
    receiveDataChange('progress')
    await flushPromises()
    expect(wrapper.text()).toContain(revised.description)
    api.reviewReport.mockRejectedValueOnce(
      apiStatusError(409, 'This AI report changed. Check the latest details before deciding.'),
    )
    await decisionButtons(wrapper)[0]!.trigger('click')
    await flushPromises()
    expect(api.reviewReport).toHaveBeenCalledWith(7, 'DISMISSED', editor.element.value, OPEN_REPORT.updatedAt)
    expect(editor.element.value).toBe('Check the first line.')
    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('This AI report changed.')
    api.reviewReport.mockResolvedValue({ ...revised, status: 'RESOLVED' })
    await resolveWith(wrapper, 'Corrected the second line.')
    expect(api.reviewReport).toHaveBeenLastCalledWith(7, 'RESOLVED', 'Corrected the second line.', revised.updatedAt)
  })

  it('shows the report as the server has it when another admin closed it first', async () => {
    const before = progressVersion.value
    api.reviewReport.mockRejectedValue(apiStatusError(400, 'This AI report is already closed.'))
    const closedByOther = {
      ...OPEN_REPORT,
      status: 'DISMISSED' as const,
      reviewerName: 'Admin Tan',
      reviewerNote: 'Fine.',
      reviewedAt: '2026-10-27T09:00:00Z',
    }
    api.reports
      .mockResolvedValueOnce(pageOf([OPEN_REPORT, RESOLVED_REPORT]))
      .mockResolvedValueOnce(pageOf([closedByOther, RESOLVED_REPORT]))
    const wrapper = await mountPage()
    await resolveWith(wrapper, 'It is xièxie.')

    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('This AI report is already closed.')
    expect(api.reports).toHaveBeenCalledTimes(2)
    expect(progressVersion.value).toBe(before + 1)
    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]')
    expect(detail.find('.admin-ai-decision').exists()).toBe(false)
    expect(detail.text()).toContain('Dismissed by Admin Tan')
  })

  it('forgets the note on a report that was deleted meanwhile, so leaving asks nothing', async () => {
    api.reviewReport.mockRejectedValue(apiStatusError(404, 'AI response report was not found.'))
    api.reports
      .mockResolvedValueOnce(pageOf([OPEN_REPORT, RESOLVED_REPORT]))
      .mockResolvedValueOnce(pageOf([RESOLVED_REPORT]))
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai')
    await resolveWith(wrapper, 'It is xièxie.')

    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('AI response report was not found.')
    await router.push('/admin/dashboard')
    expect(router.currentRoute.value.path).toBe('/admin/dashboard')
  })

  it('does not carry a note over to the report that opens on another page', async () => {
    api.reports.mockResolvedValueOnce(pageOf([OPEN_REPORT], 0, 11)).mockResolvedValueOnce(pageOf([BENS_REPORT], 1, 11))
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="admin-ai-report-detail"] textarea').setValue('Written for Amira.')
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    await flushPromises()

    expect(api.reports).toHaveBeenLastCalledWith({ page: 1, size: 10 })
    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]')
    expect(detail.text()).toContain('Ben')
    expect(detail.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  })

  it('keeps the page of the queue for the way back, beside the report that is open', async () => {
    const second = [RESOLVED_REPORT, { ...RESOLVED_REPORT, id: 9 }]
    api.reports.mockImplementation(async ({ page }: { page: number }) =>
      page ? pageOf(second, 1, 12) : pageOf([OPEN_REPORT], 0, 12),
    )
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai')
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ page: '2' })
    // The first row is initially a preview. Explicit selection must pin it just like a later row.
    await wrapper.get(`[data-testid="admin-ai-report-${RESOLVED_REPORT.id}"]`).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ page: '2', report: String(RESOLVED_REPORT.id) })
    await wrapper.get('[data-testid="admin-ai-report-9"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ page: '2', report: '9' })

    // "Reports" in the menu names no page.
    await router.push('/admin/ai')
    await flushPromises()
    expect(api.reports).toHaveBeenLastCalledWith({ page: 0, size: 10 })
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain('How do I say thank you?')
    wrapper.unmount()

    const back = await mountPage('/admin/ai?page=2&report=9')
    expect(api.reports).toHaveBeenLastCalledWith({ page: 1, size: 10 })
    expect(back.get('[data-testid="admin-ai-report-9"]').attributes('aria-current')).toBe('true')
    expect(api.report).not.toHaveBeenCalled()
  })

  it('keeps a page switch pending when a decision updates the old queue before the new page arrives', async () => {
    const decision = deferred<AdminAiResponseReportResponse>()
    const next = deferred<PageResponse<AdminAiResponseReportResponse>>()
    api.reports.mockResolvedValueOnce(pageOf([OPEN_REPORT], 0, 11)).mockReturnValue(next.promise)
    api.reviewReport.mockReturnValue(decision.promise)
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai?report=7')
    await resolveWith(wrapper, 'Checked.')
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    decision.resolve({ ...OPEN_REPORT, status: 'RESOLVED', reviewerNote: 'Checked.' })
    await flushPromises()
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain('Checked.')
    next.resolve(pageOf([RESOLVED_REPORT], 1, 11))
    await flushPromises()
    expect(router.currentRoute.value.query.report).toBe('5')
    expect(wrapper.get('[data-testid="admin-ai-report-5"]').attributes('aria-current')).toBe('true')
    expect(api.report).not.toHaveBeenCalled()
  })

  it('keeps a dashboard navigation when the next page of a linked report arrives', async () => {
    const response = deferred<PageResponse<AdminAiResponseReportResponse>>()
    api.reports.mockResolvedValueOnce(pageOf([OPEN_REPORT], 0, 11)).mockReturnValueOnce(response.promise)
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai?report=7')
    await wrapper.get('nav.pagination button[aria-label="Next"]').trigger('click')
    const destination = deferred<void>()
    router.beforeResolve((to) => (to.name === 'admin-dashboard' ? destination.promise : true))
    const navigation = router.push('/admin/dashboard')
    await flushPromises()
    response.resolve(pageOf([RESOLVED_REPORT], 1, 11))
    await flushPromises()
    destination.resolve()
    await navigation

    expect(router.currentRoute.value.fullPath).toBe('/admin/dashboard')
  })

  it('shows the admin note of a closed report instead of the decision form', async () => {
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="admin-ai-report-5"]').trigger('click')

    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]')
    expect(detail.find('.admin-ai-decision').exists()).toBe(false)
    expect(detail.text()).toContain('Thanks, we fixed the explanation.')
    expect(detail.text()).toContain('Admin Lee')
  })

  it('opens the report the address names', async () => {
    const wrapper = await mountPage('/admin/ai?report=5')

    expect(wrapper.get('[data-testid="admin-ai-report-5"]').attributes('aria-current')).toBe('true')
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain('Thanks, we fixed the explanation.')
  })

  it('opens a linked report outside the current page without fetching the other pages', async () => {
    api.reports.mockResolvedValue(pageOf([OPEN_REPORT], 0, 11))
    const wrapper = await mountPage('/admin/ai?report=5')

    expect(api.report).toHaveBeenCalledExactlyOnceWith(5)
    expect(api.reports).toHaveBeenCalledExactlyOnceWith({ page: 0, size: 10 })
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain('Thanks, we fixed the explanation.')
  })

  it('refreshes a linked report outside the page when a decision arrives from another tab', async () => {
    api.reports.mockResolvedValue(pageOf([RESOLVED_REPORT]))
    api.report.mockResolvedValueOnce(OPEN_REPORT).mockResolvedValueOnce({ ...RESOLVED_REPORT, id: OPEN_REPORT.id })
    const wrapper = await mountPage('/admin/ai?report=7')
    await wrapper.get('textarea').setValue('My unsent note')
    receiveDataChange('progress:reviewed')
    await flushPromises()

    expect(api.report.mock.calls).toEqual([[7], [7]])
    expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain(RESOLVED_REPORT.reviewerNote)
    expect(wrapper.get<HTMLTextAreaElement>('textarea[readonly]').element.value).toBe('My unsent note')
  })

  it('can retry an off-page refresh without losing a note or reopening the queue', async () => {
    api.reports.mockResolvedValue(pageOf([RESOLVED_REPORT]))
    api.report
      .mockResolvedValueOnce(OPEN_REPORT)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(OPEN_REPORT)
    const wrapper = await mountPage('/admin/ai?report=7')
    await wrapper.get('textarea').setValue('My note')
    receiveDataChange('progress:changed')
    await flushPromises()
    await wrapper.get('.data-notice button').trigger('click')
    await flushPromises()
    expect(api.report.mock.calls).toEqual([[7], [7], [7]])
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My note')
    expect(api.reports).toHaveBeenCalledTimes(2)
  })

  it.each(['decision', 'readback'])(
    'discards a deleted report after a 404 on %s even if the queue is offline',
    async (source) => {
      const wrapper = await mountPage()
      const removed = { response: { status: 404 } }
      api.reviewReport.mockRejectedValue(source === 'decision' ? removed : { request: {} })
      api.report.mockRejectedValue(removed)
      api.reports.mockRejectedValue(new Error('offline'))
      await resolveWith(wrapper, 'A reply to the removed report.')
      expect(wrapper.find('[data-testid="admin-ai-report-7"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain(RESOLVED_REPORT.reviewerNote)
      expect(wrapper.find('.admin-ai-decision').exists()).toBe(false)
      expect(api.reviewReport).toHaveBeenCalledOnce()
    },
  )

  it('forgets a removed linked report on a 404, even while retrying', async () => {
    api.reports.mockResolvedValue(pageOf([RESOLVED_REPORT]))
    api.report.mockResolvedValueOnce(OPEN_REPORT).mockRejectedValueOnce({ response: { status: 404 } })
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai?report=7')
    await wrapper.get('textarea').setValue('A reply to a removed report.')
    receiveDataChange('progress:removed')
    await flushPromises()
    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentEmail)
    expect(wrapper.find('[data-testid="admin-ai-report-detail"]').exists()).toBe(false)
    api.report.mockReturnValueOnce(new Promise(() => {}))
    await wrapper.get('.state-panel button').trigger('click')
    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentEmail)
    await router.push('/admin/dashboard')
    expect(router.currentRoute.value.name).toBe('admin-dashboard')
  })

  it('keeps anonymised data if a decision receipt arrives after the updated queue', async () => {
    const response = deferred<AdminAiResponseReportResponse>()
    api.reviewReport.mockReturnValue(response.promise)
    const wrapper = await mountPage('/admin/ai?report=7')
    await resolveWith(wrapper, ANONYMISED_REPORT.reviewerNote!)
    api.reports.mockResolvedValueOnce(pageOf([ANONYMISED_REPORT])).mockRejectedValue(new Error('offline'))
    receiveDataChange('progress:removed')
    await flushPromises()
    expect(wrapper.text()).toContain('Removed with the account')

    response.resolve({ ...RESOLVED_REPORT, id: OPEN_REPORT.id })
    await flushPromises()
    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentName)
    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentEmail)
    expect(wrapper.text()).toContain('Removed with the account')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved.')
  })

  it('anonymises a pending row on readback even if the queue cannot refresh', async () => {
    api.reports.mockResolvedValueOnce(pageOf([OPEN_REPORT])).mockRejectedValueOnce(new Error('offline'))
    api.reviewReport.mockRejectedValueOnce({ request: {} })
    api.report.mockResolvedValueOnce({ ...OPEN_REPORT, ...ANONYMOUS_LEARNER, updatedAt: '2026-10-27T09:00:00Z' })
    const wrapper = await mountPage()
    await resolveWith(wrapper, 'My unsent note')

    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentName)
    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentEmail)
    expect(wrapper.text()).not.toContain(OPEN_REPORT.description)
    expect(wrapper.text()).toContain('Removed with the account')
    expect(wrapper.text()).toContain('nobody receives this note')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My unsent note')
  })

  it('ignores a late pending readback after another admin closed the linked report', async () => {
    const pending = deferred<AdminAiResponseReportResponse>()
    api.reports.mockResolvedValue(pageOf([RESOLVED_REPORT]))
    api.reviewReport.mockRejectedValueOnce({ request: {} })
    api.report
      .mockResolvedValueOnce(OPEN_REPORT)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...RESOLVED_REPORT, id: OPEN_REPORT.id })
    const wrapper = await mountPage('/admin/ai?report=7')
    await resolveWith(wrapper, 'My unsent note')
    receiveDataChange('progress:reviewed')
    await flushPromises()
    expect(wrapper.text()).toContain(RESOLVED_REPORT.reviewerNote)
    pending.resolve(OPEN_REPORT)
    await flushPromises()
    expect(wrapper.find('.admin-ai-decision').exists()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('textarea[readonly]').element.value).toBe('My unsent note')
  })

  it('does not roll back a newer learner explanation on a delayed pending readback', async () => {
    const pending = deferred<AdminAiResponseReportResponse>()
    const revised = { ...OPEN_REPORT, description: 'The second line.', updatedAt: '2026-10-26T12:00:00.000001Z' }
    api.reviewReport.mockRejectedValueOnce({ request: {} })
    api.report.mockReturnValueOnce(pending.promise)
    const wrapper = await mountPage()
    await resolveWith(wrapper, 'My unsent note')
    api.reports.mockResolvedValueOnce(pageOf([revised])).mockRejectedValueOnce(new Error('offline'))
    receiveDataChange('progress:revised')
    await flushPromises()
    pending.resolve(OPEN_REPORT)
    await flushPromises()
    expect(wrapper.text()).toContain(revised.description)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My unsent note')
  })

  it.each(['external change', 'manual retry'])(
    'refreshes a linked receipt moved off the page after a failed queue read (%s)',
    async (trigger) => {
      const saved = { ...RESOLVED_REPORT, id: OPEN_REPORT.id }
      api.reviewReport.mockResolvedValue(saved)
      const wrapper = await mountPage('/admin/ai?report=7')
      api.reports.mockRejectedValueOnce(new Error('offline'))
      await resolveWith(wrapper, saved.reviewerNote!)
      expect(wrapper.text()).toContain(OPEN_REPORT.studentEmail)

      api.reports.mockResolvedValue(pageOf([{ ...BENS_REPORT, studentEmail: 'ben@example.com' }], 0, 11))
      api.report.mockResolvedValue(ANONYMISED_REPORT)
      if (trigger === 'manual retry') await wrapper.get('.data-notice button').trigger('click')
      else receiveDataChange('progress:removed')
      await flushPromises()
      expect(api.report).toHaveBeenCalledExactlyOnceWith(OPEN_REPORT.id)
      expect(wrapper.text()).not.toContain(OPEN_REPORT.studentEmail)
      expect(wrapper.text()).not.toContain(OPEN_REPORT.studentName)
      expect(wrapper.get('[data-testid="admin-ai-report-detail"]').text()).toContain(saved.reviewerNote)
    },
  )

  it('removes the learner’s name from a background decision notice when the queue is anonymised', async () => {
    const { wrapper, decision } = await switchWhileResolvingReport()
    api.reports.mockResolvedValue(pageOf([BENS_REPORT, ANONYMISED_REPORT]))
    decision.resolve({ ...OPEN_REPORT, status: 'RESOLVED', reviewerNote: 'Checked.' })
    await flushPromises()

    expect(wrapper.get('[data-testid="admin-ai-report-8"]').attributes('aria-current')).toBe('true')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved.')
    expect(wrapper.text()).not.toContain(OPEN_REPORT.studentName)
  })

  it('removes the learner’s name when a closed report is updated again after the first readback', async () => {
    const saved = { ...OPEN_REPORT, status: 'RESOLVED' as const, reviewerNote: 'Corrected.' }
    api.reviewReport.mockResolvedValue(saved)
    const wrapper = await mountPage()
    api.reports.mockResolvedValue(pageOf([{ ...saved }]))
    await resolveWith(wrapper, saved.reviewerNote)
    expect(wrapper.get('[data-testid="toast"]').text()).toContain(OPEN_REPORT.studentName)

    api.reports.mockResolvedValue(pageOf([ANONYMISED_REPORT]))
    receiveDataChange('progress:removed')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Report resolved.')
  })

  it.each(['tab refresh', 'page link'])('forgets a superseded receipt when following a %s', async (next) => {
    const saved = { ...RESOLVED_REPORT, id: OPEN_REPORT.id }
    api.reviewReport.mockResolvedValue(saved)
    const { wrapper, router } = await mountAtRoute(AdminAiReportsPage, '/admin/ai?report=7')
    api.reports.mockResolvedValue(pageOf([ANONYMISED_REPORT]))
    await resolveWith(wrapper, saved.reviewerNote!)

    const detail = wrapper.get('[data-testid="admin-ai-report-detail"]').text()
    expect(detail).toContain('Removed with the account')
    expect(detail).not.toContain(OPEN_REPORT.studentEmail)
    expect(detail).toContain(saved.reviewerNote)
    expect(wrapper.find('[data-testid="toast"]').text()).not.toContain(OPEN_REPORT.studentName)
    expect(api.report).not.toHaveBeenCalled()

    // Once the report leaves the queue, the pre-deletion receipt must stay forgotten.
    api.reports.mockResolvedValue(pageOf([RESOLVED_REPORT]))
    api.report.mockResolvedValue(ANONYMISED_REPORT)
    if (next === 'tab refresh') receiveDataChange('progress:reordered')
    else await router.push('/admin/ai?page=2&report=7')
    await flushPromises()
    const linked = wrapper.get('[data-testid="admin-ai-report-detail"]').text()
    expect(linked).not.toContain(OPEN_REPORT.studentEmail)
    expect(linked).toContain('Removed with the account')
    expect(api.report).toHaveBeenCalledExactlyOnceWith(OPEN_REPORT.id)
  })

  it('keeps an unsent note when the selected report is clicked again', async () => {
    const wrapper = await mountPage()
    await wrapper.get('textarea').setValue('Note still being written.')
    await wrapper.get('[data-testid="admin-ai-report-7"]').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Note still being written.')
  })

  it.each(['success', 'failure'])(
    'preserves a different report draft after an earlier decision %s',
    async (outcome) => {
      const { wrapper, decision } = await switchWhileResolvingReport()
      await wrapper.get('textarea').setValue('Unsent note for Ben.')

      if (outcome === 'success') decision.resolve({ ...OPEN_REPORT, status: 'RESOLVED' })
      else decision.reject(apiStatusError(400, 'The earlier decision failed'))
      await flushPromises()

      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Unsent note for Ben.')
      expect(wrapper.find('.data-notice[role="alert"]').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('The earlier decision failed')
      expect(wrapper.text()).not.toContain('We couldn’t confirm your decision.')
      expect(wrapper.get('[data-testid="admin-ai-report-8"]').attributes('aria-current')).toBe('true')
      expect(api.reviewReport).toHaveBeenCalledWith(7, 'RESOLVED', 'Note for Amira.', OPEN_REPORT.updatedAt)
    },
  )

  it('shows the decision error when switching away and back to the same report before rejection', async () => {
    const { wrapper, decision } = await switchWhileResolvingReport()
    await wrapper.get('[data-testid="admin-ai-report-7"]').trigger('click')

    decision.reject(new Error('Already closed'))
    await flushPromises()

    expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('We couldn’t confirm your decision.')
  })
})
