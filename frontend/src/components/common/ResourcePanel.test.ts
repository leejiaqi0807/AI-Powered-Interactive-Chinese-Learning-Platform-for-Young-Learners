import { mount } from '@vue/test-utils'
import { computed, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'

import ResourcePanel from './ResourcePanel.vue'

it('keeps the page heading level and offers retry only after a load fails', async () => {
  const error = ref<string | null>(null)
  const reload = vi.fn()
  const panel = mount(ResourcePanel, {
    props: {
      resource: { loading: computed(() => !error.value), error, reload },
      loadingTitle: 'Loading',
      loadingMessage: 'Please wait',
      errorTitle: 'Load failed',
    },
    attrs: { 'heading-tag': 'h2', spacious: true, class: 'panel' },
  })
  expect(panel.get('[role="status"] h2').text()).toBe('Loading')
  expect(panel.text()).toContain('Please wait')
  expect(panel.find('button').exists()).toBe(false)

  error.value = 'Offline'
  await nextTick()
  expect(panel.get('[role="alert"] h2').text()).toBe('Load failed')
  expect(panel.text()).toContain('Offline')
  expect(panel.classes()).toContain('panel')
  expect(panel.classes()).not.toContain('is-compact')
  await panel.get('button').trigger('click')
  expect(reload).toHaveBeenCalledOnce()
})
