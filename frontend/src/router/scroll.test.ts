import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

import { router } from '.'

const scroll = router.options.scrollBehavior!
const at = (fullPath: string) => router.resolve(fullPath) as unknown as RouteLocationNormalizedLoaded

describe('scrollBehavior', () => {
  afterEach(() => document.body.replaceChildren())

  it('uses the current header inset and motion preference on each anchor visit', () => {
    const section = document.createElement('section')
    section.id = 'help'
    document.body.append(section)
    const target = at('/#help')
    const from = at('/')
    const style = vi.spyOn(window, 'getComputedStyle')
    style.mockReturnValue({ scrollPaddingTop: '64.5px' } as CSSStyleDeclaration)
    const media = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('matchMedia', media)
    expect(scroll(target, from, null)).toEqual({ el: '#help', top: 64.5, behavior: 'auto' })
    expect(media).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')

    style.mockReturnValue({ scrollPaddingTop: 'auto' } as CSSStyleDeclaration)
    media.mockReturnValue({ matches: false })
    expect(scroll(target, from, null)).toEqual({ el: '#help', top: 0, behavior: 'smooth' })
  })

  it('scrolls to a section again when its link is clicked a second time', () => {
    const section = document.createElement('section')
    section.id = 'how-it-works'
    document.body.append(section)
    const landing = at('/#how-it-works')

    // The router passes the current location twice for a repeated click.
    expect(scroll(landing, landing, null)).toMatchObject({ el: '#how-it-works' })
    // A change of the query alone, or the link to the page itself, leaves the page where it is.
    expect(scroll(at('/?tab=1#how-it-works'), landing, null)).toBe(false)
    const help = at('/help')
    expect(scroll(help, help, null)).toBe(false)
    expect(scroll(help, landing, null)).toEqual({ top: 0 })
  })
})
