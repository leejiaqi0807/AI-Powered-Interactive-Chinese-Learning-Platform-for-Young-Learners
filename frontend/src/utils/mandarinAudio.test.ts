import { afterEach, expect, it, vi } from 'vitest'
import recordings from '@/config/mandarinAudio.json'
import { stubSpeech } from '@/test/fakeSpeech'
import { speakChinese, stopSpeaking } from './speech'

class Clip {
  static last: Clip
  playbackRate = 1
  onplaying?: () => void
  onended?: () => void
  onerror?: () => void
  pause = vi.fn()
  play = vi.fn().mockResolvedValue(undefined)
  readonly src: string
  constructor(src = '') {
    this.src = src
    Clip.last = this
  }
  canPlayType() {
    return 'probably'
  }
}

afterEach(() => {
  stopSpeaking()
  vi.unstubAllGlobals()
})

it('plays the packaged example at both speeds and ignores late events from a cancelled clip', () => {
  vi.stubGlobal('Audio', Clip)
  const device = stubSpeech([{ lang: 'zh-CN' }])
  const first = vi.fn(),
    next = vi.fn()
  expect(speakChinese(' 你好 ', false, first)).toBe(true)
  const clip = Clip.last
  expect(clip.src).toBe('/assets/' + recordings['你好'])
  expect(clip.playbackRate).toBe(1)
  expect(clip.play).toHaveBeenCalledOnce()
  clip.onplaying?.()
  expect(speakChinese('谢谢', true, next)).toBe(true)
  expect(clip.pause).toHaveBeenCalledOnce()
  clip.onerror?.()
  clip.onended?.()
  expect(first.mock.calls).toEqual([
    [true, 'started'],
    [false, 'cancelled'],
  ])
  expect(Clip.last.src).toBe('/assets/' + recordings['谢谢'])
  expect(Clip.last.playbackRate).toBe(0.72)
  Clip.last.onplaying?.()
  Clip.last.onended?.()
  expect(next.mock.calls).toEqual([
    [true, 'started'],
    [false, 'ended'],
  ])
  expect(device.speak).not.toHaveBeenCalled()
})

it('switches to the Mandarin voice only once after a recording fails', () => {
  vi.stubGlobal('Audio', Clip)
  const device = stubSpeech([{ lang: 'zh-CN' }])
  const state = vi.fn()
  expect(speakChinese('你好', true, state)).toBe(true)
  const clip = Clip.last
  clip.onerror?.()
  clip.onerror?.()
  expect(device.speak).toHaveBeenCalledOnce()
  expect(device.utterance()).toMatchObject({ text: '你好', lang: 'zh-CN', rate: 0.55 })
  stopSpeaking()
  expect(state.mock.calls).toEqual([[false, 'cancelled']])
})
