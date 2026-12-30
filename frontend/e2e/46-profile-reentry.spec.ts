import { fixtureSql, userId } from './localDatabase'
import { expect, postponeSetup, registerStudent, saveAndWait, signIn, signOut, test } from './support'

test('an earlier name receipt arriving after a newer save does not roll back the header or profile', async ({
  page,
  context,
}) => {
  const learner = await registerStudent(page, 'Initial Reader', 'delayed-profile')
  await postponeSetup(page)
  const id = userId(learner.email)
  const stored = () => fixtureSql(`SELECT display_name FROM users WHERE id=${id}`).trim()
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Account: ' + learner.name })
    .click()
  const firstName = page.locator('#account-name')
  const firstSave = page.getByTestId('account-save')
  await firstName.fill('First Receipt')
  const committed = Promise.withResolvers<number>()
  const deliver = Promise.withResolvers<void>()
  await page.route(
    '**/api/v1/users/me/profile',
    async (route) => {
      const response = await route.fetch()
      committed.resolve(response.status())
      await deliver.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const other = await context.newPage()
  try {
    await firstSave.click()
    expect(await committed.promise).toBe(200)
    expect(stored()).toBe('First Receipt')
    await other.goto(page.url())
    await expect(other.locator('#account-name')).toHaveValue('First Receipt')
    await other.locator('#account-name').fill('Latest Name')
    await saveAndWait(other.getByTestId('account-save'))
    expect(stored()).toBe('Latest Name')
    await expect(page.getByRole('banner').getByRole('link', { name: 'Account: Latest Name' })).toBeVisible()
  } finally {
    deliver.resolve()
  }
  await expect(firstSave).not.toHaveAttribute('aria-busy', 'true')
  await expect(firstName).toHaveValue('Latest Name')
  await expect(firstSave).toBeDisabled()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Account: Latest Name' })).toBeVisible()
  await expect(other.locator('#account-name')).toHaveValue('Latest Name')
  expect(
    fixtureSql(`SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=${id} AND action_type='PROFILE_UPDATED'`).trim(),
  ).toBe('2')
  await other.close()
  await signOut(page, { ...learner, name: 'Latest Name' })
  await signIn(page, learner, '/student/account')
  await expect(firstName).toHaveValue('Latest Name')
})
