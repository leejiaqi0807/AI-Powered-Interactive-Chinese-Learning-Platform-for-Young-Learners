import { E2E_ACCOUNTS } from './accounts'
import { expectTraceCharacter, traceClassCharacter, pairClassItems } from './studentSupport'
import { expect, signIn, test } from './support'

test('tracing a word and correcting mismatched answers completes the lesson and survives a reload', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/1/lessons/1')
  const activities = page.getByRole('region', { name: 'Activities' })
  await activities.locator('a[href*="/activities/tracing/"]').click()
  const next = page.getByTestId('activity-finish')
  for (const character of ['名', '字']) {
    await expectTraceCharacter(page, character)
    await expect(next).toHaveAttribute('aria-disabled', 'true')
    await traceClassCharacter(page)
    if (character === '名') {
      await page.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(next).toHaveAttribute('aria-disabled', 'true')
      await traceClassCharacter(page)
    }
    await next.click()
  }
  const done = page.getByTestId('activity-done')
  await expect(done).toBeVisible()
  await page.locator('a[href*="/activities/matching/"]').click()
  await pairClassItems(page, '你叫什么名字？', '不客气！')
  await pairClassItems(page, '你是老师吗？', '不是，我是学生。')
  await pairClassItems(page, '你是学生吗？', '是，我是大学生。')
  await pairClassItems(page, '谢谢！', '我叫 Amira。')
  await expect(done).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.locator('.class-matching-column:first-child .class-matching-pair')).toHaveCount(2)
  await pairClassItems(page, '你叫什么名字？', '我叫 Amira。')
  await pairClassItems(page, '谢谢！', '不客气！')
  await expect(done).toBeVisible()
  await page.getByTestId('finish-lesson').click()
  await expect(page).toHaveURL(/\/student\/classes\/1\/lessons\/1$/)
  await page.reload()
  await expect(activities.getByRole('link', { name: /Match the Answers Matching · Done/ })).toBeVisible()
  await page.goto('/student/classes/1')
  await expect(page.getByRole('link', { name: 'Meeting Classmates Completed', exact: true })).toBeVisible()
})
