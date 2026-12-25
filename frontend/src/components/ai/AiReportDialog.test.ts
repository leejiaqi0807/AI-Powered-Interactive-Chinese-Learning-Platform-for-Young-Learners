import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { aiHelperApi } from '@/api/ai'
import { acceptReport, deferred, pressEscape, visibleElementRects, withSetup } from '@/test/helpers'
import { onDataChange } from '@/composables/useProgressRefresh'
import type { AiReportAttachment } from '@/types/ai'

const api = vi.hoisted(() => ({ report: vi.fn<typeof aiHelperApi.report>() }))
vi.mock('@/api/ai', () => ({ aiHelperApi: api }))

import AiReportDialog from './AiReportDialog.vue'

const answer: AiReportAttachment = {
  featureKey: 'CHAT_TUTOR',
  chatMessageId: 12,
}

function mountDialog(props: { payload: AiReportAttachment; defaultReason?: 'OTHER' | 'SCORE_SEEMS_WRONG' }) {
  return mount(AiReportDialog, {
    props: { ...props, title: 'Report this answer', attached: 'Your question and answer are attached.' },
    global: { stubs: { teleport: true } },
  })
}

function chosenReason(wrapper: ReturnType<typeof mountDialog>): string {
  return wrapper.get<HTMLSelectElement>('select').element.value
}

describe('AiReportDialog', () => {
  beforeEach(() => {
    api.report.mockReset()
    api.report.mockImplementation(acceptReport)
  })

  it('starts on the first reason of the feature when the screen names none', () => {
    expect(chosenReason(mountDialog({ payload: answer }))).toBe('INCORRECT_CONTENT')
  })

  it('preselects the reason the screen names, and sends it unless the learner changes it', async () => {
    const wrapper = mountDialog({ payload: answer, defaultReason: 'OTHER' })
    expect(chosenReason(wrapper)).toBe('OTHER')

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.report).toHaveBeenCalledWith(
      { featureKey: 'CHAT_TUTOR', chatMessageId: 12, reasonCategory: 'OTHER' },
      expect.any(String),
    )
    expect(wrapper.emitted('sent')).toHaveLength(1)
  })

  it('leads the list with a named reason the feature does not list', () => {
    const wrapper = mountDialog({ payload: answer, defaultReason: 'SCORE_SEEMS_WRONG' })

    expect(wrapper.findAll('option').map((option) => option.attributes('value'))).toEqual([
      'SCORE_SEEMS_WRONG',
      'INCORRECT_CONTENT',
      'UNCLEAR_EXPLANATION',
      'INAPPROPRIATE_CONTENT',
      'OTHER',
    ])
    expect(chosenReason(wrapper)).toBe('SCORE_SEEMS_WRONG')
  })

  it('uses the practice-check reason list leading with SCORE_SEEMS_WRONG without duplicating it', () => {
    const practicePayload: AiReportAttachment = {
      featureKey: 'PRACTICE_CHECK',
      practiceCheckId: 9,
    }
    const wrapper = mountDialog({ payload: practicePayload, defaultReason: 'SCORE_SEEMS_WRONG' })

    expect(wrapper.findAll('option').map((option) => option.attributes('value'))).toEqual([
      'SCORE_SEEMS_WRONG',
      'INCORRECT_CONTENT',
      'INAPPROPRIATE_CONTENT',
      'OTHER',
    ])
    expect(chosenReason(wrapper)).toBe('SCORE_SEEMS_WRONG')
  })
})

function delayReport() {
  const sent = deferred<void>()
  api.report.mockImplementationOnce(async (payload) => {
    await sent.promise
    return acceptReport(payload)
  })
  return sent
}

async function mountForm() {
  const wrapper = mount(AiReportDialog, {
    attachTo: document.body,
    props: {
      title: 'Report this answer',
      attached: 'The question and answer are attached.',
      payload: answer,
    },
  })
  await flushPromises()
  return wrapper
}

function inBody<T extends HTMLElement>(selector: string): T {
  const element = document.body.querySelector<T>(selector)
  if (!element) throw new Error(`no ${selector}`)
  return element
}

async function write(text: string): Promise<void> {
  const note = inBody<HTMLTextAreaElement>('textarea')
  note.value = text
  note.dispatchEvent(new Event('input'))
  await flushPromises()
}

async function submit(): Promise<void> {
  inBody<HTMLFormElement>('[data-testid="ai-report-form"]').dispatchEvent(new Event('submit', { cancelable: true }))
  await flushPromises()
}

