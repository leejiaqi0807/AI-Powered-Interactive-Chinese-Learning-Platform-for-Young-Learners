import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi } from '@/api/learn'
import { deferred, lastActionToast } from '@/test/helpers'
import { hintSettings } from '@/test/learnFixtures'
import type { HintSettings } from '@/types/learn'

const hintApi = vi.hoisted(() => ({
  settings: vi.fn<typeof learnHintApi.settings>(),
  setMode: vi.fn<typeof learnHintApi.setMode>(),
}))

vi.mock('@/api/learn', () => ({ hintApi }))

import HintSettingsCard from './HintSettingsCard.vue'

async function mountCard(attachTo?: HTMLElement) {
  const wrapper = mount(HintSettingsCard, { attachTo })
  await flushPromises()
  return wrapper
}

describe('HintSettingsCard', () => {
  beforeEach(() => {
    // A new sign-in: the shared hint settings are loaded again.
    setAccessToken(null)
    hintApi.settings.mockResolvedValue(hintSettings())
    hintApi.setMode.mockImplementation(async (mode: HintSettings['mode']) => hintSettings({ mode }))
  })

  it('says what Automatic means at the learner’s level, and that changes save at once', async () => {
    const wrapper = await mountCard()

    const card = wrapper.get('[data-testid="account-hints"]')
    expect(card.get('h2').text()).toBe('AI hints')
    expect(card.text()).toContain('SparkBot offers a hint when you’ve been stuck on a question for a while.')
    expect(wrapper.get('[data-testid="hint-rule"]').text()).toBe(
      'At your level (HSK 1): offered after about 15 seconds. There are no hints in level checks or checkpoints. Changes save right away.',
    )
    expect(wrapper.get('[data-testid="hint-mode-automatic"]').attributes('aria-pressed')).toBe('true')
  })

  it('labels the shared hint rule as HSK 3+ for advanced learners', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ tier: 'HSK3', delaySeconds: 45, perSet: 1 }))
    const wrapper = await mountCard()
    expect(wrapper.get('[data-testid="hint-rule"]').text()).toContain('HSK 3+')
  })

  it.each([
    [
      'ON_REQUEST',
      'SparkBot gives a hint only when you ask for one.',
      'On questions with hints, you can ask for one from the start. There are no hints in level checks or checkpoints. Changes save right away.',
      'AI hints: only when you ask.',
    ],
    [
      'OFF',
      'SparkBot hints are off.',
      'No hints on any question. You can turn them back on here at any time. Changes save right away.',
      'AI hints are off.',
    ],
  ] as const)('explains the %s mode once it is saved, with Undo in the toast', async (mode, intro, rule, toast) => {
    const wrapper = await mountCard()

    await wrapper.get(`[data-testid="hint-mode-${mode === 'OFF' ? 'off' : 'on-request'}"]`).trigger('click')
    await flushPromises()

    expect(hintApi.setMode).toHaveBeenCalledWith(mode)
    expect(wrapper.text()).toContain(intro)
    expect(wrapper.get('[data-testid="hint-rule"]').text()).toBe(rule)
    expect(wrapper.emitted('saved')).toEqual([[toast, { label: 'Undo', run: expect.any(Function) }]])
    // The card links nowhere: Practice has no quiz to try the setting on.
    expect(wrapper.find('a').exists()).toBe(false)
  })

  it('goes back to the mode before with Undo, without offering another Undo', async () => {
    const wrapper = await mountCard()
    await wrapper.get('[data-testid="hint-mode-off"]').trigger('click')
    await flushPromises()

    const [, undo] = lastActionToast(wrapper, 'saved')
    undo.run()
    await flushPromises()

    expect(hintApi.setMode).toHaveBeenLastCalledWith('AUTOMATIC')
    expect(wrapper.get('[data-testid="hint-mode-automatic"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.emitted('saved')![1]).toEqual(['AI hints: automatic.', undefined])
  })

  it('does not undo an earlier choice over a newer setting', async () => {
    const wrapper = await mountCard()
    await wrapper.get('[data-testid="hint-mode-off"]').trigger('click')
    await flushPromises()
    const [, undo] = lastActionToast(wrapper, 'saved')
    await wrapper.get('[data-testid="hint-mode-on-request"]').trigger('click')
    await flushPromises()
    undo.run()
    expect(hintApi.setMode).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="hint-mode-on-request"]').attributes('aria-pressed')).toBe('true')
  })

  it('adds the per-set limit of the level to its rule', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ perSet: 2 }))
    const wrapper = await mountCard()

    expect(wrapper.get('[data-testid="hint-rule"]').text()).toContain('Up to 2 hints per set.')
  })

  it('says at once when the setting cannot be loaded and retries on click', async () => {
    hintApi.settings
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(hintSettings({ mode: 'ON_REQUEST' }))
    const wrapper = await mountCard()

    expect(wrapper.get('[role="alert"]').text()).toBe('Your hint setting could not be loaded.')
    expect(wrapper.find('.account-hints-loading').exists()).toBe(false)

    await wrapper.get('[data-testid="hints-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="hint-mode-on-request"]').attributes('aria-pressed')).toBe('true')
  })

  it('offers a fresh read when neither a save nor the read back can be confirmed', async () => {
    const wrapper = await mountCard(document.body)
    hintApi.setMode.mockRejectedValueOnce(new Error('offline'))
    hintApi.settings.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    const off = wrapper.get<HTMLButtonElement>('[data-testid="hint-mode-off"]')
    off.element.focus()
    await off.trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe('Could not confirm your hint setting. Please try again.')
    expect(wrapper.find('[data-testid="hint-mode-automatic"]').exists()).toBe(false)
    const retry = wrapper.get('[data-testid="hints-retry"]')
    expect(document.activeElement).toBe(retry.element)
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="hint-mode-off"]').attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="hint-mode-off"]').element)
    expect(hintApi.setMode).toHaveBeenCalledOnce()
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('keeps the saved mode and says so when saving fails', async () => {
    hintApi.setMode.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountCard()

    await wrapper.get('[data-testid="hint-mode-off"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe('Could not confirm your hint setting. Please try again.')
    expect(wrapper.get('[data-testid="hint-mode-automatic"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('shows a rejected change without offering to undo the preference saved elsewhere', async () => {
    const wrapper = await mountCard()
    hintApi.setMode.mockRejectedValueOnce({ response: { status: 403 } })
    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    await wrapper.get('[data-testid="hint-mode-off"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="hint-mode-off"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[role="alert"]').text()).toContain('permission')
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(hintApi.setMode).toHaveBeenCalledOnce()
  })

  it('reads the saved mode after a lost response and can switch back', async () => {
    const wrapper = await mountCard()
    hintApi.setMode.mockRejectedValueOnce(new Error('offline'))
    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'OFF' }))
    await wrapper.get('[data-testid="hint-mode-off"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="hint-mode-off"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-testid="hint-mode-automatic"]').trigger('click')
    await flushPromises()
    expect(hintApi.setMode).toHaveBeenLastCalledWith('AUTOMATIC')
  })

  it('keeps one save in flight across a return to Account', async () => {
    const saving = deferred<HintSettings>()
    hintApi.setMode.mockReturnValueOnce(saving.promise)
    const first = await mountCard()
    await first.get('[data-testid="hint-mode-off"]').trigger('click')
    first.unmount()
    const next = await mountCard()
    const button = next.get<HTMLButtonElement>('[data-testid="hint-mode-on-request"]')
    expect(button.element.disabled).toBe(true)
    saving.resolve(hintSettings({ mode: 'OFF' }))
    await flushPromises()
    expect(button.element.disabled).toBe(false)
    expect(next.get('[data-testid="hint-mode-off"]').attributes('aria-pressed')).toBe('true')
    expect(next.emitted('saved')).toBeUndefined()
  })

  it('reconciles a lost save response even when the original card is gone', async () => {
    const saving = deferred<HintSettings>()
    hintApi.setMode.mockReturnValueOnce(saving.promise)
    const first = await mountCard()
    await first.get('[data-testid="hint-mode-off"]').trigger('click')
    first.unmount()
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
    saving.reject(new Error('no response'))
    await flushPromises()
    expect(hintApi.settings).toHaveBeenCalledTimes(2)
    const next = await mountCard()
    expect(hintApi.settings).toHaveBeenCalledTimes(3)
    expect(next.get('[data-testid="hint-mode-off"]').attributes('aria-pressed')).toBe('true')
  })

  it('ignores a saved mode that returns after another learner signs in', async () => {
    const pendingSave = deferred<HintSettings>()
    hintApi.setMode.mockReturnValueOnce(pendingSave.promise)
    const original = await mountCard()
    await original.get('[data-testid="hint-mode-off"]').trigger('click')

    setAccessToken('next-learner')
    hintApi.settings.mockResolvedValueOnce(hintSettings({ mode: 'ON_REQUEST' }))
    const replacement = await mountCard()
    pendingSave.resolve(hintSettings({ mode: 'OFF' }))
    await flushPromises()

    expect(replacement.get('[data-testid="hint-mode-on-request"]').attributes('aria-pressed')).toBe('true')
    expect(original.emitted('saved')).toBeUndefined()
  })
})
