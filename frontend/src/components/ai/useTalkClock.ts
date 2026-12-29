import { onActivated, onDeactivated } from 'vue'

/**
 * How long a chat with Xiaomei takes: from the first reply on, leaving out the time its tab is off screen. It does not
 * follow the computer's clock, which can be changed meanwhile.
 */
export function useTalkClock() {
  // A chat can be paused in the same clock tick it started. Zero still needs to resume.
  let elapsedMs: number | null = null
  let runningSince: number | null = null

  function start(): void {
    runningSince ??= performance.now()
  }

  function pause(): void {
    if (runningSince === null) return
    elapsedMs = (elapsedMs ?? 0) + (performance.now() - runningSince)
    runningSince = null
  }

  function reset(): void {
    elapsedMs = null
    runningSince = null
  }

  /** Ends the count: the minutes of the chat, at least one. */
  function stop(): number {
    pause()
    const minutes = Math.max(1, Math.round((elapsedMs ?? 0) / 60_000))
    reset()
    return minutes
  }

  onDeactivated(pause)
  onActivated(() => {
    if (elapsedMs !== null) start()
  })

  return { start, stop, reset }
}
