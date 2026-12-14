import { afterEach, describe, expect, it } from 'vitest'

import { setAccessToken } from '@/api/http'
import { withSetup } from '@/test/helpers'

import { useStaleGuard } from './useStaleGuard'

describe('useStaleGuard', () => {
  afterEach(() => setAccessToken(null))

  it('stays fresh while mounted in the same auth session', () => {
    const { result: guardRequest } = withSetup(() => useStaleGuard())
    const isStale = guardRequest()
    expect(isStale()).toBe(false)
    expect(isStale()).toBe(false)
  })

  it('turns stale once the auth session changes after the request started', () => {
    const { result: guardRequest } = withSetup(() => useStaleGuard())
    const isStale = guardRequest()
    setAccessToken('next-session')
    expect(isStale()).toBe(true)
    // A request started in the new session is fresh again.
    expect(guardRequest()()).toBe(false)
  })

  it('turns stale once the component unmounts', () => {
    const { result: guardRequest, wrapper } = withSetup(() => useStaleGuard())
    const isStale = guardRequest()
    wrapper.unmount()
    expect(isStale()).toBe(true)
  })

  it('captures the session when called, not when the guard was set up', () => {
    const { result: guardRequest } = withSetup(() => useStaleGuard())
    setAccessToken('signed-in')
    const isStale = guardRequest()
    expect(isStale()).toBe(false)
  })
})
