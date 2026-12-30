import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finishChoice, notice, permit, POLICY_VERSION, prompt, purposes } from './privacy'

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), version: 1 }))
vi.mock('./request', () => ({ apiGet: api.get, apiPut: api.put }))
vi.mock('./http', () => ({ getAuthSessionVersion: () => api.version }))

const state = { owner: 27, version: POLICY_VERSION, choices: {} }

describe('Optional processing', () => {
  beforeEach(() => {
    api.version = 1
    api.get.mockResolvedValue(state)
  })

  it.each(purposes)('writes only the requested grant, rereads a refusal in another tab for %s', async (purpose) => {
    api.put.mockResolvedValue({ ...state, choices: { [purpose]: true } })
    const allowed = permit(purpose)
    await flushPromises()
    expect(prompt.value?.purpose).toBe(purpose)
    expect(await permit(purpose)).toBe(false)
    finishChoice(true)
    expect(await allowed).toBe(true)
    expect(api.put).toHaveBeenCalledWith('/users/me/privacy/' + purpose, {
      owner: state.owner,
      allowed: true,
      version: state.version,
      language: 'en',
    })
    api.get.mockResolvedValue({ ...state, choices: { [purpose]: false } })
    expect(await permit(purpose)).toBe(false)
    expect(prompt.value).toBeUndefined()
    expect(notice.value).toBeTruthy()
    expect(api.put).toHaveBeenCalledTimes(1)
  })

  it.each([false, null])('does not turn declining or closing into a grant (%s)', async (decision) => {
    api.put.mockResolvedValue({ ...state, choices: { TEXT: false } })
    const consent = permit('TEXT')
    await flushPromises()
    finishChoice(decision)
    expect(await consent).toBe(false)
    expect(api.put).toHaveBeenCalledTimes(decision === null ? 0 : 1)
  })

  it('does not persist a choice against a replacement session', async () => {
    const consent = permit('IMAGE')
    await flushPromises()
    api.version++
    finishChoice(true)
    expect(await consent).toBe(false)
    expect(api.put).not.toHaveBeenCalled()
  })

  it('fails closed on version drift, a lost response or a different owner', async () => {
    api.get
      .mockResolvedValueOnce({ ...state, version: 'retired', choices: { TEXT: true } })
      .mockRejectedValueOnce(new Error('offline'))
    expect(await permit('TEXT')).toBe(false)
    expect(await permit('TEXT')).toBe(false)
    api.put.mockResolvedValueOnce({ ...state, owner: 33, choices: { TEXT: true } })
    const consent = permit('TEXT')
    await flushPromises()
    finishChoice(true)
    expect(await consent).toBe(false)
  })
})
