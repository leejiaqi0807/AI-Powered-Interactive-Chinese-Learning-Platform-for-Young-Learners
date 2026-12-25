import { computed, onScopeDispose, readonly, ref, shallowRef, useTemplateRef, watch } from 'vue'

import { isRecord } from '@/utils/isRecord'

import { useObjectUrl } from './useObjectUrl'

/** Upper bound of a single browser recording. */
export const MAX_RECORDING_SECONDS = 60
/**
 * The one format recorded in the browser: WEBM with Opus. Current Chrome, Edge and Firefox all record it, and the
 * server accepts WEBM; any other browser falls back to choosing a file.
 */
export const RECORDER_MIME_TYPE = 'audio/webm;codecs=opus'
/** Content type of the recorded file (the server checks the base type). */
const RECORDING_FILE_TYPE = 'audio/webm'

/** e.g. `pronunciation-20260518-0300.webm` (local time). */
export function recordingFileName(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  return `pronunciation-${stamp}.webm`
}

type AudioRecorderStatus = 'idle' | 'requesting' | 'recording' | 'recorded' | 'denied' | 'error'

/** True when getUserMedia was refused the microphone (rather than finding none or failing). */
function isPermissionDenied(reason: unknown): boolean {
  return isRecord(reason) && (reason.name === 'NotAllowedError' || reason.name === 'SecurityError')
}

/**
 * Browser microphone recording with MediaRecorder (feature-detected). The recording is kept locally as a File
 * (WEBM) with an object URL for preview; every microphone track is stopped as soon as recording ends.
 * When recording is unavailable or permission is denied, callers fall back to a file input.
 */
