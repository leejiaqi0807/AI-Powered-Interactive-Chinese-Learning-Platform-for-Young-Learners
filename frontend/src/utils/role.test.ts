import { describe, expect, it } from 'vitest'

import { defaultRouteForRole, mayOpenPage } from './role'

describe('mayOpenPage', () => {
  it('opens a page without roles to everyone and any other to an account with one of its roles', () => {
    expect(mayOpenPage(undefined, [])).toBe(true)
    expect(mayOpenPage([], ['STUDENT'])).toBe(true)
    expect(mayOpenPage(['STUDENT'], ['ADMIN', 'STUDENT'])).toBe(true)
    expect(mayOpenPage(['ADMIN'], ['STUDENT'])).toBe(false)
    expect(mayOpenPage(['STUDENT'], [])).toBe(false)
  })
})

describe('defaultRouteForRole', () => {
  it.each([
    ['STUDENT', '/student/home'],
    ['ADMIN', '/admin/dashboard'],
    [null, '/'],
  ] as const)('routes %s to %s', (role, route) => {
    expect(defaultRouteForRole(role)).toBe(route)
  })
})
