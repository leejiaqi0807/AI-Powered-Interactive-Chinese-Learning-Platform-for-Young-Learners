import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { expect, signIn, signOut, test } from './support'

// The ordinary cleanup first runs five minutes after startup. Use the same short session
// lifetimes as the timers suite and keep the application's batch size and scheduler intact.
test.use({ trace: 'off' })

test('the first scheduled sweep crosses 500 expired rotations and keeps the other signed-in account', async ({
  page,
  otherDevice,
}) => {
  test.setTimeout(390_000)
  const { student, admin } = E2E_ACCOUNTS
  const peer = otherDevice.page
  const studentId = userId(student.email)
  const adminId = userId(admin.email)
  const rows = (id: number) => ' FROM refresh_tokens WHERE user_id=' + id
  const tokens = (id: number) => Number(fixtureSql('SELECT COUNT(*)' + rows(id)))
  const field = (tab: Page) => tab.locator('#account-email')
  async function reload(tab: Page, email: string) {
    const response = tab.waitForResponse('**/api/v1/auth/refresh')
    await tab.reload({ waitUntil: 'domcontentloaded' })
    expect((await response).status()).toBe(200)
    await expect(field(tab)).toHaveValue(email)
  }

  expect(tokens(studentId)).toBe(0)
  await Promise.all(
    [page, peer].map(async (tab) => {
      await signIn(tab, student, '/student/account')
      await expect(field(tab)).toHaveValue(student.email)
      for (let i = 0; i < 252; i++) await reload(tab, student.email)
    }),
  )
  const families = () => Number(fixtureSql('SELECT COUNT(DISTINCT family_id)' + rows(studentId)))
  expect(families()).toBe(2)
  expect(tokens(studentId)).toBeGreaterThanOrEqual(506)
  await signOut(page, student)
  // The demo readiness check signed in before the test. Its idle family must be
  // swept independently of the administrator who signs in through this form.
  const prior = Number(fixtureSql('SELECT COALESCE(MAX(id),0)' + rows(adminId)))
  await signIn(page, admin, '/admin/account')
  await expect(field(page)).toHaveValue(admin.email)
  const rotations = tokens(studentId)
  expect(rotations).toBeGreaterThan(500)
  expect(families()).toBe(2)
  const original = Number(fixtureSql('SELECT MIN(id)' + rows(adminId) + ' AND id>' + prior))
  expect(original).toBeGreaterThan(prior)
  let seen = Date.now()
  // One student session is signed out, the other expires through inactivity.
  await expect
    .poll(
      async () => {
        if (Date.now() - seen > 45_000) {
          await reload(page, admin.email)
          seen = Date.now()
        }
        return tokens(studentId)
      },
      { timeout: 320_000, intervals: [3000] },
    )
    .toBe(0)
  expect(families()).toBe(0)
  expect(Number(fixtureSql('SELECT MIN(id)' + rows(adminId)))).toBe(original)
  await reload(page, admin.email)
  expect(tokens(adminId)).toBeGreaterThan(1)
  await peer.reload()
  await expect(peer.getByTestId('login-submit')).toBeVisible()
  expect(tokens(studentId)).toBe(0)
  await signIn(peer, student, '/student/account')
  await expect(field(peer)).toHaveValue(student.email)
  expect(families()).toBe(1)
  expect(tokens(studentId)).toBe(1)
})
