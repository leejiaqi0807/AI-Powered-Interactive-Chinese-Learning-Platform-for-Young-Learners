import { describe, expect, it, vi } from 'vitest'

import { playYoutube, youtubeVideoId } from './youtube'

const id = 'N443C6HwE7g'
const watch = `https://www.youtube.com/watch?v=${id}`

describe('embedded lesson videos', () => {
  it('extracts only video ids from supported HTTPS links', () => {
    for (const url of [watch, `https://youtu.be/${id}?t=20`, `https://www.youtube-nocookie.com/embed/${id}`]) {
      expect(youtubeVideoId(url)).toBe(id)
    }
    for (const url of [
      null,
      'https://www.youtube.com/results?search_query=hello',
      'https://youtu.be/short',
      `https://youtube.com.example.org/watch?v=${id}`,
      `https://youtube.com@other.test/watch?v=${id}`,
      `http://youtube.com/watch?v=${id}`,
      watch + '%2Fextra',
      'javascript:alert(1)',
    ]) {
      expect(youtubeVideoId(url)).toBeNull()
    }
  })

  it('reports only the assigned video ending, and ignores late events after closing', async () => {
    const destroy = vi.fn()
    const playVideo = vi.fn()
    const ready = vi.fn()
    const ended = vi.fn()
    const failed = vi.fn()
    const target = { getVideoUrl: vi.fn(() => watch), getCurrentTime: () => 54.2, playVideo, destroy }
    let events!: {
      onReady(e: { target: typeof target }): void
      onStateChange(e: { data: number; target: typeof target }): void
      onError(e: { target: typeof target }): void
    }
    class Player {
      constructor(_: HTMLElement, options: { events: typeof events }) {
        events = options.events
      }
      destroy = destroy
    }
    vi.stubGlobal('YT', { Player })
    const controller = new AbortController()
    await playYoutube(document.createElement('div'), id, controller.signal, ready, ended, failed)
    events.onReady({ target })
    expect(ready).toHaveBeenCalledOnce()
    expect(playVideo).toHaveBeenCalledOnce()
    events.onStateChange({ target, data: 2 })
    target.getVideoUrl.mockReturnValueOnce('https://www.youtube.com/watch?v=McZW0iDsZns')
    events.onStateChange({ target, data: 0 })
    expect(ended).not.toHaveBeenCalled()
    events.onStateChange({ target, data: 0 })
    expect(ended).toHaveBeenCalledOnce()
    events.onError({ target })
    expect(failed).toHaveBeenCalledWith(54)
    failed.mockClear()
    controller.abort()
    expect(destroy).toHaveBeenCalledOnce()
    events.onStateChange({ target, data: 0 })
    events.onError({ target })
    expect(failed).not.toHaveBeenCalled()
    expect(ended).toHaveBeenCalledOnce()
  })
})
