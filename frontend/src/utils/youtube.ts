/** Only pass a validated video id to the player. Search results and other sites remain ordinary links. */
export function youtubeVideoId(value?: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
    let id: string | null
    if (url.hostname === 'youtu.be') {
      id = url.pathname.slice(1)
    } else if (['www.youtube.com', 'youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com'].includes(url.hostname)) {
      id =
        url.pathname === '/watch'
          ? url.searchParams.get('v')
          : (url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1] ?? null)
    } else {
      return null
    }
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}

interface Player {
  playVideo(): void
  destroy(): void
  getVideoUrl(): string
  getCurrentTime(): number
}

interface PlayerOptions {
  host: string
  videoId: string
  width: string
  height: string
  playerVars: { origin: string; playsinline: number; rel: number; start: number }
  events: {
    onReady(event: { target: Player }): void
    onStateChange(event: { target: Player; data: number }): void
    onError(event: { target: Player }): void
  }
}

type PlayerConstructor = new (element: HTMLElement, options: PlayerOptions) => Player
type PlayerWindow = Window & { YT?: { Player?: PlayerConstructor } }

let pending: Promise<PlayerConstructor> | undefined

/** Share one script between lessons without taking over any other widget's global readiness callback. */
function loadPlayer(): Promise<PlayerConstructor> {
  const host = window as PlayerWindow
  if (host.YT?.Player) return Promise.resolve(host.YT.Player)
  if (pending) return pending
  pending = new Promise<PlayerConstructor>((resolve, reject) => {
    const script = document.createElement('script')
    const timer = window.setTimeout(fail, 15_000)
    const ready = window.setInterval(() => {
      if (!host.YT?.Player) return
      cleanup()
      resolve(host.YT.Player)
    }, 100)
    function cleanup() {
      window.clearInterval(ready)
      window.clearTimeout(timer)
      script.onerror = null
      pending = undefined
    }
    function fail() {
      cleanup()
      script.remove()
      reject(new Error('YouTube player unavailable'))
    }
    script.src = 'https://www.youtube.com/iframe_api'
    script.onerror = fail
    document.head.appendChild(script)
  })
  return pending
}

/** Mount only following a play action. Closing or navigating cancels pending loads and late player events. */
export async function playYoutube(
  container: HTMLElement,
  id: string,
  signal: AbortSignal,
  onReady: () => void,
  onEnded: () => void,
  onError: (position?: number) => void,
  start = 0,
): Promise<void> {
  if (signal.aborted) return
  const YoutubePlayer = await loadPlayer()
  if (signal.aborted) return
  const mount = document.createElement('div')
  container.replaceChildren(mount)
  const timer = window.setTimeout(onError, 20_000)
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
  const player = new YoutubePlayer(mount, {
    host: 'https://www.youtube-nocookie.com',
    videoId: id,
    width: '100%',
    height: '100%',
    playerVars: { origin: window.location.origin, playsinline: 1, rel: 0, start },
    events: {
      onReady: ({ target }) => {
        if (signal.aborted) return
        window.clearTimeout(timer)
        onReady()
        target.playVideo()
      },
      onStateChange: ({ target, data }) => {
        if (!signal.aborted && data === 0 && youtubeVideoId(target.getVideoUrl()) === id) onEnded()
      },
      onError: ({ target }) => {
        if (signal.aborted) return
        const position = target.getCurrentTime?.()
        onError(Number.isFinite(position) && position > 0 ? Math.floor(position) : undefined)
      },
    },
  })
  // A synchronous startup error can close the lesson player before the constructor returns.
  if (signal.aborted) player.destroy()
  else signal.addEventListener('abort', () => player.destroy(), { once: true })
}
