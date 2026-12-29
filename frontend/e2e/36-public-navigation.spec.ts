import { E2E_ACCOUNTS } from './accounts'
import { expect, requiredAttribute, sidebar, signIn, signOut, switchLanguage, test } from './support'

test('every public navigation and footer destination reaches its sections and the contact form validates in place', async ({
  page,
}) => {
  await page.goto('/')
  for (const path of ['/classes', '/#how-it-works', '/help']) {
    const link = page.locator('.public-nav-links a[href="' + path + '"]')
    await link.click()
    await expect(page).toHaveURL(path)
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(page.locator(path.includes('#') ? '#how-it-works' : 'main h1')).toBeInViewport()
  }
  for (const path of ['/help#contact', '/terms', '/privacy', '/responsible-ai', '/safety']) {
    await page.locator('.public-brand').click()
    await expect(page).toHaveURL('/')
    await page.locator('footer a[href="' + path + '"]').click()
    await expect(page).toHaveURL(path)
    if (path.includes('#')) await expect(page.locator('#contact')).toBeFocused()
    const links = page.locator('.public-rail-link')
    await expect(links.first()).toBeVisible()
    for (const link of await links.all()) {
      const hash = await requiredAttribute(link, 'href')
      await link.click()
      await expect(page).toHaveURL(path.split('#')[0] + hash)
      await expect(page.locator(hash)).toBeInViewport()
      await expect(link).toHaveAttribute('aria-current', 'location')
    }
    if (path === '/terms' || path === '/privacy') {
      await page.locator('.legal-body a[href="/help#contact"]').click()
      await expect(page).toHaveURL('/help#contact')
      await expect(page.locator('#contact')).toBeFocused()
      await page.goBack()
      await expect(page.locator('.legal-section').last()).toBeInViewport()
    }
  }
  await page.getByTestId('safety-help-form').click()
  await expect(page.locator('#help-topic')).toHaveValue('SAFETY')
  const send = page.getByTestId('help-send')
  const email = page.locator('#help-email')
  const message = page.locator('#help-message')
  await send.click()
  await expect(email).toBeFocused()
  await expect(page.locator('#help-email-error')).toBeVisible()
  await expect(page.locator('#help-message-error')).toBeVisible()
  await email.fill('not-an-email')
  await message.fill('   ')
  await message.blur()
  await expect(send).toBeDisabled()
  await switchLanguage(page, '中文')
  await expect(page.locator('#help-email-error')).toHaveText(/邮箱/)
  await expect(page.locator('#help-topic')).toHaveValue('SAFETY')
  await switchLanguage(page, 'EN')
  await email.fill('contact.check@example.test')
  await message.fill('Checking the help form')
  await expect(send).toBeEnabled()
  await message.clear()
  await page.locator('.public-brand').click()
  await expect(page).toHaveURL('/')
})

for (const role of ['admin', 'student'] as const) {
  test(
    role + ' returns from the public catalogue to the correct class and navigates each workspace section',
    async ({ page }) => {
      const isAdmin = role === 'admin'
      const home = isAdmin ? '/admin/dashboard' : '/student/home'
      await signIn(page, E2E_ACCOUNTS[role])
      await expect(page).toHaveURL(home)
      await page.goto('/')
      await page.locator('.landing-hero .btn-accent').click()
      await expect(page).toHaveURL(home)
      await page.goto('/classes')
      await page.getByRole('link', { name: 'Mandarin for Campus Life', exact: true }).click()
      await expect(page.locator('.pub-class-title')).toHaveText('Mandarin for Campus Life')
      const detail = new URL(page.url()).pathname
      await page.locator('.pub-class-actions a').click()
      await expect(page).toHaveURL((isAdmin ? '/admin/content' : '/student') + detail)
      await expect(page.locator('main')).toContainText('Mandarin for Campus Life')
      await page.goBack()
      await expect(page).toHaveURL(detail)
      await page.locator('.public-nav-cta').click()
      await expect(page).toHaveURL(home)
      const links = sidebar(page).locator('.sidebar-link')
      await expect(links).toHaveCount(7)
      for (const link of await links.all()) {
        const path = await requiredAttribute(link, 'href')
        await link.click()
        // Both list-detail pages replace the entry URL once their first row arrives.
        if (path === '/admin/users') {
          const first = page.getByTestId('admin-users-row').first()
          await expect(first.getByRole('button')).toHaveAttribute('aria-current', 'true')
          await expect(page.locator('#admin-users-detail-name')).toHaveText(await first.locator('strong').innerText())
          await expect(page).toHaveURL(/\/admin\/users\?user=[1-9]\d*$/)
        } else if (path === '/admin/support') {
          const first = page.getByTestId('admin-support-item').first()
          await expect(first).toHaveAttribute('aria-current', 'true')
          await expect(page.locator('#admin-support-title')).toContainText(await first.locator('strong').innerText())
          await expect(page).toHaveURL(/\/admin\/support\?request=[1-9]\d*$/)
        } else {
          await expect(page).toHaveURL(
            path === '/student/practice' ? path + '/flashcards' : path === '/student/ai' ? path + '/talk' : path,
          )
        }
        await expect(link).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('main h1').first()).toBeAttached()
      }
      await signOut(page, E2E_ACCOUNTS[role])
    },
  )
}
