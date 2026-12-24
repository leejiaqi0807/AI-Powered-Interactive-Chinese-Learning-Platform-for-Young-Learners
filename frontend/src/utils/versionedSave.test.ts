import { describe, expect, it, vi } from 'vitest'

import { holdsFields, versionedSave } from './versionedSave'

interface Stored {
  revision: string
  text: string
}
const LOST = { request: {}, code: 'ERR_NETWORK' }
const REFUSED = { response: { status: 409 } }

function setup() {
  const read = vi.fn<() => Promise<Stored>>()
  const submit = vi.fn<(text: string, revision: string) => Promise<Stored>>()
  const save = versionedSave<Stored, string>(read, (stored, sent) => stored.text === sent)
  const send = (text: string) => save.send(text, (own) => submit(text, own?.revision ?? 'first'))
  return { read, submit, send, reset: save.reset }
}

describe('versionedSave', () => {
  it('goes on from its own save whose answer was lost, instead of taking it for somebody else’s', async () => {
    const { read, submit, send } = setup()
    submit
      .mockRejectedValueOnce(LOST)
      .mockRejectedValueOnce(LOST)
      .mockRejectedValueOnce(REFUSED)
      .mockResolvedValueOnce({ revision: 'third', text: 'One, two and three' })
    // Nobody knows which of the two arrived: it was the first one.
    await expect(send('One')).rejects.toBe(LOST)
    await expect(send('One and two')).rejects.toBe(LOST)
    read.mockResolvedValue({ revision: 'second', text: 'One' })

    await expect(send('One, two and three')).resolves.toMatchObject({ revision: 'third' })
    expect(submit.mock.calls.slice(2)).toEqual([
      ['One, two and three', 'first'],
      ['One, two and three', 'second'],
    ])

    // A confirmed save settles it: a later refusal is somebody else's change again.
    submit.mockRejectedValueOnce(REFUSED)
    await expect(send('Four')).rejects.toBe(REFUSED)
    expect(read).toHaveBeenCalledOnce()
  })

  it.each([
    ['the record holds something else', async () => ({ revision: 'second', text: 'Written by a colleague' })],
    ['the record cannot be read', async () => Promise.reject(new Error('offline'))],
  ])('keeps the refusal when %s', async (_, stored) => {
    const { read, submit, send } = setup()
    submit.mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    read.mockImplementation(stored)
    await expect(send('One')).rejects.toBe(LOST)
    await expect(send('One and two')).rejects.toBe(REFUSED)
    expect(submit).toHaveBeenCalledTimes(2)
  })

  it('does not look into another record for what was sent for the one before', async () => {
    const { read, submit, send, reset } = setup()
    submit.mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    await expect(send('One')).rejects.toBe(LOST)
    reset()
    await expect(send('One')).rejects.toBe(REFUSED)
    expect(read).not.toHaveBeenCalled()
  })
})

describe('holdsFields', () => {
  const stored = {
    id: 4,
    title: 'Ordering food',
    level: null,
    items: [{ hanzi: '米饭', pinyin: 'mǐfàn', example: null, options: [] }],
  }

  it('compares the fields that were sent as the server keeps them', () => {
    expect(
      holdsFields(stored, {
        title: '  Ordering   food ',
        level: null,
        items: [{ example: ' ', hanzi: '米饭', options: [], pinyin: 'mǐfàn' }],
      }),
    ).toBe(true)
  })

  it.each([{ title: 'Ordering' }, { level: 1 }, { items: [] }, { items: [...stored.items, ...stored.items] }])(
    'sees a difference in %j',
    (sent) => {
      expect(holdsFields(stored, sent)).toBe(false)
    },
  )
})
