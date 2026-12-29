import { nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { withSetup } from '@/test/helpers'
import { hintSettings } from '@/test/learnFixtures'

import { useHintOffer } from './useHintOffer'

describe('useHintOffer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  function offerHint() {
    const settings = ref(hintSettings())
    const itemKey = ref(1)
    const open = ref(true)
    const { result } = withSetup(() => useHintOffer({ settings, itemKey, open }))
    return { settings, itemKey, open, offered: result.offered }
  }

  it('waits for the delay, and again for the next item', async () => {
    const { offered, itemKey } = offerHint()
    vi.advanceTimersByTime(14_000)
    expect(offered.value).toBe(false)
    vi.advanceTimersByTime(1_000)
    expect(offered.value).toBe(true)
    itemKey.value = 2
    await nextTick()
    expect(offered.value).toBe(false)
  })

  it('stops waiting while no hint can be given, and starts again afterwards', async () => {
    const { offered, open } = offerHint()
    vi.advanceTimersByTime(10_000)
    open.value = false
    await nextTick()
    vi.advanceTimersByTime(15_000)
    expect(offered.value).toBe(false)
    open.value = true
    await nextTick()
    vi.advanceTimersByTime(14_000)
    expect(offered.value).toBe(false)
    vi.advanceTimersByTime(1_000)
    expect(offered.value).toBe(true)
  })

  it('keeps the offer when the same settings are read again, and follows a real change', async () => {
    const { offered, settings } = offerHint()
    vi.advanceTimersByTime(10_000)
    settings.value = { ...settings.value }
    await nextTick()
    // The wait goes on where it was.
    vi.advanceTimersByTime(5_000)
    expect(offered.value).toBe(true)
    settings.value = { ...settings.value }
    await nextTick()
    expect(offered.value).toBe(true)

    settings.value = { ...settings.value, mode: 'OFF' }
    await nextTick()
    expect(offered.value).toBe(false)
    settings.value = { ...settings.value, mode: 'ON_REQUEST' }
    await nextTick()
    expect(offered.value).toBe(true)
  })
})
