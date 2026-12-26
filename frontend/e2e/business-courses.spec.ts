import { E2E_ACCOUNTS } from './accounts'
import { finishCourse } from './courseJourney'
import { fixtureSql } from './localDatabase'
import { buildSetupDraft } from './studentSupport'
import { expect, signIn, signOut, test } from './support'

for (const [title, total] of [
  ['Mandarin for Campus Life', 5],
  ['Chinese Through Film', 6],
  ['Travel Mandarin', 5],
  ['Shopping and Prices', 5],
  ['Study Abroad Survival', 5],
  ['Basic Work Mandarin', 5],
  ['Serving Customers', 4],
  ['Mandarin Foundations', 5],
] as const) {
  test('demo class from join to completion: ' + title, async ({ page }) => {
    test.setTimeout(180_000)
    const archived = title === 'Mandarin Foundations'
    const admin = '/admin/content/classes/9'
    if (archived) {
      await signIn(page, E2E_ACCOUNTS.student, '/student/classes/9')
      await expect(page.getByTestId('class-archived')).toBeVisible()
      await expect(page.getByTestId('leave-class')).toHaveCount(0)
      await signOut(page, E2E_ACCOUNTS.student)
      await signIn(page, E2E_ACCOUNTS.admin, admin)
      await page.getByTestId('restore-class').click()
      await expect(page.getByTestId('archive-class')).toBeVisible()
      await signOut(page, E2E_ACCOUNTS.admin)
    }
    const plan = '/student/progress/plan'
    const completed = page.locator('.plan-road-joined').filter({ hasText: title })
    const optional = page.locator('.plan-road-branch').filter({ hasText: title })
    const planFirst = title === 'Shopping and Prices'
    async function createPlan() {
      await page.goto('/student/progress')
      await page.getByTestId('plan-card').getByRole('link', { name: 'Build my plan' }).click()
      const next = await buildSetupDraft(page)
      if (planFirst) {
        await expect(completed).toContainText('0%')
        await expect(completed.getByRole('link')).toHaveCount(0)
      } else {
        await expect(completed).toHaveCount(0)
      }
      await expect(optional).toHaveCount(0)
      await next.click()
      await expect(page).toHaveURL('/student/home')
    }
    const { learner, course } = await finishCourse(page, title, total, planFirst ? createPlan : undefined)
    if (title === 'Travel Mandarin') {
      // A new plan never assigns a completed class, even when the theme matches.
      await createPlan()
      await page.goto(plan)
      await expect(page.getByTestId('plan-path')).toBeVisible()
      await expect(completed).toHaveCount(0)
      await expect(optional).toHaveCount(0)
      expect(
        fixtureSql(`SELECT COUNT(*) FROM learning_plan_steps st JOIN learning_plans p ON st.plan_id=p.id
        JOIN student_profiles s ON s.id=p.student_id JOIN users u ON u.id=s.user_id
        WHERE u.email='${learner.email}' AND p.active AND st.step_kind='CLASS' AND st.ref_id=${course.split('/').pop()}`).trim(),
      ).toBe('0')
      await page.goto(course)
      await expect(page.getByTestId('class-next')).toContainText('You finished every lesson of this class')
    }
    if (planFirst) {
      // A plan which already included the class retains its completed step, even after leaving.
      await page.goto(plan)
      await expect(completed).toContainText('100%')
      await completed.getByRole('link').click()
      await expect(page).toHaveURL(course)
      await page.getByTestId('leave-class').click()
      await page.getByTestId('confirm-dialog-confirm').click()
      await expect(page).toHaveURL('/student/classes')
      await page.goto(plan)
      await expect(completed).toContainText('100%')
      await expect(optional).toHaveCount(0)
      await completed.getByRole('link').click()
      await expect(page).toHaveURL(course)
      await page.getByTestId('join-class').click()
      await expect(page).toHaveURL('/student/classes')
      await page.goto(course)
      await expect(page.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(total)
    }
    if (archived) {
      await signOut(page, learner)
      await signIn(page, E2E_ACCOUNTS.admin, admin)
      await page.getByTestId('archive-class').click()
      await page.getByTestId('confirm-dialog-confirm').click()
      await expect(page.getByTestId('restore-class')).toBeVisible()
      await signOut(page, E2E_ACCOUNTS.admin)
      await signIn(page, learner, course)
      await expect(page.getByTestId('class-archived')).toBeVisible()
      await expect(page.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(total)
    }
  })
}
