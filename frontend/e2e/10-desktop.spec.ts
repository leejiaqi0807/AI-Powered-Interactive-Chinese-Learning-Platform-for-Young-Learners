import type { Page, TestInfo } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { expect, registerStudent, signIn, test } from './support'

const publicPages = [
  '/',
  '/classes',
  '/classes/1',
  '/safety',
  '/auth',
  '/forgot-password',
  '/reset-password',
  '/confirm-email',
  '/terms',
  '/privacy',
  '/responsible-ai',
  '/help',
  '/unauthorized',
  '/maintenance',
  '/not-found',
]
const learnerPages = [
  'home',
  'learn',
  'learn/lessons/1',
  ...['flashcards', 'listening', 'tracing', 'drag-drop', 'matching', 'typing', 'revision', 'review'].map(
    (type) => 'practice/' + type,
  ),
  ...['talk', 'ask', 'quiz', 'story', 'voice'].map((tab) => 'ai/' + tab),
  'classes',
  'classes/find',
  'classes/1',
  'classes/1/lessons/1',
  ...['flashcards/7', 'tracing/6', 'matching/6'].map((activity) => 'classes/1/lessons/1/activities/' + activity),
  'quiz/1/attempts/8',
  'progress',
  'progress/plan',
  'progress/plan/level-check',
  'support',
  'notifications',
  'account',
  'quiz/1',
].map((path) => '/student/' + path)
const adminPages = [
  'dashboard',
  'users',
  'content',
  'content/classes/1',
  'content/classes/1/details',
  ...['', '/activities', '/quiz', '/preview'].map((tab) => 'content/classes/1/lessons/1' + tab),
  'content/learning-path',
  'content/practice',
  'ai',
  'ai/usage',
  'ai/settings',
  'ai/providers',
  'support',
  'analytics',
  'audit-log',
  'notifications',
  'account',
].map((path) => '/admin/' + path)

async function checkDesktop(page: Page, info: TestInfo, paths: string[]) {
  for (const path of paths) {
    await test.step(path, async () => {
      await page.goto(path, { waitUntil: 'networkidle' })
      await expect(page).toHaveURL((url) => url.pathname === path, { timeout: 3000 })
      await expect(page.locator('h1').first()).toBeAttached({ timeout: 3000 })
      if (path.startsWith('/student/') || path.startsWith('/admin/')) {
        await expect(page.getByTestId('system-copy')).toHaveCount(0)
      }
      for (const [width, height] of [
        [1024, 720],
        [1280, 720],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height })
        const overflow = await page.locator('html').evaluate(async (root) => {
          const view = root.ownerDocument.defaultView
          await root.ownerDocument.fonts.ready
          await new Promise((resolve) => {
            view.requestAnimationFrame(() => view.requestAnimationFrame(resolve))
          })
          return Math.max(0, root.scrollWidth - root.clientWidth)
        })
        expect.soft(overflow, path + ' at ' + width).toBeLessThanOrEqual(1)
        if (process.env.E2E_AUDIT === '1') {
          process.stdout.write(`DESKTOP_AUDIT ${path} ${width}x${height} ${overflow}\n`)
          if (width === 1280 && ['/help', '/student/practice/revision', '/admin/users'].includes(path)) {
            await page.screenshot({ path: info.outputPath(path.slice(1).replaceAll('/', '-') + '.png') })
          }
        }
      }
    })
  }
}

test('public pages, system states and new learner setup fit desktop widths', async ({ page }, info) => {
  await checkDesktop(page, info, publicPages)
  await registerStudent(page, 'Desktop Learner', 'desktop')
  await expect(page).toHaveURL(/\/student\/setup/)
  await checkDesktop(page, info, ['/student/setup'])
})

test('learner pages, practice types, AI tools and class players fit desktop widths', async ({ page }, info) => {
  await signIn(page, E2E_ACCOUNTS.student)
  await checkDesktop(page, info, learnerPages)
  await page.getByRole('button', { name: 'Leave the quiz' }).click()
  await page.getByRole('button', { name: 'Discard attempt', exact: true }).click()
  await expect(page).toHaveURL(/\/student\/classes\/1\/lessons\/1$/)
})

test('administration pages and content editor tabs fit desktop widths', async ({ page }, info) => {
  await signIn(page, E2E_ACCOUNTS.admin)
  await checkDesktop(page, info, adminPages)
})
