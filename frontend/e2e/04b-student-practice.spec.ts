import type { Locator, Page } from '@playwright/test'

import { GOAL_BONUS_XP, passRankUp, sidebarStatus, signInAmira } from './studentSupport'
import {
  CONNECTION_RESET,
  expect,
  expectFocusMode,
  expectLeaveStep,
  numberIn,
  sidebar,
  switchLanguage,
  test,
} from './support'

test.describe('Practice', () => {
  test.describe.configure({ mode: 'serial' })

  /** Practice's tabs: the six activities and Revision. */
  function activities(page: Page): Locator {
    return page.getByRole('navigation', { name: 'Practice activities' })
  }

  /** Today's XP and goal from the strip above the stage ("20 / 30 XP"). */
  async function todayAndGoal(page: Page): Promise<{ today: number; goal: number }> {
    const strip = page.getByRole('main').getByText(/^\d+ \/ \d+ XP$/)
    const text = await strip.innerText()
    return { today: await numberIn(text, /^(\d+) \//), goal: await numberIn(text, /\/ (\d+) XP$/) }
  }

  /** Shows the meaning of the card on screen and rates it. */
  async function rateCard(page: Page, rating: 'Still learning' | 'Got it'): Promise<void> {
    await page.getByRole('button', { name: 'Show meaning' }).click()
    await page
      .getByRole('group', { name: 'How well do you know this card?' })
      .getByRole('button', { name: rating })
      .click()
  }

  test('a flashcard set is reviewed card by card, and a card still being learned waits in Revision', async ({
    page,
    expectedConsoleErrors,
  }) => {
    expectedConsoleErrors.push(CONNECTION_RESET)
    await page.setViewportSize({ width: 1024, height: 720 })
    await signInAmira(page)
    const xpBefore = await numberIn(sidebarStatus(page).innerText(), /(\d+) XP/)
    await sidebar(page)
      .getByRole('link', { name: /^Practice/ })
      .click()
    // Practice has no hub: its first tab opens, under the seven tabs (six activities and Revision). No Quizzes.
    await expect(page).toHaveURL(/\/student\/practice\/flashcards$/)
    await expect(page.getByRole('heading', { name: 'Practice', level: 1 })).toBeAttached()
    await expect(activities(page).getByRole('link')).toHaveText([
      'Flashcards',
      'Listening',
      'Tracing',
      'Drag & Drop',
      'Matching',
      'Typing',
      /^Revision\s*\d+$/,
    ])
    const revisionTab = activities(page).getByRole('link', { name: /^Revision/ })
    const revisionCountBefore = await numberIn(revisionTab.innerText(), /(\d+)/)
    const { today, goal } = await todayAndGoal(page)

    // The sets are listed by level beside the stage; the HSK 2 group folds open.
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('button', { name: /^HSK 2 \(Survival\)/ }).click()
    await expect(page.getByRole('button', { name: 'Show meaning' })).toBeInViewport({ ratio: 1 })
    const travelWords = sets.getByRole('link', { name: /^Travel Words/ })
    await expect(travelWords).not.toContainText('In progress')
    // "6 cards · +15 XP": the set's reward.
    const reward = await numberIn(travelWords.innerText(), /\+(\d+) XP/)
    await travelWords.click()
    await expect(page).toHaveURL(/\/student\/practice\/flashcards\?set=\d+$/)
    await expect(
      page.getByRole('heading', { name: /^Travel Words · Flashcards · 6 cards · HSK 2/, level: 2 }),
    ).toBeAttached()
    await expect(sets.getByRole('link', { name: /^Travel Words/ })).toHaveAttribute('aria-current', 'true')
    await page.reload()
    await expect(sets.getByRole('link', { name: /^Travel Words/ })).toBeInViewport({ ratio: 1 })

    // The front shows the word; Show meaning turns it to the meaning and asks how well she knows it.
    const counter = page.getByText(/^Card \d of 6$/)
    await expect(counter).toHaveText('Card 1 of 6')
    const previous = page.getByRole('button', { name: 'Previous', exact: true })
    await expect(previous).toBeDisabled()
    const rating = page.getByRole('group', { name: 'How well do you know this card?' })
    await expect(rating).toHaveCount(0)
    await expect(page.getByText('机场', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Show meaning' }).click()
    await expect(page.getByText('airport', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Flip back' })).toBeVisible()
    await expect(rating.getByRole('button')).toHaveText(['Still learning', 'Got it'])
    await expect(rating.getByRole('button', { name: 'Still learning' })).toBeFocused()
    await expect(rating).toBeInViewport({ ratio: 1 })
    // Rating moves on to the next card; Previous goes back to look again, and a new rating replaces the old one.
    await rating.getByRole('button', { name: 'Got it' }).click()
    await expect(counter).toHaveText('Card 2 of 6')
    await expect(page.getByRole('button', { name: 'Show meaning' })).toBeFocused()
    await previous.click()
    await expect(counter).toHaveText('Card 1 of 6')
    await activities(page)
      .getByRole('link', { name: /^Matching/ })
      .click()
    const leave = await expectLeaveStep(page, 'Leave this set?', 'Leave')
    await leave.getByTestId('confirm-dialog-cancel').click()
    await expect(counter).toHaveText('Card 1 of 6')
    await rateCard(page, 'Still learning')
    for (let card = 2; card <= 5; card += 1) {
      await expect(counter).toHaveText(`Card ${card} of 6`)
      await rateCard(page, 'Got it')
    }
    // The server saves the last rating, but the response is lost. Retrying the same rating must give the same result.
    await expect(counter).toHaveText('Card 6 of 6')
    const completePath = '**/api/v1/students/practice/flashcards/sets/*/complete?*'
    const submissions: (string | null)[] = []
    await page.route(completePath, async (route) => {
      submissions.push(new URL(route.request().url()).searchParams.get('operationId'))
      if (submissions.length > 1) return route.continue()
      const receipt = await route.fetch()
      expect(receipt.status()).toBe(200)
      await route.abort('connectionreset')
    })
    await rateCard(page, 'Got it')
    await expect(page.getByRole('alert')).toContainText('We couldn’t confirm your practice was saved.')
    await page.getByRole('button', { name: 'Got it', exact: true }).click()

    // The first review pays the set's XP whatever the ratings, and 5 more when it reaches today's goal.
    const earned = reward + (today < goal && today + reward >= goal ? GOAL_BONUS_XP : 0)
    await passRankUp(page, xpBefore, earned)
    const result = page.getByRole('region', { name: 'Set reviewed' })
    await expect(result).toContainText('5 got it · 1 added to Revision')
    expect(submissions).toHaveLength(2)
    expect(submissions[0]).toBeTruthy()
    expect(submissions[1]).toBe(submissions[0])
    await expect(result.getByText(`+${earned} XP`, { exact: true })).toBeVisible()
    await expect(page.getByText('6 of 6 cards', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Practise again' })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Next set: / })).toBeVisible()
    // A card still being learned keeps the set in progress; the result stays after the list reloads.
    await expect(sets.getByRole('link', { name: /^Travel Words.*In progress$/ })).toBeVisible()
    await expect(result).toBeVisible()
    await expect(sidebarStatus(page)).toContainText(`${xpBefore + earned} XP`)

    // 机场 waits in Revision, asked as what it means.
    await expect(revisionTab).toHaveText(new RegExp(`^Revision\\s*${revisionCountBefore + 1}$`))
    await revisionTab.click()
    const total = revisionCountBefore + 1
    const revisionList = page.getByRole('region', { name: `${total} items to review` })
    // This card supplies the extra mistake that exercises the six-row preview.
    expect(total).toBeGreaterThan(6)
    await expect(revisionList.getByRole('listitem')).toHaveCount(6)
    await expect(revisionList).toContainText(`Page 1 of ${Math.ceil(total / 6)}`)
    const newest = revisionList.getByRole('listitem').first()
    await expect(newest).toContainText('What does 机场 mean?')
    await expect(newest).toContainText('Flashcards · marked “Still learning” · 机场 = airport')
    await expect(newest).toContainText('Practice')
    await revisionList.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(revisionList).toContainText('Page 2 of')
    await expect(revisionList.getByRole('listitem')).toHaveCount(Math.min(6, total - 6))
    await revisionList.getByTestId('review-one').first().click()
    await expect(page).toHaveURL(/\/student\/practice\/review\?page=2&revisionItemId=\d+$/)
    await page.getByTestId('skip').click()
    await expect(page.getByTestId('continue')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-cancel').click()
    await page.getByTestId('continue').click()
    await expect(page.getByTestId('review-complete')).toBeVisible()
    await page.getByTestId('review-done').click()
    await expect(revisionList).toContainText('Page 2 of')
    await revisionList.getByRole('button', { name: 'Learn · 2' }).click()
    await expect(page).toHaveURL('/student/practice/revision?source=LEARN')
    await expect(revisionList.getByRole('listitem')).toHaveCount(2)
  })

  test('finishing the suggested flashcard set keeps its result on screen', async ({ page }) => {
    await signInAmira(page, '/student/practice/flashcards')
    // The first set she has not finished with every card known is opened for her.
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await expect(sets.getByRole('link', { name: /^Family.*Completed$/ })).toBeVisible()
    await expect(sets.getByRole('link', { name: /^Food and Drink.*In progress$/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
    for (let card = 1; card <= 6; card += 1) {
      await expect(page.getByText(`Card ${card} of 6`, { exact: true })).toBeVisible()
      await rateCard(page, 'Got it')
    }

    const result = page.getByRole('region', { name: 'Set reviewed' })
    await expect(result).toContainText('6 got it')
    // She was paid for this set on her first review.
    await expect(result).toContainText('You earned this set’s XP before.')
    await expect(page).toHaveURL(/\/student\/practice\/flashcards\?set=\d+$/)
    await expect(sets.getByRole('link', { name: /^Food and Drink.*Completed$/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await expect(result).toBeVisible()
    await expect(page.getByRole('link', { name: 'Next set: Greetings' })).toBeVisible()
  })

  async function pairWords(page: Page, pairs: [string, string][]): Promise<void> {
    const words = page.getByRole('list', { name: 'Words' })
    const meanings = page.getByRole('list', { name: 'Meanings' })
    for (const [word, meaning] of pairs) {
      await words.getByRole('button', { name: new RegExp(word) }).click()
      await meanings.getByRole('button', { name: meaning, exact: true }).click()
    }
  }

  test('Matching checks each pair immediately and shows the finished result', async ({ page }) => {
    await signInAmira(page, '/student/practice/matching')
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('button', { name: /^HSK 1 \(Basic\)/ }).click()
    await sets.getByRole('link', { name: /^Numbers Match/ }).click()
    await expect(page).toHaveURL(/\/student\/practice\/matching\?set=\d+$/)
    await expect(page.getByText('0 of 4 paired · click a word, then its meaning')).toBeVisible()

    const meanings = page.getByRole('list', { name: 'Meanings' })
    await expect(meanings.getByRole('button', { name: 'three', exact: true })).toBeDisabled()

    await pairWords(page, [['三', 'three']])
    await expect(page.getByTestId('check-bar')).toContainText('Correct! 三 — three')
    await expect(page.getByTestId('practice-counter')).toContainText('1 of 4 paired')
    const words = page.getByRole('list', { name: 'Words' })
    await expect(words.getByRole('button', { name: /三.*correct pair/ })).toBeDisabled()
    await expect(meanings.getByRole('button', { name: /three.*correct pair/ })).toBeDisabled()
    await expect(page.getByTestId('continue')).toHaveCount(0)
    await pairWords(page, [
      ['五', 'five'],
      ['八', 'eight'],
      ['十', 'ten'],
    ])
    await expect(page.getByTestId('practice-counter')).toHaveText('4 of 4 paired')
    await expect(page.getByRole('status').filter({ hasText: '4 of 4 pairs right' })).toBeVisible()

    await page.getByTestId('continue').click()
    const result = page.getByRole('region', { name: 'All 4 pairs correct' })
    await expect(result).toContainText('三 three · 五 five · 八 eight · 十 ten')
    await expect(result).toContainText('You earned this set’s XP before.')
    await expect(page.getByRole('button', { name: 'Practise again' })).toBeVisible()
  })

  test('two open copies of a matching set show only the XP each completion earns', async ({ page, context }) => {
    await signInAmira(page, '/student/practice/matching')
    const progress = await context.newPage()
    await progress.goto('/student/progress')
    const xpBefore = await numberIn(sidebarStatus(progress).innerText(), /(\d+) XP/)
    const rankBar = progress.getByRole('progressbar', { name: 'Progress to the next rank' })
    await expect(rankBar).toHaveAttribute('aria-valuenow', String(xpBefore % 100))
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Days of the Week')
    await sets.getByRole('link', { name: /^Days of the Week/ }).click()
    await expect(page).toHaveURL(/\/student\/practice\/matching\?set=\d+$/)
    const second = await context.newPage()
    await second.goto(page.url())

    for (const tab of [page, second]) {
      await pairWords(tab, [
        ['星期一', 'Monday'],
        ['星期三', 'Wednesday'],
        ['星期五', 'Friday'],
        ['星期天', 'Sunday'],
      ])
      const verdict = tab.getByTestId('check-bar')
      await expect(verdict).toContainText('4 of 4 pairs right')
      await expect(verdict).not.toContainText('XP')
    }

    for (const tab of [page, second]) {
      const receipt = tab.waitForResponse(
        (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/complete'),
      )
      await tab.getByTestId('continue').click()
      const response = await receipt
      expect(response.ok()).toBe(true)
      const { xpEarned, bonusXp } = (await response.json()).data.xp
      const result = tab.getByTestId('set-done')
      if (tab === page) {
        expect(xpEarned).toBeGreaterThan(0)
        await expect(result.getByText(`+${xpEarned + bonusXp} XP`, { exact: true })).toBeVisible()
        const nextXp = xpBefore + xpEarned + bonusXp
        await expect(sidebarStatus(second)).toContainText(`${nextXp} XP`)
        await expect(second.getByTestId('check-bar')).toContainText('4 of 4 pairs right')
        await expect(sidebarStatus(progress)).toContainText(`${nextXp} XP`)
        await expect(rankBar).toHaveAttribute('aria-valuenow', String(nextXp % 100))
      } else {
        expect(xpEarned + bonusXp).toBe(0)
        await expect(result).toContainText('You earned this set’s XP before.')
      }
    }
  })

  test('Revision keeps its count and destination when the learner changes language', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 720 })
    await signInAmira(page, '/student/practice/flashcards')
    const tab = page.locator('a[href="/student/practice/revision"]')
    await expect(tab).toHaveText(/^Revision\s*\d+$/)
    await tab.click()
    await expect(page).toHaveTitle('Revision | MandarinSpark')
    const count = await numberIn(tab.innerText(), /(\d+)/)
    for (const [language, title] of [
      ['中文', '复习'],
      ['BM', 'Ulang kaji'],
      ['EN', 'Revision'],
    ] as const) {
      const saved = page.waitForResponse(
        (response) => response.url().endsWith('/api/v1/users/me/profile') && response.request().method() === 'PUT',
      )
      await switchLanguage(page, language)
      expect((await saved).ok()).toBe(true)
      await expect(page).toHaveTitle(`${title} | MandarinSpark`)
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeAttached()
      await expect(tab).toHaveText(new RegExp(`^${title}\\s*${count}$`))
      await expect(tab).toBeInViewport({ ratio: 1 })
    }
  })

  test('Revision opens from a reminder and keeps the filter on older bookmarks', async ({ page }) => {
    await signInAmira(page, '/student/notifications')
    await expect(page.getByText('You have 6 items to review. Allow about 3 minutes.')).toBeVisible()
    await page.getByRole('button', { name: 'Open: Revision reminder' }).click()
    await expect(page).toHaveURL('/student/practice/revision')
    const revision = activities(page).getByRole('link', { name: /^Revision/ })
    await expect(revision).toHaveAttribute('aria-current', 'page')

    await page.goto('/student/practice/mistakes?source=LEARN')
    await expect(page).toHaveURL('/student/practice/revision?source=LEARN')
    await expect(page).toHaveTitle('Revision | MandarinSpark')
    await expect(revision).toHaveAttribute('aria-current', 'page')
    await expect(page.getByTestId('filter-learn')).toHaveAttribute('aria-pressed', 'true')

    const item = page.getByTestId('review-one').first()
    await expect(item).toHaveAttribute('href', /^\/student\/practice\/review\?source=LEARN&revisionItemId=\d+$/)
    const currentLink = (await item.getAttribute('href'))!
    await page.goto(currentLink.replace('revisionItemId=', 'mistakeId='))
    await expect(page).toHaveURL(currentLink)
    await expect(page.getByText('Revision · 1 of 1')).toBeVisible()

    await page.goto('/student/practice/review?source=LEARN&page=2&mistakeId=bad')
    await expect(page.getByText('This item is no longer available')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Revision' })).toHaveAttribute(
      'href',
      '/student/practice/revision?source=LEARN&page=2',
    )
  })

  test('Revision lists saved items and shows the right answer during review', async ({ page }) => {
    await signInAmira(page, '/student/practice/flashcards')
    const tab = activities(page).getByRole('link', { name: /^Revision/ })
    // The tab counts items on her Revision list once they are read.
    await expect(tab).toHaveText(/^Revision\s*\d+$/)
    const total = await numberIn(tab.innerText(), /(\d+)/)
    await tab.click()

    await expect(page).toHaveURL(/\/student\/practice\/revision$/)
    const revisionList = page.getByRole('region', { name: `${total} items to review` })
    const filters = revisionList.getByRole('group', { name: 'Show items from' })
    await expect(filters.getByRole('button')).toHaveText([`All · ${total}`, 'Learn · 2', `Practice · ${total - 2}`])
    await expect(filters.getByRole('button', { name: `All · ${total}` })).toHaveAttribute('aria-pressed', 'true')
    // What the review takes: up to 20 items, about half a minute each.
    await expect(revisionList).toContainText(
      `· about ${Math.ceil(Math.min(total, 20) / 2)} min · First item cleared each day earns +10 XP`,
    )

    await filters.getByRole('button', { name: 'Learn · 2' }).click()
    await expect(filters.getByRole('button', { name: 'Learn · 2' })).toHaveAttribute('aria-pressed', 'true')
    await expect(revisionList.getByRole('listitem')).toHaveCount(2)
    await expect(
      revisionList.getByRole('listitem').filter({ hasText: 'Listen and choose: which phrase did you hear?' }),
    ).toContainText('You answered bà · correct: pà')

    await revisionList.getByRole('link', { name: 'Start review' }).click()
    await expect(page).toHaveURL(/\/student\/practice\/review\?source=LEARN$/)
    await expect(page.getByText('Revision · 1 of 2')).toBeVisible()
    await page.getByRole('button', { name: 'Leave the review' }).click()
    await expect(page).toHaveURL(/\/student\/practice\/revision\?source=LEARN$/)
    await expect(filters.getByRole('button', { name: 'Learn · 2' })).toHaveAttribute('aria-pressed', 'true')
    await filters.getByRole('button', { name: `All · ${total}` }).click()
    await revisionList.getByRole('link', { name: 'Start review' }).click()
    await expect(page).toHaveURL(/\/student\/practice\/review$/)
    await expectFocusMode(page)
    await expect(page.getByRole('heading', { name: 'Revision', level: 1 })).toBeAttached()
    await expect(page.getByText(`Revision · 1 of ${total}`)).toBeVisible()
    // The single-card review rotated 你好 behind the untouched cards.
    const question = page.getByRole('region', { name: 'Select the correct meaning' })
    await expect(question).toContainText('谢谢')
    await expect(question).toContainText('xièxie · marked “Still learning” in Flashcards')
    // A skipped answer stays a mistake: the right one is marked in place (nothing is cleared until the review ends).
    await page.getByRole('button', { name: 'Skip' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Skipped' })).toContainText(
      'It stays on your Revision list.',
    )
    const correctAnswer = question.getByRole('button', { name: 'Correct answer: thank you', exact: true })
    await expect(correctAnswer).toHaveClass(/\bis-correct\b/)
    await expect(correctAnswer).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeFocused()
  })

  test('leaving the revision session asks first, in words', async ({ page }) => {
    await signInAmira(page, '/student/practice/review')
    await page.getByRole('button', { name: 'Skip' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Skipped' })).toBeVisible()

    await page.getByRole('button', { name: 'Leave the review' }).click()
    const dialog = await expectLeaveStep(page, 'Leave the review?', 'Leave')
    await expect(dialog).toContainText('Your items stay on the Revision list.')
    await expect(dialog).not.toContainText('learn.')
    await dialog.getByRole('button', { name: 'Leave', exact: true }).click()
    await expect(page).toHaveURL(/\/student\/practice\/revision$/)
    await expect(page.getByRole('region', { name: /^\d+ items to review$/ })).toBeVisible()
  })

  test('finishing the revision session clears a fixed mistake and updates her count', async ({ page }) => {
    await signInAmira(page, '/student/practice/revision')
    const xpBefore = await numberIn(sidebarStatus(page).innerText(), /(\d+) XP/)
    const { today, goal } = await todayAndGoal(page)
    const tab = activities(page).getByRole('link', { name: /^Revision/ })
    await expect(tab).toHaveText(/^Revision\s*\d+$/)
    const total = await numberIn(tab.innerText(), /(\d+)/)

    await page.getByRole('link', { name: 'Start review' }).click()
    await expect(page).toHaveURL(/\/student\/practice\/review$/)
    await expect(page.getByText(`Revision · 1 of ${total}`)).toBeVisible()

    // Leaving an unfinished batch did not rotate 谢谢. Fix it and skip the remaining ones.
    const firstQuestion = page.getByRole('region', { name: 'Select the correct meaning' })
    await expect(firstQuestion).toContainText('谢谢')
    await firstQuestion
      .getByRole('list', { name: 'Answers' })
      .getByRole('button', { name: 'thank you', exact: true })
      .click()
    await page.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Correct!' })).toBeVisible()
    await page.getByRole('button', { name: total === 1 ? 'Finish the review' : 'Continue', exact: true }).click()

    for (let index = 2; index <= total; index += 1) {
      await expect(page.getByText(`Revision · ${index} of ${total}`)).toBeVisible()
      if (index === total) await expect(firstQuestion).toContainText('你好')
      await page.getByRole('button', { name: 'Skip' }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Skipped' })).toBeVisible()
      await page.getByRole('button', { name: index === total ? 'Finish the review' : 'Continue', exact: true }).click()
    }

    const reviewXp = 10
    const earned = reviewXp + (today < goal && today + reviewXp >= goal ? GOAL_BONUS_XP : 0)
    await passRankUp(page, xpBefore, earned)
    const done = page.getByTestId('review-complete')
    await expect(done.getByRole('heading', { name: 'Review complete!', level: 2 })).toBeVisible()
    await expect(done.getByRole('term')).toHaveText(['XP earned', 'cleared', 'left for later'])
    await expect(done.getByRole('definition')).toHaveText([`+${earned}`, '1', String(total - 1)])

    await page.getByTestId('review-done').click()
    await expect(page).toHaveURL(/\/student\/practice\/revision$/)
    await expect(page.getByRole('region', { name: `${total - 1} items to review` })).toBeVisible()
    await expect(tab).toHaveText(new RegExp(`^Revision\\s*${total - 1}$`))
  })

  test('finishing a batch keeps its first answer when the last mistake was cleared in a different tab', async ({
    page,
    context,
    expectedConsoleErrors,
  }) => {
    await signInAmira(page, '/student/practice/review?source=LEARN')
    await expect(page.getByText('Revision · 1 of 2')).toBeVisible()
    const other = await context.newPage()
    await other.goto('/student/practice/revision?source=LEARN')
    const list = other.getByTestId('revision-row')
    await expect(list).toHaveCount(2)
    await page.getByRole('button', { name: 'yī', exact: true }).click()
    await page.getByTestId('check').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct!')
    await page.getByTestId('continue').click()
    await expect(page.getByText('Revision · 2 of 2')).toBeVisible()
    await list.filter({ hasText: 'correct: pà' }).getByTestId('review-one').click()
    await other.getByRole('button', { name: 'pà', exact: true }).click()
    await other.getByTestId('check').click()
    await other.getByTestId('continue').click()
    await expect(other.getByTestId('review-complete')).toBeVisible()
    await other.getByTestId('review-done').click()
    await expect(list).toHaveCount(1)
    expectedConsoleErrors.push(/^Failed to load resource: the server responded with a status of 404\b/)
    const stale = page.waitForResponse(/\/mistakes\/review\/check$/)
    await page.getByTestId('skip').click()
    expect((await stale).status()).toBe(404)
    await page.getByTestId('review-omit').click()
    const result = page.getByTestId('review-complete')
    await expect(result.getByRole('definition').nth(0)).toHaveText('+0')
    await expect(result.getByRole('definition').nth(1)).toHaveText('1')
    await expect(list).toHaveCount(0)
    await expect(other.getByTestId('start-review')).toHaveCount(0)
  })

  test('Matching lets the learner correct a wrong pair immediately and scores the first try', async ({
    page,
    context,
  }) => {
    await signInAmira(page, '/student/practice/matching')
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Numbers Match')
    await sets.getByRole('link', { name: /^Numbers Match/ }).click()
    await pairWords(page, [['三', 'five']])
    await expect(page.getByTestId('check-bar')).toContainText('Try another meaning for 三')
    await expect(page.getByTestId('practice-counter')).toContainText('0 of 4 paired')
    // The mistake must already be saved, even if the learner leaves without finishing this set.
    const reviewTab = await context.newPage()
    await reviewTab.goto('/student/practice/revision')
    await expect(reviewTab.getByTestId('revision-row').filter({ hasText: 'What does 三 mean?' })).toContainText(
      'You answered five · correct: three',
    )
    await reviewTab.close()
    await page.getByTestId('meaning-three').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct! 三 — three')
    await pairWords(page, [
      ['五', 'five'],
      ['八', 'eight'],
      ['十', 'ten'],
    ])
    await expect(page.getByTestId('check-bar')).toContainText('3 of 4 correct on the first try')
    await page.getByTestId('continue').click()
    const result = page.getByTestId('set-done')
    await expect(result).toContainText('3 of 4 correct on the first try')
    await expect(result).toContainText('1 item saved to Revision.')
    await activities(page)
      .getByRole('link', { name: /^Revision/ })
      .click()
    const mistake = page.getByTestId('revision-row').filter({ hasText: 'What does 三 mean?' })
    await expect(mistake).toHaveCount(1)
    await expect(mistake).toContainText('You answered five · correct: three')
  })

  test('Matching reveals a pair after three misses and keeps one entry in Revision', async ({
    page,
    expectedConsoleErrors,
  }) => {
    await signInAmira(page, '/student/practice/matching')
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Family Words')
    await sets.getByRole('link', { name: /^Family Words/ }).click()
    const counter = page.getByTestId('practice-counter')
    const feedback = page.getByTestId('check-bar')
    await pairWords(page, [['爸爸', 'mum']])
    await expect(counter).toContainText('2 tries left')
    await expect(feedback).toContainText('Saved to Revision.')
    await page.getByTestId('meaning-older brother').click()
    await expect(counter).toContainText('1 try left')
    await expect(feedback).toContainText('Try another meaning for 爸爸')
    // Drop only the response to the third miss. The retry must recover it without recording a fourth guess.
    expectedConsoleErrors.push(CONNECTION_RESET)
    const checks: (string | null)[] = []
    await page.route('**/api/v1/students/practice/matching/sets/*/check?*', async (route) => {
      checks.push(new URL(route.request().url()).searchParams.get('operationId'))
      if (checks.length > 1) return route.continue()
      const receipt = await route.fetch()
      expect(receipt.status()).toBe(200)
      await route.abort('connectionreset')
    })
    await page.getByTestId('meaning-younger sister').click()
    await expect(page.getByRole('alert')).toContainText('We couldn’t confirm your practice was saved.')
    await expect(counter).toContainText('1 try left')
    await expect(feedback).toHaveCount(0)
    await page.getByTestId('retry-pair').click()
    await expect(feedback).toContainText('Answer shown · 爸爸 — dad')
    expect(checks).toHaveLength(2)
    expect(checks[0]).toBeTruthy()
    expect(checks[1]).toBe(checks[0])
    await expect(counter).toContainText('1 of 4 paired')
    await expect(page.getByTestId('meaning-dad')).toBeDisabled()
    await expect(page.getByTestId('meaning-dad')).toHaveAccessibleName('dad, paired with 爸爸 — Answer shown')
    await pairWords(page, [
      ['妈妈', 'mum'],
      ['哥哥', 'older brother'],
      ['妹妹', 'younger sister'],
    ])
    await page.getByTestId('continue').click()
    await expect(page.getByTestId('set-done')).toContainText('3 of 4 correct on the first try')
    await activities(page)
      .getByRole('link', { name: /^Revision/ })
      .click()
    const mistake = page.getByTestId('revision-row').filter({ hasText: 'What does 爸爸 mean?' })
    await expect(mistake).toHaveCount(1)
    await expect(mistake).toContainText('You answered younger sister · correct: dad')
    const review = page.waitForResponse(/\/mistakes\/review\?/)
    await mistake.getByTestId('review-one').click()
    expect((await (await review).json()).data.context[0].wrongCount).toBe(3)
  })

  test('Matching keeps each word’s tries separate and resets them only for a new run', async ({ page }) => {
    await signInAmira(page, '/student/practice/matching')
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Colours')
    await sets.getByRole('link', { name: /^Colours/ }).click()
    const counter = page.getByTestId('practice-counter')
    await pairWords(page, [['红色', 'white']])
    await expect(counter).toContainText('红色 · 2 tries left')
    await pairWords(page, [['黑色', 'blue']])
    await expect(counter).toContainText('黑色 · 2 tries left')
    await pairWords(page, [['红色', 'black']])
    await expect(counter).toContainText('红色 · 1 try left')
    await page.getByTestId('meaning-red').click()
    await expect(page.getByTestId('check-bar')).toContainText('Correct! 红色 — red')
    await expect(page.getByTestId('meaning-red')).toHaveAccessibleName('red, paired with 红色 — correct pair')
    await pairWords(page, [['黑色', 'white']])
    await expect(counter).toContainText('黑色 · 1 try left')
    await activities(page)
      .getByRole('link', { name: /^Revision/ })
      .click()
    const leave = await expectLeaveStep(page, 'Leave this set?', 'Leave')
    await leave.getByRole('button', { name: 'Leave', exact: true }).click()
    const revisionRows = page.getByTestId('revision-row')
    await expect(revisionRows.filter({ hasText: 'What does 红色 mean?' })).toHaveCount(1)
    await expect(revisionRows.filter({ hasText: 'What does 黑色 mean?' })).toHaveCount(1)
    await activities(page)
      .getByRole('link', { name: /^Matching/ })
      .click()
    await sets.getByRole('searchbox').fill('Colours')
    await sets.getByRole('link', { name: /^Colours/ }).click()
    await page.getByRole('list', { name: 'Words' }).getByRole('button', { name: /黑色/ }).click()
    await expect(counter).toContainText('0 of 4 paired · 黑色 · 3 tries left')
  })

  test('Matching keeps a newer miss when another tab finishes an old review and reopens a cleared word', async ({
    page,
    context,
  }) => {
    await signInAmira(page, '/student/practice/matching')
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Numbers Match')
    await sets.getByRole('link', { name: /^Numbers Match/ }).click()
    const counter = page.getByTestId('practice-counter')
    const badge = activities(page).getByRole('link', { name: /^Revision/ })
    await expect(badge).toHaveText(/^Revision\s*\d+$/)
    const initial = await numberIn(badge.innerText(), /(\d+)/)
    const waiting = new RegExp(`^Revision\\s*${initial + 1}$`)
    const other = await context.newPage()
    await other.goto('/student/practice/revision?source=PRACTICE')
    const row = other.getByTestId('revision-row').filter({ hasText: 'What does 八 mean?' })
    await expect(other.getByTestId('filter-practice')).toHaveAttribute('aria-pressed', 'true')

    async function answerReview() {
      await row.getByTestId('review-one').click()
      await other.getByRole('button', { name: 'eight', exact: true }).click()
      await other.getByTestId('check').click()
      await expect(other.getByTestId('check-bar')).toContainText('Correct!')
    }

    await pairWords(page, [['八', 'five']])
    await expect(badge).toHaveText(waiting)
    await expect(row).toContainText('You answered five · correct: eight')
    await answerReview()

    // Deliberately choose the same pair again. This is a new attempt, unlike retrying a lost response.
    await pairWords(page, [['八', 'five']])
    await expect(counter).toContainText('八 · 1 try left')
    await other.getByTestId('continue').click()
    const result = other.getByTestId('review-complete')
    await expect(result).toContainText('One answer changed elsewhere and still needs review.')
    await expect(result.getByRole('definition').nth(1)).toHaveText('0')
    await other.getByTestId('review-done').click()
    await expect(row).toHaveCount(1)
    await expect(badge).toHaveText(waiting)

    await answerReview()
    await other.getByTestId('continue').click()
    await expect(result.getByRole('definition').nth(1)).toHaveText('1')
    await other.getByTestId('review-done').click()
    await expect(badge).toHaveText(new RegExp(`^Revision\\s*${initial}$`))
    await expect(other.getByTestId('filter-practice')).toHaveAttribute('aria-pressed', 'true')
    await expect(row).toHaveCount(0)

    // Reviewing in another tab doesn't reset this run's last try.
    await expect(counter).toContainText('八 · 1 try left')
    await page.getByTestId('meaning-ten').click()
    await expect(page.getByTestId('check-bar')).toContainText('Answer shown · 八 — eight')
    await expect(badge).toHaveText(waiting)
    await expect(row).toContainText('You answered ten · correct: eight')
    const review = other.waitForResponse(/\/mistakes\/review\?/)
    await row.getByTestId('review-one').click()
    expect((await (await review).json()).data.context[0].wrongCount).toBe(3)
  })

  test('Matching recovers a correct third try and completion without losing either miss', async ({
    page,
    expectedConsoleErrors,
  }) => {
    await signInAmira(page, '/student/practice/matching')
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Numbers Match')
    await sets.getByRole('link', { name: /^Numbers Match/ }).click()
    const counter = page.getByTestId('practice-counter')
    const feedback = page.getByTestId('check-bar')
    await pairWords(page, [['五', 'three']])
    await expect(counter).toContainText('五 · 2 tries left')
    await page.getByTestId('meaning-ten').click()
    await expect(counter).toContainText('五 · 1 try left')

    // Let the server commit both writes but drop their first replies.
    expectedConsoleErrors.push(CONNECTION_RESET)
    const firstAttempts = new Map<string, string>()
    await page.route(/\/practice\/matching\/sets\/\d+\/(check|complete)\?/, async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname.endsWith('/check') && request.postDataJSON().answer !== 'five') return route.continue()
      const id = url.searchParams.get('operationId')
      expect(id).toBeTruthy()
      const operation = JSON.stringify([id, request.postDataJSON()])
      if (firstAttempts.has(url.pathname)) {
        expect(operation).toBe(firstAttempts.get(url.pathname))
        return route.continue()
      }
      firstAttempts.set(url.pathname, operation)
      const receipt = await route.fetch()
      expect(receipt.status()).toBe(200)
      await route.abort('connectionreset')
    })
    await page.getByTestId('meaning-five').click()
    await expect(counter).toContainText('五 · 1 try left')
    await page.getByTestId('retry-pair').click()
    await expect(feedback).toContainText('Correct! 五 — five')
    await expect(page.getByTestId('meaning-five')).toHaveAccessibleName('five, paired with 五 — correct pair')
    await pairWords(page, [
      ['三', 'three'],
      ['八', 'eight'],
      ['十', 'ten'],
    ])
    await expect(feedback).toContainText('3 of 4 correct on the first try')
    await page.getByTestId('continue').click()
    await expect(page.getByRole('alert')).toContainText('We couldn’t confirm your practice was saved.')
    await page.getByTestId('continue').click()
    await expect(page.getByTestId('set-done')).toContainText('3 of 4 correct on the first try')
    await expect(page.getByTestId('set-done')).toContainText('1 item saved to Revision.')

    await activities(page)
      .getByRole('link', { name: /^Revision/ })
      .click()
    const row = page.getByTestId('revision-row').filter({ hasText: 'What does 五 mean?' })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('You answered ten · correct: five')
    const review = page.waitForResponse(/\/mistakes\/review\?/)
    await row.getByTestId('review-one').click()
    expect((await (await review).json()).data.context[0].wrongCount).toBe(2)
  })

  test('Matching keeps feedback in view on a 30-pair board', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 720 })
    await signInAmira(page, '/student/practice/matching')
    // Extend the display to the largest allowed set. Only real, seeded pairs go to the grading endpoint.
    await page.route(/\/practice\/matching\/sets\/\d+$/, async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      const extra = Array.from({ length: 26 }, (_, i) => ({ key: `extra-${i}`, hanzi: `词语${i}`, pinyin: 'cíyǔ' }))
      body.data.items.unshift(...extra)
      body.data.matchingChoices.unshift(...extra.map((item) => item.key))
      await route.fulfill({ response, json: body })
    })
    const sets = page.getByRole('navigation', { name: 'Practice sets' })
    await sets.getByRole('searchbox').fill('Places on Campus')
    await sets.getByRole('link', { name: /^Places on Campus/ }).click()
    const counter = page.getByTestId('practice-counter')
    const feedback = page.getByTestId('check-bar')
    await expect(counter).toContainText('0 of 30 paired')
    await pairWords(page, [['教室', 'library']])
    await expect(counter).toContainText('教室 · 2 tries left')
    await expect(feedback).toBeInViewport({ ratio: 1 })
    await expect(counter).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('meaning-library')).toBeInViewport({ ratio: 1 })
    await page.getByTestId('meaning-canteen').click()
    await expect(counter).toContainText('教室 · 1 try left')
    await page.getByTestId('meaning-dormitory').click()
    await expect(feedback).toContainText('Answer shown · 教室 — classroom')
    await expect(feedback).toBeInViewport({ ratio: 1 })
    await expect(counter).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('meaning-dormitory')).toBeInViewport({ ratio: 1 })
  })
})
