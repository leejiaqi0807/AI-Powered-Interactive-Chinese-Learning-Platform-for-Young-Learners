import { describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'

import { retryableSubmission } from './retryableSubmission'

describe('retryableSubmission', () => {
  it('reuses an unacknowledged intent and starts a new one after success or a session change', async () => {
    const intent = retryableSubmission()
    const ids: string[] = []
    const attempt = async (id: string) => {
      ids.push(id)
      if (ids.length === 1 || ids.length === 3) throw new Error('Connection interrupted')
      return true
    }
    await expect(intent.send(['set', 1], attempt)).rejects.toThrow()
    await expect(intent.send(['set', 1], attempt)).resolves.toBe(true)
    await expect(intent.send(['set', 1], attempt)).rejects.toThrow()
    setAccessToken(null)
    await expect(intent.send(['set', 1], attempt)).resolves.toBe(true)
    expect(ids[1]).toBe(ids[0])
    expect(new Set(ids)).toHaveProperty('size', 3)
  })

  it('generates distinct v4 IDs on HTTP where only getRandomValues is available', async () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto)
    vi.stubGlobal('crypto', { getRandomValues })
    try {
      const intent = retryableSubmission()
      const ids: string[] = []
      const interrupted = async (id: string) => {
        ids.push(id)
        throw new Error('Interrupted')
      }
      await expect(intent.send('first answer', interrupted)).rejects.toThrow()
      await expect(intent.send('different answer', interrupted)).rejects.toThrow()
      expect(ids[0]).not.toBe(ids[1])
      for (const id of ids) expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
