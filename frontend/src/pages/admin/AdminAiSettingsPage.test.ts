import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { adminAiApi } from '@/api/ai'
import { i18n } from '@/plugins/i18n'
import { deferred } from '@/test/helpers'
import { mountAtRoute, testRouter } from '@/test/routes'
import type { AdminAiSettings } from '@/types/ai'
import type { AdminHintPolicy, HintPolicyLevel } from '@/types/learn'

const api = vi.hoisted(() => ({
  settings: vi.fn<typeof adminAiApi.settings>(),
  updateSettings: vi.fn<typeof adminAiApi.updateSettings>(),
  hintPolicy: vi.fn<typeof adminAiApi.hintPolicy>(),
  saveHintPolicy: vi.fn<typeof adminAiApi.saveHintPolicy>(),
}))

vi.mock('@/api/ai', () => ({ adminAiApi: api }))

import AdminAiSettingsPage from './AdminAiSettingsPage.vue'

const SETTINGS: AdminAiSettings = {
  revision: 'settings-version',
  aiNoticeText: 'AI can make mistakes. Check important answers.',
  sensitiveWordFilter: true,
  aiSafetyCheck: true,
  requestsPerMinute: 10,
  requestsPerDay: 100,
  lastChangedAt: '2026-10-20T08:00:00Z',
  lastChangedBy: 'Admin Lee',
}

async function mountPage() {
  const wrapper = mount(AdminAiSettingsPage, {
    global: {
      plugins: [await testRouter('/admin/ai/settings')],
      stubs: { AdminAiTabs: true, AdminHintRules: true, IconGlyph: true, RouterLink: true, teleport: true },
    },
  })
  await flushPromises()
  return wrapper
}

