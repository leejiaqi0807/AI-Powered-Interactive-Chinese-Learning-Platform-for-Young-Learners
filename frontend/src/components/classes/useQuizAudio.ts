import { onBeforeUnmount, ref } from 'vue'

/** Plays the recording of a quiz question, one at a time. It stops when another one starts and when its view closes. */
export function useQuizAudio() {
  /** The address of the recording that could not be played. */
  const failedUrl = ref<string | null>(null)
  let audio: HTMLAudioElement | null = null

  function stop(): void {
    failedUrl.value = null
    if (!audio) return
    audio.onerror = null
    audio.pause()
    audio = null
  }

  async function play(url: string): Promise<void> {
    stop()
    let clip: HTMLAudioElement | null = null
    const failed = () => {
      if (audio === clip) failedUrl.value = url
    }
    try {
      clip = new Audio(url)
      audio = clip
      clip.onerror = failed
      await clip.play()
    } catch {
      failed()
    }
  }

  onBeforeUnmount(stop)

  return { failedUrl, play, stop }
}
