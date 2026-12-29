import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import { deferred } from '@/test/helpers'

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
  return { read, submit, send, reset: save.reset, unconfirmed: save.unconfirmed }
}

describe('versionedSave', () => {
  it('goes on from its own save whose answer was lost, instead of taking it for somebody else’s', async () => {
    const { read, submit, send, unconfirmed } = setup()
    submit
      .mockRejectedValueOnce(LOST)
      .mockRejectedValueOnce(LOST)
      .mockRejectedValueOnce(REFUSED)
      .mockResolvedValueOnce({ revision: 'third', text: 'One, two and three' })
    // Nobody knows which of the two arrived: it was the first one.
    expect(unconfirmed.value).toBe(false)
    await expect(send('One')).rejects.toBe(LOST)
    expect(unconfirmed.value).toBe(true)
    await expect(send('One and two')).rejects.toBe(LOST)
    read.mockResolvedValue({ revision: 'second', text: 'One' })

    await expect(send('One, two and three')).resolves.toMatchObject({ revision: 'third' })
    expect(unconfirmed.value).toBe(false)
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

  it.each(['record', 'session'])('forgets unconfirmed saves when the %s changes', async (change) => {
    const { read, submit, send, reset, unconfirmed } = setup()
    submit.mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    read.mockResolvedValue({ revision: 'second', text: 'One' })
    await expect(send('One')).rejects.toBe(LOST)
    if (change === 'record') reset()
    else setAccessToken(null)
    await expect(send('One')).rejects.toBe(REFUSED)
    expect(unconfirmed.value).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })

  it('ignores a late failure from a previous record when deciding whether to retry', async () => {
    const { read, submit, send, reset } = setup()
    const previous = deferred<Stored>()
    submit.mockReturnValueOnce(previous.promise).mockRejectedValueOnce(REFUSED)
    read.mockResolvedValue({ revision: 'second', text: 'One' })
    const oldSave = send('One')
    reset()
    previous.reject(LOST)
    await expect(oldSave).rejects.toBe(LOST)

    await expect(send('Two')).rejects.toBe(REFUSED)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps the new record’s lost save when the previous record is acknowledged late', async () => {
    const { read, submit, send, reset } = setup()
    const previous = deferred<Stored>()
    submit.mockReturnValueOnce(previous.promise).mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    const oldSave = send('One')
    reset()
    await expect(send('Two')).rejects.toBe(LOST)
    previous.resolve({ revision: 'old', text: 'One' })
    await oldSave

    read.mockResolvedValue({ revision: 'second', text: 'Two' })
    submit.mockResolvedValueOnce({ revision: 'third', text: 'Three' })
    await expect(send('Three')).resolves.toMatchObject({ revision: 'third' })
    expect(submit).toHaveBeenLastCalledWith('Three', 'second')
  })

  it.each(['record', 'session'])('never retries after the %s changes during readback', async (change) => {
    const { read, submit, send, reset } = setup()
    const latest = deferred<Stored>()
    read.mockReturnValueOnce(latest.promise)
    submit.mockRejectedValueOnce(LOST).mockRejectedValueOnce(REFUSED)
    await expect(send('One')).rejects.toBe(LOST)
    const pending = send('Two')
    await flushPromises()
    expect(read).toHaveBeenCalledOnce()
    if (change === 'record') {
      reset()
      // The new, unrelated record can have the very same text.
      submit.mockRejectedValueOnce(LOST)
      await expect(send('One')).rejects.toBe(LOST)
    } else {
      setAccessToken(null)
    }
    latest.resolve({ revision: 'second', text: 'One' })

    await expect(pending).rejects.toBe(REFUSED)
    expect(submit).not.toHaveBeenCalledWith('Two', 'second')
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
        title: '  Ordering food ',
        level: null,
        items: [{ example: ' ', hanzi: '米饭', options: [], pinyin: 'mǐfàn' }],
      }),
    ).toBe(true)
  })

  it.each([
    { title: 'Ordering' },
    { title: 'Ordering   food' },
    { title: 'Ordering\nfood' },
    { level: 1 },
    { items: [] },
    { items: [...stored.items, ...stored.items] },
  ])('sees a difference in %j', (sent) => {
    expect(holdsFields(stored, sent)).toBe(false)
  })
})
