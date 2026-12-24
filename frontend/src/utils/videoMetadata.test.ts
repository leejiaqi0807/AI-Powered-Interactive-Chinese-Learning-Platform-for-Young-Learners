import { describe, expect, it, vi } from 'vitest'

import { probeVideoMetadata } from './videoMetadata'

function setupVideoProbe(options: { duration?: number; hasPicture?: boolean; loadThrows?: boolean } = {}) {
  const createObjectURL = vi.fn(() => 'blob:video-probe')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  const video = document.createElement('video')
  Object.defineProperties(video, {
    videoWidth: { value: options.hasPicture === false ? 0 : 320 },
    videoHeight: { value: options.hasPicture === false ? 0 : 180 },
  })
  if (options.duration !== undefined) {
    Object.defineProperty(video, 'duration', { value: options.duration, configurable: true })
  }
  vi.spyOn(video, 'load').mockImplementation(() => {
    if (options.loadThrows) throw new Error('not implemented')
  })
  vi.spyOn(document, 'createElement').mockReturnValue(video)
  return { video, createObjectURL, revokeObjectURL }
}

describe('probeVideoMetadata', () => {
  it('skips object URL creation for a probe cancelled before it starts', async () => {
    const { createObjectURL } = setupVideoProbe()
    await expect(probeVideoMetadata(new File([], 'lesson.mp4'), AbortSignal.abort())).resolves.toBeNull()
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('resolves rounded duration on loadedmetadata and revokes the Blob URL even if load() throws', async () => {
    const { video, revokeObjectURL } = setupVideoProbe({ duration: 42.6, loadThrows: true })

    const pending = probeVideoMetadata(new File(['mp4'], 'lesson.mp4', { type: 'video/mp4' }))
    video.onloadedmetadata?.(new Event('loadedmetadata'))

    await expect(pending).resolves.toEqual({ durationSeconds: 43, hasPicture: true })
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:video-probe')
  })

  it('distinguishes a playable audio stream from an unreadable file', async () => {
    const { video } = setupVideoProbe({ duration: 1.008, hasPicture: false })
    const pending = probeVideoMetadata(new File(['audio'], 'notes.webm', { type: 'video/webm' }))
    video.onloadedmetadata?.(new Event('loadedmetadata'))
    await expect(pending).resolves.toEqual({ durationSeconds: 1, hasPicture: false })
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, -0.1, 2_147_483_648])(
    'retains picture information for invalid duration %s',
    async (invalid) => {
      const { video, revokeObjectURL } = setupVideoProbe({ duration: invalid })

      const pending = probeVideoMetadata(new File(['mp4'], 'lesson.mp4'))
      video.onloadedmetadata?.(new Event('loadedmetadata'))

      await expect(pending).resolves.toEqual({ durationSeconds: null, hasPicture: true })
      expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    },
  )

  it('releases a stalled probe immediately when the lesson closes', async () => {
    vi.useFakeTimers()
    const { video, revokeObjectURL } = setupVideoProbe()
    const controller = new AbortController()
    const pending = probeVideoMetadata(new File(['mp4'], 'lesson.mp4'), controller.signal)
    controller.abort()
    await expect(pending).resolves.toBeNull()
    expect(video.onloadedmetadata).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:video-probe')
  })

  it('finds no picture in a file the browser cannot open, cancels the timeout, and revokes the Blob URL once', async () => {
    vi.useFakeTimers()
    const { video, revokeObjectURL } = setupVideoProbe()

    const pending = probeVideoMetadata(new File(['mp4'], 'lesson.mp4'))
    expect(vi.getTimerCount()).toBe(1)
    expect(video.onerror).toBeTypeOf('function')
    video.onerror!(new Event('error'))
    expect(vi.getTimerCount()).toBe(0)
    vi.runAllTimers()

    await expect(pending).resolves.toEqual({ hasPicture: false, durationSeconds: null })
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('returns null on timeout and ignores a late error callback without revoking twice', async () => {
    vi.useFakeTimers()
    const { video, revokeObjectURL } = setupVideoProbe()

    const pending = probeVideoMetadata(new File(['mp4'], 'lesson.mp4'))
    const onError = video.onerror
    expect(onError).toBeTypeOf('function')
    vi.runAllTimers()
    onError!(new Event('error'))

    await expect(pending).resolves.toBeNull()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('returns null if URL.createObjectURL throws', async () => {
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => {
        throw new Error('unsupported')
      }),
      revokeObjectURL,
    })

    await expect(probeVideoMetadata(new File(['mp4'], 'lesson.mp4'))).resolves.toBeNull()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })
})
