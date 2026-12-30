import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, ref } from 'vue'

import type { aiHelperApi } from '@/api/ai'
import { setAccessToken } from '@/api/http'
import { receiveDataChange } from '@/composables/dataChanges'
import { i18n } from '@/plugins/i18n'
import { FakeMediaRecorder } from '@/test/fakeMediaRecorder'
import { stubSpeech } from '@/test/fakeSpeech'
import {
  acceptReport,
  aiStatus,
  apiStatusError,
  buttonNamed,
  byTestId,
  chooseFile,
  deferred,
  fileWithSize,
  lastActionToast,
  pageOf,
} from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import type { AiHelperStatus, PracticeCheck, PracticeCheckResult } from '@/types/ai'
import type { PageResponse } from '@/types/api'
import { formatDateTime } from '@/utils/format'
import { storageKeys } from '@/utils/storage'

const api = vi.hoisted(() => ({
  practiceCheckLessons: vi.fn<typeof aiHelperApi.practiceCheckLessons>(),
  practiceChecks: vi.fn<typeof aiHelperApi.practiceChecks>(),
  checkPractice: vi.fn<typeof aiHelperApi.checkPractice>(),
  deletePracticeCheck: vi.fn<typeof aiHelperApi.deletePracticeCheck>(),
  restorePracticeCheck: vi.fn<typeof aiHelperApi.restorePracticeCheck>(),
  report: vi.fn<typeof aiHelperApi.report>(),
}))

vi.mock('@/api/ai', () => ({ aiHelperApi: api }))

import AiVoiceTab from './AiVoiceTab.vue'

const STATUS = aiStatus()

const MB = 1024 * 1024

const HANDWRITING_CHECK: PracticeCheck = {
  id: 41,
  type: 'HANDWRITING',
  targetText: '好',
  lessonTitle: 'Hello and Self-introduction',
  score: 88,
  headline: 'Neat and balanced.',
  feedback: 'The left part 女 is a little narrow.',
  tips: ['Give 女 a little more room.'],
  pronunciation: null,
  checkedAt: '2026-10-28T09:00:00Z',
  reported: false,
}

const RECORDING_CHECK: PracticeCheck = {
  id: 42,
  type: 'RECORDING',
  targetText: '谢谢',
  lessonTitle: null,
  score: 88,
  headline: 'Pronunciation check complete.',
  feedback: null,
  tips: [],
  pronunciation: { accuracy: 85, fluency: null, completeness: 100, issues: [], toneComparisons: [] },
  checkedAt: '2026-10-28T09:10:00Z',
  reported: false,
}

const scored = (check: PracticeCheck): PracticeCheckResult => ({ status: 'SUCCESS', message: null, check })
const notScored = (message: string | null = null): PracticeCheckResult => ({ status: 'FAILED', message, check: null })

async function mountVoice(status: AiHelperStatus | null = STATUS) {
  const wrapper = mount(AiVoiceTab, {
    attachTo: document.body,
    props: { blocked: null, status, aiNotice: 'AI can make mistakes.' },
    global: { stubs: { IconGlyph: true, teleport: true } },
  })
  await flushPromises()
  return wrapper
}

type Voice = Awaited<ReturnType<typeof mountVoice>>

async function chooseType(wrapper: Voice, label: string) {
  await buttonNamed(wrapper.get('.segmented'), label).trigger('click')
}

async function submitRecording(wrapper: Voice) {
  await chooseFile(wrapper.get('input[type="file"]'), new File(['voice'], 'xie.webm', { type: 'audio/webm' }))
  await wrapper.get('input.cjk-text').setValue('谢谢')
  await wrapper.get('form').trigger('submit')
}

/** A browser that can record. Without `permissions` it does not say beforehand whether it will ask. */
function stubMicrophone(getUserMedia: () => Promise<unknown>, permissions?: { query: () => Promise<unknown> }) {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia }, permissions })
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
}

async function mountWithMicrophone(status = STATUS) {
  stubMicrophone(async () => ({ getTracks: () => [] }))
  return mountVoice(status)
}

async function startRecording() {
  const wrapper = await mountWithMicrophone()
  await wrapper.get('input.cjk-text').setValue('谢谢')
  await wrapper.get('[data-testid="ai-record"]').trigger('click')
  await flushPromises()
  return wrapper
}

function stubMicrophonePrompt(permission: Promise<{ state: PermissionState }> = Promise.resolve({ state: 'prompt' })) {
  const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => {}))
  stubMicrophone(getUserMedia, { query: () => permission })
  return getUserMedia
}

/** Opens the first of the recent checks and deletes it in its drawer. */
async function deleteFirstCheck(wrapper: Voice) {
  await wrapper.get('.ai-check-item button').trigger('click')
  await buttonNamed(wrapper.get('.overlay-panel'), 'Delete').trigger('click')
  await flushPromises()
}

async function mountCachedVoice() {
  const onVoice = ref(true)
  const OtherTab = defineComponent(() => () => h('p', 'Other tab'))
  const page = mount(
    defineComponent(
      () => () =>
        h(KeepAlive, null, () =>
          onVoice.value ? h(AiVoiceTab, { blocked: null, status: STATUS, aiNotice: '' }) : h(OtherTab),
        ),
    ),
    { global: { stubs: { IconGlyph: true } } },
  )
  await flushPromises()
  return { onVoice, page }
}

