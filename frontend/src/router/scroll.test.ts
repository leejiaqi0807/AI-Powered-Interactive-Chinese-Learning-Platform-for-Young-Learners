import { afterEach, describe, expect, it } from 'vitest'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

import { router } from '.'

const scroll = router.options.scrollBehavior!
const at = (fullPath: string) => router.resolve(fullPath) as unknown as RouteLocationNormalizedLoaded

describe('scrollBehavior', () => {
  afterEach(() => document.body.replaceChildren())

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
