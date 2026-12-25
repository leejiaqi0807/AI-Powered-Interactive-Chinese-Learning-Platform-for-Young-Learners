import { E2E_ACCOUNTS } from './accounts'
import { drawClassStroke } from './studentSupport'
import { expect, signIn, test } from './support'

test('tracing a word and correcting mismatched answers completes the lesson and survives a reload', async ({
  page,
}) => {
  await signIn(page, E2E_ACCOUNTS.student, '/student/classes/1/lessons/1')
  const activities = page.getByRole('region', { name: 'Activities' })
  await activities.locator('a[href*="/activities/tracing/"]').click()
  const next = page.getByTestId('activity-finish')
  for (const character of ['名', '字']) {
    await expect(page.locator('.class-tracing-glyph')).toHaveText(character)
    await expect(next).toHaveAttribute('aria-disabled', 'true')
    await drawClassStroke(page)
    if (character === '名') {
      await page.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(next).toHaveAttribute('aria-disabled', 'true')
      await drawClassStroke(page)
    }
    await next.click()
  }
  const done = page.getByTestId('activity-done')
  await expect(done).toBeVisible()
  await page.locator('a[href*="/activities/matching/"]').click()
  async function pair(word: string, answer: string) {
    await page.locator('.class-matching-chinese').filter({ hasText: word }).click()
    await page.locator('.class-matching-meaning').filter({ hasText: answer }).click()
  }
  await pair('你叫什么名字？', '不客气！')
  await pair('你是老师吗？', '不是，我是学生。')
  await pair('你是学生吗？', '是，我是大学生。')
  await pair('谢谢！', '我叫 Amira。')
  await expect(done).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.locator('.class-matching-column:first-child .class-matching-pair')).toHaveCount(2)
  await pair('你叫什么名字？', '我叫 Amira。')
  await pair('谢谢！', '不客气！')
  await expect(done).toBeVisible()
  await page.getByTestId('finish-lesson').click()
  await expect(page).toHaveURL(/\/student\/classes\/1\/lessons\/1$/)
  await page.reload()
  await expect(activities.getByRole('link', { name: /Match the Answers Matching · Done/ })).toBeVisible()
  await page.goto('/student/classes/1')
  await expect(page.getByRole('link', { name: 'Meeting Classmates Completed', exact: true })).toBeVisible()
})
