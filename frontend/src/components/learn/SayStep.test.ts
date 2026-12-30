import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, ref } from 'vue'

import { setAccessToken } from '@/api/http'
import { stubSpeech } from '@/test/fakeSpeech'
import { deferred } from '@/test/helpers'

/** A recorder whose state the test sets; start() and stop() are spies. */
const recorder = vi.hoisted(() => ({ current: null as null | ReturnType<typeof fakeRecorder> }))

function fakeRecorder(supported = true) {
  const status = ref<'idle' | 'requesting' | 'recording' | 'recorded' | 'denied' | 'error'>('idle')
  return {
    supported,
    status,
    elapsedSeconds: ref(0),
    previewUrl: ref<string | null>(null),
    isRecording: computed(() => status.value === 'recording'),
    isBusy: computed(() => status.value === 'recording' || status.value === 'requesting'),
    start: vi.fn(),
    stop: vi.fn(),
  }
}

vi.mock('@/composables/useAudioRecorder', async (original) => ({
  ...(await original<typeof import('@/composables/useAudioRecorder')>()),
  useAudioRecorder: () => recorder.current,
}))

import SayStep from './SayStep.vue'

/** What the browser says about the microphone: a state, one it still looks up, or null where it cannot be asked. */
function setPermission(state: PermissionState | Promise<PermissionState> | null): void {
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: state === null ? undefined : { query: async () => ({ state: await state }) },
  })
}

function mountStep(attachTo?: HTMLElement) {
  return mount(SayStep, {
    attachTo,
    props: { hanzi: '爸爸', pinyin: 'bàba', meaning: 'dad' },
    global: { stubs: { teleport: true } },
  })
}