describe('AiReportDialog submission', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(visibleElementRects())
    api.report.mockReset()
    api.report.mockImplementation(acceptReport)
  })

  it('focuses the reason select, trims the optional note and emits sent', async () => {
    const wrapper = await mountForm()

    const dialog = inBody('[data-testid="ai-report-dialog"]')
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.querySelector('h2')!.textContent).toBe('Report this answer')
    expect(dialog.textContent).toContain('An admin replies in AI Helper › Ask SparkBot › My reports.')
    const select = inBody<HTMLSelectElement>('select')
    expect(document.activeElement).toBe(select)
    expect(select.required).toBe(true)

    select.value = 'UNCLEAR_EXPLANATION'
    select.dispatchEvent(new Event('change'))
    await write('  Needs an example.  ')
    await submit()

    expect(api.report).toHaveBeenCalledExactlyOnceWith(
      { ...answer, reasonCategory: 'UNCLEAR_EXPLANATION', description: 'Needs an example.' },
      expect.any(String),
    )
    expect(wrapper.emitted('sent')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('submits an empty note cleanly', async () => {
    await mountForm()
    await submit()

    expect(api.report).toHaveBeenCalledExactlyOnceWith(
      { ...answer, reasonCategory: 'INCORRECT_CONTENT', description: undefined },
      expect.any(String),
    )
  })

  it('keeps choices and shows an alert on failure, then clears the error on retry', async () => {
    api.report.mockRejectedValueOnce({ request: {}, code: 'ERR_NETWORK' })
    const wrapper = await mountForm()
    const note = inBody<HTMLTextAreaElement>('textarea')
    await write('Wrong translation.')
    await submit()

    const error = inBody('[data-testid="ai-report-error"]')
    expect(error.textContent?.trim()).toBe('We couldn’t confirm your report. Send it again to check.')
    expect(error.getAttribute('role')).toBe('alert')
    expect(inBody('textarea')).toBe(note)
    expect(note.value).toBe('Wrong translation.')
    expect(inBody<HTMLButtonElement>('[data-testid="ai-report-send"]').disabled).toBe(false)
    expect(wrapper.emitted('sent')).toBeUndefined()

    await submit()
    expect(api.report).toHaveBeenCalledTimes(2)
    expect(api.report.mock.calls[1]).toEqual(api.report.mock.calls[0])
    expect(document.body.querySelector('[data-testid="ai-report-error"]')).toBeNull()
    expect(wrapper.emitted('sent')).toHaveLength(1)
  })

  it('says that an admin has decided on the answer already, and keeps the note that was not sent', async () => {
    const message =
      "You already reported this, and an admin has decided. Read the admin's note in AI Helper › Ask SparkBot › My reports."
    api.report.mockRejectedValueOnce({ response: { status: 400, data: { message } } })
    const wrapper = await mountForm()
    await write('The tone is wrong too.')
    await submit()

    expect(inBody('[data-testid="ai-report-error"]').textContent?.trim()).toBe(message)
    expect(inBody<HTMLTextAreaElement>('textarea').value).toBe('The tone is wrong too.')
    expect(wrapper.emitted('sent')).toBeUndefined()
  })

  it('uses a new submission when the learner edits the report after a connection failure', async () => {
    api.report.mockRejectedValueOnce({ request: {}, code: 'ERR_NETWORK' })
    await mountForm()
    await write('First note')
    await submit()
    await write('This is a different issue.')
    await submit()
    expect(api.report.mock.calls[1]![1]).not.toBe(api.report.mock.calls[0]![1])
  })

  it('closes from Cancel and Escape', async () => {
    const wrapper = await mountForm()

    inBody<HTMLButtonElement>('.overlay-footer .btn-secondary').click()
    pressEscape()
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it.each(['saved', 'lost', 'refused'])('refreshes reports after leaving during a submission (%s)', async (reply) => {
    const refresh = vi.fn()
    const sent = delayReport()
    const wrapper = await mountForm()
    await submit()
    wrapper.unmount()
    withSetup(() => onDataChange(['reports'], refresh))
    if (reply === 'saved') sent.resolve()
    else sent.reject(reply === 'lost' ? { request: {} } : { response: { status: 400 } })
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(reply === 'refused' ? 0 : 1)
    expect(wrapper.emitted('sent')).toBeUndefined()
  })

  it('cannot be closed or submitted twice while sending', async () => {
    const sent = delayReport()
    const wrapper = await mountForm()
    await submit()
    await submit()

    expect(api.report).toHaveBeenCalledOnce()
    const send = inBody<HTMLButtonElement>('[data-testid="ai-report-send"]')
    expect(send.disabled).toBe(true)
    expect(inBody<HTMLSelectElement>('select').disabled).toBe(true)
    expect(inBody<HTMLTextAreaElement>('textarea').disabled).toBe(true)
    expect(send.getAttribute('aria-busy')).toBe('true')
    pressEscape()
    expect(wrapper.emitted('close')).toBeUndefined()

    sent.resolve()
    await flushPromises()
    expect(wrapper.emitted('sent')).toHaveLength(1)
  })
})
