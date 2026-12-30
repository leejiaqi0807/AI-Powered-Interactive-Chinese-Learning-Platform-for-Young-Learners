import type { BrowserContext, Page, TestInfo } from '@playwright/test'

// Retain template IDs and paths only, never form values, query strings, headers or payloads.
export async function observeBrowser(context: BrowserContext, info: TestInfo) {
  if (process.env.E2E_AUDIT !== '1' || !process.env.AUDIT_PATH) return
  const events = new Set<string>()
  const timeline: string[] = []
  const outcomes = new Set<number>()
  const observe = (event: string) => {
    events.add(event)
    timeline.push(event)
  }
  context.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/v1/')) observe(response.request().method() + ' ' + path + ' ' + response.status())
  })
  context.on('requestfailed', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/v1/')) timeline.push(request.method() + ' ' + path + ' interrupted')
  })
  const watchPage = (page: Page) => {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && frame.url().startsWith('http://127.0.0.1:')) {
        observe('PAGE ' + new URL(frame.url()).pathname)
      }
    })
  }
  context.pages().forEach(watchPage)
  context.on('page', watchPage)
  context.on('console', (message) => {
    if (message.type() === 'debug' && /^UI [\w-]+:(?:\d+|dynamic) \w+$/.test(message.text())) observe(message.text())
    if (message.type() === 'debug' && /^ACTION [a-z]+ [a-z][a-z0-9-]*(?:#[\w:-]{1,61})?$/.test(message.text())) {
      timeline.push(message.text())
    }
    if (
      process.env.E2E_BRANCH_AUDIT === '1' &&
      message.type() === 'debug' &&
      /^DECISIONS -?\d+(?: -?\d+)*$/.test(message.text())
    ) {
      for (const item of message.text().slice(10).split(' ')) outcomes.add(Number(item))
    }
  })
  if (process.env.E2E_CONTROL_MAP === '1') await context.addInitScript({ path: 'e2e/fixtures/browser-events.js' })
  else await context.addInitScript({ path: 'e2e/fixtures/actions.js' })
  return async () => {
    if (outcomes.size)
      await info.attach('browser-conditions', { body: JSON.stringify([...outcomes]), contentType: 'application/json' })
    await info.attach('browser-observations', { body: JSON.stringify([...events]), contentType: 'application/json' })
    await info.attach('browser-timeline', { body: JSON.stringify(timeline), contentType: 'application/json' })
  }
}
