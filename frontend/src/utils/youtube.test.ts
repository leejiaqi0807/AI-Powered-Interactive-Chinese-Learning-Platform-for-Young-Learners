import { describe, expect, it, vi } from 'vitest'

import { playYoutube, youtubeVideoId } from './youtube'

const id = 'N443C6HwE7g'
const watch = `https://www.youtube.com/watch?v=${id}`

function interceptPlayerScripts() {
  vi.useFakeTimers()
  const scripts = document.createDocumentFragment()
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => scripts.appendChild(node))
  return scripts
}

function openVideo(controller: AbortController) {
  return playYoutube(document.createElement('div'), id, controller.signal, vi.fn(), vi.fn(), vi.fn())
}

describe('embedded lesson videos', () => {
  it('extracts only video ids from supported HTTPS links', () => {
    for (const url of [watch, `https://youtu.be/${id}?t=20`, `https://www.youtube-nocookie.com/embed/${id}`]) {
      expect(youtubeVideoId(url)).toBe(id)
    }
    for (const url of [
      null,
      'not a URL',
      'https://www.youtube.com/results?search_query=hello',
      'https://youtu.be/short',
      `https://youtube.com.example.org/watch?v=${id}`,
      `https://youtube.com@other.test/watch?v=${id}`,
      `https://@youtube.com/watch?v=${id}`,
      `https:///youtu.be/${id}`,
      `https:youtu.be/${id}`,
      `http://youtube.com/watch?v=${id}`,
      watch + '%2Fextra',
      'javascript:alert(1)',
    ]) {
      expect(youtubeVideoId(url)).toBeNull()
    }
  })

  it('shares a script load, releases it after failure and skips players closed before it is ready', async () => {
    const scripts = interceptPlayerScripts()
    const closed = new AbortController()
    const active = new AbortController()
    const rejected = expect(openVideo(active)).rejects.toThrow('player unavailable')
    scripts.querySelector('script')?.dispatchEvent(new Event('error'))
    await rejected
    expect(scripts.childElementCount).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    const first = openVideo(closed)
    const second = openVideo(active)
    expect(scripts.querySelectorAll('script')).toHaveLength(1)
    closed.abort()
    const destroy = vi.fn()
    const Player = vi.fn(
      class {
        destroy = destroy
      },
    )
    vi.stubGlobal('YT', { Player })
    await vi.advanceTimersByTimeAsync(100)
    await Promise.all([first, second])
    expect(Player).toHaveBeenCalledOnce()
    active.abort()
    expect(destroy).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('skips an already closed player and removes the script when a new load times out', async () => {
    const scripts = interceptPlayerScripts()
    const closed = new AbortController()
    closed.abort()
    await openVideo(closed)
    expect(scripts.childElementCount).toBe(0)

    const timeout = expect(openVideo(new AbortController())).rejects.toThrow('player unavailable')
    await vi.advanceTimersByTimeAsync(15_000)
    await timeout
    expect(scripts.childElementCount).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('releases the player even if its constructor signals a failure before returning', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const destroy = vi.fn()
    class Player {
      constructor(_: HTMLElement, options: { events: { onError(event: { target: Player }): void } }) {
        options.events.onError({ target: this })
      }
      destroy = destroy
    }
    vi.stubGlobal('YT', { Player })
    await playYoutube(document.createElement('div'), id, controller.signal, vi.fn(), vi.fn(), () => controller.abort())
    expect(controller.signal.aborted).toBe(true)
    expect(destroy).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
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
