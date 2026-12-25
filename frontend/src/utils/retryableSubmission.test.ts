import { describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'

import { deferred } from '@/test/helpers'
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

  it('keeps a newer attempt and other records independent of a late success', async () => {
    const submission = retryableSubmission<{ body: string; cursor: number }>('session', {
      keyOf: ({ body }) => body,
    })
    const first = deferred<void>()
    const send = vi.fn().mockReturnValueOnce(first.promise).mockRejectedValue(new Error('Lost response'))
    const old = submission.send({ body: 'Earlier', cursor: 1 }, send, 10)
    const retry = (id: number, cursor: number) =>
      expect(submission.send({ body: 'Reply', cursor }, send, id)).rejects.toThrow('Lost response')

    await retry(10, 2)
    await retry(20, 3)
    first.resolve()
    await old
    await retry(10, 4)
    await retry(20, 5)

    expect(send.mock.calls[1]![0]).not.toBe(send.mock.calls[2]![0])
    expect(send.mock.calls.slice(3)).toEqual(send.mock.calls.slice(1, 3))
  })

  it('generates distinct v4 IDs on HTTP where only getRandomValues is available', async () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto)
    vi.stubGlobal('crypto', { getRandomValues })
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
  })
})
