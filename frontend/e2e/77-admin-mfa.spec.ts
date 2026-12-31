import { createHash, createHmac, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { E2E_ACCOUNTS } from './accounts'
import { fixtureSql, userId } from './localDatabase'
import { expect, failedWith, submitSignIn, test } from './support'

test.use({ trace: 'off', video: 'off', screenshot: 'off' })

function authenticator(key: string, step: number) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...key].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('')
  const seed = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)))
  const time = Buffer.alloc(8)
  time.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', seed).update(time).digest()
  return String((h.readUInt32BE(h[19]! & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}

test('administrator verifies offline custody before login and revokes a second browser after fresh proof', async ({
  page,
  otherDevice,
  expectedConsoleErrors,
}) => {
  test.setTimeout(155000)
  const folder = process.env.MS_QA_MFA
  if (!folder) throw new Error('Requires the disposable MFA suite')
  const actor = E2E_ACCOUNTS.admin
  const id = userId(actor.email)
  const version = fixtureSql('SELECT session_version FROM users WHERE id=' + id).trim()
  const permit = randomBytes(32).toString('hex')
  const digest = createHash('sha256').update(permit).digest('hex')
  writeFileSync(join(folder, id + '.permit'), [version, Math.floor(Date.now() / 1000) + 600, digest].join(' '), {
    mode: 0o600,
  })
  expectedConsoleErrors.push(failedWith(412), failedWith(428), failedWith(403))
  otherDevice.expectedConsoleErrors.push(failedWith(412))
  await page.goto('/auth?redirect=/admin/account')
  const denied = page.waitForResponse((r) => r.url().endsWith('/auth/login'))
  await submitSignIn(page, actor)
  expect((await denied).status()).toBe(403)
  await page.getByTestId('admin-recovery').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Account email').fill(actor.email)
  await dialog.getByLabel('Current password').fill(actor.password)
  await dialog.getByLabel(/setup permit/).fill(permit)
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
  const key = await dialog.locator('.private-kit strong').innerText()
  const saved = await dialog.locator('.private-kit li').first().innerText()
  await dialog.getByRole('checkbox').check()
  await dialog.getByLabel(/first saved code/).fill(saved)
  const step = () => Math.floor(Date.now() / 30000)
  let last = step()
  async function fresh() {
    await expect.poll(step, { timeout: 35000, intervals: [500, 1000] }).toBeGreaterThan(last)
    last = step()
    return authenticator(key, last)
  }
  await dialog.getByLabel(/six-digit/).fill(authenticator(key, last))
  await dialog.getByRole('button', { name: 'Verify and replace' }).click()
  await expect(dialog.getByRole('status')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect(page.locator('.private-kit')).toHaveCount(0)
  expect(fixtureSql('SELECT COUNT(*) FROM admin_recovery_codes WHERE user_id=' + id).trim()).toBe('9')
  for (const tab of [page, otherDevice.page]) {
    await tab.goto('/auth?redirect=/admin/account')
    await submitSignIn(tab, actor)
    const otp = tab.locator('#login-otp')
    await expect(otp).toBeVisible()
    await otp.fill(await fresh())
    await tab.getByTestId('login-submit').click()
    await expect(tab.getByTestId('admin-security')).toContainText('Authenticator active')
  }
  await page.reload()
  const security = page.getByTestId('admin-security')
  await expect(security.locator('.session')).toHaveCount(2)
  await security.getByRole('button', { name: /^Revoke session/ }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await dialog.getByLabel('Current password').fill(actor.password)
  await dialog.getByLabel(/six-digit/).fill(await fresh())
  await dialog.getByRole('button', { name: 'Verify and continue' }).click()
  await expect(security.locator('.session')).toHaveCount(1)
  await otherDevice.page.reload()
  await expect(otherDevice.page).toHaveURL(/\/auth/)
  expect(
    fixtureSql("SELECT COUNT(*) FROM audit_logs WHERE action_type='ADMIN_SESSION_REVOKED' AND target_id=" + id).trim(),
  ).toBe('1')
})
