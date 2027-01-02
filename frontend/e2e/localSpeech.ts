import type { Locator, Page } from '@playwright/test'

/**
 * Replaces the browser's speech: no real speakers, microphone or online speech service. Returns the texts it was given
 * to read out. In manual, turns and silent modes a text neither starts nor ends, as on a device that stays silent.
 * `success`: calls start and end. `fail-first`: the first text fails and the later ones are read to the end.
 * `turns`: speech recognition hears 取消, then finds no microphone, then hears 你好. `silent`: its first turn hears
 * nothing once the test calls `finishSilentTurn()`, and every later turn hears nothing at once.
 */
export async function useLocalSpeech(
  page: Page,
  playback: 'manual' | 'success' | 'fail-first' | 'turns' | 'silent' = 'manual',
) {
  const spoken: string[] = []
  await page.exposeFunction('captureUtterance', (text: string) => spoken.push(text))
  await page.addInitScript((mode) => {
    // Exercise the device speech fallback, including failed and cancelled utterances,
    // even when the same phrase also has a bundled MP3.
    const { prototype } = (
      globalThis as unknown as {
        HTMLMediaElement: { prototype: { canPlayType: (type: string) => string } }
      }
    ).HTMLMediaElement
    const canPlay = prototype.canPlayType
    prototype.canPlayType = function (type: string) {
      return type === 'audio/mpeg' ? '' : canPlay.call(this, type)
    }
    let first = true
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
      Object.defineProperty(globalThis, name, { configurable: true, value: undefined })
    if (mode === 'turns' || mode === 'silent') {
      let turn = 0
      Object.defineProperty(globalThis, 'SpeechRecognition', {
        configurable: true,
        value: class {
          onresult?: (event: { results: { transcript: string }[][] }) => void
          onerror?: (event: { error: string }) => void
          abort() {}
          start() {
            turn++
            if (mode === 'silent' && turn === 1) {
              Object.defineProperty(globalThis, 'finishSilentTurn', {
                configurable: true,
                value: () => this.onerror?.({ error: 'no-speech' }),
              })
            } else if (mode === 'silent') this.onerror?.({ error: 'no-speech' })
            else if (turn === 2) this.onerror?.({ error: 'audio-capture' })
            else this.onresult?.({ results: [[{ transcript: turn === 1 ? '取消' : '你好' }]] })
          }
        },
      })
    }
    Object.defineProperty(globalThis, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [{ lang: 'zh-CN', localService: true }],
        cancel() {},
        speak(utterance: { text: string; onstart?: () => void; onend?: () => void; onerror?: () => void }) {
          const recorder = globalThis as unknown as { captureUtterance: (text: string) => Promise<number> }
          void recorder.captureUtterance(utterance.text)
          if (mode === 'fail-first' || mode === 'success') {
            const fail = first && mode === 'fail-first'
            first = false
            queueMicrotask(() => {
              if (fail) utterance.onerror?.()
              else {
                utterance.onstart?.()
                utterance.onend?.()
              }
            })
          }
        },
      },
    })
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: class {
        readonly text: string
        constructor(text: string) {
          this.text = text
        }
      },
    })
  }, playback)
  return spoken
}

/** Gives the page a microphone: a generated Web Audio stream feeds Chromium's actual recorder and preview controls. */
export async function useSyntheticRecording(page: Page) {
  await page.addInitScript(() => {
    type Output = { stream: unknown }
    type AudioSource = {
      createMediaStreamDestination: () => Output
      createOscillator: () => { connect: (target: Output) => void; start: () => void }
      resume: () => Promise<void>
    }
    const browser = globalThis as unknown as { navigator: object; AudioContext: new () => AudioSource }
    Object.defineProperty(browser.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        async getUserMedia() {
          const audio = new browser.AudioContext()
          const dest = audio.createMediaStreamDestination()
          const oscillator = audio.createOscillator()
          oscillator.connect(dest)
          oscillator.start()
          await audio.resume()
          return dest.stream
        },
      },
    })
  })
}

/** Only the local preview is invalidated. Chromium reports the missing resource through the real media element. */
export async function expireRecording(audio: Locator, expectedConsoleErrors: RegExp[]) {
  expectedConsoleErrors.push(/^Failed to load resource: net::ERR_FILE_NOT_FOUND/)
  await audio.evaluate((clip) => {
    if (!clip.src.startsWith('blob:')) throw new Error('Expected a local recording')
    URL.revokeObjectURL(clip.src)
    clip.load()
  })
}

/** An eighth of a second of silent 8 kHz mono PCM. Chromium decodes it through the normal HTMLAudioElement. */
export async function recoverAudio(page: Page, url: string | RegExp) {
  const clip = Buffer.alloc(44 + 1000, 128)
  clip.write('RIFF', 0)
  clip.writeUInt32LE(clip.length - 8, 4)
  clip.write('WAVEfmt ', 8)
  clip.writeUInt32LE(16, 16)
  clip.writeUInt16LE(1, 20)
  clip.writeUInt16LE(1, 22)
  clip.writeUInt32LE(8000, 24)
  clip.writeUInt32LE(8000, 28)
  clip.writeUInt16LE(1, 32)
  clip.writeUInt16LE(8, 34)
  clip.write('data', 36)
  clip.writeUInt32LE(clip.length - 44, 40)
  await page.route(url, (route) => route.fulfill({ contentType: 'audio/wav', body: clip }))
  // The quiz creates detached Audio objects. Observe the native event without replacing playback or decoding.
  let ended = false
  await page.exposeFunction('onQuizClipEnded', () => {
    ended = true
  })
  await page.evaluate(`{
    const original = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      this.addEventListener('ended', () => {
        if (this.currentTime > 0 && this.ended && !this.error) window.onQuizClipEnded()
      }, { once: true })
      return original.call(this)
    }
  }`)
  return () => ended
}
