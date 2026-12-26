import type { Page, TestInfo } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { expect, newStudent, registerStudent, resultOf, signIn, switchLanguage, test } from './support'
import { adminPages, learnerPages } from './workspacePaths'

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

async function checkDesktop(page: Page, info: TestInfo, paths: string[], language = 'en') {
  const audit = process.env.E2E_AUDIT === '1'
  if (audit) test.setTimeout(220_000)
  for (const path of paths) {
    await test.step(path, async () => {
      await page.goto(path, { waitUntil: 'networkidle' })
      await expect(page).toHaveURL((url) => url.pathname === path)
      await expect(page.locator('h1').first()).toBeAttached()
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      if (path.startsWith('/student/') || path.startsWith('/admin/')) {
        await expect(page.getByTestId('system-copy')).toHaveCount(0)
      }
      for (const [width, height] of [
        ...(audit
          ? ([
              [1023, 720],
              [1201, 800],
              [1200, 800],
            ] as const)
          : []),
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
          if (width === 1023 || width === 1280) {
            const roles = [
              'button',
              'link',
              'radio',
              'checkbox',
              'switch',
              'textbox',
              'searchbox',
              'combobox',
              'spinbutton',
              'slider',
              'tab',
              'menuitem',
            ] as const
            const unnamed = roles
              .map((role) => page.getByRole(role, { name: /^$/ }))
              .reduce((all, role) => all.or(role))
            const missing = await unnamed.evaluateAll((list) =>
              list.map((el) =>
                [el.localName, el.getAttribute('role'), el.getAttribute('data-testid'), el.className].join(' '),
              ),
            )
            expect.soft(missing, path + ' ' + language + ' ' + width + ' accessible names').toEqual([])
          }
          process.stdout.write(`DESKTOP_AUDIT ${path} ${width}x${height} ${overflow} ${language}\n`)
          if (width === 1280) {
            const file = (path.slice(1).replaceAll('/', '-') || 'landing') + '.' + language + '.png'
            await page.screenshot({ path: info.outputPath(file), fullPage: true })
          }
        }
      }
    })
  }
}

test('public pages, system states and new learner setup fit desktop widths', async ({ page }, info) => {
  await checkDesktop(page, info, publicPages)
  await registerStudent(page, 'Desktop Learner', 'desktop')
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

async function saveLanguage(page: Page, label: 'EN' | 'BM' | '中文', language: string) {
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/users/me/profile') && r.request().method() === 'PUT',
  )
  await switchLanguage(page, label)
  expect(await resultOf(saved)).toMatchObject({ preferredLanguage: language })
  await expect(page.locator('html')).toHaveAttribute('lang', language)
}

// The full language matrix uses the same positions and viewport sizes as the standard English checks.
if (process.env.E2E_AUDIT === '1') {
  for (const [label, language, leave, discard] of [
    ['BM', 'ms', 'Keluar dari kuiz', 'Buang cubaan'],
    ['中文', 'zh-CN', '离开测验', '丢弃本次作答'],
  ] as const) {
    test(`desktop ${language} public pages and registration keep the choice through sign-out and a fresh sign-in`, async ({
      page,
    }, info) => {
      await page.goto('/')
      await switchLanguage(page, label)
      await checkDesktop(page, info, publicPages, language)
      const user = newStudent('Desktop Learner', 'desktop-lang')
      await page.goto('/auth?tab=register')
      await page.locator('#register-full-name').fill(user.name)
      await page.locator('#register-email').fill(user.email)
      await page.locator('#register-password').fill(user.password)
      await page.locator('#register-confirm-password').fill(user.password)
      await page.getByTestId('register-consent').check()
      const registered = page.waitForResponse('**/api/v1/auth/register/student')
      await page.getByTestId('register-submit').click()
      expect((await registered).request().postDataJSON().preferredLanguage).toBe(language)
      await expect(page).toHaveURL('/student/setup')
      await checkDesktop(page, info, ['/student/setup'], language)
      await page.goto('/student/account')
      await page.getByTestId('account-sign-out').click()
      await expect(page).toHaveURL('/')
      await switchLanguage(page, 'EN')
      await signIn(page, user, '/student/account')
      await expect(page.locator('#account-name')).toHaveValue(user.name)
      await expect(page.locator('html')).toHaveAttribute('lang', language)
    })

    test(`desktop ${language} learner tools and players retain the saved language`, async ({ page }, info) => {
      await signIn(page, E2E_ACCOUNTS.student, '/student/account')
      await saveLanguage(page, label, language)
      await checkDesktop(page, info, learnerPages, language)
      await page.getByRole('button', { name: leave, exact: true }).click()
      await page.getByRole('button', { name: discard, exact: true }).click()
      await expect(page).toHaveURL('/student/classes/1/lessons/1')
      await saveLanguage(page, 'EN', 'en')
    })

    test(`desktop ${language} administration and editor tabs retain the saved language`, async ({ page }, info) => {
      await signIn(page, E2E_ACCOUNTS.admin, '/admin/account')
      await saveLanguage(page, label, language)
      await checkDesktop(page, info, adminPages, language)
      await saveLanguage(page, 'EN', 'en')
    })
  }
}
