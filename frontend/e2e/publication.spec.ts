import path from 'node:path'
import type { Locator, Page } from '@playwright/test'

import { E2E_ACCOUNTS, NEW_STUDENT_PASSWORD } from './accounts'
import { expect, registerStudent, requireFixture, signIn, signOut, test } from './support'

const course = 'Mandarin at the weekend market'
const words = [
  ['茶', 'chá', 'tea'],
  ['水', 'shuǐ', 'water'],
  ['米', 'mǐ', 'rice'],
  ['鱼', 'yú', 'fish'],
] as const

async function fillWord(row: Locator, word: (typeof words)[number]) {
  for (const [column, value] of word.entries()) await row.locator('input').nth(column).fill(value)
}

async function addLesson(page: Page, index: number) {
  const word = requireFixture(words[index], 'lesson word')
  const other = requireFixture(words[(index + 1) % words.length], 'paired word')
  const [hanzi, pinyin, meaning] = word
  const [otherHanzi, otherPinyin, otherMeaning] = other
  const title = 'Buying ' + meaning
  await page
    .getByTestId('class-unit')
    .nth(Math.floor(index / 2))
    .locator('.class-unit-add button')
    .click()
  const dialog = page.getByTestId('unit-dialog')
  await dialog.getByRole('textbox').fill(title)
  await dialog.getByTestId('unit-dialog-confirm').click()
  await expect(page.locator('#lesson-title')).toHaveValue(title)
  const phrase = page.locator('.lesson-phrases [data-row-item]')
  await page.locator('section[aria-labelledby="lesson-phrases-title"] .section-header button').click()
  await fillWord(phrase.first(), word)
  await page.getByTestId('save-draft').click()
  await expect(page.locator('#lesson-video-file')).toBeEnabled()
  await expect(page.getByTestId('save-draft')).toBeDisabled()
  await page.locator('#lesson-video-file').setInputFiles(path.resolve('e2e/fixtures/Playback.webm'))
  await expect(page.locator('.lesson-video-file')).toContainText('Playback')
  await page.getByRole('link', { name: /^Activities/ }).click()
  const drawer = page.getByTestId('activity-drawer')
  for (const [position, activity] of ['Review', 'Trace', 'Match'].entries()) {
    const slot = position + 1
    const add = page.getByTestId('add-activity-' + slot)
    await add.click()
    const rows = drawer.locator('[data-row-item]')
    if (index === 0 && slot === 1) {
      await drawer.getByRole('button', { name: 'Cancel' }).click()
      await expect(drawer).toBeHidden()
      await add.click()
      await drawer.locator('.lesson-rows-head button').click()
      await expect(rows).toHaveCount(2)
      await rows.last().locator('[data-row-remove]').click()
      await expect(rows).toHaveCount(1)
    }
    await drawer.getByTestId('activity-title').fill(activity + ' ' + meaning)
    await fillWord(rows.first(), word)
    if (activity === 'Match') await fillWord(rows.nth(1), other)
    await drawer.getByRole('button', { name: 'Save activity' }).click()
    await expect(drawer).toBeHidden()
  }
  await page.getByRole('link', { name: /^Quiz/ }).click()
  const prompts = [
    [`${hanzi} means ${meaning}.`, true],
    [`${hanzi} is pronounced ${otherPinyin}.`, false],
    [`${otherHanzi} means ${meaning}.`, false],
    [`${pinyin} is the reading of ${hanzi}.`, true],
    [`${otherHanzi} means ${otherMeaning}.`, true],
  ] as const
  const explanation = word.join(' · ') + ' / ' + other.join(' · ')
  const editor = page.getByRole('dialog')
  for (const [i, [prompt, correct]] of prompts.entries()) {
    await page.getByTestId(i === 0 ? 'add-first-question' : 'add-question').click()
    await editor.locator('select').selectOption('TRUE_FALSE')
    await editor.locator('textarea[id$="-text"]').fill(prompt)
    await editor.locator('textarea[id$="-explanation"]').fill(explanation)
    await editor
      .getByRole('radio')
      .nth(correct ? 0 : 1)
      .check()
    await page.getByTestId('question-save').click()
    await expect(page.getByTestId('quiz-question')).toHaveCount(i + 1)
  }
  if (index === 0) {
    const hints = page.getByTestId('quiz-hints')
    const original = await hints.isChecked()
    await hints.click()
    await expect(hints).toBeChecked({ checked: !original })
    await expect(hints).toBeEnabled()
    await page.reload()
    await expect(hints).toBeChecked({ checked: !original })
  }
  await page.getByTestId('open-publish').click()
  await page.getByTestId('publish-confirm').click()
  await page.getByTestId('open-class').click()
  await expect(page.getByTestId('class-lesson')).toHaveCount(index + 1)
}

