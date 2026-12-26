import { performance } from 'node:perf_hooks'

import type { Page, Response } from '@playwright/test'

import { E2E_FRONTEND_PORT, type E2eAccount } from './accounts'
import { fixtureSql } from './localDatabase'
import { expect, observeAudit, registerStudent, sidebar, signOut, test } from './support'

const users = 20
const baseURL = 'http://127.0.0.1:' + E2E_FRONTEND_PORT
type Learner = { page: Page; account: E2eAccount; index: number }
type Sample = { index: number; name: string; ms: number; uiMs: number; start: number; status: number }

async function measure(
  learner: Learner,
  name: string,
  path: string,
  click: () => Promise<void>,
  check: () => Promise<void>,
): Promise<Sample> {
  const at = performance.now()
  const response = learner.page.waitForResponse((res: Response) => new URL(res.url()).pathname === '/api/v1/' + path)
  await click()
  const reply = await response
  expect(reply.ok(), name).toBe(true)
  expect(reply.headers()['x-request-id'], name).toBeTruthy()
  await reply.finished()
  await check()
  const timing = reply.request().timing()
  expect(timing.responseEnd).toBeGreaterThan(0)
  return {
    index: learner.index,
    name,
    ms: timing.responseEnd,
    uiMs: Math.round(performance.now() - at),
    start: timing.startTime,
    status: reply.status(),
  }
}

// One fresh backend, no page routing, no polling loop that retries slow operations. Each browser context has its own account.
test('twenty separate learners sign in, open a lesson, submit different answers and see only their own progress', async ({
  browser,
}) => {
  test.setTimeout(360_000)
  const pages: Page[] = []
  const failures: string[] = []
  const learners: Learner[] = []
  const samples: Sample[] = []
  try {
    // Provision and sign out in small batches, outside the timed window.
    for (let start = 0; start < users; start += 4) {
      await Promise.all(
        Array.from({ length: 4 }, async (_, offset) => {
          const index = start + offset
          const page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 800 } })
          pages.push(page)
          if (process.env.E2E_CONTROL_AUDIT === '1') await observeAudit(page.context())
          page.on('pageerror', (e) => failures.push(e.name))
          page.on('response', (res) => {
            if (res.status() >= 500) failures.push(res.status() + ' ' + new URL(res.url()).pathname)
          })
          const account = await registerStudent(page, 'Reader ' + index, 'parallel-' + index)
          await page.getByRole('button', { name: 'Set up later' }).click()
          await page.getByTestId('confirm-dialog-confirm').click()
          await expect(page.getByTestId('home-next')).toBeVisible()
          await signOut(page, account)
          await page.goto('/auth')
          await page.locator('#login-email').fill(account.email)
          await page.locator('#login-password').fill(account.password)
          learners.push({ page, account, index })
        }),
      )
    }
    expect(learners).toHaveLength(users)
    // Each operation is a barrier. The next one starts after every learner has seen the previous result.
    await test.step('Sign in', async () => {
      samples.push(
        ...(await Promise.all(
          learners.map((learner) => {
            const { page, account } = learner
            return measure(
              learner,
              'login',
              'auth/login',
              () => page.getByTestId('login-submit').click(),
              async () => {
                await expect(page.getByTestId('home-next')).toBeVisible()
                await expect(page.getByRole('link', { name: 'Account: ' + account.name, exact: true })).toBeVisible()
              },
            )
          }),
        )),
      )
    })
    await test.step('Open first lesson', async () => {
      samples.push(
        ...(await Promise.all(
          learners.map((learner) => {
            const { page } = learner
            return measure(
              learner,
              'lesson',
              'students/learn/lessons/1',
              () => page.getByTestId('home-next').getByRole('link').first().click(),
              async () => {
                await expect(page).toHaveURL('/student/learn/lessons/1')
                await expect(page.getByTestId('check')).toBeVisible()
              },
            )
          }),
        )),
      )
    })
    await Promise.all(
      learners.map(({ page, index }) =>
        page
          .getByRole('list', { name: 'Answers' })
          .getByRole('button', { name: index % 2 ? 'mǎ' : 'mā', exact: true })
          .click(),
      ),
    )
    await test.step('Check the answer', async () => {
      samples.push(
        ...(await Promise.all(
          learners.map((learner) => {
            const { page, index } = learner
            return measure(
              learner,
              'check',
              'students/learn/lessons/1/check',
              () => page.getByTestId('check').click(),
              async () => {
                await expect(page.getByTestId('continue')).toBeVisible()
                if (index % 2) await expect(page.getByRole('status').filter({ hasText: 'mā' })).toBeVisible()
                else await expect(page.getByRole('status').filter({ hasText: 'Nice!' })).toBeVisible()
              },
            )
          }),
        )),
      )
    })
    await Promise.all(
      learners.map(async ({ page }) => {
        await page.getByTestId('focus-close').click()
        await page.getByTestId('confirm-dialog-confirm').click()
        await expect(sidebar(page)).toBeVisible()
      }),
    )
    await test.step('View Progress', async () => {
      samples.push(
        ...(await Promise.all(
          learners.map((learner) => {
            const { page } = learner
            return measure(
              learner,
              'progress',
              'students/progress/overview',
              () => sidebar(page).getByRole('link', { name: 'Progress', exact: true }).click(),
              async () => {
                await expect(page).toHaveURL('/student/progress')
                await expect(page.getByRole('region', { name: 'Your rank' })).toContainText('Starter')
              },
            )
          }),
        )),
      )
    })
    for (const { account, index } of learners) {
      expect(
        fixtureSql(`SELECT COUNT(m.id),COUNT(DISTINCT p.id) FROM users u JOIN student_profiles p ON p.user_id=u.id
        LEFT JOIN learning_mistakes m ON m.student_id=p.id AND m.cleared_at IS NULL
        WHERE u.email='${account.email}'`).trim(),
      ).toBe((index % 2) + '\t1')
    }
    expect(failures).toEqual([])
    expect(samples).toHaveLength(4 * users)
    const ms = samples.map((s) => s.ms).sort((a, b) => a - b)
    process.stdout.write('RESPONSE_AUDIT ' + JSON.stringify(samples) + '\n')
    expect(ms[Math.ceil(0.95 * ms.length) - 1]).toBeLessThanOrEqual(3000)
  } finally {
    await Promise.allSettled(pages.map((page) => page.close()))
  }
})
