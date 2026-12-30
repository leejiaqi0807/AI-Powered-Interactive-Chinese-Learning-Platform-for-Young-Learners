import { describe, expect, it, vi } from 'vitest'

import { safeGetItem, safeRemoveItem, safeSetItem, sessionOwner } from './storage'

function refuse(): never {
  throw new Error('blocked')
}

function expectQuietFailure(): void {
  expect(safeGetItem('key')).toBeNull()
  expect(() => safeSetItem('key', 'value')).not.toThrow()
  expect(() => safeRemoveItem('key')).not.toThrow()
}

describe('safe storage helpers', () => {
  it('parses sessionOwner only for positive safe integer ids or explicit null sign-out', () => {
    expect(sessionOwner(JSON.stringify({ userId: 42 }))).toBe(42)
    expect(sessionOwner(JSON.stringify({ userId: null }))).toBeNull()
    expect(sessionOwner(JSON.stringify({ userId: 0 }))).toBeUndefined()
    expect(sessionOwner(JSON.stringify({ userId: -5 }))).toBeUndefined()
    expect(sessionOwner(JSON.stringify({ userId: 1.5 }))).toBeUndefined()
    expect(sessionOwner(JSON.stringify({ userId: '42' }))).toBeUndefined()
    expect(sessionOwner('not-json')).toBeUndefined()
    expect(sessionOwner(null)).toBeUndefined()
  })

  it('no-ops safely when browser storage is unavailable', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(refuse)
    expectQuietFailure()
  })

  it('swallows storage calls that throw', () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(refuse)
    }
    expectQuietFailure()
  })
})
