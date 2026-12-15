const DEFAULT_TIMEOUT_MS = 5000
const MAX_DURATION_SECONDS = 2_147_483_647

interface VideoMetadata {
  hasPicture: boolean
  durationSeconds: number | null
}

/** Reads the picture dimensions and duration exposed by this browser. Unsupported or stalled metadata stays unknown. */
export function probeVideoMetadata(file: File, signal?: AbortSignal): Promise<VideoMetadata | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null)
    let url: string
    try {
      url = URL.createObjectURL(file)
    } catch {
      resolve(null)
      return
    }
    const probe = document.createElement('video')
    let settled = false
    const cancel = () => finish(null)
    const timeout = window.setTimeout(cancel, DEFAULT_TIMEOUT_MS)
    signal?.addEventListener('abort', cancel)
    function finish(metadata: VideoMetadata | null): void {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      probe.onloadedmetadata = null
      probe.onerror = null
      probe.removeAttribute('src')
      try {
        probe.load()
      } catch {
        // jsdom and restricted media environments may throw on unimplemented HTMLMediaElement.load().
      } finally {
        URL.revokeObjectURL(url)
        resolve(metadata)
      }
    }
    probe.preload = 'metadata'
    probe.onloadedmetadata = () => {
      const seconds = Number.isFinite(probe.duration) ? Math.round(probe.duration) : null
      finish({
        hasPicture: probe.videoWidth > 0 && probe.videoHeight > 0,
        durationSeconds: seconds !== null && seconds >= 0 && seconds <= MAX_DURATION_SECONDS ? seconds : null,
      })
    }
    probe.onerror = cancel
    probe.src = url
  })
}
