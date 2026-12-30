import { readFile } from 'node:fs/promises'
import { fixtureSql, userId } from './localDatabase'
import { expect, newStudent, postponeSetup, submitRegistration, test } from './support'

test('a new account controls each permission independently and downloads only its own data', async ({ page }) => {
  const learner = newStudent('Privacy Learner', 'privacy')
  await page.goto('/auth?tab=register')
  await submitRegistration(page, learner)
  await expect(page).toHaveURL('/student/setup')
  const id = userId(learner.email)
  expect(fixtureSql('SELECT COUNT(*) FROM privacy_choices WHERE user_id=' + id).trim()).toBe('0')
  await postponeSetup(page)
  await page.goto('/student/account')
  const section = page.locator('section[aria-labelledby="privacy-heading"]')
  await expect(section.locator('[data-purpose]')).toHaveText(['Allow', 'Allow', 'Allow'])
  const peer = await page.context().newPage()
  await peer.goto('/student/account')
  for (const purpose of ['TEXT', 'IMAGE', 'SPEECH']) {
    const button = section.locator('[data-purpose="' + purpose + '"]')
    await button.click()
    await expect(button).toHaveText('Withdraw')
    await peer.reload()
    const other = peer.locator('[data-purpose="' + purpose + '"]')
    await expect(other).toHaveText('Withdraw')
    await other.click()
    await expect(other).toHaveText('Allow')
    await page.reload()
    await expect(button).toHaveText('Allow')
  }
  expect(fixtureSql('SELECT SUM(allowed),COUNT(*) FROM privacy_choices WHERE user_id=' + id).trim()).toBe('0\t3')
  const password = section.locator('#export-password')
  await password.fill(learner.password)
  const download = page.waitForEvent('download')
  await section.locator('button[type=submit]').click()
  const file = await download
  try {
    expect(file.suggestedFilename()).toBe('MandarinSpark.json')
    const data = await readFile(await file.path(), 'utf8')
    expect(JSON.parse(data).profile).toEqual([expect.objectContaining({ email: learner.email })])
    expect(data).not.toContain(learner.password)
    expect(data).not.toMatch(/refresh_token|password_hash|secret_ciphertext|@fyp\.local/)
    await expect(password).toHaveValue('')
  } finally {
    await file.delete()
    await peer.close()
  }
})
