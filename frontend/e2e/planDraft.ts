import type { Page } from '@playwright/test'

import { fixtureSql } from './localDatabase'
import { expect, requiredAttribute } from './support'

const dayMs = 86_400_000

export function latestPlan(owner: number, fields: string) {
  return fixtureSql(
    `SELECT ${fields} FROM learning_plans WHERE student_id=${owner} ORDER BY version DESC LIMIT 1`,
  ).trim()
}

export function activePlanCount(owner: number) {
  return Number(fixtureSql(`SELECT COUNT(*) FROM learning_plans WHERE student_id=${owner} AND active AND confirmed`))
}

/** Select one of the upcoming days shown alongside today, even when it is in the next month. */
export async function pickDate(page: Page, daysFromToday: number) {
  await page.getByTestId('date-field').click()
  await expect(page.locator('button[aria-current=date]')).toBeDisabled()
  const first = page.locator('button[data-day]:enabled').nth(daysFromToday - 1)
  await expect(first).toBeVisible()
  const day = await requiredAttribute(first, 'data-day')
  const today = await requiredAttribute(page.locator('button[aria-current=date]'), 'data-day')
  expect(Date.parse(day) - Date.parse(today)).toBe(daysFromToday * dayMs)
  await first.click()
  await page.getByTestId('calendar-use').click()
  return day
}

/** From the calendar window containing today, move to the last permitted day and test its keyboard boundary. */
export async function pickLastDeadline(page: Page) {
  await expect(page.getByTestId('calendar-earlier')).toBeDisabled()
  const today = await requiredAttribute(page.locator('button[aria-current=date]'), 'data-day')
  const limit = new Date(Date.parse(today) + 730 * dayMs).toISOString().slice(0, 10)
  const later = page.getByTestId('calendar-later')
  let moves = 0
  while (await later.isEnabled()) {
    await later.click()
    expect(++moves).toBeLessThanOrEqual(24)
  }
  await expect(later).toBeDisabled()
  await expect(page.locator('button[data-day]:focus')).toHaveCount(1)
  const end = page.locator('button[data-day]:enabled').last()
  await expect(end).toHaveAttribute('data-day', limit)
  await end.focus()
  for (const key of ['ArrowRight', 'ArrowDown', 'PageDown']) {
    await page.keyboard.press(key)
    await expect(end).toBeFocused()
  }
  await page.keyboard.press('Enter')
  await page.getByTestId('calendar-use').click()
  return limit
}

/** Use the longest valid reason and goal and a short deadline so the plan starts with a milestone. */
export async function buildOneDayDraft(page: Page) {
  const next = page.getByTestId('setup-primary')
  await next.click()
  await page.locator('[data-value="OTHER"]').click()
  const reason = page.locator('input[id$="-reason-text"]')
  const why = '林'.repeat(120)
  await reason.fill('   ')
  await expect(next).toBeDisabled()
  await reason.fill(why + 'a')
  await expect(reason).toHaveValue(why)
  await next.click()
  const goal = page.locator('textarea[id$="-own-words"]')
  const wish = '阅读'.repeat(100)
  await goal.fill(wish + 'a')
  await expect(goal).toHaveValue(wish)
  await next.click()
  const date = await pickDate(page, 1)
  const pace = page.getByTestId('pace-choices')
  await pace.locator('[data-value="UNDER_30_MIN"]').click()
  await next.click()
  await page.locator('[data-value="NEW"]').click()
  await next.click()
  const skills = page.getByTestId('focus-choices')
  const choose = (skill: string) => skills.locator(`[data-value="${skill}"]`)
  for (const skill of ['READING', 'WRITING', 'LISTENING']) await choose(skill).click()
  await expect(page.getByRole('alert').filter({ hasText: 'pick up to 2' })).toBeVisible()
  await expect(choose('LISTENING')).toHaveAttribute('aria-pressed', 'false')
  await choose('WRITING').click()
  await choose('SPEAKING').click()
  await expect(skills.locator('[aria-pressed=true]')).toHaveCount(2)
  await next.click()
  const result = page.getByTestId('plan-result')
  await expect(result).toBeVisible()
  await expect(page.getByTestId('plan-result-milestone')).toContainText('first milestone')
  return { next, reason, why, goal, wish, pace, result, date }
}

export function checkOneDayDraft(owner: number, date: string) {
  expect(activePlanCount(owner)).toBe(0)
  expect(
    latestPlan(
      owner,
      'CHAR_LENGTH(reason_text),CHAR_LENGTH(goal_text),deadline,plan_pace,confirmed+0,active+0,milestone_week',
    ),
  ).toBe(`120\t200\t${date}\tUNDER_30_MIN\t0\t0\t1`)
  const savedSkills = latestPlan(owner, 'focus_skills')
  expect(savedSkills).toContain('READING')
  expect(savedSkills).toContain('SPEAKING')
  expect(savedSkills).not.toContain('WRITING')
}
