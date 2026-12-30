import type { Locator } from '@playwright/test'
import { E2E_ACCOUNTS, type E2eAccount } from './accounts'
import { expect, registerStudent, signIn, submitSignIn, test } from './support'

for (const [action, endpoint] of [
  ['sign-out', 'auth/logout'],
  ['password change', 'users/me/password'],
  ['account deletion', 'users/me/delete'],
] as const) {
  test(`a delayed sign-in profile protects the new cookie from an old tab's ${action}`, async ({
    page,
    otherDevice,
  }) => {
    const other = await page.context().newPage()
    await other.goto('/auth')
    await other.getByLabel(/^Email address/).fill(E2E_ACCOUNTS.admin.email)

    let submit: Locator
    let learner: E2eAccount
    if (action === 'sign-out') {
      learner = E2E_ACCOUNTS.student
      await signIn(page, learner, '/student/account')
      submit = page.getByRole('button', { name: 'Sign out' })
    } else {
      learner = await registerStudent(page, 'Account handoff', 'handoff')
      await page.goto('/student/account')
      if (action === 'password change') {
        await page.locator('#account-currentPassword').fill(learner.password)
        await page.locator('#account-newPassword').fill('Temporary-Test-2026!')
        await page.locator('#account-confirmPassword').fill('Temporary-Test-2026!')
        submit = page.getByTestId('account-change-password')
      } else {
        await page.getByTestId('account-delete').click()
        await page.locator('#account-delete-confirm').fill(learner.email)
        submit = page.getByTestId('account-delete-confirm')
      }
    }

    const ready = Promise.withResolvers<number>()
    const release = Promise.withResolvers<void>()
    const sent: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/' + endpoint)) sent.push(endpoint)
    })
    await other.route(
      '**/api/v1/auth/me',
      async (route) => {
        const response = await route.fetch()
        ready.resolve(response.status())
        await release.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    try {
      await submitSignIn(other, E2E_ACCOUNTS.admin)
      expect(await ready.promise).toBe(200)
      await submit.click()
      // A request from the old tab must queue before it can check the new owner.
      await expect
        .poll(() =>
          page.evaluate(async () => {
            const status = await navigator.locks.query()
            return status.pending?.some((lock) => lock.name === 'mandarin-spark.auth-refresh')
          }),
        )
        .toBe(true)
      expect(sent).toEqual([])
    } finally {
      release.resolve()
    }
    await expect(other).toHaveURL('/admin/dashboard')
    await expect(page).not.toHaveURL((url) => url.pathname.startsWith('/student'))
    await other.reload()
    await expect(other).toHaveURL('/admin/dashboard')
    await expect(other.getByRole('banner').getByRole('link', { name: 'Account: Platform Administrator' })).toBeVisible()
    expect(sent).toEqual([])
    await signIn(otherDevice.page, learner, '/student/account')
    await expect(otherDevice.page.locator('#account-email')).toHaveValue(learner.email)
  })
}
