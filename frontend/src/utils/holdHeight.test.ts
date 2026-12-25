import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import { vHoldHeight } from './holdHeight'

const List = defineComponent({
  directives: { holdHeight: vHoldHeight },
  props: { loading: Boolean, rows: { type: Number, default: 0 } },
  template: `
    <section v-hold-height="loading">
      <p v-if="loading">Loading</p>
      <ul v-else><li v-for="row in rows" :key="row">{{ row }}</li></ul>
    </section>`,
})

describe('vHoldHeight', () => {
  it('keeps the height of the rows that go while the next ones load, and lets go of it with them', async () => {
    // 20 high per row: what is measured has to be the list, not the message that takes its place.
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.querySelectorAll('li').length * 20
    })
    const wrapper = mount(List, { props: { loading: false, rows: 10 } })
    const card = wrapper.element as HTMLElement
    expect(card.style.minHeight).toBe('')

    await wrapper.setProps({ loading: true })
    expect(wrapper.text()).toBe('Loading')
    expect(card.style.minHeight).toBe('200px')

    // Another filter before the answer: the height is still the one of the list.
    await wrapper.setProps({ rows: 3 })
    expect(card.style.minHeight).toBe('200px')

    await wrapper.setProps({ loading: false })
    expect(card.style.minHeight).toBe('')
    height.mockRestore()
  })

  it('has nothing to keep on the first load', () => {
    const wrapper = mount(List, { props: { loading: true } })
    expect((wrapper.element as HTMLElement).style.minHeight).toBe('')
  })
})
