import type { BrowserContext, TestInfo } from '@playwright/test'

// Retain template IDs and paths only, never form values, query strings, headers or payloads.
export async function observeBrowser(context: BrowserContext, info: TestInfo) {
  if (process.env.E2E_AUDIT !== '1' || !process.env.AUDIT_PATH) return
  const events = new Set<string>()
  context.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/v1/')) events.add(response.request().method() + ' ' + path + ' ' + response.status())
  })
  context.on('page', (page) => {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && frame.url().startsWith('http://127.0.0.1:')) {
        events.add('PAGE ' + new URL(frame.url()).pathname)
      }
    })
  })
  context.on('console', (message) => {
    if (message.type() === 'debug' && /^UI [\w-]+:\d+ \w+$/.test(message.text())) events.add(message.text())
  })
  if (process.env.E2E_CONTROL_MAP === '1') await context.addInitScript({ path: '../audit/browser-events.js' })
  return () =>
    info.attach('browser-observations', { body: JSON.stringify([...events]), contentType: 'application/json' })
}
