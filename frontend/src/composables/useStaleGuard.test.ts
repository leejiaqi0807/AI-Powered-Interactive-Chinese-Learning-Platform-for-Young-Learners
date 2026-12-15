import { afterEach, describe, expect, it } from 'vitest'

import { setAccessToken } from '@/api/http'
import { withSetup } from '@/test/helpers'

import { useStaleGuard } from './useStaleGuard'

describe('useStaleGuard', () => {
  afterEach(() => setAccessToken(null))

  it('stays fresh while mounted in the same auth session', () => {
    const { guardRequest } = withSetup(useStaleGuard).result
    const isStale = guardRequest()
    expect(isStale()).toBe(false)
  })

  it('turns stale once the auth session changes after the request started', () => {
    const { guardRequest } = withSetup(useStaleGuard).result
    const isStale = guardRequest()
    setAccessToken('next-session')
    expect(isStale()).toBe(true)
    // A request started in the new session is fresh again.
    expect(guardRequest()()).toBe(false)
  })

  it('turns stale once the component unmounts', () => {
    const { result, wrapper } = withSetup(useStaleGuard)
    const { guardRequest, isUnmounted } = result
    const isStale = guardRequest()
    expect(isUnmounted()).toBe(false)
    wrapper.unmount()
    expect(isUnmounted()).toBe(true)
    expect(isStale()).toBe(true)
  })

  it('captures the session when called, not when the guard was set up', () => {
    const { guardRequest } = withSetup(useStaleGuard).result
    setAccessToken('signed-in')
    const isStale = guardRequest()
    expect(isStale()).toBe(false)
  })
})