async function saveNotice(wrapper: VueWrapper, text: string) {
  await wrapper.get('textarea').setValue(text)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

describe('AdminAiSettingsPage', () => {
  beforeEach(() => {
    api.settings.mockResolvedValue(SETTINGS)
  })

  it('protects unsaved settings and hint rules independently when leaving', async () => {
    const level: HintPolicyLevel = { tier: 'HSK1', delaySeconds: 15, perSet: 0 }
    api.hintPolicy.mockResolvedValue({ levels: [level], revision: 'old' })
    const { wrapper, router } = await mountAtRoute(AdminAiSettingsPage, '/admin/ai/settings')
    await wrapper.get('textarea').setValue('My draft.')
    await router.push('/admin/ai/providers')
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await wrapper.get('textarea').setValue(SETTINGS.aiNoticeText)
    await wrapper.get('[data-testid="hint-rule-HSK1"] select').setValue(20)
    await router.push('/admin/ai/providers')
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')

    const save = deferred<AdminHintPolicy>()
    api.saveHintPolicy.mockReturnValueOnce(save.promise)
    await wrapper.getComponent({ name: 'AdminHintRules' }).get('form').trigger('submit')
    const leave = router.push('/admin/ai/providers')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-ai-settings')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    save.resolve({ levels: [{ ...level, delaySeconds: 20 }], revision: 'new' })
    await leave
    expect(router.currentRoute.value.name).toBe('admin-ai-providers')
  })

  it('shows the request limits from the server and who changed the settings last', async () => {
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('10 requests a minute · 100 a day per user')
    expect(wrapper.text()).toContain('Admin Lee')
  })

  it('shows the never-changed footer when settings have not been updated yet', async () => {
    api.settings.mockResolvedValue({ ...SETTINGS, lastChangedAt: null, lastChangedBy: null })
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Not changed since the platform was set up.')
  })

  it('retries loading settings after an initial load error', async () => {
    api.settings.mockRejectedValueOnce(new Error('Service down')).mockResolvedValueOnce(SETTINGS)
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('AI settings could not be loaded.')
    await wrapper.get('.state-actions button').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('10 requests a minute · 100 a day per user')
  })

  it('saves only after a change and sends the trimmed notice with both switches', async () => {
    api.updateSettings.mockResolvedValue({ ...SETTINGS, aiNoticeText: 'Check AI answers.', aiSafetyCheck: false })
    const wrapper = await mountPage()
    const save = wrapper.get<HTMLButtonElement>('button[type="submit"]')
    expect(save.element.disabled).toBe(true)

    await wrapper.get('textarea').setValue('  Check AI answers.  ')
    await wrapper.findAll('input[role="switch"]')[1]!.setValue(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(api.updateSettings).toHaveBeenCalledWith(
      {
        aiNoticeText: 'Check AI answers.',
        sensitiveWordFilter: true,
        aiSafetyCheck: false,
      },
      SETTINGS.revision,
    )
    expect(wrapper.text()).toContain('Settings saved.')
    expect(api.settings).toHaveBeenCalledTimes(1)
    expect(save.element.disabled).toBe(true)
  })

  it('keeps the draft after a conflict until the admin chooses to load the saved values', async () => {
    api.updateSettings.mockRejectedValue({ response: { status: 409 } })
    const loading = deferred<AdminAiSettings>()
    api.settings
      .mockResolvedValueOnce(SETTINGS)
      .mockReturnValueOnce(loading.promise)
      .mockResolvedValueOnce({ ...SETTINGS, revision: 'new', aiNoticeText: 'Saved elsewhere.' })
    const { wrapper } = await mountAtRoute(AdminAiSettingsPage, '/admin/ai/settings', { attachTo: document.body })
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    await saveNotice(wrapper, 'My draft.')
    expect(field.element.value).toBe('My draft.')
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
    const loadSaved = wrapper.get<HTMLButtonElement>('[role="alert"] button')
    loadSaved.element.focus()
    await loadSaved.trigger('click')
    // A browser takes the focus from a disabled button. jsdom does not.
    loadSaved.element.blur()
    expect(field.element.disabled).toBe(true)
    loading.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My draft.')
    expect(document.activeElement).toBe(loadSaved.element)
    await loadSaved.trigger('click')
    await flushPromises()
    expect(field.element.value).toBe('Saved elsewhere.')
    expect(document.activeElement).toBe(field.element)
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
  })

  it('goes on after its own save whose answer was lost', async () => {
    api.settings
      .mockResolvedValueOnce(SETTINGS)
      .mockResolvedValueOnce({ ...SETTINGS, revision: 'own', aiNoticeText: 'First.' })
    api.updateSettings
      .mockRejectedValueOnce({ request: {} })
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ ...SETTINGS, revision: 'saved', aiNoticeText: 'First. Second.' })
    const wrapper = await mountPage()
    await saveNotice(wrapper, 'First.')
    await saveNotice(wrapper, 'First. Second.')
    expect(api.updateSettings.mock.calls.map(([payload, revision]) => [payload.aiNoticeText, revision])).toEqual([
      ['First.', SETTINGS.revision],
      ['First. Second.', SETTINGS.revision],
      ['First. Second.', 'own'],
    ])
    expect(wrapper.text()).toContain('Settings saved.')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('First. Second.')
  })

  it('stops replaying a lost edit after the admin loads the saved settings', async () => {
    const wrapper = await mountPage()
    api.updateSettings.mockRejectedValueOnce({ request: {} }).mockRejectedValue({ response: { status: 409 } })
    api.settings
      .mockResolvedValueOnce({ ...SETTINGS, revision: 'other' })
      .mockResolvedValueOnce({ ...SETTINGS, revision: 'latest', aiNoticeText: 'New policy.' })
      .mockResolvedValueOnce({ ...SETTINGS, revision: 'later', aiNoticeText: 'First.' })
    await saveNotice(wrapper, 'First.')
    await saveNotice(wrapper, 'Second.')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    await saveNotice(wrapper, 'Third.')
    expect(api.updateSettings.mock.calls.map(([, revision]) => revision)).toEqual([
      SETTINGS.revision,
      SETTINGS.revision,
      'latest',
    ])
  })

  it('retries the last-change lookup without replacing a local settings draft', async () => {
    const wrapper = await mountPage()
    await wrapper.get('textarea').setValue('Still editing.')
    api.settings.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...SETTINGS, lastChangedBy: 'Mira' })
    wrapper.getComponent({ name: 'AdminHintRules' }).vm.$emit('saved', 'Hint rules saved.')
    await flushPromises()
    await wrapper.get('.admin-ai-settings-foot .admin-meta button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.admin-ai-settings-foot').text()).toContain('Mira')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Still editing.')
    expect(api.updateSettings).not.toHaveBeenCalled()
  })

  it('updates the shared change history after a hint save without replacing the open settings draft or its revision', async () => {
    const wrapper = await mountPage()
    await wrapper.get('textarea').setValue('My draft.')
    api.settings.mockResolvedValue({
      ...SETTINGS,
      aiNoticeText: 'Another saved notice.',
      revision: 'other',
      lastChangedBy: 'Mira',
    })
    wrapper.getComponent({ name: 'AdminHintRules' }).vm.$emit('saved', 'Hint rules saved.')
    await flushPromises()
    expect(wrapper.get('.admin-ai-settings-foot').text()).toContain('Mira')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My draft.')
    api.updateSettings.mockRejectedValue({ response: { status: 409 } })
    await wrapper.get('form').trigger('submit')
    expect(api.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ aiNoticeText: 'My draft.' }),
      SETTINGS.revision,
    )
  })

  it('keeps the latest hint audit entry when the settings reply arrives last', async () => {
    const save = deferred<AdminAiSettings>()
    api.updateSettings.mockReturnValue(save.promise)
    const wrapper = await mountPage()
    await saveNotice(wrapper, 'New notice.')
    api.settings.mockResolvedValue({ ...SETTINGS, lastChangedBy: 'Mira' })
    wrapper.getComponent({ name: 'AdminHintRules' }).vm.$emit('saved', 'Hint rules saved.')
    await flushPromises()
    save.resolve({ ...SETTINGS, aiNoticeText: 'New notice.' })
    await flushPromises()
    expect(wrapper.get('.admin-ai-settings-foot').text()).toContain('Mira')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New notice.')
  })

  it('tells the admin that only the default notice is translated', async () => {
    const wrapper = await mountPage()
    const notice = wrapper.get('textarea')
    const hint = () => wrapper.get(`[id="${notice.attributes('aria-describedby')}"]`).text()
    expect(hint()).toContain('Only the default text (“AI can make mistakes.”) is translated; your own wording appears')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(hint()).toContain('Hanya teks lalai (“AI can make mistakes.”) diterjemahkan')
  })

  it('checks the notice the server will store before saving a pasted draft', async () => {
    const wrapper = await mountPage()
    api.updateSettings.mockRejectedValueOnce({ response: { status: 400 } })
    await saveNotice(wrapper, '\u200b\u2060')
    expect(api.updateSettings).not.toHaveBeenCalled()
    await wrapper.get('textarea').setValue('AI can make mistakes.\u200b Check important answers.')
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
  })

  it('does not save an empty notice', async () => {
    const wrapper = await mountPage()
    await saveNotice(wrapper, '   ')

    expect(api.updateSettings).not.toHaveBeenCalled()
    expect(wrapper.find('.field-error').exists()).toBe(true)
    expect(wrapper.get('textarea').attributes('aria-invalid')).toBe('true')

    await wrapper.get('textarea').setValue('Check AI answers against your lesson.')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get('textarea').attributes('aria-invalid')).toBeUndefined()
  })

  it('says the notice is missing as soon as the emptied field is left, and links the message to it', async () => {
    const wrapper = await mountPage()
    const notice = wrapper.get('textarea')

    await notice.setValue('')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    await notice.trigger('blur')

    const error = wrapper.get('.field-error')
    expect(error.text()).toBe('Write the AI notice text.')
    expect(notice.attributes('aria-describedby')).toBe(`${error.attributes('id')} ${notice.attributes('id')}-hint`)
  })

  it('shows the missing-notice error in the language the admin switches to', async () => {
    const wrapper = await mountPage()
    await saveNotice(wrapper, '')

    i18n.global.locale.value = 'ms'
    await flushPromises()

    expect(wrapper.get('.field-error').text()).toBe('Tulis teks notis AI.')
  })

  it.each(['success', 'failure'])(
    'holds the submitted settings until save %s and then enables editing',
    async (outcome) => {
      const save = deferred<AdminAiSettings>()
      api.updateSettings.mockReturnValue(save.promise)
      const wrapper = await mountPage()
      await saveNotice(wrapper, 'Submitted notice.')

      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(true)
      for (const toggle of wrapper.findAll<HTMLInputElement>('input[role="switch"]')) {
        expect(toggle.element.disabled).toBe(true)
      }
      if (outcome === 'success') save.resolve({ ...SETTINGS, aiNoticeText: 'Submitted notice.' })
      else save.reject(new Error('Save failed'))
      await flushPromises()

      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
      for (const toggle of wrapper.findAll<HTMLInputElement>('input[role="switch"]')) {
        expect(toggle.element.disabled).toBe(false)
      }
      if (outcome === 'failure') {
        expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('The settings could not be saved.')
        i18n.global.locale.value = 'ms'
        await flushPromises()
        expect(wrapper.get('.data-notice[role="alert"]').text()).toContain('Tetapan tidak dapat disimpan.')
        expect(api.updateSettings).toHaveBeenCalledTimes(1)
      }
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Submitted notice.')
      await wrapper.get('textarea').setValue('Next edit.')
      expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)
    },
  )
})
