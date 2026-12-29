import { fixtureSql, studentId } from './localDatabase'
import { CONFLICT, expect, postponeSetup, registerStudent, requireFixture, test } from './support'

for (const kind of ['lesson', 'activity'] as const) {
  test(
    'joining from a stale ' + kind + ' bookmark enrols only in its actual class',
    async ({ page, expectedConsoleErrors }) => {
      expectedConsoleErrors.push(CONFLICT)
      const learner = await registerStudent(page, 'Bookmark Learner', 'locked-' + kind)
      await postponeSetup(page)
      // The quiz correction journey replaces the lesson and archives its original IDs.
      const live = fixtureSql(`
        SELECT l.id, f.id FROM learning_modules m
        JOIN lessons l ON l.module_id = m.id JOIN flashcards f ON f.lesson_id = l.id
        WHERE m.course_package_id = 1 AND l.content_status = 'PUBLISHED'
          AND f.content_status = 'PUBLISHED' AND f.title = 'Classmate Phrases'
        ORDER BY l.id DESC LIMIT 1
      `).trim()
      const [, lessonId, cardsId] = requireFixture(live.match(/^(\d+)\t(\d+)$/), 'published classmate lesson and cards')
      const suffix = kind === 'activity' ? '/activities/flashcards/' + cardsId : ''
      const tail = suffix + '?from=bookmark#saved'
      const destination = '/student/classes/1/lessons/' + lessonId + tail
      const stale = '/student/classes/2/lessons/' + (suffix ? '6' : lessonId) + tail
      const id = studentId(learner.email)
      const memberships = () =>
        fixtureSql('SELECT course_package_id FROM class_enrolments WHERE student_id=' + id).trim()
      const joins: string[] = []
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname
        if (request.method() === 'POST' && path.endsWith('/join')) joins.push(path)
      })
      // A previous server version returned the same conflict without a verified destination.
      await page.route(
        '**/api/v1/students/classes' + (suffix || '/lessons/' + lessonId),
        async (route) => {
          const response = await route.fetch()
          expect(response.status()).toBe(409)
          await route.fulfill({ response, json: { ...(await response.json()), data: null } })
        },
        { times: 1 },
      )
      await page.goto(stale)
      await page.getByRole('link', { name: 'Find classes', exact: true }).click()
      await expect(page).toHaveURL('/student/classes/find')
      expect(memberships()).toBe('')
      await page.goto(stale)
      const back = page.getByTestId('system-class')
      await expect(back).toBeVisible()
      await expect(back).toHaveAttribute('href', '/student/classes/1')
      const prompt = '/unauthorized?redirect=' + encodeURIComponent(stale)
      await page.goto(prompt)
      await expect(back).toHaveAttribute('href', '/student/classes/1')
      expect(memberships()).toBe('')
      await page.getByTestId('system-join').click()
      await expect.poll(memberships).toBe('1')
      await expect(page).toHaveURL(destination)
      const heading = page.getByRole('heading', { level: 1, name: suffix ? 'Classmate Phrases' : 'Meeting Classmates' })
      await expect(heading).toBeVisible()
      await page.reload()
      await expect(heading).toBeVisible()
      await page.goto(prompt)
      await expect(heading).toBeVisible()
      await expect(page).toHaveURL(destination)
      expect(joins).toEqual(['/api/v1/students/classes/1/join'])
      expect(memberships()).toBe('1')
    },
  )
}