export function useAudioRecorder() {
  // Both are missing in some browsers (and getUserMedia outside a secure context).
  const mediaDevices = navigator.mediaDevices as MediaDevices | undefined
  const Recorder = window.MediaRecorder as typeof MediaRecorder | undefined
  const supported = Boolean(mediaDevices?.getUserMedia && Recorder?.isTypeSupported?.(RECORDER_MIME_TYPE))

  const status = ref<AudioRecorderStatus>('idle')
  const saved = shallowRef<{ file: File; seconds: number } | null>(null)
  const recording = computed(() => saved.value?.file ?? null)
  const previewUrl = useObjectUrl(() => recording.value)
  const isRecording = computed(() => status.value === 'recording')
  const isBusy = computed(() => isRecording.value || status.value === 'requesting')
  /** The recording is as long as one may be: it stopped by itself. */
  const reachedLimit = computed(() => (saved.value?.seconds ?? 0) >= MAX_RECORDING_SECONDS)
  const elapsed = ref(0)
  const elapsedSeconds = computed(() => (isRecording.value ? elapsed.value : (saved.value?.seconds ?? 0)))

  let stream: MediaStream | null = null
  let recorder: MediaRecorder | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let startedAt = 0
  /** Incremented by every start() and reset(), so a getUserMedia result that arrives late can be discarded. */
  let startAttempt = 0

  function stopTracks(): void {
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
  }

  function updateElapsed(): void {
    elapsed.value = Math.floor((performance.now() - startedAt) / 1000)
  }

  function tick(): void {
    updateElapsed()
    if (elapsed.value >= MAX_RECORDING_SECONDS) stop()
  }

  async function start(): Promise<void> {
    if (isBusy.value) return

    if (!supported || !mediaDevices || !Recorder) {
      status.value = 'error'
      return
    }
    status.value = 'requesting'
    const attempt = ++startAttempt

    try {
      const acquired = await mediaDevices.getUserMedia({ audio: true })
      if (attempt !== startAttempt) {
        // reset() ran while the permission prompt was open: release the late stream at once.
        acquired.getTracks().forEach((track) => track.stop())
        return
      }
      stream = acquired
    } catch (reason) {
      if (attempt === startAttempt) status.value = isPermissionDenied(reason) ? 'denied' : 'error'
      return
    }

    try {
      const created = new Recorder(stream, { mimeType: RECORDER_MIME_TYPE })
      recorder = created
      const chunks: Blob[] = []
      created.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }
      created.onstop = () => {
        if (recorder !== created) return
        if (chunks.length) {
          const file = new File(chunks, recordingFileName(), { type: RECORDING_FILE_TYPE })
          saved.value = { file, seconds: elapsed.value }
        }
        teardown(chunks.length ? 'recorded' : 'error')
      }
      created.onerror = () => {
        if (recorder !== created) return
        // A failed recorder can still deliver a final chunk and a stop event.
        teardown('error')
      }
      created.start()
      // A synchronous onerror handler clears recorder via teardown(); do not overwrite the failed state.
      if (recorder !== created) return
    } catch {
      teardown('error')
      return
    }

    startedAt = performance.now()
    elapsed.value = 0
    status.value = 'recording'
    timer = setInterval(tick, 250)
  }

  /**
   * Stops the recording; the File and preview URL are set once the recorder has flushed its data (its `stop` event). A
   * start still waiting for the microphone is called off, so the microphone does not come on after the student stopped
   * or left.
   */
  function stop(): void {
    if (status.value === 'requesting') {
      teardown(recording.value ? 'recorded' : 'idle')
      return
    }
    // An inactive recorder is already stopping (Stop pressed twice, or at the time limit): its `stop` event finishes.
    if (!recorder || recorder.state === 'inactive') return
    updateElapsed()
    clearInterval(timer)
    try {
      recorder.stop()
      // The final data and stop events are queued. Release the microphone without waiting for them.
      stopTracks()
    } catch {
      teardown('error')
    }
  }

  function teardown(nextStatus: AudioRecorderStatus): void {
    startAttempt += 1
    clearInterval(timer)
    const active = recorder
    recorder = null
    try {
      if (active) {
        // Detach first so a late `stop` event cannot overwrite a newer recording.
        active.ondataavailable = null
        active.onstop = null
        active.onerror = null
        if (active.state !== 'inactive') active.stop()
      }
    } catch {
      // The underlying media track or device may already have ended.
    } finally {
      stopTracks()
      status.value = nextStatus
    }
  }

  /** Discards the saved recording and releases the microphone. */
  function reset(): void {
    saved.value = null
    teardown('idle')
  }

  onScopeDispose(reset)

  return {
    supported,
    status: readonly(status),
    elapsedSeconds,
    recording,
    previewUrl,
    isRecording,
    isBusy,
    reachedLimit,
    start,
    stop,
    reset,
  }
}

/** A removed, paused or superseded preview can still reject play() after another action has started. */
export function useRecordingPreview(onFailure: () => void) {
  const audio = useTemplateRef<HTMLAudioElement>('previewAudio')
  const playing = ref(false)
  let version = 0

  // Revoking the previous blob URL can queue media events after the next preview has mounted.
  function onPlayback(event: Event): void {
    if (event.currentTarget !== audio.value) return
    playing.value = event.type === 'play'
    if (event.type === 'error') onFailure()
  }

  watch(audio, (element, _, cleanup) => {
    if (!element) return
    cleanup(() => {
      version++
      if (!element.paused) element.pause()
      playing.value = false
    })
  })

  function pause(rewind = false): void {
    version++
    const element = audio.value
    if (element) {
      if (rewind || !element.paused) element.pause()
      if (rewind) element.currentTime = 0
    }
    playing.value = false
  }

  async function play(): Promise<void> {
    const element = audio.value
    if (!element) return
    const request = ++version
    try {
      await element.play()
    } catch (reason) {
      if (request !== version || element !== audio.value) return
      if (reason instanceof DOMException && reason.name === 'AbortError') return
      playing.value = false
      onFailure()
    }
  }
  return { playing: readonly(playing), play, pause, onPlayback }
}
