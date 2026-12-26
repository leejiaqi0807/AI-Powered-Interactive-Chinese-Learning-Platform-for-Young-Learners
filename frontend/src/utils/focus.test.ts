import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { restoreFocusIfDropped } from './focus'

const byId = (id: string) => document.getElementById(id)

describe('restoreFocusIfDropped', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <button id="disabled" disabled></button>
      <fieldset disabled><button id="in-disabled-fieldset"></button></fieldset>
      <button id="first"></button>
      <button id="second"></button>`
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('goes to the first control that is there and enabled', async () => {
    const removed = document.createElement('button')
    await restoreFocusIfDropped(() => [
      null,
      removed,
      byId('disabled'),
      byId('in-disabled-fieldset'),
      byId('first'),
      byId('second'),
    ])
    expect(document.activeElement).toBe(byId('first'))
  })

  it('lets a function place the focus', async () => {
    const place = vi.fn()
    await restoreFocusIfDropped(() => [byId('disabled'), place, byId('first')])
    expect(place).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves the focus where the user moved it, and alone once the caller moved on', async () => {
    byId('second')?.focus()
    await restoreFocusIfDropped(() => byId('first'))
    expect(document.activeElement).toBe(byId('second'))

    byId('second')?.blur()
    await restoreFocusIfDropped(
      () => byId('first'),
      () => false,
    )
    expect(document.activeElement).toBe(document.body)
  })
})
