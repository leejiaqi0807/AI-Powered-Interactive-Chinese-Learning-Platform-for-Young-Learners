/**
 * Asks the browser to read Mandarin aloud (zh-CN) at normal or slow speed.
 */
import audioIndex from '@/config/mandarinAudio.json'
const recordings: Readonly<Record<string, string>> = audioIndex
let sample: HTMLAudioElement | null = null
let stoppedSample: SpeechStateListener | undefined
let playable: boolean | undefined
export function hasExample(text: string) {
  const name = recordings[text.trim()]
  if (typeof name !== 'string' || typeof Audio === 'undefined') return false
  playable ??= Boolean(new Audio().canPlayType('audio/mpeg'))
  return playable
}
function stopExample() {
  const previous = sample
  if (!previous) return
  sample = null
  previous.pause()
  const listener = stoppedSample
  stoppedSample = undefined
  listener?.(false, 'cancelled')
}
function playExample(text: string, slow: boolean, listener?: SpeechStateListener) {
  stopSpeaking()
  const item = new Audio('/assets/' + recordings[text.trim()])
  sample = item
  stoppedSample = listener
  item.playbackRate = slow ? 0.72 : 1
  item.onplaying = () => {
    if (sample === item) listener?.(true, 'started')
  }
  const finish = (why: 'ended' | 'error') => {
    if (sample !== item) return
    sample = null
    stoppedSample = undefined
    if (why === 'error' && readWithVoice(text, slow, listener)) return
    listener?.(false, why)
  }
  item.onended = () => finish('ended')
  item.onerror = () => finish('error')
  void item.play().catch(() => finish('error'))
  return true
}
const NORMAL_RATE = 0.9
const SLOW_RATE = 0.55

type SpeechStateReason = 'started' | 'ended' | 'error' | 'cancelled'
export type SpeechStateListener = (speaking: boolean, reason: SpeechStateReason) => void

interface ActiveSpeech {
  readonly id: number
  /** Kept in module scope until completion/cancellation so Chromium does not prematurely GC the utterance. */
  readonly utterance: SpeechSynthesisUtterance
  readonly onSpeaking?: SpeechStateListener
}

/** Generation counter so late end/error callbacks from a cancelled utterance cannot clobber a newer utterance. */
let activeSpeechId = 0
let activeSpeech: ActiveSpeech | null = null

function clearActiveSpeech(reason: Exclude<SpeechStateReason, 'started'>, id?: number): void {
  if (!activeSpeech || (id !== undefined && activeSpeech.id !== id)) return
  const previous = activeSpeech
  activeSpeech = null
  previous.onSpeaking?.(false, reason)
}

export function supportsSpeechSynthesis(): boolean {
  return Boolean(window.speechSynthesis) && typeof window.SpeechSynthesisUtterance === 'function'
}

/**
 * A Mandarin voice, 'default' while the browser has not listed any voice yet (it may still find one), or null if it
 * cannot play Mandarin. A browser that lists only other voices would read Chinese with one of them: a Cantonese voice
 * says something else, and an English one reports a start and an end without a sound.
 */
export function mandarinVoice(): SpeechSynthesisVoice | 'default' | null {
  if (!supportsSpeechSynthesis()) return null
  let fallback: SpeechSynthesisVoice | null = null
  let voices: SpeechSynthesisVoice[]
  try {
    voices = window.speechSynthesis.getVoices()
  } catch {
    return null
  }
  for (const voice of voices) {
    const tag = voice.lang.toLowerCase().replaceAll('_', '-')
    const explicitMandarin = /^(?:zh-)?cmn(?:-|$)/.test(tag)
    const regionalMandarin = /^zh(?:-han[st])?(?:-(?:cn|my|sg|tw)(?:-|$)|$)/.test(tag)
    if (explicitMandarin || regionalMandarin) {
      if (/-cn(?:-|$)/.test(tag)) return voice
      fallback ??= voice
    }
  }
  return fallback ?? (voices.length ? null : 'default')
}

/**
 * Reads `text` aloud, cancelling earlier speech. Returns false for empty text, unavailable speech or a list of voices
 * without Mandarin. `onSpeaking` hears true on start and false at most once on end, failure or cancellation.
 */
export function speakChinese(text: string, slow = false, onSpeaking?: SpeechStateListener): boolean {
  if (!text.trim()) return false
  if (hasExample(text)) return playExample(text, slow, onSpeaking)
  stopExample()
  return readWithVoice(text, slow, onSpeaking)
}
function readWithVoice(text: string, slow: boolean, onSpeaking?: SpeechStateListener): boolean {
  const voice = mandarinVoice()
  if (!voice) return false
  let utterance: SpeechSynthesisUtterance
  try {
    utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'zh-CN'
    utterance.rate = slow ? SLOW_RATE : NORMAL_RATE
    if (voice !== 'default') utterance.voice = voice
  } catch {
    return false
  }
  const speechId = ++activeSpeechId
  clearActiveSpeech('cancelled')
  if (activeSpeechId !== speechId) return false
  activeSpeech = { id: speechId, utterance, onSpeaking }
  utterance.onstart = () => {
    if (activeSpeech?.id === speechId) activeSpeech.onSpeaking?.(true, 'started')
  }
  utterance.onend = () => {
    clearActiveSpeech('ended', speechId)
  }
  utterance.onerror = () => {
    clearActiveSpeech('error', speechId)
  }
  try {
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  } catch {
    clearActiveSpeech('error', speechId)
    return false
  }
  return true
}

/** Stops reading (speech keeps going after a component is gone unless it is cancelled). */
export function stopSpeaking(): void {
  stopExample()
  const stopped = ++activeSpeechId
  clearActiveSpeech('cancelled')
  if (activeSpeechId !== stopped) return
  try {
    window.speechSynthesis?.cancel()
  } catch {
    // The browser's speech service can disappear before teardown.
  }
}