describe('AiVoiceTab (pronunciation and handwriting)', () => {
  beforeEach(() => {
    api.practiceCheckLessons.mockResolvedValue([{ id: 5, title: 'Hello and Self-introduction', phrases: [] }])
    api.practiceChecks.mockResolvedValue(pageOf([HANDWRITING_CHECK]))
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = vi.fn(() => 'blob:photo')
        static override revokeObjectURL = vi.fn()
      },
    )
  })

  it('refuses a file the server would not accept before uploading anything', async () => {
    const wrapper = await mountVoice()
    await chooseType(wrapper, 'Handwriting')
    await wrapper.get('input.cjk-text').setValue('好')

    await chooseFile(wrapper.get('input[type="file"]'), new File(['gif'], 'hao.gif', { type: 'image/gif' }))

    expect(wrapper.get('.field-error').text()).toBe('Choose a JPG or PNG photo.')
    expect(wrapper.get('.file-field-name').text()).toContain('hao.gif')
    expect(wrapper.get<HTMLButtonElement>('.card-footer button').element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice).not.toHaveBeenCalled()

    await wrapper.get('.file-field-row > button').trigger('click')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
  })

  it('offers recording and handwriting and keeps lesson targets available in both modes', async () => {
    api.practiceCheckLessons.mockResolvedValue([
      { id: 5, title: 'Hello and Self-introduction', phrases: [{ chinese: '你好！' }] },
    ])
    const wrapper = await mountVoice()
    expect(
      wrapper
        .get('.segmented')
        .findAll('button')
        .map((button) => button.text()),
    ).toEqual(['Recording', 'Handwriting'])
    await wrapper.get('select').setValue('5')
    const phrase = buttonNamed(wrapper, '你好！')
    const target = wrapper.get<HTMLInputElement>('input.cjk-text')
    await target.setValue(' 你好！ ')
    expect(phrase.attributes('aria-pressed')).toBe('true')
    await target.setValue('别的词')
    expect(phrase.attributes('aria-pressed')).toBe('false')
    await phrase.trigger('click')
    expect(target.element.value).toBe('你好！')
    await chooseType(wrapper, 'Handwriting')
    expect(buttonNamed(wrapper, '你好！').exists()).toBe(true)
  })

  it('offers a recording only the phrases the pronunciation check accepts', async () => {
    const phrases = ['我叫 Amira。', '我住 302 房间。', '？！', '你好！'].map((chinese) => ({ chinese }))
    api.practiceCheckLessons.mockResolvedValue([{ id: 5, title: 'Meeting Classmates', phrases }])
    const wrapper = await mountVoice()
    const offered = () => wrapper.findAll('.filter-chip').map((chip) => chip.text())
    await wrapper.get('select').setValue('5')
    expect(offered()).toEqual(['你好！'])
    await chooseType(wrapper, 'Handwriting')
    expect(offered()).toEqual(['我叫 Amira。', '我住 302 房间。', '？！', '你好！'])
  })

  it('retries the optional lesson list and a failed history page without showing rows from the previous page', async () => {
    api.practiceCheckLessons.mockRejectedValueOnce(new Error('offline'))
    api.practiceChecks
      .mockResolvedValueOnce(pageOf([HANDWRITING_CHECK], 0, 6, 5))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(pageOf([{ ...HANDWRITING_CHECK, id: 42, targetText: '谢' }], 1, 6, 5))
    const wrapper = await mountVoice()
    const retry = wrapper.get<HTMLButtonElement>('form [role="alert"] button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.get('select').text()).toContain('Hello and Self-introduction')
    // The button went away with its error: the keyboard goes on from the list it filled.
    expect(document.activeElement).toBe(wrapper.get('select').element)

    await wrapper.get('.pagination-pages button:last-child').trigger('click')
    await flushPromises()
    expect(wrapper.find('.ai-check-item').exists()).toBe(false)
    await buttonNamed(wrapper.get('.ai-checks'), 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('.ai-check-item').text()).toContain('Handwriting · 谢')
  })

  const DROPPED = 'The lesson you chose is no longer available. You can check without it or choose another one.'
  const dropped = (wrapper: Voice) => wrapper.find('[data-testid="ai-lesson-dropped"]')
  const chosenLesson = (wrapper: Voice) => wrapper.get<HTMLSelectElement>('select').element.selectedOptions[0]?.text
  async function lessonsChangeElsewhere(titles: Record<number, string>) {
    const lessons = Object.entries(titles).map(([id, title]) => ({ id: Number(id), title, phrases: [] }))
    api.practiceCheckLessons.mockResolvedValue(lessons)
    receiveDataChange('study')
    await flushPromises()
  }

  it('follows classes joined and left in another tab, and lets go of a chosen lesson that is gone', async () => {
    const wrapper = await mountVoice()
    await wrapper.get('select').setValue('5')
    await lessonsChangeElsewhere({ 5: 'Hello and Self-introduction', 8: 'Buying Tea' })
    expect(wrapper.get('select').text()).toContain('Buying Tea')
    expect(chosenLesson(wrapper)).toBe('Hello and Self-introduction')
    expect(dropped(wrapper).exists()).toBe(false)

    await lessonsChangeElsewhere({ 8: 'Buying Tea' })
    expect(chosenLesson(wrapper)).toBe('No lesson')
    expect(dropped(wrapper).text()).toBe(DROPPED)

    await wrapper.get('select').setValue('8')
    expect(dropped(wrapper).exists()).toBe(false)
  })

  it('keeps the chosen lesson when the list cannot be read again', async () => {
    const wrapper = await mountVoice()
    await wrapper.get('select').setValue('5')
    api.practiceCheckLessons.mockRejectedValue(new Error('offline'))
    receiveDataChange('study')
    await flushPromises()
    expect(chosenLesson(wrapper)).toBe('Hello and Self-introduction')
    expect(dropped(wrapper).exists()).toBe(false)
  })

  it('checks without the lesson at the next press once the server says that it is gone', async () => {
    api.checkPractice
      .mockRejectedValueOnce(apiStatusError(404, 'Lesson was not found.'))
      .mockResolvedValueOnce(scored(RECORDING_CHECK))
    const wrapper = await mountVoice()
    await wrapper.get('select').setValue('5')
    api.practiceCheckLessons.mockResolvedValue([])
    await submitRecording(wrapper)
    await flushPromises()
    expect(chosenLesson(wrapper)).toBe('No lesson')
    expect(dropped(wrapper).text()).toBe(DROPPED)
    expect(wrapper.find('form [role="alert"]').exists()).toBe(false)
    expect(wrapper.get('select').findAll('option')).toHaveLength(1)

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.checkPractice.mock.lastCall?.[0]).toMatchObject({ lessonId: null, targetText: '谢谢' })
    expect(wrapper.find('[data-testid="ai-check-result"]').exists()).toBe(true)
  })

  it('keeps the lesson of a check whose outcome is unknown, so that the retry finds the same check', async () => {
    const answer = deferred<never>()
    api.checkPractice.mockReturnValueOnce(answer.promise)
    const wrapper = await mountVoice()
    await wrapper.get('select').setValue('5')
    await submitRecording(wrapper)
    await lessonsChangeElsewhere({ 8: 'Buying Tea' })
    expect(chosenLesson(wrapper)).toBe('Hello and Self-introduction')
    answer.reject(new Error('Response lost'))
    await flushPromises()
    expect(chosenLesson(wrapper)).toBe('Hello and Self-introduction')

    api.checkPractice.mockResolvedValueOnce({
      status: 'SUCCESS',
      message: null,
      check: { ...RECORDING_CHECK, lessonTitle: 'Hello and Self-introduction' },
    })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.checkPractice).toHaveBeenCalledTimes(2)
    expect(api.checkPractice.mock.calls[1]).toEqual(api.checkPractice.mock.calls[0])
    expect(wrapper.find('[data-testid="ai-check-result"]').exists()).toBe(true)

    // The list catches up once the check is settled.
    await buttonNamed(wrapper.get('[data-testid="ai-check-result"]'), 'Try again').trigger('click')
    expect(chosenLesson(wrapper)).toBe('No lesson')
    expect(dropped(wrapper).text()).toBe(DROPPED)
  })

  it.each(['preview', 'invalid upload', 'language', 'still scoring'])(
    'retries the same check after a lost reply (%s)',
    async (change) => {
      const wrapper = await startRecording()
      await wrapper.get('[data-testid="ai-record-stop"]').trigger('click')
      await wrapper.get('select').setValue('5')
      api.checkPractice.mockRejectedValueOnce(new Error('Response lost'))
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      await lessonsChangeElsewhere({ 8: 'Buying Tea' })
      if (change === 'preview') {
        vi.spyOn(wrapper.get('audio').element, 'play').mockResolvedValue()
        await buttonNamed(wrapper.get('.ai-recording'), 'Play').trigger('click')
      } else if (change === 'invalid upload') {
        await chooseFile(wrapper.get('input[type="file"]'), new File(['bad'], 'oops.gif', { type: 'image/gif' }))
        await wrapper.get('.file-field-row > button').trigger('click')
      } else if (change === 'language') {
        i18n.global.locale.value = 'ms'
      } else {
        api.checkPractice.mockRejectedValueOnce(
          apiStatusError(409, 'This practice check is in progress. Please try again shortly.'),
        )
        await wrapper.get('form').trigger('submit')
      }
      await flushPromises()
      api.checkPractice.mockResolvedValueOnce(
        scored({ ...RECORDING_CHECK, lessonTitle: 'Hello and Self-introduction' }),
      )
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(api.checkPractice.mock.lastCall).toEqual(api.checkPractice.mock.calls[0])
      expect(wrapper.find('[data-testid="ai-check-result"]').exists()).toBe(true)
    },
  )

  it.each(['？！', '我叫 Salma。', '我住三十２号。'])(
    'keeps a recording local for an invalid target %s',
    async (text) => {
      const wrapper = await mountVoice()
      await chooseFile(wrapper.get('input[type="file"]'), fileWithSize('say.webm', 'audio/webm', 64))
      const target = wrapper.get('input.cjk-text')
      await target.setValue(text)
      expect(target.attributes('aria-invalid')).toBe('true')
      expect(wrapper.get('.field-error').text()).toContain('Chinese characters')
      expect(wrapper.get<HTMLButtonElement>('.card-footer button').element.disabled).toBe(true)
      await wrapper.get('form').trigger('submit')
      expect(api.checkPractice).not.toHaveBeenCalled()

      api.checkPractice.mockResolvedValueOnce(scored(RECORDING_CHECK))
      await target.setValue('谢谢！')
      expect(wrapper.find('.field-error').exists()).toBe(false)
      await wrapper.get('form').trigger('submit')
      expect(api.checkPractice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ targetText: '谢谢！' }))
    },
  )

  it('does not upload a recording when the pasted target has only invisible controls', async () => {
    const wrapper = await mountVoice()
    await chooseFile(wrapper.get('input[type="file"]'), fileWithSize('say.webm', 'audio/webm', 64))

    const target = wrapper.get('input.cjk-text')
    await target.setValue('\u200b \u2060')
    expect(wrapper.get<HTMLButtonElement>('.card-footer button').element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice).not.toHaveBeenCalled()
  })

  it('ignores pasted controls when retrying the same recording and target', async () => {
    const wrapper = await mountVoice()
    api.checkPractice.mockRejectedValueOnce(new Error('Response lost'))
    await submitRecording(wrapper)
    await flushPromises()
    await wrapper.get('input.cjk-text').setValue(' 谢\u200b谢\u2060 ')
    api.checkPractice.mockResolvedValueOnce(scored(RECORDING_CHECK))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.checkPractice.mock.calls[1]).toEqual(api.checkPractice.mock.calls[0])
    expect(wrapper.get('[data-testid="ai-check-result"] h2').text()).toContain('谢谢')
  })

  it('uses the new language for a different target after losing a reply', async () => {
    api.checkPractice.mockRejectedValue(new Error('Response lost'))
    const wrapper = await mountVoice()
    await submitRecording(wrapper)
    await flushPromises()
    i18n.global.locale.value = 'ms'
    await wrapper.get('input.cjk-text').setValue('再见')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const [original] = itemAt(api.checkPractice.mock.calls, 0)
    const [changed] = itemAt(api.checkPractice.mock.calls, 1)
    expect(changed).toMatchObject({ targetText: '再见', file: original.file, languagePreference: 'ms' })
    expect(changed.operationId).not.toBe(original.operationId)
  })

  it('retries an unacknowledged score with the same ID and gives a replacement upload its own ID', async () => {
    api.checkPractice.mockRejectedValue(new Error('Response lost'))
    const wrapper = await mountVoice()
    await submitRecording(wrapper)
    await flushPromises()
    const first = api.checkPractice.mock.lastCall?.[0].operationId
    expect(first).toEqual(expect.any(String))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.checkPractice.mock.lastCall?.[0].operationId).toBe(first)
    // Another take can have exactly the same filename, byte count and media type.
    await chooseFile(wrapper.get('input[type="file"]'), new File(['other'], 'xie.webm', { type: 'audio/webm' }))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.checkPractice.mock.lastCall?.[0].operationId).not.toBe(first)
  })

  it('sends a handwriting photo with its target and lesson and shows the score', async () => {
    api.checkPractice.mockResolvedValue(scored(HANDWRITING_CHECK))
    const wrapper = await mountVoice()
    await chooseType(wrapper, 'Handwriting')

    const photo = new File(['png'], 'hao.png', { type: 'image/png' })
    await chooseFile(wrapper.get('input[type="file"]'), photo)
    await wrapper.get('input.cjk-text').setValue('好')
    await wrapper.get('select').setValue('5')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(api.checkPractice).toHaveBeenCalledWith({
      operationId: expect.any(String),
      type: 'HANDWRITING',
      file: photo,
      targetText: '好',
      lessonId: 5,
      languagePreference: 'en',
    })
    const result = wrapper.get('[data-testid="ai-check-result"]')
    expect(result.get('.ai-check-number').text()).toBe('88/ 100')
    expect(result.text()).toContain('The left part 女 is a little narrow.')
    expect(result.text()).toContain('Practice score only. AI can make mistakes.')
    // The photo it was given stays with the score (the server keeps no photo).
    expect(result.get('img.ai-check-photo').attributes('src')).toBe('blob:photo')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.emitted('used')).toHaveLength(1)
    // Its row in Recent checks is the score on screen.
    expect(wrapper.get('.ai-check-item').text()).toContain('Viewing')
    expect(wrapper.get('.ai-check-item').find('button').exists()).toBe(false)

    await buttonNamed(result, 'Try again').trigger('click')
    expect(wrapper.find('[data-testid="ai-check-result"]').exists()).toBe(false)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo')
    expect(wrapper.get<HTMLInputElement>('input.cjk-text').element.value).toBe('好')
    expect(wrapper.get('.ai-check-item button').text()).toBe('Open')
  })

  it('keeps the practice form open and explains how to retake an unreadable photo', async () => {
    api.checkPractice.mockResolvedValue(
      notScored(
        'We could not read the handwriting clearly. Retake the photo in good light with the whole character in frame.',
      ),
    )
    const wrapper = await mountVoice()
    await chooseType(wrapper, 'Handwriting')
    await wrapper.get('input.cjk-text').setValue('好')
    await chooseFile(wrapper.get('input[type="file"]'), new File(['png'], 'hao.png', { type: 'image/png' }))
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('form [role="alert"]').text()).toContain('Retake the photo in good light')
    expect(wrapper.find('[data-testid="ai-check-result"]').exists()).toBe(false)
    expect(api.practiceChecks).toHaveBeenCalledOnce()
    // The focus the disabled form dropped is back at the button, and goes on to the score once there is one.
    const retry = wrapper.get<HTMLButtonElement>('.card-footer button').element
    expect(document.activeElement).toBe(retry)
    retry.blur()
    api.checkPractice.mockResolvedValue(scored(HANDWRITING_CHECK))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="ai-check-result"] h2').element)
  })

  it('asks for the microphone in its own dialog before recording, while the browser has not been asked', async () => {
    const permission = deferred<{ state: PermissionState }>()
    const getUserMedia = stubMicrophonePrompt(permission.promise)
    const wrapper = await mountVoice()

    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    expect(getUserMedia).not.toHaveBeenCalled()
    permission.resolve({ state: 'prompt' })
    await flushPromises()
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Use your microphone?')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain(
      'Tencent Cloud for pronunciation assessment.',
    )
    expect(getUserMedia).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
  })

  it('does not record if AI requests are blocked while its microphone question is open', async () => {
    const getUserMedia = stubMicrophonePrompt()
    const wrapper = await mountVoice()
    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await wrapper.setProps({ blocked: 'limit' })
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('discards the pending recording request when the learner chooses handwriting', async () => {
    const permission = deferred<{ state: PermissionState }>()
    const getUserMedia = stubMicrophonePrompt(permission.promise)
    const wrapper = await mountVoice()

    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await chooseType(wrapper, 'Handwriting')
    permission.resolve({ state: 'prompt' })
    await flushPromises()

    expect(getUserMedia).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
  })

  it('takes its microphone question along when the learner leaves the tab, so nothing records out of sight', async () => {
    const getUserMedia = stubMicrophonePrompt()
    const { page, onVoice } = await mountCachedVoice()
    const question = () => document.body.querySelector<HTMLElement>('[data-testid="confirm-dialog"]')

    await page.get('[data-testid="ai-record"]').trigger('click')
    expect(question()).not.toBeNull()

    onVoice.value = false
    await flushPromises()
    expect(question()).toBeNull()

    onVoice.value = true
    await flushPromises()
    byTestId('confirm-dialog-confirm').click()
    expect(getUserMedia).toHaveBeenCalledOnce()
  })

  it('requires a new click if a permission check outlives the tab visit', async () => {
    const permission = deferred<{ state: PermissionState }>()
    const getUserMedia = stubMicrophonePrompt(permission.promise)
    const { page, onVoice } = await mountCachedVoice()

    await page.get('[data-testid="ai-record"]').trigger('click')
    onVoice.value = false
    await flushPromises()
    onVoice.value = true
    await flushPromises()
    permission.resolve({ state: 'granted' })
    await flushPromises()
    expect(getUserMedia).not.toHaveBeenCalled()

    await page.get('[data-testid="ai-record"]').trigger('click')
    expect(getUserMedia).toHaveBeenCalledOnce()
  })

  it('keeps pending recording and file selection with the account that opened the form', async () => {
    const permission = deferred<{ state: PermissionState }>()
    const getUserMedia = stubMicrophonePrompt(permission.promise)
    const wrapper = await mountVoice()
    await wrapper.get('input.cjk-text').setValue('谢谢')
    await chooseFile(wrapper.get('input[type="file"]'), fileWithSize('say.webm', 'audio/webm', 64))
    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    setAccessToken('another-account')
    permission.resolve({ state: 'granted' })
    await flushPromises()
    expect(getUserMedia).not.toHaveBeenCalled()
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice).not.toHaveBeenCalled()
  })

  it('takes another audio file after one that is too large, ready to be checked', async () => {
    const wrapper = await mountVoice({ ...STATUS, audioUploadMaxBytes: 10 * MB })
    await wrapper.get('input.cjk-text').setValue('谢谢')
    const submit = () => wrapper.get<HTMLButtonElement>('.card-footer button')

    await chooseFile(wrapper.get('input[type="file"]'), fileWithSize('xiexie.wav', 'audio/wav', 14 * MB))
    expect(wrapper.get('.file-field-name').text()).toBe('xiexie.wav · 14 MB')
    expect(wrapper.get('.field-error').text()).toBe('This file is 14 MB. Use a file up to 10 MB.')
    expect(submit().element.disabled).toBe(true)

    await chooseFile(wrapper.get('input[type="file"]'), fileWithSize('xiexie.mp3', 'audio/mpeg', 2 * MB))
    expect(wrapper.get('.file-field-name').text()).toBe('xiexie.mp3 · 2 MB')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(submit().element.disabled).toBe(false)

    // × puts the file away again: nothing to check.
    await wrapper.get('.file-field-row > button').trigger('click')
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
    expect(submit().element.disabled).toBe(true)
  })

  it.each([
    ['Recording', 'audioUploadMaxBytes', 'audio/webm', 'xiexie.webm', 'WEBM, WAV or MP3'],
    ['Handwriting', 'imageUploadMaxBytes', 'image/png', 'xiexie.png', 'JPG or PNG'],
  ] as const)(
    'rechecks the selected %s file against its own latest limit',
    async (label, limit, type, name, formats) => {
      const status = { ...STATUS, audioUploadMaxBytes: 20 * MB, imageUploadMaxBytes: 20 * MB }
      const wrapper = await mountVoice(status)
      await chooseType(wrapper, label)
      await wrapper.get('input.cjk-text').setValue('谢')
      const file = fileWithSize(name, type, 12 * MB)
      await chooseFile(wrapper.get('input[type="file"]'), file)
      const submit = wrapper.get<HTMLButtonElement>('.card-footer button')
      expect(submit.element.disabled).toBe(false)
      expect(wrapper.text()).toContain(`${formats} · up to 20 MB`)

      await wrapper.setProps({ status: { ...status, [limit]: MB } })
      expect(wrapper.get('.field-error').text()).toBe('This file is 12 MB. Use a file up to 1 MB.')
      expect(submit.element.disabled).toBe(true)
      await wrapper.get('form').trigger('submit')
      expect(api.checkPractice).not.toHaveBeenCalled()

      await wrapper.setProps({ status })
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(submit.element.disabled).toBe(false)

      api.checkPractice.mockResolvedValue(notScored('Upload refused.'))
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(api.checkPractice).toHaveBeenCalledWith(expect.objectContaining({ file }))
      expect(wrapper.get('form [role="alert"]').text()).toBe('Upload refused.')
    },
  )

  it('applies the audio limit to a recording made in the browser', async () => {
    const wrapper = await mountWithMicrophone({ ...STATUS, audioUploadMaxBytes: 4 })
    await wrapper.get('input.cjk-text').setValue('谢')
    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="ai-record-stop"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('form [role="alert"]').text()).toBe('This file is 5 B. Use a file up to 4 B.')
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice).not.toHaveBeenCalled()
    await wrapper.setProps({ status: { ...STATUS, audioUploadMaxBytes: 5 } })
    expect(wrapper.find('form [role="alert"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('.card-footer button').element.disabled).toBe(false)
  })

  it('says what is happening while the chosen audio file is being checked', async () => {
    api.checkPractice.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountVoice()

    await submitRecording(wrapper)

    const footer = wrapper.get('.card-footer')
    expect(footer.text()).toContain('Checking your audio file…')
    expect(footer.get('button').text()).toBe('Checking…')
  })

  it('names the audio file a score was given, which the server does not keep, also on coming back to the tab', async () => {
    api.checkPractice.mockResolvedValue(scored(RECORDING_CHECK))
    api.practiceChecks.mockResolvedValue(pageOf([RECORDING_CHECK]))
    const { page, onVoice } = await mountCachedVoice()
    const wrapper = page.getComponent(AiVoiceTab)

    await chooseFile(wrapper.get('input[type="file"]'), new File(['mp3'], 'xiexie.mp3', { type: 'audio/mpeg' }))
    await wrapper.get('input.cjk-text').setValue('谢谢')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    onVoice.value = false
    await flushPromises()
    onVoice.value = true
    await flushPromises()
    const result = wrapper.get('[data-testid="ai-check-result"]')
    const checkedAt = formatDateTime(RECORDING_CHECK.checkedAt)
    expect(result.get('h2').text().replace(/\s+/g, ' ')).toBe('Your score · Audio file · 谢谢')
    expect(result.text()).toContain(`xiexie.mp3 · checked ${checkedAt}`)
    expect(wrapper.get('.ai-check-item .row-list-meta').text()).toBe(checkedAt)
  })

  it.each(['service', 'request'])('translates the %s failure without submitting the file again', async (source) => {
    if (source === 'service') api.checkPractice.mockResolvedValue(notScored())
    else api.checkPractice.mockRejectedValue(new Error('offline'))
    const wrapper = await mountVoice()
    await submitRecording(wrapper)
    await flushPromises()
    expect(wrapper.get('form [role="alert"]').text()).toBe('We couldn’t check this. Please try again.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('form [role="alert"]').text()).toBe('Kami tidak dapat menyemak ini. Sila cuba lagi.')
    expect(api.checkPractice).toHaveBeenCalledOnce()
  })

  it('shows the server reason when the recording could not be scored', async () => {
    api.checkPractice.mockResolvedValue({
      status: 'FAILED',
      message:
        "SparkBot couldn't hear any speech in this recording. Record it again a little closer to the microphone.",
      check: null,
    })
    const wrapper = await mountVoice()

    await submitRecording(wrapper)
    await flushPromises()

    expect(wrapper.find('[data-testid="ai-check-result"]').exists()).toBe(false)
    expect(wrapper.get('.callout.is-danger').text()).toContain("SparkBot couldn't hear any speech")
  })

  it('says when the AI service cannot score recordings', async () => {
    const wrapper = await mountVoice(aiStatus({ features: { PRONUNCIATION_CHECK: false } }))

    expect(wrapper.get('.callout.is-warning').text()).toBe('Pronunciation assessment is currently unavailable.')
  })

  it('scores recordings while an admin has turned the handwriting check off, and says so for photos', async () => {
    const wrapper = await mountVoice(aiStatus({ features: { HANDWRITING_CHECK: false } }))

    expect(wrapper.find('.callout.is-warning').exists()).toBe(false)
    await chooseType(wrapper, 'Handwriting')
    expect(wrapper.get('.callout.is-warning').text()).toBe(
      'SparkBot can’t score handwriting photos with the current AI service.',
    )
  })

  it('does not claim the AI service cannot score while its status is still unknown', async () => {
    const wrapper = await mountVoice(null)

    expect(wrapper.find('.callout.is-warning').exists()).toBe(false)
    // Nothing can be sent before the status says what SparkBot can check.
    await submitRecording(wrapper)
    expect(wrapper.get<HTMLButtonElement>('.card-footer button').element.disabled).toBe(true)
    expect(api.checkPractice).not.toHaveBeenCalled()
  })

  it('offers the audio file, not typing, when the microphone is refused', async () => {
    stubMicrophone(() => Promise.reject(new DOMException('denied', 'NotAllowedError')))
    const wrapper = await mountVoice()

    await buttonNamed(wrapper, 'Start recording').trigger('click')
    await flushPromises()

    expect(wrapper.get('.ai-recorder .field-hint').text()).toBe(
      'Microphone blocked. Allow access in your browser’s site settings and try again, or upload an audio file.',
    )
    expect(wrapper.find('input[type="file"]').exists()).toBe(true)
  })

  it('can still check the selected audio file when the microphone is refused', async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
      .mockResolvedValue({ getTracks: () => [] })
    stubMicrophone(getUserMedia)
    const wrapper = await mountVoice()
    const file = new File(['voice'], 'original.webm', { type: 'audio/webm' })
    await wrapper.get('input.cjk-text').setValue('你好')
    await chooseFile(wrapper.get('input[type="file"]'), file)
    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-recorder-status"]').text()).toContain('Microphone blocked')
    expect(wrapper.get('.file-field-name').text()).toContain('original.webm')
    api.checkPractice.mockResolvedValue(notScored())
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice).toHaveBeenCalledWith(expect.objectContaining({ file }))
    await flushPromises()
    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="ai-record-stop"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.file-field-name').text()).toBe('No file chosen')
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice.mock.lastCall?.[0].file.name).toMatch(/^pronunciation-.*\.webm$/)
  })

  it('shows Stop and the clock with what to say while recording, then the recording to check', async () => {
    vi.useFakeTimers()
    const wrapper = await startRecording()
    await vi.advanceTimersByTimeAsync(3000)

    expect(wrapper.get('[data-testid="ai-record-stop"]').text()).toBe('Stop')
    expect(wrapper.get('[data-testid="ai-recorder-status"]').text()).toBe(
      'Recording… 0:03 / 1:00 · say 谢谢 now. The recording stays on this device until you check it.',
    )
    // The clock is not read out every second.
    expect(wrapper.get('[data-testid="ai-recorder-status"] [aria-hidden="true"]').text()).toBe('0:03 / 1:00')

    await wrapper.get('[data-testid="ai-record-stop"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.ai-recording').text()).toContain('Your recording')
    expect(wrapper.get<HTMLButtonElement>('.card-footer button').element.disabled).toBe(false)
  })

  it('keeps a recording through a failed preview and an unusable file, until it is removed', async () => {
    const wrapper = await startRecording()
    await wrapper.get('[data-testid="ai-record-stop"]').trigger('click')
    const submit = () => wrapper.get<HTMLButtonElement>('.card-footer button')

    vi.spyOn(wrapper.get('audio').element, 'play').mockRejectedValue(
      new DOMException('Unsupported', 'NotSupportedError'),
    )
    await buttonNamed(wrapper.get('.ai-recording'), 'Play').trigger('click')
    await flushPromises()
    expect(wrapper.get('form [role="alert"]').text()).toBe('This recording could not be played.')
    expect(submit().element.disabled).toBe(false)

    await chooseFile(wrapper.get('input[type="file"]'), new File(['gif'], 'wrong.gif', { type: 'image/gif' }))
    expect(wrapper.get('.field-error').text()).toBe('Choose a WEBM, WAV or MP3 audio file.')
    expect(submit().element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(api.checkPractice).not.toHaveBeenCalled()

    await wrapper.get('.file-field-row > button').trigger('click')
    expect(submit().element.disabled).toBe(false)
    await buttonNamed(wrapper.get('.ai-recording'), 'Remove').trigger('click')
    expect(wrapper.find('.ai-recording').exists()).toBe(false)
    expect(submit().element.disabled).toBe(true)
  })

  it('keeps a submission refusal when an interrupted preview rejects later', async () => {
    const wrapper = await startRecording()
    await wrapper.get('[data-testid="ai-record-stop"]').trigger('click')
    await flushPromises()
    await wrapper.get('audio').trigger('play')
    await wrapper.get('audio').trigger('error')
    expect(wrapper.get('form [role="alert"]').text()).toBe('This recording could not be played.')
    const playing = deferred<void>()
    vi.spyOn(wrapper.get('audio').element, 'play').mockReturnValueOnce(playing.promise)
    await buttonNamed(wrapper.get('.ai-recording'), 'Play').trigger('click')
    api.checkPractice.mockResolvedValue(notScored('Please speak more clearly.'))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const alert = wrapper.get('form [role="alert"]')
    expect(alert.text()).toBe('Please speak more clearly.')
    playing.reject(new Error('late failure'))
    await wrapper.get('audio').trigger('error')
    await flushPromises()
    expect(alert.text()).toBe('Please speak more clearly.')
  })

  it('refreshes a list opened before scoring finishes in a previous visit', async () => {
    const pending = deferred<PracticeCheckResult>()
    api.checkPractice.mockReturnValueOnce(pending.promise)
    api.practiceChecks.mockResolvedValue(pageOf([]))
    const previous = await mountVoice()
    await submitRecording(previous)
    previous.unmount()
    const current = await mountVoice()
    api.practiceChecks.mockResolvedValue(pageOf([RECORDING_CHECK]))
    pending.resolve(scored(RECORDING_CHECK))
    await flushPromises()
    expect(current.get('.ai-check-item').text()).toContain('Recording · 谢谢')
    expect(api.practiceChecks).toHaveBeenCalledTimes(3)
    expect(current.find('[data-testid="ai-check-result"]').exists()).toBe(false)
  })

  it('defers a history refresh until the current drawer closes', async () => {
    const wrapper = await mountVoice()
    await wrapper.get('.ai-check-item button').trigger('click')
    api.practiceChecks.mockResolvedValue(pageOf([]))
    receiveDataChange('checks:1')
    await flushPromises()
    expect(api.practiceChecks).toHaveBeenCalledOnce()
    await buttonNamed(wrapper.get('.overlay-panel'), 'Close').trigger('click')
    await flushPromises()
    expect(wrapper.find('.ai-check-item').exists()).toBe(false)
    expect(api.practiceChecks).toHaveBeenCalledTimes(2)
  })

  it('deletes a check from its drawer at once, with Undo in the toast that brings it back', async () => {
    api.deletePracticeCheck.mockResolvedValue(null)
    api.restorePracticeCheck.mockResolvedValue(HANDWRITING_CHECK)
    const wrapper = await mountVoice()

    const open = wrapper.get('.ai-check-item button')
    expect(open.text()).toBe('Open')
    expect(open.attributes('aria-label')).toBe('Open Handwriting · 好')
    await open.trigger('click')
    expect(wrapper.find('.overlay-panel--drawer').exists()).toBe(true)
    api.practiceChecks.mockResolvedValueOnce(pageOf([]))
    await buttonNamed(wrapper.get('.overlay-panel'), 'Delete').trigger('click')
    await flushPromises()

    // No question first: the check is gone, from the drawer and from Recent checks.
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(api.deletePracticeCheck).toHaveBeenCalledWith(41)
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^checks:/)
    localStorage.removeItem(storageKeys.changeMarker)
    expect(wrapper.find('.overlay-panel--drawer').exists()).toBe(false)
    expect(wrapper.find('.ai-check-item').exists()).toBe(false)
    const [message, undo] = lastActionToast(wrapper)
    expect(message).toBe('Check deleted.')
    expect(undo.label).toBe('Undo')

    undo.run()
    await flushPromises()
    expect(api.restorePracticeCheck).toHaveBeenCalledWith(41)
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^checks:/)
    expect(api.practiceChecks).toHaveBeenCalledTimes(3)
    expect(wrapper.get('.ai-check-item').text()).toContain('Handwriting · 好')
  })

  it('goes on with the focus at the next check after deleting one, and at the heading after the last', async () => {
    api.deletePracticeCheck.mockResolvedValue(null)
    const checks = [41, 42, 43].map((id) => ({ ...HANDWRITING_CHECK, id, targetText: '好'.repeat(id - 40) }))
    let left = checks
    api.practiceChecks.mockImplementation(async () => pageOf(left))
    const wrapper = await mountVoice()
    const deleteCheck = async (label: string) => {
      await wrapper.get(`button[aria-label="${label}"]`).trigger('click')
      const id = left.find(({ targetText }) => label.endsWith(' ' + targetText))!.id
      left = left.filter((check) => check.id !== id)
      await buttonNamed(wrapper.get('.overlay-panel'), 'Delete').trigger('click')
      await flushPromises()
      return document.activeElement
    }

    expect((await deleteCheck('Open Handwriting · 好好'))!.getAttribute('aria-label')).toBe('Open Handwriting · 好好好')
    expect((await deleteCheck('Open Handwriting · 好好好'))!.getAttribute('aria-label')).toBe('Open Handwriting · 好')
    expect((await deleteCheck('Open Handwriting · 好'))!.textContent).toBe('Recent checks')
  })

  it('skips the row without an Open button when moving focus after a deletion', async () => {
    const rows = ['好', '你', '我', '他'].map((targetText, index) => ({
      ...HANDWRITING_CHECK,
      id: 41 + index,
      targetText,
    }))
    api.practiceChecks.mockResolvedValue(pageOf(rows))
    api.checkPractice.mockResolvedValue(scored(HANDWRITING_CHECK))
    api.deletePracticeCheck.mockResolvedValue(null)
    const wrapper = await mountVoice()
    await chooseType(wrapper, 'Handwriting')
    await wrapper.get('input.cjk-text').setValue('好')
    await chooseFile(wrapper.get('input[type="file"]'), new File(['png'], 'hao.png', { type: 'image/png' }))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    api.practiceChecks.mockResolvedValue(pageOf(rows.filter(({ id }) => id !== 42)))
    await deleteFirstCheck(wrapper)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open Handwriting · 我')
  })

  it('keeps a check after a definite rejection and shows the reason in the drawer', async () => {
    api.deletePracticeCheck.mockRejectedValue({ response: { status: 400 } })
    const wrapper = await mountVoice()
    await deleteFirstCheck(wrapper)

    expect(wrapper.find('.overlay-panel--drawer').exists()).toBe(true)
    expect(wrapper.get('.overlay-panel [role="alert"]').text()).toBe(
      'The check could not be deleted. Please try again.',
    )
    expect(wrapper.emitted('toast')).toBeUndefined()
  })

  it.each([false, true])('keeps Undo available after an unconfirmed deletion, committed=%s', async (committed) => {
    const wrapper = await mountVoice()
    api.deletePracticeCheck.mockRejectedValueOnce({ request: {} })
    api.practiceChecks.mockResolvedValueOnce(pageOf(committed ? [] : [HANDWRITING_CHECK]))
    await deleteFirstCheck(wrapper)

    expect(wrapper.find('.overlay-panel--drawer').exists()).toBe(false)
    expect(wrapper.find('.ai-check-item').exists()).toBe(!committed)
    const [message, undo] = lastActionToast(wrapper)
    expect(message).toEqual({ text: expect.stringContaining('couldn’t confirm'), tone: 'info' })
    expect(undo.label).toBe('Undo')
    undo.run()
    await flushPromises()
    expect(api.restorePracticeCheck).toHaveBeenCalledWith(41)
    expect(api.deletePracticeCheck).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.ai-check-item').text()).toContain('Handwriting')
  })

  it.each([false, true])(
    'reloads after an unconfirmed Undo and offers a retry if the entry is still missing, restored=%s',
    async (restored) => {
      const wrapper = await mountVoice()
      api.practiceChecks.mockResolvedValueOnce(pageOf([]))
      await deleteFirstCheck(wrapper)

      api.restorePracticeCheck.mockRejectedValueOnce({ request: {} })
      api.practiceChecks.mockResolvedValueOnce(pageOf(restored ? [HANDWRITING_CHECK] : []))
      lastActionToast(wrapper)[1].run()
      await flushPromises()
      expect(wrapper.find('.ai-check-item').exists()).toBe(restored)
      expect(wrapper.emitted('toast')).toHaveLength(restored ? 1 : 2)
      if (!restored) {
        const [message, retry] = lastActionToast(wrapper)
        expect(message).toEqual({ text: expect.stringContaining('couldn’t confirm'), tone: 'info' })
        expect(retry.label).toBe('Try again')
        retry.run()
        await flushPromises()
        expect(wrapper.get('.ai-check-item').text()).toContain('Handwriting')
      }
      expect(api.deletePracticeCheck).toHaveBeenCalledTimes(1)
    },
  )

  it('says the recording stopped at its limit, so a cut reading is noticed before it is checked', async () => {
    vi.useFakeTimers()
    const wrapper = await mountWithMicrophone()
    const status = () => wrapper.get('[data-testid="ai-recorder-status"]').text()
    expect(status()).toBe('Up to 1 minute. The recording stays on this device until you check it.')
    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(61_000)
    expect(wrapper.find('[data-testid="ai-record"]').exists()).toBe(true)
    expect(status()).toBe(
      'The recording stopped at 1 minute, the longest it can be. Play it to check that nothing is missing.',
    )
  })

  it('takes a check that was deleted in another tab off the list', async () => {
    api.deletePracticeCheck.mockRejectedValueOnce({ response: { status: 404 } })
    const wrapper = await mountVoice()
    api.practiceChecks.mockResolvedValueOnce(pageOf([]))
    await deleteFirstCheck(wrapper)
    expect(wrapper.find('.overlay-panel--drawer').exists()).toBe(false)
    expect(wrapper.find('.ai-check-item').exists()).toBe(false)
    expect(wrapper.emitted('toast')?.at(-1)).toEqual(['Check deleted.', undefined])
  })

  it('keeps the checks and their pager on screen while another page loads', async () => {
    const nextPage = deferred<PageResponse<PracticeCheck>>()
    api.practiceChecks.mockResolvedValueOnce(pageOf([HANDWRITING_CHECK], 0, 6, 5)).mockReturnValueOnce(nextPage.promise)
    const wrapper = await mountVoice()
    const shown = () => wrapper.findAll('.ai-check-item [lang="zh-CN"]').map((target) => target.text())
    await wrapper.get('.pagination-pages button:last-child').trigger('click')
    expect(shown()).toEqual([HANDWRITING_CHECK.targetText])
    expect(wrapper.find('.pagination-pages').exists()).toBe(true)

    nextPage.resolve(pageOf([RECORDING_CHECK], 1, 6, 5))
    await flushPromises()
    expect(shown()).toEqual([RECORDING_CHECK.targetText])
  })

  it.each([false, true])(
    'goes back one page after deleting the last check on page 3 (Previous pending=%s)',
    async (pending) => {
      api.deletePracticeCheck.mockResolvedValue(null)
      let deleted = false
      api.practiceChecks.mockImplementation(async (page: number) => {
        const rows = page === 2 ? [HANDWRITING_CHECK] : [RECORDING_CHECK]
        return pageOf(deleted && page === 2 ? [] : rows, page, deleted ? 10 : 11, 5)
      })
      const wrapper = await mountVoice()

      await wrapper.get('.pagination-pages button:last-child').trigger('click')
      await flushPromises()
      await wrapper.get('.pagination-pages button:last-child').trigger('click')
      await flushPromises()
      expect(api.practiceChecks).toHaveBeenLastCalledWith(2, 5)
      const earlier = deferred<PageResponse<PracticeCheck>>()
      if (pending) {
        api.practiceChecks.mockReturnValueOnce(earlier.promise)
        await wrapper.get('.pagination-pages button:first-child').trigger('click')
        expect(api.practiceChecks).toHaveBeenLastCalledWith(1, 5)
      }
      api.practiceChecks.mockClear()

      deleted = true
      await deleteFirstCheck(wrapper)

      expect(api.practiceChecks.mock.calls).toEqual([[1, 5]])
      if (pending) {
        earlier.resolve(pageOf([HANDWRITING_CHECK], 1, 11, 5))
        await flushPromises()
      }
      expect(wrapper.get('.ai-check-item').text()).toContain('Recording')
    },
  )

  it('explains a saved recording score and names a measurement the assessment did not return', async () => {
    api.practiceChecks.mockResolvedValue(pageOf([RECORDING_CHECK]))
    const speech = stubSpeech([{ lang: 'zh-CN' }])
    const wrapper = await mountVoice()
    await wrapper.get('.ai-check-item button').trigger('click')
    const detail = wrapper.get('.ai-check-score')

    expect(detail.findAll('.ai-subscores dt').map((label) => label.text())).toEqual([
      'Accuracy',
      'Fluency',
      'Completeness',
    ])
    expect(detail.findAll('.ai-subscores dd').map((value) => value.text())).toEqual([
      '85 / 100',
      'Not measured',
      '100 / 100',
    ])
    expect(detail.text()).toContain('Tencent Cloud checks your audio against the target text.')
    expect(detail.find('.ai-tone-diagram').exists()).toBe(false)
    await detail.get('button').trigger('click')
    expect(speech.utterance().text).toBe(RECORDING_CHECK.targetText)
    await wrapper.get('.overlay-footer button.btn-secondary').trigger('click')
    expect(wrapper.find('.ai-check-score').exists()).toBe(false)
    expect(wrapper.findAll('.ai-check-item')).toHaveLength(1)
  })

  it('shows no recording measurements for a handwriting check', async () => {
    const wrapper = await mountVoice()
    await wrapper.get('.ai-check-item button').trigger('click')
    const detail = wrapper.get('.ai-check-score')

    expect(detail.find('.ai-subscores').exists()).toBe(false)
    expect(detail.text()).not.toContain('Tencent Cloud')
  })

  it('compares both matching and different tones on a newly submitted recording', async () => {
    api.checkPractice.mockResolvedValue({
      status: 'SUCCESS',
      message: null,
      check: {
        ...RECORDING_CHECK,
        pronunciation: {
          accuracy: 85,
          fluency: 76,
          completeness: 100,
          issues: [{ text: '谢', kind: 'TONE_MISMATCH', expectedTone: 4, detectedTone: 2 }],
          toneComparisons: [
            { text: '谢', expectedTone: 4, detectedTone: 2 },
            { text: '谢', expectedTone: 4, detectedTone: 4 },
          ],
        },
      },
    })
    const wrapper = await mountVoice()
    await submitRecording(wrapper)
    await flushPromises()

    const result = wrapper.get('[data-testid="ai-check-result"]')
    expect(result.text()).toContain('Tencent Cloud checks your audio')
    expect(result.get('.ai-subscores').text()).toContain('Accuracy85 / 100')
    expect(result.get('.ai-subscores').text()).toContain('Completeness100 / 100')
    expect(result.get('.ai-tips').text()).toContain('谢 · Aim for tone 4. This sounded like tone 2.')
    const cards = result.findAll('.ai-tone-card')
    expect(cards.map((card) => card.get('.ai-tone-label').text())).toEqual(['tone 4 → tone 2', 'tone 4 → tone 4'])
    expect(cards.map((card) => card.classes('is-different'))).toEqual([true, false])
    // Target + detected tone curves are plotted for each syllable without coupling to raw SVG coordinates.
    for (const card of cards) expect(card.findAll('svg path')).toHaveLength(2)
  })

  it('reports a new score from its card and marks it reported', async () => {
    api.checkPractice.mockResolvedValue(scored(RECORDING_CHECK))
    api.report.mockImplementation(acceptReport)
    const wrapper = await mountVoice()
    await submitRecording(wrapper)
    await flushPromises()

    const result = wrapper.get('[data-testid="ai-check-result"]')
    await result.get('.form-actions button.btn-secondary').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({ featureKey: 'PRACTICE_CHECK', practiceCheckId: RECORDING_CHECK.id }),
      expect.any(String),
    )
    expect(result.get('.ai-reported').text()).toContain('Reported')
  })

  it('reports a practice check from the check drawer and marks it reported', async () => {
    api.report.mockImplementation(acceptReport)
    const wrapper = await mountVoice()

    await wrapper.get('.ai-checks button').trigger('click')
    await wrapper.get('.ai-check-report').trigger('click')
    await wrapper.get('[data-testid="ai-report-form"]').trigger('submit')
    await flushPromises()

    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({
        featureKey: 'PRACTICE_CHECK',
        practiceCheckId: HANDWRITING_CHECK.id,
      }),
      expect.any(String),
    )
    expect(wrapper.emitted('reported')).toHaveLength(1)
    expect(wrapper.get('.ai-reported').text()).toContain('Reported')
  })

  it('says that a recent check was reported on an earlier visit instead of offering it again', async () => {
    api.practiceChecks.mockResolvedValue(pageOf([{ ...HANDWRITING_CHECK, reported: true }]))
    const wrapper = await mountVoice()
    await wrapper.get('.ai-checks button').trigger('click')
    expect(wrapper.get('.ai-check-detail .ai-reported').text()).toContain('Reported')
    expect(wrapper.find('.ai-check-report').exists()).toBe(false)
  })

  it('cancels a pending microphone permission check when the form is submitted', async () => {
    const permission = deferred<{ state: PermissionState }>()
    const getUserMedia = stubMicrophonePrompt(permission.promise)
    api.checkPractice.mockResolvedValue(scored(RECORDING_CHECK))
    const wrapper = await mountVoice()

    await wrapper.get('input.cjk-text').setValue('谢谢')
    await chooseFile(wrapper.get('input[type="file"]'), fileWithSize('say.webm', 'audio/webm', 64))
    await flushPromises()

    await wrapper.get('[data-testid="ai-record"]').trigger('click')
    await wrapper.get('.ai-check-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="ai-check-result"]').text()).toContain('Pronunciation assessment')

    permission.resolve({ state: 'prompt' })
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(getUserMedia).not.toHaveBeenCalled()
  })
})

// These scenarios use an already authorised learner. privacy.test.ts exercises the actual choice gate.
vi.mock('@/api/privacy', async (load) => ({
  ...(await load<typeof import('@/api/privacy')>()),
  permit: vi.fn(async () => true),
}))
