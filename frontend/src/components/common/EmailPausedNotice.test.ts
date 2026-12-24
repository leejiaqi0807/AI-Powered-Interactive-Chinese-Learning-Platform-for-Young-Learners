import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'

import EmailPausedNotice from './EmailPausedNotice.vue'

const ANSWER = 'Still unavailable. Try again in a few minutes.'

describe('EmailPausedNotice', () => {
  it('answers every "Check status" that changes nothing, and gives the button its focus back', async () => {
    const wrapper = mount(EmailPausedNotice, { attachTo: document.body, props: { checking: false } })
    const button = wrapper.get('button')
    expect(wrapper.attributes('role')).toBe('status')
    expect(wrapper.text()).not.toContain(ANSWER)

    for (const checks of [1, 2]) {
      button.element.focus()
      await button.trigger('click')
      await wrapper.setProps({ checking: true })
      expect(wrapper.emitted('check')).toHaveLength(checks)
      // Gone while the next check runs, so the same answer is announced again.
      expect(wrapper.text()).not.toContain(ANSWER)
      // The browser takes the focus from a button that is disabled.
      button.element.blur()

      await wrapper.setProps({ checking: false })
      await nextTick()
      expect(wrapper.text()).toContain(ANSWER)
      expect(document.activeElement).toBe(button.element)
    }
  })

  it('keeps the message of its page before the answer', async () => {
    const wrapper = mount(EmailPausedNotice, { props: { checking: false, message: 'No reply can be sent.' } })
    await wrapper.get('button').trigger('click')
    expect(wrapper.text()).toMatch(/^No reply can be sent\.\s*Still unavailable\./)
  })
})
