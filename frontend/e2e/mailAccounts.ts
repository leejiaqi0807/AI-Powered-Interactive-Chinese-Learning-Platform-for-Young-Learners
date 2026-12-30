import type { Page } from '@playwright/test'

import { E2E_ACCOUNTS, type E2eAccount } from './accounts'
import { userId } from './localDatabase'
import { nextLink } from './localMailbox'
import { expect, postponeSetup, registerStudent, submitSignIn } from './support'

/** Follow the real signup message from the local SMTP receiver and return to Home. */
export async function confirmedStudent(page: Page, name: string, label: string) {
  const account = await registerStudent(page, name, label)
  await postponeSetup(page)
  await page.goto(await nextLink(account.email, 'confirm-email'))
  await expect(page.getByTestId('confirm-email-done')).toContainText(account.email)
  await page.locator('.confirm-email a[href="/student/home"]').click()
  await expect(page.getByTestId('home-next')).toBeVisible()
  return account
}

/** The first administrator stays in Users. The invited administrator signs in on another device. */
export async function inviteAdmin(page: Page, peer: Page, invited: E2eAccount) {
  const invite = page.getByTestId('admin-users-invite')
  await expect(invite).toBeEnabled()
  await invite.click()
  await page.getByTestId('admin-users-invite-email').fill(invited.email)
  await page.getByTestId('admin-users-send-invite').click()
  await peer.goto(await nextLink(invited.email, 'reset-password'))
  await expect(peer.getByTestId('link-email')).toContainText(invited.email)
  await peer.locator('#invite-full-name').fill(invited.name)
  await peer.locator('#reset-password').fill(invited.password)
  await peer.locator('#reset-confirm').fill(invited.password)
  await peer.locator('form button[type=submit]').click()
  await expect(peer).toHaveURL('/auth?invite=done')
  await submitSignIn(peer, invited)
  await expect(peer).toHaveURL('/admin/dashboard')
  const id = userId(invited.email)
  expect(id).not.toBe(userId(E2E_ACCOUNTS.admin.email))
  return id
}