test('a new two-unit class stays private until four lessons and class publication, then accepts its first learner', async ({
  page,
  context,
}) => {
  test.setTimeout(180000)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/content')
  await page.getByTestId('admin-classes-new').click()
  const form = page.getByTestId('new-class-dialog')
  await form.getByTestId('class-title').fill(course)
  await form.locator('textarea').fill('Order food and drinks at a weekend market.')
  await form.locator('select[id$="-theme"]').selectOption({ index: 1 })
  await form.locator('select[id$="-best-after"]').selectOption({ index: 1 })
  await form.getByTestId('new-class-create').click()
  await expect(page.locator('h1')).toHaveText(course)
  const id = new URL(page.url()).pathname.split('/').at(-1)
  const publish = page.getByTestId('publish-class')
  for (const [index, title] of ['Drinks', 'Food'].entries()) {
    await page.getByTestId(index ? 'add-unit' : 'add-first-unit').click()
    const dialog = page.getByTestId('unit-dialog')
    await dialog.getByRole('textbox').fill(title)
    await dialog.getByTestId('unit-dialog-confirm').click()
    await expect(page.getByTestId('class-unit')).toHaveCount(index + 1)
  }
  for (const i of words.keys()) {
    await expect(publish).toBeDisabled()
    await addLesson(page, i)
  }
  await publish.click()
  await page.getByTestId('publish-class-dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(publish).toBeEnabled()
  const catalogue = await context.newPage()
  await catalogue.goto('/classes')
  await expect(catalogue.getByText('Everyday Conversations', { exact: true }).first()).toBeVisible()
  await expect(catalogue.getByText(course, { exact: true })).toHaveCount(0)
  await publish.click()
  await page.getByTestId('publish-class-confirm').click()
  await expect(page.getByTestId('archive-class')).toBeVisible()
  await catalogue.reload()
  await expect(catalogue.getByText(course, { exact: true }).first()).toBeVisible()
  await catalogue.close()
  await signOut(page, E2E_ACCOUNTS.admin)
  await registerStudent(page, 'Market Learner', 'market')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/classes/find')
  const card = page.locator('.class-catalogue-card').filter({ hasText: course })
  await expect(card).toContainText('4 lessons')
  await card.getByRole('link').click()
  await expect(page).toHaveURL('/student/classes/' + id)
  await page.getByTestId('join-class').click()
  await expect(page.getByTestId('my-class-next')).toContainText('Buying tea')
  await page.locator('.student-classes-actions .btn-primary').click()
  await expect(page.locator('h1')).toHaveText('Buying tea')
  await expect(page.locator('a.student-lesson-activity')).toHaveCount(3)
  await expect(page.getByTestId('quiz-start')).toBeEnabled()
})

test('a requester can follow up in the same thread after support reopens and answers a closed ticket', async ({
  page,
}) => {
  const name = 'Reopened Request'
  const subject = 'Question about market vocabulary'
  const email = await registerStudent(page, name, 'market-help')
  await expect(page).toHaveURL('/student/setup')
  await page.goto('/student/support')
  await page.locator('#ticket-subject').fill(subject)
  await page.locator('#ticket-body').fill('Which lesson covers drinks?')
  await page.getByTestId('ticket-send').click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  const ticket = new URL(page.url()).searchParams.get('request')
  expect(ticket).toMatch(/^\d+$/)
  await page.getByTestId('ticket-close').click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('ticket-close')).toHaveCount(0)
  const account = { email, name, password: NEW_STUDENT_PASSWORD }
  await signOut(page, account)
  // Learner links use the public number. Open the matching staff record through the queue.
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/support')
  await page.getByTestId('admin-support-tab-solved').click()
  await page
    .getByTestId('admin-support-item')
    .filter({ hasText: '#' + ticket })
    .click()
  const detail = page.getByTestId('admin-support-detail')
  await expect(detail).toContainText(subject)
  await detail.getByTestId('admin-support-reopen').click()
  await detail.getByTestId('admin-support-reply').fill('The first lesson explains how to buy tea.')
  await detail.getByTestId('admin-support-send').click()
  await expect(detail).toContainText('Delivered in Support')
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, account, '/student/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: '#' + ticket })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(page.getByTestId('ticket-title')).toContainText(subject)
  expect(new URL(page.url()).searchParams.get('request')).toBe(ticket)
  await page.locator('#ticket-body').fill('Does it also cover water?')
  await page.getByTestId('ticket-send').click()
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  await signOut(page, account)
  await signIn(page, E2E_ACCOUNTS.admin, '/admin/notifications')
  await page
    .getByTestId('notification-item')
    .filter({ hasText: '#' + ticket })
    .first()
    .getByTestId('notification-open')
    .click()
  await expect(detail).toContainText('Does it also cover water?')
  await detail.getByTestId('admin-support-solve').click()
  await expect(detail.getByTestId('admin-support-reopen')).toBeVisible()
  await signOut(page, E2E_ACCOUNTS.admin)
  await signIn(page, account, '/student/support?request=' + ticket)
  await expect(page.locator('.support-messages li')).toHaveCount(3)
  await expect(page.locator('.support-panel').last()).toContainText('This request is closed.')
  await expect(page.getByTestId('ticket-send')).toBeHidden()
})