describe('SayStep (say a phrase from the lesson)', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    recorder.current = fakeRecorder()
    setPermission(null)
  })

  it('asks in its own dialog first: Not now closes it without the microphone, Allow lets the browser ask', async () => {
    const wrapper = mountStep()
    expect(wrapper.get('.learn-question-pinyin').text()).toBe('bàba · dad')
    expect(wrapper.get('.learn-question-pinyin [lang="zh-Latn"]').text()).toBe('bàba')
    expect(wrapper.text()).toContain('Not graded. Play your recording back and compare it with the model.')

    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await flushPromises()
    const dialog = wrapper.get('[data-testid="mic-ask"]')
    expect(dialog.text()).toContain('Use your microphone?')
    expect(dialog.text()).toContain('Record yourself, then compare with the model audio.')
    expect(dialog.text()).toContain('Your browser asks next. Your recording stays on this device.')

    await wrapper.get('[data-testid="mic-not-now"]').trigger('click')
    expect(wrapper.find('[data-testid="mic-ask"]').exists()).toBe(false)
    expect(recorder.current!.start).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="mic-allow"]').trigger('click')
    expect(wrapper.find('[data-testid="mic-ask"]').exists()).toBe(false)
    expect(recorder.current!.start).toHaveBeenCalledOnce()

    // Asked once: recording again goes straight to the recorder.
    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="mic-ask"]').exists()).toBe(false)
    expect(recorder.current!.start).toHaveBeenCalledTimes(2)
  })

  it.each(['checking', 'confirming'])('drops the previous login’s microphone request while %s', async (phase) => {
    const permission = deferred<PermissionState>()
    setPermission(permission.promise)
    const wrapper = mountStep()
    await wrapper.get('[data-testid="say-record"]').trigger('click')
    if (phase === 'confirming') {
      permission.resolve('prompt')
      await flushPromises()
    }
    onTestFinished(() => setAccessToken(null))
    setAccessToken('another-account')
    if (phase === 'checking') permission.resolve('granted')
    else await wrapper.get('[data-testid="mic-allow"]').trigger('click')
    await flushPromises()
    expect(recorder.current!.start).not.toHaveBeenCalled()
  })

  it('does not ask again when the browser already allowed the microphone', async () => {
    setPermission('granted')
    const wrapper = mountStep()

    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mic-ask"]').exists()).toBe(false)
    expect(recorder.current!.start).toHaveBeenCalledOnce()
  })

  it('says how to allow a blocked microphone and that the step can still be said out loud', async () => {
    setPermission('denied')
    const wrapper = mountStep()
    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="mic-ask"]').exists()).toBe(false)

    recorder.current!.status.value = 'denied'
    await flushPromises()

    const note = wrapper.get('.learn-say-note')
    expect(note.attributes('role')).toBe('alert')
    expect(note.text()).toBe(
      'Microphone blocked. To record, allow it in your browser’s site settings. Or say it out loud and continue — this step isn’t graded.',
    )
  })

  it('while recording, offers Stop and counts the time up with the phrase to say', async () => {
    const wrapper = mountStep()
    recorder.current!.status.value = 'recording'
    recorder.current!.elapsedSeconds.value = 2
    await flushPromises()

    const stop = wrapper.get('[data-testid="say-stop"]')
    expect(stop.text()).toBe('Stop')
    const note = wrapper.get('.learn-say-note')
    expect(note.text()).toBe('Recording… 0:02 · say 爸爸 now, then click Stop. Not graded.')
    // The clock is not read out every second.
    expect(note.get('[aria-hidden="true"]').text()).toBe('0:02')

    recorder.current!.elapsedSeconds.value = 3
    await flushPromises()
    expect(note.text()).toBe('Recording… 0:03 · say 爸爸 now, then click Stop. Not graded.')
    await stop.trigger('click')
    expect(recorder.current!.stop).toHaveBeenCalledOnce()
  })

  it.each(['recording', 'requesting'] as const)(
    'stops the microphone while %s when leaving the step',
    async (phase) => {
      const wrapper = mountStep()
      recorder.current!.status.value = phase
      await flushPromises()
      await wrapper.setProps({ paused: true })
      expect(recorder.current!.stop).toHaveBeenCalledOnce()
    },
  )

  it('drops a pending permission query when the lesson is submitted, even if saving fails', async () => {
    const permission = deferred<PermissionState>()
    setPermission(permission.promise)
    const wrapper = mountStep()
    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await wrapper.setProps({ paused: true })
    await wrapper.setProps({ paused: false })
    permission.resolve('granted')
    await flushPromises()
    expect(recorder.current!.start).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="say-record"]').trigger('click')
    await flushPromises()
    expect(recorder.current!.start).toHaveBeenCalledOnce()
  })

  it('plays a finished recording back from its own button', async () => {
    const wrapper = mountStep()
    recorder.current!.status.value = 'recorded'
    recorder.current!.elapsedSeconds.value = 3
    recorder.current!.previewUrl.value = 'blob:recording'
    await flushPromises()

    expect(wrapper.get('[data-testid="say-record"]').text()).toBe('Record again')
    expect(wrapper.get('.learn-say-note').text()).toBe(
      'Recorded · 0:03. Not graded. Play it back and compare it with the model audio.',
    )
    const audio = wrapper.get('audio').element
    const play = vi
      .spyOn(audio, 'play')
      .mockRejectedValueOnce(new DOMException('Unsupported', 'NotSupportedError'))
      .mockResolvedValue()
    await wrapper.get('[data-testid="say-play"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Audio didn’t load')
    await wrapper.get('[data-testid="say-play"]').trigger('click')
    await flushPromises()
    expect(play).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await wrapper.get('audio').trigger('play')
    expect(wrapper.get('[data-testid="say-play"]').text()).toBe('Stop')
    expect(wrapper.get('[data-testid="say-play"]').attributes('aria-pressed')).toBe('true')
  })

  it('stops a preview started during the permission check before opening the microphone', async () => {
    const permission = deferred<PermissionState>()
    setPermission(permission.promise)
    const wrapper = mountStep()
    recorder.current!.previewUrl.value = 'blob:first'
    await flushPromises()
    const audio = wrapper.get('audio').element
    const play = deferred<void>()
    vi.spyOn(audio, 'play').mockReturnValue(play.promise)
    await wrapper.get('[data-testid="say-record"]').trigger('click')
    const pause = vi.spyOn(audio, 'pause').mockClear()
    await wrapper.get('[data-testid="say-play"]').trigger('click')
    await wrapper.get('audio').trigger('play')
    permission.resolve('granted')
    await flushPromises()
    expect(pause).toHaveBeenCalledBefore(recorder.current!.start)
    play.reject(new Error('stopped'))
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('ignores playback events from a replaced recording', async () => {
    const wrapper = mountStep()
    recorder.current!.previewUrl.value = 'blob:first'
    await flushPromises()
    const previous = wrapper.get('audio').element
    recorder.current!.previewUrl.value = 'blob:second'
    await flushPromises()
    const play = wrapper.get('[data-testid="say-play"]')
    previous.dispatchEvent(new Event('play'))
    await flushPromises()
    expect(play.attributes('aria-pressed')).toBe('false')
    await wrapper.get('audio').trigger('play')
    for (const event of ['pause', 'ended', 'error']) previous.dispatchEvent(new Event(event))
    await flushPromises()
    expect(play.attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('ignores a stale preview error after a successful retry', async () => {
    const wrapper = mountStep()
    recorder.current!.previewUrl.value = 'blob:first'
    await flushPromises()
    const first = deferred<void>()
    vi.spyOn(wrapper.get('audio').element, 'play').mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined)
    const play = wrapper.get('[data-testid="say-play"]')
    await play.trigger('click')
    await play.trigger('click')
    await wrapper.get('audio').trigger('play')
    first.reject(new Error('late failure'))
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(play.attributes('aria-pressed')).toBe('true')
  })

  it('keeps model speech out of an active microphone recording and restores it afterwards', async () => {
    const speech = stubSpeech([{ lang: 'zh-CN' }])
    const wrapper = mountStep()
    await wrapper.get('.learn-listen-play').trigger('click')
    expect(speech.speak).toHaveBeenCalledOnce()

    for (const phase of ['requesting', 'recording'] as const) {
      recorder.current!.status.value = phase
      await flushPromises()
      expect(wrapper.find('.learn-listen-play').exists()).toBe(false)
    }

    recorder.current!.status.value = 'recorded'
    await flushPromises()
    await wrapper.get('.learn-listen-play').trigger('click')
    expect(speech.speak).toHaveBeenCalledTimes(2)
  })

  it('without a recorder, says the phrase can be said out loud', () => {
    recorder.current = fakeRecorder(false)
    const wrapper = mountStep()

    expect(wrapper.find('[data-testid="say-record"]').exists()).toBe(false)
    expect(wrapper.get('.learn-say-note').text()).toBe(
      'This browser can’t record. Say it out loud and continue — this step isn’t graded.',
    )
  })

  it('hands focus across the Record and Stop swap', async () => {
    const wrapper = mountStep(document.body)

    wrapper.get<HTMLButtonElement>('[data-testid="say-record"]').element.focus()
    recorder.current!.status.value = 'recording'
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="say-stop"]').element)

    recorder.current!.status.value = 'recorded'
    recorder.current!.previewUrl.value = 'blob:recording'
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="say-play"]').element)
  })

  it('says so when the recording to play back cannot be loaded', async () => {
    const wrapper = mountStep()
    recorder.current!.previewUrl.value = 'blob:recording'
    await flushPromises()
    await wrapper.get('audio').trigger('error')
    expect(wrapper.get('[role="alert"]').text()).toBe('Audio didn’t load')
  })
})
