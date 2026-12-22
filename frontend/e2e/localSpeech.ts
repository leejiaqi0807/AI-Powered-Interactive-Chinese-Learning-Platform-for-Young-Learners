import type { Page } from '@playwright/test'

// Only local browser capability events. No real speakers, microphone or online speech service.
export async function useLocalSpeech(page: Page, playback: 'manual' | 'fail-first' | 'turns' = 'manual') {
  const spoken: string[] = []
  await page.exposeFunction('captureUtterance', (text: string) => spoken.push(text))
  await page.addInitScript((mode) => {
    let first = true
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
      Object.defineProperty(globalThis, name, { configurable: true, value: undefined })
    if (mode === 'turns') {
      let turn = 0
      Object.defineProperty(globalThis, 'SpeechRecognition', {
        configurable: true,
        value: class {
          onresult?: (event: { results: { transcript: string }[][] }) => void
          onerror?: (event: { error: string }) => void
          abort() {}
          start() {
            turn++
            if (turn === 2) this.onerror?.({ error: 'audio-capture' })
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
          if (mode === 'fail-first') {
            const fail = first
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

// A generated Web Audio stream feeds Chromium's actual recorder and preview controls.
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
