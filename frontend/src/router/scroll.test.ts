import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { START_LOCATION } from 'vue-router'

import { testRouter } from '@/test/routes'

import { router } from '.'

const scroll = router.options.scrollBehavior!

async function at(fullPath: string) {
  const memory = await testRouter(fullPath)
  return memory.currentRoute.value
}

describe('scrollBehavior', () => {
  afterEach(() => document.body.replaceChildren())

  it('uses the current header inset and motion preference on each anchor visit', async () => {
    const section = document.createElement('section')
    section.id = 'help'
    document.body.append(section)
    const target = await at('/#help')
    const from = await at('/')
    const style = document.documentElement.style
    const initialPadding = style.scrollPaddingTop
    onTestFinished(() => {
      style.scrollPaddingTop = initialPadding
    })
    style.scrollPaddingTop = '64.5px'
    const media = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('matchMedia', media)
    expect(scroll(target, from, null)).toEqual({ el: '#help', top: 64.5, behavior: 'auto' })
    expect(media).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')

    style.scrollPaddingTop = 'auto'
    media.mockReturnValue({ matches: false })
    expect(scroll(target, from, null)).toEqual({ el: '#help', top: 0, behavior: 'smooth' })
  })

  it('prefers a valid fragment over stale coordinates on reload and keeps history restoration intact', async () => {
    const contact = document.createElement('section')
    contact.id = 'privacy-contact'
    document.body.append(contact)
    const location = await at('/privacy#privacy-contact')
    const saved = { left: 0, top: 741 }
    expect(scroll(location, START_LOCATION, saved)).toMatchObject({ el: '#privacy-contact', behavior: 'instant' })
    expect(scroll(location, await at('/terms'), saved)).toBe(saved)
    expect(scroll(await at('/privacy'), START_LOCATION, saved)).toBe(saved)
    expect(scroll(await at('/privacy#missing'), START_LOCATION, saved)).toBe(saved)
  })

  it('scrolls to a section again when its link is clicked a second time', async () => {
    const section = document.createElement('section')
    section.id = 'how-it-works'
    document.body.append(section)
    const landing = await at('/#how-it-works')

    // The router passes the current location twice for a repeated click.
    expect(scroll(landing, landing, null)).toMatchObject({ el: '#how-it-works' })
    // Back and Forward preserve the reader's position, even when the URL contains an anchor.
    const saved = { left: 0, top: 420 }
    expect(scroll(landing, landing, saved)).toEqual(saved)
    // A change of the query alone, or the link to the page itself, leaves the page where it is.
    expect(scroll(await at('/?tab=1#how-it-works'), landing, null)).toBe(false)
    const help = await at('/help')
    expect(scroll(help, help, null)).toBe(false)
    expect(scroll(help, landing, null)).toEqual({ top: 0 })
  })
})
